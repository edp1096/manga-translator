package control

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func TestUsageNotes(t *testing.T) {
	root := importFixture(t)
	m := &Manager{root: root}
	h := m.Handler()
	call := func(method string, doc usageDocument, want int) usageDocument {
		t.Helper()
		b, err := json.Marshal(doc)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, "http://127.0.0.1:8794/api/usage-notes", bytes.NewReader(b))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", "http://127.0.0.1:8794")
		req.Header.Set("X-Manga-Control", "1")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("HTTP %d: %s", w.Code, w.Body)
		}
		var result usageDocument
		if want == 200 {
			if err = json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
		}
		return result
	}
	original := call("GET", usageDocument{}, 200)
	if len(original.Rules) == 0 {
		t.Fatal(original)
	}
	edited := usageDocument{[]usageRule{{[]string{"見本", "みほん"}, "견본"}}, original.Revision}
	saved := call("POST", edited, 200)
	call("POST", original, 409)
	call("POST", usageDocument{[]usageRule{edited.Rules[0], edited.Rules[0]}, saved.Revision}, 400)
	dest := t.TempDir()
	if _, err := importData(context.Background(), dest, root, nil); err != nil {
		t.Fatal(err)
	}
	migrated, err := readUsage(filepath.Join(dest, "config", "ja-ko-usage.json"))
	if err != nil || migrated.Revision != saved.Revision {
		t.Fatal(migrated, err)
	}
	h = (&Manager{root: dest}).Handler()
	after := call("GET", usageDocument{}, 200)
	if len(after.Rules) != 1 || after.Rules[0].Note != "견본" {
		t.Fatal(after)
	}
	call("POST", usageDocument{[]usageRule{}, after.Revision}, 200)
	if len(call("GET", usageDocument{}, 200).Rules) != 0 {
		t.Fatal("deleted rules reappeared")
	}
}
