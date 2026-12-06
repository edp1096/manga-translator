package control

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"manga-translator/control/internal/poster"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCoverDraftSaveKeepsExistingRender(t *testing.T) {
	m := &Manager{root: t.TempDir()}
	mux := http.NewServeMux()
	m.coverRoutes(mux)
	s := m.coverWorkspace()
	source := image.NewNRGBA(image.Rect(0, 0, 160, 120))
	job, err := s.create(coverUpload{pages: []image.Image{source}}, false)
	if err != nil {
		t.Fatal(err)
	}
	original := [4]int{5, 5, 45, 35}
	job.Regions = []poster.Region{{ID: "title", Role: "title", Box: original, Enabled: true}}
	job.Progress = nil
	if err = s.save(job); err != nil {
		t.Fatal(err)
	}
	if err = s.storeResult(context.Background(), job, poster.Result{Cover: source}, nil); err != nil {
		t.Fatal(err)
	}
	result := filepath.Join(s.root, job.ID, "render-1", "cover.png")
	before, err := os.ReadFile(result)
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/covers/"+job.ID+"/edits", strings.NewReader(`{"regions":[{"id":"title","role":"title","box":[70,25,150,60],"layout":"arc","arcFromCenter":true,"enabled":true}]}`))
	request.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, request)
	if w.Code != http.StatusOK {
		t.Fatalf("save edits: %d %s", w.Code, w.Body.String())
	}
	saved, err := s.read(job.ID)
	if err != nil || saved.Revision != 1 || !saved.PendingEdits || saved.Status != "done" || len(saved.Progress) != 0 || len(s.active) != 0 {
		t.Fatalf("save started or replaced a render: %+v, %v", saved, err)
	}
	if saved.Regions[0].Box != ([4]int{70, 25, 150, 60}) || saved.Regions[0].MaskBounds() != original {
		t.Fatalf("saved region %+v", saved.Regions[0])
	}
	after, err := os.ReadFile(result)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatalf("finished image changed after saving edits: %v", err)
	}
}

func TestCoverRestorationCacheIgnoresTextPlacement(t *testing.T) {
	s := &coverWorkspace{root: t.TempDir()}
	job := coverJob{ID: "af6254a2-dd7d-43dc-9915-d525174d185b", Revision: 1}
	dir := filepath.Join(s.root, job.ID, coverRevision(job.Revision))
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	source := image.NewNRGBA(image.Rect(0, 0, 96, 96))
	path := filepath.Join(s.root, job.ID, "page-1.png")
	if _, err := coverImage(path, source); err != nil {
		t.Fatal(err)
	}
	mask := [4]int{10, 10, 45, 45}
	job.Regions = []poster.Region{{ID: "title", TitlePart: true, Enabled: true, MaskBox: &mask, Translation: "기존"}}
	key := coverBackgroundKey(path, coverMaskRegions(job.Regions))
	if key == "" {
		t.Fatal("could not fingerprint source")
	}
	if err := writeJSON(filepath.Join(dir, "restoration.json"), coverBackground{Key: key, Replaced: map[string]bool{"title": true}}); err != nil {
		t.Fatal(err)
	}
	if _, err := coverImage(filepath.Join(dir, "restoration.png"), source); err != nil {
		t.Fatal(err)
	}
	job.Regions[0].Box = [4]int{50, 50, 90, 90}
	job.Regions[0].Translation = "수정"
	patch, err := s.restoreBackground(context.Background(), job, path, source, false, func(poster.Step) {})
	if err != nil || patch == nil || patch.Key != key || !patch.Replaced["title"] {
		t.Fatalf("failed to reuse stored restoration without a model manager: %+v, %v", patch, err)
	}
	mask[0]++
	if coverBackgroundKey(path, coverMaskRegions(job.Regions)) == key {
		t.Fatal("editing the mask should invalidate the restoration")
	}
	patch, err = s.restoreBackground(context.Background(), job, path, source, false, func(poster.Step) {})
	if patch != nil || !errors.Is(err, errCoverBackgroundUnavailable) {
		t.Fatalf("save must never fall back to a model: %+v, %v", patch, err)
	}
}

func TestCoverImportSpreadScopeAndRetention(t *testing.T) {
	m := &Manager{root: t.TempDir(), extensionID: fixtureExtension}
	if e := m.ensureCredentials(); e != nil {
		t.Fatal(e)
	}
	token, e := os.ReadFile(filepath.Join(m.root, "data", "native_api", "access-token"))
	if e != nil {
		t.Fatal(e)
	}
	mux := http.NewServeMux()
	m.coverRoutes(mux)
	makeUpload := func(header bool) *httptest.ResponseRecorder {
		t.Helper()
		var data bytes.Buffer
		form := multipart.NewWriter(&data)
		_ = form.WriteField("direction", "rtl")
		for i, c := range []color.RGBA{{R: 231, A: 255}, {G: 222, A: 255}} {
			img := image.NewRGBA(image.Rect(0, 0, 20+i*5, 30))
			draw.Draw(img, img.Bounds(), image.NewUniform(c), image.Point{}, draw.Src)
			part, err := form.CreateFormFile("pages", "page.png")
			if err != nil {
				t.Fatal(err)
			}
			if err = png.Encode(part, img); err != nil {
				t.Fatal(err)
			}
		}
		if err := form.Close(); err != nil {
			t.Fatal(err)
		}
		request := httptest.NewRequest(http.MethodPost, "/api/covers/import", &data)
		request.Header.Set("Content-Type", form.FormDataContentType())
		if header {
			request.Header.Set("Authorization", "Bearer "+strings.TrimSpace(string(token)))
			request.Header.Set("X-Manga-Extension", fixtureExtension)
			request.Header.Set("Origin", "chrome-extension://"+fixtureExtension)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, request)
		return w
	}
	if w := makeUpload(false); w.Code != http.StatusForbidden {
		t.Fatalf("unpaired upload returned %d", w.Code)
	}
	w := makeUpload(true)
	if w.Code != http.StatusAccepted {
		t.Fatalf("upload returned %d: %s", w.Code, w.Body.String())
	}
	var created struct{ ID string }
	if e := json.Unmarshal(w.Body.Bytes(), &created); e != nil || !jobIdentifier.MatchString(created.ID) {
		t.Fatal(e, w.Body.String())
	}
	s := m.coverWorkspace()
	job, e := s.read(created.ID)
	if e != nil || job.Status != "review" || job.Scope != "title" || len(job.Pages) != 2 || job.Pages[0].X != 25 || job.Pages[1].X != 0 {
		t.Fatalf("incorrect import: %#v, %v", job, e)
	}
	imageReply := httptest.NewRecorder()
	mux.ServeHTTP(imageReply, httptest.NewRequest(http.MethodGet, "/api/covers/"+job.ID+"/image/original.png", nil))
	img, e := png.Decode(imageReply.Body)
	if e != nil {
		t.Fatal(e)
	}
	if got := color.RGBAModel.Convert(img.At(4, 4)); got != (color.RGBA{G: 222, A: 255}) {
		t.Fatalf("left page color %v", got)
	}
	if got := color.RGBAModel.Convert(img.At(34, 4)); got != (color.RGBA{R: 231, A: 255}) {
		t.Fatalf("right page color %v", got)
	}
	copy := []poster.Region{{ID: "copy", Role: "copy", Translation: "소개", Box: [4]int{3, 3, 18, 18}, Enabled: true}}
	if err := validateCoverRegions(job, copy, true); err == nil {
		t.Fatal("title-only draft accepted promotional copy")
	}
	job.Scope = "poster"
	if err := validateCoverRegions(job, copy, true); err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-48 * time.Hour)
	job.UpdatedAt, job.Kept = past, true
	if e = s.save(job); e != nil {
		t.Fatal(e)
	}
	if e = writeJSON(filepath.Join(s.root, "policy.json"), coverPolicy{RetentionDays: 1}); e != nil {
		t.Fatal(e)
	}
	s.prune(time.Now())
	if _, e = s.read(job.ID); e != nil {
		t.Fatal("kept job was removed", e)
	}
	job.Kept = false
	if e = s.save(job); e != nil {
		t.Fatal(e)
	}
	s.prune(time.Now())
	if _, e = s.read(job.ID); !os.IsNotExist(e) {
		t.Fatal("expired job still exists", e)
	}
}
