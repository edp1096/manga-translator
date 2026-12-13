package control

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
)

const chapterRoutePrefix = "/api/library/chapters/"
const chapterImageLimit = 24 << 20

func sameChapter(a, b chapterSpec) bool {
	left, _ := json.Marshal(a)
	right, _ := json.Marshal(b)
	return bytes.Equal(left, right)
}

func (s *chapterSpec) validate() error {
	if (s.Mode != "translate" && s.Mode != "context") || s.Parallel < 1 || s.Parallel > 10 || len(s.Pages) < 1 || len(s.Pages) > 2000 {
		return fmt.Errorf("회차 작업 설정을 확인하세요")
	}
	if libraryIdentity(s.PageURL) == "" || len(s.PageURL) > 8192 || len(s.Title) > 8192 {
		return fmt.Errorf("회차 주소와 제목을 확인하세요")
	}
	switch s.Target {
	case "Korean", "Japanese", "English", "Chinese":
	default:
		return fmt.Errorf("지원하지 않는 번역 언어입니다")
	}
	if s.AfterContext && s.Mode != "translate" {
		return fmt.Errorf("번역 후 문맥 재번역은 기본 번역에서만 사용할 수 있습니다")
	}
	if (s.Mode == "context" || s.AfterContext) && s.Target != "Korean" {
		return fmt.Errorf("문맥 재번역에는 한국어 결과가 필요합니다")
	}
	if len(s.Dictionary) == 0 || string(s.Dictionary) == "null" {
		s.Dictionary = json.RawMessage("{}")
	}
	if len(s.Dictionary) > 2<<20 || s.Dictionary[0] != '{' {
		return fmt.Errorf("명칭 사전을 확인하세요")
	}
	last := 0
	for _, p := range s.Pages {
		if p.ReviewOnly && (!s.AfterContext || p.Job == "") {
			return fmt.Errorf("문맥 재번역할 기존 페이지가 필요합니다")
		}
		if p.Page <= last || p.Page > 100000 || len(p.SourceURL) > 8192 || len(p.PreviousPage) > 4 {
			return fmt.Errorf("페이지 번호와 원본 정보를 확인하세요")
		}
		if (p.Job != "" || s.Mode == "context") && !jobIdentifier.MatchString(p.Job) || p.Prior != "" && !jobIdentifier.MatchString(p.Prior) {
			return fmt.Errorf("페이지 작업 ID가 올바르지 않습니다")
		}
		last = p.Page
	}
	return nil
}

func (m *Manager) chapterRoutes(mux *http.ServeMux) {
	// Even local and cookie-authenticated requests need a paired extension credential.
	route := func(pattern string, handler func(http.ResponseWriter, *http.Request, *chapterQueue, string)) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			key, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
			if !ok || key == "" || !m.matchesCredential("data/native_api/access-token", key) && !m.deviceAPIAccess(key) {
				respond(w, map[string]string{"error": "확장 연결을 확인하세요"}, http.StatusForbidden)
				return
			}
			sum := sha256.Sum256([]byte(key))
			handler(w, r, m.chapterQueue(), hex.EncodeToString(sum[:]))
		})
	}
	route("POST "+chapterRoutePrefix+"{run}", startChapter)
	route("GET "+chapterRoutePrefix+"{run}", chapterStatus)
	route("POST "+chapterRoutePrefix+"{run}/{action}", chapterStatus)
	route("GET "+chapterRoutePrefix+"{run}/pages/{page}", chapterPageResult)
	route("POST "+chapterRoutePrefix+"{run}/pages/{page}", uploadChapterPage)
}

func startChapter(w http.ResponseWriter, r *http.Request, q *chapterQueue, owner string) {
	var spec chapterSpec
	if !decodeLimited(w, r, &spec, 8<<20) {
		return
	}
	if err := spec.validate(); err != nil {
		respond(w, map[string]string{"error": err.Error()}, 400)
		return
	}
	cap, err := q.capacity(r.Context())
	if err != nil {
		action(w, err)
		return
	}
	q.mu.Lock()
	run, err := q.create(r.PathValue("run"), owner, spec, cap)
	if err != nil {
		q.mu.Unlock()
		action(w, err)
		return
	}
	snapshot := run.snapshot()
	q.mu.Unlock()
	respond(w, snapshot, 202)
}

func (q *chapterQueue) lookup(w http.ResponseWriter, r *http.Request, owner string) *chapterRun {
	run, err := q.load(r.PathValue("run"))
	if err != nil || run.owner != owner || run.State == "discarding" && r.PathValue("action") != "discard" {
		respond(w, map[string]string{"error": "회차 작업을 찾을 수 없습니다"}, 404)
		return nil
	}
	return run
}

func (q *chapterQueue) resume(r *chapterRun) error {
	if r.State == "running" {
		q.dispatch()
		return nil
	}
	if r.State == "done" {
		return nil
	}
	for i := range r.Pages {
		p := &r.Pages[i]
		if p.busy || p.Stage != "error" && !p.Restart {
			continue
		}
		if r.spec.Mode == "translate" && !p.Translated {
			// A failed native job is immutable. A dropped response, in contrast,
			// must reconnect to the original ID and never submit a second copy.
			if p.Restart || r.spec.Pages[i].Job == p.Job && q.missingJob(p.Job) {
				id, err := newJobID()
				if err != nil {
					return err
				}
				p.Job = id
				p.Restart = false
			}
			if absent(r.file(p.Page, ".image")) && r.spec.Pages[i].Job != p.Job {
				p.Stage = "upload"
				p.Error = ""
				continue
			}
		}
		p.Stage = "queued"
		p.Error = ""
	}
	r.State = "running"
	if err := q.checkpoint(r); err != nil {
		return err
	}
	q.dispatch()
	return nil
}

func chapterStatus(w http.ResponseWriter, r *http.Request, q *chapterQueue, owner string) {
	method := r.PathValue("action")
	if method == "resume" {
		cap, err := q.capacity(r.Context())
		if err != nil {
			action(w, err)
			return
		}
		q.mu.Lock()
		q.limit = cap.Limit
		q.mu.Unlock()
	}
	q.mu.Lock()
	run := q.lookup(w, r, owner)
	if run == nil {
		q.mu.Unlock()
		return
	}
	var err error
	switch method {
	case "":
	case "pause":
		if run.State == "running" {
			run.State = "paused"
			err = q.checkpoint(run)
		}
	case "resume":
		err = q.resume(run)
	case "discard":
		run.State = "discarding"
		if err = q.checkpoint(run); err == nil && run.active == 0 {
			err = q.removeRun(run)
		}
	case "finish":
		if run.active > 0 || run.State != "done" {
			err = fmt.Errorf("회차 처리가 끝나지 않았습니다")
		} else {
			err = q.removeRun(run)
		}
	default:
		err = fmt.Errorf("지원하지 않는 회차 작업입니다")
	}
	snapshot := run.snapshot()
	q.mu.Unlock()
	if err != nil {
		action(w, err)
		return
	}
	respond(w, snapshot, 200)
}

func uploadChapterPage(w http.ResponseWriter, r *http.Request, q *chapterQueue, owner string) {
	page, _ := strconv.Atoi(r.PathValue("page"))
	failed := r.URL.Query().Get("failed") == "1"
	limit := int64(chapterImageLimit)
	if failed {
		limit = 4096
	}
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if err != nil || len(b) == 0 {
		respond(w, map[string]string{"error": "원본 이미지가 없거나 24MiB 제한을 넘었습니다"}, 400)
		return
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	run := q.lookup(w, r, owner)
	if run == nil {
		return
	}
	i := run.index(page)
	if run.Mode != "translate" || i < 0 {
		http.NotFound(w, r)
		return
	}
	p := &run.Pages[i]
	accepted := false
	if p.Stage == "upload" {
		if failed {
			p.Stage = "error"
			p.Error = string(b)
		} else {
			if err := atomicBytes(run.file(page, ".image"), b, 0600); err != nil {
				action(w, err)
				return
			}
			accepted = true
			p.Stage = "queued"
		}
		if err := q.checkpoint(run); err != nil {
			action(w, err)
			return
		}
		q.dispatch()
	}
	respond(w, map[string]bool{"ok": true, "accepted": accepted}, 200)
}

func chapterPageResult(w http.ResponseWriter, r *http.Request, q *chapterQueue, owner string) {
	page, _ := strconv.Atoi(r.PathValue("page"))
	q.mu.Lock()
	run := q.lookup(w, r, owner)
	if run == nil {
		q.mu.Unlock()
		return
	}
	i := run.index(page)
	if i < 0 {
		q.mu.Unlock()
		http.NotFound(w, r)
		return
	}
	p := run.Pages[i]
	q.mu.Unlock()
	if p.Stage != "done" {
		action(w, fmt.Errorf("아직 페이지 처리가 끝나지 않았습니다"))
		return
	}
	data, err := q.manager.editorData(p.Job)
	if err != nil {
		action(w, err)
		return
	}
	delete(data, "baseResult")
	data["version"] = resultVersion(data["result"].(json.RawMessage))
	data["job"] = p.Job
	data["bubbles"] = data["geometry"]
	delete(data, "geometry")
	if raw, ok := data["restoration"].(json.RawMessage); ok {
		var mask map[string]json.RawMessage
		if json.Unmarshal(raw, &mask) == nil {
			delete(mask, "cacheKey")
			data["restoration"] = mask
		} else {
			delete(data, "restoration")
		}
	}
	data["applied"] = p.Applied
	data["conflicts"] = p.Conflicts
	data["reviewOnly"] = run.spec.Pages[i].ReviewOnly
	if p.Pending > 0 {
		review, err := run.readReview(page, p.Job)
		if err != nil {
			action(w, err)
			return
		}
		data["suggestions"] = review.Suggestions
	}
	respond(w, data, 200)
}
