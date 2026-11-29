package control

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestJobBatchHTTP(t *testing.T) {
	root := t.TempDir()
	m := &Manager{root: root}
	handler := m.Handler()
	post := func(path string, body []byte, want int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest("POST", "http://127.0.0.1:8794/api/jobs/"+path, bytes.NewReader(body))
		req.Header.Set("Origin", "http://127.0.0.1:8794")
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Manga-Control", "1")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
		}
		return w
	}
	ids := make([]string, 500)
	for i := range ids {
		ids[i] = fixtureJob(t, root, i, false)
	}
	extra := fixtureJob(t, root, 501, false)
	for _, keep := range []bool{true, false} {
		data, _ := json.Marshal(map[string]any{"ids": ids, "keep": keep})
		post("keep", data, http.StatusAccepted)
	}
	oversized, _ := json.Marshal(map[string]any{"ids": append(append([]string{}, ids...), extra)})
	post("delete", oversized, http.StatusConflict)
	post("delete", []byte(`{"ids":[],"other":true}`), http.StatusBadRequest)
	post("delete", []byte(`{"ids":[]} {}`), http.StatusBadRequest)
	post("delete", []byte(strings.Repeat(" ", jobBatchBodyLimit+1)+"{}"), http.StatusRequestEntityTooLarge)
	post("delete", []byte("{}"+strings.Repeat(" ", jobBatchBodyLimit+1)), http.StatusRequestEntityTooLarge)
	for _, batch := range [][]string{ids[:362], ids[362:]} {
		data, _ := json.Marshal(map[string]any{"ids": batch})
		w := post("delete", data, http.StatusOK)
		var response struct{ Deleted []string }
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || len(response.Deleted) != len(batch) {
			t.Fatal(err, w.Body.String())
		}
	}
	if _, e := readJobInfo(root, extra); e != nil {
		t.Fatal("unselected job", e)
	}
}
