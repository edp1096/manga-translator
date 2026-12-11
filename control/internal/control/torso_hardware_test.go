package control

import "testing"

func TestMemoryGatesForPresetsAndTorso(t *testing.T) {
	c, err := loadCatalog(catalogFS(t, releaseCatalog(t)), "linux-arm64")
	if err != nil {
		t.Fatal(err)
	}
	m := &Manager{catalog: c, platform: "linux-arm64"}
	zero := 0
	settings := Settings{LayoutExecution: "cuda", LLMExecution: "cuda", OCRExecution: "cuda"}
	for _, row := range []struct {
		vram, free, ram                      uint64
		shared, e4b, qat, eligible, runnable bool
	}{
		{4, 4, 32, false, false, false, false, false},
		{8, 5, 32, false, true, false, false, false},
		{12, 1, 32, false, true, true, false, false},
		{16, 2, 32, false, true, true, true, false},
		{16, 4, 32, false, true, true, true, true},
		{0, 0, 16, true, false, false, false, false},
		{0, 0, 32, true, true, true, true, true},
	} {
		total, free := row.vram<<30, row.free<<30
		gpu := GPUInfo{ID: "cuda", Vendor: "10de", CUDAIndex: &zero, VulkanIndex: &zero, MemoryKind: "dedicated",
			CUDADriverVersion: 13000, CUDAComputeCapability: 89, MemoryTotal: &total, MemoryFree: &free}
		if row.shared {
			gpu.MemoryKind = "shared"
			gpu.MemoryTotal, gpu.MemoryFree = nil, nil
		}
		h := HardwareInfo{GPUs: []GPUInfo{gpu}, RAMTotal: int64(row.ram << 30), RAMAvailable: int64(row.ram << 30)}
		profiles := map[string]bool{}
		for _, p := range m.executionProfilesFor(h) {
			profiles[p.ID] = p.Available
		}
		if profiles["gpu-12gb"] != row.e4b || profiles["gpu-12b-qat"] != row.qat {
			t.Fatalf("preset memory gate for %+v: %v", row, profiles)
		}
		device, reason := m.torsoDevice(settings, h)
		if eligible := reason == ""; eligible != row.eligible || (eligible && torsoMemoryAvailable(device, h)) != row.runnable {
			t.Fatalf("torso memory gate for %+v: %q", row, reason)
		}
	}
}

func TestTorsoPresetIncludesAllCoverModels(t *testing.T) {
	c, err := loadCatalog(catalogFS(t, releaseCatalog(t)), "linux-arm64")
	if err != nil {
		t.Fatal(err)
	}
	m := &Manager{catalog: c, platform: "linux-arm64"}
	zero := 0
	for _, tc := range []struct {
		gib      uint64
		eligible bool
	}{{12, false}, {16, true}} {
		total := tc.gib << 30
		g := GPUInfo{ID: "cuda", Vendor: "10de", CUDAIndex: &zero, VulkanIndex: &zero, MemoryKind: "dedicated", MemoryTotal: &total, CUDADriverVersion: 13000, CUDAComputeCapability: 89}
		found := false
		for _, p := range m.executionProfilesFor(HardwareInfo{GPUs: []GPUInfo{g}, RAMAvailable: 32 << 30, RAMTotal: 32 << 30}) {
			if p.ID != torsoProfileID {
				continue
			}
			found = true
			if p.Available != tc.eligible {
				t.Fatalf("%d GiB: available=%t", tc.gib, p.Available)
			}
			ids := map[string]int{}
			for _, a := range m.selectedArtifactsForSettings(p.Settings) {
				ids[a.ID]++
			}
			for _, id := range []string{"exposure-tagger", "exposure-dino", "sam2-torso-encoder", "sam2-torso-decoder"} {
				if ids[id] != 1 {
					t.Fatalf("%s count %d", id, ids[id])
				}
			}
		}
		if !found {
			t.Fatal("missing CUDA torso preset")
		}
	}
}
