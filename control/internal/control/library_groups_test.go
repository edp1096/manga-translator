package control

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestLibraryCrossSiteGroups(t *testing.T) {
	root := t.TempDir()
	m := &Manager{root: root}
	a := "https://one.test/book"
	b := "https://two.test/other-title"
	c := "https://three.test/edition"
	makeJob := func(n int, base string) {
		id := fixtureJob(t, root, n, false)
		p, _ := jobPath(root, id)
		writeJSON(filepath.Join(p, "request.json"), map[string]any{"title": "Chapter", "pageURL": base + "-chapter-1.html", "sourceURL": base + "/page.png", "target": "Korean"})
		os.WriteFile(filepath.Join(p, "result.json"), []byte(`{"width":100,"height":200,"target":"Korean","regions":[]}`), 0600)
		os.WriteFile(filepath.Join(p, "cleaned.png"), []byte("image"), 0600)
	}
	makeJob(1, a)
	makeJob(2, b)
	makeJob(3, c)
	if e := m.RenameLibraryWork("단독 이름", a, ""); e != nil {
		t.Fatal(e)
	}
	single, e := (&Manager{root: root}).Library("단독 이름")
	if e != nil || len(single.Chapters) != 1 || single.Chapters[0].WorkTitle != "단독 이름" || single.Chapters[0].GroupID != "" || single.Chapters[0].Title != "Chapter" {
		t.Fatal(single, e)
	}
	if m.RenameLibraryWork("bad", "https://absent.test/book", "") == nil {
		t.Fatal("unknown source accepted")
	}
	before, _, _ := scanJobs(root)
	if e := m.MergeLibraryGroups("같은 만화", []string{a, b}); e != nil {
		t.Fatal(e)
	}
	fresh := &Manager{root: root}
	list, e := fresh.Library("같은 만화")
	if e != nil || len(list.Chapters) != 2 || len(list.Groups) != 1 {
		t.Fatal(list, e)
	}
	group := list.Groups[0]
	for _, ch := range list.Chapters {
		if ch.GroupID != group.ID || ch.Ready != 1 {
			t.Fatal(ch)
		}
	}
	if m.RenameLibraryWork("오래된 화면", a, "") == nil {
		t.Fatal("stale standalone rename accepted")
	}
	if err := m.RenameLibraryWork("새 묶음 이름", "", group.ID); err != nil {
		t.Fatal(err)
	}
	list, e = fresh.Library("새 묶음 이름")
	if e != nil || len(list.Chapters) != 2 {
		t.Fatal(list, e)
	}
	// New chapter on either linked source joins after a restart; unrelated titles do not.
	id := fixtureJob(t, root, 4, false)
	p, _ := jobPath(root, id)
	writeJSON(filepath.Join(p, "request.json"), map[string]any{"title": "Different page title", "pageURL": b + "-chapter-2.html", "sourceURL": b + "/page2.png", "target": "English"})
	list, e = fresh.Library("새 묶음 이름")
	if e != nil || len(list.Chapters) != 3 {
		t.Fatal(list, e)
	}
	after, _, _ := scanJobs(root)
	for _, old := range before {
		for _, now := range after {
			if old.ID == now.ID && !reflect.DeepEqual(old, now) {
				t.Fatal("grouping changed translation data", old, now)
			}
		}
	}
	// Merging an existing group includes all its sources, then detach one source only.
	if e = m.MergeLibraryGroups("확장 작품", []string{a, c}); e != nil {
		t.Fatal(e)
	}
	groups, _ := readLibraryGroups(root)
	if len(groups) != 1 || len(groups[0].Sources) != 3 {
		t.Fatal(groups)
	}
	if e = m.DetachLibrarySource(groups[0].ID, b); e != nil {
		t.Fatal(e)
	}
	groups, _ = readLibraryGroups(root)
	if len(groups) != 1 || len(groups[0].Sources) != 2 {
		t.Fatal(groups)
	}
	if e = m.DetachLibrarySource(groups[0].ID, ""); e != nil {
		t.Fatal(e)
	}
	list, _ = m.Library("")
	for _, ch := range list.Chapters {
		if ch.GroupID != "" {
			t.Fatal("unlink failed")
		}
	}
	list, e = fresh.Library("단독 이름")
	if e != nil || len(list.Chapters) != 1 || list.Chapters[0].Work != a {
		t.Fatal(list, e)
	}
	if e = m.MergeLibraryGroups("invalid", []string{a, "https://unknown.test/title"}); e == nil {
		t.Fatal("unknown scope accepted")
	}
	if e = m.MergeLibraryGroups("invalid", []string{a, a}); e == nil {
		t.Fatal("duplicates accepted")
	}
	// Authenticated management writes must keep the existing CSRF restrictions.
	body := `{"title":"API group","sources":["` + a + `","` + b + `"]}`
	send := func(valid bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "http://127.0.0.1:8794/api/library/groups/merge", strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if valid {
			r.Header.Set("Origin", "http://127.0.0.1:8794")
			r.Header.Set("X-Manga-Control", "1")
		}
		w := httptest.NewRecorder()
		m.Handler().ServeHTTP(w, r)
		return w
	}
	if send(false).Code != 403 {
		t.Fatal("cross-origin mutation allowed")
	}
	if w := send(true); w.Code != 202 {
		t.Fatal(w.Code, w.Body.String())
	}
	raw, _ := os.ReadFile(filepath.Join(root, "data/library-groups.json"))
	var f libraryGroupsFile
	if json.Unmarshal(raw, &f) != nil || f.Version != 1 {
		t.Fatal("persistence")
	}
	m.updatePending = true
	if m.DetachLibrarySource(f.Groups[0].ID, "") == nil {
		t.Fatal("mutation during update")
	}
	m.updatePending = false
	os.WriteFile(filepath.Join(root, "data/library-groups.json"), []byte("corrupt"), 0600)
	if m.MergeLibraryGroups("must not overwrite", []string{a, b}) == nil {
		t.Fatal("corrupt data overwritten")
	}
	raw, _ = os.ReadFile(filepath.Join(root, "data/library-groups.json"))
	if string(raw) != "corrupt" {
		t.Fatal("corrupt original not preserved")
	}
}

func TestLibraryGroupsMigrate(t *testing.T) {
	source, dest := importFixture(t), t.TempDir()
	m := &Manager{root: source}
	groups := []LibraryGroup{{ID: "saved", Title: "연결 작품", Sources: []string{"https://one.test/book", "https://two.test/book"}}}
	if e := m.editLibraryGroupFile(func(f *libraryGroupsFile) error { f.Groups = groups; return nil }); e != nil {
		t.Fatal(e)
	}
	if _, e := importData(context.Background(), dest, source, nil); e != nil {
		t.Fatal(e)
	}
	restored, e := readLibraryGroups(dest)
	if e != nil || !reflect.DeepEqual(restored, groups) {
		t.Fatal(restored, e)
	}
}

func TestSharedDictionaryTitles(t *testing.T) {
	m := &Manager{root: t.TempDir()}
	a, b := "https://one.test/story", "https://two.test/edition"
	item := dictionaryWorkTitle{ID: "book", Title: "첫 이름", Scopes: []string{a + "-chapter-3.html", b}}
	titles, err := m.syncDictionaryTitles([]dictionaryWorkTitle{item})
	if err != nil || titles[a] != item.Title || titles[b] != item.Title {
		t.Fatal(titles, err)
	}
	old := item.Title
	item.Previous = &old
	item.Title = "새 이름"
	if _, err = m.syncDictionaryTitles([]dictionaryWorkTitle{item}); err != nil {
		t.Fatal(err)
	}
	item.Title = "오래된 이름"
	if _, err = m.syncDictionaryTitles([]dictionaryWorkTitle{item}); err == nil {
		t.Fatal("stale rename accepted")
	}
	item.Previous = nil
	fresh := &Manager{root: m.root}
	titles, err = fresh.syncDictionaryTitles([]dictionaryWorkTitle{item})
	if err != nil || titles[a] != "새 이름" || titles[b] != "새 이름" {
		t.Fatal(titles, err)
	}
	// The original chapter data may be created after naming the dictionary.
	id := fixtureJob(t, m.root, 10, false)
	p, _ := jobPath(m.root, id)
	writeJSON(filepath.Join(p, "request.json"), map[string]any{"title": "원본 1화", "pageURL": a + "-chapter-1.html", "target": "Korean"})
	if err = m.RenameLibraryWork("서재 이름", a, "", "새 이름"); err != nil {
		t.Fatal(err)
	}
	if err = m.RenameLibraryWork("덮어쓰기", a, "", "새 이름"); err == nil {
		t.Fatal("stale library rename accepted")
	}
	titles, err = m.syncDictionaryTitles([]dictionaryWorkTitle{item})
	if err != nil || titles[b] != "서재 이름" {
		t.Fatal(titles, err)
	}
	// The extension endpoint always requires a paired token, even on loopback.
	body := `{"works":[]}`
	for _, token := range []string{"", "invalid", strings.Repeat("p", 40)} {
		put := filepath.Join(m.root, "data/native_api/access-token")
		if err = os.WriteFile(put, []byte(strings.Repeat("p", 40)), 0600); err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("POST", "http://127.0.0.1:8794/api/library/work-titles", strings.NewReader(body))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		m.Handler().ServeHTTP(w, r)
		if (w.Code == 200) != (len(token) == 40) {
			t.Fatal(w.Code)
		}
	}
}
