package control

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestLibraryNameCandidates(t *testing.T) {
	m := &Manager{root: t.TempDir()}
	for i, target := range []string{"히나 씨", "히메나 씨", "히나 씨", "타 작품 씨"} {
		id := fixtureJob(t, m.root, i+1, false)
		dir, _ := jobPath(m.root, id)
		work := "first"
		if i == 3 {
			work = "other"
		}
		ch := fmt.Sprintf("https://reader.test/%s-chapter-%d.html", work, i+1)
		for path, doc := range map[string]any{"request.json": map[string]string{"pageURL": ch, "sourceURL": ch + "/1", "target": "Korean"}, "result.json": map[string]any{"target": "Korean", "width": 100, "height": 200, "regions": []libraryNameRegion{{Type: "text", Text: "姫奈さん！", Translation: target}, {Type: "text", Text: "姫奈さん！", Translation: target}, {Type: "text", Text: "それに良介さん！", Translation: "게다가 료스케 씨!"}, {Type: "effect", Text: "凛さん", Translation: "린 씨"}, {Type: "text", Text: "お母さん", Translation: "어머니 씨"}, {Type: "text", Text: "健さん", Translation: "켄 씨", OCRUnreliable: true}}}} {
			if err := writeJSON(filepath.Join(dir, path), doc); err != nil {
				t.Fatal(err)
			}
		}
		if err := os.WriteFile(filepath.Join(dir, "cleaned.png"), []byte("test"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	r := httptest.NewRequest("GET", "http://localhost/api/library/name-candidates?pageURL=https://reader.test/first-chapter-9.html", nil)
	w := httptest.NewRecorder()
	m.libraryNameCandidates(w, r)
	var got []libraryName
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || len(got) != 1 {
		t.Fatal(err, w.Body.String())
	}
	c := got[0]
	if c.Pages != 3 || c.Chapters != 3 || len(c.Variants) != 2 || c.Variants[0].Translation != "히나" || c.Variants[0].Pages != 2 {
		t.Fatal(c)
	}
	w = httptest.NewRecorder()
	r = httptest.NewRequest("GET", "http://localhost/api/library/name-candidates?pages=1&chapter=https://reader.test/first-chapter-1.html&chapter=https://reader.test/first-chapter-2.html&chapter=https://reader.test/first-chapter-3.html&chapter=https://reader.test/other-chapter-4.html&pageURL=https://reader.test/first-chapter-9.html", nil)
	m.libraryNameCandidates(w, r)
	var plan struct {
		Names []libraryName
		Pages []struct{ ID, Chapter string }
	}
	if err := json.Unmarshal(w.Body.Bytes(), &plan); err != nil || len(plan.Pages) != 3 || len(plan.Names) != 1 {
		t.Fatalf("work analysis plan: %s", w.Body)
	}
	for _, page := range plan.Pages {
		if page.ID == "" || page.Chapter == "https://reader.test/other-chapter-4.html" {
			t.Fatal(page)
		}
	}

	for _, filter := range []string{"", "&chapter=https://reader.test/first-chapter-2.html", "&chapter=", "&chapter=https://reader.test/other-chapter-4.html"} {
		w := httptest.NewRecorder()
		m.libraryNameCandidates(w, httptest.NewRequest("GET", "/api/library/name-candidates?pages=1&pageURL=https://reader.test/first-chapter-1.html"+filter, nil))
		var p struct{ Pages []struct{ Chapter string } }
		if err := json.Unmarshal(w.Body.Bytes(), &p); err != nil {
			t.Fatal(err)
		}
		want := "https://reader.test/first-chapter-1.html"
		if filter != "" {
			want = "https://reader.test/first-chapter-2.html"
		}
		if filter == "&chapter=" || filter == "&chapter=https://reader.test/other-chapter-4.html" {
			if len(p.Pages) != 0 {
				t.Fatal(filter, p)
			}
		} else if len(p.Pages) != 1 || p.Pages[0].Chapter != want {
			t.Fatal(filter, p)
		}
	}
	w = httptest.NewRecorder()
	m.libraryNameCandidates(w, httptest.NewRequest("GET", "/api/library/name-candidates?chapters=1&pageURL=https://reader.test/first-chapter-1.html", nil))
	var chapters []struct {
		URL     string
		Current bool
	}
	if err := json.Unmarshal(w.Body.Bytes(), &chapters); err != nil || len(chapters) != 3 {
		t.Fatal(w.Body.String())
	}
	for _, ch := range chapters {
		if ch.Current != (ch.URL == "https://reader.test/first-chapter-1.html") {
			t.Fatal(ch)
		}
	}

}
