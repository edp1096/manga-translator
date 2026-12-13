package control

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestProviderSettingsSwitchAndClear(t *testing.T) {
	m := &Manager{root: t.TempDir()}
	save := func(in providerInput, want string) TranslationView {
		t.Helper()
		if err := m.saveProvider(in); err != nil {
			t.Fatal(err)
		}
		config, err := os.ReadFile(filepath.Join(m.root, "config", "control.json"))
		if err != nil {
			t.Fatal(err)
		}
		var saved Settings
		if err := json.Unmarshal(config, &saved); err != nil {
			t.Fatal(err)
		}
		view := m.translationView(saved)
		if saved.Provider != m.settings.Provider || view.Provider != want {
			t.Fatalf("saved=%q active=%q view=%q, want %q", saved.Provider, m.settings.Provider, view.Provider, want)
		}
		public, err := json.Marshal(view)
		if err != nil {
			t.Fatal(err)
		}
		for _, key := range []string{"secret-openai", "secret-go", "secret-gemini"} {
			if bytes.Contains(config, []byte(key)) || bytes.Contains(public, []byte(key)) {
				t.Fatal("provider key exposed in config or view")
			}
		}
		return view
	}
	check := func(id, key, model string) {
		t.Helper()
		got, name, err := m.providerCredentials(id)
		if err != nil || got != key || name != model {
			t.Fatalf("wrong credentials for %s: model=%q err=%v", id, name, err)
		}
	}
	save(providerInput{Provider: "openai", Model: "gpt-5", Key: "secret-openai"}, "openai")
	save(providerInput{Provider: "opencode-go", Model: "deepseek-v4", Key: "secret-go"}, "opencode-go")
	save(providerInput{Provider: "gemini", Model: "gemini-3-flash-preview", Key: "secret-gemini"}, "gemini")
	view := save(providerInput{Provider: "local"}, "local")
	for _, id := range []string{"openai", "opencode-go", "gemini"} {
		if !view.Profiles[id].HasKey {
			t.Fatalf("missing saved key indicator for %s", id)
		}
	}
	save(providerInput{Provider: "openai", Model: "gpt-5-mini"}, "openai")
	check("openai", "secret-openai", "gpt-5-mini")
	check("gemini", "secret-gemini", "gemini-3-flash-preview")
	check("opencode-go", "secret-go", "deepseek-v4")
	view = save(providerInput{Provider: "openai", ClearKey: true}, "local")
	if key, _, err := m.providerCredentials("openai"); err == nil || key != "" || view.Profiles["openai"].HasKey {
		t.Fatal("cleared key still available")
	}
	check("opencode-go", "secret-go", "deepseek-v4")
}

func TestProviderSettingsBlockedWhileLive(t *testing.T) {
	for name, live := range map[string]func(*Manager){
		"busy":    func(m *Manager) { m.busy = true },
		"running": func(m *Manager) { m.phase = "running" },
		"process": func(m *Manager) { m.processes = map[string]*managedProcess{"api": {}} },
	} {
		t.Run(name, func(t *testing.T) {
			m := &Manager{root: t.TempDir()}
			in := providerInput{Provider: "openai", Model: "gpt-5", Key: "original"}
			if err := m.saveProvider(in); err != nil {
				t.Fatal(err)
			}
			live(m)
			for _, change := range []providerInput{{Provider: "local"}, {Provider: "openai", ClearKey: true}, {Provider: "openai", Model: in.Model, Key: "replacement"}} {
				if err := m.saveProvider(change); err == nil {
					t.Fatal("accepted live change")
				}
				key, model, err := m.providerCredentials(in.Provider)
				if err != nil || key != in.Key || model != in.Model || m.settings.Provider != in.Provider {
					t.Fatal("blocked change altered provider settings")
				}
			}
		})
	}
}

func TestProviderCheckRedactionAndUsage(t *testing.T) {
	m := &Manager{root: t.TempDir()}
	if err := m.saveProvider(providerInput{Provider: "openai", Model: "gpt-5", Key: "test-secret"}); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	m.translationRoutes(mux)
	fail := false
	mockProviderHTTP(t, func(*http.Request) (int, string) {
		if fail {
			return 401, `{"error":"invalid key test-secret"}`
		}
		return 200, `{"choices":[{"message":{"content":"{\"1\":\"안녕하세요\"}"}}],"usage":{"prompt_tokens":12,"completion_tokens":3}}`
	})
	for _, want := range []int{200, 200, 400} {
		fail = want == 400
		r := httptest.NewRequest(http.MethodPost, "/api/translation/check", strings.NewReader(`{"provider":"openai","model":"gpt-5"}`))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if strings.Contains(w.Body.String(), "test-secret") {
			t.Fatal("check response exposed key")
		}
		if w.Code != want {
			t.Fatalf("check status=%d, want %d", w.Code, want)
		}
	}
	m.recordProviderUsage("opencode-go", []byte(`{"usage":{"prompt_tokens":5,"completion_tokens":7}}`))
	m.recordProviderUsage("openai", []byte(`broken`))
	reopened := &Manager{root: m.root}
	profiles := reopened.translationView(m.settings).Profiles
	for id, want := range map[string]providerUsage{
		"openai":      {Requests: 2, Input: 24, Output: 6},
		"opencode-go": {Requests: 1, Input: 5, Output: 7},
	} {
		if got := profiles[id].providerUsage; got != want {
			t.Errorf("%s usage=%+v, want %+v", id, got, want)
		}
	}
}

func TestProviderSaveRollback(t *testing.T) {
	m := &Manager{root: t.TempDir()}
	in := providerInput{Provider: "openai", Model: "gpt-4.1-mini", Key: "original"}
	if err := m.saveProvider(in); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(filepath.Join(m.root, "config"), filepath.Join(m.root, "old")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(m.root, "config"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	in.Key = "changed"
	if m.saveProvider(in) == nil {
		t.Fatal("expected write failure")
	}
	if key, _, e := m.providerCredentials("openai"); e != nil || key != "original" {
		t.Fatal("failed save changed credentials")
	}
}
