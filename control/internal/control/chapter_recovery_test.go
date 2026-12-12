package control

import (
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sync/atomic"
	"testing"
	"time"
)

type chapterRoundTrip func(*http.Request) (*http.Response, error)

func (f chapterRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestChapterRecoveryRetriesCapacity(t *testing.T) {
	f := newContextChapterTest(t, 1, 1)
	// Persist the request without allowing its first worker to run.
	f.queue.close()
	f.request("POST", "")
	f.connect()
	var attempts atomic.Int32
	f.queue.client.Transport = chapterRoundTrip(func(r *http.Request) (*http.Response, error) {
		if attempts.Add(1) == 1 {
			return nil, io.ErrUnexpectedEOF
		}
		return http.DefaultTransport.RoundTrip(r)
	})
	f.queue.recoverRuns()
	f.next().reply <- 200
	if s := f.idle(); s.State != "done" {
		t.Fatalf("recovery required a client request: %+v", s)
	}
}

func TestChapterReconnectRearmsRunningPages(t *testing.T) {
	for _, action := range []string{"", "/resume"} {
		f := newContextChapterTest(t, 1, 1)
		f.queue.close()
		run := f.request("POST", "")
		f.connect()
		if resumed := f.request("POST", action); resumed.Pages[0].Job != run.Pages[0].Job {
			t.Fatalf("reconnect changed the reserved ID: %+v", resumed)
		}
		f.next().reply <- 200
		if s := f.idle(); s.State != "done" {
			t.Fatalf("reconnect %q did not dispatch: %+v", action, s)
		}
	}
}

func TestChapterRecoveryBindsInputsAndReviews(t *testing.T) {
	q := (&Manager{root: t.TempDir()}).chapterQueue()
	t.Cleanup(q.close)
	const id = "abcdefff-1234-4234-8234-000000000100"
	const inherited = "abcdefff-1234-4234-8234-000000000101"
	spec := chapterSpec{Mode: "translate", Parallel: 2, PageURL: "https://reader.test/1", Target: "Korean",
		Pages: []chapterSource{{Page: 1, Job: inherited}, {Page: 2}}}
	run, err := q.create(id, "owner", spec, chapterCapacity{Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	job := run.Pages[0].Job
	if run.Pages[0].Stage != "upload" || job == inherited {
		t.Fatalf("missing inherited job was not replaced: %+v", run.Pages[0])
	}
	// Simulate a crash between the upload rename and state checkpoint.
	if err := atomicBytes(run.file(1, ".image"), []byte("source"), 0600); err != nil {
		t.Fatal(err)
	}
	delete(q.runs, id)
	run, err = q.load(id)
	if err != nil || run.Pages[0].Stage != "queued" || run.Pages[1].Stage != "upload" {
		t.Fatalf("recovered upload: %+v, %v", run, err)
	}
	if err := writeJSON(run.file(1, ".review"), chapterReview{Job: inherited, Committed: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := run.readReview(1, job); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("stale receipt was accepted: %v", err)
	}
	// A committed job removed by the user must not be resubmitted.
	task := chapterTask{q: q, run: run, index: 0, job: job, translated: true, ctx: t.Context()}
	path, _ := jobPath(q.manager.root, job)
	var missing *os.PathError
	if err := task.translation(); !errors.As(err, &missing) || missing.Path != path {
		t.Fatalf("expected the missing committed job, got %v", err)
	}
}

func TestChapterDiscardDrainsOnlyItsOwnStaging(t *testing.T) {
	f := newContextChapterTest(t, 2, 1)
	run := f.request("POST", "")
	first := f.next()
	dir, err := f.queue.directory(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if state := f.request("POST", "/discard"); state.State != "discarding" || absent(dir) {
		t.Fatalf("staging removed during active review: %+v", state)
	}
	first.reply <- 200
	done := make(chan struct{})
	go func() { f.queue.workers.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("discard did not drain the active review")
	}
	if !absent(dir) || len(f.reviews) != 0 {
		t.Fatal("discard left staging or admitted another page")
	}
	for _, p := range run.Pages {
		if _, err := f.queue.manager.editorData(p.Job); err != nil {
			t.Fatalf("discard affected saved page %d: %v", p.Page, err)
		}
	}
}

func TestChapterPrepareDisplayWaitsForNativeLease(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("Spark queue uses Linux job leases")
	}
	q := (&Manager{root: t.TempDir()}).chapterQueue()
	t.Cleanup(q.close)
	job := fixtureJob(t, q.manager.root, 1, false)
	dir, _ := jobPath(q.manager.root, job)
	if err := writeJSON(filepath.Join(dir, "result.json"), map[string]int{"width": 100}); err != nil {
		t.Fatal(err)
	}
	release, err := jobLease(q.manager.root, job, false)
	if err != nil {
		t.Fatal(err)
	}
	run := &chapterRun{spec: chapterSpec{Lightweight: true, Pages: []chapterSource{{Page: 1}}}}
	run.State = "running"
	task := chapterTask{q: q, run: run, job: job, ctx: t.Context()}
	time.AfterFunc(50*time.Millisecond, release)
	if err := task.prepareDisplay(); err != nil {
		t.Fatal(err)
	}
}
