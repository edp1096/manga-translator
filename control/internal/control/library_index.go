package control

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
)

type libraryFileStamp struct {
	mod, size int64
	exists    bool
}
type libraryStamp struct {
	request, status, result libraryFileStamp
	original, cleaned, kept bool
}
type libraryRecord struct {
	stamp       libraryStamp
	job         JobInfo
	requestOnly bool
}

// List only the immediate files. Crops, masks and restoration intermediates
// contribute to disk usage, but never to the chapter list.
func libraryJob(base string, entry os.DirEntry, cached libraryRecord, metadataOnly bool) (JobInfo, libraryRecord, bool) {
	id := entry.Name()
	info, err := entry.Info()
	if err != nil || !info.IsDir() {
		return JobInfo{}, libraryRecord{}, false
	}
	folder := filepath.Join(base, id)
	files, err := os.ReadDir(folder)
	if err != nil {
		return JobInfo{}, libraryRecord{}, false
	}
	var stamp libraryStamp
	for _, file := range files {
		if file.Type()&os.ModeSymlink != 0 {
			return JobInfo{}, libraryRecord{}, false
		}
		if !file.Type().IsRegular() {
			continue
		}
		var dst *libraryFileStamp
		switch file.Name() {
		case "original.png":
			stamp.original = true
		case "cleaned.png", "cleaned.delta":
			stamp.cleaned = true
		case "keep.json":
			stamp.kept = true
		case "request.json":
			dst = &stamp.request
		case "status.json":
			dst = &stamp.status
		case "result.json":
			dst = &stamp.result
		}
		if dst != nil {
			st, e := file.Info()
			if e != nil {
				return JobInfo{}, libraryRecord{}, false
			}
			*dst = libraryFileStamp{st.ModTime().UnixNano(), st.Size(), true}
		}
	}
	if !cached.requestOnly && cached.job.ID == id && stamp == cached.stamp {
		cached.job.Updated = info.ModTime()
		return cached.job, cached, true
	}
	j := JobInfo{ID: id, Updated: info.ModTime(), HasImage: stamp.original, Kept: stamp.kept, Status: "unknown"}
	if err := readJobDescription(folder, &j); err != nil || metadataOnly {
		return j, libraryRecord{}, true
	}
	if j.Status == "done" && j.SourceURL != "" && stamp.original && stamp.cleaned && stamp.result.exists && stamp.result.size <= 8<<20 {
		f, e := os.Open(filepath.Join(folder, "result.json"))
		if e != nil {
			return j, libraryRecord{}, true
		}
		raw, e := io.ReadAll(io.LimitReader(f, (8<<20)+1))
		f.Close()
		if e != nil {
			return j, libraryRecord{}, true
		}
		j.libraryReady = len(raw) <= 8<<20 && validLibraryResult(raw, j.Target)
	}
	return j, libraryRecord{stamp: stamp, job: j}, true
}

func (m *Manager) libraryJobs() ([]JobInfo, error) {
	return m.listLibraryJobs(false)
}

// Glossary discovery filters by work before opening the saved dialogue.
func (m *Manager) listLibraryJobs(metadataOnly bool) ([]JobInfo, error) {
	return m.scanLibraryJobs(metadataOnly, "", "")
}

// Only request fields can rule out a job without inspecting its mutable files.
func restoreCandidate(base string, entry os.DirEntry, cached libraryRecord, page, target string) (JobInfo, libraryRecord, bool) {
	id := entry.Name()
	path := filepath.Join(base, id, "request.json")
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() {
		return JobInfo{}, libraryRecord{}, false
	}
	stamp := libraryFileStamp{st.ModTime().UnixNano(), st.Size(), true}
	if cached.job.ID != id || cached.stamp.request != stamp {
		var request struct{ PageURL, SourceURL, Target string }
		if readJobMetadata(path, &request) != nil {
			return JobInfo{}, libraryRecord{}, false
		}
		cached = libraryRecord{
			stamp:       libraryStamp{request: stamp},
			job:         JobInfo{ID: id, PageURL: request.PageURL, SourceURL: request.SourceURL, Target: request.Target},
			requestOnly: true,
		}
	}
	j := cached.job
	if j.Target != target || j.SourceURL == "" || libraryIdentity(j.PageURL) != page {
		return JobInfo{}, cached, false
	}
	// savedJobs validates the current result under lease.
	job, full, ok := libraryJob(base, entry, cached, true)
	if full.job.ID != "" {
		return job, full, ok
	}
	// A changed status/result invalidates the full record even if the
	// immutable request is unchanged. Never refresh readiness by inference.
	cached.requestOnly = true
	cached.job = JobInfo{ID: id, PageURL: j.PageURL, SourceURL: j.SourceURL, Target: j.Target}
	cached.stamp = libraryStamp{request: stamp}
	return job, cached, ok
}

func (m *Manager) scanLibraryJobs(metadataOnly bool, page, target string) ([]JobInfo, error) {
	m.libraryMu.Lock()
	defer m.libraryMu.Unlock()
	base, err := safeDestination(m.root, "data/native_api/jobs")
	if err != nil {
		return nil, err
	}
	if st, e := os.Lstat(base); e == nil && !st.IsDir() {
		return nil, fmt.Errorf("일반 작업 폴더가 아닙니다")
	}
	entries, err := os.ReadDir(base)
	if os.IsNotExist(err) {
		m.libraryCache = nil
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	jobs := make([]JobInfo, len(entries))
	records := make([]libraryRecord, len(entries))
	tasks := make(chan int)
	var workers sync.WaitGroup
	for range min(8, len(entries)) {
		workers.Add(1)
		go func() {
			defer workers.Done()
			for index := range tasks {
				entry := entries[index]
				cached := m.libraryCache[entry.Name()]
				if page != "" {
					jobs[index], records[index], _ = restoreCandidate(base, entry, cached, page, target)
					continue
				}
				job, record, ok := libraryJob(base, entry, cached, metadataOnly)
				if ok {
					jobs[index] = job
					records[index] = record
				}
			}
		}()
	}
	for i, e := range entries {
		if e.IsDir() && jobIdentifier.MatchString(e.Name()) {
			tasks <- i
		}
	}
	close(tasks)
	workers.Wait()
	next := make(map[string]libraryRecord, len(entries))
	present := jobs[:0]
	for i, j := range jobs {
		if id := records[i].job.ID; id != "" {
			next[id] = records[i]
		}
		if j.ID == "" {
			continue
		}
		present = append(present, j)
	}
	if !metadataOnly {
		m.libraryCache = next
	}
	sortJobs(present)
	return present, nil
}
