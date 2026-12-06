package poster

import (
	"bytes"
	"context"
	"crypto/sha256"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"io/fs"
	"os"
	"testing"

	"golang.org/x/image/font/sfnt"
)

func testFontFS() fs.FS { return os.DirFS("../assets/bundle") }
func paintRect(dst draw.Image, r image.Rectangle, c color.Color) {
	draw.Draw(dst, r, image.NewUniform(c), image.Point{}, draw.Src)
}

func TestPosterRestoresOnlyForeground(t *testing.T) {
	b := image.Rect(17, 23, 145, 103)
	src := image.NewNRGBA(b)
	// An exactly linear paper gradient makes the correct fill known under every stroke.
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			v := uint8(80 + x - b.Min.X)
			src.SetNRGBA(x, y, color.NRGBA{v, v + 10, v + 20, 255})
		}
	}
	art := image.Rect(102, 38, 123, 62)
	paintRect(src, art, color.NRGBA{6, 64, 170, 255})
	expected := append([]byte(nil), src.Pix...)
	for _, x := range []int{50, 58, 68} {
		paintRect(src, image.Rect(x, 41, x+3, 62), color.Black)
	}
	original := sha256.Sum256(src.Pix)
	dst := image.NewNRGBA(b)
	copy(dst.Pix, src.Pix)
	_, err := restoreInk(context.Background(), src, dst, image.Rect(40, 32, 120, 69), color.NRGBA{})
	if err != nil {
		t.Fatal(err)
	}
	if original != sha256.Sum256(src.Pix) {
		t.Fatal("source was modified")
	}
	for i, v := range dst.Pix {
		if v != expected[i] {
			t.Fatalf("byte %d at %v: got %d want %d", i, image.Pt(b.Min.X+(i/4)%b.Dx(), b.Min.Y+(i/4)/b.Dx()), v, expected[i])
		}
	}
}

func TestPosterMovingLetteringKeepsOriginalMask(t *testing.T) {
	b := image.Rect(0, 0, 270, 145)
	src := image.NewNRGBA(b)
	paper := color.NRGBA{240, 232, 221, 255}
	paintRect(src, b, paper)
	mask := [4]int{20, 18, 100, 77}
	for _, x := range []int{38, 52, 66} {
		paintRect(src, image.Rect(x, 35, x+4, 58), color.Black)
	}
	retainedMark := image.Rect(140, 27, 144, 34)
	paintRect(src, retainedMark, color.Black)
	region := Region{ID: "title", Role: "title", Translation: "번역", Ink: "#e10000", Enabled: true,
		MaskBox: &mask, Box: [4]int{135, 25, 240, 85}}
	ctx := context.Background()
	for _, box := range [][4]int{region.Box, {145, 87, 250, 142}} {
		region.Box = box
		result, err := Render(ctx, src, []Region{region}, testFontFS(), nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		out := result.Cover.(*image.NRGBA)
		if got := out.NRGBAAt(38, 45); got != paper {
			t.Fatalf("original lettering returned after moving the box: %v", got)
		}
		paint := image.Rect(box[0], box[1], box[2], box[3])
		if !image.Pt(141, 29).In(paint) && out.NRGBAAt(141, 29) != (color.NRGBA{0, 0, 0, 255}) {
			t.Fatal("original artwork did not reappear under the old paint box")
		}
		drawn := false
		for y := paint.Min.Y; y < paint.Max.Y; y++ {
			for x := paint.Min.X; x < paint.Max.X; x++ {
				c := out.NRGBAAt(x, y)
				drawn = drawn || c.R > 200 && c.G < 50 && c.B < 50
			}
		}
		if !drawn {
			t.Fatalf("no translation at moved paint box %v", paint)
		}
	}
}

func TestPosterBundledFontsAndTypography(t *testing.T) {
	ctx := context.Background()
	assets := testFontFS()
	book := fontBook{assets: assets, parsed: map[string]*sfnt.Font{}}
	for _, f := range Fonts() {
		if _, err := shape(ctx, &book, f.ID, "한글 제목"); err != nil {
			t.Fatalf("%s: %v", f.ID, err)
		}
	}
	r := Region{ID: "work", Role: "title", Enabled: true, Translation: "하늘빛", Box: [4]int{14, 20, 220, 118}, Font: "straighttitle", Ink: "#15b93d", Outline: "#c21243", Glow: "#2445fa"}
	bounds := image.Rect(10, 7, 245, 152)
	src := image.NewNRGBA(bounds)
	paintRect(src, bounds, color.NRGBA{210, 192, 175, 255})
	seen := map[[32]byte]string{}
	for _, layout := range []string{"horizontal", "vertical", "rotated", "curve", "different-font"} {
		row := r
		switch layout {
		case "vertical":
			row.Layout = "vertical"
		case "rotated":
			row.Rotation = 28
		case "curve":
			row.Layout = "curve"
			row.Curve = [][2]int{{20, 78}, {80, 47}, {140, 52}, {216, 90}}
		case "different-font":
			row.Font = "chosun"
		}
		res, err := Render(ctx, src, []Region{row}, assets, nil, nil)
		if err != nil {
			t.Fatal(layout, err)
		}
		if res.Cover.Bounds() != bounds {
			t.Fatal(res.Cover.Bounds())
		}
		logo := res.Logo.(*image.NRGBA)
		if logo.Bounds().Dx() < 2 || logo.Bounds().Dy() < 2 {
			t.Fatal("empty title artwork", layout)
		}
		green, red, blue, transparent := 0, 0, 0, 0
		for i := 0; i < len(logo.Pix); i += 4 {
			v := logo.Pix[i : i+4]
			switch {
			case v[3] == 0:
				transparent++
			case v[1] > v[0] && v[1] > v[2]:
				green++
			case v[0] > v[1] && v[0] > v[2]:
				red++
			case v[2] > v[0] && v[2] > v[1]:
				blue++
			}
		}
		if min(green, red, blue, transparent) == 0 {
			t.Fatalf("%s missing paint %d/%d/%d/%d", layout, green, red, blue, transparent)
		}
		cover := res.Cover.(*image.NRGBA)
		sum := sha256.Sum256(cover.Pix)
		if prev, ok := seen[sum]; ok {
			t.Fatalf("identical rendering for %s and %s", prev, layout)
		}
		seen[sum] = layout
		allowed := image.Rect(14, 20, 220, 118)
		for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
			for x := bounds.Min.X; x < bounds.Max.X; x++ {
				if !image.Pt(x, y).In(allowed) && cover.NRGBAAt(x, y) != src.NRGBAAt(x, y) {
					t.Fatalf("outside pixel (%d,%d) changed", x, y)
				}
			}
		}
	}
}

func TestPosterOverlayCancellationAndDisabled(t *testing.T) {
	ctx := context.Background()
	src := image.NewNRGBA(image.Rect(0, 0, 80, 60))
	paintRect(src, src.Bounds(), color.White)
	q := image.NewNRGBA(image.Rect(13, 17, 38, 42))
	paintRect(q, image.Rect(15, 20, 24, 33), color.NRGBA{17, 93, 227, 255})
	title := Region{ID: "qim", Role: "title", Translation: "제목", Enabled: true, Box: [4]int{8, 7, 59, 40}}
	untouched := title
	untouched.Enabled = false
	untouched.Translation = "omit"
	untouched.ID = "unused"
	untouched.Box = [4]int{60, 7, 78, 40}
	steps := 0
	res, err := Render(ctx, src, []Region{untouched, title}, nil, map[string]image.Image{"qim": q}, func(s Step) {
		if s.Action != "" {
			steps++
		}
	})
	if err != nil || steps == 0 {
		t.Fatalf("overlay %v, %d updates", err, steps)
	}
	if got := color.NRGBAModel.Convert(res.Cover.At(33, 24)).(color.NRGBA); got != (color.NRGBA{17, 93, 227, 255}) {
		t.Fatal("expected verified overlay", got)
	}
	paintRect(q, q.Rect, color.Black)
	if _, err = Render(ctx, src, []Region{title}, nil, map[string]image.Image{"qim": q}, nil); err == nil {
		t.Fatal("opaque asset bypassed font fallback")
	}
	pristine, err := Render(ctx, src, []Region{untouched}, nil, nil, nil)
	if err != nil || !bytes.Equal(src.Pix, pristine.Cover.(*image.NRGBA).Pix) {
		t.Fatal("disabled region changed cover", err)
	}
	canceled, stop := context.WithCancel(ctx)
	_, err = Render(canceled, src, []Region{title}, testFontFS(), nil, func(Step) { stop() })
	if err != context.Canceled {
		t.Fatalf("cancellation: %v", err)
	}
}

func TestPosterJoinedPagesAndAntialias(t *testing.T) {
	// A half-open box on the right-hand page includes both text and a line
	// of matching black ink which continues through both edges of the box.
	src := image.NewNRGBA(image.Rect(0, 0, 256, 100))
	paper := color.NRGBA{210, 191, 161, 255}
	paintRect(src, src.Rect, paper)
	paintRect(src, image.Rect(0, 0, 128, 100), color.NRGBA{26, 52, 93, 255})
	paintRect(src, image.Rect(128, 66, 251, 68), color.Black)
	expected := append([]byte(nil), src.Pix...)
	for _, x := range []int{164, 177, 195} {
		paintRect(src, image.Rect(x-1, 29, x+5, 54), color.NRGBA{127, 108, 82, 255})
		paintRect(src, image.Rect(x, 30, x+4, 53), color.Black)
	}
	dst := image.NewNRGBA(src.Rect)
	copy(dst.Pix, src.Pix)
	box := image.Rect(141, 17, 234, 80)
	_, err := restoreInk(context.Background(), src, dst, box, color.NRGBA{})
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(dst.Pix, expected) {
		t.Fatal("antialias, paper or crossing line differs from known background")
	}
	title := Region{ID: "right", Role: "title", Translation: "하늘", Enabled: true, Box: [4]int{141, 17, 234, 80}, Font: "dialogue"}
	credit := Region{ID: "credit", Role: "credit", Translation: "옮김", Enabled: true, Box: [4]int{8, 7, 74, 39}, Font: "serif"}
	run := func(rows ...Region) Result {
		t.Helper()
		got, e := Render(context.Background(), src, rows, testFontFS(), nil, nil)
		if e != nil {
			t.Fatal(e)
		}
		return got
	}
	one := run(title)
	both := run(credit, title)
	if !bytes.Equal(one.Logo.(*image.NRGBA).Pix, both.Logo.(*image.NRGBA).Pix) {
		t.Fatal("credit leaked into logo")
	}
	left := image.Rect(0, 0, 128, 100)
	for y := left.Min.Y; y < left.Max.Y; y++ {
		for x := left.Min.X; x < left.Max.X; x++ {
			if one.Cover.At(x, y) != src.At(x, y) {
				t.Fatalf("right-page edit changed (%d,%d)", x, y)
			}
		}
	}
}

func TestPosterProtectsOverlappingOriginal(t *testing.T) {
	src := image.NewNRGBA(image.Rect(0, 0, 96, 80))
	paintRect(src, src.Rect, color.NRGBA{205, 190, 162, 255})
	over := image.NewNRGBA(image.Rect(0, 0, 20, 20))
	paintRect(over, image.Rect(3, 3, 17, 17), color.Black)
	enabled := Region{ID: "a", Role: "title", Box: [4]int{12, 8, 80, 72}, Enabled: true, Translation: "제목"}
	protected := Region{ID: "b", Role: "subtitle", Box: [4]int{20, 46, 68, 64}, Source: "原文"}
	got, err := Render(context.Background(), src, []Region{enabled, protected}, nil, map[string]image.Image{"a": over}, nil)
	if err != nil {
		t.Fatal(err)
	}
	for y := 46; y < 64; y++ {
		for x := 20; x < 68; x++ {
			if got.Cover.At(x, y) != src.At(x, y) {
				t.Fatal("overlapping original-language region modified")
			}
		}
	}
}

func TestPosterBrightLetteringOnSoupCover(t *testing.T) {
	f, err := os.Open("../../../research/cover-logo/qwen-soup-forest/inputs/cover.jpg")
	if os.IsNotExist(err) {
		t.Skip("research cover fixture unavailable")
	}
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	src, err := jpeg.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// Actual browser proposal. The large title box also contains a pale lamp.
	// Count only the known letter strokes for the residual measurement.
	titleLetters := []image.Rectangle{
		image.Rect(20, 45, 150, 115), image.Rect(148, 65, 240, 90), image.Rect(240, 22, 370, 118),
		image.Rect(372, 47, 455, 107), image.Rect(468, 24, 614, 124),
	}
	count := func(im image.Image, boxes []image.Rectangle) int {
		n := 0
		for _, b := range boxes {
			for y := b.Min.Y; y < b.Max.Y; y++ {
				for x := b.Min.X; x < b.Max.X; x++ {
					c := color.NRGBAModel.Convert(im.At(x, y)).(color.NRGBA)
					if min(c.R, c.G, c.B) > 175 && max(c.R, c.G, c.B)-min(c.R, c.G, c.B) <= 64 {
						n++
					}
				}
			}
		}
		return n
	}
	for _, tc := range []struct {
		name    string
		box     image.Rectangle
		letters []image.Rectangle
		hint    color.NRGBA
	}{
		{"wide title with wrong hint", image.Rect(0, 0, 640, 145), titleLetters, color.NRGBA{0, 0, 0, 255}},
		{"title without hint", image.Rect(0, 15, 639, 126), titleLetters, color.NRGBA{}},
		{"subtitle without hint", image.Rect(64, 126, 576, 152), []image.Rectangle{image.Rect(74, 129, 540, 145)}, color.NRGBA{}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			dst, err := clonePage(ctx, src)
			if err != nil {
				t.Fatal(err)
			}
			ink, err := restoreInk(ctx, src, dst, tc.box, tc.hint)
			if err != nil || !brightInk(ink) {
				t.Fatalf("measured ink %v, error %v", ink, err)
			}
			before, after := count(src, tc.letters), count(dst, tc.letters)
			if before < 500 || after*10 > before {
				t.Fatalf("bright glyph pixels %d -> %d", before, after)
			}
			// A pink glass lamp has bright highlights but no bilateral stroke contrast.
			for y := 0; y < 25; y++ {
				for x := 596; x < 640; x++ {
					want := color.RGBA64Model.Convert(src.At(x, y))
					if dst.At(x, y) != want {
						t.Fatalf("lamp pixel (%d,%d) changed", x, y)
					}
				}
			}
		})
	}
}

func TestPosterManualPaintIndependentOfSourceInk(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct {
		source, paper color.NRGBA
		paint         string
		want          color.NRGBA
	}{
		{color.NRGBA{248, 249, 245, 255}, color.NRGBA{32, 80, 43, 255}, "#000000", color.NRGBA{0, 0, 0, 255}},
		{color.NRGBA{12, 14, 13, 255}, color.NRGBA{245, 245, 245, 255}, "#ffffff", color.NRGBA{255, 255, 255, 255}},
	} {
		src := image.NewNRGBA(image.Rect(0, 0, 100, 60))
		paintRect(src, src.Rect, tc.paper)
		for _, x := range []int{18, 33, 49, 67} {
			paintRect(src, image.Rect(x, 14, x+4, 47), tc.source)
		}
		dst, _ := clonePage(ctx, src)
		ink, err := restoreInk(ctx, src, dst, src.Rect, tc.want)
		if err != nil || ink != tc.source || dst.At(34, 28) != tc.paper {
			t.Fatalf("source ink %v, fill %v, error %v", ink, dst.At(34, 28), err)
		}
		r := Region{ID: "a", Role: "title", Box: [4]int{0, 0, 100, 60}, Translation: "글자", Ink: tc.paint, Enabled: true}
		res, err := Render(ctx, src, []Region{r}, testFontFS(), nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		logo := res.Logo.(*image.NRGBA)
		found := false
		for i := 0; i < len(logo.Pix); i += 4 {
			if logo.Pix[i+3] >= 240 {
				found = true
				if logo.Pix[i] != tc.want.R || logo.Pix[i+1] != tc.want.G || logo.Pix[i+2] != tc.want.B {
					t.Fatalf("expected manual %s, got %v", tc.paint, logo.Pix[i:i+4])
				}
				break
			}
		}
		if !found {
			t.Fatalf("no solid glyph pixel with manual color %s", tc.paint)
		}
	}
}
