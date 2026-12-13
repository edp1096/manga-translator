package control

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

type providerMockTransport func(*http.Request) (*http.Response, error)

func (f providerMockTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func mockProviderHTTP(t *testing.T, handle func(*http.Request) (int, string)) {
	t.Helper()
	old := providerHTTP
	client := *old
	client.Transport = providerMockTransport(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("Authorization") != "Bearer test-secret" {
			t.Fatal("missing bearer authorization")
		}
		status, body := handle(r)
		header := make(http.Header)
		if status == 307 {
			header.Set("Location", "https://example.invalid/redirect")
		}
		return &http.Response{StatusCode: status, Header: header, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	providerHTTP = &client
	t.Cleanup(func() { providerHTTP = old })
}

func TestProviderClientModels(t *testing.T) {
	mockProviderHTTP(t, func(r *http.Request) (int, string) {
		if r.Method != "GET" || r.URL.String() != "https://opencode.ai/inference/go/v1/models" {
			t.Fatal("unexpected models endpoint")
		}
		return 200, `{"data":[{"id":"z"},{"id":"a"},{"id":"z"}]}`
	})
	models, err := providerModels(context.Background(), "opencode-go", "test-secret")
	if err != nil || strings.Join(models, ",") != "a,z" {
		t.Fatalf("models=%v err=%v", models, err)
	}
}

const providerTestPayload = `{"model":"local","messages":[{"role":"system","content":"Translate"}],
	"temperature":0,"max_tokens":512,"stream":false,
	"response_format":{"type":"json_schema","json_schema":{"name":"manga_translation","strict":true,"schema":{"type":"object"}}}}`

func TestProviderClientChat(t *testing.T) {
	for _, model := range []string{"gpt-5", "gpt-6-mini", "deepseek-v4.1-flash"} {
		t.Run(model, func(t *testing.T) {
			provider, base := "openai", "https://api.openai.com/v1"
			if strings.HasPrefix(model, "deepseek") {
				provider, base = "opencode-go", "https://opencode.ai/inference/go/openai/v1"
			}
			const reply = `{"choices":[{"message":{"content":"{}"}}],"usage":{"completion_tokens":3}}`
			mockProviderHTTP(t, func(r *http.Request) (int, string) {
				var chat map[string]any
				if r.Method != "POST" || r.URL.String() != base+"/chat/completions" ||
					json.NewDecoder(r.Body).Decode(&chat) != nil || chat["model"] != model {
					t.Fatal("unexpected chat request")
				}
				format := chat["response_format"].(map[string]any)
				if provider == "openai" {
					if chat["temperature"] != nil || chat["max_tokens"] != nil || chat["max_completion_tokens"] != float64(512) ||
						format["json_schema"].(map[string]any)["strict"] != true {
						t.Fatal("incorrect OpenAI schema or sampling parameters")
					}
				} else {
					prompt := chat["messages"].([]any)[0].(map[string]any)["content"].(string)
					if format["type"] != "json_object" || !strings.Contains(prompt, "manga_translation") ||
						!strings.Contains(prompt, "Translate") || chat["thinking"].(map[string]any)["type"] != "disabled" {
						t.Fatal("incorrect DeepSeek JSON mode")
					}
				}
				return 200, reply
			})
			body, status, err := providerChat(context.Background(), provider, "test-secret", model, []byte(providerTestPayload))
			if err != nil || status != 200 || string(body) != reply {
				t.Fatalf("unexpected response: status=%d err=%v", status, err)
			}
		})
	}
}

func TestProviderClientRejectsUnsafeRequests(t *testing.T) {
	calls := 0
	status := 307
	mockProviderHTTP(t, func(r *http.Request) (int, string) {
		calls++
		if r.URL.Host != "api.openai.com" {
			t.Fatal("unexpected host")
		}
		return status, `{"error":{"message":"test-secret"}}`
	})
	ctx := context.Background()
	if _, err := providerModels(ctx, "https://example.invalid", "test-secret"); err == nil {
		t.Fatal("accepted arbitrary provider")
	}
	if _, code, _ := providerChat(ctx, "openai", "test-secret", "gpt-5", make([]byte, providerBodyLimit+1)); code != 413 {
		t.Fatal("accepted oversized request")
	}
	for _, code := range []int{307, 401, 200} {
		status = code
		body, _, err := providerChat(ctx, "openai", "test-secret", "gpt-5", []byte(providerTestPayload))
		if err == nil || body != nil || strings.Contains(err.Error(), "test-secret") {
			t.Fatal("unsafe upstream error handling")
		}
	}
	if calls != 3 {
		t.Fatalf("unexpected request count: %d", calls)
	}
}

func TestTranslationModelCategories(t *testing.T) {
	for _, id := range []string{"gpt-4.1-mini", "o3-mini", "gpt-6.3-astra"} {
		if !translationCandidate(id) {
			t.Errorf("missing %s", id)
		}
	}
	for _, id := range []string{"gpt-image-1", "text-embedding-3-small", "whisper-1", "gpt-realtime", "gpt-4o-audio-preview"} {
		if translationCandidate(id) {
			t.Errorf("unexpected %s", id)
		}
	}
}

func TestGeminiStructuredTranslation(t *testing.T) {
	const base = "https://generativelanguage.googleapis.com/v1beta/openai"
	const model = "gemini-3-flash-preview"
	const request = `{"messages":[{"role":"user","content":"こんにちは"}],"max_tokens":256,"response_format":{"type":"json_schema","json_schema":{"name":"manga_translation","strict":true,"schema":{"type":"object","required":["1"],"properties":{"1":{"type":"object","properties":{"translation":{"type":"string","pattern":"^[가-힣]+$"},"style":{"type":"string","enum":["dialogue","shout"]}}}},"additionalProperties":false}}}}`
	const response = `{"choices":[{"finish_reason":"stop","message":{"content":"{\"1\":{\"translation\":\"안녕하세요\",\"style\":\"dialogue\"}}"}}],"usage":{"prompt_tokens":85,"completion_tokens":21}}`
	mockProviderHTTP(t, func(r *http.Request) (int, string) {
		switch r.URL.String() {
		case base + "/models":
			return http.StatusOK, `{"data":[{"id":"models/gemini-3-flash-preview"},{"id":"gemini-3-flash-preview"},{"id":"gemini-3-pro-image-preview"},{"id":"gemini-embedding-001"}]}`
		case base + "/chat/completions":
			var chat map[string]any
			if r.Method != http.MethodPost || json.NewDecoder(r.Body).Decode(&chat) != nil || chat["model"] != model || chat["stream"] != false || chat["reasoning_effort"] != "minimal" || chat["max_tokens"] != float64(2304) {
				t.Fatalf("incorrect Gemini chat request: %v", chat)
			}
			schema := chat["response_format"].(map[string]any)["json_schema"].(map[string]any)["schema"]
			encoded, _ := json.Marshal(schema)
			if strings.Contains(string(encoded), `"pattern"`) || !strings.Contains(string(encoded), `"enum":["dialogue","shout"]`) {
				t.Fatalf("incorrect Gemini schema: %s", encoded)
			}
			return http.StatusOK, response
		default:
			t.Fatal("unexpected Gemini endpoint")
			return 0, ""
		}
	})
	models, err := providerModels(context.Background(), "gemini", "test-secret")
	if err != nil || len(models) != 1 || models[0] != model {
		t.Fatalf("unexpected Gemini list %v: %v", models, err)
	}
	body, status, err := providerChat(context.Background(), "gemini", "test-secret", "models/"+model, []byte(request))
	if err != nil || status != 200 || string(body) != response {
		t.Fatalf("Gemini chat failed: %d %v", status, err)
	}
}
