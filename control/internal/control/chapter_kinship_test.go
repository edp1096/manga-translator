package control

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestSiblingInflection(t *testing.T) {
	for before, want := range map[string]string{
		"형이라면 며칠 전,": "오빠라면 며칠 전,", "형이 죽은 이유": "오빠가 죽은 이유",
		"우리 오빠는?": "우리 형은?", "오빠를 만나러": "형을 만나러", "고마워, 언니.": "고마워, 누나.",
		"형사": "", "인형이": "", "형님": "", "형과 오빠": "", "형태가": "", "오빠분께서": "",
	} {
		rel := "兄"
		if before == "고마워, 언니." {
			rel = "姉"
		}
		if _, got := siblingSwap(before, rel); got != want {
			t.Errorf("%q => %q, want %q", before, got, want)
		}
	}
}

func TestSiblingLinks(t *testing.T) {
	lines := []siblingLine{
		{job: "a", page: 1, term: "형", replacement: "오빠가"},
		{page: 2, term: "오빠"}, {page: 3, term: "오빠"},
		{job: "b", page: 5, term: "형", replacement: "오빠가"},
		{page: 6, term: "오빠"},
	}
	clues := []siblingLine{{page: 2, relation: "妹"}, {page: 5, relation: "弟"}}
	plan := map[string][]chapterChange{}
	decideSiblings(plan, lines, clues, []siblingAnswer{{1, 1}, {2, 1}, {3, 1}, {4, 2}})
	if len(plan) != 1 || len(plan["a"]) != 1 || !plan["a"][0].Apply {
		t.Fatalf("wrong speaker: %+v", plan)
	}
	for _, answers := range [][]siblingAnswer{nil, {{1, 1}, {2, 1}}, {{1, 1}, {1, 1}, {2, 1}, {3, 1}}, {{1, 9}, {2, 9}, {3, 9}}} {
		plan = map[string][]chapterChange{}
		decideSiblings(plan, lines, clues, answers)
		if len(plan["a"]) != 1 || plan["a"][0].Apply {
			t.Fatalf("unsafe correction: %+v", plan)
		}
	}
}

func TestSiblingProtected(t *testing.T) {
	for _, extra := range []string{`,"manual":true`, `,"textEdited":true`, `,"manualRecognition":{}`, `,"nameEdit":{}`, `,"ocrUnreliable":true`, ""} {
		raw := json.RawMessage(`{"regions":[{"id":1,"type":"text","text":"兄が","translation":"형이"` + extra + `}]}`)
		var rules []siblingRule
		if extra == "" {
			rules = []siblingRule{{"兄"}}
		}
		for _, line := range siblingLines(chapterPage{Stage: "kinship", Job: "a"}, raw, rules) {
			if line.job != "" {
				t.Fatalf("unprotected %s", raw)
			}
		}
	}
}

func TestChapterSiblingResume(t *testing.T) {
	f := newContextChapterTest(t, 3, 1)
	var spec chapterSpec
	if err := json.Unmarshal(f.body, &spec); err != nil {
		t.Fatal(err)
	}
	for i, p := range spec.Pages {
		dir, _ := jobPath(f.root, p.Job)
		raw := map[string]any{"target": "Korean", "width": 100, "height": 200, "regions": []any{map[string]any{"id": 2, "type": "text", "text": "兄が", "translation": []string{"형이", "오빠가", "오빠가"}[i]}}}
		if err := writeJSON(filepath.Join(dir, "result.json"), raw); err != nil {
			t.Fatal(err)
		}
	}
	f.request("POST", "")
	f.next().reply <- 200
	second := f.next()
	if s := f.request("GET", ""); s.Pages[0].Stage != "kinship" {
		t.Fatal(s)
	}
	f.request("POST", "/pause")
	second.reply <- 200
	f.idle()
	f.queue.close()
	f.connect()
	f.queue.recoverRuns()
	f.request("POST", "/resume")
	third := f.next()
	if third.page != 3 {
		t.Fatal(third.page)
	}
	third.reply <- 200
	if s := f.idle(); s.State != "done" {
		t.Fatal(s)
	}
	got := f.request("GET", "/pages/1").Suggestions
	if len(got) != 2 || got[1].Apply || got[1].Translation != "오빠가" {
		t.Fatal(got)
	}
	dir, _ := jobPath(f.root, spec.Pages[0].Job)
	saved, err := os.ReadFile(filepath.Join(dir, suggestionFile))
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(filepath.Join(dir, "result.json"))
	if len(matchingSuggestions(saved, raw)) != 1 || len(matchingSuggestions(saved, json.RawMessage(`{"regions":[{"id":2,"text":"兄が","translation":"수정"}]}`))) != 0 {
		t.Fatal("stale suggestion")
	}
}

func TestSiblingWindowCoverage(t *testing.T) {
	for n := 1; n < 100; n++ {
		group := make([]siblingLine, n)
		for i := range group {
			group[i] = siblingLine{id: i, job: "editable"}
		}
		count := 0
		for start := 0; start < n; {
			lines, end := siblingWindow(group, start)
			if end <= start || len(lines) > 12 {
				t.Fatal(n, start, end)
			}
			for i, l := range lines {
				if l.job == "" {
					continue
				}
				if l.id != count || i < min(3, l.id) || len(lines)-1-i < min(3, n-1-l.id) {
					t.Fatal(n, start, i, l)
				}
				count++
			}
			start = end
		}
		if count != n {
			t.Fatal(count, n)
		}
	}
}
