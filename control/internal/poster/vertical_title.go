package poster

import (
	"encoding/json"
	"fmt"
	"image"
	"image/draw"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// A tall title recognized as one region may have columns on both sides of the
// cover art. Read those sides separately before considering a split layout.
func recoverVerticalCoverTitle(session coverVisionSession, source image.Image, regions []Region) []Region {
	idx := -1
	for i, r := range regions {
		if r.Role == "title" {
			if idx >= 0 || r.Layout != "vertical" || !coverJapanese(r.Source) || (r.Box[3]-r.Box[1])*2 < source.Bounds().Dy() {
				return regions
			}
			idx = i
		}
	}
	if idx < 0 {
		return regions
	}
	b := source.Bounds()
	center := b.Min.X + b.Dx()/2
	reference := regions[idx]
	if i := strings.IndexAny(reference.Source, ",，、;；"); i >= 0 {
		reference.Source = reference.Source[:i]
	}
	right := readCoverTitleColumns(session, source, image.Rect(center-b.Dx()/24, b.Min.Y, b.Max.X, b.Max.Y), reference)
	left := readCoverTitleColumns(session, source, image.Rect(b.Min.X, b.Min.Y, center+b.Dx()/24, b.Max.Y), reference)
	if len(right) == 0 || len(left) == 0 || len(right)+len(left) > 6 {
		return regions
	}
	rightText, leftText := joinTitleText(right), joinTitleText(left)
	oldText := regions[idx].Source
	if (!matchingTitleText(oldText, rightText) && !matchingTitleText(oldText, leftText)) || rightText == leftText {
		return regions
	}
	for i := range left {
		if matchingTitleText(left[i].Source, rightText) {
			if text := readCoverColumnText(session, source, left[i]); text != "" {
				left[i].Source = text
			}
		}
	}
	for _, r := range right {
		for _, l := range left {
			a, b := posterBounds(r.Box, source), posterBounds(l.Box, source)
			c := a.Intersect(b)
			if c.Dx()*c.Dy()*5 > min(a.Dx()*a.Dy(), b.Dx()*b.Dy()) {
				return regions
			}
		}
	}
	columns := append(right, left...)
	for i := range columns {
		columns[i].ID = fmt.Sprintf("title-column-%d", i+1)
		columns[i].TitlePart = true
	}
	out := make([]Region, 0, len(regions)-1+len(columns))
	out = append(out, regions[:idx]...)
	out = append(out, columns...)
	return append(out, regions[idx+1:]...)
}

func joinTitleText(regions []Region) string {
	var title strings.Builder
	for _, r := range regions {
		title.WriteString(r.Source)
	}
	return title.String()
}

func matchingTitleText(a, b string) bool {
	letters := []rune(strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) {
			return r
		}
		return -1
	}, a))
	for i := 2; i < len(letters); i++ {
		if strings.Contains(b, string(letters[i-2:i+1])) {
			return true
		}
	}
	return false
}

func readCoverTitleColumns(session coverVisionSession, source image.Image, crop image.Rectangle, reference Region) []Region {
	img := image.NewNRGBA(crop)
	draw.Draw(img, crop, source, crop.Min, draw.Src)
	task := coverTitleColumnsTask(reference.Source)
	reply, err := session.complete(task, img)
	if err != nil {
		return nil
	}
	var plan struct {
		Columns []struct {
			Text, Ink string
			Box       []int
		}
	}
	if json.Unmarshal([]byte(reply), &plan) != nil || len(plan.Columns) > 6 {
		return nil
	}
	valid := make([]Region, 0, len(plan.Columns))
	pixel := func(v, d, origin int) int { return origin + (d*v+500)/1000 }
	for _, col := range plan.Columns {
		text := strings.TrimSpace(col.Text)
		if len(col.Box) != 4 || col.Box[0] < 0 || col.Box[1] < 0 || col.Box[2] > 1000 || col.Box[3] > 1000 || !coverJapanese(text) {
			continue
		}
		x0, y0, x1, y1 := col.Box[0], col.Box[1], col.Box[2], col.Box[3]
		r := Region{
			Role: "title", Layout: "vertical", Source: text, Ink: coverColor(col.Ink), Font: reference.Font,
			Box: [4]int{pixel(x0, crop.Dx(), crop.Min.X), pixel(y0, crop.Dy(), crop.Min.Y), pixel(x1, crop.Dx(), crop.Min.X), pixel(y1, crop.Dy(), crop.Min.Y)},
		}
		r.SourceInk = r.Ink
		w, h := r.Box[2]-r.Box[0], r.Box[3]-r.Box[1]
		if w >= 4 && w*3 <= crop.Dx()*2 && h >= w && h >= source.Bounds().Dy()/10 {
			valid = append(valid, r)
		}
	}
	sort.SliceStable(valid, func(i, j int) bool {
		return valid[i].Box[0]+valid[i].Box[2] > valid[j].Box[0]+valid[j].Box[2]
	})
	if len([]rune(joinTitleText(valid))) < 3 {
		return nil
	}
	return valid
}

func coverTitleColumnsTask(reference string) coverVisionTask {
	return coverVisionTask{
		name: "cover_title_columns", action: "표지 양쪽의 세로 제목을 따로 읽는 중", tokens: 1536,
		schema: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["columns"],"properties":{"columns":{"type":"array","maxItems":6,"items":{"type":"object","additionalProperties":false,"required":["text","box","ink"],"properties":{"text":{"type":"string"},"box":{"type":"array","minItems":4,"maxItems":4,"items":{"type":"integer","minimum":0,"maximum":1000}},"ink":{"type":"string"}}}}}}`),
		prompt: "漫画の表紙の一部分です。大きく縦書きされた作品タイトルの日本語を読み取ってください。英語、話数、著者名、出版社のロゴを除外してください。 " +
			"Each entry describes one printed column. The text field must contain only the visible printed Japanese characters in that column, read top to bottom. " +
			"Example format: {\"columns\":[{\"text\":\"風の谷\",\"box\":[630,100,800,900],\"ink\":\"#222222\"}]}. " +
			"Keep only the visible part of each column; do not fill in characters outside the crop. Include the whole column even when the ink color changes. " +
			"List columns right to left. Use [left,top,right,bottom] normalized to 0–1000 over the full crop. For ink use its usual hex color or an empty string. " +
			"The initial whole-cover transcription may be incomplete: " + strconv.Quote(reference) + ".",
	}
}

func readCoverColumnText(session coverVisionSession, source image.Image, region Region) string {
	box := posterBounds(region.Box, source)
	if box.Empty() {
		return ""
	}
	crop := image.NewNRGBA(box)
	draw.Draw(crop, box, source, box.Min, draw.Src)
	task := coverVisionTask{name: "cover_column_reread", action: "겹친 제목 판독을 글줄별로 확인하는 중",
		schema: json.RawMessage(coverTextSchema), tokens: 128,
		prompt: "大きな縦書き日本語を、見える順にそのまま転記してください。上から下に読んでください。" +
			" Transcribe the large Japanese title lettering in this crop top to bottom. Do not complete a known title. Return only the visible Japanese characters as text."}
	raw, err := session.complete(task, crop)
	var result struct{ Text string }
	if err != nil || json.Unmarshal([]byte(raw), &result) != nil || !coverJapanese(result.Text) {
		return ""
	}
	return strings.TrimSpace(result.Text)
}

func translateCoverTitleColumns(session coverVisionSession, regions []Region, preferred string) {
	var input []coverTranslationInput
	var columns []int
	for i, r := range regions {
		if r.TitlePart {
			input = append(input, coverTranslationInput{ID: r.ID, Role: r.Role, Source: r.Source})
			columns = append(columns, i)
		}
	}
	if len(input) == 0 {
		return
	}
	if isCoverKorean(preferred) && placeKnownCoverTitle(regions, columns, preferred) {
		return
	}
	data, _ := json.Marshal(input)
	task := coverVisionTask{
		name: "cover_title_column_translation", action: "세로 제목을 문맥에 맞게 이어 번역하는 중", tokens: 1024,
		schema: json.RawMessage(`{"type":"object","required":["items"],"additionalProperties":false,"properties":{"items":{"type":"array","maxItems":6,"items":{"type":"object","required":["id","translation"],"additionalProperties":false,"properties":{"id":{"type":"string"},"translation":{"type":"string"}}}}}}`),
		prompt: "같은 작품의 세로 제목을 오른쪽부터 읽는 순서로 잘라 보냈습니다. 전체 제목을 한 문장처럼 읽고 한국어로 자연스럽게 번역하세요. " +
			"그다음 번역을 원문 위치에 맞는 조각으로 나누어 각 id마다 translation을 하나씩 반환하세요. 한국어 조각을 입력 순서로 이으면 자연스러운 제목이어야 합니다. " +
			"의미가 넘어가는 조각의 앞뒤 문맥을 반영하세요. 한글과 문장부호만 쓰세요. 입력: " + string(data),
	}
	if isCoverKorean(preferred) {
		task.prompt += "\n확정된 한국어 제목을 사용하세요. 다른 단어로 바꾸지 말고 적합한 위치에서 자르기만 하세요. " + strconv.Quote(preferred)
	}
	if answer, err := session.complete(task, nil); err == nil {
		applyCoverTitleColumns(regions, input, answer, preferred)
	}
}

func placeKnownCoverTitle(regions []Region, columns []int, title string) bool {
	if len(columns) < 2 {
		return false
	}
	gap, seam := 0, 1
	for i := 1; i < len(columns); i++ {
		r, l := regions[columns[i-1]].Box, regions[columns[i]].Box
		if d := r[0] - l[2]; d > gap {
			gap, seam = d, i
		}
	}
	cut := strings.IndexAny(title, ",，、;；")
	var parts []string
	if cut >= 0 {
		_, n := utf8.DecodeRuneInString(title[cut:])
		cut += n
		a := splitCoverTitleText(title[:cut], seam)
		b := splitCoverTitleText(title[cut:], len(columns)-seam)
		if len(a)+len(b) == len(columns) && len(a) == seam {
			parts = append(a, b...)
		}
	}
	if len(parts) != len(columns) {
		parts = splitCoverTitleText(title, len(columns))
	}
	if len(parts) != len(columns) {
		return false
	}
	for i, column := range columns {
		regions[column].Translation, regions[column].Enabled = parts[i], true
	}
	return true
}

func splitCoverTitleText(text string, count int) []string {
	words := strings.Fields(text)
	parts := make([]string, count)
	if len(words) >= count {
		for i := range parts {
			parts[i] = strings.Join(words[i*len(words)/count:(i+1)*len(words)/count], " ")
		}
		return parts
	}
	letters := []rune(strings.Join(words, ""))
	if len(letters) < count {
		return nil
	}
	for i := range parts {
		parts[i] = string(letters[i*len(letters)/count : (i+1)*len(letters)/count])
		if !isCoverKorean(parts[i]) {
			return nil
		}
	}
	return parts
}

func applyCoverTitleColumns(regions []Region, input []coverTranslationInput, answer, preferred string) {
	var result struct {
		Items []struct{ ID, Translation string }
	}
	if json.Unmarshal([]byte(answer), &result) != nil || len(result.Items) != len(input) {
		return
	}
	var joined strings.Builder
	translations := make(map[string]string, len(input))
	for i, item := range result.Items {
		text := strings.TrimSpace(item.Translation)
		if item.ID != input[i].ID || !isCoverKorean(text) || len(text) > 2400 {
			return
		}
		translations[item.ID] = text
		joined.WriteString(text)
	}
	withoutSpaces := func(s string) string { return strings.Join(strings.Fields(s), "") }
	if isCoverKorean(preferred) && withoutSpaces(joined.String()) != withoutSpaces(preferred) {
		return
	}
	for i := range regions {
		if text := translations[regions[i].ID]; text != "" {
			regions[i].Translation, regions[i].Enabled = text, true
		}
	}
}
