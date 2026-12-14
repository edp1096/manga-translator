package control

import (
	"errors"
	"fmt"
	"os"
	"time"
)

// Only the processes started by this Manager are eligible. A port, process
// name or client-supplied PID is never proof of ownership.
func (m *Manager) forceStopModels() (int, error) {
	m.mu.Lock()
	if m.phase != "stopping" && (m.busy || m.phase == "starting" || m.phase == "running") {
		m.mu.Unlock()
		return 0, errors.New("먼저 API를 중지하세요.")
	}
	targets := make(map[string]*managedProcess)
	for _, name := range []string{"vision", "llm"} {
		if p := m.processes[name]; p != nil {
			targets[name] = p
		}
	}
	m.mu.Unlock()
	if len(targets) == 0 {
		return 0, nil
	}

	// Kill through the original process handle. Windows closes the owning job
	// on Wait, and Linux workers have a parent-death signal.
	var failures []error
	deadline := time.Now().Add(5 * time.Second)
	for name, p := range targets {
		select {
		case <-p.done:
			continue
		default:
		}
		if err := p.cmd.Process.Kill(); err != nil && !errors.Is(err, os.ErrProcessDone) {
			m.logf("%s PID %d 강제 종료 실패: %v", name, p.cmd.Process.Pid, err)
		}
	}
	stopped := 0
	for name, p := range targets {
		select {
		case <-p.done:
			m.mu.Lock()
			if m.processes[name] == p {
				delete(m.processes, name)
			}
			m.mu.Unlock()
			stopped++
		case <-time.After(time.Until(deadline)):
			failures = append(failures, fmt.Errorf("%s (PID %d) 종료가 확인되지 않았습니다.", name, p.cmd.Process.Pid))
		}
	}
	err := errors.Join(failures...)
	m.logf("모델 강제 종료 결과 %d/%d", stopped, len(targets))
	return stopped, err
}
