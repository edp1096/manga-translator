package control

import (
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

//go:embed ko-sound-palette.json
var koreanSoundPalette []byte

//go:embed ja-ko-sounds.json
var defaultSoundEffects []byte

//go:embed ja-ko-usage.json
var defaultUsageNotes []byte

type usageRule struct {
	Forms []string `json:"forms"`
	Note  string   `json:"note"`
}
type usageDocument struct {
	Rules    []usageRule `json:"rules"`
	Revision string      `json:"revision"`
}

func validateUsage(rules []usageRule) error {
	if rules == nil {
		return fmt.Errorf("메모 목록이 필요합니다")
	}
	seen := map[string]bool{}
	for i, rule := range rules {
		if len(rule.Forms) == 0 || strings.TrimSpace(rule.Note) == "" {
			return fmt.Errorf("%d번째 메모의 원문 표현과 뜻풀이를 입력하세요", i+1)
		}
		for _, form := range rule.Forms {
			if strings.TrimSpace(form) == "" {
				return fmt.Errorf("%d번째 메모에 빈 원문 표현이 있습니다", i+1)
			}
			if seen[form] {
				return fmt.Errorf("이미 등록된 원문 표현입니다: %s", form)
			}
			seen[form] = true
		}
	}
	return nil
}

func readUsage(path string) (usageDocument, error) {
	raw, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		raw = defaultUsageNotes
	} else if err != nil {
		return usageDocument{}, err
	}
	var rules []usageRule
	if err = json.Unmarshal(raw, &rules); err == nil {
		err = validateUsage(rules)
	}
	if err != nil {
		return usageDocument{}, fmt.Errorf("용법 메모 파일을 확인하세요 (%s): %w", path, err)
	}
	return usageDocument{rules, fmt.Sprintf("%x", sha256.Sum256(raw))}, nil
}

func (m *Manager) usageRoutes(mux *http.ServeMux) {
	path := filepath.Join(m.root, "config", "ja-ko-usage.json")
	mux.HandleFunc("GET /api/usage-notes", func(w http.ResponseWriter, r *http.Request) {
		doc, err := readUsage(path)
		if err != nil {
			action(w, err)
			return
		}
		respond(w, doc, http.StatusOK)
	})
	mux.HandleFunc("POST /api/usage-notes", func(w http.ResponseWriter, r *http.Request) {
		var doc usageDocument
		if !decodeLimited(w, r, &doc, 1<<20) {
			return
		}
		if err := validateUsage(doc.Rules); err != nil {
			respond(w, map[string]string{"error": err.Error()}, 400)
			return
		}
		if !m.operation.TryLock() {
			action(w, fmt.Errorf("다른 관리 작업이 끝난 뒤 다시 저장하세요"))
			return
		}
		defer m.operation.Unlock()
		current, err := readUsage(path)
		if err != nil {
			action(w, err)
			return
		}
		if doc.Revision != current.Revision {
			action(w, fmt.Errorf("메모 목록이 변경됐습니다. 목록을 다시 불러온 뒤 저장하세요"))
			return
		}
		if err = writeJSON(path, doc.Rules); err != nil {
			action(w, err)
			return
		}
		saved, err := readUsage(path)
		if err != nil {
			action(w, err)
			return
		}
		respond(w, saved, http.StatusOK)
	})
}
