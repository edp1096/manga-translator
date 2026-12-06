package control

import (
	"context"
	"errors"
	"fmt"
	"image"
	"image/draw"
	"manga-translator/control/internal/poster"
	"os"
	"path/filepath"
	"strings"
)

func (m *Manager) coverRuntime(backend string) *poster.Engine {
	return m.coverRuntimeDevice(backend, backend)
}

func (m *Manager) coverRuntimeDevice(backend, device string) *poster.Engine {
	m.mu.Lock()
	settings := m.settings
	m.mu.Unlock()
	settings.LLMExecution = backend
	var binary string
	choices := []string{backend}
	if backend == "cpu" {
		choices = append(choices, "cuda", "vulkan")
	}
	for _, choice := range choices {
		settings.LLMExecution = choice
		if rt := m.runtimeForSettings("llama", settings); rt != nil {
			file, _ := safeDestination(m.root, rt.Executable)
			if info, err := os.Stat(file); err == nil && info.Mode().IsRegular() {
				binary = file
				break
			}
		}
	}
	return poster.NewEngine(m.root, binary, device)
}

func (m *Manager) coverEngineState() poster.EngineState {
	m.mu.Lock()
	backend := execution(m.settings.LLMExecution)
	m.mu.Unlock()
	state := m.coverRuntime(backend).State()
	if !state.Available && backend != "cpu" {
		state = m.coverRuntime("cpu").State()
	}
	// Turbo may be installed even when the current manga preset is CPU.
	state.Turbo = m.coverRuntime("cuda").State().Turbo
	if state.Available && state.Turbo {
		state.Message = ""
	}
	return state
}

func (m *Manager) acquireCoverEngine(preferTurbo bool) (*poster.Engine, func(), string) {
	m.mu.Lock()
	settings := m.settings
	m.mu.Unlock()
	backend := execution(settings.LLMExecution)
	useTurbo := preferTurbo && m.coverRuntime("cuda").State().Turbo
	if useTurbo {
		backend = "cuda"
	}
	fallback := func(reason string) (*poster.Engine, func(), string) { return m.coverRuntime("cpu"), func() {}, reason }
	if backend == "cpu" {
		return fallback("")
	}
	info := HardwareReport()
	// Qwen3-VL plus its vision encoder or the one-shot Turbo run, never summed.
	required := uint64(7 << 30)
	if useTurbo {
		required = 10 << 30
	}
	for _, gpu := range info.GPUs {
		if settings.GPU != "" && settings.GPU != gpu.ID {
			continue
		}
		index := gpu.CUDAIndex
		if backend == "vulkan" {
			index = gpu.VulkanIndex
		}
		if index == nil {
			continue
		}
		shared := gpu.MemoryKind == "shared"
		available := gpu.MemoryFree != nil && *gpu.MemoryFree >= required
		if shared {
			available = info.RAMAvailable >= int64(required+(4<<30))
		}
		engine := m.coverRuntimeDevice(backend, fmt.Sprintf("%s%d", backend, *index))
		if !available || !engine.State().Available {
			continue
		}
		// Leave enough headroom for a manga API start when the GPU is already
		// in use. Machines with ample unified RAM can use both workloads.
		exclusive := !shared || info.RAMAvailable < int64(required+(18<<30))
		m.mu.Lock()
		if m.phase == "starting" || m.updatePending {
			m.mu.Unlock()
			return fallback("번역 API가 준비 중이어서 표지 분석에 CPU를 사용합니다")
		}
		m.coverGPU = exclusive
		m.mu.Unlock()
		return engine, func() {
			m.mu.Lock()
			m.coverGPU = false
			m.mu.Unlock()
		}, ""
	}
	return fallback("GPU 여유가 부족해 표지 분석에 CPU를 사용합니다")
}

func (s *coverWorkspace) process(ctx context.Context, id string, task coverTask) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := s.update(id, func(j *coverJob) { j.Status = "running" }); err != nil {
		return err
	}
	s.mu.Lock()
	job, err := s.read(id)
	s.mu.Unlock()
	if err != nil {
		return err
	}
	dir := filepath.Join(s.root, id)
	sourcePath := sourceCoverPath(dir, job)
	img, err := readCoverImage(sourcePath)
	if err != nil {
		return err
	}
	progress := func(step poster.Step) {
		e := s.update(id, func(j *coverJob) {
			j.Progress = append(j.Progress, step)
			if len(j.Progress) > 120 {
				j.Progress = append([]poster.Step{}, j.Progress[len(j.Progress)-120:]...)
			}
		})
		if e != nil {
			s.manager.logf("표지 작업 진행 저장 실패: %v", e)
		}
	}
	overlays := make(map[string]image.Image)
	if task == coverAnalyze {
		engine, release, message := s.manager.acquireCoverEngine(job.Engine != "font")
		defer release()
		state := engine.State()
		if !state.Available {
			message := state.Message
			if message == "" {
				message = "표지 모델을 준비하거나 글자 영역을 직접 지정하세요."
			}
			return s.review(id, message)
		}
		if message != "" {
			progress(poster.Step{Model: "CPU", Action: message, Phase: "working"})
		}
		regions, e := engine.Analyze(ctx, img, job.Scope, job.Title, progress)
		if e != nil {
			return e
		}
		job.Regions = coverAnalysisRegions(job, regions)
		if len(job.Regions) == 0 {
			return s.review(id, "표지의 글자 영역을 확인하지 못했습니다. 원본에서 영역을 직접 지정할 수 있습니다.")
		}
		if job.Title == "" {
			job.Title = coverJobTitle(job.Regions)
		}
		if e = s.update(id, func(current *coverJob) { current.Title, current.Regions = job.Title, job.Regions }); e != nil {
			return e
		}
		for _, region := range job.Regions {
			if region.TitlePart && !region.Enabled {
				return s.review(id, "나뉜 세로 제목을 끝까지 확인하지 못했습니다. 표시할 제목 조각을 편집하세요.")
			}
		}
		for _, region := range job.Regions {
			if region.TitlePart {
				return s.review(id, "떨어진 세로 제목을 글줄별로 나눴습니다. 이미지에서 영역을 확인한 뒤 편집을 적용하세요.")
			}
		}
		if job.Engine != "font" && state.Turbo {
			for _, region := range job.Regions {
				if region.Role != "title" || !region.Enabled || region.Translation == "" || (region.Layout != "" && region.Layout != "horizontal") {
					continue
				}
				logo, e := s.generateCoverTitle(ctx, engine, img, region, progress)
				if e != nil {
					if ctx.Err() != nil {
						return ctx.Err()
					}
					if job.Engine == "turbo" {
						return s.review(id, fmt.Sprintf("로고 생성 결과를 확인하지 못했습니다. 글꼴로 합성할 수 있습니다. %s", e))
					}
					s.manager.logf("표지 로고 생성 실패: %v", e)
					progress(poster.Step{Model: "CPU", Action: "검증된 번역문을 글꼴로 합성하는 중", Phase: "working"})
				} else if logo != nil {
					overlays[region.ID] = logo
				}
				break
			}
		} else if job.Engine == "turbo" {
			return s.review(id, "Qwen-Image Turbo를 실행할 수 없습니다. 설치 파일과 GPU 여유를 확인하세요. 글꼴 합성은 계속 사용할 수 있습니다.")
		}
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	var patch image.Image
	var replaced map[string]bool
	var background *coverBackground
	if task != coverAnalyze {
		background, err = s.restoreBackground(ctx, job, sourcePath, img, task == coverRender, progress)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if errors.Is(err, errCoverBackgroundUnavailable) {
				return s.update(id, func(job *coverJob) {
					job.Status = "done"
					job.Progress = []poster.Step{{Action: err.Error(), Phase: "done"}}
				})
			}
			progress(poster.Step{Action: err.Error() + " · 기본 복원으로 처리합니다", Phase: "restore"})
		}
		if background != nil {
			patch, replaced = background.Patch, background.Replaced
		}
	}
	result, err := poster.RenderRestored(ctx, img, job.Regions, s.manager.bundle, overlays, patch, replaced, progress)
	if err != nil {
		return err
	}
	if result.Cover == nil || result.Cover.Bounds().Size() != img.Bounds().Size() {
		return errors.New("합성 결과의 크기가 원본과 일치하지 않습니다")
	}
	progress(poster.Step{Action: "합성 시안과 페이지별 결과를 저장하는 중", Phase: "working"})
	return s.storeResult(ctx, job, result, background)
}

func coverJobTitle(regions []poster.Region) string {
	var parts []string
	for _, region := range regions {
		text := strings.TrimSpace(region.Translation)
		if region.Role != "title" || !region.Enabled || text == "" {
			continue
		}
		if !region.TitlePart {
			return text
		}
		parts = append(parts, text)
	}
	return strings.Join(parts, " ")
}

func (s *coverWorkspace) review(id string, message string) error {
	return s.update(id, func(job *coverJob) { job.Status, job.Error = "review", message })
}

func coverAnalysisRegions(job coverJob, source []poster.Region) []poster.Region {
	result := make([]poster.Region, 0, min(len(source), coverMaxRegions))
	seenTitle := false
	for _, region := range source {
		if !coverRoleAllowed(job.Scope, region.Role) || len(result) >= coverMaxRegions {
			continue
		}
		region.ID = fmt.Sprintf("region-%d", len(result)+1)
		region.Translation = strings.TrimSpace(region.Translation)
		if region.Role == "title" && !region.TitlePart && !seenTitle && job.Title != "" {
			region.Translation = job.Title
			region.Enabled = true
		}
		if region.Translation == "" || strings.TrimSpace(region.Source) == region.Translation {
			region.Enabled = false
		}
		if validateCoverRegions(job, []poster.Region{region}, true) == nil {
			result = append(result, region)
			seenTitle = seenTitle || region.Role == "title"
		}
	}
	for i := range result {
		title := &result[i]
		if title.Role != "title" || title.Layout != "horizontal" || title.Rotation != 0 {
			continue
		}
		for _, other := range source {
			if other.Role != "subtitle" || other.Layout != "horizontal" {
				continue
			}
			overlap := min(title.Box[2], other.Box[2]) - max(title.Box[0], other.Box[0])
			height := title.Box[3] - title.Box[1]
			if overlap > (other.Box[2]-other.Box[0])/2 && other.Box[1] >= title.Box[1]+height*3/4 && other.Box[1] < title.Box[3] && other.Box[3] > title.Box[3] {
				title.Box[3] = other.Box[1]
			}
		}
	}
	return result
}

func (s *coverWorkspace) generateCoverTitle(ctx context.Context, engine *poster.Engine, src image.Image, region poster.Region, progress func(poster.Step)) (image.Image, error) {
	b := image.Rect(region.Box[0], region.Box[1], region.Box[2], region.Box[3])
	crop := image.NewNRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(crop, crop.Bounds(), src, b.Min, draw.Src)
	region.Source, region.Layout, region.Rotation, region.Curve = "", "horizontal", 0, nil
	region.Box = [4]int{0, 0, b.Dx(), b.Dy()}
	guide, err := poster.Render(ctx, image.NewNRGBA(crop.Bounds()), []poster.Region{region}, s.manager.bundle, nil, progress)
	if err != nil {
		return nil, err
	}
	if guide.Logo == nil {
		return nil, errors.New("한글 견본을 만들지 못했습니다")
	}
	return engine.Generate(ctx, crop, guide.Logo, region.Translation, progress)
}
