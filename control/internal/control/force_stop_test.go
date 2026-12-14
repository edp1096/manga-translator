package control

import (
	"os"
	"os/exec"
	"testing"
	"time"
)

func TestModelChild(t *testing.T) {
	if os.Getenv("MT_STOP_TEST_CHILD") == "1" {
		time.Sleep(time.Minute)
	}
}

func TestForceStopModels(t *testing.T) {
	spawn := func() *managedProcess {
		t.Helper()
		exe, err := os.Executable()
		if err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command(exe, "-test.run=^TestModelChild$")
		cmd.Env = append(os.Environ(), "MT_STOP_TEST_CHILD=1")
		configureProcess(cmd)
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		r, err := attachProcess(cmd)
		if err != nil {
			cmd.Process.Kill()
			cmd.Wait()
			t.Fatal(err)
		}
		p := &managedProcess{cmd: cmd, done: make(chan struct{}), resource: r}
		go func() { cmd.Wait(); releaseProcess(r); close(p.done) }()
		t.Cleanup(func() { cmd.Process.Kill(); <-p.done })
		return p
	}
	other := spawn()
	for _, phase := range []string{"ready", "stopping", "error"} {
		m := &Manager{phase: "running", processes: map[string]*managedProcess{"vision": spawn(), "llm": spawn()}}
		if _, err := m.forceStopModels(); err == nil {
			t.Fatal("running API must be stopped first")
		}
		m.phase = "preparing"
		m.busy = true
		if _, err := m.forceStopModels(); err == nil {
			t.Fatal("setup not protected")
		}
		m.phase = phase
		m.busy = phase == "stopping"
		if n, err := m.forceStopModels(); err != nil || n != 2 || len(m.processes) != 0 {
			t.Fatal(phase, n, err)
		}
		if n, err := m.forceStopModels(); err != nil || n != 0 {
			t.Fatal(n, err)
		}
		select {
		case <-other.done:
			t.Fatal("unrelated process was stopped")
		default:
		}
	}
}
