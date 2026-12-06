package poster

import (
	"context"
	"image"
	"image/color"
	"image/draw"
	"testing"
)

func TestKnownCoverTitleSplitsAtTheGapBetweenColumns(t *testing.T) {
	regions := []Region{
		{Box: [4]int{380, 30, 460, 460}},
		{Box: [4]int{290, 30, 370, 460}},
		{Box: [4]int{130, 30, 210, 460}},
		{Box: [4]int{40, 30, 120, 460}},
	}
	if !placeKnownCoverTitle(regions, []int{0, 1, 2, 3}, "문을 열어 줘, 여기서 기다릴게") {
		t.Fatal("could not fit the known title")
	}
	for i, want := range []string{"문을", "열어 줘,", "여기서", "기다릴게"} {
		if !regions[i].Enabled || regions[i].Translation != want {
			t.Fatalf("column %d got %q, want %q", i, regions[i].Translation, want)
		}
	}
}

func TestColumnRestorationPreservesArtworkOfOtherColors(t *testing.T) {
	src := image.NewNRGBA(image.Rect(0, 0, 100, 220))
	background := color.NRGBA{105, 110, 112, 255}
	paintRect(src, src.Bounds(), background)
	column := image.Rect(25, 15, 70, 208)
	top := image.Rect(41, 38, 52, 78)
	bottom := image.Rect(44, 147, 55, 180)
	ink := color.NRGBA{221, 10, 167, 255}
	paintRect(src, top, ink)
	paintRect(src, bottom, color.White)
	dst := image.NewNRGBA(src.Bounds())
	draw.Draw(dst, dst.Bounds(), src, src.Bounds().Min, draw.Src)
	if _, err := restoreInkMatching(context.Background(), src, dst, column, ink, titleInkMatcher(ink)); err != nil {
		t.Fatal(err)
	}
	p := top.Min.Add(image.Pt(5, 10))
	if got := dst.NRGBAAt(p.X, p.Y); rgbGap(got, background) > 8 {
		t.Fatalf("ink stroke was not restored: %v", got)
	}
	p = bottom.Min.Add(image.Pt(5, 10))
	if dst.NRGBAAt(p.X, p.Y) != src.NRGBAAt(p.X, p.Y) {
		t.Fatalf("unrelated white artwork was changed")
	}
}
