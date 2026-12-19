package control

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type TranslationView struct {
	EffortRules    map[string][]effortRule       `json:"effortRules"`
	LocalReasoning string                        `json:"localReasoning,omitempty"`
	LocalModel     string                        `json:"localModel,omitempty"`
	Servers        map[string]translationProfile `json:"servers,omitempty"`
	Selected       string                        `json:"selected,omitempty"`
	Provider       string                        `json:"provider"`
	Profiles       map[string]translationProfile `json:"profiles"`
}
type providerUsage struct {
	Requests uint64 `json:"requests"`
	Input    uint64 `json:"inputTokens"`
	Output   uint64 `json:"outputTokens"`
}
type translationProfile struct {
	Endpoint
	Model  string `json:"model"`
	HasKey bool   `json:"hasKey"`
	providerUsage
}
type providerSecret struct {
	Reasoning  string `json:"reasoning,omitempty"`
	Model, Key string
	Selected   string                  `json:",omitempty"`
	Servers    map[string]serverConfig `json:",omitempty"`
}
type providerInput struct {
	Endpoint
	ServerID             string
	DeleteServer         bool
	Provider, Model, Key string
	ClearKey             bool
}

var validTranslationModel = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9:_.+/-]{0,255}$`)

func (m *Manager) providerFile(name string) string {
	return filepath.Join(m.root, "data", name+".json")
}
func (m *Manager) readProvider(name string, dst any) error {
	path, err := safeDestination(m.root, "data/"+name+".json")
	if err != nil {
		return err
	}
	b, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil || json.Unmarshal(b, dst) != nil {
		return errors.New("번역 서비스 설정을 읽지 못했습니다")
	}
	return nil
}
func (m *Manager) translationView(s Settings) TranslationView {
	m.providerMu.Lock()
	defer m.providerMu.Unlock()
	v := TranslationView{EffortRules: effortRules, LocalModel: s.Model, LocalReasoning: s.LocalReasoning, Provider: s.Provider, Profiles: map[string]translationProfile{}}
	if v.Provider == "" {
		v.Provider = "local"
	}
	secrets := map[string]providerSecret{}
	usage := map[string]providerUsage{}
	_ = m.readProvider("translation-keys", &secrets)
	_ = m.readProvider("translation-usage", &usage)
	for _, id := range []string{"openai", "opencode-go", "gemini"} {
		cfg := secrets[id]
		v.Profiles[id] = translationProfile{Endpoint: Endpoint{Reasoning: cfg.Reasoning}, Model: cfg.Model, HasKey: cfg.Key != "", providerUsage: usage[id]}
	}
	cfg := secrets["oai"]
	v.Selected = cfg.Selected
	v.Servers = make(map[string]translationProfile)
	for id, server := range cfg.Servers {
		view := translationProfile{Endpoint: server.Endpoint, Model: server.Model, HasKey: server.Key != "", providerUsage: usage["oai/"+id]}
		v.Servers[id] = view
		if id == cfg.Selected {
			v.Profiles["oai"] = view
		}
	}
	return v
}
func (m *Manager) providerCredentials(provider string) (string, string, error) {
	m.providerMu.Lock()
	defer m.providerMu.Unlock()
	return m.providerCredentialsLocked(provider)
}
func (m *Manager) providerCredentialsLocked(provider string) (string, string, error) {
	profiles := map[string]providerSecret{}
	if err := m.readProvider("translation-keys", &profiles); err != nil {
		return "", "", err
	}
	c, err := profiles[provider].resolveActive(provider)
	return c.Key, c.Model, err
}
func (cfg providerSecret) resolveActive(provider string) (serverConfig, error) {
	if provider == "oai" {
		return cfg.activeServer()
	}
	if cfg.Key == "" || !validTranslationModel.MatchString(cfg.Model) {
		return serverConfig{Model: cfg.Model}, errors.New("설치관리에서 번역 서비스의 모델과 API 키를 설정하세요")
	}
	return serverConfig{Endpoint: Endpoint{Reasoning: cfg.Reasoning}, Key: cfg.Key, Model: cfg.Model}, nil
}
func (m *Manager) recordProviderUsage(id string, response []byte) {
	var res struct {
		Usage struct {
			Input  uint64 `json:"prompt_tokens"`
			Output uint64 `json:"completion_tokens"`
		}
	}
	if json.Unmarshal(response, &res) != nil {
		return
	}
	m.providerMu.Lock()
	defer m.providerMu.Unlock()
	data := map[string]providerUsage{}
	if m.readProvider("translation-usage", &data) != nil || data == nil {
		return
	}
	u := data[id]
	u.Requests++
	u.Input += res.Usage.Input
	u.Output += res.Usage.Output
	data[id] = u
	if writeJSON(m.providerFile("translation-usage"), data) != nil {
		m.logf("번역 사용량을 기록하지 못했습니다")
	}
}
func (m *Manager) saveProvider(in providerInput) error {
	m.providerMu.Lock()
	defer m.providerMu.Unlock()
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.busy || len(m.processes) > 0 || m.phase == "running" {
		return errors.New("API를 중지한 뒤 번역 서비스를 변경하세요")
	}
	s := m.settings
	id := in.Provider
	var rollback func() error
	if id == "local" {
		if in.Reasoning != "" {
			if _, err := effortFor(id, s.Model, in.Reasoning); err != nil {
				return err
			}
			s.LocalReasoning = in.Reasoning
		}
		s.Provider = ""
	} else {
		if !in.ClearKey && !in.DeleteServer {
			if _, err := effortFor(id, in.Model, in.Reasoning); err != nil {
				return err
			}
		}
		profiles := map[string]providerSecret{}
		if err := m.readProvider("translation-keys", &profiles); err != nil {
			return err
		}
		if profiles == nil {
			return errors.New("번역 서비스 설정 파일이 잘못되었습니다")
		}
		cfg, existed := profiles[id]
		previous := cfg
		rollback = func() error {
			if existed {
				profiles[id] = previous
			} else {
				delete(profiles, id)
			}
			return writeJSON(m.providerFile("translation-keys"), profiles)
		}
		if id == "oai" {
			cfg.Servers = maps.Clone(cfg.Servers)
			if err := cfg.changeServer(in, &s); err != nil {
				return err
			}
		} else if in.ClearKey {
			cfg.Key = ""
			if s.Provider == id {
				s.Provider = ""
			}
		} else {
			if in.Key != "" {
				cfg.Key = in.Key
			}
			if cfg.Key == "" || cfg.Key == in.Model || !validTranslationModel.MatchString(in.Model) {
				return errors.New("모델과 API 키를 입력하세요")
			}
			cfg.Model = in.Model
			cfg.Reasoning = in.Reasoning
			s.Provider = id
		}
		profiles[id] = cfg
		if err := writeJSON(m.providerFile("translation-keys"), profiles); err != nil {
			return errors.New("번역 서비스 설정을 저장하지 못했습니다")
		}
	}
	if !externalProvider(s) && s.PageOCR == "tensorrt" && s.LLMExecution != "cuda" {
		s.PageOCR = ""
		s.Profile = "custom"
	}
	if err := writeJSON(filepath.Join(m.root, "config", "control.json"), s); err != nil {
		if rollback != nil && rollback() != nil {
			return errors.New("번역 서비스 설정 복구에 실패했습니다. 저장된 키를 확인하세요")
		}
		return err
	}
	m.settings = s
	m.phase = "idle"
	m.lastError = ""
	return nil
}

const providerProbe = `{"messages":[{"role":"system","content":"Translate Japanese to Korean. Reply as a JSON object with key 1."},{"role":"user","content":"こんにちは"}],"max_tokens":256,"response_format":{"type":"json_schema","json_schema":{"name":"translation_test","strict":true,"schema":{"type":"object","properties":{"1":{"type":"string"}},"required":["1"],"additionalProperties":false}}}}`

func (m *Manager) translationRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/translation/reasoning", func(w http.ResponseWriter, r *http.Request) {
		var in effortUpdate
		if !decode(w, r, &in) {
			return
		}
		action(w, m.saveEffort(in))
	})
	mux.HandleFunc("POST /api/translation/{operation}", func(w http.ResponseWriter, r *http.Request) {
		var in providerInput
		if !decode(w, r, &in) {
			return
		}
		op := r.PathValue("operation")
		fail := func(msg string) { respond(w, map[string]string{"error": msg}, 400) }
		in.Key = strings.TrimSpace(in.Key)
		in.Model = strings.TrimSpace(in.Model)
		if (!externalProvider(Settings{Provider: in.Provider}) && !(in.Provider == "local" && op == "save")) || strings.ContainsAny(in.Key, "\r\n") || len(in.Key) > 4096 || in.ClearKey && (in.Key != "" || op != "save") {
			fail("잘못된 번역 서비스 설정입니다")
			return
		}
		if in.DeleteServer && (in.Provider != "oai" || op != "save" || in.ClearKey) {
			fail("잘못된 서버 삭제 요청입니다")
			return
		}
		if op == "save" {
			action(w, m.saveProvider(in))
			return
		}
		target := Endpoint{Reasoning: in.Reasoning}
		usageID := in.Provider
		if in.Provider == "oai" {
			cfg, err := m.previewServer(in)
			if err != nil {
				fail(err.Error())
				return
			}
			target = cfg.Endpoint
			in.Key = cfg.Key
			if in.ServerID != "" {
				usageID = "oai/" + in.ServerID
			}
		} else if in.Key == "" {
			in.Key, _, _ = m.providerCredentials(in.Provider)
		}
		if in.Provider != "oai" && in.Key == "" {
			fail("API 키를 입력하세요")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
		defer cancel()
		switch op {
		case "models":
			models, err := target.models(ctx, in.Provider, in.Key)
			if err != nil {
				fail("모델 목록 조회 실패 · " + err.Error())
				return
			}
			respond(w, map[string]any{"models": models}, 200)
		case "check":
			if !validTranslationModel.MatchString(in.Model) {
				fail("모델을 선택하세요")
				return
			}
			if _, err := effortFor(in.Provider, in.Model, in.Reasoning); err != nil {
				fail(err.Error())
				return
			}
			data, status, err := target.chat(ctx, in.Provider, in.Key, in.Model, []byte(providerProbe))
			if err != nil {
				fail(fmt.Sprintf("연결 확인 실패 · HTTP %d · 모델 지원 여부와 인증, 사용 한도를 확인하세요", status))
				return
			}
			m.recordProviderUsage(usageID, data)
			var result struct {
				Choices []struct{ Message struct{ Content string } }
			}
			var answer map[string]string
			if json.Unmarshal(data, &result) != nil || len(result.Choices) == 0 || json.Unmarshal([]byte(result.Choices[0].Message.Content), &answer) != nil || strings.TrimSpace(answer["1"]) == "" {
				fail("번역 응답 형식이 올바르지 않습니다. 다른 모델을 선택하세요")
				return
			}
			respond(w, map[string]bool{"ok": true}, 200)
		default:
			http.NotFound(w, r)
		}
	})
}
