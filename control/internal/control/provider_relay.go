package control

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Lifecycle operations must not hold the credentials lock while draining requests.
var relayLifecycle sync.Mutex

type translationRelay struct {
	server *http.Server
	cancel context.CancelFunc
}

func (m *Manager) startTranslationRelay(s Settings) error {
	relayLifecycle.Lock()
	defer relayLifecycle.Unlock()
	if !externalProvider(s) || m.relay != nil {
		return errors.New("invalid translation relay state")
	}
	raw, err := os.ReadFile(filepath.Join(m.root, "data", "api-key"))
	if err != nil || strings.TrimSpace(string(raw)) == "" {
		return errors.New("missing local translation key")
	}
	if _, _, err := m.providerCredentials(s.Provider); err != nil {
		return errors.New("translation provider unavailable")
	}
	ln, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", LLMPort))
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(context.Background())
	server := &http.Server{
		Handler:           m.translationHandler(s.Provider, strings.TrimSpace(string(raw))),
		BaseContext:       func(net.Listener) context.Context { return ctx },
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		IdleTimeout:       time.Minute,
		ErrorLog:          log.New(io.Discard, "", 0),
	}
	m.relay = &translationRelay{server: server, cancel: cancel}
	go server.Serve(ln)
	return nil
}

func (m *Manager) stopTranslationRelay() {
	relayLifecycle.Lock()
	defer relayLifecycle.Unlock()
	r := m.relay
	if r == nil {
		return
	}
	r.cancel()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := r.server.Shutdown(ctx); err != nil {
		r.server.Close()
	}
	m.relay = nil
}

func (m *Manager) translationHandler(provider, token string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"status":"ok"}`)
	})
	mux.HandleFunc("POST /v1/chat/completions", func(w http.ResponseWriter, r *http.Request) {
		if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<20))
		if err != nil {
			w.WriteHeader(http.StatusRequestEntityTooLarge)
			return
		}
		payload, ok := relayTextPayload(body)
		if !ok {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		cfg, usageID, err := m.relayServer(provider)
		if err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		response, status, err := cfg.chat(r.Context(), provider, cfg.Key, cfg.Model, payload)
		if err != nil || status < 200 || status >= 300 {
			if status < 400 || status > 599 {
				status = http.StatusBadGateway
			}
			w.WriteHeader(status)
			return
		}
		m.recordProviderUsage(usageID, response)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		w.Write(response)
	})
	return mux
}

// Re-encode only translation fields so unvalidated input cannot reach the provider.
func relayTextPayload(body []byte) ([]byte, bool) {
	var req struct {
		Model    string `json:"model,omitempty"`
		Stream   bool   `json:"stream,omitempty"`
		Messages []struct {
			Role    string `json:"role"`
			Content string `json:"content"`
		} `json:"messages"`
		Temperature    *float64        `json:"temperature,omitempty"`
		MaxTokens      *int            `json:"max_tokens,omitempty"`
		TopP           *float64        `json:"top_p,omitempty"`
		ResponseFormat json.RawMessage `json:"response_format,omitempty"`
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	if dec.Decode(&req) != nil || dec.Decode(new(any)) != io.EOF || req.Stream || len(req.Messages) == 0 {
		return nil, false
	}
	req.Model = ""
	for _, msg := range req.Messages {
		if strings.TrimSpace(msg.Content) == "" {
			return nil, false
		}
		switch msg.Role {
		case "system", "user", "assistant", "developer":
		default:
			return nil, false
		}
	}
	payload, err := json.Marshal(req)
	return payload, err == nil
}
