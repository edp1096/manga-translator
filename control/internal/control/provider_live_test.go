package control

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLiveReasoningLocal(t *testing.T) {
	m := &Manager{root: t.TempDir(), phase: "running", settings: Settings{Model: "gemma-e2b-mtp"}}
	mux := http.NewServeMux()
	m.translationRoutes(mux)
	for _, level := range []string{"high", "none", "default", "minimal"} {
		in := effortUpdate{Provider: "local", Model: m.settings.Model, Reasoning: level}
		raw, _ := json.Marshal(in)
		w := httptest.NewRecorder()
		req := httptest.NewRequest("POST", "/api/translation/reasoning", strings.NewReader(string(raw)))
		req.Header.Set("Content-Type", "application/json")
		mux.ServeHTTP(w, req)
		if w.Code != 202 || m.phase != "running" {
			t.Fatal(w.Code, w.Body.String())
		}
		b, err := osReadEffort(filepath.Join(m.root, "config", "control.json"))
		if err != nil || b.Model != m.settings.Model || b.LocalReasoning != level {
			t.Fatal(b, err)
		}
		body := map[string]any{}
		m.applyLocalReasoning(body, 512)
		if level == "default" {
			if len(body) != 0 {
				t.Fatal(body)
			}
		} else if body["max_tokens"] != 512+gemmaBudgets[level] || body["reasoning_budget_tokens"] != gemmaBudgets[level] {
			t.Fatal(body)
		}
	}
	if err := m.saveProvider(providerInput{Provider: "local"}); err == nil {
		t.Fatal("normal settings unlocked")
	}
}
func osReadEffort(path string) (Settings, error) {
	var s Settings
	b, err := os.ReadFile(path)
	if err == nil {
		err = json.Unmarshal(b, &s)
	}
	return s, err
}
func TestLiveReasoningRelay(t *testing.T) {
	m := &Manager{root: t.TempDir()}
	started := make(chan struct{})
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		json.NewDecoder(r.Body).Decode(&body)
		if body["reasoning_effort"] == "none" {
			close(started)
			<-release
		}
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"content": body["reasoning_effort"]}}}})
	}))
	defer server.Close()
	if err := m.saveProvider(providerInput{Provider: "oai", Model: "demo", Endpoint: Endpoint{BaseURL: server.URL, Reasoning: "none"}}); err != nil {
		t.Fatal(err)
	}
	m.phase = "running"
	handler := m.translationHandler("oai", "test")
	ask := func() string {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(providerProbe))
		r.Header.Set("Authorization", "Bearer test")
		handler.ServeHTTP(w, r)
		return w.Body.String()
	}
	result := make(chan string, 1)
	go func() { result <- ask() }()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		close(release)
		t.Fatal("missing request")
	}
	in := effortUpdate{Provider: "oai", Model: "demo", ServerID: m.translationView(m.settings).Selected, Reasoning: "high"}
	err := m.saveEffort(in)
	close(release)
	if err != nil || !strings.Contains(<-result, "none") || !strings.Contains(ask(), "high") {
		t.Fatal("request changed or new effort lost", err)
	}
	in.ServerID = "stale"
	if m.saveEffort(in) == nil {
		t.Fatal("accepted stale profile")
	}
}

func TestGemmaLiveTransport(t *testing.T) {
	m := &Manager{root: t.TempDir(), phase: "running", settings: Settings{Model: "gemma"}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test" {
			t.Error("lost authorization")
		}
		io.Copy(w, r.Body)
	}))
	defer server.Close()
	target, _ := url.Parse(server.URL)
	h := m.gemmaHandler(target, "test")
	for _, level := range []string{"none", "high", "default", "minimal", "none"} {
		if err := m.saveEffort(effortUpdate{Provider: "local", Model: "gemma", Reasoning: level}); err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(providerProbe))
		r.Header.Set("Authorization", "Bearer test")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		var got map[string]any
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil {
			t.Fatal(w.Code, w.Body.String())
		}
		if level == "default" {
			if got["chat_template_kwargs"] != nil || got["reasoning_budget_tokens"] != nil {
				t.Fatal(got)
			}
		} else if got["reasoning_budget_tokens"] != float64(gemmaBudgets[level]) || got["max_tokens"] != float64(256+gemmaBudgets[level]) {
			t.Fatal(got)
		}
	}
}
