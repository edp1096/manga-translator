package control

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestAutomaticReviews(t *testing.T) {
	page := json.RawMessage(`{"target":"Korean","regions":[
  {"id":1,"type":"text","text":"深夜","translation":"처음이랑 똑같은 번역!","duplicateReview":{"source":"深夜","translation":"처음이랑 똑같은 번역!"}},
  {"id":2,"type":"text","text":"故郷","translation":"처음이랑똑같은번역","nameEdit":{"after":"처음이랑똑같은번역"}},
  {"id":3,"type":"text","text":"今日は晴れ","translation":"오늘은 맑음","bbox":[1,2,3,4]},
  {"id":4,"type":"text","text":"妻","translation":"부장님"},
  {"id":5,"type":"text","text":"部 長","translation":"남편"},
  {"id":6,"type":"text","text":"口を滑らせた","translation":"말실수했다"},
  {"id":7,"type":"text","text":"見つけた","translation":"찾았다","manualRecognition":{}},
  {"id":8,"type":"text","text":"見つけた","translation":"찾았다","contextEdit":{}},
  {"id":9,"type":"text","text":"見つけた","translation":"찾았다","textEdited":true},
  {"id":10,"type":"text","text":"見つけた","translation":"찾았다","manual":true},
  {"id":11,"type":"text","text":"見つけた","translation":"찾았다","ocrUnreliable":true},
  {"id":12,"type":"effect","text":"バリバリ","translation":"바삭"},
  {"id":13,"type":"text","text":"明日も","translation":"내일도"}
 ]}`)
	plans, err := automaticReviews(page, []string{"前の台詞"})
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(plans)
	if err != nil {
		t.Fatal(err)
	}
	const expected = `[
  {"namesOnly":false,"meaningOnly":false,"screenMeaning":false,"previousPage":[],"priorityIds":[],"duplicateIds":[2],"result":{"regions":[
   {"id":2,"text":"故郷","translation":"처음이랑똑같은번역","nameEdit":{"after":"처음이랑똑같은번역"}}]}},
  {"namesOnly":false,"meaningOnly":true,"screenMeaning":true,"previousPage":["前の台詞"],"priorityIds":[4,5,6],"duplicateIds":[],"result":{"regions":[
   {"id":3,"text":"今日は晴れ","translation":"오늘은 맑음"},
   {"id":4,"text":"妻","translation":"부장님"},
   {"id":5,"text":"部 長","translation":"남편"},
   {"id":6,"text":"口を滑らせた","translation":"말실수했다"}]}}
 ]`
	var got, want any
	if json.Unmarshal(encoded, &got) != nil || json.Unmarshal([]byte(expected), &want) != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("review requests = %s, want %s", encoded, expected)
	}
}

func TestAutomaticReviewExclusions(t *testing.T) {
	for _, head := range []string{`"target":"English"`, `"target":"Korean","manualDraft":true`, `"target":"Korean","models":{"translation":"plamo-test"}`} {
		page := json.RawMessage(`{` + head + `,"regions":[{"id":1,"type":"text","text":"お久しぶり","translation":"오랜만이야"}]}`)
		if got, err := automaticReviews(page, nil); err != nil || len(got) != 0 {
			t.Errorf("%s: got %v, %v", head, got, err)
		}
	}
}

func TestDuplicateReviewThresholds(t *testing.T) {
	page := json.RawMessage(`{"target":"Korean","regions":[
  {"id":1,"type":"text","text":"君","translation":"응"},
  {"id":2,"type":"text","text":"僕","translation":"응"},
  {"id":3,"type":"text","text":"ＡＢＣＤＥＦＧＨＩＪ","translation":"OK"},
  {"id":4,"type":"text","text":"abc","translation":"ｏｋ"},
  {"id":5,"type":"text","text":"XYZ","translation":"ＯＫ","manual":true},
  {"id":6,"type":"text","text":"雪","translation":"무척 아름다운 눈이다"},
  {"id":7,"type":"text","text":"夜","translation":"무척 아름다운 눈이다","ocrTruncated":true}
 ]}`)
	plans, err := automaticReviews(page, nil)
	if err != nil || len(plans) != 1 {
		t.Fatalf("got %v, %v", plans, err)
	}
	ids, err := json.Marshal(plans[0]["duplicateIds"])
	if err != nil || string(ids) != "[3]" {
		t.Errorf("got %s, %v", ids, err)
	}
}

func TestPriorDialogue(t *testing.T) {
	page := json.RawMessage(`{"translationOrder":{"after":[3,2,1,99,7,4,5,8,9,6]},"regions":[
  {"id":1,"type":"text","text":"一"},
  {"id":2,"type":"text","text":"二"},
  {"id":3,"type":"text","text":"三"},
  {"id":4,"type":"text","text":"四"},
  {"id":5,"type":"text","text":"五"},
  {"id":6,"type":"effect","text":"バリ"},
  {"id":7,"type":"text","text":"手動","manual":true},
  {"id":8,"type":"text","text":"！？"},
  {"id":9,"type":"text","text":"` + strings.Repeat("𠮷", 51) + `"}
 ]}`)
	if got := priorDialogue(page); !reflect.DeepEqual(got, []string{"二", "一", "四", "五"}) {
		t.Errorf("previous dialogue = %v", got)
	}
}
