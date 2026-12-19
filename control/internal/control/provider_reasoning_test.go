package control

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestEffortPayload(t *testing.T) {
	for _, v := range []string{"default", "none", "minimal", "low", "medium", "high", "xhigh", "max"} {
		msg := map[string]any{"max_tokens": float64(256)}
		if err := applyEffort(msg, "oai", "test", v); err != nil {
			t.Fatal(err)
		}
		got, ok := msg["reasoning_effort"]
		if (v == "default" && ok) || (v != "default" && got != v) {
			t.Fatal(v, msg)
		}
		if (msg["max_tokens"].(float64) > 256) != (v != "default" && v != "none") {
			t.Fatal(msg)
		}
	}
	if _, err := effortFor("oai", "test", "invalid"); err == nil {
		t.Fatal("invalid effort accepted")
	}
	if _, err := effortFor("local", "plamo", "low"); err == nil {
		t.Fatal("PLaMo must not accept reasoning")
	}
	if localThinkingTokens(Settings{Model: "gemma", LocalReasoning: "high"}) != 512 {
		t.Fatal("missing local budget")
	}
}

func TestEffortProfiles(t *testing.T) {
	m := &Manager{root: t.TempDir()}
	for _, v := range []string{"high", "default", "none"} {
		in := providerInput{Provider: "oai", Model: "demo", Endpoint: Endpoint{Name: v, BaseURL: "http://localhost:8100/" + v, Reasoning: v}}
		if err := m.saveProvider(in); err != nil {
			t.Fatal(err)
		}
	}
	m = &Manager{root: m.root}
	view := m.translationView(m.settings)
	if len(view.Servers) != 3 {
		t.Fatal("missing profiles")
	}
	for _, s := range view.Servers {
		if s.Name != s.Reasoning {
			t.Fatal("effort leaked between servers")
		}
	}
}

func TestEffortLiveRelay(t *testing.T) {
	base, model := os.Getenv("MT_TEST_OAI_BASE"), os.Getenv("MT_TEST_OAI_MODEL")
	if base == "" || model == "" {
		t.Skip("requires opt-in OAI test server")
	}
	m := &Manager{root: t.TempDir()}
	in := providerInput{Provider: "oai", Model: model, Endpoint: Endpoint{Name: "test", BaseURL: base, Format: "json"}}
	for _, v := range []string{"none", "default", "minimal", "low", "medium", "high", "xhigh", "max"} {
		t.Run(v, func(t *testing.T) {
			in.Reasoning = v
			if err := m.saveProvider(in); err != nil {
				t.Fatal(err)
			}
			in.ServerID = m.translationView(m.settings).Selected
			r := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(providerProbe))
			r.Header.Set("Authorization", "Bearer temporary")
			w := httptest.NewRecorder()
			m.translationHandler("oai", "temporary").ServeHTTP(w, r)
			var out struct {
				Choices []struct{ Message struct{ Content string } }
				Usage   json.RawMessage
			}
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &out) != nil || len(out.Choices) == 0 {
				t.Fatalf("relay returned %d", w.Code)
			}
			var result map[string]string
			answer := out.Choices[0].Message.Content
			t.Logf("%s %s", answer, out.Usage)
			if json.Unmarshal([]byte(answer), &result) != nil || strings.TrimSpace(result["1"]) == "" {
				t.Fatal("missing translation")
			}
		})
	}
}

func TestReasoningProviderRequests(t *testing.T) {
	for _, tc := range []struct{ provider, model, value, wire, mode string }{
		{"openai", "gpt-6-luna", "none", "none", ""},
		{"openai", "gpt-6-luna", "high", "high", ""},
		{"openai", "gpt-6-luna", "default", "", ""},
		{"opencode-go", "deepseek-v4.1-flash", "none", "", "disabled"},
		{"opencode-go", "deepseek-v4.1-flash", "max", "max", "enabled"},
		{"opencode-go", "glm-5.3", "low", "low", ""},
		{"gemini", "gemini-3.1-flash-lite", "high", "high", ""},
	} {
		t.Run(tc.model+"-"+tc.value, func(t *testing.T) {
			m := &Manager{root: t.TempDir()}
			if err := m.saveProvider(providerInput{Provider: tc.provider, Model: tc.model, Key: "test-secret", Endpoint: Endpoint{Reasoning: tc.value}}); err != nil {
				t.Fatal(err)
			}
			c, _, err := m.relayServer(tc.provider)
			if err != nil {
				t.Fatal(err)
			}
			mockProviderHTTP(t, func(r *http.Request) (int, string) {
				var body map[string]any
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Fatal(err)
				}
				wire, _ := body["reasoning_effort"].(string)
				thinking, _ := body["thinking"].(map[string]any)
				mode, _ := thinking["type"].(string)
				if wire != tc.wire || mode != tc.mode {
					t.Fatal(wire, mode)
				}
				if tc.provider == "openai" && (body["max_tokens"] != nil || body["max_completion_tokens"] == nil || body["temperature"] != nil) {
					t.Fatal("incorrect OpenAI token or sampling fields")
				}
				return 200, `{"choices":[{"message":{"content":"{}"}}]}`
			})
			if _, _, err := c.chat(context.Background(), tc.provider, c.Key, c.Model, []byte(providerTestPayload)); err != nil {
				t.Fatal(err)
			}
		})
	}
}
