package control

import (
	"compress/gzip"
	"encoding/json"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
)

type remoteJSONWriter struct {
	http.ResponseWriter
	gzipOK bool
}

func remoteJSONResponse(w http.ResponseWriter, r *http.Request) http.ResponseWriter {
	if r.Method != http.MethodGet {
		return w
	}
	if r.URL.Path != "/api/library/restore" {
		id, ok := strings.CutPrefix(r.URL.Path, "/api/library/editor/")
		if !ok || id == "" || strings.Contains(id, "/") {
			return w
		}
	}
	peer, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil || peer.Addr().IsLoopback() {
		return w
	}
	return &remoteJSONWriter{w, acceptsRemoteGzip(r.Header)}
}

func acceptsRemoteGzip(h http.Header) bool {
	found := false
	for _, line := range h.Values("Accept-Encoding") {
		for line != "" {
			var item string
			item, line, _ = strings.Cut(line, ",")
			coding, param, weighted := strings.Cut(item, ";")
			if !strings.EqualFold(strings.TrimSpace(coding), "gzip") {
				continue
			}
			if weighted {
				key, value, ok := strings.Cut(param, "=")
				q, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
				if !ok || !strings.EqualFold(strings.TrimSpace(key), "q") || err != nil || !(q > 0 && q <= 1) {
					return false
				}
			}
			found = true
		}
	}
	return found
}

func (w *remoteJSONWriter) respond(v any) {
	h := w.Header()
	h.Add("Vary", "Accept-Encoding")
	if !w.gzipOK || h.Get("Content-Encoding") != "" {
		respond(w.ResponseWriter, v, http.StatusOK)
		return
	}
	h.Del("Content-Length")
	h.Set("Content-Encoding", "gzip")
	w.WriteHeader(http.StatusOK)
	// Stream into the response without retaining a second copy of the JSON.
	z := gzip.NewWriter(w.ResponseWriter)
	_ = json.NewEncoder(z).Encode(v)
	_ = z.Close()
}
