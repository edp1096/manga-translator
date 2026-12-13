package control

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

// Keep reader URL identities aligned with extension/readers.js. Never match
// images by page number alone: reordered pages must not receive another result.
func libraryIdentity(raw string) string {
	u, e := url.Parse(raw)
	if e != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil {
		return ""
	}
	u.Fragment = ""
	switch u.Hostname() {
	case "comic-walker.com":
		if strings.Contains(u.Path, "/episodes/") {
			u.RawQuery = ""
		}
	case "tonarinoyj.jp":
		if strings.HasPrefix(u.Path, "/episode/") {
			u.RawQuery = ""
		}
	case "vw.mangaz.com":
		if p := regexp.MustCompile(`^/virgo/view/[0-9]+`).FindString(u.Path); p != "" {
			u.Path = p
			u.RawQuery = ""
		}
	case "urasunday.com":
		if m := regexp.MustCompile(`^/title/([0-9]+)/([0-9]+)/?$`).FindStringSubmatch(u.Path); m != nil {
			u.Host = "manga-one.com"
			u.Path = "/manga/" + m[1] + "/chapter/" + m[2]
			u.RawQuery = ""
		}
	case "manga-one.com":
		if regexp.MustCompile(`^/manga/[0-9]+/chapter/[0-9]+/?$`).MatchString(u.Path) {
			u.Path = strings.TrimSuffix(u.Path, "/")
			u.RawQuery = ""
		}
	case "yanmaga.jp":
		if regexp.MustCompile(`^/viewer/comics/[^/]+/[^/]+/?$`).MatchString(u.Path) {
			u.Path = strings.TrimSuffix(u.Path, "/")
			cid := u.Query().Get("cid")
			u.RawQuery = ""
			if cid != "" {
				u.RawQuery = url.Values{"cid": {cid}}.Encode()
			}
		}
	case "www.pixiv.net":
		if m := regexp.MustCompile(`^/(?:[a-z]{2}/)?artworks/([0-9]+)/?$`).FindStringSubmatch(u.Path); m != nil {
			u.Path = "/artworks/" + m[1]
			u.RawQuery = ""
		}
	}
	u.RawPath = ""
	return u.String()
}

var chapterPath = regexp.MustCompile(`(?i)^(.*?)(?:[-_/](?:chapter|chap|ch|episode|ep)[-_/]?[0-9]+(?:[.-][0-9]+)*)(?:\.html?)?/?$`)

func libraryWork(raw string) string {
	u, _ := url.Parse(raw)
	if u == nil {
		return raw
	}
	if u.Hostname() == "yanmaga.jp" {
		if work := regexp.MustCompile(`^/viewer/comics/[^/]+`).FindString(u.Path); work != "" {
			u.Path = work
			u.RawQuery = ""
			u.Fragment = ""
			return u.String()
		}
	}
	for _, pattern := range []string{`^(/detail/[^/]+)/episodes/`, `^(/manga/[0-9]+)/chapter/`, `^(/read/[^/]+)/ch[0-9]`} {
		if m := regexp.MustCompile(pattern).FindStringSubmatch(u.Path); m != nil {
			u.Path = m[1]
			u.RawQuery = ""
			return u.String()
		}
	}
	if m := chapterPath.FindStringSubmatch(u.Path); m != nil && m[1] != "" {
		u.Path = m[1]
		u.RawQuery = ""
	}
	return u.String()
}

type LibraryChapter struct {
	GroupID    string    `json:"groupID,omitempty"`
	GroupTitle string    `json:"groupTitle,omitempty"`
	WorkTitle  string    `json:"workTitle,omitempty"`
	URL        string    `json:"url"`
	Work       string    `json:"work"`
	Title      string    `json:"title"`
	Target     string    `json:"target"`
	IDs        []string  `json:"ids"`
	Pages      int       `json:"pages"`
	Ready      int       `json:"ready"`
	Failed     int       `json:"failed"`
	Kept       int       `json:"kept"`
	Updated    time.Time `json:"updated"`
}
type LibraryList struct {
	Groups   []LibraryGroup   `json:"groups"`
	Chapters []LibraryChapter `json:"chapters"`
	Unlinked int              `json:"unlinked"`
	Policy   JobPolicy        `json:"policy"`
}

func (m *Manager) Library(query string) (LibraryList, error) {
	out := LibraryList{Chapters: []LibraryChapter{}}
	jobs, e := m.libraryJobs()
	if e != nil {
		return out, e
	}
	out.Policy, e = readJobPolicy(m.root)
	if e != nil {
		return out, e
	}
	metadata, e := readLibraryGroupFile(m.root)
	if e != nil {
		return out, e
	}
	out.Groups = metadata.Groups
	linked := map[string]LibraryGroup{}
	for _, g := range out.Groups {
		for _, source := range g.Sources {
			linked[source] = g
		}
	}
	groups := map[string]*LibraryChapter{}
	readyPages := map[string]map[string]bool{}
	pages := map[string]map[string]bool{}
	query = strings.ToLower(strings.TrimSpace(query))
	for _, j := range jobs {
		u := libraryIdentity(j.PageURL)
		if u == "" {
			out.Unlinked++
			continue
		}
		key := u + "\n" + j.Target
		c := groups[key]
		if c == nil {
			c = &LibraryChapter{URL: u, Work: libraryWork(u), Title: j.Title, Target: j.Target, Updated: j.Updated, IDs: []string{}}
			groups[key] = c
			pages[key] = map[string]bool{}
			readyPages[key] = map[string]bool{}
		}
		c.IDs = append(c.IDs, j.ID)
		if j.Kept {
			c.Kept++
		}
		if j.Status == "error" {
			c.Failed++
		}
		if j.libraryReady && !readyPages[key][j.SourceURL] {
			readyPages[key][j.SourceURL] = true
			c.Ready++
		}
		source := j.SourceURL
		if source == "" {
			source = j.ID
		}
		if !pages[key][source] {
			pages[key][source] = true
			c.Pages++
		}
	}
	// Only count results that can actually be reopened, including older successful
	// attempts when a more recent retry failed.
	for _, c := range groups {
		if g, ok := linked[c.Work]; ok {
			c.GroupID = g.ID
			c.GroupTitle = g.Title
		} else {
			c.WorkTitle = metadata.Titles[workTitleKey(c.Work)]
		}
		if query == "" || strings.Contains(strings.ToLower(c.GroupTitle+" "+c.WorkTitle+" "+c.Title+" "+c.URL+" "+c.Work+" "+c.Target), query) {
			out.Chapters = append(out.Chapters, *c)
		}
	}
	sort.Slice(out.Chapters, func(i, j int) bool {
		a, b := out.Chapters[i], out.Chapters[j]
		if a.Updated.Equal(b.Updated) {
			return a.URL+a.Target < b.URL+b.Target
		}
		return a.Updated.After(b.Updated)
	})
	return out, nil
}

type SavedJob struct {
	Suggestions []chapterChange `json:"suggestions,omitempty"`
	ID          string          `json:"id"`
	Key         string          `json:"key"`
	SourceURL   string          `json:"sourceURL"`
	Result      json.RawMessage `json:"result,omitempty"`
	Bubbles     json.RawMessage `json:"bubbles,omitempty"`
	Updated     int64           `json:"updated"`
}

func readLibraryJSON(root, id, name string) (json.RawMessage, error) {
	release, e := jobLease(root, id, false)
	if e != nil {
		return nil, e
	}
	defer release()
	return readLockedLibraryJSON(root, id, name)
}

// Caller holds this job's lease.
func readLockedLibraryJSON(root, id, name string) (json.RawMessage, error) {
	p, e := jobPath(root, id)
	if e != nil {
		return nil, e
	}
	p, e = safeDestination(p, name)
	if e != nil {
		return nil, e
	}
	f, e := os.Open(p)
	if e != nil {
		return nil, e
	}
	defer f.Close()
	st, e := f.Stat()
	if e != nil || !st.Mode().IsRegular() || st.Size() > 8<<20 {
		return nil, fmt.Errorf("저장 결과 크기 또는 형식이 잘못되었습니다")
	}
	raw, e := io.ReadAll(io.LimitReader(f, (8<<20)+1))
	if e != nil || !json.Valid(raw) {
		return nil, fmt.Errorf("저장 결과 JSON이 올바르지 않습니다")
	}
	return raw, nil
}
func validLibraryResult(raw []byte, target string) bool {
	var header struct {
		Width, Height int
		Target        string
		Regions       json.RawMessage
	}
	return json.Unmarshal(raw, &header) == nil && header.Width > 0 && header.Height > 0 && header.Target == target && len(header.Regions) > 0 && header.Regions[0] == '['
}
func (m *Manager) savedJobs(jobs []JobInfo, page, target string) ([]SavedJob, error) {
	out := []SavedJob{}
	seen := map[string]bool{}
	for _, j := range jobs {
		if libraryIdentity(j.PageURL) != page || j.Target != target || j.SourceURL == "" || seen[j.SourceURL] || j.Status != "done" {
			continue
		}
		p, _ := jobPath(m.root, j.ID)
		if absent(filepath.Join(p, "original.png")) {
			continue
		}
		raw, e := readLibraryJSON(m.root, j.ID, "result.json")
		if e != nil {
			continue
		}
		if !validLibraryResult(raw, target) {
			continue
		}
		seen[j.SourceURL] = true
		s := SavedJob{ID: j.ID, Key: j.ID, SourceURL: j.SourceURL, Updated: j.Updated.UnixMilli()}
		s.Result = raw
		if presentation, e := readLibraryJSON(m.root, j.ID, "presentation.json"); e == nil {
			var view struct {
				Result  json.RawMessage `json:"result"`
				Bubbles json.RawMessage `json:"bubbles"`
			}
			if json.Unmarshal(presentation, &view) == nil {
				if validPresentation(view.Result, raw) {
					s.Result = view.Result
					s.Bubbles = view.Bubbles
					if info, err := os.Stat(filepath.Join(p, "presentation.json")); err == nil && info.ModTime().UnixMilli() > s.Updated {
						s.Updated = info.ModTime().UnixMilli()
					}
				}
			}
		}
		if !absent(filepath.Join(p, suggestionFile)) {
			if data, err := readLibraryJSON(m.root, j.ID, suggestionFile); err == nil {
				s.Suggestions = matchingSuggestions(data, s.Result)
			}
		}
		out = append(out, s)
	}
	return out, nil
}

// Editor reopens read the durable job instead of accumulating browser snapshots.
func (m *Manager) editorData(id string) (map[string]any, error) {
	release, err := jobLease(m.root, id, false)
	if err != nil {
		return nil, err
	}
	defer release()
	raw, err := readLibraryJSON(m.root, id, "result.json")
	if err != nil {
		return nil, err
	}
	var dimensions struct {
		Width   int               `json:"width"`
		Height  int               `json:"height"`
		Regions []json.RawMessage `json:"regions"`
	}
	if json.Unmarshal(raw, &dimensions) != nil || dimensions.Width <= 0 || dimensions.Height <= 0 || dimensions.Regions == nil {
		return nil, fmt.Errorf("편집 가능한 저장 결과가 없습니다")
	}
	result := raw
	var geometry json.RawMessage
	if saved, err := readLibraryJSON(m.root, id, "presentation.json"); err == nil {
		var view struct {
			Result  json.RawMessage `json:"result"`
			Bubbles json.RawMessage `json:"bubbles"`
		}
		if json.Unmarshal(saved, &view) == nil && validPresentation(view.Result, raw) {
			result = view.Result
			geometry = view.Bubbles
		}
	}
	out := map[string]any{"result": result, "baseResult": result}
	if len(geometry) > 0 && string(geometry) != "null" {
		out["geometry"] = geometry
	}
	if saved, err := readLibraryJSON(m.root, id, "request.json"); err == nil {
		var metadata struct {
			PageURL   string `json:"pageURL"`
			SourceURL string `json:"sourceURL"`
		}
		if json.Unmarshal(saved, &metadata) == nil {
			out["pageURL"] = metadata.PageURL
			out["sourceURL"] = metadata.SourceURL
		}
	}
	folder, _ := jobPath(m.root, id)
	for _, suffix := range []string{"-sfx-v1", "-v1"} {
		if saved, err := readLibraryJSON(m.root, id, "restoration"+suffix+".json"); err == nil && !absent(filepath.Join(folder, "restored"+suffix+".png")) {
			out["restoration"] = saved
			break
		}
	}
	return out, nil
}

func (m *Manager) libraryRoutes(mux *http.ServeMux) {
	m.spreadRoutes(mux)
	m.libraryGroupRoutes(mux)
	mux.HandleFunc("GET /api/library/editor/{id}", func(w http.ResponseWriter, r *http.Request) {
		data, err := m.editorData(r.PathValue("id"))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		respond(w, data, 200)
	})
	mux.HandleFunc("POST /api/library/presentation/{id}", func(w http.ResponseWriter, r *http.Request) {
		token, e := os.ReadFile(filepath.Join(m.root, "data/native_api/access-token"))
		expected := "Bearer " + strings.TrimSpace(string(token))
		if (e != nil || len(token) < 32 || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte(expected)) != 1) && !m.deviceAPIAccess(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")) {
			respond(w, map[string]string{"error": "인증 실패"}, 403)
			return
		}
		id := r.PathValue("id")
		release, e := jobLease(m.root, id, true)
		if e != nil {
			action(w, e)
			return
		}
		defer release()
		base, e := readLockedLibraryJSON(m.root, id, "result.json")
		if e != nil {
			http.NotFound(w, r)
			return
		}
		var view struct {
			Result    json.RawMessage   `json:"result"`
			Bubbles   json.RawMessage   `json:"bubbles,omitempty"`
			NamePatch *libraryNamePatch `json:"namePatch,omitempty"`
		}
		r.Body = http.MaxBytesReader(w, r.Body, 8<<20)
		if json.NewDecoder(r.Body).Decode(&view) != nil {
			http.Error(w, "잘못된 표시 정보", 400)
			return
		}
		if view.NamePatch != nil {
			patchLibraryNames(w, m.root, id, base, view.NamePatch)
			return
		}
		if !validPresentation(view.Result, base) {
			respond(w, map[string]string{"error": "저장 결과와 맞지 않는 표시 정보"}, 400)
			return
		}
		p, e := jobPath(m.root, id)
		if e == nil {
			p, e = safeDestination(p, "presentation.json")
		}
		// A delayed canvas render must not replace an edit saved in another
		// tab after the chapter result was delivered.
		ifMatch := r.Header.Get("If-Match")
		if e == nil && ifMatch != "" {
			current, err := savedResultVersion(m.root, id, base)
			if err != nil || current != ifMatch {
				respond(w, map[string]string{"error": "페이지가 다른 곳에서 수정됐습니다. 최신 결과를 다시 불러오세요."}, http.StatusPreconditionFailed)
				return
			}
		}
		if e == nil {
			e = writeJSON(p, view)
		}
		if e == nil && ifMatch != "" {
			var version string
			version, e = savedResultVersion(m.root, id, base)
			w.Header().Set("ETag", version)
		}
		action(w, e)
	})
	mux.HandleFunc("GET /api/library/bubbles/{id}", func(w http.ResponseWriter, r *http.Request) {
		raw, e := readLibraryJSON(m.root, r.PathValue("id"), "presentation.json")
		var view struct {
			Bubbles json.RawMessage `json:"bubbles"`
		}
		if e != nil || json.Unmarshal(raw, &view) != nil || len(view.Bubbles) == 0 || string(view.Bubbles) == "null" {
			http.NotFound(w, r)
			return
		}
		respond(w, view.Bubbles, 200)
	})
	mux.HandleFunc("GET /api/library", func(w http.ResponseWriter, r *http.Request) {
		v, e := m.Library(r.URL.Query().Get("q"))
		if e != nil {
			action(w, e)
			return
		}
		respond(w, v, 200)
	})
	mux.HandleFunc("GET /api/library/restore", func(w http.ResponseWriter, r *http.Request) {
		page := libraryIdentity(r.URL.Query().Get("pageURL"))
		if page == "" {
			respond(w, map[string]string{"error": "잘못된 회차 주소"}, 400)
			return
		}
		target := r.URL.Query().Get("target")
		jobs, e := m.scanLibraryJobs(false, page, target)
		if e != nil {
			action(w, e)
			return
		}
		v, e := m.savedJobs(jobs, page, target)
		if e != nil {
			action(w, e)
			return
		}
		respond(w, v, 200)
	})
	mux.HandleFunc("GET /api/library/assets/{id}/{name}", func(w http.ResponseWriter, r *http.Request) {
		id, name := r.PathValue("id"), r.PathValue("name")
		release, e := jobLease(m.root, id, false)
		if e != nil {
			http.NotFound(w, r)
			return
		}
		defer release()
		valid := map[string]bool{"original.png": true, "cleaned.png": true, "mask.png": true, "result.json": true, "restored-v1.png": true, "restoration-v1.json": true, "restored-sfx-v1.png": true, "restoration-sfx-v1.json": true}
		if !valid[name] && !regexp.MustCompile(`^manual-[0-9a-f]{32}\.png$`).MatchString(name) {
			http.NotFound(w, r)
			return
		}
		p, e := jobPath(m.root, id)
		if e == nil {
			p, e = safeDestination(p, name)
		}
		if e != nil {
			http.NotFound(w, r)
			return
		}
		if name == "cleaned.png" && absent(p) {
			folder := filepath.Dir(p)
			const mime = "application/vnd.manga.cleaned-delta"
			if r.URL.Query().Get("delta") == "1" {
				f, err := openCleanInput(folder, "cleaned.delta")
				if err != nil {
					http.NotFound(w, r)
					return
				}
				defer f.Close()
				w.Header().Set("Content-Type", mime)
				http.ServeContent(w, r, "cleaned.delta", time.Time{}, f)
				return
			}
			serveCleanDelta(w, r, folder)
			return
		}
		http.ServeFile(w, r, p)
	})
}

func resultVersion(raw json.RawMessage) string {
	return fmt.Sprintf(`"%x"`, sha256.Sum256(raw))
}

func savedResultVersion(root, id string, base json.RawMessage) (string, error) {
	raw, err := readLockedLibraryJSON(root, id, "presentation.json")
	if os.IsNotExist(err) {
		return resultVersion(base), nil
	}
	if err != nil {
		return "", err
	}
	var view struct{ Result json.RawMessage }
	if err = json.Unmarshal(raw, &view); err != nil {
		return "", err
	}
	return resultVersion(view.Result), nil
}

func validPresentation(raw, base json.RawMessage) bool {
	var a, b struct {
		Width   int               `json:"width"`
		Height  int               `json:"height"`
		Target  string            `json:"target"`
		Regions []json.RawMessage `json:"regions"`
	}
	return json.Unmarshal(raw, &a) == nil && json.Unmarshal(base, &b) == nil && a.Width == b.Width && a.Height == b.Height && a.Target == b.Target && a.Regions != nil && len(a.Regions) <= 150
}
