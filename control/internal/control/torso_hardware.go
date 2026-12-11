package control

import (
	"net"
	"net/http"
	"runtime"
)

const torsoProfileID = "cuda-12b-qat-torso"
const torsoModelID = "sam2-torso"

func (m *Manager) torsoDevice(settings Settings, hardware HardwareInfo) (GPUInfo, string) {
	if m.modelByID(torsoModelID) == nil {
		return GPUInfo{}, "이 플랫폼의 이미지 API는 몸통 가림을 지원하지 않습니다."
	}
	runtime := m.runtimeForSettings("ort", settings)
	if runtime == nil || runtime.Backend != "cuda" {
		return GPUInfo{}, "설치 관리에서 CUDA 이미지 실행 조합을 선택하세요."
	}
	if hardware.GPUStatus == "probing" {
		return GPUInfo{}, "몸통 가림에 사용할 GPU를 확인 중입니다."
	}
	gpu, err := selectedGPU(settings, hardware.GPUs)
	if err != nil || gpu.CUDAIndex == nil || !profileMemoryFits(gpu, 16, hardware.RAMTotal) {
		return GPUInfo{}, "몸통 가림에는 전용 VRAM 16GiB급 또는 통합 메모리 24GiB급 CUDA GPU가 필요합니다."
	}
	return gpu, ""
}

func torsoMemoryAvailable(gpu GPUInfo, hardware HardwareInfo) bool {
	const required = 3 << 30
	if gpu.MemoryKind == "shared" {
		return hardware.RAMAvailable >= required
	}
	return gpu.MemoryFree != nil && *gpu.MemoryFree >= required
}

func (m *Manager) torsoHardwareHandler(w http.ResponseWriter, r *http.Request) {
	peer, _, err := net.SplitHostPort(r.RemoteAddr)
	if addr := net.ParseIP(peer); err != nil || addr == nil || !addr.IsLoopback() {
		http.NotFound(w, r)
		return
	}
	m.mu.Lock()
	settings := m.settings
	m.mu.Unlock()
	hardware := hardwareSnapshot()
	gpu, reason := m.torsoDevice(settings, hardware)
	if reason == "" && !torsoMemoryAvailable(gpu, hardware) {
		reason = "몸통 가림에 필요한 GPU 여유 메모리 3GiB가 부족합니다."
	}
	respond(w, map[string]any{"ready": reason == "", "eligible": reason == "", "reason": reason}, 200)
}

func parallelSlots(settings Settings, h HardwareInfo) (int, int) {
	if runtime.GOOS != "linux" || runtime.GOARCH != "arm64" {
		return 0, 0
	}
	g, err := selectedGPU(settings, h.GPUs)
	if err != nil || g.CUDAIndex == nil || settings.LLMExecution != "cuda" || settings.LayoutExecution != "cuda" {
		return 0, 0
	}
	var total, free uint64
	if g.MemoryKind == "shared" {
		total, free = uint64(max(h.RAMTotal, 0)), uint64(max(h.RAMAvailable, 0))
	} else if g.MemoryTotal != nil && g.MemoryFree != nil {
		total, free = *g.MemoryTotal, *g.MemoryFree
	}
	if total+(64<<20) < 64<<30 {
		return 0, 0
	}
	limit := min(10, (int(total>>30)-12)/6)
	return limit, min(limit, max(0, (int(free>>30)-8)/6))
}

func (m *Manager) parallelHardware(w http.ResponseWriter, r *http.Request) {
	m.mu.Lock()
	settings := m.settings
	m.mu.Unlock()
	limit, available := parallelSlots(settings, HardwareReport())
	respond(w, map[string]int{"limit": limit, "available": available}, 200)
}
