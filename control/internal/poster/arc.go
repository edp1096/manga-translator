package poster

import (
	"image"
	"math"
	"sort"
)

type threePointArc struct {
	center               point
	radius, start, sweep float64
	yScale               float64
}

func positiveTurn(angle float64) float64 {
	const turn = 2 * math.Pi
	return math.Mod(angle+turn, turn)
}

// Make the circle in coordinates relative to the first anchor, then choose
// the directed arc that passes through the second anchor on its way to the third.
func newThreePointArc(anchors [][2]int, origin image.Point, yScale float64) (threePointArc, bool) {
	if len(anchors) != 3 {
		return threePointArc{}, false
	}
	a, m, b := anchors[0], anchors[1], anchors[2]
	ux, uy := float64(m[0])-float64(a[0]), float64(m[1])-float64(a[1])
	vx, vy := float64(b[0])-float64(a[0]), float64(b[1])-float64(a[1])
	d := 2 * (ux*vy - uy*vx) / yScale
	if d == 0 {
		return threePointArc{}, false
	}
	uy, vy = uy/yScale, vy/yScale
	uu, vv := ux*ux+uy*uy, vx*vx+vy*vy
	cx, cy := (uu*vy-vv*uy)/d, (ux*vv-vx*uu)/d
	start := math.Atan2(-cy, -cx)
	mid := positiveTurn(math.Atan2(uy-cy, ux-cx) - start)
	sweep := positiveTurn(math.Atan2(vy-cy, vx-cx) - start)
	if mid >= sweep {
		sweep -= 2 * math.Pi
	}
	center := point{float64(a[0]-origin.X) + cx, float64(a[1]-origin.Y) + cy*yScale}
	return threePointArc{center, math.Hypot(cx, cy), start, sweep, yScale}, true
}

// The final click supplies a direction from the center. Its distance does
// not affect the radius fixed by the start point.
func newCenterArc(anchors [][2]int, origin image.Point, reverse bool) (threePointArc, bool) {
	if len(anchors) != 3 {
		return threePointArc{}, false
	}
	c, a, b := anchors[0], anchors[1], anchors[2]
	dx, dy := float64(a[0])-float64(c[0]), float64(a[1])-float64(c[1])
	ex, ey := float64(b[0])-float64(c[0]), float64(b[1])-float64(c[1])
	cross, dot := dx*ey-dy*ex, dx*ex+dy*ey
	if dx == 0 && dy == 0 || ex == 0 && ey == 0 || cross == 0 && dot > 0 {
		return threePointArc{}, false
	}
	start := math.Atan2(dy, dx)
	sweep := math.Pi
	if cross != 0 {
		sweep = math.Atan2(cross, dot)
	}
	if reverse {
		sweep -= math.Copysign(2*math.Pi, sweep)
	}
	center := point{float64(c[0] - origin.X), float64(c[1] - origin.Y)}
	return threePointArc{center, math.Hypot(dx, dy), start, sweep, 1}, true
}

func (r Region) arcGeometry(origin image.Point) (threePointArc, bool) {
	if r.Layout == "arc" && r.ArcFromCenter {
		return newCenterArc(r.Curve, origin, r.ArcReverse)
	}
	return newThreePointArc(r.Curve, origin, r.arcScale())
}

func (r Region) arcScale() float64 {
	if r.Layout == "ellipse" {
		return float64(r.EllipseRatio) / 100
	}
	return 1
}

func (a threePointArc) atAngle(angle float64) point {
	sn, cs := math.Sincos(angle)
	return a.center.plus(point{a.radius * cs, a.radius * a.yScale * sn})
}

func (a threePointArc) position(angle float64) (point, float64) {
	direction := math.Copysign(1, a.sweep)
	sn, cs := math.Sincos(angle)
	return a.atAngle(angle), math.Atan2(direction*a.yScale*cs, -direction*sn)
}

func (a threePointArc) path() (float64, func(float64) (point, float64)) {
	direction := math.Copysign(1, a.sweep)
	if a.yScale == 1 {
		return a.radius * math.Abs(a.sweep), func(distance float64) (point, float64) {
			return a.position(a.start + direction*distance/a.radius)
		}
	}
	// Sample distance along the ellipse, then evaluate the exact position
	// and tangent at the interpolated angle.
	const steps = 256
	var distances [steps + 1]float64
	step := a.sweep / steps
	prev := a.atAngle(a.start)
	for i := 1; i <= steps; i++ {
		next := a.atAngle(a.start + float64(i)*step)
		distances[i] = distances[i-1] + math.Hypot(next.x-prev.x, next.y-prev.y)
		prev = next
	}
	return distances[steps], func(distance float64) (point, float64) {
		i := min(steps, 1+sort.Search(steps, func(i int) bool { return distances[i+1] >= distance }))
		fraction := (distance - distances[i-1]) / (distances[i] - distances[i-1])
		return a.position(a.start + (float64(i-1)+fraction)*step)
	}
}

// ArcBounds returns pixel bounds for the full sweep, including extrema.
func ArcBounds(region Region) (image.Rectangle, bool) {
	scale := region.arcScale()
	if scale < .25 || scale > 4 {
		return image.Rectangle{}, false
	}
	a, ok := region.arcGeometry(image.Point{})
	if !ok {
		return image.Rectangle{}, false
	}
	lo := a.atAngle(a.start)
	hi := lo
	include := func(p point) {
		lo.x, lo.y = min(lo.x, p.x), min(lo.y, p.y)
		hi.x, hi.y = max(hi.x, p.x), max(hi.y, p.y)
	}
	include(a.atAngle(a.start + a.sweep))
	if region.Layout != "arc" || !region.ArcFromCenter {
		for _, p := range region.Curve {
			include(point{float64(p[0]), float64(p[1])})
		}
	}
	direction := math.Copysign(1, a.sweep)
	for _, angle := range [...]float64{0, math.Pi / 2, math.Pi, -math.Pi / 2} {
		if positiveTurn(direction*(angle-a.start)) <= math.Abs(a.sweep) {
			include(a.atAngle(angle))
		}
	}
	// Keep an exact image-edge anchor from spilling by a rounding epsilon.
	const eps = 1e-7
	return image.Rect(int(math.Floor(lo.x+eps)), int(math.Floor(lo.y+eps)),
		int(math.Ceil(hi.x-eps)), int(math.Ceil(hi.y-eps))), true
}
