package control

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
)

// Titles share the browser dictionary's work identity without changing the
// persistent keys of existing library groups or chapter records.
var titleViewerPath = regexp.MustCompile(`^(/viewer/[0-9]+)(?:/[0-9]+)?/?$`)
var titleUnknownChapter = regexp.MustCompile(`(?i)^(.+?)[-_/](?:chapter|chap|ch|episode|ep)[-_/]?(?:undefined|null|nan)(?:\.html?)?/?$`)

func workTitleKey(raw string) string {
	s := libraryWork(libraryIdentity(raw))
	if s == "" {
		return ""
	}
	u, e := url.Parse(s)
	if e != nil {
		return ""
	}
	m := titleUnknownChapter.FindStringSubmatch(u.Path)
	if u.Hostname() == "ynjn.jp" {
		m = titleViewerPath.FindStringSubmatch(u.Path)
	}
	if len(m) > 1 {
		u.Path = m[1]
		u.RawQuery = ""
		u.RawPath = ""
		return u.String()
	}
	return s
}

// Only explicit site groups and dictionary URL bindings connect works. Display
// titles, chapter labels and dictionary contents never identify a work.
func (f *libraryGroupsFile) displayTitles() map[string]string {
	out := map[string]string{}
	for source, title := range f.Titles {
		out[source] = title
	}
	for _, g := range f.Groups {
		for _, source := range g.Sources {
			out[source] = g.Title
			out[workTitleKey(source)] = g.Title
		}
	}
	return out
}

func (f *libraryGroupsFile) setWorkTitle(sources []string, title string) {
	linked := map[string][]string{}
	connect := func(set []string) {
		if len(set) < 2 {
			return
		}
		for _, s := range set[1:] {
			linked[s] = append(linked[s], set[0])
			linked[set[0]] = append(linked[set[0]], s)
		}
	}
	for _, g := range f.Groups {
		connect(g.Sources)
		for _, s := range g.Sources {
			if k := workTitleKey(s); k != s {
				connect([]string{s, k})
			}
		}
	}
	for _, set := range f.TitleLinks {
		connect(set)
	}
	seen := map[string]bool{}
	queue := append([]string{}, sources...)
	for len(queue) > 0 {
		s := queue[0]
		queue = queue[1:]
		if seen[s] {
			continue
		}
		seen[s] = true
		queue = append(queue, linked[s]...)
	}
	for i, g := range f.Groups {
		if seen[g.Sources[0]] {
			f.Groups[i].Title = title
			for _, s := range g.Sources {
				delete(seen, s)
			}
		}
	}
	if f.Titles == nil {
		f.Titles = map[string]string{}
	}
	for s := range seen {
		f.Titles[workTitleKey(s)] = title
	}
}

type dictionaryWorkTitle struct {
	ID       string   `json:"id"`
	Title    string   `json:"title"`
	Scopes   []string `json:"scopes"`
	Previous *string  `json:"previous,omitempty"`
}

func (m *Manager) syncDictionaryTitles(items []dictionaryWorkTitle) (map[string]string, error) {
	if len(items) > 100 {
		return nil, fmt.Errorf("한 번에 동기화할 수 있는 작품은 100개입니다")
	}
	var titles map[string]string
	err := m.editLibraryGroupFile(func(f *libraryGroupsFile) error {
		for _, item := range items {
			if item.ID == "" || len(item.ID) > 180 || !validLibraryTitle(item.Title) || len(item.Scopes) > 100 {
				return fmt.Errorf("작품 이름이나 연결 주소를 확인하세요")
			}
			keys := []string{}
			seen := map[string]bool{}
			for _, url := range item.Scopes {
				s := workTitleKey(url)
				if s == "" || len(s) > 4096 {
					return fmt.Errorf("잘못된 작품 주소")
				}
				if !seen[s] {
					keys = append(keys, s)
					seen[s] = true
				}
			}
			sort.Strings(keys)
			if len(keys) > 1 {
				if f.TitleLinks == nil {
					f.TitleLinks = map[string][]string{}
				}
				f.TitleLinks[item.ID] = keys
			} else {
				delete(f.TitleLinks, item.ID)
			}
			if len(keys) == 0 {
				continue
			}
			current := f.displayTitles()
			chosen := ""
			// A title explicitly given to a library group takes precedence on migration.
			for _, g := range f.Groups {
				for _, s := range g.Sources {
					if seen[workTitleKey(s)] {
						chosen = g.Title
						break
					}
				}
				if chosen != "" {
					break
				}
			}
			if chosen == "" {
				for _, s := range keys {
					if current[s] != "" {
						chosen = current[s]
						break
					}
				}
			}
			title := strings.TrimSpace(item.Title)
			if item.Previous != nil {
				if chosen != "" && chosen != *item.Previous && chosen != title {
					return fmt.Errorf("작품 이름이 다른 화면에서 변경되었습니다. 최신 이름을 확인한 뒤 다시 저장하세요")
				}
				chosen = title
			} else if chosen == "" {
				chosen = title
			}
			for _, s := range keys {
				if current[s] != chosen {
					f.setWorkTitle(keys, chosen)
					break
				}
			}
		}
		titles = f.displayTitles()
		return nil
	})
	return titles, err
}
func (m *Manager) libraryTitleRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/library/work-titles", func(w http.ResponseWriter, r *http.Request) {
		f, e := readLibraryGroupFile(m.root)
		if e != nil {
			action(w, e)
			return
		}
		respond(w, f.displayTitles(), 200)
	})
	mux.HandleFunc("POST /api/library/work-titles", func(w http.ResponseWriter, r *http.Request) {
		token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || (!m.matchesCredential("data/native_api/access-token", token) && !m.deviceAPIAccess(token)) {
			respond(w, map[string]string{"error": "확장 연결이 필요합니다"}, 403)
			return
		}
		var req struct {
			Works []dictionaryWorkTitle `json:"works"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20))
		dec.DisallowUnknownFields()
		if e := dec.Decode(&req); e != nil || req.Works == nil {
			respond(w, map[string]string{"error": "잘못된 작품 이름 요청"}, 400)
			return
		}
		titles, e := m.syncDictionaryTitles(req.Works)
		if e != nil {
			action(w, e)
			return
		}
		respond(w, titles, 200)
	})
}
