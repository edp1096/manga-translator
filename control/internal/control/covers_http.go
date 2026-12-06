package control

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"io"
	"io/fs"
	"manga-translator/control/internal/poster"
	"math"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

func (m *Manager) coverRoutes(mux *http.ServeMux) {
	s := m.coverWorkspace()
	mux.HandleFunc("GET /api/covers", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		jobs, err := s.list()
		policy, policyErr := s.policy()
		s.mu.Unlock()
		if err = errors.Join(err, policyErr); err != nil {
			coverError(w, err)
			return
		}
		for i := range jobs {
			jobs[i].Regions, jobs[i].Progress = nil, nil
		}
		respond(w, map[string]any{"jobs": jobs, "retentionDays": policy.RetentionDays, "engine": m.coverEngineState()}, 200)
	})
	mux.HandleFunc("GET /api/covers/fonts", func(w http.ResponseWriter, r *http.Request) { respond(w, poster.Fonts(), 200) })
	mux.HandleFunc("GET /api/covers/fonts/{id}", func(w http.ResponseWriter, r *http.Request) {
		name := poster.FontAsset(r.PathValue("id"))
		if name == "" || m.bundle == nil {
			http.NotFound(w, r)
			return
		}
		content, err := fs.ReadFile(m.bundle, name)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "font/"+strings.TrimPrefix(filepath.Ext(name), "."))
		w.Header().Set("Cache-Control", "private, max-age=86400")
		_, _ = w.Write(content)
	})
	upload := func(w http.ResponseWriter, r *http.Request, analyze bool) {
		u, err := readCoverUpload(w, r)
		if err != nil {
			respond(w, map[string]string{"error": err.Error()}, http.StatusBadRequest)
			return
		}
		job, err := s.create(u, analyze)
		if err != nil {
			coverError(w, err)
			return
		}
		respond(w, map[string]string{"id": job.ID}, http.StatusAccepted)
	}
	mux.HandleFunc("POST /api/covers", func(w http.ResponseWriter, r *http.Request) { upload(w, r, true) })
	mux.HandleFunc("POST /api/covers/import", func(w http.ResponseWriter, r *http.Request) {
		if !m.coverImportAllowed(r) {
			respond(w, map[string]string{"error": "관리 앱에 연결된 확장에서 보내세요."}, http.StatusForbidden)
			return
		}
		upload(w, r, false)
	})
	mux.HandleFunc("GET /api/covers/{id}", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		job, err := s.read(r.PathValue("id"))
		s.mu.Unlock()
		if err != nil {
			coverError(w, err)
			return
		}
		respond(w, job, 200)
	})
	mux.HandleFunc("GET /api/covers/{id}/image/{asset}", s.serveImage)
	edit := func(w http.ResponseWriter, r *http.Request, render bool) {
		var body struct {
			Regions []poster.Region `json:"regions"`
		}
		if !decodeLimited(w, r, &body, 256<<10) {
			return
		}
		if !render {
			job, err := s.saveEdits(r.PathValue("id"), body.Regions)
			if err != nil {
				coverError(w, err)
				return
			}
			status := http.StatusOK
			if coverActive(job.Status) {
				status = http.StatusAccepted
			}
			respond(w, job, status)
			return
		}
		job, err := s.queueExisting(r.PathValue("id"), body.Regions, nil)
		if err != nil {
			coverError(w, err)
			return
		}
		respond(w, job, http.StatusAccepted)
	}
	mux.HandleFunc("POST /api/covers/{id}/edits", func(w http.ResponseWriter, r *http.Request) {
		edit(w, r, false)
	})
	mux.HandleFunc("POST /api/covers/{id}/render", func(w http.ResponseWriter, r *http.Request) {
		edit(w, r, true)
	})
	mux.HandleFunc("POST /api/covers/{id}/reanalyze", func(w http.ResponseWriter, r *http.Request) {
		var options coverReanalysis
		if !decode(w, r, &options) {
			return
		}
		job, err := s.queueExisting(r.PathValue("id"), nil, &options)
		if err != nil {
			coverError(w, err)
			return
		}
		respond(w, job, http.StatusAccepted)
	})
	mux.HandleFunc("POST /api/covers/{id}/keep", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Keep bool `json:"keep"`
		}
		if !decode(w, r, &body) {
			return
		}
		coverAction(w, s.update(r.PathValue("id"), func(job *coverJob) { job.Kept = body.Keep }))
	})
	mux.HandleFunc("POST /api/covers/{id}/cancel", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		if cancel := s.active[r.PathValue("id")]; cancel != nil {
			cancel()
		}
		s.mu.Unlock()
		coverAction(w, nil)
	})
	mux.HandleFunc("POST /api/covers/delete", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			IDs []string `json:"ids"`
		}
		if !decodeLimited(w, r, &body, jobBatchBodyLimit) {
			return
		}
		removed, err := s.delete(body.IDs)
		if err != nil {
			respond(w, map[string]any{"deleted": removed, "error": err.Error()}, http.StatusConflict)
			return
		}
		respond(w, map[string]any{"deleted": removed}, http.StatusOK)
	})
	mux.HandleFunc("POST /api/covers/policy", func(w http.ResponseWriter, r *http.Request) {
		var policy coverPolicy
		if !decode(w, r, &policy) {
			return
		}
		if policy.RetentionDays < 0 || policy.RetentionDays > 365 {
			respond(w, map[string]string{"error": "자동 정리 기간은 0~365일로 입력하세요."}, http.StatusBadRequest)
			return
		}
		s.mu.Lock()
		err := writeJSON(filepath.Join(s.root, "policy.json"), policy)
		s.mu.Unlock()
		coverAction(w, err)
	})
	mux.HandleFunc("POST /api/covers/open-models", func(w http.ResponseWriter, r *http.Request) {
		host, _, _ := net.SplitHostPort(r.RemoteAddr)
		if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
			respond(w, map[string]string{"error": "서버에서 모델 폴더를 여세요."}, http.StatusForbidden)
			return
		}
		p, err := safeDestination(m.root, "models/cover")
		if err == nil {
			err = os.MkdirAll(p, 0700)
		}
		if err == nil {
			err = openFolder(p)
		}
		coverAction(w, err)
	})
}

func (m *Manager) coverImportAllowed(r *http.Request) bool {
	id := r.Header.Get("X-Manga-Extension")
	origin := r.Header.Get("Origin")
	bearer, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	return ok && id != "" && id == m.extensionID && (origin == "" || origin == "chrome-extension://"+id) &&
		(m.matchesCredential("data/native_api/access-token", bearer) || m.deviceAPIAccess(bearer))
}

type coverReanalysis struct {
	Scope  string  `json:"scope"`
	Engine string  `json:"engine"`
	Title  *string `json:"title"`
}

func coverError(w http.ResponseWriter, err error) {
	status := http.StatusConflict
	if errors.Is(err, os.ErrNotExist) {
		status = http.StatusNotFound
		err = errors.New("표지 작업을 찾지 못했습니다")
	}
	respond(w, map[string]string{"error": err.Error()}, status)
}

func coverAction(w http.ResponseWriter, err error) {
	if err != nil {
		coverError(w, err)
		return
	}
	respond(w, map[string]bool{"ok": true}, http.StatusOK)
}

func readCoverUpload(w http.ResponseWriter, r *http.Request) (coverUpload, error) {
	var u coverUpload
	r.Body = http.MaxBytesReader(w, r.Body, 2*coverMaxImageBytes+(64<<10))
	reader, err := r.MultipartReader()
	if err != nil {
		return u, errors.New("PNG 또는 JPG 이미지를 선택하세요")
	}
	remaining := coverMaxPixels
	for {
		part, err := reader.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			return u, fmt.Errorf("이미지를 읽지 못했습니다: %w", err)
		}
		switch part.FormName() {
		case "pages":
			if len(u.pages) == 2 {
				return u, errors.New("표지는 한 장 또는 두 장을 선택하세요")
			}
			img, err := coverReadImagePart(part, &remaining)
			if err != nil {
				return u, err
			}
			u.pages = append(u.pages, img)
		case "title", "scope", "direction", "engine":
			data, err := io.ReadAll(io.LimitReader(part, 513))
			if err != nil || len(data) > 512 || !utf8.Valid(data) {
				return u, errors.New("표지 번역 설정이 올바르지 않습니다")
			}
			value := strings.TrimSpace(string(data))
			switch part.FormName() {
			case "title":
				u.title = value
			case "scope":
				u.scope = value
			case "direction":
				u.direction = value
			case "engine":
				u.engine = value
			}
		}
		if err := part.Close(); err != nil {
			return u, err
		}
	}
	if len(u.pages) == 0 {
		return u, errors.New("표지를 한 장 또는 두 장 선택하세요")
	}
	if u.scope == "" {
		u.scope = "title"
	}
	if u.direction == "" {
		u.direction = "rtl"
	}
	if u.engine == "" {
		u.engine = "auto"
	}
	if (u.scope != "title" && u.scope != "subtitle" && u.scope != "poster") || (u.direction != "rtl" && u.direction != "ltr") ||
		(u.engine != "auto" && u.engine != "font" && u.engine != "turbo") || utf8.RuneCountInString(u.title) > 120 || strings.ContainsAny(u.title, "\r\n\x00") {
		return u, errors.New("표지 번역 설정이 올바르지 않습니다")
	}
	return u, nil
}

func coverDecodeImage(b []byte, remaining *int) (image.Image, error) {
	if len(b) > coverMaxImageBytes {
		return nil, errors.New("이미지 한 장은 12 MiB 이하여야 합니다")
	}
	cfg, family, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil || (family != "png" && family != "jpeg") {
		return nil, errors.New("PNG 또는 JPG 이미지만 처리할 수 있습니다")
	}
	if cfg.Width < 8 || cfg.Height < 8 || cfg.Width > 8192 || cfg.Height > 8192 || cfg.Width*cfg.Height > *remaining {
		return nil, errors.New("표지 해상도가 지원 범위를 벗어납니다")
	}
	*remaining -= cfg.Width * cfg.Height
	img, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, errors.New("이미지를 디코딩하지 못했습니다")
	}
	return img, nil
}

var coverRegionID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,48}$`)
var coverColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func coverRoleAllowed(scope, role string) bool {
	switch role {
	case "title":
		return true
	case "subtitle":
		return scope == "subtitle" || scope == "poster"
	case "copy", "credit":
		return scope == "poster"
	}
	return false
}

func validCoverBox(box [4]int, width, height int) bool {
	l, t, right, bottom := box[0], box[1], box[2], box[3]
	return l >= 0 && t >= 0 && l <= width && t <= height && right <= width && bottom <= height && right >= l+4 && bottom >= t+4
}

func validateCoverRegions(job coverJob, regions []poster.Region, rendering bool) error {
	if len(regions) > coverMaxRegions {
		return fmt.Errorf("영역은 최대 %d개까지 편집할 수 있습니다", coverMaxRegions)
	}
	seen := make(map[string]bool, len(regions))
	fonts := make(map[string]bool)
	for _, font := range poster.Fonts() {
		fonts[font.ID] = true
	}
	for _, r := range regions {
		l, t, right, bottom := r.Box[0], r.Box[1], r.Box[2], r.Box[3]
		if !coverRegionID.MatchString(r.ID) || seen[r.ID] || !coverRoleAllowed(job.Scope, r.Role) || !validCoverBox(r.Box, job.Width, job.Height) {
			return errors.New("영역 위치나 처리 범위가 올바르지 않습니다")
		}
		if r.MaskBox != nil && !validCoverBox(*r.MaskBox, job.Width, job.Height) {
			return errors.New("마스킹 영역은 표지 이미지 안에서 가로·세로 각각 4px 이상이어야 합니다")
		}
		seen[r.ID] = true
		if len(r.Translation) > 2400 || len(r.Source) > 2400 || math.IsNaN(r.Rotation) || math.Abs(r.Rotation) > 180 ||
			(r.Layout != "" && r.Layout != "horizontal" && r.Layout != "vertical" && r.Layout != "curve" && r.Layout != "arc" && r.Layout != "ellipse") ||
			(r.Font != "" && r.Font != "auto" && !fonts[r.Font]) {
			return errors.New("문구 또는 글꼴 설정이 올바르지 않습니다")
		}
		for _, color := range []string{r.Ink, r.Outline, r.Glow, r.SourceInk} {
			if color != "" && !coverColor.MatchString(color) {
				return errors.New("글자색은 #RRGGBB 형식으로 입력하세요")
			}
		}
		if len(r.Curve) > 24 || (rendering && r.Enabled && r.Layout == "curve" && len(r.Curve) < 2) {
			return errors.New("곡선에는 2~24개의 점이 필요합니다")
		}
		for _, pt := range r.Curve {
			if r.Layout == "arc" && r.ArcFromCenter {
				if pt[0] < 0 || pt[0] > job.Width || pt[1] < 0 || pt[1] > job.Height {
					return errors.New("호의 점은 표지 이미지 안에 배치하세요")
				}
			} else if pt[0] < l || pt[0] > right || pt[1] < t || pt[1] > bottom {
				return errors.New("곡선 점을 글자 영역 안에 배치하세요")
			}
		}
		if rendering && (r.Layout == "arc" || r.Layout == "ellipse") {
			if r.Layout == "ellipse" && (r.EllipseRatio < 25 || r.EllipseRatio > 400) {
				return errors.New("타원호 세로 비율은 25~400% 사이로 입력하세요")
			}
			bounds, ok := poster.ArcBounds(r)
			if !ok {
				if r.Layout == "arc" && r.ArcFromCenter {
					return errors.New("중심에서 떨어진 시작점과 다른 방향의 끝점을 지정하세요")
				}
				return errors.New("호에는 일직선에 있지 않은 서로 다른 세 점이 필요합니다")
			}
			if !bounds.In(image.Rect(0, 0, job.Width, job.Height)) {
				return errors.New("호 전체가 표지 이미지 안에 오도록 점을 옮기세요")
			}
		}
	}
	return nil
}

// editableJob is called with the workspace locked.
func (s *coverWorkspace) editableJob(id string) (coverJob, error) {
	job, err := s.read(id)
	if err != nil {
		return job, err
	}
	if s.active[id] != nil || coverActive(job.Status) {
		return job, errors.New("이 표지 작업은 현재 처리 중입니다")
	}
	return job, nil
}

func (job *coverJob) applyEdits(regions []poster.Region, rendering bool) error {
	// Persist the source bounds even when an older editor only sends Box.
	previous := make(map[string][4]int, len(job.Regions))
	for _, region := range job.Regions {
		previous[region.ID] = region.MaskBounds()
	}
	for i := range regions {
		if regions[i].MaskBox == nil {
			mask, ok := previous[regions[i].ID]
			if !ok {
				mask = regions[i].Box
			}
			regions[i].MaskBox = &mask
		}
	}
	if err := validateCoverRegions(*job, regions, rendering); err != nil {
		return err
	}
	job.Regions = append([]poster.Region{}, regions...)
	if title := coverJobTitle(job.Regions); title != "" {
		job.Title = title
	}
	job.PendingEdits = true
	return nil
}

func (s *coverWorkspace) saveEdits(id string, regions []poster.Region) (coverJob, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	job, err := s.editableJob(id)
	if err != nil {
		return job, err
	}
	if err = job.applyEdits(regions, false); err != nil {
		return job, err
	}
	job.UpdatedAt = time.Now()
	if !s.canRecompose(job) {
		return job, s.save(job)
	}
	err = s.queueJob(&job, coverRecompose)
	return job, err
}

func (s *coverWorkspace) queueExisting(id string, regions []poster.Region, options *coverReanalysis) (coverJob, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	job, err := s.editableJob(id)
	if err != nil {
		return job, err
	}
	if options == nil {
		if err = job.applyEdits(regions, true); err != nil {
			return job, err
		}
	} else {
		if options.Scope != "" {
			if options.Scope != "title" && options.Scope != "subtitle" && options.Scope != "poster" {
				return job, errors.New("잘못된 표지 번역 범위입니다")
			}
			job.Scope = options.Scope
		}
		if options.Engine != "" {
			if options.Engine != "auto" && options.Engine != "font" && options.Engine != "turbo" {
				return job, errors.New("잘못된 표지 처리 방식입니다")
			}
			job.Engine = options.Engine
		}
		if options.Title != nil {
			title := strings.TrimSpace(*options.Title)
			if utf8.RuneCountInString(title) > 120 || strings.ContainsAny(title, "\r\n\x00") {
				return job, errors.New("제목을 한 줄로 입력하세요")
			}
			job.Title = title
		}
		filtered := make([]poster.Region, 0, len(job.Regions))
		for _, region := range job.Regions {
			if coverRoleAllowed(job.Scope, region.Role) {
				filtered = append(filtered, region)
			}
		}
		job.Regions = filtered
		job.PendingEdits = job.Revision > 0
	}
	task := coverRender
	if options != nil {
		task = coverAnalyze
	}
	err = s.queueJob(&job, task)
	return job, err
}

// queueJob is called with the workspace locked.
func (s *coverWorkspace) queueJob(job *coverJob, task coverTask) error {
	job.Status, job.Error, job.UpdatedAt = "queued", "", time.Now()
	job.Progress = []poster.Step{{Action: "작업 대기 중", Phase: "queued"}}
	if err := s.save(*job); err != nil {
		return err
	}
	s.enqueue(job.ID, task)
	return nil
}

func (s *coverWorkspace) delete(ids []string) ([]string, error) {
	if err := validateJobIDs(ids); err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, id := range ids {
		job, e := s.read(id)
		if e != nil {
			return nil, e
		}
		if coverActive(job.Status) || s.active[id] != nil {
			return nil, errors.New("실행 중인 작업은 취소한 후 삭제하세요")
		}
	}
	removed := make([]string, 0, len(ids))
	for _, id := range ids {
		if e := os.RemoveAll(filepath.Join(s.root, id)); e != nil {
			return removed, e
		}
		removed = append(removed, id)
	}
	return removed, nil
}

func (s *coverWorkspace) serveImage(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("asset")
	id := r.PathValue("id")
	s.mu.Lock()
	job, err := s.read(id)
	if err != nil {
		s.mu.Unlock()
		http.NotFound(w, r)
		return
	}
	dir := filepath.Join(s.root, job.ID)
	var target string
	switch name {
	case "original.png":
		target = sourceCoverPath(dir, job)
	case "page-1.png", "page-2.png":
		target = filepath.Join(dir, name)
	case "cover.png", "logo.png", "cover-1.png", "cover-2.png":
		if job.Revision > 0 {
			target = filepath.Join(dir, coverRevision(job.Revision), name)
		}
	}
	if target == "" {
		s.mu.Unlock()
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(target)
	s.mu.Unlock()
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", "image/png")
	http.ServeContent(w, r, name, time.Time{}, f)
}
