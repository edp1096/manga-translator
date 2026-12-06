package poster

import (
	"fmt"
	"image"
	"image/color"
	"math"
	"sort"
	"strings"
	"unicode"
)

func coverJapanese(s string) bool {
	return strings.ContainsFunc(s, func(r rune) bool {
		return unicode.In(r, unicode.Han, unicode.Hiragana, unicode.Katakana)
	})
}

func coverPrimaryScore(r Region) float64 {
	w, h := r.Box[2]-r.Box[0], r.Box[3]-r.Box[1]
	score := math.Sqrt(float64(w * h))
	if coverJapanese(r.Source) {
		score *= 2.5
	}
	if r.Layout == "curve" {
		score *= .30
	}
	return score
}

// Consolidate ambiguous title labels before applying an explicitly entered Korean title.
// An arc above a separate wordmark is usually a cover line, while its printed Roman
// counterpart can be kept as a separate, editable subtitle.
func planCoverRegions(source image.Image, regions []Region, scope string) []Region {
	best, bestScore := -1, 0.0
	for i, r := range regions {
		if r.Role == "title" {
			if score := coverPrimaryScore(r); score > bestScore {
				best, bestScore = i, score
			}
		}
	}
	out := make([]Region, 0, len(regions))
	for i, r := range regions {
		if r.Role == "title" && i != best {
			if r.Layout == "curve" {
				if scope != "poster" {
					continue
				}
				r.Role = "copy"
			} else if !coverJapanese(r.Source) && best >= 0 && coverJapanese(regions[best].Source) {
				if scope == "title" {
					continue
				}
				r.Role = "subtitle"
			} else {
				// Keep another Japanese line if it is part of the same heading.
				r.Role = "title"
			}
		}
		if r.Layout == "curve" {
			if box, curve, ink := inferBrightBaseline(source, r.Box); curve != nil {
				r.Box, r.Curve, r.Ink = box, curve, ink
			} else if !orderedCoverCurve(r.Curve) {
				// Preserve the region for review without allowing a doubled-back
				// model path to paint upside-down glyphs.
				r.Curve = nil
			}
		}
		if (r.Ink == "" || r.Ink == "#000000" || r.Ink == "#111111") && (r.Role == "title" || r.Role == "subtitle" || r.Layout == "curve") {
			if measured := inferBrightInk(source, r.Box); measured != "" {
				r.Ink = measured
			} else if r.Role == "title" {
				r.Ink = inferCoverAccent(source, r.Box)
			}
		}
		if i == best {
			out = append([]Region{r}, out...)
		} else {
			out = append(out, r)
		}
	}
	return out
}

func posterBounds(box [4]int, source image.Image) image.Rectangle {
	return image.Rect(box[0], box[1], box[2], box[3]).Intersect(source.Bounds())
}

func nearWhite(c color.NRGBA) bool {
	lo, hi := min(c.R, c.G, c.B), max(c.R, c.G, c.B)
	return c.A >= 224 && lo >= 189 && hi-lo <= 46
}

func mutedBright(c color.NRGBA) bool {
	lo, hi := min(c.R, c.G, c.B), max(c.R, c.G, c.B)
	return c.A >= 224 && lo >= 148 && hi-lo <= 55
}

func orderedCoverCurve(points [][2]int) bool {
	if len(points) < 2 || points[0][0] == points[len(points)-1][0] {
		return false
	}
	direction := points[len(points)-1][0] - points[0][0]
	for i := 1; i < len(points); i++ {
		dx, dy := points[i][0]-points[i-1][0], points[i][1]-points[i-1][1]
		if dx*direction <= 0 || math.Abs(float64(dy)) > 2*math.Abs(float64(dx)) {
			return false
		}
	}
	return true
}

// Measure a recurring colored fill inside a dark wordmark. A hue vote pools
// shading within the lettering without letting a small, vivid decoration win.
func inferCoverAccent(source image.Image, box [4]int) string {
	b := posterBounds(box, source)
	if b.Dx() < 24 || b.Dy() < 16 {
		return ""
	}
	b = b.Inset(min(b.Dx(), b.Dy()) / 8)
	type vote struct{ count, r, g, b int }
	var hues [12]vote
	total, matte := 0, 0
	stride := max(1, int(math.Sqrt(float64(b.Dx()*b.Dy())/90000)))
	for y := b.Min.Y; y < b.Max.Y; y += stride {
		for x := b.Min.X; x < b.Max.X; x += stride {
			c := color.NRGBAModel.Convert(source.At(x, y)).(color.NRGBA)
			if c.A < 224 {
				continue
			}
			r, g, b := int(c.R), int(c.G), int(c.B)
			total++
			lo, hi := min(r, g, b), max(r, g, b)
			d := hi - lo
			if hi < 116 || d < 43 {
				matte += (3*r + 6*g + b) / 10
				continue
			}
			var hue float64
			switch hi {
			case r:
				hue = float64(g-b) / float64(d)
			case g:
				hue = 2 + float64(b-r)/float64(d)
			default:
				hue = 4 + float64(r-g)/float64(d)
			}
			v := &hues[(int(math.Floor(hue*2+.5))+12)%12]
			v.count, v.r, v.g, v.b = v.count+1, v.r+r, v.g+g, v.b+b
		}
	}
	var best vote
	colors := 0
	for i, v := range hues {
		colors += v.count
		next := hues[(i+1)%len(hues)]
		if v.count+next.count > best.count {
			best = vote{v.count + next.count, v.r + next.r, v.g + next.g, v.b + next.b}
		}
	}
	if best.count < max(24, total/25) || best.count*5 < colors*4 || colors*2 > total || matte/max(1, total-colors) > 100 {
		return ""
	}
	return fmt.Sprintf("#%02x%02x%02x", best.r/best.count, best.g/best.count, best.b/best.count)
}

func inferBrightInk(source image.Image, box [4]int) string {
	b := posterBounds(box, source)
	if b.Empty() {
		return ""
	}
	var total, count, red, green, blue, matte int
	stride := max(1, int(math.Sqrt(float64(b.Dx()*b.Dy())/90000)))
	for y := b.Min.Y; y < b.Max.Y; y += stride {
		for x := b.Min.X; x < b.Max.X; x += stride {
			c := color.NRGBAModel.Convert(source.At(x, y)).(color.NRGBA)
			if c.A < 224 {
				continue
			}
			total++
			if nearWhite(c) {
				count++
				red, green, blue = red+int(c.R), green+int(c.G), blue+int(c.B)
			} else {
				matte += (3*int(c.R) + 6*int(c.G) + int(c.B)) / 10
			}
		}
	}
	if count < 16 || count*60 < total || count*3 > total || matte/max(1, total-count) > 152 {
		return ""
	}
	return fmt.Sprintf("#%02x%02x%02x", red/count, green/count, blue/count)
}

// Infer an arc only when a sparse contrasting ink band spans most of a curved
// region and the observations support a curved baseline, not a straight line.
func inferBrightBaseline(source image.Image, box [4]int) ([4]int, [][2]int, string) {
	b := posterBounds(box, source)
	if b.Dx() < 140 || b.Dx() < 2*b.Dy() {
		return box, nil, ""
	}
	b = image.Rect(b.Min.X, b.Min.Y-b.Dy()/8, b.Max.X, b.Max.Y+b.Dy()/4).Intersect(source.Bounds())
	const bands = 14
	var samples [][2]float64
	var red, green, blue, count int
	for i := 0; i < bands; i++ {
		left, right := b.Min.X+i*b.Dx()/bands, b.Min.X+(i+1)*b.Dx()/bands
		var yvals []int
		var r, g, bl int
		for x := left; x < right; x++ {
			for y := b.Min.Y; y < b.Max.Y; y++ {
				c := color.NRGBAModel.Convert(source.At(x, y)).(color.NRGBA)
				if mutedBright(c) {
					yvals = append(yvals, y)
					r, g, bl = r+int(c.R), g+int(c.G), bl+int(c.B)
				}
			}
		}
		if len(yvals) < 8 || len(yvals)*3 > (right-left)*b.Dy() {
			continue
		}
		sort.Ints(yvals)
		if yvals[len(yvals)*9/10]-yvals[len(yvals)/10] > b.Dy()/3 {
			continue
		}
		red, green, blue, count = red+r, green+g, blue+bl, count+len(yvals)
		u := float64(2*i+1)/bands - 1
		samples = append(samples, [2]float64{u, float64(yvals[len(yvals)/2])})
	}
	if len(samples) < 8 || samples[len(samples)-1][0]-samples[0][0] < 1.15 {
		return box, nil, ""
	}
	a, ok := fitCoverArc(samples)
	if !ok || math.Abs(a[0]) < float64(b.Dy())*.14 {
		return box, nil, ""
	}
	yAt := func(x float64) float64 { return (a[0]*x+a[1])*x + a[2] }
	var residual float64
	for _, p := range samples {
		delta := yAt(p[0]) - p[1]
		residual += delta * delta
	}
	if math.Sqrt(residual/float64(len(samples))) > float64(b.Dy())*.15 {
		return box, nil, ""
	}
	left, right := samples[0][0], samples[len(samples)-1][0]
	var curve [][2]int
	for i := 0; i <= 10; i++ {
		x := left + (right-left)*float64(i)/10
		px, py := b.Min.X+int(math.Round((x+1)*float64(b.Dx())/2)), int(math.Round(yAt(x)))
		curve = append(curve, [2]int{max(b.Min.X, min(b.Max.X-1, px)), max(b.Min.Y, min(b.Max.Y-1, py))})
	}
	box = [4]int{b.Min.X, b.Min.Y, b.Max.X, b.Max.Y}
	return box, curve, fmt.Sprintf("#%02x%02x%02x", red/count, green/count, blue/count)
}

func fitCoverArc(samples [][2]float64) ([3]float64, bool) {
	var mat [3][4]float64
	for _, p := range samples {
		basis := [3]float64{p[0] * p[0], p[0], 1}
		for j, v := range basis {
			for k, w := range basis {
				mat[j][k] += v * w
			}
			mat[j][3] += v * p[1]
		}
	}
	for i := range mat {
		pivot := i
		for j := i + 1; j < 3; j++ {
			if math.Abs(mat[j][i]) > math.Abs(mat[pivot][i]) {
				pivot = j
			}
		}
		mat[i], mat[pivot] = mat[pivot], mat[i]
		d := mat[i][i]
		if math.Abs(d) < 1e-9 {
			return [3]float64{}, false
		}
		for k := i; k < 4; k++ {
			mat[i][k] /= d
		}
		for j := range mat {
			if j == i {
				continue
			}
			f := mat[j][i]
			for k := i; k < 4; k++ {
				mat[j][k] -= f * mat[i][k]
			}
		}
	}
	return [3]float64{mat[0][3], mat[1][3], mat[2][3]}, true
}
