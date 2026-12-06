package poster

import (
	"bytes"
	"compress/zlib"
	"context"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"io"
	"io/fs"
	"math"
	"strings"
	"unicode"

	xdraw "golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/sfnt"
	"golang.org/x/image/math/f64"
	"golang.org/x/image/math/fixed"
	"golang.org/x/image/vector"
	"golang.org/x/text/unicode/norm"
)

var posterFonts = []struct{ id, label, file string }{
	{"straighttitle", "곧은제목", "straighttitle.woff"},
	{"straighttitle-bold", "곧은제목 굵게", "straighttitle-bold.woff"},
	{"dialogue", "바른돋움", "dialogue.woff"},
	{"impact", "투호", "impact.woff"},
	{"serif", "산뜻바탕", "serif.woff"},
	{"narration", "바른바탕", "narration.woff"},
	{"pluspen", "더하기펜", "pluspen.woff"},
	{"shower", "소나기", "shower.woff"},
	{"chalk", "분필", "chalk.woff"},
	{"handwritten", "민들레홀씨", "handwritten.woff"},
	{"cleansans", "산뜻돋움", "cleansans.woff"},
	{"chosun", "조선100년체", "chosun.ttf"},
	{"euljiro", "배민 을지로", "euljiro.ttf"},
	{"hallasan", "제주한라산체", "hallasan.ttf"},
	{"yeonsung", "배민 연성", "yeonsung.ttf"},
	{"heejoy", "히조이체", "heejoy.ttf"},
	{"heejoy-bold", "히조이체 굵게", "heejoy-bold.ttf"},
	{"yisunshin", "이순신체", "yisunshin.ttf"},
	{"yisunshin-bold", "이순신체 굵게", "yisunshin-bold.ttf"},
	{"anjunggeun", "독립서체 안중근", "anjunggeun.ttf"},
	{"dimibang", "영양군 음식디미방체", "dimibang.ttf"},
	{"boardmarker", "보드마카", "boardmarker.woff"},
	{"bookmark", "책갈피", "bookmark.woff"},
	{"certificate", "상장", "certificate.woff"},
	{"colorpencil", "색연필", "colorpencil.woff"},
	{"crescent", "반달", "crescent.woff"},
	{"dictation", "받아쓰기", "dictation.woff"},
	{"dictation-bold", "받아쓰기 굵게", "dictation-bold.woff"},
	{"freetime", "자유시간", "freetime.woff"},
	{"kimdaegeon", "솔뫼 김대건", "kimdaegeon.woff"},
	{"manito", "마니또", "manito.woff"},
	{"milkyway", "은하수", "milkyway.woff"},
	{"nature", "자연", "nature.woff"},
	{"nightsky", "밤하늘", "nightsky.woff"},
	{"ocarina", "오카리나", "ocarina.woff"},
	{"outing", "나들이", "outing.woff"},
	{"outing-bold", "나들이 굵게", "outing-bold.woff"},
	{"picturediary", "그림일기", "picturediary.woff"},
	{"reflective", "날개", "reflective.woff"},
	{"relay", "이어달리기", "relay.woff"},
	{"roundsmile", "둥근미소", "roundsmile.woff"},
	{"roundsmile-bold", "둥근미소 굵게", "roundsmile-bold.woff"},
	{"shout", "여행", "shout.woff"},
	{"sowooju", "소우주", "sowooju.woff"},
	{"sowooju-bold", "소우주 굵게", "sowooju-bold.woff"},
	{"stone", "돌담", "stone.woff"},
	{"sussticks", "수수깡", "sussticks.woff"},
	{"timetable", "시간표", "timetable.woff"},
	{"umbrella", "우산", "umbrella.woff"},
}

func Fonts() []Font {
	out := make([]Font, len(posterFonts))
	for i, f := range posterFonts {
		out[i] = Font{ID: f.id, Label: f.label}
	}
	return out
}

type fontBook struct {
	assets fs.FS
	parsed map[string]*sfnt.Font
}

func (b *fontBook) load(id string) (*sfnt.Font, error) {
	if f := b.parsed[id]; f != nil {
		return f, nil
	}
	var name string
	for _, entry := range posterFonts {
		if entry.id == id {
			name = entry.file
			break
		}
	}
	if name == "" {
		return nil, fmt.Errorf("unknown poster font %q", id)
	}
	if b.assets == nil {
		return nil, errors.New("poster font assets unavailable")
	}
	data, err := fs.ReadFile(b.assets, "extension/fonts/"+name)
	if errors.Is(err, fs.ErrNotExist) {
		data, err = fs.ReadFile(b.assets, "bundle/extension/fonts/"+name)
	}
	if err != nil {
		return nil, err
	}
	if strings.HasSuffix(name, ".woff") {
		data, err = unpackWOFF(data)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
	}
	if id == "dimibang" || strings.HasPrefix(id, "yisunshin") {
		data = bytes.Clone(data)
		repairKern(data)
	}
	f, err := sfnt.Parse(data)
	if err != nil {
		return nil, fmt.Errorf("parse %s: %w", name, err)
	}
	b.parsed[id] = f
	return f, nil
}

// These publisher fonts use a single format-0 kern subtable. As in
// extension/fonts.js, correct its length only when the pair count accounts
// for every byte. The bundled files remain the source for the outlines.
func repairKern(data []byte) {
	be := binary.BigEndian
	if len(data) < 12 || be.Uint32(data) != 0x10000 {
		return
	}
	count := int(be.Uint16(data[4:]))
	if 12+16*count > len(data) {
		return
	}
	var kern, table, head []byte
	for i := 0; i < count; i++ {
		d := data[12+16*i:]
		o, n := int64(be.Uint32(d[8:])), int64(be.Uint32(d[12:]))
		if o+n > int64(len(data)) {
			return
		}
		switch string(d[:4]) {
		case "kern":
			kern = d
			table = data[o : o+n]
		case "head":
			head = data[o : o+n]
		}
	}
	if len(head) < 54 || len(table) < 18 || len(table)-4 > 65535 || be.Uint32(table) != 1 || be.Uint16(table[4:]) != 0 || be.Uint16(table[8:]) != 1 {
		return
	}
	actual := len(table) - 4
	declared := int(be.Uint16(table[6:]))
	if declared <= actual || 18+6*int(be.Uint16(table[10:])) != len(table) {
		return
	}
	delta := uint32(actual - declared)
	be.PutUint16(table[6:], uint16(actual))
	be.PutUint32(kern[4:], be.Uint32(kern[4:])+delta)
	be.PutUint32(head[8:], be.Uint32(head[8:])-2*delta)
}

// WOFF 1 stores independently compressed SFNT tables. Rebuild the table
// directory and alignment so sfnt can read the bundled glyph outlines.
func unpackWOFF(src []byte) ([]byte, error) {
	bad := errors.New("invalid WOFF font")
	be := binary.BigEndian
	if len(src) < 44 || string(src[:4]) != "wOFF" || uint64(be.Uint32(src[8:])) != uint64(len(src)) {
		return nil, bad
	}
	n := int(be.Uint16(src[12:]))
	size := int64(be.Uint32(src[16:]))
	if n == 0 || n > 4095 || 44+20*n > len(src) || size < int64(12+n*16) || size > 64<<20 {
		return nil, bad
	}
	out := make([]byte, int(size))
	copy(out, src[4:8])
	be.PutUint16(out[4:], uint16(n))
	power, entry := 1, 0
	for power*2 <= n {
		power *= 2
		entry++
	}
	be.PutUint16(out[6:], uint16(16*power))
	be.PutUint16(out[8:], uint16(entry))
	be.PutUint16(out[10:], uint16((n-power)*16))
	pos := 12 + n*16
	for i := 0; i < n; i++ {
		dir := src[44+i*20:]
		start, compressed, raw := int64(be.Uint32(dir[4:])), int64(be.Uint32(dir[8:])), int64(be.Uint32(dir[12:]))
		if compressed > raw || start < int64(44+20*n) || start+compressed > int64(len(src)) || int64(pos)+raw > size {
			return nil, bad
		}
		dest := out[12+i*16:]
		copy(dest[:4], dir[:4])
		copy(dest[4:8], dir[16:20])
		be.PutUint32(dest[8:], uint32(pos))
		be.PutUint32(dest[12:], uint32(raw))
		data := src[start : start+compressed]
		table := out[pos : pos+int(raw)]
		if compressed == raw {
			copy(table, data)
		} else {
			z, err := zlib.NewReader(bytes.NewReader(data))
			if err != nil {
				return nil, err
			}
			_, err = io.ReadFull(z, table)
			var tail [1]byte
			if err == nil {
				k, end := z.Read(tail[:])
				if k != 0 || end != io.EOF {
					err = bad
				}
			}
			z.Close()
			if err != nil {
				return nil, err
			}
		}
		pos += (int(raw) + 3) &^ 3
	}
	if pos != len(out) {
		return nil, bad
	}
	return out, nil
}

func paintValue(s string, fallback color.NRGBA) (color.NRGBA, error) {
	v := strings.ToLower(strings.TrimSpace(s))
	switch v {
	case "", "auto":
		return fallback, nil
	case "none", "transparent", "off":
		return color.NRGBA{}, nil
	case "black":
		v = "#000000"
	case "white":
		v = "#ffffff"
	case "gold":
		v = "#ffd700"
	}
	v = strings.TrimPrefix(v, "#")
	if len(v) == 3 || len(v) == 4 {
		var b strings.Builder
		for _, c := range v {
			b.WriteRune(c)
			b.WriteRune(c)
		}
		v = b.String()
	}
	if len(v) != 6 && len(v) != 8 {
		return color.NRGBA{}, fmt.Errorf("invalid poster color %q", s)
	}
	b, err := hex.DecodeString(v)
	if err != nil {
		return color.NRGBA{}, err
	}
	c := color.NRGBA{R: b[0], G: b[1], B: b[2], A: 255}
	if len(b) == 4 {
		c.A = b[3]
	}
	return c, nil
}

type letterLayer struct {
	box   image.Rectangle
	layer *image.NRGBA
}

func titleRole(role string) bool {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "title", "logo", "main-title", "main_title", "work-title", "제목":
		return true
	}
	return false
}

func clonePage(ctx context.Context, src image.Image) (draw.Image, error) {
	b := src.Bounds()
	var dst draw.Image
	switch src.ColorModel() {
	case color.NRGBAModel:
		dst = image.NewNRGBA(b)
	case color.RGBAModel:
		dst = image.NewRGBA(b)
	case color.NRGBA64Model:
		dst = image.NewNRGBA64(b)
	default:
		dst = image.NewRGBA64(b)
	}
	for y := b.Min.Y; y < b.Max.Y; y += 64 {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		draw.Draw(dst, image.Rect(b.Min.X, y, b.Max.X, min(y+64, b.Max.Y)), src, image.Pt(b.Min.X, y), draw.Src)
	}
	return dst, nil
}

type preparedRegion struct {
	region     Region
	box        image.Rectangle
	foreground color.NRGBA
}

// Render accepts half-open boxes and curves in source image coordinates. Cover
// keeps the source bounds. Logo contains tightly cropped title artwork, or a
// transparent 1x1 image if no title is enabled.
func Render(ctx context.Context, source image.Image, regions []Region, assets fs.FS, overlays map[string]image.Image, progress func(Step)) (Result, error) {
	return RenderRestored(ctx, source, regions, assets, overlays, nil, nil, progress)
}

// RenderRestored accepts a transparent patch with source coordinates and a
// set of region IDs whose original ink the patch replaces.
func RenderRestored(ctx context.Context, source image.Image, regions []Region, assets fs.FS, overlays map[string]image.Image, patch image.Image, replaced map[string]bool, progress func(Step)) (Result, error) {
	if err := ctx.Err(); err != nil {
		return Result{}, err
	}
	if source == nil || source.Bounds().Empty() {
		return Result{}, errors.New("empty poster image")
	}
	b := source.Bounds()
	if b.Dx() > 65535 || b.Dy() > 65535 || int64(b.Dx())*int64(b.Dy()) > 64<<20 {
		return Result{}, errors.New("poster exceeds render dimensions")
	}
	cover, err := clonePage(ctx, source)
	if err != nil {
		return Result{}, err
	}
	if patch != nil {
		if patch.Bounds().Size() != source.Bounds().Size() {
			return Result{}, errors.New("poster restoration patch dimensions differ")
		}
		draw.Draw(cover, b, patch, patch.Bounds().Min, draw.Over)
	}
	book := fontBook{assets: assets, parsed: make(map[string]*sfnt.Font)}
	emit := func(action, phase string) {
		if progress != nil {
			progress(Step{Model: "Go", Action: action, Phase: phase})
		}
	}
	var ready []preparedRegion
	for _, r := range regions {
		if err := ctx.Err(); err != nil {
			return Result{}, err
		}
		if !r.Enabled || strings.TrimSpace(r.Translation) == "" {
			continue
		}
		rect := image.Rectangle{Min: image.Pt(r.Box[0], r.Box[1]), Max: image.Pt(r.Box[2], r.Box[3])}.Intersect(b)
		if rect.Empty() {
			continue
		}
		if !finite(r.Rotation) {
			return Result{}, fmt.Errorf("region %q: invalid rotation", r.ID)
		}
		hint, err := paintValue(r.Ink, color.NRGBA{})
		if err != nil {
			return Result{}, fmt.Errorf("region %q: %w", r.ID, err)
		}
		if replaced[r.ID] {
			if hint.A == 0 {
				hint = color.NRGBA{24, 24, 24, 255}
			}
			ready = append(ready, preparedRegion{r, rect, hint})
			continue
		}
		emit("원문 획 복원 · "+r.ID, "restore")
		mask := r.MaskBounds()
		erase := image.Rect(mask[0], mask[1], mask[2], mask[3]).Intersect(b)
		var fg color.NRGBA
		if r.TitlePart && r.SourceInk != "" {
			sourceInk, err := paintValue(r.SourceInk, color.NRGBA{})
			if err != nil {
				return Result{}, fmt.Errorf("region %q: %w", r.ID, err)
			}
			fg, err = restoreInkMatching(ctx, source, cover, erase, hint, titleInkMatcher(sourceInk))
			if err != nil {
				return Result{}, err
			}
		} else {
			fg, err = restoreInk(ctx, source, cover, erase, hint)
			if err != nil {
				return Result{}, err
			}
		}
		ready = append(ready, preparedRegion{r, rect, fg})
	}
	// Restore all regions before painting in reading order so an overlapping
	// source box cannot remove lettering already painted by this render.
	var titles []letterLayer
	var logoBounds image.Rectangle
	for _, p := range ready {
		if err := ctx.Err(); err != nil {
			return Result{}, err
		}
		r, rect := p.region, p.box
		if r.Layout == "arc" || r.Layout == "ellipse" {
			arcBounds, ok := ArcBounds(r)
			if !ok {
				return Result{}, fmt.Errorf("poster region %q: invalid three-point arc", r.ID)
			}
			// The lettering can follow the arc beyond the original erase box.
			// Keep the box used by restoreInk independent of these paint bounds.
			pad := min(256, max(4, rect.Dy()/2))
			rect = rect.Union(arcBounds.Inset(-pad)).Intersect(b)
		}
		emit("글자 합성 · "+r.ID, "render")
		var art *image.NRGBA
		if overlay := overlays[r.ID]; overlay != nil {
			art, err = placeOverlay(ctx, overlay, rect.Size(), r.Rotation)
			if err != nil {
				return Result{}, err
			}
		}
		if art == nil {
			art, err = typeset(ctx, &book, r, rect, p.foreground)
			if err != nil {
				return Result{}, fmt.Errorf("poster region %q: %w", r.ID, err)
			}
		}
		tight := visibleBounds(art)
		if tight.Empty() {
			return Result{}, fmt.Errorf("poster region %q: no visible lettering in box", r.ID)
		}
		draw.Draw(cover, rect, art, image.Point{}, draw.Over)
		if titleRole(r.Role) {
			logoBounds = logoBounds.Union(tight.Add(rect.Min))
			titles = append(titles, letterLayer{rect, art})
		}
	}
	// Preserve the user's original-language regions even when a neighboring
	// model-proposed box overlaps them.
	for _, r := range regions {
		if r.Enabled && strings.TrimSpace(r.Translation) != "" {
			continue
		}
		mask := r.MaskBounds()
		keep := image.Rect(mask[0], mask[1], mask[2], mask[3]).Intersect(b)
		if !keep.Empty() {
			draw.Draw(cover, keep, source, keep.Min, draw.Src)
		}
	}
	logo := image.NewNRGBA(image.Rect(0, 0, max(1, logoBounds.Dx()), max(1, logoBounds.Dy())))
	for _, l := range titles {
		draw.Draw(logo, l.box.Sub(logoBounds.Min), l.layer, image.Point{}, draw.Over)
	}
	if err := ctx.Err(); err != nil {
		return Result{}, err
	}
	return Result{Cover: cover, Logo: logo}, nil
}

func visibleBounds(im *image.NRGBA) image.Rectangle {
	b := im.Bounds()
	x0, y0, x1, y1 := b.Max.X, b.Max.Y, b.Min.X, b.Min.Y
	for y := b.Min.Y; y < b.Max.Y; y++ {
		row := im.Pix[im.PixOffset(b.Min.X, y):]
		for x := b.Min.X; x < b.Max.X; x++ {
			if row[4*(x-b.Min.X)+3] != 0 {
				x0 = min(x0, x)
				y0 = min(y0, y)
				x1 = max(x1, x+1)
				y1 = max(y1, y+1)
			}
		}
	}
	return image.Rectangle{Min: image.Pt(x0, y0), Max: image.Pt(x1, y1)}
}

func finite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }

// A QIM asset is accepted from the caller's verified ID map only when it
// actually contains visible artwork and transparent background.
func placeOverlay(ctx context.Context, src image.Image, size image.Point, deg float64) (*image.NRGBA, error) {
	b := src.Bounds()
	if b.Empty() || b.Dx() > 65535 || b.Dy() > 65535 || int64(b.Dx())*int64(b.Dy()) > 64<<20 {
		return nil, nil
	}
	l, t, r, d := b.Max.X, b.Max.Y, b.Min.X, b.Min.Y
	transparent := false
	for y := b.Min.Y; y < b.Max.Y; y++ {
		if y%32 == 0 && ctx.Err() != nil {
			return nil, ctx.Err()
		}
		for x := b.Min.X; x < b.Max.X; x++ {
			_, _, _, a := src.At(x, y).RGBA()
			if a == 0 {
				transparent = true
				continue
			}
			l = min(l, x)
			t = min(t, y)
			r = max(r, x+1)
			d = max(d, y+1)
		}
	}
	if !transparent || r <= l || d <= t {
		return nil, nil
	}
	rect := image.Rect(l, t, r, d)
	w, h := float64(r-l), float64(d-t)
	sin, cos := math.Sincos(math.Mod(deg, 360) * math.Pi / 180)
	k := math.Min(float64(size.X)/(math.Abs(cos)*w+math.Abs(sin)*h), float64(size.Y)/(math.Abs(sin)*w+math.Abs(cos)*h))
	a, c := k*cos, k*sin
	cx, cy := float64(l)+w/2, float64(t)+h/2
	matrix := f64.Aff3{a, -c, float64(size.X)/2 - a*cx + c*cy, c, a, float64(size.Y)/2 - c*cx - a*cy}
	dst := image.NewNRGBA(image.Rectangle{Max: size})
	xdraw.BiLinear.Transform(dst, matrix, src, rect, draw.Over, nil)
	return dst, ctx.Err()
}

func rgbGap(a, b color.NRGBA) int {
	return max(absInt(int(a.R)-int(b.R)), absInt(int(a.G)-int(b.G)), absInt(int(a.B)-int(b.B)))
}
func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
func bin(c color.NRGBA) int { return int(c.R>>4)<<8 | int(c.G>>4)<<4 | int(c.B>>4) }

type inkVote struct{ count, border, contrast, support, r, g, b int64 }

func titleInkMatcher(ink color.NRGBA) func(color.NRGBA) bool {
	low, high := min(ink.R, ink.G, ink.B), max(ink.R, ink.G, ink.B)
	if low >= 190 && high-low <= 48 {
		return brightInk
	}
	if high <= 64 {
		return func(c color.NRGBA) bool { return max(c.R, c.G, c.B) <= 88 }
	}
	return func(c color.NRGBA) bool { return rgbGap(c, ink) <= 96 }
}

func (v *inkVote) observe(c color.NRGBA, contrast int) {
	v.count++
	if contrast > 30 {
		v.contrast += int64(contrast - 30)
		v.support++
		v.r += int64(c.R)
		v.g += int64(c.G)
		v.b += int64(c.B)
	}
}

func (v inkVote) color() color.NRGBA {
	return color.NRGBA{uint8(v.r / v.support), uint8(v.g / v.support), uint8(v.b / v.support), 255}
}

func brightInk(c color.NRGBA) bool {
	lo := min(c.R, c.G, c.B)
	return lo > 175 && max(c.R, c.G, c.B)-lo <= 64
}

// Opposing samples distinguish a stroke from a single boundary between two
// fields. For light ink require both sides to be darker, even on colorful art.
func strokeContrast(s *image.NRGBA, p image.Point, c color.NRGBA, pad int) (contrast, brighter int) {
	lo := int(min(c.R, c.G, c.B))
	for _, d := range [...]int{2, max(3, pad/2), pad} {
		for _, axis := range [...]image.Point{{X: d}, {Y: d}} {
			a, b := p.Sub(axis), p.Add(axis)
			if !a.In(s.Rect) || !b.In(s.Rect) {
				continue
			}
			l, r := s.NRGBAAt(a.X, a.Y), s.NRGBAAt(b.X, b.Y)
			if l.A < 32 || r.A < 32 {
				continue
			}
			contrast = max(contrast, min(rgbGap(c, l), rgbGap(c, r))-rgbGap(l, r)/2)
			brighter = max(brighter, lo-int(max(min(l.R, l.G, l.B), min(r.R, r.G, r.B))))
		}
	}
	return
}

// Score mean local contrast. Cap the benefit of repeated observations once
// there is a reliable sample, so a large expanse of dark foliage cannot win
// just by contributing more pixels than the lettering.
func (v inkVote) score(inside, outside int64, hint color.NRGBA) float64 {
	if v.support < 2 || v.count*4 > inside*3 {
		return 0
	}
	perimeter := float64(v.border) / float64(max(outside, 1))
	if perimeter > .16 && float64(v.count)/float64(inside) < 1.5*perimeter {
		return 0
	}
	support := float64(v.support) / float64(v.support+min(32, max(4, inside/1500)))
	score := float64(v.contrast) / float64(v.count) * support / (1 + 15*perimeter)
	if hint.A >= 128 && rgbGap(v.color(), hint) <= 40 {
		score *= 1.2
	}
	return score
}

// Infer the source ink independently of the explicit paint used for the translation.
func restoreInk(ctx context.Context, src image.Image, dst draw.Image, box image.Rectangle, hint color.NRGBA) (color.NRGBA, error) {
	return restoreInkMatching(ctx, src, dst, box, hint, nil)
}

func restoreInkMatching(ctx context.Context, src image.Image, dst draw.Image, box image.Rectangle, hint color.NRGBA, filter func(color.NRGBA) bool) (color.NRGBA, error) {
	pad := min(16, max(3, min(box.Dx(), box.Dy())/5))
	sample := image.NewNRGBA(box.Inset(-pad).Intersect(src.Bounds()))
	draw.Draw(sample, sample.Rect, src, sample.Rect.Min, draw.Src)
	var votes [4096]inkVote
	var whites inkVote
	stride := max(1, int(math.Sqrt(float64(box.Dx()*box.Dy())/150000)))
	var inside, outside, light int64
	for y := sample.Rect.Min.Y; y < sample.Rect.Max.Y; y += stride {
		if err := ctx.Err(); err != nil {
			return color.NRGBA{}, err
		}
		for x := sample.Rect.Min.X; x < sample.Rect.Max.X; x += stride {
			p := image.Pt(x, y)
			c := sample.NRGBAAt(x, y)
			if c.A < 32 {
				continue
			}
			v := &votes[bin(c)]
			in := p.In(box)
			if !in || (box == sample.Rect && (x < box.Min.X+stride || y < box.Min.Y+stride || x+stride >= box.Max.X || y+stride >= box.Max.Y)) {
				v.border++
				if brightInk(c) {
					whites.border++
				}
				outside++
			}
			if !in {
				continue
			}
			inside++
			light += int64(c.R) + int64(c.G) + int64(c.B)
			if filter != nil && !filter(c) {
				continue
			}
			contrast, brighter := strokeContrast(sample, p, c, pad)
			v.observe(c, contrast)
			if brightInk(c) {
				whites.observe(c, brighter)
			}
		}
	}
	fallback := color.NRGBA{24, 24, 24, 255}
	if inside > 0 && light/inside/3 < 120 {
		fallback = color.NRGBA{246, 246, 246, 255}
	}
	var ink color.NRGBA
	var bestScore float64
	for _, v := range votes {
		if score := v.score(inside, outside, hint); score > bestScore {
			ink, bestScore = v.color(), score
		}
	}
	// JPEG fringes split white glyphs across many bins. Pool their positive
	// contrast only while they are a minority and most have local support.
	white := whites.count*3 <= inside && whites.support >= max(4, inside/1800) &&
		whites.support*2 >= whites.count && (brightInk(ink) || whites.score(inside, outside, hint) > max(35., bestScore*.68))
	if white {
		ink = whites.color()
	} else if bestScore == 0 {
		return fallback, nil
	}
	matches := func(c color.NRGBA) bool {
		if c.A < 32 || (filter != nil && !filter(c)) {
			return false
		}
		if white {
			return brightInk(c)
		}
		return rgbGap(c, ink) <= 48
	}

	w, h := box.Dx(), box.Dy()
	mask := make([]bool, w*h)
	// Mark similar colors, then retain only components with local stroke
	// evidence. This prevents disconnected matching background areas from being filled.
	for y := 0; y < h; y++ {
		if err := ctx.Err(); err != nil {
			return ink, err
		}
		for x := 0; x < w; x++ {
			p := sample.NRGBAAt(box.Min.X+x, box.Min.Y+y)
			mask[y*w+x] = matches(p)
		}
	}
	seen := make([]bool, len(mask))
	queue := make([]int, 0, 128)
	for i, on := range mask {
		if !on || seen[i] {
			continue
		}
		queue = append(queue[:0], i)
		seen[i] = true
		contrastEdges, crossings, sides, strokeSeeds := 0, 0, 0, 0
		for j := 0; j < len(queue); j++ {
			if j%4096 == 0 && ctx.Err() != nil {
				return ink, ctx.Err()
			}
			k := queue[j]
			x, y := k%w, k/w
			if white {
				p := box.Min.Add(image.Pt(x, y))
				c := sample.NRGBAAt(p.X, p.Y)
				_, brighter := strokeContrast(sample, p, c, min(pad, 8))
				if brighter >= 65 && rgbGap(c, ink) <= 55 {
					strokeSeeds++
				}
			}
			for _, d := range [...]image.Point{{X: -1}, {X: 1}, {Y: -1}, {Y: 1}} {
				nx, ny := x+d.X, y+d.Y
				p := image.Pt(box.Min.X+nx, box.Min.Y+ny)
				if !p.In(sample.Rect) {
					continue
				}
				if !p.In(box) {
					if matches(sample.NRGBAAt(p.X, p.Y)) {
						crossings++
						switch {
						case nx < 0:
							sides |= 1
						case nx >= w:
							sides |= 2
						case ny < 0:
							sides |= 4
						case ny >= h:
							sides |= 8
						}
					}
					continue
				}
				ni := ny*w + nx
				if !mask[ni] {
					if rgbGap(sample.NRGBAAt(p.X, p.Y), ink) > 65 {
						contrastEdges++
					}
					continue
				}
				if !seen[ni] {
					seen[ni] = true
					queue = append(queue, ni)
				}
			}
		}
		if (white && (len(queue) < 2 || strokeSeeds*8 < len(queue))) || sides&3 == 3 || sides&12 == 12 || contrastEdges < 2 || crossings > max(2, contrastEdges/4) || len(queue)*4 > len(mask)*3 {
			for _, k := range queue {
				mask[k] = false
			}
		}
	}
	grid := newPaperGrid(sample, box, ink)
	if err := growInkFringe(ctx, grid, mask, seen, white); err != nil {
		return ink, err
	}
	// Interpolate across each masked run. When both axes provide a pair of
	// background samples, favor the shorter run with more consistent endpoints.
	type donor struct {
		value  color.NRGBA
		weight float32
	}
	horizontal := make([]donor, len(mask))
	fill := func(vertical bool) error {
		lines, length := h, w
		if vertical {
			lines, length = w, h
		}
		position := func(line, n int) image.Point {
			if vertical {
				return image.Pt(line, n)
			}
			return image.Pt(n, line)
		}
		for line := 0; line < lines; line++ {
			if err := ctx.Err(); err != nil {
				return err
			}
			for n := 0; n < length; {
				p := position(line, n)
				if !mask[p.Y*w+p.X] {
					n++
					continue
				}
				start := n
				for n < length {
					p = position(line, n)
					if !mask[p.Y*w+p.X] {
						break
					}
					n++
				}
				pa, pb := position(line, start-1).Add(box.Min), position(line, n).Add(box.Min)
				haveA, haveB := pa.In(sample.Rect), pb.In(sample.Rect)
				a, b := sample.NRGBAAt(pa.X, pa.Y), sample.NRGBAAt(pb.X, pb.Y)
				if !haveA {
					a = b
				}
				if !haveB {
					b = a
				}
				weight := float32(1) / float32((n-start+1)*(10+rgbGap(a, b)))
				if !haveA || !haveB {
					weight *= .25
				}
				if !haveA && !haveB {
					weight = 0
				}
				for j := start; j < n; j++ {
					p = position(line, j)
					k := p.Y*w + p.X
					c := mixColor(a, b, float64(j-start+1)/float64(n-start+1))
					if !vertical {
						horizontal[k] = donor{c, weight}
						continue
					}
					other := horizontal[k]
					sum := weight + other.weight
					if sum == 0 {
						continue
					}
					q := p.Add(box.Min)
					filled := mixColor(other.value, c, float64(weight/sum))
					paper := grid.at(p.X, p.Y)
					if rgbGap(filled, paper) > 22 && onInkRamp(filled, paper, ink) {
						filled = paper
					}
					dst.Set(q.X, q.Y, filled)
				}
			}
		}
		return nil
	}
	if err := fill(false); err != nil {
		return ink, err
	}
	return ink, fill(true)
}

// Cache a local estimate of the paper behind a stroke. A candidate background
// must recur around the tile, on opposite sides, rather than just at one edge.
type paperGrid struct {
	sample  *image.NRGBA
	box     image.Rectangle
	ink     color.NRGBA
	colors  []color.NRGBA
	checked []bool
	cols    int
}

func newPaperGrid(s *image.NRGBA, box image.Rectangle, ink color.NRGBA) *paperGrid {
	cols, rows := (box.Dx()+7)/8, (box.Dy()+7)/8
	return &paperGrid{s, box, ink, make([]color.NRGBA, cols*rows), make([]bool, cols*rows), cols}
}

func (g *paperGrid) at(x, y int) color.NRGBA {
	col, row := x/8, y/8
	k := row*g.cols + col
	if g.checked[k] {
		return g.colors[k]
	}
	g.checked[k] = true
	center := g.box.Min.Add(image.Pt(8*col+4, 8*row+4))
	type ref struct {
		c      color.NRGBA
		offset image.Point
	}
	for _, spacing := range [...]int{6, 9} {
		var refs [24]ref
		n := 0
		for dy := -2 * spacing; dy <= 2*spacing; dy += spacing {
			for dx := -2 * spacing; dx <= 2*spacing; dx += spacing {
				if dx == 0 && dy == 0 {
					continue
				}
				off := image.Pt(dx, dy)
				p := center.Add(off)
				if !p.In(g.sample.Rect) {
					continue
				}
				c := g.sample.NRGBAAt(p.X, p.Y)
				if c.A >= 192 && rgbGap(c, g.ink) >= 55 {
					refs[n] = ref{c, off}
					n++
				}
			}
		}
		best := 0
		for _, a := range refs[:n] {
			count, r, green, b := 0, 0, 0, 0
			var sides uint8
			for _, v := range refs[:n] {
				if rgbGap(a.c, v.c) > 22 {
					continue
				}
				count++
				r += int(v.c.R)
				green += int(v.c.G)
				b += int(v.c.B)
				if v.offset.X < 0 {
					sides |= 1
				}
				if v.offset.X > 0 {
					sides |= 2
				}
				if v.offset.Y < 0 {
					sides |= 4
				}
				if v.offset.Y > 0 {
					sides |= 8
				}
			}
			if count >= 6 && (count*2 >= n || count >= 8) && count > best && sides == 15 {
				best = count
				g.colors[k] = color.NRGBA{uint8(r / count), uint8(green / count), uint8(b / count), 255}
			}
		}
		if best > 0 {
			break
		}
	}
	return g.colors[k]
}

func onInkRamp(pixel, bg, ink color.NRGBA) bool {
	if bg.A == 0 || pixel.A < 32 || rgbGap(pixel, bg) < 10 {
		return false
	}
	dr, dg, db := int(ink.R)-int(bg.R), int(ink.G)-int(bg.G), int(ink.B)-int(bg.B)
	dot := (int(pixel.R)-int(bg.R))*dr + (int(pixel.G)-int(bg.G))*dg + (int(pixel.B)-int(bg.B))*db
	span := dr*dr + dg*dg + db*db
	if span == 0 {
		return false
	}
	blend := float64(dot) / float64(span)
	return blend >= .04 && blend <= 1.2 && rgbGap(pixel, mixColor(bg, ink, min(1., blend))) <= min(34, max(16, rgbGap(bg, ink)/5))
}

// Antialiased edge pixels can be far from solid ink. Grow only from confirmed
// strokes and only through colors between their local background and ink.
func growInkFringe(ctx context.Context, g *paperGrid, mask, tried []bool, white bool) error {
	w, h := g.box.Dx(), g.box.Dy()
	var next, frontier []int
	enqueue := func(x, y int) {
		for dy := max(-1, -y); dy <= min(1, h-1-y); dy++ {
			for dx := max(-1, -x); dx <= min(1, w-1-x); dx++ {
				i := (y+dy)*w + x + dx
				if !mask[i] && !tried[i] {
					tried[i] = true
					next = append(next, i)
				}
			}
		}
	}
	for i, on := range mask {
		if i%8192 == 0 && ctx.Err() != nil {
			return ctx.Err()
		}
		if on {
			enqueue(i%w, i/w)
		}
	}
	for depth := 0; depth < 5 && len(next) > 0; depth++ {
		frontier, next = next, frontier[:0]
		for j, i := range frontier {
			if j%1024 == 0 && ctx.Err() != nil {
				return ctx.Err()
			}
			x, y := i%w, i/w
			p := g.box.Min.Add(image.Pt(x, y))
			bg := g.at(x, y)
			pixel := g.sample.NRGBAAt(p.X, p.Y)
			// JPEG subsampling and antialiasing mix edge pixels with nearby
			// artwork. Include a narrow collar around verified light strokes.
			tone := (white && pixel.A >= 192 && depth < min(3, max(1, h/30))) || onInkRamp(pixel, bg, g.ink)
			// Thin light/dark keylines on printed titles have the opposite polarity.
			// Test them only immediately beside an already confirmed stroke.
			if !tone && depth < 2 && bg.A != 0 && rgbGap(pixel, bg) > 22 {
				rim := color.NRGBA{0, 0, 0, 255}
				if int(g.ink.R)+int(g.ink.G)+int(g.ink.B) < int(bg.R)+int(bg.G)+int(bg.B) {
					rim = color.NRGBA{255, 255, 255, 255}
				}
				tone = onInkRamp(pixel, bg, rim)
			}
			if tone {
				mask[i] = true
				enqueue(x, y)
			}
		}
	}
	return nil
}

func mixColor(a, b color.NRGBA, t float64) color.NRGBA {
	mix := func(x, y uint8) uint8 { return uint8(math.Round(float64(x) + (float64(y)-float64(x))*t)) }
	return color.NRGBA{mix(a.R, b.R), mix(a.G, b.G), mix(a.B, b.B), mix(a.A, b.A)}
}

const em = 64.
const ppem = fixed.Int26_6(64 * 64)

type point struct{ x, y float64 }

func (p point) rotate(c, s float64) point { return point{c*p.x - s*p.y, s*p.x + c*p.y} }
func (p point) plus(q point) point        { return point{p.x + q.x, p.y + q.y} }
func (p point) times(v float64) point     { return point{v * p.x, v * p.y} }

type glyph struct {
	char    rune
	face    *sfnt.Font
	id      sfnt.GlyphIndex
	path    sfnt.Segments
	advance float64
	bounds  [4]float64
}
type stamp struct {
	g      *glyph
	origin point
	angle  float64
}
type arrangement struct {
	stamps []stamp
	scale  float64
	shift  point
	angle  float64
}

func shape(ctx context.Context, book *fontBook, id, text string) ([][]*glyph, error) {
	f, err := book.load(id)
	if err != nil {
		return nil, err
	}
	var buf sfnt.Buffer
	cache := map[rune]*glyph{}
	lines := [][]*glyph{{}}
	for _, ch := range norm.NFC.String(strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if ch == '\n' {
			lines = append(lines, nil)
			continue
		}
		if ch == '\t' {
			ch = ' '
		}
		g := cache[ch]
		if g == nil {
			face := f
			idx, err := face.GlyphIndex(&buf, ch)
			if err != nil {
				return nil, err
			}
			if idx == 0 {
				for _, fallback := range []string{"chosun", "dialogue"} {
					if fallback == id {
						continue
					}
					face, err = book.load(fallback)
					if err != nil {
						continue
					}
					idx, err = face.GlyphIndex(&buf, ch)
					if err != nil {
						return nil, err
					}
					if idx != 0 {
						break
					}
				}
				if idx == 0 {
					return nil, fmt.Errorf("no bundled glyph for %U", ch)
				}
			}
			advance, err := face.GlyphAdvance(&buf, idx, ppem, font.HintingNone)
			if err != nil {
				return nil, err
			}
			segs, err := face.LoadGlyph(&buf, idx, ppem, nil)
			if err != nil {
				return nil, err
			}
			bb := segs.Bounds()
			g = &glyph{ch, face, idx, append(sfnt.Segments(nil), segs...), float64(advance) / 64, [4]float64{float64(bb.Min.X) / 64, float64(bb.Min.Y) / 64, float64(bb.Max.X) / 64, float64(bb.Max.Y) / 64}}
			cache[ch] = g
		}
		lines[len(lines)-1] = append(lines[len(lines)-1], g)
	}
	return lines, nil
}

func wrapGlyphs(line []*glyph, limit float64, vertical bool) [][]*glyph {
	if len(line) == 0 {
		return [][]*glyph{nil}
	}
	var rows [][]*glyph
	for len(line) > 0 {
		end, space := 0, -1
		used := 0.
		for end < len(line) {
			width := line[end].advance
			if vertical {
				width = em
			}
			if used+width > limit && end > 0 {
				break
			}
			used += width
			if unicode.IsSpace(line[end].char) {
				space = end
			}
			end++
		}
		if end < len(line) && space > 0 {
			end = space
		}
		rows = append(rows, line[:end])
		line = line[end:]
		for len(line) > 0 && unicode.IsSpace(line[0].char) {
			line = line[1:]
		}
	}
	return rows
}

func measureArrangement(stamps []stamp, angle, w, h, margin float64) arrangement {
	a := arrangement{stamps: stamps, angle: angle}
	left, top, right, bottom := math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)
	sn, cs := math.Sincos(angle)
	for _, v := range stamps {
		if len(v.g.path) == 0 {
			continue
		}
		s, c := math.Sincos(v.angle + angle)
		origin := v.origin.rotate(cs, sn)
		b := v.g.bounds
		for _, p := range [...]point{{b[0], b[1]}, {b[2], b[1]}, {b[0], b[3]}, {b[2], b[3]}} {
			q := p.rotate(c, s).plus(origin)
			left = min(left, q.x)
			right = max(right, q.x)
			top = min(top, q.y)
			bottom = max(bottom, q.y)
		}
	}
	if right <= left || bottom <= top {
		return a
	}
	a.scale = min((w-2*margin)/(right-left), (h-2*margin)/(bottom-top))
	a.shift = point{(w - a.scale*(right+left)) / 2, (h - a.scale*(bottom+top)) / 2}
	return a
}

func straight(lines [][]*glyph, vertical bool, radians, w, h, margin float64) arrangement {
	var longest, total float64
	for _, line := range lines {
		length := 0.
		for _, g := range line {
			if vertical {
				length += em
			} else {
				length += g.advance
			}
		}
		longest = max(longest, length)
		total += length
	}
	ratio := w / h
	if vertical {
		ratio = h / w
	}
	ideal := math.Sqrt(max(1, total) * em * 1.12 * ratio)
	var best arrangement
	var buf sfnt.Buffer
	limits := []float64{longest + 1}
	if !vertical {
		limits = append(limits, ideal*1.25, ideal, ideal*.8)
	}
	for _, limit := range limits {
		var stamps []stamp
		row := 0
		for _, line := range lines {
			for _, part := range wrapGlyphs(line, limit, vertical) {
				start := len(stamps)
				pen := 0.
				var prev *glyph
				for _, g := range part {
					if vertical {
						bb := g.bounds
						stamps = append(stamps, stamp{g, point{-float64(row)*em*1.12 - (bb[0]+bb[2])/2, pen - (bb[1]+bb[3])/2}, 0})
						pen += em
					} else {
						if prev != nil && prev.face == g.face {
							kern, err := g.face.Kern(&buf, prev.id, g.id, ppem, font.HintingNone)
							if err == nil {
								pen += float64(kern) / 64
							}
						}
						stamps = append(stamps, stamp{g, point{pen, float64(row) * em * 1.15}, 0})
						pen += g.advance
					}
					prev = g
				}
				for i := start; i < len(stamps); i++ {
					if vertical {
						stamps[i].origin.y -= pen / 2
					} else {
						stamps[i].origin.x -= pen / 2
					}
				}
				row++
			}
		}
		a := measureArrangement(stamps, radians, w, h, margin)
		if a.scale > best.scale {
			best = a
		}
	}
	return best
}

func polylinePath(r Region, box image.Rectangle, margin float64) (float64, func(float64) (point, float64)) {
	w, h := float64(box.Dx()), float64(box.Dy())
	var path []point
	for _, v := range r.Curve {
		p := point{float64(v[0]) - float64(box.Min.X), float64(v[1]) - float64(box.Min.Y)}
		if len(path) == 0 || path[len(path)-1] != p {
			path = append(path, p)
		}
	}
	if len(path) < 2 {
		path = nil
		for i := 0; i <= 16; i++ {
			u := float64(i) / 16
			path = append(path, point{margin + (w-2*margin)*u, h * (.53 + .7*(u-.5)*(u-.5))})
		}
	}
	var length float64
	ends := []float64{0}
	for i := 1; i < len(path); i++ {
		length += math.Hypot(path[i].x-path[i-1].x, path[i].y-path[i-1].y)
		ends = append(ends, length)
	}
	return length, func(distance float64) (point, float64) {
		segment := 1
		for segment+1 < len(path) && ends[segment] < distance {
			segment++
		}
		p, q := path[segment-1], path[segment]
		u := (distance - ends[segment-1]) / (ends[segment] - ends[segment-1])
		return point{p.x + (q.x-p.x)*u, p.y + (q.y-p.y)*u}, math.Atan2(q.y-p.y, q.x-p.x)
	}
}

func onCurve(lines [][]*glyph, r Region, box image.Rectangle, margin float64) arrangement {
	w, h := float64(box.Dx()), float64(box.Dy())
	angle := math.Mod(r.Rotation, 360) * math.Pi / 180
	var length float64
	var atDistance func(float64) (point, float64)
	if r.Layout == "arc" || r.Layout == "ellipse" {
		arc, ok := r.arcGeometry(box.Min)
		if !ok {
			return arrangement{}
		}
		length, atDistance = arc.path()
		angle = 0
		h = float64(r.Box[3] - r.Box[1])
		margin = min(margin, h*.1)
	} else {
		length, atDistance = polylinePath(r, box, margin)
	}
	var longest float64
	for _, line := range lines {
		width := 0.
		for _, g := range line {
			width += g.advance
		}
		longest = max(longest, width)
	}
	scale := min(length/max(1, longest), max(1, h-2*margin)/(em*float64(len(lines))))
	if scale <= 0 {
		return arrangement{}
	}
	// Origins are in em-space. Multiplication by scale sends the glyph centers
	// back to their requested arc-length positions in page coordinates.
	var stamps []stamp
	for row, line := range lines {
		width := 0.
		for _, g := range line {
			width += g.advance * scale
		}
		at := (length - width) / 2
		for _, g := range line {
			mid := at + g.advance*scale/2
			at += g.advance * scale
			center, tangent := atDistance(mid)
			sn, cs := math.Sincos(tangent)
			offset := point{-g.advance / 2, -(g.bounds[1]+g.bounds[3])/2 + (float64(row)-float64(len(lines)-1)/2)*em}
			stamps = append(stamps, stamp{g, center.times(1 / scale).plus(offset.rotate(cs, sn)), tangent})
		}
	}
	sn, cs := math.Sincos(angle)
	center := point{w / 2, h / 2}
	return arrangement{stamps, scale, center.plus(center.rotate(cs, sn).times(-1)), angle}
}

func rasterText(ctx context.Context, a arrangement, size image.Point) (*image.Alpha, error) {
	z := vector.NewRasterizer(size.X, size.Y)
	sa, ca := math.Sincos(a.angle)
	for _, v := range a.stamps {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		sn, cs := math.Sincos(a.angle + v.angle)
		origin := v.origin.rotate(ca, sa).times(a.scale).plus(a.shift)
		coord := func(p fixed.Point26_6) (float32, float32) {
			q := point{float64(p.X) / 64, float64(p.Y) / 64}.rotate(cs, sn).times(a.scale).plus(origin)
			return float32(q.x), float32(q.y)
		}
		open := false
		for _, seg := range v.g.path {
			x, y := coord(seg.Args[0])
			switch seg.Op {
			case sfnt.SegmentOpMoveTo:
				if open {
					z.ClosePath()
				}
				z.MoveTo(x, y)
				open = true
			case sfnt.SegmentOpLineTo:
				z.LineTo(x, y)
			case sfnt.SegmentOpQuadTo:
				bx, by := coord(seg.Args[1])
				z.QuadTo(x, y, bx, by)
			case sfnt.SegmentOpCubeTo:
				bx, by := coord(seg.Args[1])
				cx, cy := coord(seg.Args[2])
				z.CubeTo(x, y, bx, by, cx, cy)
			}
		}
		if open {
			z.ClosePath()
		}
	}
	mask := image.NewAlpha(image.Rectangle{Max: size})
	z.Draw(mask, mask.Rect, image.Opaque, image.Point{})
	return mask, nil
}

// Distances use axial and diagonal chamfer weights on an eighth-pixel grid. The initial
// subpixel offset retains antialiasing at the outline and glow boundaries.
func distances(ctx context.Context, alpha *image.Alpha) ([]uint16, error) {
	w, h := alpha.Rect.Dx(), alpha.Rect.Dy()
	d := make([]uint16, w*h)
	for i, v := range alpha.Pix {
		if v == 0 {
			d[i] = 8192
		} else {
			d[i] = uint16(255-v) * 8 / 255
		}
	}
	for y := 0; y < h; y++ {
		if y%32 == 0 && ctx.Err() != nil {
			return nil, ctx.Err()
		}
		for x := 0; x < w; x++ {
			i := y*w + x
			if x > 0 {
				d[i] = min(d[i], d[i-1]+8)
			}
			if y > 0 {
				d[i] = min(d[i], d[i-w]+8)
				if x > 0 {
					d[i] = min(d[i], d[i-w-1]+11)
				}
				if x+1 < w {
					d[i] = min(d[i], d[i-w+1]+11)
				}
			}
		}
	}
	for y := h - 1; y >= 0; y-- {
		if y%32 == 0 && ctx.Err() != nil {
			return nil, ctx.Err()
		}
		for x := w - 1; x >= 0; x-- {
			i := y*w + x
			if x+1 < w {
				d[i] = min(d[i], d[i+1]+8)
			}
			if y+1 < h {
				d[i] = min(d[i], d[i+w]+8)
				if x > 0 {
					d[i] = min(d[i], d[i+w-1]+11)
				}
				if x+1 < w {
					d[i] = min(d[i], d[i+w+1]+11)
				}
			}
		}
	}
	return d, nil
}

func typeset(ctx context.Context, book *fontBook, r Region, box image.Rectangle, foreground color.NRGBA) (*image.NRGBA, error) {
	id := strings.TrimSpace(r.Font)
	if id == "" || id == "auto" {
		id = "dialogue"
		if titleRole(r.Role) {
			id = "straighttitle-bold"
		}
	}
	lines, err := shape(ctx, book, id, r.Translation)
	if err != nil {
		return nil, err
	}
	ink, err := paintValue(r.Ink, foreground)
	if err != nil {
		return nil, err
	}
	outline, err := paintValue(r.Outline, color.NRGBA{})
	if err != nil {
		return nil, err
	}
	glow, err := paintValue(r.Glow, color.NRGBA{})
	if err != nil {
		return nil, err
	}
	w, h := float64(box.Dx()), float64(box.Dy())
	margin := min(w, h) * .045
	if glow.A > 0 {
		margin = min(w, h) * .1
	}
	var a arrangement
	layout := strings.ToLower(strings.TrimSpace(r.Layout))
	if (layout == "" && len(r.Curve) > 1) || layout == "curve" || layout == "curved" || layout == "arc" || layout == "ellipse" {
		a = onCurve(lines, r, box, margin)
	} else {
		a = straight(lines, layout == "vertical" || layout == "vertical-rl", math.Mod(r.Rotation, 360)*math.Pi/180, w, h, margin)
	}
	if a.scale <= 0 {
		return nil, errors.New("no drawable lettering")
	}
	mask, err := rasterText(ctx, a, box.Size())
	if err != nil {
		return nil, err
	}
	dst := image.NewNRGBA(mask.Rect)
	paint := func(c color.NRGBA, m *image.Alpha) {
		draw.DrawMask(dst, dst.Rect, image.NewUniform(c), image.Point{}, m, image.Point{}, draw.Over)
	}
	if outline.A > 0 || glow.A > 0 {
		dist, err := distances(ctx, mask)
		if err != nil {
			return nil, err
		}
		effect := image.NewAlpha(mask.Rect)
		stroke := min(12., max(1., em*a.scale*.038))
		if glow.A > 0 {
			radius := min(32., max(2., em*a.scale*.13))
			for i, d := range dist {
				v := max(0., 1-float64(d)/(8*radius))
				effect.Pix[i] = uint8(255 * v * v)
			}
			paint(glow, effect)
		}
		if outline.A > 0 {
			for i, d := range dist {
				effect.Pix[i] = uint8(255 * max(0., min(1., stroke+.5-float64(d)/8)))
			}
			paint(outline, effect)
		}
	}
	paint(ink, mask)
	return dst, nil
}
