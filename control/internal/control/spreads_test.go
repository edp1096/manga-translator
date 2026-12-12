package control

import (
	"image"
	"image/color"
	"reflect"
	"testing"
)

func TestSpreadPageOrder(t *testing.T) {
	const chapter = "https://example.org/chapter"
	makeJob := func(id, source string, n int) JobInfo {
		return JobInfo{ID: id, Page: n, PageURL: chapter, Target: "Korean", SourceURL: source, libraryReady: true}
	}
	jobs := []JobInfo{makeJob("4", "four", 4), makeJob("2", "two", 2), makeJob("old", "two", 2), makeJob("1", "one", 1), makeJob("3", "three", 3), makeJob("other", "different", 3)}
	got, ambiguous := spreadPages(jobs, chapter, "Korean")
	want := []spreadPage{{"1", "one", 1}, {"2", "two", 2}, {"4", "four", 4}}
	if ambiguous != 1 || !reflect.DeepEqual(want, got) {
		t.Fatalf("order: %+v %d", got, ambiguous)
	}
	if rows, _ := spreadPages(jobs, chapter, "English"); len(rows) != 0 {
		t.Fatal("wrong language")
	}
}
func TestSpreadStripOrientation(t *testing.T) {
	im := image.NewRGBA(image.Rect(0, 0, 900, 1200))
	for y := 0; y < 1200; y++ {
		for x := 0; x < 30; x++ {
			im.SetRGBA(x, y, color.RGBA{255, 255, 255, 255})
		}
	}
	strips := spreadEdges(im)
	if len(strips) != 4 {
		t.Fatal(len(strips))
	}
	for i, s := range strips {
		if len(s) != 720 || s[360] != byte(255*(1-i%2)) {
			t.Fatalf("strip %d", i)
		}
	}
}
