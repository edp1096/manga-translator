package poster

import (
	"image"
	"image/color"
	"testing"
)

func TestPosterRanksWordmarkAheadOfCurveAndFitsObservedArc(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 480, 260))
	for y := 0; y < 260; y++ {
		for x := 0; x < 480; x++ {
			img.SetNRGBA(x, y, color.NRGBA{R: 38, G: 75, B: 49, A: 255})
		}
	}
	for x := 10; x < 470; x++ {
		if x%18 > 9 {
			continue
		}
		y := 24 + (x-240)*(x-240)/800
		for py := y - 6; py <= y+6; py++ {
			img.SetNRGBA(x, py, color.NRGBA{R: 253, G: 250, B: 248, A: 255})
		}
	}
	in := []Region{
		{ID: "arc", Role: "title", Layout: "curve", Source: "曲線キャッチコピー", Box: [4]int{0, 4, 480, 114}, Curve: [][2]int{{0, 54}, {480, 54}}},
		{ID: "latin", Role: "title", Layout: "horizontal", Source: "English subtitle", Box: [4]int{120, 184, 370, 207}},
		{ID: "main", Role: "title", Layout: "horizontal", Source: "本作品のタイトル", Box: [4]int{46, 119, 430, 178}},
	}
	out := planCoverRegions(img, in, "poster")
	if len(out) != 3 || out[0].ID != "main" || out[1].Role != "copy" || out[2].Role != "subtitle" {
		t.Fatalf("incorrect poster roles: %+v", out)
	}
	curve := out[1].Curve
	if len(curve) < 7 || curve[0][1]-curve[len(curve)/2][1] < 30 || curve[len(curve)-1][1]-curve[len(curve)/2][1] < 30 {
		t.Fatalf("fit did not follow visible arc: %v", curve)
	}
	if out[1].Ink == "" {
		t.Fatal("bright text ink was not detected")
	}
	logo := planCoverRegions(img, in, "title")
	if len(logo) != 1 || logo[0].ID != "main" {
		t.Fatalf("extra elements passed title scope: %+v", logo)
	}
}
