package control

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

type speechStats struct {
	Updated  int `json:"updated"`
	Chapters int `json:"chapters"`
	Pages    int `json:"pages"`
	Lines    int `json:"lines"`
	Works    int `json:"works"`
	Added    int `json:"added"`
}
type speechEvidence struct {
	chapters       map[string]bool
	pages          map[string]bool
	targets        map[string]int
	targetChapters map[string]map[string]bool
	sample         string
}
type speechKey struct {
	scope, form string
	exact       bool
}

// Each cue describes what to preserve if it is present. A character using a
// different register on another occasion does not inherit this cue.
var registerCues = map[string]string{
	"でございます": "서비스·의례적인 높임은 격식을 살린다. 같은 상대에게 이어지는 문장의 높임을 맞춘다.",
	"くださいます": "상대의 행동을 높여 표현한다. 부탁인지 서술인지 앞뒤 대사로 구분한다.",
	"ください":   "부탁의 높임을 살린다. 제지나 경고라면 공손한 어미에도 그 단호함을 남긴다.",
	"ませんか":   "권유·제안인지 실제 부정 질문인지 살피고 상대에게 쓰는 높임을 유지한다.",
	"ですわ":    "품위 있는 말투인지 지역 방언인지 장면으로 가린다. 성별이나 신분을 단정하지 않는다.",
	"っす":     "선후배 사이의 가벼운 높임처럼 친근함과 예의를 함께 살린다.",
	"やがる":    "상대 행동에 대한 분노·경멸을 살리되 원문보다 센 욕을 보태지 않는다.",
	"てめえ":    "거칠게 상대를 부르는 말이다. 친한 사이의 허세인지 실제 적의인지 가려 강도를 맞춘다.",
	"じゃねえ":   "거친 구어 어미를 살린다. 반문·부정·동의 중 무엇인지 살펴 한국어 어미를 고른다.",
	"なさい":    "윗사람의 지시인지 다정한 타이름인지 관계와 상황을 보고 명령 강도를 정한다.",
	"かしら":    "자문인지 상대에게 건네는 완곡한 질문인지 살려 옮긴다.",
	"くせに":    "상대를 탓하거나 자신을 비웃는 말이다. 누구를 향하는지 확인해 말투를 정한다.",
}

// Repeated page titles, names and cries also have consistent translations.
// Keep whole-line examples only when the source carries a speech cue.
var voicePhrase = regexp.MustCompile(`(です|ます|ました|ません|ですよ|でしょう|ましょう|ください|なさい|ありがとう|すみません|ごめん|おはよう|こんにちは|ただいま|おかえり|いただきます|どうした|どうする|どういうこと|ふざけ|てめ[えぇ]|くそっ|クソッ|じゃね|だろ|かしら|てくれ|くれよ|だよ|だぞ|だぜ|なの[?？]|なのよ|てあげる|なきゃ|お母さん|お父さん|兄ちゃん|姉ちゃん|様[!！?？]|殿[!！?？])`)

func speechPhrase(s string) bool {
	return utf8.RuneCountInString(s) <= 22 && voicePhrase.MatchString(s)
}

func (m *Manager) collectSpeech(ctx context.Context) ([]speechRule, speechStats, error) {
	var stats speechStats
	jobs, e := m.libraryJobs()
	if e != nil {
		return nil, stats, e
	}
	groups, e := readLibraryGroups(m.root)
	if e != nil {
		return nil, stats, e
	}
	evidence := map[speechKey]*speechEvidence{}
	works, chapters, seenPage := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, j := range jobs {
		if err := ctx.Err(); err != nil {
			return nil, stats, err
		}
		url := libraryIdentity(j.PageURL)
		if j.Target != "Korean" || url == "" {
			continue
		}
		scope := groupScope(libraryWork(url), groups)
		works[scope] = true
		chapters[url] = true
		if j.Status != "done" || j.SourceURL == "" {
			continue
		}
		page := url + "\n" + j.SourceURL
		if seenPage[page] {
			continue
		}
		saved, err := m.savedJobs([]JobInfo{j}, url, j.Target)
		if err != nil {
			return nil, stats, err
		}
		if len(saved) == 0 {
			continue
		}
		var result struct {
			Regions []struct {
				Type, Text, Translation                                    string
				OCRUnreliable, OCRTruncated, TranslationVerificationFailed bool
			}
		}
		if err = json.Unmarshal(saved[0].Result, &result); err != nil {
			continue
		}
		seenPage[page] = true
		stats.Pages++
		for _, r := range result.Regions {
			if r.Type != "text" || r.OCRUnreliable || r.OCRTruncated || r.TranslationVerificationFailed {
				continue
			}
			src, dst := strings.TrimSpace(r.Text), strings.TrimSpace(r.Translation)
			if src == "" || dst == "" {
				continue
			}
			stats.Lines++
			if !strings.ContainsFunc(src, func(c rune) bool { return unicode.In(c, unicode.Hiragana, unicode.Katakana) }) || !strings.ContainsFunc(dst, func(c rune) bool { return unicode.Is(unicode.Hangul, c) }) {
				continue
			}
			record := func(form string, exact bool) {
				k := speechKey{scope, form, exact}
				v := evidence[k]
				if v == nil {
					v = &speechEvidence{map[string]bool{}, map[string]bool{}, map[string]int{}, map[string]map[string]bool{}, ""}
					evidence[k] = v
				}
				if v.pages[page] {
					return
				}
				v.pages[page] = true
				v.chapters[url] = true
				if exact {
					v.targets[dst]++
					if v.targetChapters[dst] == nil {
						v.targetChapters[dst] = map[string]bool{}
					}
					v.targetChapters[dst][url] = true
				}
				if !exact && utf8.RuneCountInString(src) <= 22 && utf8.RuneCountInString(dst) <= 24 {
					sample := " 예: " + src + " → " + dst
					if v.sample == "" || len(sample) < len(v.sample) {
						v.sample = sample
					}
				}
			}
			for marker := range registerCues {
				if strings.Contains(src, marker) {
					record(marker, false)
				}
			}
			n := utf8.RuneCountInString(src)
			if n >= 3 && speechPhrase(src) && utf8.RuneCountInString(dst) <= 40 {
				record(src, true)
			}
		}
	}
	stats.Works = len(works)
	stats.Chapters = len(chapters)
	type candidate struct {
		rule            speechRule
		chapters, pages int
	}
	byWork := map[string][]candidate{}
	for k, v := range evidence {
		if len(v.pages) < 2 || k.exact && len(v.chapters) < 2 {
			continue
		}
		note := registerCues[k.form] + v.sample
		if k.exact {
			best, count, total := "", 0, 0
			for t, n := range v.targets {
				if n > count {
					best, count = t, n
				}
				total += n
			}
			if len(v.targetChapters[best]) < 2 || count*5 < total*4 {
				continue
			}
			note = "이 작품에서 쓰인 번역 ‘" + best + "’의 말투를 같은 관계·상황에서만 참고한다."
		}
		id := fmt.Sprintf("library-%x", sha256.Sum256([]byte(fmt.Sprintf("%s\n%t\n%s", k.scope, k.exact, k.form))))
		origin := fmt.Sprintf("서재 %d회차 · %d페이지", len(v.chapters), len(v.pages))
		rule := speechRule{id, k.scope, k.form, note, k.exact, origin}
		byWork[k.scope] = append(byWork[k.scope], candidate{rule, len(v.chapters), len(v.pages)})
	}
	var out []speechRule
	for _, list := range byWork {
		sort.Slice(list, func(i, j int) bool {
			a, b := list[i], list[j]
			if a.chapters != b.chapters {
				return a.chapters > b.chapters
			}
			if a.pages != b.pages {
				return a.pages > b.pages
			}
			return a.rule.ID < b.rule.ID
		})
		for _, v := range list[:min(12, len(list))] {
			out = append(out, v.rule)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, stats, nil
}
