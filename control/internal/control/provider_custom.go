package control

import (
	"errors"
	"net/url"
	"strings"
)

// Endpoint contains only public fields. Credentials never enter TranslationView.
type Endpoint struct {
	Name    string `json:"name,omitempty"`
	BaseURL string `json:"baseURL,omitempty"`
	Format  string `json:"format,omitempty"`
}
type serverConfig struct {
	Endpoint
	Model, Key string
}

func normalizeBase(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 2048 || u.Hostname() == "" || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil || strings.ContainsAny(raw, "?#\\ \r\n\t") {
		return "", errors.New("HTTP 또는 HTTPS 기본 주소를 입력하세요. 인증 정보와 쿼리는 제외하세요")
	}
	base := strings.TrimRight(u.String(), "/")
	for _, suffix := range []string{"/chat/completions", "/models"} {
		if strings.HasSuffix(base, suffix) {
			base = strings.TrimRight(strings.TrimSuffix(base, suffix), "/")
			break
		}
	}
	return base, nil
}

func (p providerSecret) activeServer() (serverConfig, error) {
	c, ok := p.Servers[p.Selected]
	if !ok || !validTranslationModel.MatchString(c.Model) {
		return serverConfig{}, errors.New("OAI 호환 서버와 모델을 설정하세요")
	}
	_, err := normalizeBase(c.BaseURL)
	return c, err
}
func (p providerSecret) resolveServer(in providerInput) (serverConfig, error) {
	base, err := normalizeBase(in.BaseURL)
	if err != nil {
		return serverConfig{}, err
	}
	old, ok := p.Servers[in.ServerID]
	if in.ServerID != "" && !ok {
		return serverConfig{}, errors.New("저장한 서버를 찾지 못했습니다")
	}
	c := serverConfig{Endpoint: in.Endpoint, Key: in.Key, Model: in.Model}
	c.BaseURL = base
	c.Name = strings.TrimSpace(c.Name)
	if c.Name == "" {
		u, _ := url.Parse(base)
		c.Name = u.Host
	}
	if len(c.Name) > 160 || strings.ContainsAny(c.Name, "\r\n") {
		return serverConfig{}, errors.New("서버 이름을 확인하세요")
	}
	switch c.Format {
	case "":
		c.Format = "json"
	case "schema", "json", "prompt":
	default:
		return serverConfig{}, errors.New("응답 형식을 확인하세요")
	}
	// A saved credential is bound to the full base URL, including its path.
	if c.Key == "" && base == old.BaseURL {
		c.Key = old.Key
	}
	if c.Key != "" && (c.Name == c.Key || c.Model == c.Key || strings.Contains(base, c.Key) && len(c.Key) > 8) {
		return serverConfig{}, errors.New("키는 API 키 입력란에만 입력하세요")
	}
	return c, nil
}
func (p *providerSecret) changeServer(in providerInput, s *Settings) error {
	id := in.ServerID
	if in.DeleteServer || in.ClearKey {
		c, ok := p.Servers[id]
		if !ok {
			return errors.New("저장한 서버를 찾지 못했습니다")
		}
		if in.DeleteServer {
			delete(p.Servers, id)
			if p.Selected == id {
				p.Selected = ""
				if s.Provider == "oai" {
					s.Provider = ""
				}
			}
		} else {
			c.Key = ""
			p.Servers[id] = c
		}
		return nil
	}
	c, err := p.resolveServer(in)
	if err != nil {
		return err
	}
	if !validTranslationModel.MatchString(c.Model) {
		return errors.New("모델 ID를 확인하세요")
	}
	for k, other := range p.Servers {
		if k != id && strings.EqualFold(c.Name, other.Name) {
			return errors.New("이미 사용 중인 서버 이름입니다")
		}
	}
	if id == "" {
		id, err = randomSecret()
		if err != nil {
			return err
		}
	}
	if p.Servers == nil {
		p.Servers = map[string]serverConfig{}
	}
	p.Servers[id] = c
	p.Selected = id
	s.Provider = "oai"
	return nil
}
func (m *Manager) previewServer(in providerInput) (serverConfig, error) {
	m.providerMu.Lock()
	defer m.providerMu.Unlock()
	var p map[string]providerSecret
	if err := m.readProvider("translation-keys", &p); err != nil {
		return serverConfig{}, err
	}
	return p["oai"].resolveServer(in)
}
func (m *Manager) relayServer(provider string) (serverConfig, string, error) {
	if provider != "oai" {
		key, model, err := m.providerCredentials(provider)
		return serverConfig{Key: key, Model: model}, provider, err
	}
	m.providerMu.Lock()
	defer m.providerMu.Unlock()
	var p map[string]providerSecret
	if err := m.readProvider("translation-keys", &p); err != nil {
		return serverConfig{}, "", err
	}
	cfg := p["oai"]
	c, err := cfg.activeServer()
	return c, "oai/" + cfg.Selected, err
}
