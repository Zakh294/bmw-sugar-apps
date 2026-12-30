// SPDX-License-Identifier: MIT
package main

import (
	"encoding/binary"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeDaemon: BMW's dlt-daemon as far as this service meets it: the control socket, the TCP port that is there only in
// mode ON, /proc with its processes and the port's state, the records of the mode.
type fakeDaemon struct {
	t       *testing.T
	ctl     *dltCtl
	mu      sync.Mutex
	modes   []byte
	asked   []string // apid=level over TCP
	tcp     net.Listener
	conns   []net.Conn
	unix    net.Listener
	refuse  bool
	deadEnd bool // says yes, opens nothing
}

func newFake(t *testing.T) *fakeDaemon {
	d := t.TempDir()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	f := &fakeDaemon{t: t, ctl: &dltCtl{sock: filepath.Join(d, "ctrl"), proc: filepath.Join(d, "proc"), trace: filepath.Join(d, "trace"), note: filepath.Join(d, "note"), port: port}}
	os.MkdirAll(filepath.Join(f.ctl.proc, "net"), 0o755)
	os.MkdirAll(f.ctl.trace, 0o755)
	f.netState(false)
	f.process("9", "dlt-daemon")
	f.process("20", "aapd")
	f.client(true)
	os.WriteFile(filepath.Join(f.ctl.trace, "9_dltd.idlt"), []byte("2026/12/29 10:00:00 9000 Tracing ON: Switched to buffer state for socket connections \n"), 0o644)
	os.WriteFile(filepath.Join(f.ctl.trace, "12_dltd.idlt"), []byte("2026/12/30 10:00:00 5000 Control message received: Log mode set: OFF\n2026/12/30 10:00:00 6000 Tracing ON: Switched to buffer state for socket connections \n"), 0o644)
	if f.unix, err = net.Listen("unix", f.ctl.sock); err != nil {
		t.Fatal(err)
	}
	go func() {
		for {
			c, err := f.unix.Accept()
			if err != nil {
				return
			}
			b := make([]byte, 100)
			n, _ := c.Read(b)
			// the unit's own dlt-control: 27 bytes, the service at 22, the mode at 26
			if n != 27 || b[0] != 0x35 || int(binary.BigEndian.Uint16(b[2:])) != 27 || b[12] != 0x16 || binary.LittleEndian.Uint32(b[22:]) != 0xf13 {
				t.Errorf("control request % x", b[:n])
			}
			st := byte(0)
			if f.refuse {
				st = 2
			} else {
				f.setMode(b[26])
			}
			c.Write(append([]byte("\x35\x00\x00\x1bMGHS\x00\x00\x00\x00\x26\x01APP\x00CON\x00\x13\x0f\x00\x00"), st))
			c.Close()
		}
	}()
	t.Cleanup(func() { f.unix.Close(); f.setMode(0) })
	return f
}

func (f *fakeDaemon) process(pid, name string) {
	os.MkdirAll(filepath.Join(f.ctl.proc, pid, "fd"), 0o755)
	os.WriteFile(filepath.Join(f.ctl.proc, pid, "comm"), []byte(name+"\n"), 0o644)
}

func (f *fakeDaemon) client(on bool) {
	p := filepath.Join(f.ctl.proc, "9", "fd", "7")
	os.Remove(p)
	if on {
		os.Symlink("/run/dlt-files/dltpipes/dlt20", p)
	}
}

func (f *fakeDaemon) netState(open bool) {
	s := "sl local_address rem_address st\n"
	if open {
		s += fmt.Sprintf(" 0: 00000000:%04X 00000000:0000 0A 0 0\n", f.ctl.port)
	}
	os.WriteFile(filepath.Join(f.ctl.proc, "net", "tcp"), []byte(s), 0o644)
}

func (f *fakeDaemon) setMode(m byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.modes = append(f.modes, m)
	if m == 1 && f.tcp == nil && !f.deadEnd {
		l, err := net.Listen("tcp", f.ctl.addr())
		if err != nil {
			f.t.Error(err)
			return
		}
		f.tcp = l
		f.netState(true)
		go func() {
			for {
				c, err := l.Accept()
				if err != nil {
					return
				}
				f.mu.Lock()
				f.conns = append(f.conns, c)
				f.mu.Unlock()
				go f.levels(c)
			}
		}()
	}
	if m != 1 && f.tcp != nil {
		f.tcp.Close()
		f.tcp = nil
		f.netState(false)
		for _, c := range f.conns {
			c.Close()
		}
		f.conns = nil
	}
}

// levels: aapd logs its manoeuvre once verbose is asked for it.
func (f *fakeDaemon) levels(c net.Conn) {
	b := make([]byte, 4096)
	for {
		n, err := c.Read(b)
		if err != nil {
			return
		}
		msgs, _ := splitDLT(b[:n])
		for _, m := range msgs {
			lv := int8(m[30])
			f.mu.Lock()
			f.asked = append(f.asked, fmt.Sprintf("%s=%d", m[22:26], lv))
			f.mu.Unlock()
			c.Write([]byte("\x25\x00\x00\x17HUDT\x26\x01HUDTCTRL\x01\x00\x00\x00\x00"))
			if lv == 6 {
				for i := 0; i < 30; i++ {
					c.Write(dltMsg("AAPD", "CNAV", fmt.Sprintf("Impl::convertToGuidanceEvent:390: Maneuver: NORMAL_RIGHT %02d", i)))
				}
			}
		}
	}
}

func (f *fakeDaemon) got() (modes, asked string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return fmt.Sprint(f.modes), strings.Join(f.asked, " ")
}

func until(t *testing.T, what string, ok func() bool) {
	for i := 0; i < 400; i++ {
		if ok() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("timed out: " + what)
}

// The car on 2026-12-30: the port closed at the start, the unit closing it again later, the service stopped.
func TestDltOpensClosedPort(t *testing.T) {
	tendEvery = 100 * time.Millisecond
	defer func() { tendEvery = 5 * time.Second }()
	f := newFake(t)
	in := newInside()
	in.ctl = f.ctl
	var mu sync.Mutex
	var lines []string
	in.fwd = func(src, text string) { mu.Lock(); lines = append(lines, src+" "+text); mu.Unlock() }
	count := func() int { mu.Lock(); defer mu.Unlock(); return len(lines) }
	go in.forward()
	done := make(chan bool)
	go func() { in.dltLoop(); close(done) }()
	until(t, "aapd's lines", func() bool { return count() >= 30 })
	mu.Lock()
	for i := 0; i < 30; i++ {
		if !strings.HasSuffix(lines[i], fmt.Sprintf("NORMAL_RIGHT %02d", i)) {
			t.Fatalf("out of order at %d: %s", i, lines[i])
		}
	}
	mu.Unlock()
	ev := in.event()
	if ev["dltOk"] != true || ev["dltOurs"] != true || !strings.Contains(ev["dlt"].(string), "opened by hud-turn-d") || ev["levelOk"].(int) < 1 {
		t.Fatalf("%v", ev)
	}
	if b, _ := os.ReadFile(f.ctl.note); string(b) != "2" {
		t.Fatalf("note %q", b)
	}
	// a new aapd (the phone came back): asked again
	_, before := f.got()
	os.RemoveAll(filepath.Join(f.ctl.proc, "20"))
	f.process("31", "aapd")
	until(t, "asked again", func() bool { _, a := f.got(); return len(a) > len(before) })
	// standby: the unit switches the log off; opened again by itself
	n := count()
	f.setMode(0)
	until(t, "opened again", func() bool { return count() > n })
	in.stop()
	m, a := f.got()
	if !strings.HasSuffix(m, " 2]") || !strings.HasSuffix(a, "AAPD=-1") {
		t.Fatalf("not put back: %s %s", m, a)
	}
	if f.ctl.listening() {
		t.Fatal("port left open")
	}
	if _, err := os.Stat(f.ctl.note); err == nil {
		t.Fatal("note left")
	}
	select {
	case <-done:
	case <-time.After(20 * time.Second):
		t.Fatal("the loop goes on after the stop")
	}
}

func TestDltOpenRules(t *testing.T) {
	f := newFake(t)
	// no program registered: the daemon must get nothing
	f.client(false)
	if _, err := f.ctl.open(); err != errNoClient {
		t.Fatal(err)
	}
	f.client(true)
	// refused, or yes and no port: said, and nothing left changed
	f.refuse = true
	if _, err := f.ctl.open(); err == nil {
		t.Fatal("refused, yet open")
	}
	f.refuse = false
	os.Remove(f.ctl.note)
	f.deadEnd = true
	if _, err := f.ctl.open(); err == nil {
		t.Fatal("no port, yet open")
	}
	if m, _ := f.got(); m != "[1 2]" {
		t.Fatal(m)
	}
	f.deadEnd = false
	// somebody else's: used, never closed
	f.setMode(1)
	ours, err := f.ctl.open()
	if err != nil || ours {
		t.Fatal(ours, err)
	}
	if err := f.ctl.close(); err != nil || !f.ctl.listening() {
		t.Fatal("closed another's port", err)
	}
	if _, err := f.ctl.open(); err == nil {
		t.Fatal("opened while stopping")
	}
	// killed with the port open: its next start still puts it back
	f.ctl.over = false
	os.WriteFile(f.ctl.note, []byte("0"), 0o600)
	if ours, _ := f.ctl.open(); !ours {
		t.Fatal("note not seen")
	}
	f.ctl.close()
	if f.ctl.listening() {
		t.Fatal("left open")
	}
}

func TestModeWas(t *testing.T) {
	f := newFake(t)
	if f.ctl.modeWas() != dltModeBuffer {
		t.Fatal("newest lifecycle, newest line")
	}
	os.WriteFile(filepath.Join(f.ctl.trace, "12_LTM.idlt"), []byte("2026/12/30 10:00:00 7000 Sending logmode OFF to daemon successful \n"), 0o644)
	if f.ctl.modeWas() != dltModeOff {
		t.Fatal("the manager's newer record")
	}
	f.ctl.trace = "/nonexistent"
	if f.ctl.modeWas() != dltModeOff {
		t.Fatal("unknown is off")
	}
}
