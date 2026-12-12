package control

import (
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"

	"golang.org/x/image/draw"
)

// Page numbers determine adjacency. Never close a gap or guess which of
// two different images saved under the same number belongs to this edition.
type spreadPage struct {
	ID     string `json:"id"`
	Source string `json:"sourceURL"`
	Page   int    `json:"page"`
}

func spreadPages(jobs []JobInfo, chapter, target string) ([]spreadPage, int) {
	seen := make(map[string]bool)
	numbered := make(map[int]spreadPage)
	for _, j := range jobs {
		if !j.libraryReady || j.Target != target || j.Page < 1 || libraryIdentity(j.PageURL) != chapter || seen[j.SourceURL] {
			continue
		}
		seen[j.SourceURL] = true
		if _, exists := numbered[j.Page]; exists {
			numbered[j.Page] = spreadPage{}
			continue
		}
		numbered[j.Page] = spreadPage{j.ID, j.SourceURL, j.Page}
	}
	pages := make([]spreadPage, 0, len(numbered))
	for _, p := range numbered {
		if p.ID != "" {
			pages = append(pages, p)
		}
	}
	sort.Slice(pages, func(i, j int) bool { return pages[i].Page < pages[j].Page })
	return pages, len(numbered) - len(pages)
}

func (m *Manager) spreadImage(id string) (image.Image, error) {
	release, err := jobLease(m.root, id, false)
	if err != nil {
		return nil, err
	}
	defer release()
	dir, err := jobPath(m.root, id)
	if err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "original.png")
	d, e := os.Lstat(dir)
	if e != nil || !d.IsDir() {
		return nil, os.ErrNotExist
	}
	st, e := os.Lstat(path)
	if e != nil || !st.Mode().IsRegular() {
		return nil, os.ErrNotExist
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	cfg, e := png.DecodeConfig(f)
	if e != nil || cfg.Width < 8 || cfg.Height < 8 || int64(cfg.Width)*int64(cfg.Height) > 40000000 {
		return nil, errors.New("invalid page dimensions")
	}
	if _, e = f.Seek(0, 0); e != nil {
		return nil, e
	}
	return png.Decode(f)
}

// Sample several strips instead of sending full pages across the LAN.
// The inner strip helps distinguish real continuity from uniform borders.
func spreadEdges(im image.Image) [][]byte {
	r := im.Bounds()
	inset := r.Dy() / 20
	edges := make([][]byte, 0, 4)
	for _, offset := range []int{0, max(4, r.Dx()/125)} {
		width := min(max(2, r.Dx()/350), r.Dx()/4)
		for _, left := range []int{r.Min.X + offset, r.Max.X - width - offset} {
			buf := image.NewRGBA(image.Rect(0, 0, 1, 720))
			draw.ApproxBiLinear.Scale(buf, buf.Bounds(), im, image.Rect(left, r.Min.Y+inset, left+width, r.Max.Y-inset), draw.Src, nil)
			values := make([]byte, 720)
			for y := range values {
				p := buf.RGBAAt(0, y)
				values[y], _, _ = color.RGBToYCbCr(p.R, p.G, p.B)
			}
			edges = append(edges, values)
		}
	}
	return edges
}

func (m *Manager) spreadRoutes(mux *http.ServeMux) {
	slots := make(chan struct{}, 2)
	mux.HandleFunc("GET /api/library/spreads", func(w http.ResponseWriter, r *http.Request) {
		chapter := libraryIdentity(r.URL.Query().Get("pageURL"))
		if chapter == "" {
			http.Error(w, "invalid chapter", 400)
			return
		}
		jobs, err := m.libraryJobs()
		if err != nil {
			action(w, err)
			return
		}
		pages, ambiguous := spreadPages(jobs, chapter, r.URL.Query().Get("target"))
		respond(w, map[string]any{"pages": pages, "ambiguous": ambiguous}, 200)
	})
	mux.HandleFunc("GET /api/library/spreads/{id}", func(w http.ResponseWriter, r *http.Request) {
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		case <-r.Context().Done():
			return
		}
		im, err := m.spreadImage(r.PathValue("id"))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		b := im.Bounds()
		if r.URL.Query().Get("preview") != "1" {
			respond(w, map[string]any{"width": b.Dx(), "height": b.Dy(), "edges": spreadEdges(im)}, 200)
			return
		}
		longest := max(b.Dx(), b.Dy())
		scale := min(960, longest)
		thumb := image.NewRGBA(image.Rect(0, 0, max(1, b.Dx()*scale/longest), max(1, b.Dy()*scale/longest)))
		draw.ApproxBiLinear.Scale(thumb, thumb.Bounds(), im, b, draw.Src, nil)
		w.Header().Set("Content-Type", "image/jpeg")
		w.Header().Set("Content-Disposition", "inline; filename=page-"+strconv.Itoa(scale)+".jpg")
		_ = jpeg.Encode(w, thumb, &jpeg.Options{Quality: 86})
	})
}
