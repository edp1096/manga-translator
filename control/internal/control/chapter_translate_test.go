package control

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestChapterTranslateDurableAdmission(t *testing.T) {
	spec := chapterSpec{Mode: "translate", Parallel: 2, PageURL: "https://reader.test/chapter", Target: "Korean", Outside: "restore"}
	for n := 1; n <= 3; n++ {
		spec.Pages = append(spec.Pages, chapterSource{Page: n, SourceURL: fmt.Sprintf("https://reader.test/%d.png", n)})
	}
	body, err := json.Marshal(spec)
	if err != nil {
		t.Fatal(err)
	}
	token := strings.Repeat("x", 64)
	f := &contextChapterTest{t: t, root: t.TempDir(), body: body, auth: "Bearer " + token, reviews: make(chan heldReview, 3)}
	if err = atomicBytes(filepath.Join(f.root, "data/native_api/access-token"), []byte(token), 0600); err != nil {
		t.Fatal(err)
	}
	native := http.NewServeMux()
	native.HandleFunc("GET /api/parallel-pages", func(w http.ResponseWriter, r *http.Request) {
		respond(w, chapterCapacity{Available: 2, Limit: 2, ServerQueue: 1}, 200)
	})
	server := httptest.NewServer(native)
	t.Cleanup(server.Close)
	f.endpoint = server.URL
	f.connect()
	run := f.request("POST", "")
	dir, err := f.queue.directory(run.ID)
	if err != nil || len(run.Pages) != 3 {
		t.Fatalf("create: %+v %v", run, err)
	}

	var posts, reviews atomic.Int32
	lostResponse := make(chan struct{})
	native.HandleFunc("POST /api/jobs", func(w http.ResponseWriter, r *http.Request) {
		page, _ := strconv.Atoi(r.FormValue("page"))
		id := r.FormValue("reservedID")
		if want := int(posts.Add(1)); page != want || page > 3 || id != run.Pages[page-1].Job {
			t.Errorf("submission %d received page %d job %q", want, page, id)
			http.Error(w, "unexpected page", 400)
			return
		}
		image, _, err := r.FormFile("image")
		if err != nil {
			t.Error(err)
			http.Error(w, "missing image", 400)
			return
		}
		defer image.Close()
		raw, err := io.ReadAll(image)
		if err != nil || string(raw) != fmt.Sprintf("original-%d", page) || r.FormValue("parallel") != "true" || r.FormValue("displayGeometry") != "true" {
			t.Errorf("unexpected upload for page %d: %q, %v", page, raw, err)
		}
		folder, _ := jobPath(f.root, id)
		metadata := struct {
			Page                                   int
			PageURL, SourceURL, Target, ReservedID string
		}{page, r.FormValue("pageURL"), r.FormValue("sourceURL"), r.FormValue("target"), id}
		if err := writeJSON(filepath.Join(folder, "request.json"), metadata); err != nil {
			t.Error(err)
		}
		const result = `{"width":100,"height":200,"target":"Korean","regions":[{"id":1,"type":"text","mode":"tooltip","text":"こんにちは","translation":"안녕"}],"displayGeometry":{"version":3,"width":100,"height":200,"bubbles":[]}}`
		if err := os.WriteFile(filepath.Join(folder, "result.json"), []byte(result), 0600); err != nil {
			t.Error(err)
		}
		if page == 3 {
			// The replacement job must see page 2's durable completion while page 1 is still held.
			var saved chapterSnapshot
			if err := readJobMetadata(filepath.Join(dir, "state.json"), &saved); err != nil || len(saved.Pages) != 3 || saved.Pages[1].Stage != "done" || saved.Pages[0].Stage == "done" {
				t.Errorf("premature refill: %+v, %v", saved, err)
			}
			close(lostResponse)
			io.WriteString(w, `{"id":`) // Native accepted the job, but the reply was truncated.
			return
		}
		respond(w, struct {
			ID string `json:"id"`
		}{id}, 200)
	})
	native.HandleFunc("GET /api/jobs/{id}", func(w http.ResponseWriter, r *http.Request) {
		respond(w, struct {
			Status string `json:"status"`
		}{"done"}, 200)
	})
	native.HandleFunc("POST /api/jobs/{id}/context-review", func(w http.ResponseWriter, r *http.Request) {
		var request struct{ Parallel, MeaningOnly, ScreenMeaning bool }
		if json.NewDecoder(r.Body).Decode(&request) != nil || !request.Parallel || !request.MeaningOnly || !request.ScreenMeaning {
			t.Error("expected automatic meaning review")
		}
		reviews.Add(1)
		respond(w, []chapterChange{}, 200)
	})
	native.HandleFunc("POST /api/jobs/{id}/restoration", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		folder, _ := jobPath(f.root, id)
		var meta struct{ Page int }
		if err := readJobMetadata(filepath.Join(folder, "request.json"), &meta); err != nil {
			t.Error(err)
			http.Error(w, "missing job", 400)
			return
		}
		var view struct {
			Result  struct{ DisplayGeometry json.RawMessage }
			Bubbles struct{ Version int }
		}
		if err := readJobMetadata(filepath.Join(folder, "presentation.json"), &view); err != nil || view.Bubbles.Version != 3 || len(view.Result.DisplayGeometry) != 0 {
			t.Errorf("missing saved display geometry for %d: %v", meta.Page, err)
		}
		var review chapterReview
		if err := readJobMetadata(filepath.Join(dir, fmt.Sprintf("%d.review", meta.Page)), &review); err != nil || !review.Committed || r.URL.Query().Get("parallel") != "1" {
			t.Errorf("restoring before review commit for %d: %v", meta.Page, err)
		}
		call := heldReview{page: meta.Page, reply: make(chan int, 1)}
		f.reviews <- call
		select {
		case code := <-call.reply:
			mask := struct {
				Version int `json:"version"`
			}{1}
			if err := writeJSON(filepath.Join(folder, "restoration-v1.json"), mask); err != nil {
				t.Error(err)
			}
			if err := os.WriteFile(filepath.Join(folder, "restored-v1.png"), []byte("restored"), 0600); err != nil {
				t.Error(err)
			}
			respond(w, mask, code)
		case <-t.Context().Done():
		}
	})

	// Supply the original images out of order, then leave the client idle.
	upload := func(n int, wantAccepted bool) {
		uri := fmt.Sprintf("http://spark.test:8794/api/library/chapters/%s/pages/%d", run.ID, n)
		r := httptest.NewRequest("POST", uri, strings.NewReader(fmt.Sprintf("original-%d", n)))
		r.Header.Set("Authorization", f.auth)
		w := httptest.NewRecorder()
		f.handler.ServeHTTP(w, r)
		var reply map[string]bool
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &reply) != nil || !reply["ok"] {
			t.Fatalf("upload %d: %s", n, w.Body)
		}
		if got, present := reply["accepted"]; !present || got != wantAccepted {
			t.Fatalf("upload %d: want accepted=%t, got %s", n, wantAccepted, w.Body)
		}
	}
	upload(3, true)
	upload(3, false)
	upload(2, true)
	upload(1, true)
	first, second := f.next(), f.next()
	if first.page == 2 {
		first, second = second, first
	}
	if first.page != 1 || second.page != 2 {
		t.Fatalf("restoring pages %d, %d", first.page, second.page)
	}
	second.reply <- 200
	select {
	case <-lostResponse:
	case <-time.After(5 * time.Second):
		t.Fatal("page 3 did not replace page 2")
	}
	first.reply <- 200
	third := f.next()
	if third.page != 3 {
		t.Fatalf("truncated reply did not reattach page 3: %d", third.page)
	}
	third.reply <- 500
	if s := f.idle(); s.State != "error" || s.Pages[2].Stage != "error" || s.Pages[2].Restart || absent(filepath.Join(dir, "3.image")) {
		t.Fatalf("failed restoration: %+v", s)
	}
	f.queue.close()
	f.connect()
	f.queue.recoverRuns()
	f.request("POST", "/resume")
	third = f.next()
	if third.page != 3 {
		t.Fatalf("repeated page %d", third.page)
	}
	third.reply <- 200
	if s := f.idle(); s.State != "done" || s.Pages[2].Job != run.Pages[2].Job || posts.Load() != 3 || reviews.Load() != 3 {
		t.Fatalf("reattach: %+v posts=%d reviews=%d", s, posts.Load(), reviews.Load())
	}
	for _, p := range run.Pages {
		view, err := f.queue.manager.editorData(p.Job)
		if err != nil || view["restoration"] == nil || view["geometry"] == nil {
			t.Errorf("page %d missing saved display after restart: %v", p.Page, err)
		}
		if !absent(filepath.Join(dir, fmt.Sprintf("%d.image", p.Page))) {
			t.Errorf("page %d retained a completed upload", p.Page)
		}
	}
}
