package control

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSpeechEvidenceAndWorkScope(t *testing.T) {
	root := t.TempDir()
	m := &Manager{root: root}
	for i, work := range []string{"first", "first", "second"} {
		id := fixtureJob(t, root, i+1, false)
		p, _ := jobPath(root, id)
		chapter := fmt.Sprintf("https://reader.test/%s-chapter-%d.html", work, i+1)
		if err := writeJSON(filepath.Join(p, "request.json"), map[string]string{"pageURL": chapter, "sourceURL": chapter + "/1", "target": "Korean"}); err != nil {
			t.Fatal(err)
		}
		if err := writeJSON(filepath.Join(p, "result.json"), map[string]any{"width": 100, "height": 200, "target": "Korean", "regions": []map[string]any{{"type": "text", "text": "お待ちください", "translation": "기다려 주세요."}, {"type": "effect", "text": "やがる", "translation": "제외"}}}); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(p, "cleaned.png"), []byte("test"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	rules, stats, e := m.collectSpeech(context.Background())
	if e != nil || stats.Lines != 3 || stats.Chapters != 3 || len(rules) != 2 {
		t.Fatal(rules, stats, e)
	}
	d, _, e := readSpeech(root)
	if e != nil {
		t.Fatal(e)
	}
	d.Rules = rules
	if got := applicableSpeech(d, "https://reader.test/first", "https://reader.test/first"); len(got) != 2 {
		t.Fatal(got)
	}
	if got := applicableSpeech(d, "https://reader.test/second", "https://reader.test/second"); len(got) != 0 {
		t.Fatal(got)
	}
	d.Muted["https://reader.test/first"] = true
	if got := applicableSpeech(d, "https://reader.test/first", "https://reader.test/first"); len(got) != 0 {
		t.Fatal(got)
	}
	for _, v := range rules {
		if !strings.Contains(v.Note, "기다려 주세요.") {
			t.Fatal(v)
		}
	}
}
