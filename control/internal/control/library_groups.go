package control

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"sort"
	"strings"
	"unicode/utf8"
)

type LibraryGroup struct {
	ID      string   `json:"id"`
	Title   string   `json:"title"`
	Sources []string `json:"sources"`
}

const libraryMetadataLimit = 2 << 20

type libraryGroupsFile struct {
	Version    int                 `json:"version"`
	Groups     []LibraryGroup      `json:"groups"`
	Titles     map[string]string   `json:"titles,omitempty"`
	TitleLinks map[string][]string `json:"titleLinks,omitempty"`
}

func readLibraryGroupFile(root string) (libraryGroupsFile, error) {
	var f libraryGroupsFile
	p, e := safeDestination(root, "data/library-groups.json")
	if e != nil {
		return f, e
	}
	raw, e := os.ReadFile(p)
	if os.IsNotExist(e) {
		return libraryGroupsFile{Version: 1, Groups: []LibraryGroup{}}, nil
	}
	if e != nil {
		return f, e
	}
	if len(raw) > libraryMetadataLimit || json.Unmarshal(raw, &f) != nil || f.Version != 1 || len(f.Groups) > 1000 {
		return f, fmt.Errorf("서재 연결 정보를 읽을 수 없습니다. 기존 파일을 보존했습니다")
	}
	ids, sources := map[string]bool{}, map[string]bool{}
	for _, g := range f.Groups {
		if g.ID == "" || ids[g.ID] || strings.TrimSpace(g.Title) == "" || len(g.Sources) < 2 || len(g.Sources) > 100 {
			return f, fmt.Errorf("잘못된 서재 연결 정보")
		}
		ids[g.ID] = true
		for _, s := range g.Sources {
			if libraryIdentity(s) == "" || libraryWork(libraryIdentity(s)) != s || sources[s] {
				return f, fmt.Errorf("중복되거나 잘못된 작품 주소")
			}
			sources[s] = true
		}
	}
	for source, title := range f.Titles {
		if libraryIdentity(source) == "" || libraryWork(libraryIdentity(source)) != source || !validLibraryTitle(title) {
			return f, fmt.Errorf("잘못된 서재 작품 이름")
		}
	}
	return f, nil
}
func readLibraryGroups(root string) ([]LibraryGroup, error) {
	f, e := readLibraryGroupFile(root)
	return f.Groups, e
}
func validLibraryTitle(title string) bool {
	return strings.TrimSpace(title) != "" && utf8.RuneCountInString(title) <= 200 && !strings.ContainsAny(title, "\r\n\t")
}
func (m *Manager) editLibraryGroupFile(change func(*libraryGroupsFile) error) error {
	m.operation.Lock()
	defer m.operation.Unlock()
	m.mu.Lock()
	blocked := m.updatePending || m.busy
	m.mu.Unlock()
	if blocked {
		return fmt.Errorf("앱 작업이 끝난 뒤 작품 연결을 변경하세요")
	}
	f, e := readLibraryGroupFile(m.root)
	if e != nil {
		return e
	}
	before, _ := json.Marshal(f)
	if e = change(&f); e != nil {
		return e
	}
	after, _ := json.Marshal(f)
	if bytes.Equal(before, after) {
		return nil
	}
	if len(f.Groups) > 1000 {
		return fmt.Errorf("작품 묶음은 1000개까지 저장할 수 있습니다")
	}
	path, e := safeDestination(m.root, "data/library-groups.json")
	if e != nil {
		return e
	}
	data, e := json.MarshalIndent(f, "", "  ")
	if e != nil {
		return e
	}
	if len(data)+1 > libraryMetadataLimit {
		return fmt.Errorf("서재 작품 정보의 저장 용량을 초과했습니다")
	}
	return atomicBytes(path, append(data, '\n'), 0600)
}
func (m *Manager) libraryGroupMutation(change func([]LibraryGroup) ([]LibraryGroup, error)) error {
	return m.editLibraryGroupFile(func(f *libraryGroupsFile) error {
		groups, e := change(f.Groups)
		if e == nil {
			f.Groups = groups
		}
		return e
	})
}
func (m *Manager) RenameLibraryWork(title, source, id string, expected ...string) error {
	title = strings.TrimSpace(title)
	if !validLibraryTitle(title) {
		return fmt.Errorf("작품 이름을 1~200자로 입력하세요")
	}
	if (source == "") == (id == "") {
		return fmt.Errorf("이름을 변경할 작품을 하나 선택하세요")
	}
	return m.editLibraryGroupFile(func(f *libraryGroupsFile) error {
		for _, g := range f.Groups {
			if id != "" && id == g.ID {
				if len(expected) > 0 && expected[0] != g.Title && title != g.Title {
					return fmt.Errorf("작품 이름이 변경되었습니다. 다시 열어 확인하세요")
				}
				f.setWorkTitle(g.Sources, title)
				return nil
			}
			for _, s := range g.Sources {
				if s == source {
					return fmt.Errorf("작품 연결이 변경되었습니다. 목록을 새로고침하세요")
				}
			}
		}
		if id == "" && libraryIdentity(source) != "" && libraryWork(libraryIdentity(source)) == source {
			jobs, e := m.libraryJobs()
			if e != nil {
				return e
			}
			for _, j := range jobs {
				if libraryWork(libraryIdentity(j.PageURL)) == source {
					if old := f.Titles[workTitleKey(source)]; len(expected) > 0 && old != "" && old != expected[0] && old != title {
						return fmt.Errorf("작품 이름이 변경되었습니다. 다시 열어 확인하세요")
					}
					f.setWorkTitle([]string{source}, title)
					return nil
				}
			}
		}
		return fmt.Errorf("서재에서 작품을 찾을 수 없습니다. 목록을 새로고침하세요")
	})
}
func (m *Manager) MergeLibraryGroups(title string, sources []string) error {
	title = strings.TrimSpace(title)
	if !validLibraryTitle(title) {
		return fmt.Errorf("작품 이름을 1~200자로 입력하세요")
	}
	if len(sources) < 2 || len(sources) > 100 {
		return fmt.Errorf("연결할 작품 주소를 2~100개 선택하세요")
	}
	return m.libraryGroupMutation(func(groups []LibraryGroup) ([]LibraryGroup, error) {
		wanted := map[string]bool{}
		for _, s := range sources {
			if libraryIdentity(s) == "" || libraryWork(libraryIdentity(s)) != s || wanted[s] {
				return nil, fmt.Errorf("잘못되었거나 중복된 작품 주소")
			}
			wanted[s] = true
		}
		known := map[string]bool{}
		jobs, e := m.libraryJobs()
		if e != nil {
			return nil, e
		}
		for _, j := range jobs {
			if u := libraryIdentity(j.PageURL); u != "" {
				known[libraryWork(u)] = true
			}
		}
		for _, g := range groups {
			for _, s := range g.Sources {
				known[s] = true
			}
		}
		for s := range wanted {
			if !known[s] {
				return nil, fmt.Errorf("서재에 없는 작품 주소입니다. 목록을 새로고침하세요")
			}
		}
		out := []LibraryGroup{}
		id := ""
		for _, g := range groups {
			overlap := false
			for _, s := range g.Sources {
				if wanted[s] {
					overlap = true
					break
				}
			}
			if overlap {
				if id == "" {
					id = g.ID
				}
				for _, s := range g.Sources {
					wanted[s] = true
				}
			} else {
				out = append(out, g)
			}
		}
		if len(wanted) > 100 {
			return nil, fmt.Errorf("한 작품에는 주소를 100개까지 연결할 수 있습니다")
		}
		if id == "" {
			id, e = randomSecret()
			if e != nil {
				return nil, e
			}
		}
		all := []string{}
		for s := range wanted {
			all = append(all, s)
		}
		sort.Strings(all)
		out = append(out, LibraryGroup{ID: id, Title: title, Sources: all})
		return out, nil
	})
}
func (m *Manager) DetachLibrarySource(id, source string) error {
	return m.libraryGroupMutation(func(groups []LibraryGroup) ([]LibraryGroup, error) {
		out := []LibraryGroup{}
		found := false
		for _, g := range groups {
			if g.ID != id {
				out = append(out, g)
				continue
			}
			found = true
			if source == "" {
				continue
			}
			remaining := []string{}
			matched := false
			for _, s := range g.Sources {
				if s == source {
					matched = true
				} else {
					remaining = append(remaining, s)
				}
			}
			if !matched {
				return nil, fmt.Errorf("연결된 주소가 아닙니다")
			}
			if len(remaining) >= 2 {
				g.Sources = remaining
				out = append(out, g)
			}
		}
		if !found {
			return nil, fmt.Errorf("작품 연결이 변경되었습니다. 목록을 새로고침하세요")
		}
		return out, nil
	})
}
func (m *Manager) libraryGroupRoutes(mux *http.ServeMux) {
	m.libraryTitleRoutes(mux)
	mux.HandleFunc("POST /api/library/rename", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Title, Source, ID string
			Previous          *string
		}
		if decode(w, r, &b) {
			if b.Previous == nil {
				action(w, m.RenameLibraryWork(b.Title, b.Source, b.ID))
			} else {
				action(w, m.RenameLibraryWork(b.Title, b.Source, b.ID, *b.Previous))
			}
		}
	})
	mux.HandleFunc("POST /api/library/groups/merge", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Title   string   `json:"title"`
			Sources []string `json:"sources"`
		}
		if !decode(w, r, &b) {
			return
		}
		action(w, m.MergeLibraryGroups(b.Title, b.Sources))
	})
	mux.HandleFunc("POST /api/library/groups/detach", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			ID     string `json:"id"`
			Source string `json:"source"`
		}
		if !decode(w, r, &b) {
			return
		}
		action(w, m.DetachLibrarySource(b.ID, b.Source))
	})
}
