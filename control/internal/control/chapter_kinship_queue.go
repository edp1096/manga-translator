package control

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"time"
)

func readyForKinship(pages []chapterPage) bool {
	waiting := false
	for _, p := range pages {
		switch p.Stage {
		case "kinship":
			waiting = true
		case "done", "error":
		default:
			return false
		}
	}
	return waiting
}

// Overlap the context at window boundaries, but assign every editable
// line to exactly one model request.
func siblingWindow(group []siblingLine, start int) ([]siblingLine, int) {
	const width, margin = 12, 3
	left := max(0, min(start-margin, len(group)-width))
	right := min(len(group), left+width)
	end := right
	if right < len(group) {
		end -= margin
	}
	lines := slices.Clone(group[left:right])
	for i := range lines {
		if left+i < start || left+i >= end {
			lines[i].job = ""
		}
	}
	return lines, end
}

func (t *chapterTask) kinshipPlan(pages []chapterPage) (map[string][]chapterChange, error) {
	m := t.q.manager
	var dict struct{ Entries, Honorifics []siblingRule }
	if raw := t.run.spec.Dictionary; len(raw) > 0 {
		if err := json.Unmarshal(raw, &dict); err != nil {
			return nil, err
		}
	}
	rules := append(dict.Entries, dict.Honorifics...)
	// Unselected pages may establish a relationship but can never receive edits.
	if jobs, err := m.libraryJobs(); err == nil {
		saved, _ := spreadPages(jobs, libraryIdentity(t.run.spec.PageURL), t.run.spec.Target)
		for _, p := range saved {
			if _, ok := slices.BinarySearchFunc(t.run.spec.Pages, p.Page, func(x chapterSource, n int) int { return x.Page - n }); !ok {
				pages = append(pages, chapterPage{Page: p.Page, Job: p.ID, Stage: "reference"})
			}
		}
	}
	slices.SortFunc(pages, func(a, b chapterPage) int { return a.Page - b.Page })
	var clues []siblingLine
	groups := map[string][]siblingLine{}
	for _, p := range pages {
		if err := t.current(); err != nil {
			return nil, err
		}
		if p.Stage == "error" {
			continue
		}
		view, err := m.editorData(p.Job)
		if err != nil {
			if p.Stage == "kinship" {
				return nil, err
			}
			continue
		}
		for _, l := range siblingLines(p, view["result"].(json.RawMessage), rules) {
			if l.relation == "弟" || l.relation == "妹" {
				clues = append(clues, l)
			} else {
				groups[l.relation] = append(groups[l.relation], l)
			}
		}
	}
	plan := map[string][]chapterChange{}
	for _, relation := range []string{"兄", "姉"} {
		group := groups[relation]
		for start := 0; start < len(group); {
			lines, next := siblingWindow(group, start)
			start = next
			if !slices.ContainsFunc(lines, func(l siblingLine) bool { return l.job != "" && l.replacement != "" }) ||
				!slices.ContainsFunc(lines, func(l siblingLine) bool { return l.term != lines[0].term }) {
				continue
			}
			nearby := slices.Clone(clues)
			if len(nearby) > 6 {
				mid := lines[len(lines)/2].page
				slices.SortStableFunc(nearby, func(a, b siblingLine) int { return distance(a.page, mid) - distance(b.page, mid) })
				nearby = nearby[:6]
			}
			var links []siblingAnswer
			if len(nearby) > 0 {
				if err := t.current(); err != nil {
					return nil, err
				}
				var err error
				links, err = t.siblingInference(siblingInput(lines, nearby))
				if err != nil {
					return nil, err
				}
			}
			decideSiblings(plan, lines, nearby, links)
		}
	}
	return plan, nil
}

func (t *chapterTask) saveKinship(p chapterPage, changes []chapterChange) (chapterReview, error) {
	path := t.run.file(p.Page, ".kinship")
	extra, err := readChapterReview(path, p.Job)
	recovered := err == nil
	if errors.Is(err, os.ErrNotExist) {
		if len(changes) == 0 {
			return t.run.readReview(p.Page, p.Job)
		}
		extra = chapterReview{Job: p.Job}
		for _, c := range changes {
			if c.Apply {
				extra.Changes = append(extra.Changes, c)
			} else {
				extra.Suggestions = append(extra.Suggestions, c)
			}
		}
		extra.Committed = len(extra.Changes) == 0
		err = writeJSON(path, extra)
	}
	if err != nil {
		return extra, err
	}
	if !extra.Committed {
		t.job = p.Job
		if _, err = t.commitReview(path, extra, recovered); err != nil {
			return extra, err
		}
	}
	return t.run.readReview(p.Page, p.Job)
}

// One final worker per chapter. Never occupy a page slot waiting for a later
// page. Publish each candidate only after its durable context-apply receipt.
func (t *chapterTask) finishKinship(pages []chapterPage) {
	q, r := t.q, t.run
	defer q.workers.Done()
	ctx, cancel := context.WithTimeout(q.ctx, 30*time.Minute)
	defer cancel()
	t.ctx = ctx
	plan, planErr := t.kinshipPlan(slices.Clone(pages))
	for i, p := range pages {
		if p.Stage != "kinship" {
			continue
		}
		err := t.current()
		if err == nil {
			err = planErr
		}
		var result chapterReview
		if err == nil {
			t.job = p.Job
			result, err = t.saveKinship(p, plan[p.Job])
			if err == nil {
				err = t.storeSuggestions(result.Suggestions)
			}
		}
		q.mu.Lock()
		if r.State == "discarding" || q.ctx.Err() != nil || r.State == "paused" || errors.Is(err, errChapterPaused) {
			q.mu.Unlock()
			break
		}
		dest := &r.Pages[i]
		if err != nil {
			dest.Stage = "error"
			dest.Error = fmt.Sprintf("회차 호칭 검사: %v", err)
		} else {
			dest.Stage = "done"
			dest.Applied = result.Applied
			dest.Conflicts = result.Conflicts
			dest.Pending = len(result.Suggestions)
		}
		q.mu.Unlock()
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	q.active--
	r.active--
	if r.State == "discarding" {
		if err := q.removeRun(r); err != nil {
			q.manager.logf("Chapter %s cleanup: %v", r.ID, err)
		}
	} else {
		q.checkpoint(r)
	}
	q.dispatch()
}
