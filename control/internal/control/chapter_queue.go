package control

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"time"
)

// A chapter persists its ordered inputs separately from the small progress
// record. The extension can reconnect without uploading completed pages again.
type chapterSpec struct {
	Mode         string          `json:"mode"`
	Parallel     int             `json:"parallel"`
	PageURL      string          `json:"pageURL"`
	Title        string          `json:"title"`
	Target       string          `json:"target"`
	Dictionary   json.RawMessage `json:"dictionary"`
	Lightweight  bool            `json:"lightweightDisplay"`
	Outside      string          `json:"outsideTextMode"`
	Sounds       bool            `json:"soundEffectRestoration"`
	AfterContext bool            `json:"afterContext,omitempty"`
	Pages        []chapterSource `json:"pages"`
}

type chapterSource struct {
	Page         int      `json:"page"`
	SourceURL    string   `json:"sourceURL"`
	Job          string   `json:"job,omitempty"`
	Prior        string   `json:"prior,omitempty"`
	ReviewOnly   bool     `json:"reviewOnly,omitempty"`
	PreviousPage []string `json:"previousPage,omitempty"`
}

type chapterPage struct {
	Page       int    `json:"page"`
	Job        string `json:"job,omitempty"`
	Stage      string `json:"stage"`
	Error      string `json:"error,omitempty"`
	Translated bool   `json:"translated,omitempty"`
	Restart    bool   `json:"restart,omitempty"`
	Applied    int    `json:"applied,omitempty"`
	Pending    int    `json:"pending,omitempty"`
	Conflicts  int    `json:"conflicts,omitempty"`
	busy       bool
}

type chapterSnapshot struct {
	ID       string        `json:"id"`
	Mode     string        `json:"mode"`
	Parallel int           `json:"parallel"`
	State    string        `json:"state"`
	Pages    []chapterPage `json:"pages"`
}

type chapterRun struct {
	dir   string
	owner string
	spec  chapterSpec
	chapterSnapshot
	active    int
	admitting bool
}

type chapterQueue struct {
	manager  *Manager
	endpoint string
	client   *http.Client
	ctx      context.Context
	cancel   context.CancelFunc
	workers  sync.WaitGroup
	// Protects dispatch and checkpoints. Never hold while making a network call.
	mu            sync.Mutex
	runs          map[string]*chapterRun
	limit, active int
	recovering    bool
}

func (m *Manager) chapterQueue() *chapterQueue {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.chapters == nil {
		parent := m.ctx
		if parent == nil {
			parent = context.Background()
		}
		ctx, cancel := context.WithCancel(parent)
		m.chapters = &chapterQueue{
			manager: m, endpoint: fmt.Sprintf("http://127.0.0.1:%d", VisionPort),
			client: &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
			ctx:    ctx, cancel: cancel, runs: make(map[string]*chapterRun),
		}
	}
	return m.chapters
}

func (q *chapterQueue) close() {
	q.mu.Lock()
	q.cancel()
	q.mu.Unlock()
	q.workers.Wait()
}

func (q *chapterQueue) pauseAll() {
	q.mu.Lock()
	defer q.mu.Unlock()
	for _, run := range q.runs {
		if run.State == "running" {
			run.State = "paused"
			q.checkpoint(run)
		}
	}
}

func (r *chapterRun) file(page int, suffix string) string {
	return filepath.Join(r.dir, strconv.Itoa(page)+suffix)
}

func (r *chapterRun) index(page int) int {
	i, ok := slices.BinarySearchFunc(r.Pages, page, func(p chapterPage, n int) int { return p.Page - n })
	if !ok {
		return -1
	}
	return i
}

func (r *chapterRun) snapshot() chapterSnapshot {
	s := r.chapterSnapshot
	s.Pages = slices.Clone(s.Pages)
	return s
}

func (q *chapterQueue) checkpoint(r *chapterRun) error {
	if r.State != "paused" && r.State != "discarding" {
		r.State = "done"
		for _, p := range r.Pages {
			if p.Stage == "error" {
				r.State = "error"
			} else if p.Stage != "done" {
				r.State = "running"
				break
			}
		}
	}
	if err := writeJSON(filepath.Join(r.dir, "state.json"), r.chapterSnapshot); err != nil {
		r.State = "paused"
		q.manager.logf("Chapter %s checkpoint: %v", r.ID, err)
		return err
	}
	return nil
}

func (q *chapterQueue) directory(id string) (string, error) {
	if !jobIdentifier.MatchString(id) {
		return "", fmt.Errorf("잘못된 회차 작업 ID")
	}
	path, err := safeDestination(q.manager.root, "data/native_api/chapters/"+id)
	if err != nil {
		return "", err
	}
	for _, dir := range []string{filepath.Dir(path), path} {
		if info, e := os.Lstat(dir); e == nil && !info.IsDir() {
			return "", fmt.Errorf("잘못된 회차 작업 폴더")
		} else if e != nil && !os.IsNotExist(e) {
			return "", e
		}
	}
	return path, nil
}

// A run owns only its private staging directory. Recheck its location before
// removing it, even when the run was loaded earlier and cached in memory.
func (q *chapterQueue) removeRun(r *chapterRun) error {
	dir, err := q.directory(r.ID)
	if err != nil {
		return err
	}
	if r.active != 0 || dir != r.dir || q.runs[r.ID] != r {
		return fmt.Errorf("회차 작업을 정리할 수 없습니다")
	}
	if err = os.RemoveAll(dir); err != nil {
		return err
	}
	delete(q.runs, r.ID)
	return nil
}

type chapterRequest struct {
	Owner string
	Spec  chapterSpec
}

func (q *chapterQueue) load(id string) (*chapterRun, error) {
	dir, err := q.directory(id)
	if err != nil {
		return nil, err
	}
	if r := q.runs[id]; r != nil {
		return r, nil
	}
	var input chapterRequest
	b, err := os.ReadFile(filepath.Join(dir, "request.json"))
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(b, &input); err != nil {
		return nil, err
	}
	r := &chapterRun{dir: dir, owner: input.Owner, spec: input.Spec}
	b, err = os.ReadFile(filepath.Join(dir, "state.json"))
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(b, &r.chapterSnapshot); err != nil {
		return nil, err
	}
	if r.ID != id || r.Mode != r.spec.Mode || len(r.Pages) != len(r.spec.Pages) || r.Parallel < 1 || r.Parallel > 10 {
		return nil, fmt.Errorf("회차 작업 상태가 올바르지 않습니다")
	}
	for i, p := range r.Pages {
		if p.Page != r.spec.Pages[i].Page || !jobIdentifier.MatchString(p.Job) {
			return nil, fmt.Errorf("페이지 작업 ID가 올바르지 않습니다")
		}
		switch p.Stage {
		case "done", "kinship":
			// A crash may have interrupted cleanup after the final checkpoint.
			os.Remove(r.file(p.Page, ".image"))
		case "error":
		case "upload":
			// The image is atomically renamed before state.json is checkpointed.
			if st, err := os.Lstat(r.file(p.Page, ".image")); err == nil && st.Mode().IsRegular() && st.Size() > 0 && st.Size() <= chapterImageLimit {
				r.Pages[i].Stage = "queued"
			}
		default:
			r.Pages[i].Stage = "queued"
		}
	}
	q.runs[id] = r
	return r, nil
}

// Restart only runs that were active when the controller exited. Paused
// runs stay paused. An accepted native job is reattached by its reserved ID.
func (q *chapterQueue) recoverRuns() {
	dir := filepath.Join(q.manager.root, "data", "native_api", "chapters")
	entries, _ := os.ReadDir(dir)
	if len(entries) == 0 {
		return
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	for _, entry := range entries {
		if !entry.IsDir() || !jobIdentifier.MatchString(entry.Name()) {
			continue
		}
		r, err := q.load(entry.Name())
		if err == nil && r.State == "discarding" && r.active == 0 {
			err = q.removeRun(r)
		}
		if err != nil {
			q.manager.logf("Chapter %s recovery: %v", entry.Name(), err)
		}
	}
	if q.hasRunning() && !q.recovering && q.ctx.Err() == nil {
		q.recovering = true
		q.workers.Add(1)
		go q.recoverCapacity()
	}
}

// A temporary startup failure must not strand a chapter after the reader closes.
func (q *chapterQueue) recoverCapacity() {
	defer q.workers.Done()
	for {
		cap, err := q.capacity(q.ctx)
		q.mu.Lock()
		if err == nil {
			q.limit = cap.Limit
			q.dispatch()
		}
		if err == nil || q.ctx.Err() != nil || errors.Is(err, errChapterUnsupported) || !q.hasRunning() {
			q.recovering = false
			q.mu.Unlock()
			return
		}
		q.mu.Unlock()
		select {
		case <-q.ctx.Done():
		case <-time.After(2 * time.Second):
		}
	}
}

func (q *chapterQueue) hasRunning() bool {
	for _, r := range q.runs {
		if r.State == "running" {
			return true
		}
	}
	return false
}

// An inherited ID may have been reserved in an earlier run that was discarded
// before admission. Only a confirmed missing directory permits a fresh upload.
func (q *chapterQueue) missingJob(id string) bool {
	path, err := jobPath(q.manager.root, id)
	return err == nil && absent(path)
}

func (q *chapterQueue) create(id, owner string, spec chapterSpec, capacity chapterCapacity) (*chapterRun, error) {
	if current, err := q.load(id); err == nil {
		if current.owner != owner || current.State == "discarding" || !sameChapter(current.spec, spec) {
			return nil, fmt.Errorf("이미 다른 작업에 사용된 회차 ID입니다")
		}
		q.limit = capacity.Limit
		q.dispatch()
		return current, nil
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	dir, err := q.directory(id)
	if err != nil {
		return nil, err
	}
	r := &chapterRun{dir: dir, owner: owner, spec: spec}
	r.chapterSnapshot = chapterSnapshot{ID: id, Mode: spec.Mode, Parallel: min(spec.Parallel, len(spec.Pages), capacity.Limit), State: "running"}
	for _, src := range spec.Pages {
		p := chapterPage{Page: src.Page, Job: src.Job, Stage: "queued", Translated: src.ReviewOnly}
		if src.Job == "" || spec.Mode == "translate" && !src.ReviewOnly && q.missingJob(src.Job) {
			p.Job, err = newJobID()
			if err != nil {
				return nil, err
			}
			p.Stage = "upload"
		}
		r.Pages = append(r.Pages, p)
	}
	if err = os.MkdirAll(filepath.Dir(dir), 0700); err != nil {
		return nil, err
	}
	temp, err := os.MkdirTemp(filepath.Dir(dir), ".chapter-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(temp)
	if err = writeJSON(filepath.Join(temp, "request.json"), chapterRequest{owner, spec}); err != nil {
		return nil, err
	}
	if err = writeJSON(filepath.Join(temp, "state.json"), r.chapterSnapshot); err != nil {
		return nil, err
	}
	if err = os.Rename(temp, dir); err != nil {
		return nil, err
	}
	q.runs[id] = r
	q.limit = capacity.Limit
	q.dispatch()
	return r, nil
}

// A slot covers the whole server-side page, through the final durable save.
// Admission of uploaded images stays ordered even when the engine returns 429.
func (q *chapterQueue) dispatch() {
	if q.ctx.Err() != nil {
		return
	}
	for _, r := range q.runs {
		if r.State != "running" || r.admitting {
			continue
		}
		if r.active == 0 && q.active < q.limit && readyForKinship(r.Pages) {
			r.active++
			q.active++
			q.workers.Add(1)
			task := &chapterTask{q: q, run: r}
			go task.finishKinship(r.snapshot().Pages)
			continue
		}
		for i := range r.Pages {
			if q.active >= q.limit {
				return
			}
			if r.active >= r.Parallel {
				break
			}
			p := &r.Pages[i]
			if p.Stage == "upload" {
				break
			}
			if p.busy || p.Stage != "queued" {
				continue
			}
			task := &chapterTask{q: q, run: r, index: i, job: p.Job, translated: p.Translated}
			p.busy = true
			r.active++
			q.active++
			q.workers.Add(1)
			if r.Mode == "translate" && !p.Translated {
				r.admitting = true
				task.admitting = true
				p.Stage = "submitting"
			}
			go task.execute()
			if r.admitting {
				break
			}
		}
	}
}

var errChapterPaused = errors.New("회차 작업 일시 중지")

type chapterTask struct {
	q          *chapterQueue
	run        *chapterRun
	index      int
	job        string
	admitting  bool
	translated bool
	ctx        context.Context
}

func (t *chapterTask) current() error {
	if err := t.ctx.Err(); err != nil {
		return err
	}
	t.q.mu.Lock()
	defer t.q.mu.Unlock()
	if t.run.State != "running" {
		return errChapterPaused
	}
	return nil
}

func (t *chapterTask) progress(stage string, translated bool) error {
	t.q.mu.Lock()
	defer t.q.mu.Unlock()
	r := t.run
	if r.State == "discarding" {
		return errChapterPaused
	}
	p := &r.Pages[t.index]
	p.Stage = stage
	if t.admitting {
		t.admitting = false
		r.admitting = false
		t.q.dispatch()
	}
	if translated && !p.Translated {
		p.Translated = true
		if err := t.q.checkpoint(r); err != nil {
			return err
		}
	}
	if r.State == "paused" {
		return errChapterPaused
	}
	return nil
}

func (t *chapterTask) execute() {
	defer t.q.workers.Done()
	ctx, cancel := context.WithTimeout(t.q.ctx, 30*time.Minute)
	defer cancel()
	t.ctx = ctx
	result, err := t.process()
	q, r := t.q, t.run
	q.mu.Lock()
	defer q.mu.Unlock()
	if t.admitting {
		r.admitting = false
	}
	q.active--
	r.active--
	p := &r.Pages[t.index]
	p.busy = false
	if r.State == "discarding" {
		if r.active == 0 {
			if err := q.removeRun(r); err != nil {
				q.manager.logf("Chapter %s cleanup: %v", r.ID, err)
			}
		}
		q.dispatch()
		return
	}
	p.Restart = errors.Is(err, errTranslationFailed)
	switch {
	case err == nil:
		p.Stage = "done"
		if result.kinship {
			p.Stage = "kinship"
		}
		p.Applied = result.Applied
		p.Pending = len(result.Suggestions)
		p.Conflicts = result.Conflicts
	case !p.Restart && (errors.Is(err, errChapterPaused) || q.ctx.Err() != nil || r.State == "paused"):
		p.Stage = "queued"
	default:
		p.Stage = "error"
		p.Error = err.Error()
	}
	if q.checkpoint(r) == nil && (p.Stage == "done" || p.Stage == "kinship") {
		os.Remove(r.file(p.Page, ".image"))
	}
	q.dispatch()
}
