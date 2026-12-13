package control

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRestoreRequestIndex(t *testing.T) {
	m := &Manager{root: t.TempDir()}
	const page = "https://example.com/chapter-1"
	const result = `{"width":2,"height":2,"target":"Korean","regions":[]}`
	put := func(id, name, body string) {
		t.Helper()
		dir, err := jobPath(m.root, id)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	add := func(n int, url, source string) string {
		t.Helper()
		id := fixtureJob(t, m.root, n, false)
		put(id, "request.json", `{"pageURL":"`+url+`","sourceURL":"`+source+`","target":"Korean"}`)
		put(id, "status.json", `{"status":"done"}`)
		put(id, "cleaned.png", "image")
		put(id, "result.json", result)
		return id
	}
	check := func(want int) {
		t.Helper()
		jobs, err := m.scanLibraryJobs(false, page, "Korean")
		if err != nil {
			t.Fatal(err)
		}
		saved, err := m.savedJobs(jobs, page, "Korean")
		if err != nil || len(saved) != want {
			t.Fatalf("restore: got %v, want %d, err %v", saved, want, err)
		}
	}
	other := add(1, page+"2", "one")
	check(0)
	if r := m.libraryCache[other]; !r.requestOnly || r.stamp.result.exists {
		t.Fatal("cold restore indexed unrelated result")
	}
	list, err := m.Library("")
	if err != nil || len(list.Chapters) != 1 || list.Chapters[0].Ready != 1 {
		t.Fatal(list, err)
	}
	put(other, "result.json", "broken")
	check(0)
	if !m.libraryCache[other].job.libraryReady {
		t.Fatal("unrelated result was refreshed during restore")
	}
	put(other, "request.json", `{"pageURL":"https://example.com/chapter-1","sourceURL":"one","target":"Korean"}`)
	put(other, "result.json", result)
	check(1)
	id := add(2, page+"#reader", "two")
	check(2)
	put(id, "status.json", `{"status":"error"}`)
	check(1)
	dir, err := jobPath(m.root, other)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(dir); err != nil {
		t.Fatal(err)
	}
	check(0)
	if _, ok := m.libraryCache[other]; ok {
		t.Fatal("deleted job still cached")
	}
}
