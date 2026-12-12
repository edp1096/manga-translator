package control

import (
	"encoding/json"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf16"

	"golang.org/x/text/unicode/norm"
)

// Match the context-review payload in extension/background.js. Keep the original
// ID type and edit markers, but never send display geometry to the language model.
type reviewLine struct {
	ID          json.RawMessage `json:"id"`
	Text        string          `json:"text"`
	Translation string          `json:"translation"`
	NameEdit    json.RawMessage `json:"nameEdit,omitempty"`
	ContextEdit json.RawMessage `json:"contextEdit,omitempty"`
}

type chapterRegion struct {
	reviewLine
	Type, Mode                  string
	Manual, TextEdited          bool
	OCRTruncated, OCRUnreliable bool
	ManualRecognition           json.RawMessage
	DuplicateReview             struct{ Source, Translation string }

	BBox                                  []float64
	DisplayOverride, LayoutOverride       bool
	AutomaticForced, AutomaticPunctuation bool
	PanelCandidate, Truncated             bool
	TextVerification                      struct {
		Version      int
		Role, Method string
		Sources      []json.RawMessage
	}
}

type chapterResult struct {
	Target           string
	Width, Height    int
	ManualDraft      bool
	Models           struct{ Translation string }
	TranslationOrder struct{ After []json.RawMessage }
	Regions          []chapterRegion
}

func hasEdit(marker json.RawMessage) bool {
	return len(marker) > 0 && string(marker) != "null" && string(marker) != "false"
}

// JavaScript trim and \s include BOM and exclude NEXT LINE.
func chapterSpace(r rune) bool {
	return r == '\ufeff' || r != '\u0085' && unicode.IsSpace(r)
}

func chapterBlank(s string) bool {
	return strings.TrimFunc(s, chapterSpace) == ""
}

// Extension length thresholds use JavaScript UTF-16 code units.
func dialogueLength(s string) int {
	n := 0
	for _, r := range s {
		n += utf16.RuneLen(r)
	}
	return n
}

func priorDialogue(result json.RawMessage) []string {
	var page chapterResult
	lines := []string{}
	if json.Unmarshal(result, &page) != nil || page.ManualDraft {
		return lines
	}
	add := func(row *chapterRegion) {
		if row != nil && row.Type == "text" && !row.OCRTruncated && !row.OCRUnreliable && !row.Manual && !row.TextEdited &&
			dialogueLength(row.Text) <= 100 && strings.IndexFunc(row.Text, unicode.IsLetter) >= 0 {
			lines = append(lines, row.Text)
		}
	}
	if order := page.TranslationOrder.After; len(order) > 0 {
		byID := make(map[string]*chapterRegion, len(page.Regions))
		for i := range page.Regions {
			byID[string(page.Regions[i].ID)] = &page.Regions[i]
		}
		for _, id := range order {
			add(byID[string(id)])
		}
	} else {
		for i := range page.Regions {
			add(&page.Regions[i])
		}
	}
	return lines[max(0, len(lines)-4):]
}

func dialogueKey(text string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, norm.NFKC.String(text))
}

// Compare every reliable source before filtering edited and already-reviewed
// rows. They can still reveal a copied translation on another line.
func suspectDialogue(rows []chapterRegion) map[string]bool {
	type sourceLine struct {
		id, source string
		length     int
	}
	groups := make(map[string][]sourceLine)
	suspect := make(map[string]bool)
	for i := range rows {
		row := &rows[i]
		if row.Type == "effect" || row.OCRTruncated || row.OCRUnreliable {
			continue
		}
		source, translation := dialogueKey(row.Text), dialogueKey(row.Translation)
		if source == "" || translation == "" {
			continue
		}
		line := sourceLine{string(row.ID), source, dialogueLength(source)}
		shortReply := dialogueLength(translation) < 8
		for _, other := range groups[translation] {
			if strings.Contains(source, other.source) || strings.Contains(other.source, source) {
				continue
			}
			longer, shorter := max(line.length, other.length), min(line.length, other.length)
			if shortReply && (longer < 10 || longer < 2*shorter) {
				continue
			}
			suspect[line.id], suspect[other.id] = true, true
		}
		groups[translation] = append(groups[translation], line)
	}
	return suspect
}

var (
	kinshipSource      = regexp.MustCompile(`奥(さん|様|さま)|女房|妻|嫁|夫婦|旦那|主人|父(さん|様|親)|母(さん|様|親)|兄(さん|貴)|姉(さん|貴)|妹|弟`)
	officeSource       = regexp.MustCompile(`部長|課長|社長|会長|局長|係長|店長|所長|上司`)
	officeTranslation  = regexp.MustCompile(`(부장|과장|사장|회장|국장|계장|점장|소장|상사)님`)
	kinshipTranslation = regexp.MustCompile(`아내|남편|아버님|어머님|사모님|부인께`)
	figurativeSource   = regexp.MustCompile(`(こと|事)(ばかり|ばっかり|ばっか)(言|云|い[うっわ])|一服を?盛|(ツバ|つば|唾)を?つけ|口を?滑ら|手を?焼[いく]|足を?引っ張|顔を?立て`)
)

func priorityDialogue(row *chapterRegion) bool {
	source := strings.Join(strings.FieldsFunc(norm.NFKC.String(row.Text), chapterSpace), "")
	kin, office := kinshipSource.MatchString(source), officeSource.MatchString(source)
	return kin && !office && officeTranslation.MatchString(row.Translation) ||
		office && !kin && kinshipTranslation.MatchString(row.Translation) ||
		figurativeSource.MatchString(source)
}

func screenDialogue(text string) bool {
	letters, kana := 0, false
	for _, r := range text {
		kana = kana || unicode.In(r, unicode.Hiragana, unicode.Katakana)
		if unicode.IsLetter(r) {
			letters++
		}
		if kana && letters >= 4 {
			return true
		}
	}
	return false
}

func automaticReviews(result json.RawMessage, previous []string) ([]map[string]any, error) {
	var page chapterResult
	if err := json.Unmarshal(result, &page); err != nil {
		return nil, err
	}
	if page.ManualDraft || page.Target != "Korean" || strings.HasPrefix(page.Models.Translation, "plamo") {
		return nil, nil
	}
	suspects := suspectDialogue(page.Regions)
	var duplicates, meanings []reviewLine
	duplicateIDs, priorityIDs := []json.RawMessage{}, []json.RawMessage{}
	for i := range page.Regions {
		row := &page.Regions[i]
		if row.Manual || row.TextEdited || hasEdit(row.ManualRecognition) || row.originalPunctuation() {
			continue
		}
		checked := row.DuplicateReview
		if suspects[string(row.ID)] && (checked.Source != row.Text || checked.Translation != row.Translation) {
			duplicates = append(duplicates, row.reviewLine)
			duplicateIDs = append(duplicateIDs, row.ID)
		}
		if row.Type != "text" || row.OCRTruncated || row.OCRUnreliable || hasEdit(row.NameEdit) || hasEdit(row.ContextEdit) || chapterBlank(row.Translation) {
			continue
		}
		if priorityDialogue(row) {
			priorityIDs = append(priorityIDs, row.ID)
		} else if !screenDialogue(row.Text) {
			continue
		}
		meanings = append(meanings, row.reviewLine)
	}
	var requests []map[string]any
	if len(duplicates) > 0 {
		requests = append(requests, map[string]any{
			"result": map[string]any{"regions": duplicates}, "namesOnly": false, "meaningOnly": false,
			"screenMeaning": false, "duplicateIds": duplicateIDs, "priorityIds": []int{}, "previousPage": []string{},
		})
	}
	if len(meanings) > 0 {
		requests = append(requests, map[string]any{
			"result": map[string]any{"regions": meanings}, "namesOnly": false, "meaningOnly": true,
			"screenMeaning": true, "duplicateIds": []int{}, "priorityIds": priorityIDs, "previousPage": append([]string{}, previous...),
		})
	}
	return requests, nil
}
