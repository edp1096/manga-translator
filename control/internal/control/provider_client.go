package control

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"
)

const providerBodyLimit = 8 << 20

var providerSession, _ = randomSecret()

var providerHTTP = &http.Client{
	Timeout: 290 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

func (target Endpoint) request(ctx context.Context, provider, key string, payload []byte) ([]byte, int, error) {
	var base string
	switch provider {
	case "oai":
		var err error
		base, err = normalizeBase(target.BaseURL)
		if err != nil {
			return nil, 400, err
		}
	case "openai":
		base = "https://api.openai.com/v1"
	case "gemini":
		base = "https://generativelanguage.googleapis.com/v1beta/openai"
	case "opencode-go":
		base = "https://opencode.ai/inference/go/v1"
		if payload != nil {
			base = "https://opencode.ai/inference/go/openai/v1"
		}
	default:
		return nil, 400, errors.New("unsupported translation provider")
	}
	key = strings.TrimSpace(key)
	if key == "" && provider != "oai" || strings.ContainsAny(key, "\r\n") {
		return nil, 400, errors.New("invalid provider API key")
	}
	method, path := http.MethodGet, "/models"
	if payload != nil {
		if len(payload) > providerBodyLimit {
			return nil, 413, errors.New("translation request too large")
		}
		method, path = http.MethodPost, "/chat/completions"
	}
	req, err := http.NewRequestWithContext(ctx, method, base+path, bytes.NewReader(payload))
	if err != nil {
		return nil, 400, errors.New("invalid provider request")
	}
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	req.Header.Set("User-Agent", "manga-translator")
	if provider == "opencode-go" {
		req.Header.Set("x-opencode-session", providerSession)
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := providerHTTP.Do(req)
	if err != nil {
		return nil, 502, errors.New("translation provider connection failed")
	}
	defer resp.Body.Close()
	// Upstream errors may echo credentials or source text.
	if resp.StatusCode != http.StatusOK {
		status := resp.StatusCode
		if status < 400 || status > 599 {
			status = 502
		}
		return nil, status, fmt.Errorf("translation provider returned HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, providerBodyLimit+1))
	if err != nil || len(body) > providerBodyLimit || !json.Valid(body) {
		return nil, 502, errors.New("invalid translation provider response")
	}
	return body, 200, nil
}

func providerModels(ctx context.Context, provider, key string) ([]string, error) {
	return Endpoint{}.models(ctx, provider, key)
}
func (target Endpoint) models(ctx context.Context, provider, key string) ([]string, error) {
	body, _, err := target.request(ctx, provider, key, nil)
	if err != nil {
		return nil, err
	}
	var result struct {
		Data []struct {
			ID  string                     `json:"id"`
			API map[string]json.RawMessage `json:"api"`
		} `json:"data"`
		Error json.RawMessage `json:"error"`
	}
	if json.Unmarshal(body, &result) != nil || result.Data == nil || len(result.Error) > 0 && string(result.Error) != "null" {
		return nil, errors.New("invalid provider model list")
	}
	models := make([]string, 0, len(result.Data))
	seen := make(map[string]bool)
	for _, item := range result.Data {
		id := strings.TrimSpace(item.ID)
		if provider == "gemini" {
			id = strings.TrimPrefix(id, "models/")
			if !geminiTextModel(id) {
				continue
			}
		}
		if provider == "openai" && !translationCandidate(item.ID) {
			continue
		}
		if provider == "opencode-go" && len(item.API) > 0 && item.API["chat-completions"] == nil {
			continue
		}
		if id != "" && !seen[id] && (provider != "oai" || validTranslationModel.MatchString(id)) {
			seen[id] = true
			models = append(models, id)
		}
	}
	sort.Strings(models)
	return models, nil
}

// The OpenAI catalog also includes non-text and Responses-only models.
// Unknown IDs remain usable via manual entry and the structured response probe.
func translationCandidate(model string) bool {
	id := strings.ToLower(model)
	for _, family := range []string{"embedding", "moderation", "whisper", "realtime", "audio", "transcribe", "tts", "image", "dall-e", "sora", "codex", "deep-research", "search-preview", "computer-use", "instruct"} {
		if strings.Contains(id, family) {
			return false
		}
	}
	return strings.HasPrefix(id, "gpt-") || strings.HasPrefix(id, "o1") || strings.HasPrefix(id, "o3") || strings.HasPrefix(id, "o4") || strings.HasPrefix(id, "ft:")
}

func providerChat(ctx context.Context, provider, key, model string, payload []byte) ([]byte, int, error) {
	return Endpoint{}.chat(ctx, provider, key, model, payload)
}
func (target Endpoint) chat(ctx context.Context, provider, key, model string, payload []byte) ([]byte, int, error) {
	if len(payload) > providerBodyLimit {
		return nil, 413, errors.New("translation request too large")
	}
	model = strings.TrimSpace(model)
	var chat map[string]any
	if model == "" || len(model) > 256 || json.Unmarshal(payload, &chat) != nil || chat == nil {
		return nil, 400, errors.New("invalid translation request")
	}
	messages, _ := chat["messages"].([]any)
	if len(messages) == 0 {
		return nil, 400, errors.New("missing translation messages")
	}
	chat["model"], chat["stream"] = model, false
	if err := applyEffort(chat, provider, model, target.Reasoning); err != nil {
		return nil, 400, err
	}
	if provider == "openai" && (strings.HasPrefix(model, "gpt-5") || strings.HasPrefix(model, "gpt-6") ||
		strings.HasPrefix(model, "o1") || strings.HasPrefix(model, "o3") || strings.HasPrefix(model, "o4")) {
		if budget, ok := chat["max_tokens"]; ok && chat["max_completion_tokens"] == nil {
			chat["max_completion_tokens"] = budget
		}
		delete(chat, "max_tokens")
		delete(chat, "temperature")
		delete(chat, "top_p")
	}
	if provider == "opencode-go" && strings.HasPrefix(model, "deepseek-") || provider == "oai" && target.Format != "schema" {
		// JSON mode needs the shape in the prompt instead of a strict schema.
		format, _ := chat["response_format"].(map[string]any)
		if format["type"] == "json_schema" {
			definition := format["json_schema"]
			// The name and strict flag describe the transport, not the expected answer.
			if wrapper, ok := definition.(map[string]any); provider == "oai" && ok && wrapper["schema"] != nil {
				definition = wrapper["schema"]
			}
			schema, _ := json.Marshal(definition)
			instruction := "Return only a JSON object matching this JSON schema: " + string(schema)
			if provider == "oai" {
				instruction += "\nReturn the data only. Do not copy the schema or its metadata into the answer."
				if obj, ok := definition.(map[string]any); ok && obj["type"] == "object" && obj["additionalProperties"] == false {
					fields, _ := obj["properties"].(map[string]any)
					required, _ := obj["required"].([]any)
					simple := len(fields) > 0 && len(fields) == len(required) && len(obj) == 4
					for _, field := range fields {
						f, _ := field.(map[string]any)
						if len(f) != 1 || f["type"] != "string" {
							simple = false
							break
						}
					}
					if simple {
						keys, _ := json.Marshal(required)
						instruction = "Output schema: return only one JSON object with exactly these keys: " + string(keys) + ". Each value must be a string. Do not include metadata."
					}
				}
			}
			if first, ok := messages[0].(map[string]any); ok && first["role"] == "system" {
				content, _ := first["content"].(string)
				first["content"] = content + "\n" + instruction
			} else {
				chat["messages"] = append([]any{map[string]string{"role": "system", "content": instruction}}, messages...)
			}
			chat["response_format"] = map[string]string{"type": "json_object"}
		}
	}
	if provider == "oai" && target.Format == "prompt" {
		delete(chat, "response_format")
	}
	if provider == "gemini" {
		prepareGeminiChat(chat, strings.TrimPrefix(model, "models/"))
	}
	data, err := json.Marshal(chat)
	if err != nil {
		return nil, 400, errors.New("invalid translation payload")
	}
	body, status, err := target.request(ctx, provider, key, data)
	if err != nil {
		return nil, status, err
	}
	var reply struct {
		Choices []json.RawMessage `json:"choices"`
		Error   json.RawMessage   `json:"error"`
	}
	if json.Unmarshal(body, &reply) != nil || len(reply.Choices) == 0 || len(reply.Error) > 0 && string(reply.Error) != "null" {
		return nil, 502, errors.New("invalid provider chat response")
	}
	if provider == "gemini" {
		var choice struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		}
		if json.Unmarshal(reply.Choices[0], &choice) != nil || strings.TrimSpace(choice.Message.Content) == "" {
			return nil, 502, errors.New("Gemini returned no translation text")
		}
	}
	return body, status, nil
}

func geminiTextModel(id string) bool {
	if !strings.HasPrefix(id, "gemini-") {
		return false
	}
	for _, part := range strings.Split(id, "-") {
		switch part {
		case "image", "embedding", "audio", "tts", "live", "robotics", "computer":
			return false
		}
	}
	return true
}

func prepareGeminiChat(chat map[string]any, model string) {
	chat["model"] = model
	format, _ := chat["response_format"].(map[string]any)
	schema, _ := format["json_schema"].(map[string]any)
	stripGeminiPatterns(schema["schema"])
}

// Gemini's structured output subset does not include regex constraints.
// The native translator still verifies required names in returned values.
func stripGeminiPatterns(schema any) {
	node, ok := schema.(map[string]any)
	if !ok {
		return
	}
	delete(node, "pattern")
	properties, _ := node["properties"].(map[string]any)
	for _, property := range properties {
		stripGeminiPatterns(property)
	}
	stripGeminiPatterns(node["items"])
}
