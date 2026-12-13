package control

import (
	"bytes"
	"encoding/binary"
	"hash/fnv"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func mcdWord(b []byte, v uint32) []byte {
	var buf [4]byte
	binary.LittleEndian.PutUint32(buf[:], v)
	return append(b, buf[:]...)
}

func mcdHeader(w, h uint32) []byte {
	return mcdWord(mcdWord([]byte("MCD1"), w), h)
}

func mcdRun(b []byte, start, count uint32, rgb ...byte) []byte {
	return append(mcdWord(mcdWord(b, start), count), rgb...)
}

func mcdSeal(b []byte) []byte {
	sum := fnv.New32a()
	_, _ = sum.Write(b)
	return mcdWord(b, sum.Sum32())
}

func mcdFixture() (*image.RGBA, []byte) {
	img := image.NewRGBA(image.Rect(0, 0, 3, 2))
	for i := 0; i < 6; i++ {
		img.SetRGBA(i%3, i/3, color.RGBA{byte(i + 10), 20, 30, 255})
	}
	b := mcdRun(mcdHeader(3, 2), 2, 2, 255, 0, 1, 2, 128, 3)
	return img, mcdSeal(mcdRun(b, 5, 1, 4, 5, 250))
}

func checkMCDPixels(t *testing.T, img image.Image) {
	t.Helper()
	if img.Bounds() != image.Rect(0, 0, 3, 2) {
		t.Fatalf("unexpected bounds: %v", img.Bounds())
	}
	for i, want := range []color.RGBA{
		{10, 20, 30, 255}, {11, 20, 30, 255}, {255, 0, 1, 255},
		{2, 128, 3, 255}, {14, 20, 30, 255}, {4, 5, 250, 255},
	} {
		if got := color.RGBAModel.Convert(img.At(i%3, i/3)); got != want {
			t.Errorf("pixel %d: got %v, want %v", i, got, want)
		}
	}
}

func TestApplyCleanDelta(t *testing.T) {
	img, data := mcdFixture()
	before := append([]byte(nil), img.Pix...)
	if err := applyCleanDelta(img, mcdSeal(mcdHeader(3, 2))); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(before, img.Pix) {
		t.Fatal("empty delta changed pixels")
	}
	if err := applyCleanDelta(img, data); err != nil {
		t.Fatal(err)
	}
	checkMCDPixels(t, img)
}

func TestApplyCleanDeltaInvalid(t *testing.T) {
	header := func() []byte { return mcdHeader(3, 2) }
	first := func() []byte { return mcdRun(header(), 2, 2, 1, 2, 3, 4, 5, 6) }
	magic := header()
	magic[3] = '2'
	_, corrupt := mcdFixture()
	corrupt[20] ^= 1
	for name, data := range map[string][]byte{
		"empty file":     nil,
		"short header":   mcdSeal(header()[:8]),
		"magic":          mcdSeal(magic),
		"swapped size":   mcdSeal(mcdHeader(2, 3)),
		"zero width":     mcdSeal(mcdHeader(0, 2)),
		"missing hash":   header(),
		"changed RGB":    corrupt,
		"partial run":    mcdSeal(mcdWord(header(), 1)),
		"short RGB":      mcdSeal(mcdRun(header(), 1, 1, 1, 2)),
		"zero count":     mcdSeal(mcdRun(header(), 0, 0)),
		"past end":       mcdSeal(mcdRun(header(), 5, 2, 1, 2, 3, 4, 5, 6)),
		"start overflow": mcdSeal(mcdRun(header(), ^uint32(0), 1, 1, 2, 3)),
		"count overflow": mcdSeal(mcdRun(header(), 1, ^uint32(0))),
		"overlap":        mcdSeal(mcdRun(first(), 3, 1, 7, 8, 9)),
		"out of order":   mcdSeal(mcdRun(first(), 0, 1, 7, 8, 9)),
		"trailing byte":  mcdSeal(append(first(), 0)),
	} {
		t.Run(name, func(t *testing.T) {
			img, _ := mcdFixture()
			if err := applyCleanDelta(img, data); err == nil {
				t.Fatal("accepted invalid delta")
			}
		})
	}
}

func TestApplyCleanDeltaPixelLimit(t *testing.T) {
	// Empty deltas need only bounds, avoiding a 160 MB pixel allocation.
	for _, width := range []int{8000, 8001} {
		img := &image.RGBA{Rect: image.Rect(0, 0, width, 5000), Stride: width * 4}
		err := applyCleanDelta(img, mcdSeal(mcdHeader(uint32(width), 5000)))
		if (err != nil) != (width > 8000) {
			t.Errorf("width %d: unexpected error result: %v", width, err)
		}
	}
}

func TestApplyCleanDeltaByteLimit(t *testing.T) {
	const limit = 8 << 20
	const pixels = (limit + 1 - 24) / 3
	img := image.NewRGBA(image.Rect(0, 0, pixels, 1))
	buf := make([]byte, limit+1)
	copy(buf, mcdHeader(pixels, 1))
	// Two adjacent runs fit exactly; one larger run exceeds the cap by one.
	b := mcdRun(buf[:12], 0, 1, 0, 0, 0)
	b = mcdRun(b, 1, pixels-4)
	if err := applyCleanDelta(img, mcdSeal(b[:limit-4])); err != nil {
		t.Fatalf("exactly 8 MiB: %v", err)
	}
	b = mcdRun(buf[:12], 0, pixels)
	if err := applyCleanDelta(img, mcdSeal(b[:limit-3])); err == nil {
		t.Fatal("accepted 8 MiB + 1 byte")
	}
}

func TestServeCleanDelta(t *testing.T) {
	dir := t.TempDir()
	write := func(name string, data []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	get := func(span string, status int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/cleaned.png", nil)
		if span != "" {
			r.Header.Set("Range", span)
		}
		w := httptest.NewRecorder()
		serveCleanDelta(w, r, dir)
		if w.Code != status {
			t.Fatalf("Range %q: got HTTP %d, want %d", span, w.Code, status)
		}
		return w
	}
	img, data := mcdFixture()
	var original bytes.Buffer
	if err := png.Encode(&original, img); err != nil {
		t.Fatal(err)
	}
	write("original.png", original.Bytes())
	get("", http.StatusNotFound)
	write("cleaned.delta", data)
	full := get("", http.StatusOK)
	if got := full.Header().Get("Content-Type"); got != "image/png" {
		t.Errorf("Content-Type: %q", got)
	}
	body := full.Body.Bytes()
	got, err := png.Decode(bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	checkMCDPixels(t, got)
	part := get("bytes=8-23", http.StatusPartialContent)
	if !bytes.Equal(part.Body.Bytes(), body[8:24]) {
		t.Error("range differs from reconstructed PNG")
	}
	get("bytes=999999-", http.StatusRequestedRangeNotSatisfiable)
	data[len(data)-1] ^= 1
	write("cleaned.delta", data)
	get("", http.StatusInternalServerError)
}

func TestDeltaLibraryAsset(t *testing.T) {
	m := &Manager{root: t.TempDir()}
	id := fixtureJob(t, m.root, 12, false)
	dir, err := jobPath(m.root, id)
	if err != nil {
		t.Fatal(err)
	}
	img, delta := mcdFixture()
	var raw bytes.Buffer
	if err := png.Encode(&raw, img); err != nil {
		t.Fatal(err)
	}
	for name, b := range map[string][]byte{"original.png": raw.Bytes(), "cleaned.delta": delta, "request.json": []byte(`{"pageURL":"https://example.com/episode","target":"Korean","sourceURL":"img"}`), "result.json": []byte(`{"width":3,"height":2,"target":"Korean","regions":[]}`)} {
		if err := os.WriteFile(filepath.Join(dir, name), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	list, err := m.Library("")
	if err != nil || len(list.Chapters) != 1 || list.Chapters[0].Ready != 1 {
		t.Fatal(list, err)
	}
	h := m.Handler()
	get := func(query string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "http://127.0.0.1:8794/api/library/assets/"+id+"/cleaned.png"+query, nil)
		r.Header.Set("Range", "bytes=0-1048575")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 206 {
			t.Fatal(w.Code, w.Body.String())
		}
		return w
	}
	fast := get("?delta=1")
	if fast.Header().Get("Content-Type") != "application/vnd.manga.cleaned-delta" || !bytes.Equal(fast.Body.Bytes(), delta) {
		t.Fatal("wrong delta response")
	}
	restored, err := png.Decode(get("").Body)
	if err != nil {
		t.Fatal(err)
	}
	checkMCDPixels(t, restored)
}
