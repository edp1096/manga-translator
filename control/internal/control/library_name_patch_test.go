package control

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestPatchLibraryNamesKeepsLaterEdits(t *testing.T) {
	root := t.TempDir()
	id := fixtureJob(t, root, 1, false)
	folder, _ := jobPath(root, id)
	const chapter = "https://reader.test/title/ch-1"
	base := json.RawMessage(`{"target":"Korean","width":100,"height":200,"regions":[{"id":1,"type":"text","text":"山の里","translation":"옛 표기"},{"id":2,"type":"text","text":"山の里","translation":"다른 표기"}]}`)
	if e := os.WriteFile(filepath.Join(folder, "result.json"), base, 0600); e != nil {
		t.Fatal(e)
	}
	if e := writeJSON(filepath.Join(folder, "request.json"), map[string]string{"pageURL": chapter}); e != nil {
		t.Fatal(e)
	}
	before := json.RawMessage(`{"target":"Korean","width":100,"height":200,"regions":[{"id":1,"type":"text","text":"山の里","translation":"옛 표기","fontSize":39},{"id":2,"type":"text","text":"山の里","translation":"직접 편집한 표기"}]}`)
	if e := writeJSON(filepath.Join(folder, "presentation.json"), map[string]any{"result": before, "bubbles": []int{3}}); e != nil {
		t.Fatal(e)
	}
	patch := libraryNamePatch{Work: "w", Revision: "r", Chapter: chapter, Changes: []libraryNameChange{{1, "山の里", "옛 표기", "산마을"}, {2, "山の里", "직접 편집한 표기", "산마을"}}}
	run := func(n int) {
		w := httptest.NewRecorder()
		patchLibraryNames(w, root, id, base, &patch)
		var result struct {
			Applied   []int
			Conflicts int
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Applied) != n || result.Conflicts != 2-n {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	run(1)
	run(0)
	b, err := os.ReadFile(filepath.Join(folder, "presentation.json"))
	if err != nil {
		t.Fatal(err)
	}
	var saved struct {
		Bubbles []int
		Result  struct {
			Regions []struct {
				Translation string
				FontSize    int
				NameEdit    struct{ Before string }
			}
		}
	}
	if json.Unmarshal(b, &saved) != nil || len(saved.Bubbles) != 1 || saved.Result.Regions[0].NameEdit.Before != "옛 표기" || saved.Result.Regions[0].FontSize != 39 || saved.Result.Regions[1].Translation != "직접 편집한 표기" {
		t.Fatal(string(b))
	}
	patch.Chapter = "https://reader.test/other/ch-1"
	w := httptest.NewRecorder()
	patchLibraryNames(w, root, id, base, &patch)
	if w.Code != 409 {
		t.Fatal(w.Code)
	}
}
