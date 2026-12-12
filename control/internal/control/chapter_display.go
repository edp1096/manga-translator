package control

import (
	"encoding/json"
	"math"
	"strings"
	"unicode"
)

// These predicates mirror extension/render.js. In particular, a panel label
// needs a verified source, and the dialogue and sound gates differ for OCR.
func (r *chapterRegion) originalPunctuation() bool {
	if r.Manual || hasEdit(r.ManualRecognition) || r.TextEdited || !r.AutomaticForced && (r.DisplayOverride || r.LayoutOverride) || chapterBlank(r.Text) {
		return false
	}
	for _, ch := range r.Text {
		if !unicode.IsPunct(ch) && !unicode.Is(unicode.Variation_Selector, ch) && !chapterSpace(ch) && !strings.ContainsRune("⋯～♡♥♩♪♫♬", ch) {
			return false
		}
	}
	return true
}

func (r *chapterRegion) outsideCandidate() bool {
	if r.Mode != "tooltip" || r.Type != "text" || r.Manual || r.DisplayOverride || r.Truncated || r.OCRTruncated ||
		r.AutomaticPunctuation || chapterBlank(r.Text) || chapterBlank(r.Translation) || r.originalPunctuation() {
		return false
	}
	v := &r.TextVerification
	return !r.PanelCandidate || v.Version == 1 && (v.Method == "ocr-consensus" || v.Method == "ocr-context") &&
		(v.Role == "LABEL" || v.Role == "DIALOGUE") && len(v.Sources) > 0
}

func (r *chapterRegion) soundCandidate() bool {
	role := r.TextVerification.Role
	return r.Type == "effect" && r.Mode == "tooltip" && !r.Manual && !r.LayoutOverride && !r.DisplayOverride &&
		!r.TextEdited && !r.OCRTruncated && !r.OCRUnreliable && !chapterBlank(r.Translation) && role != "DIALOGUE" && role != "LABEL" &&
		strings.IndexFunc(r.Text, func(ch rune) bool { return ch >= 'ぁ' && ch <= 'ヺ' }) >= 0
}

type chapterBubble struct {
	Width, Height int
	Confidence    float64
	VerifiedWhite *bool
	BBox          []float64
	Runs          []int
}

func (b *chapterBubble) eligible(width, height int) bool {
	box := b.BBox
	if b.Confidence < .85 || b.VerifiedWhite == nil || *b.VerifiedWhite ||
		len(box) != 4 || box[0] < 0 || box[1] < 0 || box[2] > float64(width) || box[3] > float64(height) || box[0] >= box[2] || box[1] >= box[3] ||
		b.Width < 1 || b.Height < 1 || b.Width > 512 || b.Height > 512 {
		return false
	}
	size := b.Width * b.Height
	if len(b.Runs)%2 != 0 || len(b.Runs) > size*2 {
		return false
	}
	end, area := 0, 0
	for i := 0; i < len(b.Runs); i += 2 {
		start, length := b.Runs[i], b.Runs[i+1]
		if start < end || length < 1 || start > size-length {
			return false
		}
		end = start + length
		area += length
	}
	return area > 0 && area*5 <= size*2
}

// Intersect the scaled source box with the sorted, row-major mask runs.
// A run may span multiple scanlines. No decompressed bitmap is needed.
func (b *chapterBubble) covers(box []float64, width, height int) bool {
	if len(box) != 4 || box[0] >= float64(width) || box[1] >= float64(height) || box[2] <= 0 || box[3] <= 0 {
		return false
	}
	left := int(math.Floor(max(0, box[0]) * float64(b.Width) / float64(width)))
	top := int(math.Floor(max(0, box[1]) * float64(b.Height) / float64(height)))
	right := int(math.Ceil(min(float64(width), box[2]) * float64(b.Width) / float64(width)))
	bottom := int(math.Ceil(min(float64(height), box[3]) * float64(b.Height) / float64(height)))
	if left >= right || top >= bottom {
		return false
	}
	// At least 98% of the source box must be covered.
	allowedMisses := (right - left) * (bottom - top) / 50
	run := 0
	for y := top; y < bottom; y++ {
		lo, hi := y*b.Width+left, y*b.Width+right
		inside := 0
		for run < len(b.Runs) && b.Runs[run] < hi {
			start := b.Runs[run]
			end := start + b.Runs[run+1]
			inside += max(0, min(end, hi)-max(start, lo))
			if end > hi {
				break
			}
			run += 2
		}
		allowedMisses -= hi - lo - inside
		if allowedMisses < 0 {
			return false
		}
	}
	return true
}

func restorationNeeds(result, bubbles json.RawMessage, outsideTextMode string, soundEffectRestoration bool) (dialogue, sounds bool, err error) {
	var page chapterResult
	if err := json.Unmarshal(result, &page); err != nil {
		return false, false, err
	}
	if outsideTextMode == "restore" {
		checkSounds := soundEffectRestoration && page.Target == "Korean"
		for i := range page.Regions {
			row := &page.Regions[i]
			dialogue = dialogue || row.outsideCandidate()
			sounds = sounds || checkSounds && row.soundCandidate()
			if dialogue && (!checkSounds || sounds) {
				break
			}
		}
		return dialogue, sounds, nil
	}

	// A non-white bubble can require restoration even in tooltip/white mode.
	// Skip geometry decoding when there are no eligible source boxes.
	if len(bubbles) == 0 || page.Width <= 0 || page.Height <= 0 {
		return false, false, nil
	}
	var boxes [][]float64
	for i := range page.Regions {
		row := &page.Regions[i]
		if !row.LayoutOverride && !row.PanelCandidate && row.outsideCandidate() {
			boxes = append(boxes, row.BBox)
		}
	}
	if len(boxes) == 0 {
		return false, false, nil
	}
	var geometry struct {
		Width, Height int
		Bubbles       []json.RawMessage
	}
	if err := json.Unmarshal(bubbles, &geometry); err != nil {
		return false, false, err
	}
	if geometry.Width != page.Width || geometry.Height != page.Height {
		return false, false, nil
	}
	for _, raw := range geometry.Bubbles {
		var bubble chapterBubble
		if json.Unmarshal(raw, &bubble) != nil || !bubble.eligible(page.Width, page.Height) {
			continue
		}
		for _, box := range boxes {
			if bubble.covers(box, page.Width, page.Height) {
				return true, false, nil
			}
		}
	}
	return false, false, nil
}
