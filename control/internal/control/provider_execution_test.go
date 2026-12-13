package control

import "testing"

func TestExternalProviderVisionSelection(t *testing.T) {
	m := &Manager{catalog: Catalog{
		Models: []Model{
			{ID: "layout", Group: "layout", Artifacts: []string{"layout"}},
			{ID: "ocr", Group: "ocr", Artifacts: []string{"ocr"}},
			{ID: "local", Group: "translation", Artifacts: []string{"weights"}, Dependencies: []string{"llama"}},
		},
		Artifacts: []Artifact{{ID: "layout"}, {ID: "ocr"}, {ID: "weights"}},
		Runtimes:  []Runtime{{ID: "llama-cuda"}},
	}}
	for _, provider := range []string{"openai", "opencode-go", "gemini"} {
		s := Settings{Provider: provider, Layout: "layout", OCR: "ocr", LLMExecution: "cuda"}
		if !m.hasSelectionForSettings(s) || usesGPU(s) || m.runtimeForSettings("llama", s) != nil {
			t.Fatalf("%s requires local translation resources", provider)
		}
		s.Model = "local"
		got := m.selectedArtifactsForSettings(s)
		if len(got) != 2 || got[0].ID != "layout" || got[1].ID != "ocr" {
			t.Fatalf("%s selected unexpected artifacts: %v", provider, got)
		}
		m.settings = s
		profiles := m.executionProfilesFor(HardwareInfo{})
		if len(profiles) == 0 {
			t.Fatal("missing CPU profile")
		}
		for _, p := range profiles {
			if p.Settings.Provider != provider || p.Settings.Model != s.Model || p.Settings.LLMExecution != s.LLMExecution {
				t.Fatalf("%s changed translation settings", p.ID)
			}
		}
		s.LayoutExecution = "cuda"
		if _, err := selectedGPU(s, nil); err == nil {
			t.Fatal("CUDA layout accepted without a GPU")
		}
		s.OCR = ""
		if m.hasSelectionForSettings(s) {
			t.Fatal("missing OCR accepted")
		}
	}
}

func TestProviderExecutionValidation(t *testing.T) {
	m := &Manager{}
	for _, provider := range []string{"", "local", "openai", "opencode-go", "gemini"} {
		s := Settings{Provider: provider, LLMExecution: "vulkan"}
		external := provider != "" && provider != "local"
		if err := m.validateExecution(s); (err == nil) != external {
			t.Fatalf("provider %q without Vulkan runtime: %v", provider, err)
		}
		s.OCRExecution = "cuda"
		if m.validateExecution(s) == nil {
			t.Fatalf("provider %q accepted missing CUDA OCR runtime", provider)
		}
	}
}
