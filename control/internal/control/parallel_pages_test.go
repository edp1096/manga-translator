//go:build linux && arm64

package control

import "testing"

func TestParallelPageCapacity(t *testing.T) {
	zero := 0
	s := Settings{LLMExecution: "cuda", LayoutExecution: "cuda"}
	for _, tt := range []struct {
		total, free      int
		shared           bool
		limit, available int
	}{
		{12, 10, false, 0, 0}, {48, 40, true, 0, 0}, {64, 9, true, 8, 0}, {64, 20, false, 8, 2}, {128, 100, true, 10, 10},
	} {
		total, free := uint64(tt.total)<<30, uint64(tt.free)<<30
		g := GPUInfo{ID: "gpu", Vendor: "10de", CUDAIndex: &zero, CUDADriverVersion: 13000, CUDAComputeCapability: 121, MemoryKind: "dedicated", MemoryTotal: &total, MemoryFree: &free}
		if tt.shared {
			g.MemoryKind = "shared"
		}
		limit, available := parallelSlots(s, HardwareInfo{GPUs: []GPUInfo{g}, RAMTotal: int64(total), RAMAvailable: int64(free)})
		if limit != tt.limit || available != tt.available {
			t.Fatalf("%+v: %d, %d", tt, limit, available)
		}
	}
}
