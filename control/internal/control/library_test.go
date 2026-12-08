package control

import (
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLibraryIdentity(t *testing.T) {
	for _, pair := range [][2]string{{"https://comic-walker.com/detail/a/episodes/b?episodeType=first#1", "https://comic-walker.com/detail/a/episodes/b"}, {"https://www.pixiv.net/en/artworks/123#2", "https://www.pixiv.net/artworks/123"}, {"https://urasunday.com/title/2/3", "https://manga-one.com/manga/2/chapter/3"}, {"https://vw.mangaz.com/virgo/view/43776/i:150", "https://vw.mangaz.com/virgo/view/43776"}} {
		if got := libraryIdentity(pair[0]); got != pair[1] {
			t.Fatal(got, pair)
		}
	}
	if libraryIdentity("javascript:alert(1)") != "" {
		t.Fatal("unsafe URL")
	}
	if libraryWork("https://klz9.com/rairairai-chapter-53.1.html") != "https://klz9.com/rairairai" {
		t.Fatal("decimal chapter")
	}
}
func TestLibraryRereading(t *testing.T) {
	root := t.TempDir()
	m := &Manager{root: root}
	page := "https://comic-walker.com/detail/test/episodes/one"
	result := `{"width":100,"height":200,"target":"Korean","regions":[]}`
	makeJob := func(n int, status, target, source string) string {
		id := fixtureJob(t, root, n, false)
		p, _ := jobPath(root, id)
		writeJSON(filepath.Join(p, "request.json"), map[string]any{"title": "작품 1화", "pageURL": page + "?episodeType=first", "sourceURL": source, "target": target})
		writeJSON(filepath.Join(p, "status.json"), map[string]string{"status": status})
		os.WriteFile(filepath.Join(p, "result.json"), []byte(strings.ReplaceAll(result, "Korean", target)), 0600)
		os.WriteFile(filepath.Join(p, "cleaned.png"), []byte("cleaned"), 0600)
		os.Chtimes(p, time.Unix(int64(n), 0), time.Unix(int64(n), 0))
		return id
	}
	good := makeJob(1, "done", "Korean", "image1")
	makeJob(2, "error", "Korean", "image1")
	makeJob(3, "done", "English", "image1")
	makeJob(4, "done", "Korean", "image2")
	bad := makeJob(5, "done", "Korean", "image3")
	p, _ := jobPath(root, bad)
	os.WriteFile(filepath.Join(p, "result.json"), []byte("broken"), 0600)
	fixtureJob(t, root, 6, false)
	handler := m.Handler()
	get := func(path string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "http://127.0.0.1:8794"+path, nil)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}
	w := get("/api/library/restore?pageURL=" + url.QueryEscape(page+"?episodeType=latest#2") + "&target=Korean")
	var saved []SavedJob
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &saved) != nil || len(saved) != 2 {
		t.Fatal(w.Code, w.Body.String())
	}
	found := false
	for _, s := range saved {
		if s.ID == good {
			found = true
		}
	}
	if !found {
		t.Fatal("failed retry hid older success")
	}
	list, e := m.Library("작품")
	if e != nil || len(list.Chapters) != 2 {
		t.Fatal(list, e)
	}
	token := strings.Repeat("x", 64)
	os.WriteFile(filepath.Join(root, "data/native_api/access-token"), []byte(token), 0600)
	post := func(auth string, raw string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "http://127.0.0.1:8794/api/library/presentation/"+good, strings.NewReader(raw))
		r.Header.Set("Authorization", auth)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}
	body := `{"result":` + result + `,"bubbles":{"version":3,"width":100,"height":200,"bubbles":[]}}`
	if post("", body).Code != 403 {
		t.Fatal("unauthorized write")
	}
	if w := post("Bearer "+token, body); w.Code != 202 {
		t.Fatal(w.Code, w.Body.String())
	}
	if post("Bearer "+token, strings.ReplaceAll(body, "Korean", "English")).Code != 400 {
		t.Fatal("wrong language saved")
	}
	if get("/api/library/bubbles/"+good).Code != 200 {
		t.Fatal("saved geometry unavailable")
	}
	if get("/api/library/assets/"+good+"/original.png").Code != 200 {
		t.Fatal("asset requires inference")
	}
	if get("/api/library/assets/"+good+"/request.json").Code != 404 {
		t.Fatal("unexpected file exposed")
	}
	p, _ = jobPath(root, good)
	if err := os.Remove(filepath.Join(p, "cleaned.png")); err != nil {
		t.Fatal(err)
	}
	w = get("/api/library/restore?pageURL=" + url.QueryEscape(page) + "&target=Korean")
	if json.Unmarshal(w.Body.Bytes(), &saved) != nil || len(saved) != 2 {
		t.Fatalf("a missing clean image hid the saved page: %s", w.Body.String())
	}
	// Removing disk data must remove it from rereading, regardless of browser cache.
	os.RemoveAll(p)
	w = get("/api/library/restore?pageURL=" + url.QueryEscape(page) + "&target=Korean")
	json.Unmarshal(w.Body.Bytes(), &saved)
	if len(saved) != 1 {
		t.Fatal(w.Body.String())
	}
}

func TestEditorReadsLatestDurableResultWithoutBrowserSnapshot(t *testing.T) {
	root := t.TempDir()
	m := &Manager{root: root}
	id := fixtureJob(t, root, 501, false)
	folder, _ := jobPath(root, id)
	base := json.RawMessage(`{"width":100,"height":200,"target":"Korean","regions":[{"id":1,"translation":"original"}]}`)
	saved := json.RawMessage(`{"width":100,"height":200,"target":"Korean","regions":[{"id":1,"translation":"saved edit"}]}`)
	if err := os.WriteFile(filepath.Join(folder, "result.json"), base, 0600); err != nil {
		t.Fatal(err)
	}
	if err := writeJSON(filepath.Join(folder, "presentation.json"), map[string]any{"result": saved, "bubbles": map[string]any{"version": 3}}); err != nil {
		t.Fatal(err)
	}
	get := func(id string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "http://127.0.0.1:8794/api/library/editor/"+id, nil)
		w := httptest.NewRecorder()
		m.Handler().ServeHTTP(w, r)
		return w
	}
	response := get(id)
	var data map[string]json.RawMessage
	if response.Code != 200 || json.Unmarshal(response.Body.Bytes(), &data) != nil {
		t.Fatal(response.Code, response.Body.String())
	}
	if !strings.Contains(string(data["result"]), "saved edit") || string(data["result"]) != string(data["baseResult"]) || len(data["geometry"]) == 0 {
		t.Fatal(string(response.Body.Bytes()))
	}
	if err := os.WriteFile(filepath.Join(folder, "presentation.json"), []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	response = get(id)
	if response.Code != 200 || !strings.Contains(response.Body.String(), "original") {
		t.Fatal(response.Code, response.Body.String())
	}
	if response = get("invalid"); response.Code != 404 {
		t.Fatal(response.Code)
	}
}

func TestYanMagaLibraryIdentity(t *testing.T) {
	one := "https://yanmaga.jp/viewer/comics/GLITCH_WITCH/chapter-one/?utm_source=site&cid=first#page=8"
	if got := libraryIdentity(one); got != "https://yanmaga.jp/viewer/comics/GLITCH_WITCH/chapter-one?cid=first" {
		t.Fatal(got)
	}
	if libraryIdentity(one) == libraryIdentity("https://yanmaga.jp/viewer/comics/GLITCH_WITCH/chapter-one?cid=second") {
		t.Fatal("different chapters share cache identity")
	}
	if got := libraryWork(libraryIdentity(one)); got != "https://yanmaga.jp/viewer/comics/GLITCH_WITCH" {
		t.Fatal(got)
	}
	if libraryWork(libraryIdentity(one)) != libraryWork("https://yanmaga.jp/viewer/comics/GLITCH_WITCH/chapter-two?cid=second") {
		t.Fatal("chapters not grouped by work")
	}
}

func TestLibraryRefreshesChangedJobs(t *testing.T) {
	root := t.TempDir()
	m := &Manager{root: root}
	id := fixtureJob(t, root, 1, false)
	p, _ := jobPath(root, id)
	put := func(name, body string) {
		t.Helper()
		if e := os.WriteFile(filepath.Join(p, name), []byte(body), 0600); e != nil {
			t.Fatal(e)
		}
	}
	put("request.json", `{"pageURL":"https://example.com/chapter-1","sourceURL":"image","target":"Korean"}`)
	put("status.json", `{"status":"done"}`)
	put("cleaned.png", "image")
	put("result.json", `{"width":2,"height":2,"target":"Korean","regions":[]}`)
	check := func(ready, failed, kept int) {
		t.Helper()
		list, e := m.Library("")
		if e != nil || len(list.Chapters) != 1 {
			t.Fatal(list, e)
		}
		c := list.Chapters[0]
		if c.Ready != ready || c.Failed != failed || c.Kept != kept {
			t.Fatal(c)
		}
	}
	check(1, 0, 0)
	check(1, 0, 0)
	put("result.json", "broken")
	check(0, 0, 0)
	put("result.json", `{"width":2,"height":2,"target":"Korean","regions":[]}`)
	put("keep.json", "{}")
	check(1, 0, 1)
	put("status.json", `{"status":"error"}`)
	check(0, 1, 1)
	if e := os.RemoveAll(p); e != nil {
		t.Fatal(e)
	}
	list, e := m.Library("")
	if e != nil || len(list.Chapters) != 0 || len(m.libraryCache) != 0 {
		t.Fatal(list, e)
	}
}
