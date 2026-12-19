package control

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOAIProfilesAndRelay(t *testing.T) {
	m := &Manager{root: t.TempDir()}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth := ""
		if strings.HasPrefix(r.URL.Path, "/a/") {
			auth = "Bearer private-test-key"
		}
		if r.Header.Get("Authorization") != auth || (auth == "" && r.Header.Get("Authorization") != "") {
			t.Error("wrong credential")
			w.WriteHeader(401)
			return
		}
		if r.URL.Path == "/a/v1/models" || r.URL.Path == "/b/v1/models" {
			fmt.Fprint(w, `{"data":[{"id":"org/test:7b"},{"id":"org/test:7b"}]}`)
			return
		}
		if !strings.HasSuffix(r.URL.Path, "/v1/chat/completions") {
			t.Errorf("unexpected path %s", r.URL.Path)
			w.WriteHeader(404)
			return
		}
		var req struct {
			Model    string
			Format   map[string]any `json:"response_format"`
			Messages []struct{ Content string }
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
			return
		}
		if req.Model != "org/test:7b" || len(req.Messages) < 2 {
			t.Error("wrong model or missing text")
			return
		}
		switch r.URL.Path {
		case "/a/v1/chat/completions":
			if req.Format["type"] != "json_object" || !strings.Contains(req.Messages[0].Content, "schema") {
				t.Error("JSON mode")
			}
		case "/b/v1/chat/completions":
			if req.Format != nil || !strings.Contains(req.Messages[0].Content, "schema") {
				t.Error("prompt mode")
			}
		case "/c/v1/chat/completions":
			if req.Format["type"] != "json_schema" {
				t.Error("schema mode")
			}
		}
		fmt.Fprint(w, `{"choices":[{"message":{"content":"{\"1\":\"안녕하세요\"}"}}],"usage":{"prompt_tokens":5,"completion_tokens":3}}`)
	}))
	defer upstream.Close()
	mux := http.NewServeMux()
	m.translationRoutes(mux)
	call := func(op string, in providerInput, want int) string {
		t.Helper()
		b, _ := json.Marshal(in)
		r := httptest.NewRequest("POST", "/api/translation/"+op, strings.NewReader(string(b)))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want || strings.Contains(w.Body.String(), "private-test-key") {
			t.Fatalf("%s: %d %s", op, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	a := providerInput{Provider: "oai", Model: "org/test:7b", Key: "private-test-key", Endpoint: Endpoint{Name: "A", BaseURL: upstream.URL + "/a/v1/chat/completions/"}}
	call("save", a, 202)
	first := m.translationView(m.settings)
	a.ServerID = first.Selected
	a.Key = ""
	if a.ServerID == "" || !first.Servers[a.ServerID].HasKey {
		t.Fatal("profile not saved")
	}
	if got := call("models", a, 200); strings.Count(got, "org/test:7b") != 1 {
		t.Fatal(got)
	}
	call("check", a, 200)
	b := a
	b.Name = "B"
	b.BaseURL = upstream.URL + "/b/v1"
	b.Format = "prompt"
	call("models", b, 200) // different URL, same ID must not reuse A's key
	b.ServerID = ""
	call("save", b, 202)
	b.ServerID = m.translationView(m.settings).Selected
	call("check", b, 200)
	c := b
	c.BaseURL = upstream.URL + "/c/v1"
	c.Format = "schema"
	call("check", c, 200)
	for _, in := range []providerInput{b, a, b} {
		call("save", in, 202)
		reopened := &Manager{root: m.root}
		h := reopened.translationHandler("oai", "internal")
		r := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(providerProbe))
		r.Header.Set("Authorization", "Bearer internal")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 200 || !strings.Contains(w.Body.String(), "안녕하세요") {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	v := m.translationView(m.settings)
	data, _ := json.Marshal(v)
	if strings.Contains(string(data), "private-test-key") || v.Servers[b.ServerID].HasKey || v.Servers[a.ServerID].Requests != 2 || v.Servers[b.ServerID].Requests != 4 {
		t.Fatal("bad profile state or usage")
	}
	for _, bad := range []string{"", "file:///tmp/x", "http://user:pass@host/v1", "http://host/v1?key=secret", "https://host/#fragment"} {
		c.BaseURL = bad
		call("save", c, 409)
	}
	a.DeleteServer = true
	call("save", a, 202)
	if m.settings.Provider != "oai" {
		t.Fatal("inactive deletion changed provider")
	}
	b.DeleteServer = true
	call("save", b, 202)
	if m.settings.Provider != "" || len(m.translationView(m.settings).Servers) != 0 {
		t.Fatal("active deletion failed")
	}
}
