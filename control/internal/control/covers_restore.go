package control

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"manga-translator/control/internal/poster"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const coverSegmentationModel = "models/manga-text-segmentation/segment.onnx"

var errCoverBackgroundUnavailable = errors.New("저장한 편집을 이미지에 반영하려면 렌더링하세요")

type coverMaskRegion struct {
	ID  string `json:"id"`
	Box [4]int `json:"box"`
	Ink string `json:"ink,omitempty"`
}

type coverBackground struct {
	Key      string          `json:"key"`
	Replaced map[string]bool `json:"replaced"`
	Patch    image.Image     `json:"-"`
}

func coverMaskRegions(regions []poster.Region) []coverMaskRegion {
	var targets []coverMaskRegion
	for _, r := range regions {
		if r.TitlePart && r.Enabled && strings.TrimSpace(r.Translation) != "" {
			targets = append(targets, coverMaskRegion{r.ID, r.MaskBounds(), r.SourceInk})
		}
	}
	return targets
}

func coverBackgroundKey(srcPath string, targets []coverMaskRegion) string {
	file, err := os.Open(srcPath)
	if err != nil {
		return ""
	}
	defer file.Close()
	hash := sha256.New()
	_, _ = io.WriteString(hash, "cover-restoration-v1\n")
	if err = json.NewEncoder(hash).Encode(targets); err != nil {
		return ""
	}
	if _, err = io.Copy(hash, file); err != nil {
		return ""
	}
	return fmt.Sprintf("%x", hash.Sum(nil))
}

func (s *coverWorkspace) cachedBackground(job coverJob, key string) (coverBackground, string) {
	var cached coverBackground
	if key == "" || job.Revision <= 0 {
		return cached, ""
	}
	dir := filepath.Join(s.root, job.ID, coverRevision(job.Revision))
	if err := readJobMetadata(filepath.Join(dir, "restoration.json"), &cached); err != nil || cached.Key != key || len(cached.Replaced) == 0 {
		return cached, ""
	}
	path := filepath.Join(dir, "restoration.png")
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
		return cached, ""
	}
	return cached, path
}

func (s *coverWorkspace) canRecompose(job coverJob) bool {
	if job.Revision <= 0 || validateCoverRegions(job, job.Regions, true) != nil {
		return false
	}
	// Keep an existing generated logo until the user explicitly renders with fonts.
	for _, step := range job.Progress {
		if strings.HasPrefix(step.Model, "Qwen-Image") {
			return false
		}
	}
	targets := coverMaskRegions(job.Regions)
	if len(targets) == 0 {
		return true
	}
	sourcePath := sourceCoverPath(filepath.Join(s.root, job.ID), job)
	_, path := s.cachedBackground(job, coverBackgroundKey(sourcePath, targets))
	return path != ""
}

func (s *coverWorkspace) restoreBackground(ctx context.Context, job coverJob, sourcePath string, source image.Image, allowModel bool, progress func(poster.Step)) (*coverBackground, error) {
	targets := coverMaskRegions(job.Regions)
	if len(targets) == 0 {
		return nil, nil
	}
	key := coverBackgroundKey(sourcePath, targets)
	if cached, path := s.cachedBackground(job, key); path != "" {
		patch, err := readCoverImage(path)
		if err == nil && patch.Bounds().Size() == source.Bounds().Size() {
			cached.Patch = patch
			progress(poster.Step{Action: "저장된 복원 배경을 사용하는 중", Phase: "restore"})
			return &cached, nil
		}
	}
	if !allowModel {
		return nil, errCoverBackgroundUnavailable
	}
	patch, replaced, err := s.manager.restoreCoverTitle(ctx, sourcePath, source, targets, progress)
	if err != nil {
		return nil, err
	}
	return &coverBackground{Key: key, Replaced: replaced, Patch: patch}, nil
}

func (m *Manager) restoreCoverTitle(ctx context.Context, srcPath string, source image.Image, targets []coverMaskRegion, progress func(poster.Step)) (image.Image, map[string]bool, error) {
	m.mu.Lock()
	settings := m.settings
	if m.coverGPU || m.busy || m.phase == "starting" || m.updatePending {
		m.mu.Unlock()
		return nil, nil, errors.New("이미지 복원 엔진이 다른 작업 중입니다")
	}
	m.coverGPU = true
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		m.coverGPU = false
		m.mu.Unlock()
	}()

	if err := regularCoverAsset(m.root, coverSegmentationModel); err != nil {
		return nil, nil, errors.New("표지 획 분석에 사용할 만화 글자 분할 모델이 없습니다")
	}
	if err := regularCoverAsset(m.root, "models/manga-text-segmentation/model.safetensors"); err != nil {
		return nil, nil, errors.New("표지 획 분석에 사용할 만화 글자 분할 가중치가 없습니다")
	}
	var gpu GPUInfo
	var err error
	if usesGPU(settings) {
		gpu, err = selectedGPU(settings, executionGPUs(probeGPUs()))
		if err != nil {
			return nil, nil, err
		}
	}
	request := map[string]any{"threads": settings.Threads, "segmentation_model": coverSegmentationModel, "regions": targets}
	if err := m.configureRestoration(request, settings, gpu); err != nil {
		return nil, nil, err
	}
	model, _ := request["inpaint_model"].(string)
	if model == "" || regularCoverAsset(m.root, model) != nil {
		return nil, nil, errors.New("표지 복원에 사용할 Manga LaMa 모델이 없습니다")
	}
	if request["inpaint_execution"] != "cpu" && gpu.MemoryFree != nil && *gpu.MemoryFree < 2<<30 {
		return nil, nil, errors.New("Manga LaMa를 실행할 GPU 여유 메모리가 부족합니다")
	}
	if library, _ := request["inpaint_library"].(string); library != "" {
		if err := regularCoverAsset(m.root, library); err != nil {
			return nil, nil, errors.New("Manga LaMa CUDA 런타임을 찾을 수 없습니다")
		}
	} else {
		request["inpaint_gpu_index"] = onnxGPUIndex(settings, gpu)
	}
	if rt := m.runtimeForSettings("ort", settings); rt != nil && rt.Library != "" {
		request["ort_library"] = rt.Library
		if rt.Backend == "directml" || rt.Backend == "cuda" {
			request["segmentation_execution"] = rt.Backend
			request["segmentation_gpu_index"] = onnxGPUIndex(settings, gpu)
		}
	}
	exe := "manga-translator-server"
	if strings.HasPrefix(m.platform, "windows-") {
		exe += ".exe"
	}
	binary := filepath.Join(m.root, "bin", exe)
	if _, err := os.Stat(binary); err != nil {
		return nil, nil, errors.New("표지 복원을 실행할 네이티브 엔진이 없습니다")
	}
	libs, err := m.runtimeLibraryDirs("vision")
	if err != nil {
		return nil, nil, err
	}
	temp := filepath.Join(m.root, "data", "cover-temp")
	if err := os.MkdirAll(temp, 0700); err != nil {
		return nil, nil, err
	}
	if err := os.MkdirAll(filepath.Join(m.root, "data", "tmp"), 0700); err != nil {
		return nil, nil, err
	}
	work, err := os.MkdirTemp(temp, "restore-")
	if err != nil {
		return nil, nil, err
	}
	defer os.RemoveAll(work)
	input := filepath.Join(work, "original.png")
	if err := os.Link(srcPath, input); err != nil {
		if _, err := coverImage(input, source); err != nil {
			return nil, nil, err
		}
	}
	if err := writeJSON(filepath.Join(work, "request.json"), request); err != nil {
		return nil, nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 150*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, "--cover-restore", m.root, work)
	cmd.Dir = m.root
	cmd.Env = processEnvironment(m.root, libs)
	configureProcess(cmd)
	progress(poster.Step{Model: "Manga LaMa", Action: "원문 글자 마스크와 배경을 복원하는 중", Phase: "restore"})
	if output, err := cmd.CombinedOutput(); err != nil {
		if ctx.Err() != nil {
			return nil, nil, ctx.Err()
		}
		message := strings.TrimSpace(string(output))
		if strings.Contains(message, "Usage: manga-translator-server") {
			return nil, nil, errors.New("표지 복원을 지원하는 네이티브 엔진으로 업데이트하세요")
		}
		if len(message) > 420 {
			message = message[len(message)-420:]
		}
		return nil, nil, fmt.Errorf("Manga LaMa 복원 실행 실패: %w %s", err, message)
	}
	report, err := os.ReadFile(filepath.Join(work, "result.json"))
	if err != nil {
		return nil, nil, err
	}
	var result struct {
		Restored []string
	}
	if err := json.Unmarshal(report, &result); err != nil {
		return nil, nil, err
	}
	background, err := os.Open(filepath.Join(work, "restored.png"))
	if err != nil {
		return nil, nil, err
	}
	defer background.Close()
	patch, err := png.Decode(background)
	if err != nil || patch.Bounds().Size() != source.Bounds().Size() {
		return nil, nil, errors.New("표지 복원 이미지의 크기가 원본과 일치하지 않습니다")
	}
	applied := make(map[string]bool, len(targets))
	for _, id := range result.Restored {
		applied[id] = true
	}
	if len(applied) < len(targets) {
		progress(poster.Step{Action: "획이 확인되지 않은 일부 영역은 기본 복원으로 처리합니다", Phase: "restore"})
	}
	return patch, applied, nil
}

func regularCoverAsset(root, relative string) error {
	p, err := safeDestination(root, relative)
	if err != nil {
		return err
	}
	info, err := os.Stat(p)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("표지 복원 파일을 확인할 수 없습니다: %s", relative)
	}
	return nil
}
