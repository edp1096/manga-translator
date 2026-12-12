package control

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestRestorationNeeds(t *testing.T) {
	const dialogue = `{"type":"text","mode":"tooltip","text":"台詞","translation":"대사"}`
	const sound = `{"type":"effect","mode":"tooltip","text":"ドン","translation":"쿵"}`
	const panel = `{"type":"text","mode":"tooltip","text":"入口","translation":"입구","panelCandidate":true`
	const proof = `,"textVerification":{"version":1,"role":"LABEL","method":"ocr-context","sources":[[0,0,1,1]]}}`
	with := func(row, fields string) string { return strings.TrimSuffix(row, "}") + "," + fields + "}" }
	for _, tc := range []struct {
		name, regions, target, mode string
		enabled, dialogue, sounds   bool
	}{
		{"dialogue and sound", dialogue + "," + sound, "Korean", "restore", true, true, true},
		{"sound only", sound, "Korean", "restore", true, false, true},
		{"disabled", sound, "Korean", "restore", false, false, false},
		{"other language", dialogue + "," + sound, "English", "restore", true, true, false},
		{"tooltip mode", dialogue + "," + sound, "Korean", "tooltip", true, false, false},
		{"unconfirmed panel", panel + "}", "Korean", "restore", true, false, false},
		{"verified panel", panel + proof, "Korean", "restore", true, true, false},
		{"punctuation", strings.Replace(dialogue, "台詞", "⋯♡♪！？", 1), "Korean", "restore", true, false, false},
		{"override", with(dialogue, `"displayOverride":true`), "Korean", "restore", true, false, false},
		{"truncated", with(dialogue, `"ocrTruncated":true`), "Korean", "restore", true, false, false},
		{"unreliable effect", with(sound, `"ocrUnreliable":true`), "Korean", "restore", true, false, false},
		{"edited effect", with(sound, `"textEdited":true`), "Korean", "restore", true, false, false},
		{"dialogue effect", with(sound, `"textVerification":{"role":"DIALOGUE"}`), "Korean", "restore", true, false, false},
		{"no kana", strings.Replace(sound, "ドン", "BANG", 1), "Korean", "restore", true, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			page := json.RawMessage(`{"target":"` + tc.target + `","regions":[` + tc.regions + `]}`)
			d, s, err := restorationNeeds(page, nil, tc.mode, tc.enabled)
			if err != nil || d != tc.dialogue || s != tc.sounds {
				t.Fatalf("dialogue=%t sounds=%t err=%v", d, s, err)
			}
		})
	}
}

func TestRestorationBubbleCoverage(t *testing.T) {
	// After scaling and rounding outwards, the source touches 50 mask pixels.
	const page = `{"width":100,"height":200,"regions":[{"type":"text","mode":"tooltip","text":"話","translation":"말","bbox":[0.1,10.1,99.9,59.9]}]}`
	const bubble = `{"confidence":0.85,"verifiedWhite":false,"width":10,"height":20,"bbox":[0,0,100,100],"runs":[10,49]}`
	change := func(from, to string) string { return strings.Replace(bubble, from, to, 1) }
	for _, tc := range []struct {
		name, bubbles string
		want          bool
	}{
		{"98 percent", bubble, true},
		{"96 percent", change("[10,49]", "[10,48]"), false},
		{"40 percent area", change("[10,49]", "[0,80]"), true},
		{"oversized", change("[10,49]", "[0,81]"), false},
		{"confidence", change("0.85", "0.84"), false},
		{"white", change("false", "true"), false},
		{"no proof", change("false", "null"), false},
		{"out of bounds", change("100,100", "101,100"), false},
		{"overlap", change("[10,49]", "[10,30,39,20]"), false},
		{"invalid last run", change("[10,49]", "[10,49,199,2]"), false},
		{"invalid peer", change("[10,49]", "[10,49,1]") + "," + bubble, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			geometry := json.RawMessage(`{"width":100,"height":200,"bubbles":[` + tc.bubbles + `]}`)
			d, s, err := restorationNeeds(json.RawMessage(page), geometry, "white", true)
			if err != nil || d != tc.want || s {
				t.Fatalf("dialogue=%t sounds=%t err=%v", d, s, err)
			}
		})
	}
}
