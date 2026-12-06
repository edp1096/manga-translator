package poster

import "image"

// Region is a lettering layer in the joined poster's pixel coordinates.
type Region struct {
	ID            string   `json:"id"`
	Role          string   `json:"role"`
	TitlePart     bool     `json:"titlePart,omitempty"`
	SourceInk     string   `json:"sourceInk,omitempty"`
	Source        string   `json:"source"`
	Translation   string   `json:"translation"`
	Box           [4]int   `json:"box"`
	MaskBox       *[4]int  `json:"maskBox,omitempty"`
	Layout        string   `json:"layout"`
	Curve         [][2]int `json:"curve,omitempty"`
	ArcFromCenter bool     `json:"arcFromCenter,omitempty"`
	ArcReverse    bool     `json:"arcReverse,omitempty"`
	EllipseRatio  int      `json:"ellipseRatio,omitempty"`
	Rotation      float64  `json:"rotation,omitempty"`
	Ink           string   `json:"ink,omitempty"`
	Outline       string   `json:"outline,omitempty"`
	Glow          string   `json:"glow,omitempty"`
	Font          string   `json:"font,omitempty"`
	Enabled       bool     `json:"enabled"`
}

// MaskBounds falls back to the original shared box for older cover jobs.
func (r Region) MaskBounds() [4]int {
	if r.MaskBox != nil {
		return *r.MaskBox
	}
	return r.Box
}

type Step struct {
	Model  string `json:"model,omitempty"`
	Action string `json:"action"`
	Phase  string `json:"phase"`
}

type Result struct {
	Cover image.Image
	Logo  image.Image
}

type Font struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

type EngineState struct {
	Available bool   `json:"available"`
	Turbo     bool   `json:"turbo"`
	Message   string `json:"message,omitempty"`
}
