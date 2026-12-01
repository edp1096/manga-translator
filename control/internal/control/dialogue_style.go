package control

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

type speechRule struct {
	ID     string `json:"id"`
	Scope  string `json:"scope"`
	Form   string `json:"form"`
	Note   string `json:"note"`
	Exact  bool   `json:"exact,omitempty"`
	Origin string `json:"origin,omitempty"`
}
type speechSettings struct {
	Enabled      bool            `json:"enabled"`
	UsageEnabled bool            `json:"usageEnabled"`
	Muted        map[string]bool `json:"muted"`
	Rules        []speechRule    `json:"rules"`
	Removed      map[string]bool `json:"removed,omitempty"`
}

func speechPath(root string) string { return filepath.Join(root, "config", "dialogue-styles.json") }
func readSpeech(root string) (speechSettings, string, error) {
	d := speechSettings{Enabled: true, UsageEnabled: true, Muted: map[string]bool{}, Rules: []speechRule{}, Removed: map[string]bool{}}
	b, e := os.ReadFile(speechPath(root))
	if e != nil && !os.IsNotExist(e) {
		return d, "", e
	}
	if e == nil {
		if e = json.Unmarshal(b, &d); e != nil {
			return d, "", e
		}
	}
	if d.Removed == nil {
		d.Removed = map[string]bool{}
	}
	return d, fmt.Sprintf("%x", sha256.Sum256(b)), nil
}
func validateSpeech(d speechSettings) error {
	if d.Rules == nil || d.Muted == nil {
		return fmt.Errorf("말투 설정이 비어 있습니다")
	}
	ids := map[string]bool{}
	for _, r := range d.Rules {
		if r.ID == "" || ids[r.ID] || len(r.ID) > 128 || utf8.RuneCountInString(r.Form) > 80 || utf8.RuneCountInString(r.Note) > 120 || strings.TrimSpace(r.Note) == "" || len(r.Scope) > 8192 {
			return fmt.Errorf("말투 지침의 원문 표현(80자)과 내용(120자)을 확인하세요")
		}
		ids[r.ID] = true
	}
	return nil
}
func groupScope(work string, groups []LibraryGroup) string {
	for _, g := range groups {
		for _, s := range g.Sources {
			if s == work {
				return "group:" + g.ID
			}
		}
	}
	return work
}
func applicableSpeech(d speechSettings, work, scope string) []speechRule {
	out := []speechRule{}
	if !d.Enabled || d.Muted[scope] || d.Muted[work] {
		return out
	}
	for _, r := range d.Rules {
		if r.Scope == "" || r.Scope == scope || r.Scope == work {
			out = append(out, r)
		}
	}
	// Prefer explicit, work-specific guidance to examples collected from the library.
	priority := func(r speechRule) int {
		n := 0
		if r.Scope == "" {
			n += 2
		}
		if r.Origin != "" {
			n += 4
		}
		if r.Form == "" {
			n++
		}
		return n
	}
	sort.SliceStable(out, func(i, j int) bool { return priority(out[i]) < priority(out[j]) })
	return out
}
func (m *Manager) dialogueStyleRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/library/name-candidates", m.libraryNameCandidates)
	mux.HandleFunc("GET /api/library/dialogue-style", func(w http.ResponseWriter, r *http.Request) {
		d, _, e := readSpeech(m.root)
		if e != nil {
			action(w, e)
			return
		}
		work := libraryWork(libraryIdentity(r.URL.Query().Get("pageURL")))
		groups, e := readLibraryGroups(m.root)
		if e != nil {
			action(w, e)
			return
		}
		respond(w, map[string]any{"rules": applicableSpeech(d, work, groupScope(work, groups))}, 200)
	})
	mux.HandleFunc("GET /api/dialogue-styles", func(w http.ResponseWriter, r *http.Request) {
		d, rev, e := readSpeech(m.root)
		if e != nil {
			action(w, e)
			return
		}
		respond(w, map[string]any{"settings": d, "revision": rev}, 200)
	})
	mux.HandleFunc("POST /api/dialogue-styles", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Settings speechSettings
			Revision string
		}
		if !decodeLimited(w, r, &b, 4<<20) {
			return
		}
		if e := validateSpeech(b.Settings); e != nil {
			action(w, e)
			return
		}
		m.operation.Lock()
		defer m.operation.Unlock()
		old, rev, e := readSpeech(m.root)
		if e != nil {
			action(w, e)
			return
		}
		if b.Revision != rev {
			action(w, fmt.Errorf("다른 창에서 변경했습니다. 목록을 다시 불러오세요"))
			return
		}
		present := map[string]bool{}
		for _, v := range b.Settings.Rules {
			present[v.ID] = true
		}
		b.Settings.Removed = old.Removed
		for _, v := range old.Rules {
			if strings.HasPrefix(v.ID, "library-") && !present[v.ID] {
				b.Settings.Removed[v.ID] = true
			}
		}
		action(w, writeJSON(speechPath(m.root), b.Settings))
	})
	mux.HandleFunc("POST /api/dialogue-styles/collect", func(w http.ResponseWriter, r *http.Request) {
		// Large libraries can take longer than the normal management write deadline.
		_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
		if !m.speechScan.TryLock() {
			action(w, fmt.Errorf("서재 말투 분석이 이미 진행 중입니다"))
			return
		}
		defer m.speechScan.Unlock()
		rules, stats, e := m.collectSpeech(r.Context())
		if e != nil {
			action(w, e)
			return
		}
		m.operation.Lock()
		defer m.operation.Unlock()
		d, _, e := readSpeech(m.root)
		if e != nil {
			action(w, e)
			return
		}
		// Replace evidence that disappeared when the library or ranking changed.
		// Editing an entry clears Origin and makes it a user preference.
		currentEvidence := map[string]bool{}
		for _, rule := range rules {
			currentEvidence[rule.ID] = true
		}
		kept := d.Rules[:0]
		for _, v := range d.Rules {
			if v.Origin != "" && !currentEvidence[v.ID] {
				stats.Updated++
				continue
			}
			kept = append(kept, v)
		}
		d.Rules = kept
		seen := map[string]int{}
		for i, v := range d.Rules {
			seen[v.ID] = i
		}
		for _, v := range rules {
			if i, exists := seen[v.ID]; exists {
				if d.Rules[i].Origin != "" && d.Rules[i] != v {
					d.Rules[i] = v
					stats.Updated++
				}
			} else if !d.Removed[v.ID] {
				d.Rules = append(d.Rules, v)
				stats.Added++
			}
		}
		if stats.Added+stats.Updated > 0 {
			if e = writeJSON(speechPath(m.root), d); e != nil {
				action(w, e)
				return
			}
		}
		respond(w, stats, 200)
	})
}
