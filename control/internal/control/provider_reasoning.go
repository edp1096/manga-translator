package control

import (
	"errors"
	"path/filepath"
	"slices"
	"strings"
)

// Prefer off where available. Gemini otherwise uses its lowest level.
// "default" is an explicit choice: leave the server's controls untouched.
type effortRule struct {
	Prefixes []string `json:"prefixes"`
	Levels   []string `json:"levels"`
}

var gptEfforts = []effortRule{
	{[]string{"gpt-5-pro", "o1-pro"}, []string{"high"}},
	{[]string{"gpt-5.1-codex-max"}, []string{"low", "medium", "high", "xhigh"}},
	{[]string{"gpt-5.1-codex", "gpt-5-codex", "o1", "o3", "o4"}, []string{"low", "medium", "high"}},
	{[]string{"gpt-5.1"}, []string{"none", "low", "medium", "high"}},
	{[]string{"gpt-5.2-pro", "gpt-5.4-pro", "gpt-5.5-pro"}, []string{"medium", "high", "xhigh"}},
	{[]string{"gpt-5.", "gpt-6"}, []string{"none", "low", "medium", "high", "xhigh"}},
	{[]string{"gpt-5"}, []string{"minimal", "low", "medium", "high"}},
}

var effortRules = map[string][]effortRule{
	"oai":    {{[]string{""}, []string{"none", "minimal", "low", "medium", "high", "xhigh", "max"}}},
	"local":  {{[]string{"gemma"}, []string{"none", "minimal", "low", "medium", "high"}}},
	"openai": gptEfforts,
	"opencode-go": append([]effortRule{
		{[]string{"deepseek-v4-pro"}, []string{"none", "high", "max"}},
		{[]string{"deepseek-v4"}, []string{"none", "low", "high", "max"}},
		{[]string{"deepseek-"}, []string{"none", "high"}},
		{[]string{"glm-5.3", "glm-5.4", "kimi-k3.1-pro"}, []string{"low", "high", "max"}},
		{[]string{"kimi-k3"}, []string{"max"}},
		{[]string{"hy4"}, []string{"none", "high"}},
		{[]string{"minimax-m3.1-flash", "minimax-m4", "step-5", "beam-contributor"}, []string{"low", "medium", "high", "xhigh", "max"}},
	}, gptEfforts...),
	"gemini": {
		{[]string{"gemini-2.5-flash"}, []string{"none", "low", "medium", "high"}},
		{[]string{"gemini-2.5-pro"}, []string{"low", "medium", "high"}},
		{[]string{"gemini-3-pro"}, []string{"low", "high"}},
		{[]string{"gemini-3.1-pro"}, []string{"low", "medium", "high"}},
		{[]string{"gemini-helium"}, []string{"minimal", "low", "medium", "high", "xhigh"}},
		{[]string{"gemini-4-hydrogen", "gemini-4-neon"}, []string{"low", "medium", "high", "xhigh"}},
		{[]string{"gemini-4"}, []string{"low", "medium", "high"}},
		{[]string{"gemini-3"}, []string{"minimal", "low", "medium", "high"}},
	},
}

func effortFor(provider, model, choice string) (string, error) {
	if choice == "default" {
		return choice, nil
	}
	model = strings.TrimPrefix(strings.ToLower(strings.TrimSpace(model)), "models/")
	for _, rule := range effortRules[provider] {
		for _, prefix := range rule.Prefixes {
			if !strings.HasPrefix(model, prefix) {
				continue
			}
			if choice == "" {
				if rule.Levels[0] != "none" && provider != "gemini" {
					return "default", nil
				}
				return rule.Levels[0], nil
			}
			if slices.Contains(rule.Levels, choice) {
				return choice, nil
			}
			return "", errors.New("선택한 모델에서 지원하지 않는 리즈닝 단계입니다")
		}
	}
	if choice != "" {
		return "", errors.New("이 모델은 리즈닝 설정을 지원하지 않습니다")
	}
	return "default", nil
}

func applyEffort(chat map[string]any, provider, model, choice string) error {
	effort, err := effortFor(provider, model, choice)
	if err != nil {
		return err
	}
	delete(chat, "reasoning_effort")
	delete(chat, "thinking")
	if effort == "default" {
		return nil
	}
	model = strings.ToLower(strings.TrimSpace(model))
	if provider == "opencode-go" && strings.HasPrefix(model, "deepseek-") {
		mode := "enabled"
		if effort == "none" {
			mode = "disabled"
		}
		chat["thinking"] = map[string]string{"type": mode}
		if mode == "enabled" && strings.HasPrefix(model, "deepseek-v4") {
			chat["reasoning_effort"] = effort
		}
	} else {
		chat["reasoning_effort"] = effort
	}
	// Reserve space for reasoning in the same completion as the translation.
	if effort != "none" {
		extra := map[string]float64{"minimal": 256, "low": 512, "medium": 1024, "high": 2048, "xhigh": 4096, "max": 8192}[effort]
		if provider == "gemini" {
			extra = max(extra, 2048)
		}
		for _, field := range []string{"max_completion_tokens", "max_tokens"} {
			if n, ok := chat[field].(float64); ok && n > 0 {
				chat[field] = n + extra
				break
			}
		}
	}
	return nil
}

var gemmaBudgets = map[string]int{"minimal": 64, "low": 128, "medium": 256, "high": 512}

func localGemma(s Settings) bool {
	return !externalProvider(s) && strings.HasPrefix(s.Model, "gemma")
}

func localThinkingTokens(s Settings) int {
	if !localGemma(s) {
		return 0
	}
	return gemmaBudgets[s.LocalReasoning]
}

func localReasoningArgs(s Settings) []string {
	if localGemma(s) {
		// A startup override would take precedence over per-request thinking flags.
		return []string{"--reasoning", "auto", "--n-predict", "2560"}
	}
	return []string{"--reasoning", "off", "--reasoning-budget", "0", "--n-predict", "2048"}
}

func (m *Manager) applyLocalReasoning(body map[string]any, limit int) {
	m.mu.Lock()
	s := m.settings
	m.mu.Unlock()
	if !localGemma(s) || s.LocalReasoning == "default" {
		return
	}
	budget := localThinkingTokens(s)
	body["chat_template_kwargs"] = map[string]bool{"enable_thinking": budget > 0}
	body["reasoning_budget_tokens"] = budget
	body["max_tokens"] = limit + budget
}

// The caller identifies the active profile but cannot change its server or credentials.
type effortUpdate struct {
	Provider  string `json:"provider"`
	Model     string `json:"model"`
	ServerID  string `json:"serverID"`
	Reasoning string `json:"reasoning"`
}

func (m *Manager) saveEffort(in effortUpdate) error {
	m.providerMu.Lock()
	defer m.providerMu.Unlock()
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.busy || m.updatePending || m.phase == "stopping" || m.phase == "starting" {
		return errors.New("API 상태가 바뀌는 중입니다. 잠시 뒤 다시 시도하세요")
	}
	s := m.settings
	id := s.Provider
	if id == "" {
		id = "local"
	}
	stale := errors.New("사용 중인 번역 서비스 또는 모델이 변경됐습니다. 설정을 다시 확인하세요")
	if in.Provider != id || in.Model == "" || in.Reasoning == "" || id != "oai" && in.ServerID != "" {
		return stale
	}
	if _, err := effortFor(id, in.Model, in.Reasoning); err != nil {
		return err
	}
	if id == "local" {
		if !localGemma(s) || s.Model != in.Model {
			return stale
		}
		s.LocalReasoning = in.Reasoning
		if err := writeJSON(filepath.Join(m.root, "config", "control.json"), s); err != nil {
			return errors.New("리즈닝 설정을 저장하지 못했습니다")
		}
		m.settings = s
		return nil
	}
	var profiles map[string]providerSecret
	if err := m.readProvider("translation-keys", &profiles); err != nil {
		return err
	}
	cfg := profiles[id]
	active, err := cfg.resolveActive(id)
	if err != nil || active.Model != in.Model {
		return stale
	}
	if id == "oai" {
		if in.ServerID == "" || cfg.Selected != in.ServerID {
			return stale
		}
		active.Reasoning = in.Reasoning
		cfg.Servers[in.ServerID] = active
	} else {
		cfg.Reasoning = in.Reasoning
	}
	profiles[id] = cfg
	if err := writeJSON(m.providerFile("translation-keys"), profiles); err != nil {
		return errors.New("리즈닝 설정을 저장하지 못했습니다")
	}
	return nil
}
