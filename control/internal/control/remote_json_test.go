package control

import (
	"compress/gzip"
	"io"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRemoteJSONGzip(t *testing.T) {
	const restore = "/api/library/restore"
	const remote = "192.0.2.1:1234"
	for _, tc := range []struct {
		method, path, peer, accept string
		status                     int
		compressed                 bool
	}{
		{"GET", restore, remote, "gzip", 200, true},
		{"GET", "/api/library/editor/42", remote, "br, GZip; Q=0.5", 200, true},
		{"GET", restore, remote, "gzip;q=0.000, *", 200, false},
		{"GET", restore, remote, "*", 200, false},
		{"GET", restore, remote, "", 200, false},
		{"GET", restore, "127.0.0.1:1234", "gzip", 200, false},
		{"GET", restore, "[::1]:1234", "gzip", 200, false},
		{"GET", restore, remote, "gzip", 400, false},
		{"HEAD", restore, remote, "gzip", 200, false},
		{"POST", restore, remote, "gzip", 200, false},
		{"GET", "/api/library/editor/42/image", remote, "gzip", 200, false},
		{"GET", "/api/state", remote, "gzip", 200, false},
	} {
		r := httptest.NewRequest(tc.method, tc.path, nil)
		r.RemoteAddr = tc.peer
		r.Header.Set("Accept-Encoding", tc.accept)
		rec := httptest.NewRecorder()
		rec.Header().Set("Vary", "Origin")
		rec.Header().Set("Cache-Control", "no-store")
		rec.Header().Set("Content-Length", "5")
		respond(remoteJSONResponse(rec, r), "ok", tc.status)
		res := rec.Result()
		h := res.Header
		if res.StatusCode != tc.status || h.Get("Cache-Control") != "no-store" ||
			h.Get("Content-Type") != "application/json; charset=utf-8" || h.Get("Vary") != "Origin" ||
			(h.Get("Content-Encoding") == "gzip") != tc.compressed {
			t.Fatalf("%+v: status %d headers %v", tc, res.StatusCode, h)
		}
		var body io.Reader = res.Body
		if tc.compressed {
			if h.Get("Content-Length") != "" || !strings.Contains(strings.Join(h.Values("Vary"), ","), "Accept-Encoding") {
				t.Fatalf("incorrect gzip headers: %v", h)
			}
			z, err := gzip.NewReader(body)
			if err != nil {
				t.Fatal(err)
			}
			body = z
		} else if h.Get("Content-Length") != "5" {
			t.Fatalf("%+v: lost content length", tc)
		}
		data, err := io.ReadAll(body)
		res.Body.Close()
		if err != nil || string(data) != "\"ok\"\n" {
			t.Fatalf("%+v: body %q, error %v", tc, data, err)
		}
	}
}
