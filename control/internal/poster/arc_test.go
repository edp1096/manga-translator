package poster

import (
	"context"
	"image"
	"image/color"
	"math"
	"testing"
)

func TestThreePointArcPassesThroughAnchors(t *testing.T) {
	anchors := [][2]int{{60, 160}, {128, 54}, {230, 139}}
	for _, tc := range []struct {
		name  string
		scale float64
	}{
		{"circle", 1}, {"wide ellipse", .6}, {"tall ellipse", 1.7},
	} {
		t.Run(tc.name, func(t *testing.T) {
			arc, ok := newThreePointArc(anchors, image.Point{}, tc.scale)
			if !ok {
				t.Fatal("the anchors did not produce an arc")
			}
			direction := math.Copysign(1, arc.sweep)
			for i, anchor := range anchors {
				angle := math.Atan2((float64(anchor[1])-arc.center.y)/tc.scale, float64(anchor[0])-arc.center.x)
				p := arc.atAngle(angle)
				if math.Hypot(p.x-float64(anchor[0]), p.y-float64(anchor[1])) > 1e-8 {
					t.Fatalf("anchor %d is off the arc: %v", i, p)
				}
				if i == 1 && positiveTurn(direction*(angle-arc.start)) >= math.Abs(arc.sweep) {
					t.Fatal("sweep excludes the through point")
				}
			}
			length, sample := arc.path()
			for _, at := range []float64{0, .1, .5, .9, 1} {
				p, tangent := sample(length * at)
				x, y := p.x-arc.center.x, (p.y-arc.center.y)/tc.scale
				if math.Abs(math.Hypot(x, y)-arc.radius) > 1e-8 {
					t.Fatalf("sample %.1f is off the arc", at)
				}
				if math.Abs(x*math.Cos(tangent)+y/tc.scale*math.Sin(tangent)) > 1e-8 {
					t.Fatalf("sample %.1f has the wrong tangent", at)
				}
			}
		})
	}
	collinear := Region{Layout: "arc", Curve: [][2]int{{10, 20}, {20, 30}, {30, 40}}}
	if _, ok := ArcBounds(collinear); ok {
		t.Fatal("collinear anchors must not turn into another shape")
	}
}

func TestPosterArcCanPaintBeyondEraseBox(t *testing.T) {
	src := image.NewNRGBA(image.Rect(0, 0, 400, 360))
	paintRect(src, src.Bounds(), color.White)
	region := Region{ID: "arc", Role: "title", Layout: "arc", Box: [4]int{118, 112, 282, 260},
		Curve: [][2]int{{280, 240}, {200, 115}, {120, 240}}, Translation: "원호를 따라서", Ink: "#000000", Enabled: true}
	for _, layout := range []string{"arc", "ellipse"} {
		region.Layout, region.EllipseRatio = layout, 70
		bounds, ok := ArcBounds(region)
		erase := image.Rect(region.Box[0], region.Box[1], region.Box[2], region.Box[3])
		if !ok || bounds.In(erase) {
			t.Fatalf("%s should extend outside the erase box: %v", layout, bounds)
		}
		result, err := Render(context.Background(), src, []Region{region}, testFontFS(), nil, nil)
		if err != nil || result.Cover.Bounds() != src.Bounds() {
			t.Fatalf("%s render: %v", layout, err)
		}
		art := result.Cover.(*image.NRGBA)
		var outside bool
		for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
			for x := bounds.Min.X; x < bounds.Max.X; x++ {
				if !image.Pt(x, y).In(erase) && art.NRGBAAt(x, y).R < 220 {
					outside = true
				}
			}
		}
		if !outside {
			t.Fatalf("%s lettering was cropped by erase box", layout)
		}
	}
}

func TestCenterArcUsesStartRadiusAndEndDirection(t *testing.T) {
	region := Region{Layout: "arc", ArcFromCenter: true, Curve: [][2]int{{150, 150}, {210, 150}, {150, 165}}}
	for _, tc := range []struct {
		reverse bool
		sweep   float64
		bounds  image.Rectangle
	}{
		{false, math.Pi / 2, image.Rect(150, 150, 210, 210)},
		{true, -3 * math.Pi / 2, image.Rect(90, 90, 210, 210)},
	} {
		region.ArcReverse = tc.reverse
		arc, ok := region.arcGeometry(image.Pt(10, 20))
		if !ok || arc.radius != 60 || arc.sweep != tc.sweep {
			t.Fatalf("wrong arc for reverse=%v: %+v", tc.reverse, arc)
		}
		length, at := arc.path()
		p, _ := at(length)
		if math.Hypot(p.x-140, p.y-190) > 1e-8 {
			t.Fatalf("endpoint should lie on the original radius: %v", p)
		}
		if bounds, ok := ArcBounds(region); !ok || bounds != tc.bounds {
			t.Fatalf("wrong bounds for reverse=%v: %v", tc.reverse, bounds)
		}
	}
	// An endpoint on the opposite ray forms a semicircle despite collinearity.
	region.Curve[2] = [2]int{90, 150}
	if arc, ok := region.arcGeometry(image.Point{}); !ok || math.Abs(arc.sweep) != math.Pi {
		t.Fatalf("opposite ray did not form a semicircle: %+v", arc)
	}
	region.Curve[2] = [2]int{180, 150}
	if _, ok := region.arcGeometry(image.Point{}); ok {
		t.Fatal("two points on the same ray have no arc between them")
	}
}
