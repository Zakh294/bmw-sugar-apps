// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
//
// dltctl.go - opening the unit's log to this service. The DLT daemon runs all the time, but BMW's build serves its TCP
// port (3490) only while its log mode is ON; it starts, and comes back from standby, with the port closed (2026-12-30
// in the car: "connect: refused", dlt-daemon with no listening socket, so no Android Auto turn reached the app). The
// mode is a control request (service 0xf13: 0 off, 1 on, 2 buffer) on the daemon's own socket,
// /run/dlt-files/dlt-ctrl.sock, the way the unit's dlt-control sends it. Three rules here:
//   - a port that is open already is used and left alone: another tool, or the unit, opened it and closes it;
//   - the daemon gets no control request while no program is registered with it (its dispatcher crashes then): a
//     client's pipe in its open files says one is;
//   - the mode that was is noted before it is changed and put back when the service stops. The note is in /run, outside
//     the service's own folder, so a killed service still finds it on its next start.
//
// The unit's default log level is never touched: only the applications the rules name (AAPD) are asked for more.
//
// How the mode works on this firmware was learned from waze-on-cluster by Robert Nisipeanu (GPL-3.0); no code of it
// is used here.
package main

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	dltModeOff    = 0
	dltModeOn     = 1
	dltModeBuffer = 2
	dltSvcMode    = 0xf13
)

var errNoClient = errors.New("no program registered with dlt-daemon yet")

type dltCtl struct {
	sock  string // the daemon's control socket
	proc  string // /proc
	trace string // the daemon's and the log manager's own records, which name the mode
	note  string // the mode to put back
	port  int
	mu    sync.Mutex
	over  bool // the service is stopping: not opened again
}

func newDltCtl() *dltCtl {
	return &dltCtl{sock: "/run/dlt-files/dlt-ctrl.sock", proc: "/proc", trace: "/run/logntrace", note: "/run/hud-turn-d-dlt-mode", port: 3490}
}

func (c *dltCtl) addr() string { return "127.0.0.1:" + strconv.Itoa(c.port) }

// listening: whether something listens on the port (from /proc: a trial connection would take the buffered log).
func (c *dltCtl) listening() bool {
	want := fmt.Sprintf(":%04X", c.port)
	for _, n := range []string{"tcp", "tcp6"} {
		b, err := os.ReadFile(filepath.Join(c.proc, "net", n))
		if err != nil {
			continue
		}
		for _, l := range strings.Split(string(b), "\n") {
			f := strings.Fields(l)
			if len(f) > 3 && f[3] == "0A" && strings.HasSuffix(strings.ToUpper(f[1]), want) {
				return true
			}
		}
	}
	return false
}

// pidsOf: the processes of that name.
func (c *dltCtl) pidsOf(name string) []string {
	var out []string
	ds, _ := filepath.Glob(filepath.Join(c.proc, "[0-9]*", "comm"))
	for _, f := range ds {
		if readTrim(f) == name {
			out = append(out, filepath.Base(filepath.Dir(f)))
		}
	}
	return out
}

var clientPipe = regexp.MustCompile(`/dltpipes/dlt\d+$`)

// registered: whether the daemon has a program registered (it holds that program's pipe open).
func (c *dltCtl) registered() bool {
	for _, pid := range c.pidsOf("dlt-daemon") {
		fds, _ := filepath.Glob(filepath.Join(c.proc, pid, "fd", "*"))
		for _, f := range fds {
			if l, err := os.Readlink(f); err == nil && clientPipe.MatchString(l) {
				return true
			}
		}
	}
	return false
}

// dltControl: a control request (service id, then its data) with the header the unit's own dlt-control writes: ECU id
// and time stamp, extended header (control request), "APP" / "CON".
func dltControl(service uint32, data []byte) []byte {
	m := []byte("\x35\x00\x00\x00MGHS\x00\x00\x00\x00\x16\x01APP\x00CON\x00")
	id := make([]byte, 4)
	binary.LittleEndian.PutUint32(id, service)
	m = append(append(m, id...), data...)
	binary.BigEndian.PutUint16(m[2:], uint16(len(m)))
	return m
}

// dltReply: the service and the status byte (0 = done) of a control response; ok false for any other message.
func dltReply(m []byte) (service uint32, status byte, ok bool) {
	if len(m) < 4 || m[0]&0x01 == 0 {
		return 0, 0, false
	}
	p := 4
	for _, bit := range []byte{0x04, 0x08, 0x10} {
		if m[0]&bit != 0 {
			p += 4
		}
	}
	if len(m) < p+15 || m[p]&0xfe != 0x26 { // type 3 (control), 2 (response)
		return 0, 0, false
	}
	var bo binary.ByteOrder = binary.LittleEndian
	if m[0]&0x02 != 0 {
		bo = binary.BigEndian
	}
	return bo.Uint32(m[p+10:]), m[p+14], true
}

// setMode: the log mode asked of the daemon; nil once it said it is done.
func (c *dltCtl) setMode(mode byte) error {
	if !c.registered() {
		return errNoClient
	}
	s, err := net.DialTimeout("unix", c.sock, time.Second)
	if errors.Is(err, os.ErrNotExist) {
		return errors.New("no control socket " + c.sock)
	}
	if err != nil {
		return errors.New("control socket: " + dialError(err))
	}
	defer s.Close()
	s.SetDeadline(time.Now().Add(1500 * time.Millisecond))
	if _, err := s.Write(dltControl(dltSvcMode, []byte{mode})); err != nil {
		return errors.New("control socket: " + err.Error())
	}
	var buf []byte
	tmp := make([]byte, 4096)
	for {
		n, err := s.Read(tmp)
		buf = append(buf, tmp[:n]...)
		var msgs [][]byte
		msgs, buf = splitDLT(buf)
		for _, m := range msgs {
			if svc, st, ok := dltReply(m); ok && svc == dltSvcMode {
				if st != 0 {
					return fmt.Errorf("log mode %d refused (%d)", mode, st)
				}
				return nil
			}
		}
		if err == io.EOF {
			return errors.New("dlt-daemon closed without an answer")
		}
		if err != nil {
			return errors.New("no answer from dlt-daemon")
		}
	}
}

var (
	recNum    = regexp.MustCompile(`^(\d+)_(?:dltd|LTM)\.idlt$`)
	recTime   = regexp.MustCompile(`^\S+ \S+ (\d+) `)
	recBuffer = regexp.MustCompile(`Switched to buffer state|Log mode set: BUFFER|Sending logmode BUFFER to daemon successful`)
	recOff    = regexp.MustCompile(`Switched to log mode off|Log mode set: OFF|Sending logmode OFF to daemon successful`)
)

// modeWas: the mode of a daemon whose port is closed (off or buffer), from the newest record that names one; off when
// none does, the quieter of the two.
func (c *dltCtl) modeWas() byte {
	mode, life, at := byte(dltModeOff), -1, int64(-1)
	ds, _ := os.ReadDir(c.trace)
	for _, d := range ds {
		m := recNum.FindStringSubmatch(d.Name())
		if m == nil {
			continue
		}
		n, _ := strconv.Atoi(m[1])
		b, err := os.ReadFile(filepath.Join(c.trace, d.Name()))
		if err != nil || n < life {
			continue
		}
		for _, l := range strings.Split(string(b), "\n") {
			v := byte(dltModeOff)
			if recBuffer.MatchString(l) {
				v = dltModeBuffer
			} else if !recOff.MatchString(l) {
				continue
			}
			t := int64(0)
			if x := recTime.FindStringSubmatch(l); x != nil {
				t, _ = strconv.ParseInt(x[1], 10, 64)
			}
			if n > life || t >= at {
				mode, life, at = v, n, t
			}
		}
	}
	return mode
}

// open: the port open; ours says this service opened it (now, or before it was killed).
func (c *dltCtl) open() (ours bool, err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.over {
		return false, errors.New("stopping")
	}
	if c.listening() {
		_, err := os.Stat(c.note)
		return err == nil, nil
	}
	if len(c.pidsOf("dlt-daemon")) == 0 {
		return false, errors.New("dlt-daemon is not running")
	}
	if !c.registered() {
		return false, errNoClient
	}
	was := c.modeWas()
	if err := os.WriteFile(c.note, []byte{'0' + was}, 0o600); err != nil {
		return false, errors.New("cannot note the log mode: " + err.Error())
	}
	if err := c.setMode(dltModeOn); err != nil {
		if !c.listening() {
			// it may have reached the daemon after all: the mode that was, once more, then the note goes
			c.restore()
			return false, err
		}
		return true, nil
	}
	for i := 0; i < 20; i++ {
		if c.listening() {
			return true, nil
		}
		time.Sleep(50 * time.Millisecond)
	}
	c.restore()
	return false, errors.New("log mode on, but the port stays closed")
}

// close: for good, as the service stops.
func (c *dltCtl) close() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.over = true
	return c.restore()
}

// restore: the mode that was, if this service changed it. The note stays when the daemon did not take it.
func (c *dltCtl) restore() error {
	b, err := os.ReadFile(c.note)
	if err != nil {
		return nil
	}
	mode := byte(dltModeOff)
	if len(b) > 0 && b[0] == '0'+dltModeBuffer {
		mode = dltModeBuffer
	}
	if c.registered() {
		if err := c.setMode(mode); err != nil {
			return err
		}
	}
	return os.Remove(c.note)
}
