package control

import (
	"encoding/json"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestGemmaModelOptionsAndArtifacts(t *testing.T) {
	for _, platform := range []string{"windows-amd64", "linux-amd64", "linux-arm64"} {
		c, err := loadCatalog(catalogFS(t, releaseCatalog(t)), platform)
		if err != nil {
			t.Fatal(err)
		}
		m := &Manager{catalog: c, platform: platform, root: t.TempDir()}
		for id, draft := range map[string]string{"gemma": "gemma-e2b-mtp", "gemma-e4b": "gemma-e4b-mtp", "gemma-12b-qat": "gemma-12b-mtp"} {
			model := m.modelByID(id)
			for _, backend := range []string{"cpu", "vulkan", "cuda"} {
				settings := Settings{Model: id, LLMExecution: backend}
				ids := map[string]bool{}
				for _, a := range m.selectedArtifactsForSettings(settings) {
					ids[a.ID] = true
				}
				want := backend != "cpu"
				device := map[string]string{"cuda": "CUDA0", "vulkan": "Vulkan0"}[backend]
				if !ids[id] || ids[draft] != want {
					t.Fatal(platform, backend, ids)
				}
				base := []string{"-m", model.Path, "--flash-attn", "off"}
				args, err := m.llmModelArgs(base, *model, backend)
				if !reflect.DeepEqual(base, []string{"-m", model.Path, "--flash-attn", "off"}) {
					t.Fatal("mutated shared arguments", base)
				}
				mode := "off"
				if id == "gemma-12b-qat" && want {
					mode = map[string]string{"cuda": "on", "vulkan": "auto"}[backend]
				}
				settings.Provider = "openai"
				for _, a := range m.selectedArtifactsForSettings(settings) {
					if a.Group == "translation" {
						t.Fatal("external provider requested local weights", a.ID)
					}
				}
				text := strings.Join(args, " ")
				if err != nil || !strings.Contains(text, "--flash-attn "+mode) || strings.Contains(text, "draft") != want {
					t.Fatal(platform, backend, text, err)
				}
				if want && (!strings.Contains(text, "--model-draft "+filepath.Join(m.root, filepath.FromSlash(model.LLM.DraftPath))) || !strings.Contains(text, "--spec-type draft-mtp --spec-draft-n-max 4 --device-draft "+device+" --gpu-layers-draft 999")) {
					t.Fatal(text)
				}
			}
		}
	}
}

func TestRejectInvalidDraftModelCatalog(t *testing.T) {
	for _, edit := range []func(*Model){
		func(m *Model) { m.LLM.DraftPath = "../outside.gguf" },
		func(m *Model) { m.LLM.DraftPath = "/outside.gguf" },
		func(m *Model) { m.LLM.DraftPath = m.Path },
		func(m *Model) { m.LLM.DraftPath = "models/not-downloaded.gguf" },
		func(m *Model) { m.LLM.DraftTokens = 0 },
		func(m *Model) { m.LLM.DraftTokens = 999 },
		func(m *Model) { m.LLM.DraftBackend = "unknown" },
		func(m *Model) { m.LLM.FlashAttention["cuda"] = "unknown" },
		func(m *Model) { m.LLM.FlashAttention["unknown"] = "on" },
	} {
		c := releaseCatalog(t)
		for i := range c.Models {
			if c.Models[i].ID == "gemma-12b-qat" {
				edit(&c.Models[i])
			}
		}
		if _, err := loadCatalog(catalogFS(t, c), "windows-amd64"); err == nil {
			raw, _ := json.Marshal(c.Models)
			t.Fatal("invalid draft options accepted", string(raw))
		}
	}
}
