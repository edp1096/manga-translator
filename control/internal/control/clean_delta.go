package control

import (
	"encoding/binary"
	"errors"
	"hash/fnv"
	"image"
	"image/draw"
	"image/png"
	"io"
	"net/http"
	"os"
	"time"
)

const (
	maxCleanDeltaBytes  = 8 << 20
	maxCleanDeltaPixels = 40_000_000
)

var errCleanDelta = errors.New("invalid cleaned.delta")

// Validate the entire stream before changing any pixels.
func checkCleanDelta(data []byte, width, height int) error {
	if len(data) < 16 || len(data) > maxCleanDeltaBytes || string(data[:4]) != "MCD1" {
		return errCleanDelta
	}
	u32 := binary.LittleEndian.Uint32
	if width <= 0 || height <= 0 || width > maxCleanDeltaPixels/height ||
		int(u32(data[4:])) != width || int(u32(data[8:])) != height {
		return errCleanDelta
	}
	body := data[:len(data)-4]
	h := fnv.New32a()
	h.Write(body)
	if h.Sum32() != u32(data[len(body):]) {
		return errCleanDelta
	}
	pixels := uint32(width * height)
	var end uint32
	for runs := body[12:]; len(runs) != 0; {
		if len(runs) < 8 {
			return errCleanDelta
		}
		start, count := u32(runs), u32(runs[4:])
		if start < end || start >= pixels || count == 0 || count > pixels-start ||
			count > uint32((len(runs)-8)/3) {
			return errCleanDelta
		}
		end = start + count
		runs = runs[8+3*count:]
	}
	return nil
}

func applyCleanDelta(img *image.RGBA, data []byte) error {
	if img == nil {
		return errCleanDelta
	}
	width, height := img.Rect.Dx(), img.Rect.Dy()
	if err := checkCleanDelta(data, width, height); err != nil {
		return err
	}
	u32 := binary.LittleEndian.Uint32
	for runs := data[12 : len(data)-4]; len(runs) != 0; {
		start, count := int(u32(runs)), int(u32(runs[4:]))
		runs = runs[8:]
		for count > 0 {
			x := start % width
			n := width - x
			if n > count {
				n = count
			}
			row := img.Pix[(start/width)*img.Stride+4*x:]
			for i := 0; i < n; i++ {
				row[0], row[1], row[2], row[3] = runs[0], runs[1], runs[2], 255
				row, runs = row[4:], runs[3:]
			}
			start, count = start+n, count-n
		}
	}
	return nil
}

func openCleanInput(folder, name string) (*os.File, error) {
	path, err := safeDestination(folder, name)
	if err != nil {
		return nil, err
	}
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || (name == "cleaned.delta" && info.Size() > maxCleanDeltaBytes) {
		return nil, errCleanDelta
	}
	return os.Open(path)
}

func reconstructCleanDelta(folder string) (*image.RGBA, error) {
	delta, err := openCleanInput(folder, "cleaned.delta")
	if err != nil {
		return nil, err
	}
	data, err := io.ReadAll(io.LimitReader(delta, maxCleanDeltaBytes+1))
	delta.Close()
	if err != nil {
		return nil, err
	}
	if len(data) < 16 || len(data) > maxCleanDeltaBytes {
		return nil, errCleanDelta
	}
	src, err := openCleanInput(folder, "original.png")
	if err != nil {
		return nil, err
	}
	defer src.Close()
	cfg, err := png.DecodeConfig(src)
	if err != nil {
		return nil, err
	}
	if err := checkCleanDelta(data, cfg.Width, cfg.Height); err != nil {
		return nil, err
	}
	if _, err := src.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	original, err := png.Decode(src)
	if err != nil {
		return nil, err
	}
	img, ok := original.(*image.RGBA)
	if !ok {
		// Keep unassociated RGB and reuse its storage once alpha is opaque.
		straight, ok := original.(*image.NRGBA)
		if !ok {
			straight = image.NewNRGBA(original.Bounds())
			draw.Draw(straight, straight.Bounds(), original, original.Bounds().Min, draw.Src)
		}
		img = &image.RGBA{Pix: straight.Pix, Stride: straight.Stride, Rect: straight.Rect}
	}
	for i := 3; i < len(img.Pix); i += 4 {
		img.Pix[i] = 255
	}
	if err := applyCleanDelta(img, data); err != nil {
		return nil, err
	}
	return img, nil
}

// The legacy path can require a 160 MB raster. Compact transfers bypass it.
var legacyCleanSlot = make(chan struct{}, 1)

func serveCleanDelta(w http.ResponseWriter, r *http.Request, folder string) {
	select {
	case legacyCleanSlot <- struct{}{}:
	case <-r.Context().Done():
		return
	}
	defer func() { <-legacyCleanSlot }()
	if r.Context().Err() != nil {
		return
	}
	img, err := reconstructCleanDelta(folder)
	if errors.Is(err, os.ErrNotExist) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, "cannot reconstruct cleaned.png", http.StatusInternalServerError)
		return
	}
	// Spool to disk for range requests without buffering a second full image.
	out, err := os.CreateTemp("", "cleaned-*.png")
	if err != nil {
		http.Error(w, "cannot create cleaned.png", http.StatusInternalServerError)
		return
	}
	defer os.Remove(out.Name())
	defer out.Close()
	if err := png.Encode(out, img); err != nil {
		http.Error(w, "cannot encode cleaned.png", http.StatusInternalServerError)
		return
	}
	http.ServeContent(w, r, "cleaned.png", time.Time{}, out)
}
