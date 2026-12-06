package control

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/draw"
	_ "image/jpeg"
	"image/png"
	"io"
	"manga-translator/control/internal/poster"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	coverMaxImageBytes = 12 << 20
	coverMaxPixels     = 16_000_000
	coverMaxRegions    = 64
)

type coverPage struct {
	Name   string `json:"name"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	X      int    `json:"x"`
	Y      int    `json:"y"`
}

type coverJob struct {
	ID           string          `json:"id"`
	Title        string          `json:"title"`
	Scope        string          `json:"scope"`
	Direction    string          `json:"direction"`
	Engine       string          `json:"engine"`
	Status       string          `json:"status"`
	Error        string          `json:"error,omitempty"`
	Kept         bool            `json:"kept"`
	UpdatedAt    time.Time       `json:"updatedAt"`
	Width        int             `json:"width"`
	Height       int             `json:"height"`
	Pages        []coverPage     `json:"pages"`
	Regions      []poster.Region `json:"regions"`
	Progress     []poster.Step   `json:"progress"`
	Revision     int             `json:"revision"`
	PendingEdits bool            `json:"pendingEdits,omitempty"`
	Bytes        int64           `json:"bytes"`
}

type coverPolicy struct {
	RetentionDays int `json:"retentionDays"`
}

type coverUpload struct {
	title, scope, direction, engine string
	pages                           []image.Image
}

type coverWorkspace struct {
	root    string
	manager *Manager
	mu      sync.Mutex
	active  map[string]context.CancelFunc
	slot    chan struct{}
	workers sync.WaitGroup
}

type coverTask int

const (
	coverAnalyze coverTask = iota
	coverRender
	coverRecompose
)

func (m *Manager) coverWorkspace() *coverWorkspace {
	m.coverOnce.Do(func() {
		m.covers = &coverWorkspace{root: filepath.Join(m.root, "data", "cover-jobs"), manager: m,
			active: make(map[string]context.CancelFunc), slot: make(chan struct{}, 1)}
		m.covers.recover()
		if m.ctx != nil {
			go m.covers.retentionLoop(m.ctx)
		}
	})
	return m.covers
}

func (s *coverWorkspace) path(id string) (string, error) {
	if !jobIdentifier.MatchString(id) {
		return "", os.ErrNotExist
	}
	p := filepath.Join(s.root, id)
	fi, e := os.Lstat(p)
	if e != nil {
		return "", e
	}
	if !fi.IsDir() || fi.Mode()&os.ModeSymlink != 0 {
		return "", os.ErrNotExist
	}
	return p, nil
}

func (s *coverWorkspace) read(id string) (coverJob, error) {
	var job coverJob
	p, e := s.path(id)
	if e != nil {
		return job, e
	}
	e = readJobMetadata(filepath.Join(p, "job.json"), &job)
	if e == nil && job.ID != id {
		e = os.ErrNotExist
	}
	return job, e
}

func (s *coverWorkspace) save(job coverJob) error {
	return writeJSON(filepath.Join(s.root, job.ID, "job.json"), job)
}

func coverActive(status string) bool { return status == "queued" || status == "running" }

func (s *coverWorkspace) recover() {
	entries, _ := os.ReadDir(s.root)
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".cover-upload-") && entry.IsDir() {
			_ = os.RemoveAll(filepath.Join(s.root, entry.Name()))
			continue
		}
		job, e := s.read(entry.Name())
		if e != nil {
			continue
		}
		if coverActive(job.Status) {
			job.Status = "error"
			job.Error = "앱이 다시 시작되어 작업이 중단됐습니다. 영역을 확인한 뒤 다시 합성하세요."
			_ = s.save(job)
		}
		s.cleanRevisions(job)
	}
}

func (s *coverWorkspace) list() ([]coverJob, error) {
	entries, e := os.ReadDir(s.root)
	if e != nil && !os.IsNotExist(e) {
		return nil, e
	}
	jobs := make([]coverJob, 0, len(entries))
	for _, entry := range entries {
		job, e := s.read(entry.Name())
		if e == nil {
			jobs = append(jobs, job)
		}
	}
	sort.Slice(jobs, func(i, j int) bool { return jobs[i].UpdatedAt.After(jobs[j].UpdatedAt) })
	return jobs, nil
}

func (s *coverWorkspace) policy() (coverPolicy, error) {
	var value coverPolicy
	p := filepath.Join(s.root, "policy.json")
	b, e := os.ReadFile(p)
	if os.IsNotExist(e) {
		return value, nil
	}
	if e != nil {
		return value, e
	}
	e = json.Unmarshal(b, &value)
	if e == nil && (value.RetentionDays < 0 || value.RetentionDays > 365) {
		e = errors.New("보관 기간 설정이 올바르지 않습니다")
	}
	return value, e
}

func (s *coverWorkspace) retentionLoop(ctx context.Context) {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		s.prune(time.Now())
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *coverWorkspace) prune(now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	policy, e := s.policy()
	if e != nil || policy.RetentionDays == 0 {
		return
	}
	jobs, _ := s.list()
	for _, job := range jobs {
		if job.Kept || coverActive(job.Status) || now.Sub(job.UpdatedAt) <= time.Duration(policy.RetentionDays)*24*time.Hour {
			continue
		}
		if e = os.RemoveAll(filepath.Join(s.root, job.ID)); e != nil {
			s.manager.logf("표지 작업 자동 삭제 실패: %v", e)
		}
	}
}

func coverImage(name string, i image.Image) (int64, error) {
	f, e := os.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return 0, e
	}
	encoder := png.Encoder{CompressionLevel: png.BestSpeed}
	e = encoder.Encode(f, i)
	info, stat := f.Stat()
	if e = errors.Join(e, stat, f.Close()); e != nil {
		return 0, e
	}
	return info.Size(), nil
}

func readCoverImage(p string) (image.Image, error) {
	f, e := os.Open(p)
	if e != nil {
		return nil, e
	}
	defer f.Close()
	i, _, e := image.Decode(f)
	return i, e
}

func saveCoverInputs(temp string, u coverUpload, job *coverJob) error {
	for i, img := range u.pages {
		b := img.Bounds()
		job.Width += b.Dx()
		job.Height = max(job.Height, b.Dy())
		if job.Width*job.Height > coverMaxPixels {
			return errors.New("합친 표지의 해상도가 너무 큽니다")
		}
		name := fmt.Sprintf("page-%d.png", i+1)
		size, e := coverImage(filepath.Join(temp, name), img)
		if e != nil {
			return e
		}
		job.Bytes += size
		job.Pages = append(job.Pages, coverPage{Name: name, Width: b.Dx(), Height: b.Dy()})
	}
	if len(job.Pages) == 1 {
		return nil
	}
	spread := image.NewNRGBA(image.Rect(0, 0, job.Width, job.Height))
	x := 0
	for i := range job.Pages {
		page := &job.Pages[i]
		page.X, page.Y = x, (job.Height-page.Height)/2
		if job.Direction == "rtl" {
			page.X = job.Width - x - page.Width
		}
		b := image.Rect(page.X, page.Y, page.X+page.Width, page.Y+page.Height)
		draw.Draw(spread, b, u.pages[i], u.pages[i].Bounds().Min, draw.Src)
		x += page.Width
	}
	size, e := coverImage(filepath.Join(temp, "original.png"), spread)
	job.Bytes += size
	return e
}

func (s *coverWorkspace) create(u coverUpload, analyze bool) (coverJob, error) {
	id, e := coverJobID()
	if e != nil {
		return coverJob{}, e
	}
	if e = os.MkdirAll(s.root, 0700); e != nil {
		return coverJob{}, e
	}
	temp, e := os.MkdirTemp(s.root, ".cover-upload-")
	if e != nil {
		return coverJob{}, e
	}
	defer os.RemoveAll(temp)
	job := coverJob{ID: id, Title: u.title, Scope: u.scope, Direction: u.direction, Engine: u.engine,
		Status: "queued", UpdatedAt: time.Now(), Regions: []poster.Region{}, Progress: []poster.Step{{Action: "작업 대기 중", Phase: "queued"}}}
	if !analyze {
		job.Status = "review"
		job.Progress = []poster.Step{{Action: "확장에서 원본을 가져왔습니다", Phase: "done"}}
	}
	if e = saveCoverInputs(temp, u, &job); e != nil {
		return coverJob{}, e
	}
	if e = writeJSON(filepath.Join(temp, "job.json"), job); e != nil {
		return coverJob{}, e
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if e = os.Rename(temp, filepath.Join(s.root, id)); e != nil {
		return coverJob{}, e
	}
	if analyze {
		s.enqueue(job.ID, coverAnalyze)
	}
	return job, nil
}

func coverJobID() (string, error) {
	secret, e := randomSecret()
	if e != nil {
		return "", e
	}
	return fmt.Sprintf("%s-%s-4%s-8%s-%s", secret[:8], secret[8:12], secret[13:16], secret[17:20], secret[20:32]), nil
}

func (s *coverWorkspace) enqueue(id string, task coverTask) {
	ctx := s.manager.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	ctx, cancel := context.WithCancel(ctx)
	s.active[id] = cancel
	s.workers.Add(1)
	go func() {
		defer s.workers.Done()
		defer cancel()
		select {
		case s.slot <- struct{}{}:
			defer func() { <-s.slot }()
			e := s.process(ctx, id, task)
			s.finish(id, e)
		case <-ctx.Done():
			s.finish(id, ctx.Err())
		}
	}()
}

func (s *coverWorkspace) finish(id string, cause error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.active, id)
	if cause == nil {
		return
	}
	job, e := s.read(id)
	if e != nil {
		return
	}
	job.Status, job.Error, job.UpdatedAt = "error", cause.Error(), time.Now()
	if errors.Is(cause, context.Canceled) {
		job.Status, job.Error = "canceled", "작업이 취소됐습니다. 원본은 남아 있습니다."
	}
	if e = s.save(job); e != nil {
		s.manager.logf("표지 작업 상태 저장 실패: %v", e)
	}
}

func (s *coverWorkspace) update(id string, change func(*coverJob)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	job, e := s.read(id)
	if e != nil {
		return e
	}
	change(&job)
	job.UpdatedAt = time.Now()
	return s.save(job)
}

func coverRevision(n int) string { return fmt.Sprintf("render-%d", n) }

func (s *coverWorkspace) cleanRevisions(job coverJob) {
	dir := filepath.Join(s.root, job.ID)
	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		name := entry.Name()
		if (strings.HasPrefix(name, "render-") || strings.HasPrefix(name, ".cover-render-")) && name != coverRevision(job.Revision) {
			_ = os.RemoveAll(filepath.Join(dir, name))
		}
	}
}

func (s *coverWorkspace) storeResult(ctx context.Context, job coverJob, result poster.Result, background *coverBackground) error {
	if e := ctx.Err(); e != nil {
		return e
	}
	dir := filepath.Join(s.root, job.ID)
	temp, e := os.MkdirTemp(dir, ".cover-render-")
	if e != nil {
		return e
	}
	defer os.RemoveAll(temp)
	var bytes int64
	persist := func(name string, i image.Image) error {
		size, e := coverImage(filepath.Join(temp, name), i)
		bytes += size
		return e
	}
	if e = persist("cover.png", result.Cover); e != nil {
		return e
	}
	if result.Logo != nil {
		if e = persist("logo.png", result.Logo); e != nil {
			return e
		}
	}
	for i, page := range job.Pages {
		b := image.Rect(page.X, page.Y, page.X+page.Width, page.Y+page.Height)
		part := image.NewNRGBA(image.Rect(0, 0, page.Width, page.Height))
		draw.Draw(part, part.Bounds(), result.Cover, b.Min, draw.Src)
		if e = persist(fmt.Sprintf("cover-%d.png", i+1), part); e != nil {
			return e
		}
	}
	if background != nil && background.Key != "" && len(background.Replaced) != 0 {
		if e = persist("restoration.png", background.Patch); e != nil {
			return e
		}
		meta := filepath.Join(temp, "restoration.json")
		if e = writeJSON(meta, background); e != nil {
			return e
		}
		if stat, err := os.Stat(meta); err == nil {
			bytes += stat.Size()
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if e = ctx.Err(); e != nil {
		return e
	}
	current, e := s.read(job.ID)
	if e != nil {
		return e
	}
	current.Revision++
	next := filepath.Join(dir, coverRevision(current.Revision))
	if e = os.Rename(temp, next); e != nil {
		return e
	}
	current.Status, current.Error, current.UpdatedAt = "done", "", time.Now()
	current.PendingEdits = false
	current.Bytes = bytes + coverOriginalSize(dir)
	if e = s.save(current); e != nil {
		_ = os.RemoveAll(next)
		return e
	}
	s.cleanRevisions(current)
	return nil
}

func coverOriginalSize(dir string) int64 {
	var size int64
	for _, name := range []string{"page-1.png", "page-2.png", "original.png"} {
		if fi, e := os.Stat(filepath.Join(dir, name)); e == nil {
			size += fi.Size()
		}
	}
	return size
}

func sourceCoverPath(dir string, job coverJob) string {
	if len(job.Pages) == 1 {
		return filepath.Join(dir, "page-1.png")
	}
	return filepath.Join(dir, "original.png")
}

func coverReadImagePart(r io.Reader, remaining *int) (image.Image, error) {
	b, e := io.ReadAll(io.LimitReader(r, coverMaxImageBytes+1))
	if e != nil {
		return nil, e
	}
	return coverDecodeImage(b, remaining)
}
