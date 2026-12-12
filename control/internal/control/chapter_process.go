package control

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
)

type chapterChange struct {
	ID          int    `json:"id"`
	Text        string `json:"text"`
	Before      string `json:"before"`
	Translation string `json:"translation"`
	Apply       bool   `json:"apply"`
}

type chapterReview struct {
	kinship     bool
	Job         string          `json:"job"`
	Changes     []chapterChange `json:"changes,omitempty"`
	Suggestions []chapterChange `json:"suggestions,omitempty"`
	Applied     int             `json:"applied"`
	Conflicts   int             `json:"conflicts"`
	Committed   bool            `json:"committed"`
}

func (r *chapterRun) readReview(page int, job string) (chapterReview, error) {
	review, err := readChapterReview(r.file(page, ".review"), job)
	if err != nil {
		return review, err
	}
	extra, err := readChapterReview(r.file(page, ".kinship"), job)
	if errors.Is(err, os.ErrNotExist) {
		return review, nil
	}
	if err == nil && extra.Committed {
		review.Applied += extra.Applied
		review.Conflicts += extra.Conflicts
		review.Suggestions = slices.DeleteFunc(review.Suggestions, func(c chapterChange) bool {
			return slices.ContainsFunc(extra.Changes, func(x chapterChange) bool { return c.ID == x.ID })
		})
		for _, c := range extra.Suggestions {
			if !slices.ContainsFunc(review.Suggestions, func(x chapterChange) bool { return c.ID == x.ID }) {
				review.Suggestions = append(review.Suggestions, c)
			}
		}
	}
	return review, err
}

func readChapterReview(filename, job string) (chapterReview, error) {
	var review chapterReview
	b, err := os.ReadFile(filename)
	if err == nil {
		err = json.Unmarshal(b, &review)
		if err == nil && review.Job != job {
			return chapterReview{}, os.ErrNotExist
		}
	}
	return review, err
}

func (t *chapterTask) process() (chapterReview, error) {
	var review chapterReview
	spec := t.run.spec
	translate := spec.Mode == "translate" && !spec.Pages[t.index].ReviewOnly
	if translate {
		if err := t.translation(); err != nil {
			return review, err
		}
		if err := t.prepareDisplay(); err != nil {
			return review, err
		}
	} else if err := t.checkJob(); err != nil {
		return review, err
	}
	if err := t.current(); err != nil {
		return review, err
	}
	m := t.q.manager
	view, err := m.editorData(t.job)
	if err != nil {
		return review, err
	}
	result := view["result"].(json.RawMessage)
	if translate && !spec.Lightweight && spec.Target == "Korean" {
		if err = t.progress("reviewing", true); err != nil {
			return review, err
		}
		review, err = t.review(result, true)
		if err != nil {
			return review, err
		}
	}
	if translate && !spec.Lightweight {
		bubbles, _ := view["geometry"].(json.RawMessage)
		if err = t.restore(result, bubbles); err != nil {
			return review, err
		}
	}
	if spec.Mode == "context" || spec.AfterContext {
		if err = t.progress("context", true); err != nil {
			return review, err
		}
		if spec.AfterContext {
			if err = t.waitForPreviousSource(); err != nil {
				return review, err
			}
			if review.Applied > 0 {
				updated, err := m.editorData(t.job)
				if err != nil {
					return review, err
				}
				result = updated["result"].(json.RawMessage)
			}
		}
		review, err = t.review(result, false)
		if err == nil {
			review.kinship = hasSiblingDialogue(result)
			if !review.kinship {
				err = t.storeSuggestions(review.Suggestions)
			}
		}
		return review, err
	}
	return review, nil
}

// Only the preceding page's original dialogue is needed. Its own correction
// and rendering can continue independently of this review.
func (t *chapterTask) waitForPreviousSource() error {
	pages := t.run.spec.Pages
	if t.index == 0 || pages[t.index-1].Page+1 != pages[t.index].Page {
		return nil
	}
	for {
		t.q.mu.Lock()
		prior := t.run.Pages[t.index-1]
		t.q.mu.Unlock()
		if prior.Translated || prior.Stage == "error" {
			return nil
		}
		if err := t.wait(); err != nil {
			return err
		}
	}
}

// The original image is already protected by the native worker until it
// publishes its result. Take an exclusive lease only for the presentation
// write. Inference and context-apply acquire their own leases.
func (t *chapterTask) prepareDisplay() error {
	root := t.q.manager.root
	p, err := jobPath(root, t.job)
	if err != nil {
		return err
	}
	base, err := t.readJob("result.json")
	if err != nil {
		return err
	}
	var fields map[string]json.RawMessage
	if err = json.Unmarshal(base, &fields); err != nil {
		return err
	}
	geometry := fields["displayGeometry"]
	delete(fields, "displayGeometry")
	if !t.run.spec.Lightweight && len(geometry) == 0 {
		if err = t.progress("bubbles", true); err != nil {
			return err
		}
		if err = t.post("bubbles?parallel=1", nil, &geometry); err != nil {
			return err
		}
	}
	// Preserve cover edits only if the retranslated source is byte-for-byte identical.
	prior := t.run.spec.Pages[t.index].Prior
	if prior != "" && prior != t.job {
		t.copyCoverEdits(prior, p, fields)
	}
	result, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	release, err := t.acquireJob(true)
	if err != nil {
		return err
	}
	defer release()
	if !absent(filepath.Join(p, "presentation.json")) {
		return nil
	}
	return writeJSON(filepath.Join(p, "presentation.json"), struct {
		Result  json.RawMessage `json:"result"`
		Bubbles json.RawMessage `json:"bubbles,omitempty"`
	}{result, geometry})
}

func (t *chapterTask) copyCoverEdits(id, path string, fields map[string]json.RawMessage) {
	root := t.q.manager.root
	saved, err := readLibraryJSON(root, id, "presentation.json")
	if err != nil {
		return
	}
	var view struct{ Result map[string]json.RawMessage }
	if json.Unmarshal(saved, &view) != nil {
		return
	}
	names := []string{"exposure", "coverEdits", "torsoMask"}
	if !slices.ContainsFunc(names, func(k string) bool { return len(view.Result[k]) != 0 }) {
		return
	}
	old, err := jobPath(root, id)
	if err != nil {
		return
	}
	for _, dir := range []string{old, path} {
		if info, err := os.Lstat(filepath.Join(dir, "original.png")); err != nil || !info.Mode().IsRegular() {
			return
		}
	}
	a, err := hashFile(filepath.Join(old, "original.png"))
	if err != nil {
		return
	}
	b, err := hashFile(filepath.Join(path, "original.png"))
	if err != nil || a != b {
		return
	}
	for _, name := range names {
		if v := view.Result[name]; len(v) > 0 {
			fields[name] = v
		}
	}
}

func (t *chapterTask) previous() []string {
	page := t.run.spec.Pages[t.index]
	if t.run.spec.Mode == "context" && page.PreviousPage != nil {
		return page.PreviousPage
	}
	if t.index > 0 && t.run.spec.Pages[t.index-1].Page == page.Page-1 {
		t.q.mu.Lock()
		prior := t.run.Pages[t.index-1]
		t.q.mu.Unlock()
		if prior.Translated || t.run.spec.Mode == "context" {
			if raw, err := readLibraryJSON(t.q.manager.root, prior.Job, "result.json"); err == nil {
				return priorDialogue(raw)
			}
		}
	}
	return append([]string{}, page.PreviousPage...)
}

func (t *chapterTask) reviewRequests(result json.RawMessage, automatic bool) ([]map[string]any, error) {
	if automatic {
		return automaticReviews(result, t.previous())
	}
	var page chapterResult
	if err := json.Unmarshal(result, &page); err != nil {
		return nil, err
	}
	lines := []reviewLine{}
	for _, row := range page.Regions {
		if !row.Manual && !row.TextEdited && !hasEdit(row.ManualRecognition) {
			lines = append(lines, row.reviewLine)
		}
	}
	if len(lines) == 0 {
		return nil, nil
	}
	return []map[string]any{{
		"result": map[string]any{"regions": lines}, "previousPage": t.previous(),
	}}, nil
}

func (t *chapterTask) proposals(result json.RawMessage, automatic bool) (chapterReview, error) {
	var review chapterReview
	requests, err := t.reviewRequests(result, automatic)
	if err != nil {
		return review, err
	}
	byID := map[int]int{}
	for _, req := range requests {
		req["parallel"] = true
		req["dictionary"] = t.run.spec.Dictionary
		var proposals []chapterChange
		if err = t.post("context-review", req, &proposals); err != nil {
			return review, err
		}
		for _, proposal := range proposals {
			if !proposal.Apply {
				if !automatic {
					review.Suggestions = append(review.Suggestions, proposal)
				}
				continue
			}
			if index, exists := byID[proposal.ID]; exists {
				review.Changes[index] = proposal
			} else {
				byID[proposal.ID] = len(review.Changes)
				review.Changes = append(review.Changes, proposal)
			}
		}
	}
	return review, nil
}

// A crash can occur after context-apply commits presentation.json but before
// the receipt is saved. Count only edits with a matching source and marker.
func (review *chapterReview) reconcile(result json.RawMessage) {
	var page chapterResult
	if json.Unmarshal(result, &page) != nil {
		return
	}
	for _, row := range page.Regions {
		if row.Manual || row.TextEdited || hasEdit(row.ManualRecognition) {
			continue
		}
		var marker struct{ Before, After string }
		if json.Unmarshal(row.ContextEdit, &marker) != nil || marker.After != row.Translation {
			continue
		}
		var id int
		if json.Unmarshal(row.ID, &id) != nil {
			continue
		}
		for _, change := range review.Changes {
			if change.ID == id && row.Text == change.Text && marker.Before == change.Before && marker.After == change.Translation {
				review.Applied++
				break
			}
		}
	}
	review.Conflicts = max(0, len(review.Changes)-review.Applied)
}

func (t *chapterTask) review(result json.RawMessage, automatic bool) (chapterReview, error) {
	page := t.run.spec.Pages[t.index].Page
	filename := t.run.file(page, ".review")
	if automatic && t.run.spec.AfterContext {
		filename = t.run.file(page, ".automatic")
	}
	review, err := readChapterReview(filename, t.job)
	recovered := err == nil
	if errors.Is(err, os.ErrNotExist) {
		review, err = t.proposals(result, automatic)
		if err == nil {
			review.Job = t.job
			review.Committed = len(review.Changes) == 0
			err = writeJSON(filename, review)
		}
	}
	if err != nil || review.Committed {
		return review, err
	}
	if err = t.progress("saving", true); err != nil {
		return review, err
	}
	return t.commitReview(filename, review, recovered)
}

func (t *chapterTask) commitReview(filename string, review chapterReview, recovered bool) (chapterReview, error) {
	var err error
	var reply struct {
		Result             json.RawMessage
		Applied, Conflicts int
	}
	if err = t.post("context-apply", map[string]any{"changes": review.Changes}, &reply); err != nil {
		return review, err
	}
	if recovered && reply.Conflicts > 0 {
		review.reconcile(reply.Result)
	} else {
		review.Applied, review.Conflicts = reply.Applied, reply.Conflicts
	}
	review.Committed = true
	return review, writeJSON(filename, review)
}

func (t *chapterTask) restore(result, bubbles json.RawMessage) error {
	spec := t.run.spec
	dialogue, sounds, err := restorationNeeds(result, bubbles, spec.Outside, spec.Sounds)
	if err != nil || !dialogue && !sounds {
		return err
	}
	if err = t.progress("restoring", true); err != nil {
		return err
	}
	path := "restoration?parallel=1"
	if sounds && dialogue {
		path += "&sounds=1"
	} else if sounds {
		path += "&sounds=only"
	}
	var mask struct {
		Version           int
		SoundModelMissing bool
	}
	if err = t.post(path, nil, &mask); err != nil {
		return err
	}
	if mask.Version != 1 && !mask.SoundModelMissing {
		return fmt.Errorf("이미지 복원 결과가 올바르지 않습니다")
	}
	return nil
}

// Batch runs are removed after delivery. Keep pending corrections with their
// job so a later library restore does not depend on the browser cache.
const suggestionFile = "context-suggestions.json"

func (t *chapterTask) storeSuggestions(changes []chapterChange) error {
	dir, err := jobPath(t.q.manager.root, t.job)
	if err != nil {
		return err
	}
	path := filepath.Join(dir, suggestionFile)
	if len(changes) == 0 && absent(path) {
		return nil
	}
	release, err := t.acquireJob(true)
	if err != nil {
		return err
	}
	defer release()
	if len(changes) > 0 {
		return writeJSON(path, changes)
	}
	err = os.Remove(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

func matchingSuggestions(data, result json.RawMessage) []chapterChange {
	var changes []chapterChange
	var page chapterResult
	if json.Unmarshal(data, &changes) != nil || len(changes) > 150 || json.Unmarshal(result, &page) != nil {
		return nil
	}
	return slices.DeleteFunc(changes, func(c chapterChange) bool {
		return c.Apply || !slices.ContainsFunc(page.Regions, func(r chapterRegion) bool {
			var id int
			return !r.Manual && !r.TextEdited && !hasEdit(r.ManualRecognition) && json.Unmarshal(r.ID, &id) == nil && id == c.ID && r.Text == c.Text && r.Translation == c.Before
		})
	})
}
