package control

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type heldReview struct {
	page  int
	reply chan int
}

type contextChapterTest struct {
	t                    *testing.T
	root, auth, endpoint string
	body                 []byte
	handler              http.Handler
	queue                *chapterQueue
	reviews              chan heldReview
	active               atomic.Int32
}

func newContextChapterTest(t *testing.T, count, parallel int) *contextChapterTest {
	t.Helper()
	f := &contextChapterTest{t: t, root: t.TempDir(), reviews: make(chan heldReview, count)}
	spec := chapterSpec{Mode: "context", Parallel: parallel, Target: "Korean", PageURL: "https://reader.test/chapter-1"}
	pages := map[string]int{}
	for n := 1; n <= count; n++ {
		id := fixtureJob(t, f.root, n, false)
		pages[id] = n
		p := chapterSource{Page: n, Job: id, SourceURL: fmt.Sprintf("https://reader.test/%d.png", n)}
		spec.Pages = append(spec.Pages, p)
		dir, err := jobPath(f.root, id)
		if err != nil {
			t.Fatal(err)
		}
		if err = writeJSON(filepath.Join(dir, "request.json"), map[string]any{"page": n, "sourceURL": p.SourceURL, "pageURL": spec.PageURL, "target": spec.Target}); err != nil {
			t.Fatal(err)
		}
		const result = `{"width":100,"height":200,"target":"Korean","regions":[{"id":1,"type":"text","text":"こんにちは","translation":"안녕"}]}`
		if err = os.WriteFile(filepath.Join(dir, "result.json"), []byte(result), 0600); err != nil {
			t.Fatal(err)
		}
	}
	var err error
	if f.body, err = json.Marshal(spec); err != nil {
		t.Fatal(err)
	}
	token := strings.Repeat("x", 64)
	if err = os.WriteFile(filepath.Join(f.root, "data/native_api/access-token"), []byte(token), 0600); err != nil {
		t.Fatal(err)
	}
	f.auth = "Bearer " + token

	native := http.NewServeMux()
	native.HandleFunc("GET /api/parallel-pages", func(w http.ResponseWriter, r *http.Request) {
		respond(w, chapterCapacity{Available: 10, Limit: 10, ServerQueue: 1}, 200)
	})
	native.HandleFunc("POST /api/jobs/{id}/context-review", func(w http.ResponseWriter, r *http.Request) {
		call := heldReview{page: pages[r.PathValue("id")], reply: make(chan int, 1)}
		var body struct {
			Parallel bool
			Result   struct{ Regions []reviewLine }
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil || !body.Parallel || len(body.Result.Regions) != 1 || call.page == 0 {
			t.Errorf("unexpected context request for %s", r.URL)
			http.Error(w, "invalid request", 400)
			return
		}
		if n := f.active.Add(1); n > int32(parallel) {
			t.Errorf("%d simultaneous requests, limit %d", n, parallel)
		}
		defer f.active.Add(-1)
		select {
		case f.reviews <- call:
		case <-t.Context().Done():
			return
		}
		select {
		case code := <-call.reply:
			if code != 200 {
				respond(w, map[string]string{"error": "review failed"}, code)
				return
			}
			respond(w, []chapterChange{{ID: 1, Text: "こんにちは", Before: "안녕", Translation: "안녕하세요", Apply: false}}, 200)
		case <-t.Context().Done():
		}
	})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != f.auth {
			http.Error(w, "bad token", 403)
			return
		}
		native.ServeHTTP(w, r)
	}))
	t.Cleanup(server.Close)
	f.endpoint = server.URL
	f.connect()
	return f
}

func (f *contextChapterTest) connect() {
	m := &Manager{root: f.root, network: NetworkConfig{Listen: "0.0.0.0", PublicHost: "spark.test"}}
	f.queue = m.chapterQueue()
	f.queue.endpoint = f.endpoint
	f.t.Cleanup(f.queue.close)
	f.handler = m.Handler()
}

type chapterTestReply struct {
	chapterSnapshot
	Suggestions []chapterChange
}

func (f *contextChapterTest) request(method, path string) chapterTestReply {
	f.t.Helper()
	const uri = "http://spark.test:8794/api/library/chapters/abcdefff-1234-4234-8234-000000000100"
	var body []byte
	want := 200
	if method == "POST" && path == "" {
		body = f.body
		want = 202
	}
	r := httptest.NewRequest(method, uri+path, bytes.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", f.auth)
	w := httptest.NewRecorder()
	f.handler.ServeHTTP(w, r)
	var result chapterTestReply
	if w.Code != want || json.Unmarshal(w.Body.Bytes(), &result) != nil {
		f.t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body)
	}
	return result
}

func (f *contextChapterTest) next() heldReview {
	f.t.Helper()
	select {
	case call := <-f.reviews:
		return call
	case <-time.After(5 * time.Second):
		f.t.Fatal("native review did not start")
	}
	return heldReview{}
}

// Wait for all server work before the next HTTP request. A status poll must
// never be needed to release a worker or admit another page.
func (f *contextChapterTest) idle() chapterSnapshot {
	f.t.Helper()
	done := make(chan struct{})
	go func() { f.queue.workers.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		f.t.Fatal("chapter workers did not finish")
	}
	return f.request("GET", "").chapterSnapshot
}

func TestChapterQueueRefillsWithoutPolling(t *testing.T) {
	f := newContextChapterTest(t, 12, 10)
	f.request("POST", "")
	held := map[int]heldReview{}
	for range 10 {
		call := f.next()
		if _, dup := held[call.page]; dup || call.page > 10 {
			t.Fatalf("unexpected initial page %d", call.page)
		}
		held[call.page] = call
	}
	if peak := f.active.Load(); peak != 10 {
		t.Fatalf("%d native reviews active, want 10", peak)
	}
	// Leave nine of the original ten in flight. Refill the same slot twice.
	held[7].reply <- 200
	delete(held, 7)
	for _, page := range []int{11, 12} {
		call := f.next()
		if call.page != page {
			t.Fatalf("started page %d, want %d", call.page, page)
		}
		call.reply <- 200
	}
	for _, call := range held {
		call.reply <- 200
	}
	state := f.idle()
	if state.State != "done" || len(state.Pages) != 12 {
		t.Fatalf("unexpected state: %+v", state)
	}
	for _, p := range state.Pages {
		if p.Stage != "done" || p.Pending != 1 || p.Applied != 0 {
			t.Fatalf("unexpected review: %+v", p)
		}
	}
}

func TestChapterQueueResumeAndRetry(t *testing.T) {
	f := newContextChapterTest(t, 3, 1)
	f.request("POST", "")
	first := f.next()
	first.reply <- 200
	second := f.next()
	if first.page != 1 || second.page != 2 {
		t.Fatalf("started pages %d and %d", first.page, second.page)
	}
	if s := f.request("POST", ""); s.State != "running" || s.Pages[0].Stage != "done" {
		t.Fatalf("reconnect during review: %+v", s)
	}
	f.request("POST", "/pause")
	second.reply <- 200
	if s := f.idle(); s.State != "paused" || s.Pages[2].Stage != "queued" {
		t.Fatalf("pause: %+v", s)
	}
	f.queue.close()
	f.connect()
	f.queue.recoverRuns()
	if s := f.request("POST", ""); s.State != "paused" || s.Pages[0].Pending != 1 {
		t.Fatalf("reconnect: %+v", s)
	}
	checkSuggestion := func() {
		t.Helper()
		got := f.request("GET", "/pages/1").Suggestions
		if len(got) != 1 || got[0].Translation != "안녕하세요" || got[0].Apply {
			t.Fatalf("missing pending suggestion: %+v", got)
		}
	}
	checkSuggestion()
	for _, code := range []int{500, 200} {
		f.request("POST", "/resume")
		call := f.next()
		if call.page != 3 {
			t.Fatalf("repeated page %d", call.page)
		}
		call.reply <- code
		s := f.idle()
		if code == 500 && (s.State != "error" || s.Pages[2].Error == "") {
			t.Fatalf("failure: %+v", s)
		}
		if code == 200 && (s.State != "done" || s.Pages[2].Pending != 1 || s.Pages[2].Error != "") {
			t.Fatalf("retry: %+v", s)
		}
	}
	checkSuggestion()
}

func TestChapterCombinedExistingPages(t *testing.T) {
	f := newContextChapterTest(t, 3, 2)
	var spec chapterSpec
	if err := json.Unmarshal(f.body, &spec); err != nil {
		t.Fatal(err)
	}
	spec.Mode, spec.AfterContext = "translate", true
	for i := range spec.Pages {
		spec.Pages[i].ReviewOnly = true
	}
	f.body, _ = json.Marshal(spec)
	start := f.request("POST", "")
	for i, p := range start.Pages {
		if !p.Translated || p.Job != spec.Pages[i].Job {
			t.Fatalf("existing page was resubmitted: %+v", p)
		}
	}
	first, second := f.next(), f.next()
	if first.page > second.page {
		first, second = second, first
	}
	if first.page != 1 || second.page != 2 {
		t.Fatalf("expected the first two pages, got %d and %d", first.page, second.page)
	}
	second.reply <- 200
	third := f.next()
	if third.page != 3 {
		t.Fatalf("unexpected next page %d", third.page)
	}
	first.reply <- 200
	third.reply <- 200
	if s := f.idle(); s.State != "done" || len(s.Pages) != 3 {
		t.Fatalf("combined review: %+v", s)
	}
	for _, source := range spec.Pages {
		got := f.request("GET", fmt.Sprintf("/pages/%d", source.Page))
		if len(got.Suggestions) != 1 {
			t.Fatalf("missing review for page %d", source.Page)
		}
	}
}

func TestChapterQueueRequiresPairedClient(t *testing.T) {
	f := newContextChapterTest(t, 1, 1)
	const uri = "http://127.0.0.1:8794/api/library/chapters/abcdefff-1234-4234-8234-000000000100"
	for _, auth := range []string{"", "Bearer different-client"} {
		r := httptest.NewRequest("POST", uri, bytes.NewReader(f.body))
		r.RemoteAddr = "127.0.0.1:9000"
		r.Header.Set("Authorization", auth)
		w := httptest.NewRecorder()
		f.handler.ServeHTTP(w, r)
		if w.Code != http.StatusForbidden {
			t.Fatalf("unexpected unpaired response %d", w.Code)
		}
	}
	if len(f.queue.runs) != 0 {
		t.Fatal("unpaired request created a chapter")
	}
}

func TestChapterDelayedDisplayCannotOverwriteEdits(t *testing.T) {
	f := newContextChapterTest(t, 1, 1)
	run := f.request("POST", "")
	f.next().reply <- 200
	f.idle()
	id := run.Pages[0].Job
	result, err := readLibraryJSON(f.root, id, "result.json")
	if err != nil {
		t.Fatal(err)
	}
	save := func(version, title string, want int) string {
		t.Helper()
		var scene map[string]any
		if err := json.Unmarshal(result, &scene); err != nil {
			t.Fatal(err)
		}
		scene["marker"] = title
		raw, _ := json.Marshal(map[string]any{"result": scene})
		r := httptest.NewRequest(http.MethodPost, "http://spark.test:8794/api/library/presentation/"+id, bytes.NewReader(raw))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", f.auth)
		r.Header.Set("If-Match", version)
		w := httptest.NewRecorder()
		f.handler.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("save %s: %d %s", title, w.Code, w.Body)
		}
		return w.Header().Get("ETag")
	}
	first := save(resultVersion(result), "initial", 202)
	if first == "" {
		t.Fatal("missing result version")
	}
	latest := save(first, "edit in second tab", 202)
	save(first, "delayed first tab", http.StatusPreconditionFailed)
	current, err := savedResultVersion(f.root, id, result)
	if err != nil || current != latest {
		t.Fatalf("newer edit lost: %v", err)
	}
}
