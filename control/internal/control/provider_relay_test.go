package control

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTranslationRelayAccess(t *testing.T) {
	h := new(Manager).translationHandler("openai", "local-token")
	const path = "/v1/chat/completions"
	for _, tc := range []struct {
		method, path, auth string
		want               int
	}{
		{"GET", "/health", "", http.StatusOK},
		{"GET", path, "", http.StatusMethodNotAllowed},
		{"POST", path, "", http.StatusUnauthorized},
		{"POST", path, "Bearer wrong", http.StatusUnauthorized},
		{"POST", path, "Bearer local-token", http.StatusBadRequest},
	} {
		r := httptest.NewRequest(tc.method, tc.path, strings.NewReader(`{}`))
		r.Header.Set("Authorization", tc.auth)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.want || strings.Contains(w.Body.String(), "local-token") {
			t.Errorf("%s %s: got %d, want %d without credentials", tc.method, tc.path, w.Code, tc.want)
		}
	}
}

func TestRelayTextPayload(t *testing.T) {
	const messages = `"messages":[{"role":"user","content":"번역"}]`
	input := `{"model":"local-alias","stream":false,"temperature":0,` + messages + `,"response_format":{"type":"json_schema"}}`
	payload, ok := relayTextPayload([]byte(input))
	if !ok || strings.Contains(string(payload), "local-alias") ||
		!strings.Contains(string(payload), messages) || !strings.Contains(string(payload), `"temperature":0`) ||
		!strings.Contains(string(payload), `"response_format":{"type":"json_schema"}`) {
		t.Fatal("native translation payload was not normalized correctly")
	}
	for _, invalid := range []string{
		`{"messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"data:image/jpeg;base64,AA=="}}]}]}`,
		`{"messages":[{"role":"user","content":"text","audio":{}}]}`,
		`{"messages":[{"role":"user","content":null}]}`,
		`{` + messages + `,"modalities":["image"]}`,
		`{` + messages + `,"stream":true}`,
		`{` + messages + `} {}`,
	} {
		if _, ok := relayTextPayload([]byte(invalid)); ok {
			t.Errorf("accepted invalid payload: %s", invalid)
		}
	}
}
