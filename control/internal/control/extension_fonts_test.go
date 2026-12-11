package control

import (
	"archive/zip"
	"bytes"
	"io"
	"log"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

func TestPackagedFontInstallAndZip(t *testing.T) {
	bundle := fixtureBundle(testArtifact([]byte("test"), "http://localhost/test"))
	bundle["extension/fonts/dialogue.woff"] = &fstest.MapFile{Data: []byte("woff fixture")}
	m, err := NewManager(t.TempDir(), bundle, log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	data, err := os.ReadFile(filepath.Join(m.root, "extension/fonts/dialogue.woff"))
	if err != nil || string(data) != "woff fixture" {
		t.Fatalf("installed font: %q %v", data, err)
	}
	w := httptest.NewRecorder()
	m.Handler().ServeHTTP(w, httptest.NewRequest("GET", "http://127.0.0.1:8794/extension.zip", nil))
	if w.Code != 200 {
		t.Fatal(w.Code)
	}
	z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range z.File {
		if f.Name == "fonts/dialogue.woff" {
			r, err := f.Open()
			if err != nil {
				t.Fatal(err)
			}
			defer r.Close()
			b, _ := io.ReadAll(r)
			if string(b) != "woff fixture" {
				t.Fatal("font changed")
			}
			return
		}
	}
	t.Fatal("font missing from extension zip")
}

func TestExtensionZIPWithoutFonts(t *testing.T) {
	bundle := fixtureBundle(testArtifact([]byte("test"), "http://localhost/test"))
	bundle["extension/manifest.json"] = &fstest.MapFile{Data: []byte(`{"manifest_version":3}`)}
	bundle["extension/fonts/dialogue.woff"] = &fstest.MapFile{Data: []byte("font")}
	bundle["extension/fonts/specimens/guide.png"] = &fstest.MapFile{Data: []byte("specimen")}
	bundle["extension/fonts.js"] = &fstest.MapFile{Data: []byte("font selection script")}
	m := &Manager{root: t.TempDir(), bundle: bundle}
	w := httptest.NewRecorder()
	m.Handler().ServeHTTP(w, httptest.NewRequest("GET", "http://127.0.0.1:8794/extension_nofont.zip", nil))
	if w.Code != 200 || w.Header().Get("Content-Disposition") != `attachment; filename="extension_nofont.zip"` {
		t.Fatalf("status %d, disposition %q", w.Code, w.Header().Get("Content-Disposition"))
	}
	z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	files := map[string]bool{}
	for _, file := range z.File {
		if strings.HasPrefix(file.Name, "fonts/") {
			t.Fatalf("font directory packaged: %s", file.Name)
		}
		files[file.Name] = true
	}
	if !files["manifest.json"] || !files["fonts.js"] {
		t.Fatalf("extension resources missing: %v", files)
	}
}
