package control

import (
	"encoding/json"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
)

type libraryNameRegion struct {
	Type, Text, Translation                                    string
	OCRUnreliable, OCRTruncated, TranslationVerificationFailed bool
	BBox                                                       [4]int
	HorizontalReading                                          struct {
		Version                         int
		Method, Text, MainText, Reading string
		SourceBox                       [4]int
	}
}

var jpAddress = regexp.MustCompile(`^([\p{Han}々ァ-ヺーぁ-ゖ]{1,10})(さん|くん|君|ちゃん|様|さま|先輩|先生)$`)
var koAddress = regexp.MustCompile(`^([가-힣]{1,10}?(?: [가-힣]{1,8}?)??)\s*(선생님|선배님|선배|씨|님|군|쨩|짱)$`)
var jpName = regexp.MustCompile(`^[\p{Han}々ァ-ヺーぁ-ゖ]{1,12}$`)

// Accept whole-script forms for unannotated names. Mixed-script addresses can include
// particles or entire introductory clauses. Annotated labels use the separate path above.
var addressName = regexp.MustCompile(`^([\p{Han}々]+|[ァ-ヺー]+|[ぁ-ゖー]+)$`)
var koName = regexp.MustCompile(`^[가-힣]{1,10}(?: [가-힣]{1,8})?$`)
var kanaReading = regexp.MustCompile(`^[ぁ-ゖァ-ヺー・]{1,24}$`)
var commonAddress = regexp.MustCompile(`^(お?(父|母|兄|姉|爺|婆|じい|ばあ|兄貴|とう|かあ|にい|ねえ)|皆|みな|みん|お客|患者|お嬢|お坊|奥|旦那|神|仏|先生|お医者|お巡り|店員|読者|おっ|おば|おじ|おばあ|おじい|お疲れ|ご苦労|ごちそう|貴|あなた|あんた|お前)$`)

func namePair(r libraryNameRegion) (source, target, reading string) {
	if r.Type != "text" || r.OCRUnreliable || r.OCRTruncated || r.TranslationVerificationFailed {
		return
	}
	strip := func(s string) string { return strings.Trim(s, " \t\r\n、。.!?！？…「」『』・") }
	a, b := strip(r.Text), strip(r.Translation)
	h := r.HorizontalReading
	if h.Version == 1 && h.Method == "horizontal-pronunciation-lines" && h.Text == r.Text && h.SourceBox == r.BBox && h.SourceBox[2] > h.SourceBox[0] && h.SourceBox[3] > h.SourceBox[1] && jpName.MatchString(h.MainText) && kanaReading.MatchString(h.Reading) && koName.MatchString(b) && !commonAddress.MatchString(h.MainText) {
		return h.MainText, b, h.Reading
	}
	ja, ko := jpAddress.FindStringSubmatch(a), koAddress.FindStringSubmatch(b)
	if len(ja) == 0 || len(ko) == 0 || !addressName.MatchString(ja[1]) || commonAddress.MatchString(ja[1]) {
		return
	}
	return ja[1], strings.TrimSpace(ko[1]), ""
}

type nameProof struct {
	Translation string `json:"translation"`
	Reading     string `json:"reading,omitempty"`
	Original    string `json:"original"`
	Rendered    string `json:"rendered"`
	Chapter     string `json:"chapter"`
	Pages       int    `json:"pages"`
}
type libraryName struct {
	Source   string      `json:"source"`
	Variants []nameProof `json:"variants"`
	Pages    int         `json:"pages"`
	Chapters int         `json:"chapters"`
}

func (m *Manager) libraryNameCandidates(w http.ResponseWriter, r *http.Request) {
	page := libraryIdentity(r.URL.Query().Get("pageURL"))
	if page == "" {
		http.Error(w, "작품 주소가 필요합니다", 400)
		return
	}
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	groups, e := readLibraryGroups(m.root)
	if e != nil {
		action(w, e)
		return
	}
	scope := groupScope(libraryWork(page), groups)
	jobs, e := m.listLibraryJobs(true)
	if e != nil {
		action(w, e)
		return
	}
	type evidence struct {
		pages, chapters map[string]bool
		variants        map[[2]string]*nameProof
	}
	query := r.URL.Query()
	withPages := query.Get("pages") == "1"
	listChapters := query.Get("chapters") == "1"
	selected := map[string]bool{}
	if withPages {
		if !query.Has("chapter") {
			selected[page] = true
		}
		for _, value := range query["chapter"] {
			if url := libraryIdentity(value); url != "" {
				selected[url] = true
			}
		}
	}
	type chapterRef struct {
		URL     string `json:"url"`
		Title   string `json:"title"`
		Current bool   `json:"current"`
	}
	chapters := []chapterRef{}
	listed := map[string]bool{}
	type pageRef struct {
		ID          string      `json:"id"`
		Chapter     string      `json:"chapter"`
		CoverLabels []string    `json:"coverLabels,omitempty"`
		GroupLines  [][2]string `json:"groupLines,omitempty"`
	}
	pages := []pageRef{}
	names := map[string]*evidence{}
	seen := map[string]bool{}
	for _, j := range jobs {
		if r.Context().Err() != nil {
			return
		}
		chapter := libraryIdentity(j.PageURL)
		if j.Target != "Korean" || j.Status != "done" || j.SourceURL == "" || groupScope(libraryWork(chapter), groups) != scope {
			continue
		}
		if listChapters {
			if !listed[chapter] {
				chapters = append(chapters, chapterRef{chapter, j.Title, chapter == page})
				listed[chapter] = true
			}
			continue
		}
		if withPages && !selected[chapter] {
			continue
		}
		key := chapter + "\n" + j.SourceURL
		if seen[key] {
			continue
		}
		saved, e := m.savedJobs([]JobInfo{j}, chapter, j.Target)
		if e != nil {
			action(w, e)
			return
		}
		if len(saved) == 0 {
			continue
		}
		var result struct{ Regions []libraryNameRegion }
		if json.Unmarshal(saved[0].Result, &result) != nil {
			continue
		}
		seen[key] = true
		if withPages {
			ref := pageRef{ID: j.ID, Chapter: chapter}
			for _, region := range result.Regions {
				if region.Type == "effect" || region.OCRUnreliable || region.OCRTruncated || region.TranslationVerificationFailed {
					continue
				}
				if j.Page == 1 && len([]rune(region.Text)) <= 32 {
					ref.CoverLabels = append(ref.CoverLabels, strings.TrimSpace(region.Text))
				}
				if strings.Contains(region.Text, "一味") {
					ref.GroupLines = append(ref.GroupLines, [2]string{region.Text, region.Translation})
				}
			}
			pages = append(pages, ref)
		}
		counted := map[[3]string]bool{}
		for _, region := range result.Regions {
			src, dst, reading := namePair(region)
			k := [3]string{src, dst, reading}
			if src == "" || counted[k] {
				continue
			}
			counted[k] = true
			n := names[src]
			if n == nil {
				n = &evidence{map[string]bool{}, map[string]bool{}, map[[2]string]*nameProof{}}
				names[src] = n
			}
			n.pages[key] = true
			n.chapters[chapter] = true
			variant := [2]string{dst, reading}
			v := n.variants[variant]
			if v == nil {
				v = &nameProof{dst, reading, region.Text, region.Translation, chapter, 0}
				n.variants[variant] = v
			}
			v.Pages++
		}
	}
	if listChapters {
		respond(w, chapters, 200)
		return
	}
	out := []libraryName{}
	for src, n := range names {
		c := libraryName{Source: src, Pages: len(n.pages), Chapters: len(n.chapters)}
		for _, v := range n.variants {
			c.Variants = append(c.Variants, *v)
		}
		sort.Slice(c.Variants, func(i, j int) bool {
			a, b := c.Variants[i], c.Variants[j]
			if a.Pages != b.Pages {
				return a.Pages > b.Pages
			}
			if a.Translation != b.Translation {
				return a.Translation < b.Translation
			}
			return a.Reading < b.Reading
		})
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Chapters != b.Chapters {
			return a.Chapters > b.Chapters
		}
		if a.Pages != b.Pages {
			return a.Pages > b.Pages
		}
		return a.Source < b.Source
	})
	if withPages {
		respond(w, map[string]any{"names": out, "pages": pages, "chapterSelection": true}, 200)
		return
	}
	respond(w, out, 200)
}
