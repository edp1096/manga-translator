"""Build the ONNX graph that reads the original SafeTensors file by offset.

Developer conversion only. Run with torch 2.9.1, segmentation-models-pytorch
0.5.0, timm 1.0.22, safetensors and onnx. Put model.safetensors next to the
resulting segment.onnx. The app downloads the weights separately.
"""
import argparse
import hashlib
import json
from pathlib import Path
import struct
import tempfile

import onnx
from onnx.external_data_helper import set_external_data
from safetensors.torch import load_file
import segmentation_models_pytorch as smp
import torch


def decoder_norm(module):
    for name, child in module.named_children():
        if isinstance(child, torch.nn.BatchNorm2d):
            channels = child.num_features
            groups = next(g for g in range(min(8, channels), 0, -1) if channels % g == 0)
            setattr(module, name, torch.nn.GroupNorm(groups, channels))
        else:
            decoder_norm(child)


class GlyphProbability(torch.nn.Module):
    def __init__(self, weights):
        super().__init__()
        self.net = smp.UnetPlusPlus(
            encoder_name="tu-efficientnetv2_rw_m", encoder_weights=None,
            in_channels=3, classes=1, activation=None, decoder_attention_type="scse",
        )
        decoder_norm(self.net.decoder)
        self.net.load_state_dict(load_file(str(weights)))

    def forward(self, image):
        return self.net(image).sigmoid()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("weights", type=Path)
    parser.add_argument("graph", type=Path)
    args = parser.parse_args()
    weights = args.weights.read_bytes()
    expected = "3b643b3578bd1a7b669c0015d38c6191809e8e46d470cb96f6b84be4631ea7fe"
    if hashlib.sha256(weights).hexdigest() != expected:
        raise ValueError("SafeTensors revision differs from the download catalog")
    header_size, = struct.unpack("<Q", weights[:8])
    header = json.loads(weights[8:8 + header_size])
    offsets = {}
    for name, tensor in header.items():
        if name != "__metadata__":
            start, end = tensor["data_offsets"]
            start += 8 + header_size
            end += 8 + header_size
            offsets[hashlib.sha256(weights[start:end]).digest()] = (start, end - start)
    with tempfile.TemporaryDirectory(dir=args.graph.parent) as temp:
        full = Path(temp) / "full.onnx"
        with torch.no_grad():
            torch.onnx.export(
                GlyphProbability(args.weights).eval(), torch.zeros(1, 3, 128, 128),
                str(full), dynamo=False, opset_version=17, do_constant_folding=False,
                input_names=["image"], output_names=["probability"],
                dynamic_axes={k: {2: "height", 3: "width"} for k in ["image", "probability"]},
            )
        graph = onnx.load(full)
        for tensor in graph.graph.initializer:
            offset, length = offsets[hashlib.sha256(tensor.raw_data).digest()]
            set_external_data(tensor, location="model.safetensors", offset=offset, length=length)
            tensor.ClearField("raw_data")
        args.graph.write_bytes(graph.SerializeToString())


if __name__ == "__main__":
    main()
