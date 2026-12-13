package control

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type chapterCapacity struct {
	Limit       int `json:"limit"`
	Available   int `json:"available"`
	ServerQueue int `json:"serverQueue"`
}

type engineError struct {
	status  int
	message string
}

func (e *engineError) Error() string { return fmt.Sprintf("이미지 API %d: %s", e.status, e.message) }

func (q *chapterQueue) request(ctx context.Context, path, contentType string, body []byte, dst any) error {
	method := "GET"
	if contentType != "" {
		method = "POST"
	}
	req, err := http.NewRequestWithContext(ctx, method, q.endpoint+"/api/"+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	key, err := os.ReadFile(filepath.Join(q.manager.root, "data", "native_api", "access-token"))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(string(key)))
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	response, err := q.client.Do(req)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		var detail struct{ Error string }
		if json.NewDecoder(io.LimitReader(response.Body, 4096)).Decode(&detail) != nil {
			detail.Error = response.Status
		}
		return &engineError{response.StatusCode, detail.Error}
	}
	return json.NewDecoder(io.LimitReader(response.Body, 16<<20)).Decode(dst)
}

var errChapterUnsupported = errors.New("서버에서 회차 대기열을 지원하지 않습니다")

func (q *chapterQueue) capacity(ctx context.Context) (chapterCapacity, error) {
	var cap chapterCapacity
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	if err := q.request(ctx, "parallel-pages", "", nil, &cap); err != nil {
		return cap, err
	}
	if cap.ServerQueue != 1 || cap.Limit < 2 || cap.Limit > 10 {
		return cap, errChapterUnsupported
	}
	return cap, nil
}

func (t *chapterTask) wait() error {
	select {
	case <-t.ctx.Done():
		return t.ctx.Err()
	case <-time.After(350 * time.Millisecond):
		return t.current()
	}
}

// Only admission conflicts are retried here. Each reserved upload has a
// stable ID, so a lost POST response can be recovered after a disconnect.
func (t *chapterTask) call(path, contentType string, body []byte, out any) error {
	for {
		if err := t.current(); err != nil {
			return err
		}
		err := t.q.request(t.ctx, path, contentType, body, out)
		if err == nil {
			return nil
		}
		var api *engineError
		if !errors.As(err, &api) {
			return err
		}
		if path == "jobs" && api.status == 409 {
			return t.checkJob()
		}
		if api.status != 429 && api.status != 409 {
			return err
		}
		if err = t.wait(); err != nil {
			return err
		}
	}
}

func (t *chapterTask) post(operation string, value, out any) error {
	raw, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return t.call("jobs/"+t.job+"/"+operation, "application/json", raw, out)
}

// Native can publish "done" immediately before releasing its shared lease.
// Preview reads and presentation writes also briefly contend for this job.
func (t *chapterTask) acquireJob(exclusive bool) (func(), error) {
	for {
		release, err := jobLease(t.q.manager.root, t.job, exclusive)
		if !errors.Is(err, syscall.EWOULDBLOCK) {
			return release, err
		}
		if err := t.wait(); err != nil {
			return nil, err
		}
	}
}

func (t *chapterTask) readJob(name string) (json.RawMessage, error) {
	release, err := t.acquireJob(false)
	if err != nil {
		return nil, err
	}
	defer release()
	return readLockedLibraryJSON(t.q.manager.root, t.job, name)
}

func (t *chapterTask) checkJob() error {
	m := t.q.manager
	source := t.run.spec.Pages[t.index]
	path, err := jobPath(m.root, t.job)
	if err != nil {
		return err
	}
	st, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !st.IsDir() {
		return fmt.Errorf("잘못된 페이지 경로입니다")
	}
	raw, err := t.readJob("request.json")
	if err != nil {
		return err
	}
	var meta struct {
		PageURL, SourceURL, Target, ReservedID string
		Page                                   int
	}
	if json.Unmarshal(raw, &meta) != nil || meta.Target != t.run.spec.Target ||
		libraryIdentity(meta.PageURL) != libraryIdentity(t.run.spec.PageURL) || meta.SourceURL != source.SourceURL {
		return fmt.Errorf("다른 원본에 연결된 페이지입니다")
	}
	if t.run.spec.Mode == "translate" && source.Job != t.job && (meta.ReservedID != t.job || meta.Page != source.Page) {
		return fmt.Errorf("예약된 페이지 번호가 다릅니다")
	}
	return nil
}

func (t *chapterTask) submit() error {
	s := t.run.spec
	p := s.Pages[t.index]
	if err := t.checkJob(); err == nil || p.Job == t.job || !os.IsNotExist(err) {
		return err
	}
	raw, err := os.ReadFile(t.run.file(p.Page, ".image"))
	if err != nil {
		return err
	}
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	fields := map[string]string{
		"reservedID": t.job, "target": s.Target, "parallel": "true", "pageURL": s.PageURL,
		"title": s.Title, "sourceURL": p.SourceURL, "page": strconv.Itoa(p.Page),
		"contextFonts": strconv.FormatBool(!s.Lightweight), "contextReview": strconv.FormatBool(!s.Lightweight),
		"displayGeometry": strconv.FormatBool(!s.Lightweight), "lightweightDisplay": strconv.FormatBool(s.Lightweight),
	}
	if string(s.Dictionary) != "{}" {
		fields["dictionary"] = string(s.Dictionary)
	}
	for key, value := range fields {
		if err = form.WriteField(key, value); err != nil {
			return err
		}
	}
	image, err := form.CreateFormFile("image", "page.png")
	if err != nil {
		return err
	}
	if _, err = image.Write(raw); err != nil {
		return err
	}
	if err = form.Close(); err != nil {
		return err
	}
	var accepted struct{ ID string }
	if err = t.call("jobs", form.FormDataContentType(), body.Bytes(), &accepted); err != nil {
		// The native worker publishes the request before replying. A truncated
		// reply must neither fail this page nor release its slot prematurely.
		if t.current() == nil && t.checkJob() == nil {
			return nil
		}
		return err
	}
	if accepted.ID != "" && accepted.ID != t.job {
		return fmt.Errorf("서버의 작업 ID가 변경되었습니다")
	}
	return t.checkJob()
}

var errTranslationFailed = errors.New("기본 번역 실패")

func (t *chapterTask) translation() error {
	// A committed page that was removed while paused must not be recreated
	// under the old ID, even if its staging image is still present.
	if t.translated {
		return t.checkJob()
	}
	if err := t.submit(); err != nil {
		return err
	}
	if err := t.progress("queued", false); err != nil {
		return err
	}
	for {
		var snapshot struct{ Status, Error string }
		if err := t.call("jobs/"+t.job, "", nil, &snapshot); err != nil {
			return err
		}
		switch snapshot.Status {
		case "done":
			return t.progress("translated", true)
		case "error":
			return fmt.Errorf("%w: %s", errTranslationFailed, snapshot.Error)
		}
		if err := t.progress(snapshot.Status, false); err != nil {
			return err
		}
		if err := t.wait(); err != nil {
			return err
		}
	}
}
