// sugar-buttongate.so ("iDrive Buttons AA service"): nav-buttongate 0.2.7 by shakhid (github.com/shakhid/idrive7-apps, MIT) under its own
// name and folders, so that it can stand beside the original, with one more button: OPTION (byte 2, the gate's words "opt" and "opt+").
// Byte 2 is OPTION by elimination (1 MENU, 2 BACK, 4 COM, 5 MEDIA, 6 NAV, 7 MAP; 8 is never filled): log lines tell.
// Everything below is the original's text.
//
// nav-buttongate.so ("iDrive Buttons Service") - lets an app (Auto Drive Mode) have a short press of NAV or MAP to itself,
// so that BMW's map does not come up first (and flash) before the app opens CarPlay or another screen.
//
// Loaded into the HMI (HmiMain3D) with LD_PRELOAD, the same way as mgu-inputgate.so from cauliflowermossgrape's
// kit (kit/renderd/inputgate): systemd drop-in + boot guard (guard.sh) that leaves the library out after two
// starts in a row where the HMI did not come up healthy with it. The same hook: CommonAPI-SomeIP's
// Connection::handleProxyReceive (every notification for the HMI's proxies passes there); the next definition is
// called with dlsym(RTLD_NEXT), so both libraries work together.
//
// The buttons (0.1.0's log, BMW G30): FrontCCU (service 0xb508) event 0x8001, one byte per button, byte i =
// frontOperationButton(i+1): 00 not pressed, 01 pressed, 02 held (after 2 s), 07 not filled (button 8). NAV is byte 5,
// MAP byte 6, COM byte 3, MEDIA byte 4 (0.2.1). The HMI opens its map (or its menu) on 01. Apps get their own copy of the event, over their own connection: only the
// HMI's copy is changed here.
//
// The gate: /run/sugar-buttongate/gate (tmpfs, made by guard.sh), touched every ~200 ms by the app while it wants the
// keys; its words "nav", "map", "com", "media" name them. Fresh (younger than GATE_MS) when a key goes down: that press is hidden from
// the HMI (01 -> 00). Held until the car says 02 (2 s): then the HMI gets the press (01) after all, so a long press
// still opens BMW's map; from then on it gets the real bytes. "nav+" / "map+" (and "com+", "media+"): hidden also when held (the app has its
// own action for the hold). Let go before: the HMI saw nothing, the app acts on the
// release. The app gone, hung or the file old: the gate is open, everything as without this library.
//
// Written down, to /var/opt/sugar-buttongate/log/hmi.log (NAV Probe shows it in its QR events): the starts, the first
// time each service/method pair passes the hook, each change of FrontCCU's buttons (repeats are not written) and
// what was done with NAV and MAP. At most MAX_LINES lines per HMI start, LOG_MAX bytes per file (then .1).
// 0.2.3 (log only, for the voice key): the steering wheel's keys (SteeringWheelPushButton, service 0xb505) as they
// change: "wheel" lines; not the menu key, the roller's steps and its press (0x8005, 0x8007, 0x8008). Never changed, but the voice key:
// 0.2.4: the voice key (event 0x8004, one byte: 01 pressed, 00 let go; the HMI itself tells a press from a hold, BMW's
// assistant starts when a short press is let go, Siri while the key is held). With the gate's word "voice" (the app writes
// it while an iPhone is on CarPlay) the two change places. A press is kept from the HMI; let go within VOICE_HOLD_MS: the
// HMI gets a held key (01, then 00 VOICE_SIRI_MS later: Siri); still held then: it gets a short press (01, 00: BMW).
// What the HMI gets later than the car sent it goes in ahead of another message on the same connection (its own thread,
// between two messages, as if the car had sent it): never from a thread of ours. So only while messages come often enough
// there (VOICE_GAP_MS); else the press is the HMI's as it is, with a line in the log. A script once begun is always
// finished, the gate old or not: the HMI is never left with a key that stays pressed.
// 0.2.5: a press while the HMI is still told "held" stops Siri: the hold ends (not before VOICE_STOP_MS, when Siri is there: a
// shorter one would be BMW's assistant), then the HMI gets a short press. While Siri is on the app writes "speech" instead of
// "voice": every press is the HMI's as it is.
// 0.2.5, the joystick held (event 0x8002, byte 4: 0 centre, 1 / 2 north short / long, 4 / 5 east, 7 / 8 south, 10 / 11 west): BMW
// acts on a tilt when it is let go, also after the app's own action for the hold. The gate's words "tn700", "te700", "ts700",
// "tw700" name the tilts the app has an action for, with its hold time in ms. Such a tilt is kept from the HMI: let go earlier, the
// HMI gets the car's own two messages then (the tilt, and TILT_TAP_MS later its end); held that long, it never hears of it.
// Errors are swallowed: nothing here may break the HMI.
#include <vsomeip/vsomeip.hpp>   // compat (v2) API, as used by CommonAPI-SomeIP 3.1.12

#include <dlfcn.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include <memory>

namespace {

#ifndef SBG_LOG_DIR                       // (the test builds it with its own folder)
#define SBG_LOG_DIR "/var/opt/sugar-buttongate/log"
#endif
const char *LOG_DIR = SBG_LOG_DIR;
const char *LOG_FILE = SBG_LOG_DIR "/hmi.log";
const char *LOG_OLD = SBG_LOG_DIR "/hmi.log.1";
const long LOG_MAX = 64 * 1024;          // with the one old file 128 KB in all, as the apps' logs
const int MAX_LINES = 5000;
const int MAX_PAIRS = 400;
const unsigned MAX_HEX = 48;               // payload bytes written per line
const uint16_t SVC_CCU = 0xb508, EVT_BUTTONS = 0x8001, EVT_ROTARY = 0x8002;
const uint16_t SVC_WHEEL = 0xb505, EVT_MENU = 0x8005, EVT_STEPS = 0x8007, EVT_ROLLER = 0x8008;
struct Wheel { uint16_t m; uint8_t n, d[8]; };
Wheel g_wheel[16];                         // each of the wheel's events as last written down
int g_nwheel;
#ifndef SBG_GATE                           // (the test builds it with its own file)
#define SBG_GATE "/run/sugar-buttongate/gate"
#endif
const char *GATE_FILE = SBG_GATE;
#ifndef SBG_PRESS
#define SBG_PRESS "/run/sugar-buttongate/press"
#endif
const char *PRESS_FILE = SBG_PRESS;
#ifndef SBG_TURN
#define SBG_TURN "/run/sugar-buttongate/turn"
#endif
const char *TURN_FILE = SBG_TURN;
#ifndef SBG_KEY
#define SBG_KEY "/run/sugar-buttongate/key"
#endif
const char *KEY_FILE = SBG_KEY;
#ifndef SBG_SKIP
#define SBG_SKIP "/run/sugar-buttongate/skip"
#endif
const char *SKIP_FILE = SBG_SKIP;
const long GATE_MS = 600;                  // the gate file older than this: open (the HMI gets every key)
const uint8_t B_NONE = 0x00, B_SHORT = 0x01, B_LONG = 0x02;
struct Key { const char *word, *all; unsigned idx; bool hidden, held_too; uint8_t was; };
// 0.2.1: COM (byte 3) and MEDIA (byte 4) too, for Auto Drive Mode 0.4.4's "Pressing COM" / "Pressing MEDIA"
Key g_keys[] = { { "nav", "nav+", 5, false, false, B_NONE }, { "map", "map+", 6, false, false, B_NONE },
                 { "com", "com+", 3, false, false, B_NONE }, { "media", "media+", 4, false, false, B_NONE },
                 { "opt", "opt+", 2, false, false, B_NONE } };
uint8_t g_last[16];                        // FrontCCU's buttons as last written down
uint32_t g_lastn;
const char *SYM = "_ZN9CommonAPI6SomeIP10Connection18handleProxyReceiveERKSt10shared_ptrIN7vsomeip7messageEE";

// the voice key
const uint16_t EVT_VOICE = 0x8004;
const long VOICE_HOLD_MS = 500;            // held this long: BMW's assistant
const long VOICE_SIRI_MS = 1200;           // how long the HMI sees it held for Siri (in the car Siri was there after 0.9 s)
const long VOICE_STOP_MS = 900;            // pressed again meanwhile: held at least this long, then let go
const long VOICE_NEXT_MS = 60;             // and pressed this long after
const long VOICE_TAP_MS = 150;             // and pressed for BMW's assistant
const long VOICE_GAP_MS = 300;             // the longest silence on the connection in the last 1-2 s
const long VOICE_BUSY_MS = 1000;           // the kept message still used by the HMI: wait at most this long
enum VoiceState { V_IDLE, V_WAIT, V_TAP, V_SIRI, V_AGAIN, V_REST };   // V_AGAIN: Siri's hold is over, the press that stops it comes next; V_REST: all sent, the driver still holds the key
struct Voice {
    VoiceState state;
    bool down;                             // the key itself, as the car says
    void *self;                            // the connection it came on
    long due, from;                        // from: when the HMI got the start of the hold for Siri
    bool again;                            // pressed again meanwhile
    std::shared_ptr<vsomeip::message> *msg;   // the press kept back, sent again later; never destroyed at exit
} g_voice;
// the joystick
const long TILT_TAP_MS = 60;
struct Tilt {
    int dir;                               // as the car says: 0 centre, 1..4 north, east, south, west
    bool kept;                             // not told to the HMI
    long from, hold;
    long due;                              // the end of a short tilt, on its way to the HMI (0 = none)
    void *self;
    std::shared_ptr<vsomeip::message> *down, *up;
} g_tilt;
// 0.2.6: a press of the knob asked for by an app (iDrive Touchpad: a tap with two fingers on the pad). The app writes PRESS_FILE; each new
// time of the file is one press: the HMI gets the knob's last message with "pressed", PRESS_TAP_MS later with "let go". Nothing is given while
// the knob itself is pressed or tilted, or when messages come too rarely to end it in time. Nobody writes the file: nothing here ever happens
const long PRESS_FRESH_MS = 800, PRESS_TAP_MS = 100;
struct Press {
    void *self;
    uint8_t d[16];                         // the knob's last message, as the car sent it
    uint32_t n;
    std::shared_ptr<vsomeip::message> *msg;
    long checked, until, due;              // until: the wish is good till then (0 = none); due: the let go
    long long at;                          // the file's time already seen to
    // 0.2.7: the knob turned for an app (iDrive Touchpad: the frame walks over CarPlay's icons). TURN_FILE holds the steps, "1" or "-1" (at most
    // TURN_MAX), each new time of it is one turn: the HMI gets the last message with the position that much further. shift = all turns so far; it is
    // added to every later position of the car's, so the knob does not seem to jump back when it is turned by hand. Not asked for: nothing is changed
    uint16_t shift;
    int turn;                              // asked for, not yet done
    long turn_until, turned;               // turned: when the last one was (the log gets one line for a row of them)
    long long turn_at;
} g_press;
// 0.2.7: a button pressed for an app (Auto Drive Mode X: a sign drawn on the pad). KEY_FILE holds its name, each new time of the file is one press:
// the HMI gets the buttons' last message with that one down, KEY_TAP_MS later with it up. Not while a button is held, nor when messages come too
// rarely. The app's own copy of the event has nothing of it. Nobody writes the file: nothing here ever happens
const long KEY_TAP_MS = 120;
const char *const KEY_NAMES[] = { "menu", "", "", "com", "media", "nav", "map" };      // by the byte
struct Tap {
    void *self;
    uint8_t d[16];                         // the buttons' last message, as the car sent it
    uint32_t n;
    std::shared_ptr<vsomeip::message> *msg;
    long checked, until, due;
    long long at;
    int want, down;                        // the byte asked for / down now for the HMI, -1 = none
} g_tap = { 0, { 0 }, 0, 0, 0, 0, 0, 0, -1, -1 };
// 1.1.0: the steering wheel's track rocker for an app (SKIP_FILE: "next" or "prev"; each new time of the file is one press). The HMI gets the
// rocker's own last message (SteeringWheelPushButton.statusSearchSwitch1, one byte: 0 none, 1 back, 2 on) with the value, SKIP_TAP_MS later
// with 0: the track changes as from the wheel, whatever plays. Until the car has sent that message once there is nothing to go by.
const uint16_t EVT_SKIP = 0x8003;
const long SKIP_TAP_MS = 120;
struct Skip {
    std::shared_ptr<vsomeip::message> *msg;
    void *self;
    bool car;                              // the rocker itself is pressed
    uint8_t want, down;
    long long at;
    long until, due, checked;
} g_skip;
const int TURN_MAX = 3;
const long TURN_QUIET_MS = 3000;
struct Conn { void *self; long last, from, worst, before; int windows; };
Conn g_conns[8];                           // how often messages come on each connection
int g_nconns;
thread_local bool t_sending;               // our own message is on its way to the HMI

typedef void (*handle_proxy_receive_t)(void *self, const std::shared_ptr<vsomeip::message> &);
handle_proxy_receive_t g_real;

pthread_mutex_t g_mu = PTHREAD_MUTEX_INITIALIZER;
int g_fd = -1;
bool g_failed;
int g_lines;
uint32_t g_pairs[MAX_PAIRS];
int g_npairs;

long mono_ms()
{
    timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1000L + t.tv_nsec / 1000000L;
}

// the wall clock in ms, so NAV Probe can put the lines next to its own events
long now_ms()
{
    timespec t; clock_gettime(CLOCK_REALTIME, &t);
    return t.tv_sec * 1000L + t.tv_nsec / 1000000L;
}

// under g_mu
bool open_log()
{
    if (g_fd >= 0) return true;
    if (g_failed) return false;
    struct stat st;
    if (stat(LOG_DIR, &st) != 0) { g_failed = true; return false; }   // guard.sh makes it; not there: no log
    if (stat(LOG_FILE, &st) == 0 && st.st_size > LOG_MAX) rename(LOG_FILE, LOG_OLD);
    g_fd = open(LOG_FILE, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK, 0644);
    if (g_fd < 0) { g_failed = true; return false; }
    fchmod(g_fd, 0644);                    // NAV Probe (another user) reads it, whatever the HMI's umask is
    return true;
}

// under g_mu
void write_line(const char *s, size_t n)
{
    if (g_lines >= MAX_LINES || !open_log()) return;
    if (++g_lines == MAX_LINES) {
        static const char cap[] = "-- line limit reached, nothing more until the next start\n";
        ssize_t r = write(g_fd, cap, sizeof cap - 1); (void)r;
        return;
    }
    struct stat st;
    if (fstat(g_fd, &st) == 0 && st.st_size > LOG_MAX) {   // full: start a new file, keep one old
        close(g_fd); g_fd = -1;
        rename(LOG_FILE, LOG_OLD);
        if (!open_log()) return;
    }
    ssize_t r = write(g_fd, s, n); (void)r;
}

void log_text(const char *s)
{
    char buf[160];
    int n = snprintf(buf, sizeof buf, "%ld %s\n", now_ms(), s);
    if (n <= 0) return;
    if (n >= int(sizeof buf)) n = sizeof buf - 1;
    pthread_mutex_lock(&g_mu);
    write_line(buf, size_t(n));
    pthread_mutex_unlock(&g_mu);
}

// "new" = the first time this pair passes the hook, "ccu" = a FrontCCU message
void log_msg(const char *what, const std::shared_ptr<vsomeip::message> &msg, bool bytes)
{
    char buf[64 + 3 * MAX_HEX];
    std::shared_ptr<const vsomeip::payload> pl = msg->get_payload();   // read only
    uint32_t len = pl ? pl->get_length() : 0;
    int n = snprintf(buf, sizeof buf, "%ld %s %04x.%04x t%02x i%04x len %u", now_ms(), what,
                     unsigned(msg->get_service()), unsigned(msg->get_method()),
                     unsigned(msg->get_message_type()), unsigned(msg->get_instance()), unsigned(len));
    if (n <= 0 || n >= int(sizeof buf)) return;
    if (bytes && pl && len) {
        const uint8_t *d = pl->get_data();
        buf[n++] = ':';
        for (uint32_t i = 0; d && i < len && i < MAX_HEX && n + 4 < int(sizeof buf); i++)
            n += snprintf(buf + n, sizeof buf - n, " %02x", d[i]);
        if (len > MAX_HEX && n + 5 < int(sizeof buf)) { memcpy(buf + n, " ...", 4); n += 4; }
    }
    buf[n++] = '\n';
    pthread_mutex_lock(&g_mu);
    write_line(buf, size_t(n));
    pthread_mutex_unlock(&g_mu);
}

// true the first time a pair is seen (and while the table has room)
bool first_seen(uint16_t svc, uint16_t m)
{
    uint32_t key = uint32_t(svc) << 16 | m;
    bool fresh = false;
    pthread_mutex_lock(&g_mu);
    int i = 0;
    while (i < g_npairs && g_pairs[i] != key) i++;
    if (i == g_npairs && g_npairs < MAX_PAIRS) { g_pairs[g_npairs++] = key; fresh = true; }
    pthread_mutex_unlock(&g_mu);
    return fresh;
}

// the gate's words, if the file is fresh; looked at most every 50 ms
const char *gate_words()
{
    static long checked = -1000;
    static char words[96];
    long now = mono_ms();
    if (now - checked >= 50) {
        checked = now;
        words[0] = 0;
        struct stat st;
        if (stat(GATE_FILE, &st) == 0) {
            timespec rt; clock_gettime(CLOCK_REALTIME, &rt);
            long age = (rt.tv_sec - st.st_mtim.tv_sec) * 1000L + (rt.tv_nsec - st.st_mtim.tv_nsec) / 1000000L;
            if (age >= 0 && age < GATE_MS) {          // a clock jump backwards opens it (safe side)
                int fd = open(GATE_FILE, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
                if (fd >= 0) {
                    ssize_t n = read(fd, words, sizeof words - 1);
                    close(fd);
                    words[n > 0 ? n : 0] = 0;
                }
            }
        }
    }
    return words;
}

bool gate_has(const char *word) { return strstr(gate_words(), word) != 0; }

// the hold time of a tilt the app has an action for (its word: "tn700"), 0 = the tilt is BMW's
long gate_tilt(int dir)
{
    static const char LETTER[] = " nesw";
    for (const char *p = gate_words(); *p; p++) {
        if ((p == gate_words() || p[-1] == ' ') && p[0] == 't' && p[1] == LETTER[dir]) {
            long ms = 0;
            for (p += 2; *p >= '0' && *p <= '9' && ms < 10000; p++) ms = ms * 10 + (*p - '0');
            return ms >= 100 && ms <= 5000 ? ms : 0;
        }
    }
    return 0;
}

// under g_mu: NAV, MAP, COM and MEDIA for the HMI; true if a byte was changed
bool gate_keys(uint8_t *d, uint32_t n, char *note, size_t cap)
{
    bool changed = false;
    note[0] = 0;
    for (Key &k : g_keys) {
        if (k.idx >= n) continue;
        uint8_t v = d[k.idx];
        bool was = k.was == B_SHORT || k.was == B_LONG;
        if (v == B_SHORT && !was && gate_has(k.word)) {                 // goes down: the app has it
            k.hidden = true;
            k.held_too = gate_has(k.all);
            snprintf(note + strlen(note), cap - strlen(note), " %s hidden%s", k.word, k.held_too ? ", held too" : "");
        }
        if (k.hidden) {
            if (v == B_SHORT || (v == B_LONG && k.held_too)) { d[k.idx] = B_NONE; changed = true; }
            else if (v == B_LONG) {                                     // held 2 s: the HMI's after all
                k.hidden = false; d[k.idx] = B_SHORT; changed = true;
                snprintf(note + strlen(note), cap - strlen(note), " %s held: to BMW", k.word);
            } else k.hidden = false;                                    // let go (or not filled)
        }
        k.was = v;
    }
    return changed;
}

// the wheel's keys: read only, a line per change; true = a new value
bool wheel_changed(uint16_t m, const uint8_t *d, uint32_t n)
{
    Wheel w; memset(&w, 0, sizeof w);
    w.m = m; w.n = uint8_t(n > sizeof w.d ? sizeof w.d : n);
    if (d) memcpy(w.d, d, w.n);
    bool fresh = false;
    pthread_mutex_lock(&g_mu);
    int i = 0;
    while (i < g_nwheel && g_wheel[i].m != m) i++;
    if (i < 16 && (i == g_nwheel || g_wheel[i].n != w.n || memcmp(g_wheel[i].d, w.d, sizeof w.d) != 0)) {
        if (i == g_nwheel) g_nwheel++;
        g_wheel[i] = w; fresh = true;
    }
    pthread_mutex_unlock(&g_mu);
    return fresh;
}

void look_wheel(const std::shared_ptr<vsomeip::message> &msg, uint16_t m)
{
    if (m == EVT_MENU || m == EVT_STEPS || m == EVT_ROLLER) return;
    std::shared_ptr<const vsomeip::payload> pl = msg->get_payload();
    if (pl && wheel_changed(m, pl->get_data(), pl->get_length())) log_msg("wheel", msg, true);
}

// under g_mu: a message came on this connection
void count_traffic(void *self, long now)
{
    int i = 0;
    while (i < g_nconns && g_conns[i].self != self) i++;
    if (i == g_nconns) {
        if (g_nconns == int(sizeof g_conns / sizeof g_conns[0])) return;
        Conn c = { self, now, now, 0, 0, 0 };
        g_conns[g_nconns++] = c;
        return;
    }
    Conn &c = g_conns[i];
    if (now - c.last > c.worst) c.worst = now - c.last;
    c.last = now;
    if (now - c.from >= 1000) { c.before = c.worst; c.worst = 0; c.from = now; if (c.windows < 2) c.windows++; }
}

// under g_mu: the longest silence lately, -1 = not known yet
long worst_gap(void *self)
{
    for (int i = 0; i < g_nconns; i++)
        if (g_conns[i].self == self) return g_conns[i].windows ? (g_conns[i].worst > g_conns[i].before ? g_conns[i].worst : g_conns[i].before) : -1;
    return -1;
}

// under g_mu
void voice_done()
{
    g_voice.state = g_voice.down ? V_REST : V_IDLE;
    if (g_voice.msg) g_voice.msg->reset();
}

// before each message on the voice key's connection: what is due for the HMI goes in first
void voice_tick(void *self)
{
    if (t_sending) return;
    std::shared_ptr<vsomeip::message> m;
    uint8_t v = 0;
    const char *note = 0;
    long now = mono_ms();
    pthread_mutex_lock(&g_mu);
    count_traffic(self, now);
    Voice &k = g_voice;
    if ((k.state == V_WAIT || k.state == V_TAP || k.state == V_SIRI || k.state == V_AGAIN) && k.self == self && now >= k.due &&
        (k.msg->use_count() == 1 || now >= k.due + VOICE_BUSY_MS)) {
        m = *k.msg;
        if (k.state == V_WAIT) { v = 1; k.state = V_TAP; k.due = now + VOICE_TAP_MS; note = "voice held: short press to BMW"; }
        else if (k.state == V_SIRI && k.again) { k.state = V_AGAIN; k.due = now + VOICE_NEXT_MS; note = "voice: Siri let go, pressed again"; }
        else if (k.state == V_AGAIN) { v = 1; k.state = V_TAP; k.due = now + VOICE_TAP_MS; note = "voice: short press to stop Siri"; }
        else { note = k.state == V_TAP ? "voice: short press let go" : "voice: Siri let go"; voice_done(); }
    }
    pthread_mutex_unlock(&g_mu);
    if (!m) return;
    log_text(note);
    std::shared_ptr<vsomeip::payload> pl = m->get_payload();
    pl->set_data(&v, 1);
    t_sending = true;
    try { if (g_real) g_real(self, m); } catch (...) { /* never break the HMI */ }
    t_sending = false;
}

// the voice key's own message; true = not for the HMI
bool voice_key(void *self, const std::shared_ptr<vsomeip::message> &msg)
{
    if (msg->get_message_type() != vsomeip::message_type_e::MT_NOTIFICATION) return false;
    std::shared_ptr<vsomeip::payload> pl = msg->get_payload();
    if (!pl || pl->get_length() != 1) return false;
    const uint8_t *d = static_cast<const vsomeip::payload &>(*pl).get_data();
    if (!d) return false;
    const uint8_t v = *d;
    char note[96];
    note[0] = 0;
    bool hide = false, held = false;
    long now = mono_ms();
    pthread_mutex_lock(&g_mu);
    Voice &k = g_voice;
    const bool was = k.down;
    k.down = v == 1;
    if (v > 1) {                                       // not valid: the HMI's; a press not told yet is forgotten
        if (k.state == V_WAIT || k.state == V_REST) voice_done();
    } else if (k.state == V_IDLE) {
        if (v == 1 && !was && gate_has("voice")) {
            long gap = worst_gap(self);
            if (gap >= 0 && gap <= VOICE_GAP_MS) {
                if (!k.msg) k.msg = new std::shared_ptr<vsomeip::message>();
                *k.msg = msg;
                k.self = self; k.due = now + VOICE_HOLD_MS; k.state = V_WAIT;
                hide = true;
                snprintf(note, sizeof note, "voice pressed: kept, longest gap %ld ms", gap);
            } else snprintf(note, sizeof note, "voice left to BMW: longest gap %ld ms", gap);
        }
    } else if (k.state == V_WAIT && v == 0) {          // let go early: the HMI gets it as the start of a hold
        k.state = V_SIRI; k.due = now + VOICE_SIRI_MS; k.from = now; k.again = false;
        held = true;
        snprintf(note, sizeof note, "voice short: hold to the HMI (Siri)");
    } else {                                           // repeats, and whatever comes while the HMI is being told
        hide = true;
        if (k.state == V_SIRI && v == 1 && !was && !k.again) {
            k.again = true;
            const long stop = k.from + VOICE_STOP_MS;
            if (stop < k.due) k.due = stop;            // sent with the next message, at once if that is over
        }
        if (k.state == V_REST && v == 0) voice_done();
    }
    pthread_mutex_unlock(&g_mu);
    if (note[0]) log_text(note);
    if (held) { const uint8_t one = 1; pl->set_data(&one, 1); }
    return hide;
}

void send_on(void *self, const std::shared_ptr<vsomeip::message> &m)
{
    t_sending = true;
    try { if (g_real) g_real(self, m); } catch (...) { /* never break the HMI */ }
    t_sending = false;
}

// the end of a short tilt: due, or before any other message of the knob (now = true)
void tilt_tick(void *self, bool now)
{
    if (t_sending) return;
    std::shared_ptr<vsomeip::message> m;
    pthread_mutex_lock(&g_mu);
    if (g_tilt.due && g_tilt.self == self && (now || mono_ms() >= g_tilt.due)) { m.swap(*g_tilt.up); g_tilt.due = 0; }
    pthread_mutex_unlock(&g_mu);
    if (m) send_on(self, m);
}

// [0] of the knob's message counts them, 0..14 or a whole byte
uint8_t next_count(uint8_t c) { return c < 15 ? uint8_t((c + 1) % 15) : uint8_t(c + 1); }

// under g_mu: a new time of the file f, younger than PRESS_FRESH_MS -> until when the wish is good, else 0. seen: the time already seen to
long wish(const char *f, long long &seen, long now, char *text, size_t cap)
{
    struct stat st;
    if (lstat(f, &st) != 0 || !S_ISREG(st.st_mode)) return 0;
    const long long at = st.st_mtim.tv_sec * 1000000000LL + st.st_mtim.tv_nsec;
    if (at == seen) return 0;
    if (text) {
        const int fd = open(f, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
        const ssize_t n = fd < 0 ? 0 : read(fd, text, cap - 1);
        if (fd >= 0) close(fd);
        if (n <= 0) return 0;                          // being written: looked at again
        text[n] = 0;
    }
    seen = at;
    const long age = now_ms() - long(at / 1000000LL);
    return age > -50 && age < PRESS_FRESH_MS ? now + PRESS_FRESH_MS - age : 0;
}

// the position [1..2] further by s; ffff would mean "not filled"
void shift_by(uint8_t *d, uint16_t s)
{
    const uint16_t v = uint16_t((d[1] << 8 | d[2]) + s);
    d[1] = uint8_t(v >> 8); d[2] = uint8_t(v);
}
bool filled(const uint8_t *d) { return !(d[1] == 0xff && d[2] == 0xff) && !(d[3] == 15 && d[4] == 15); }

// before each message on the knob's connection: the press an app asked for, and its end; and the turns
void press_tick(void *self)
{
    if (t_sending) return;
    std::shared_ptr<vsomeip::message> m;
    uint8_t d[16];
    uint32_t n = 0;
    const char *note = 0;
    const long now = mono_ms();
    pthread_mutex_lock(&g_mu);
    Press &k = g_press;
    if (k.msg && *k.msg && k.self == self) {
        if (k.due) {
            if (now >= k.due && (k.msg->use_count() == 1 || now >= k.due + VOICE_BUSY_MS)) { k.d[3] = 0; k.due = 0; m = *k.msg; }
        } else {
            if (now - k.checked >= 50) {
                k.checked = now;
                if (const long u = wish(PRESS_FILE, k.at, now, 0, 0)) k.until = u;
                char b[8] = "";
                if (const long u = wish(TURN_FILE, k.turn_at, now, b, sizeof b)) {
                    const int v = b[0] == '-' ? '0' - b[1] : b[0] - '0';
                    if (v >= -TURN_MAX && v <= TURN_MAX && v) { k.turn_until = u; k.turn = v; }
                }
            }
            if (k.turn) {                              // before a press asked for after it
                const long gap = worst_gap(self);
                const bool quiet = now - k.turned > TURN_QUIET_MS || !k.turned;
                if (k.d[3] || k.d[4] || g_tilt.due || !filled(k.d)) { k.turn = 0; note = "knob: not turned, it is in use"; }
                else if (gap < 0 || gap > VOICE_GAP_MS) { k.turn = 0; note = "knob: not turned, too few messages"; }
                else if (k.msg->use_count() == 1) {
                    uint16_t s = uint16_t(k.turn);
                    shift_by(k.d, s);
                    if (!filled(k.d)) { const uint16_t one = uint16_t(k.turn > 0 ? 1 : -1); shift_by(k.d, one); s = uint16_t(s + one); }
                    k.shift = uint16_t(k.shift + s);
                    k.turn = 0; k.turned = now; m = *k.msg;
                    if (quiet) note = "knob: turned for the app";
                } else if (now >= k.turn_until) { k.turn = 0; note = "knob: not turned, the HMI is busy"; }
            } else
            if (k.until) {
                const long gap = worst_gap(self);
                if (k.d[3] || k.d[4] || g_tilt.due) { k.until = 0; note = "knob: not pressed, it is in use"; }
                else if (gap < 0 || gap > VOICE_GAP_MS) { k.until = 0; note = "knob: not pressed, too few messages"; }
                else if (k.msg->use_count() == 1) { k.until = 0; k.d[3] = 1; k.due = now + PRESS_TAP_MS; m = *k.msg; note = "knob: pressed for the app"; }
                else if (now >= k.until) { k.until = 0; note = "knob: not pressed, the HMI is busy"; }
            }
        }
        if (m) { k.d[0] = next_count(k.d[0]); n = k.n; memcpy(d, k.d, n); }
    }
    pthread_mutex_unlock(&g_mu);
    if (note) log_text(note);
    if (!m) return;
    m->get_payload()->set_data(d, n);
    send_on(self, m);
}

// under g_mu: is one of the buttons down in this message
bool any_down(const uint8_t *d, uint32_t n)
{
    for (uint32_t i = 0; i < n; i++) if (d[i] == B_SHORT || d[i] == B_LONG) return true;
    return false;
}

// before each message on the buttons' connection: the button an app asked for, and its end
void key_tick(void *self)
{
    if (t_sending) return;
    std::shared_ptr<vsomeip::message> m;
    uint8_t d[16];
    uint32_t n = 0;
    char note[64];
    note[0] = 0;
    const long now = mono_ms();
    pthread_mutex_lock(&g_mu);
    Tap &k = g_tap;
    if (k.msg && *k.msg && k.self == self) {
        if (k.down >= 0) {
            if (now >= k.due && (k.msg->use_count() == 1 || now >= k.due + VOICE_BUSY_MS)) { k.down = -1; n = k.n; memcpy(d, k.d, n); m = *k.msg; }
        } else {
            if (now - k.checked >= 50) {
                k.checked = now;
                char b[12] = "";
                if (const long u = wish(KEY_FILE, k.at, now, b, sizeof b)) {
                    b[strcspn(b, "\n ")] = 0;
                    k.want = -1;
                    for (int i = 0; b[0] && i < int(sizeof KEY_NAMES / sizeof KEY_NAMES[0]); i++) if (strcmp(b, KEY_NAMES[i]) == 0) { k.want = i; k.until = u; }
                }
            }
            if (k.want >= 0) {
                const long gap = worst_gap(self);
                const char *w = KEY_NAMES[k.want];
                if (any_down(k.d, k.n)) { snprintf(note, sizeof note, "button: %s not pressed, a button is held", w); k.want = -1; }
                else if (gap < 0 || gap > VOICE_GAP_MS) { snprintf(note, sizeof note, "button: %s not pressed, too few messages", w); k.want = -1; }
                else if (k.msg->use_count() == 1) {
                    snprintf(note, sizeof note, "button: %s pressed for the app", w);
                    k.down = k.want; k.want = -1; k.due = now + KEY_TAP_MS;
                    n = k.n; memcpy(d, k.d, n); d[k.down] = B_SHORT; m = *k.msg;
                } else if (now >= k.until) { snprintf(note, sizeof note, "button: %s not pressed, the HMI is busy", w); k.want = -1; }
            }
        }
    }
    pthread_mutex_unlock(&g_mu);
    if (note[0]) log_text(note);
    if (!m) return;
    m->get_payload()->set_data(d, n);
    send_on(self, m);
}

// the buttons' own message, after look(): remembered for the next one. In the middle of ours: with no button down it is "still down" for the HMI too (the
// car repeats it often), else ours ends first
void key_look(void *self, const std::shared_ptr<vsomeip::message> &msg)
{
    if (t_sending || !msg || msg->get_service() != SVC_CCU || msg->get_method() != EVT_BUTTONS || msg->get_message_type() != vsomeip::message_type_e::MT_NOTIFICATION) return;
    std::shared_ptr<vsomeip::payload> pl = msg->get_payload();
    const uint32_t n = pl ? pl->get_length() : 0;
    if (n < 7 || n > sizeof g_tap.d) return;
    std::shared_ptr<vsomeip::message> end;
    uint8_t d[16], own[16];
    uint32_t len = 0;
    memcpy(own, static_cast<const vsomeip::payload &>(*pl).get_data(), n);
    bool still = false;
    pthread_mutex_lock(&g_mu);
    Tap &k = g_tap;
    // g_last: the car's bytes, before a press was hidden from the HMI
    const bool held = any_down(own, n) || any_down(g_last, g_lastn);
    if (k.down >= 0 && k.self == self) {
        if (held) { len = k.n; memcpy(d, k.d, len); end = *k.msg; k.down = -1; }
        else { still = true; }
    }
    if (!k.msg) k.msg = new std::shared_ptr<vsomeip::message>();
    memcpy(k.d, held ? g_last : own, n);
    k.n = n; k.self = self; *k.msg = msg;
    if (still) own[k.down] = B_SHORT;
    pthread_mutex_unlock(&g_mu);
    if (end) { end->get_payload()->set_data(d, len); send_on(self, end); }
    if (still) pl->set_data(own, n);
}

// before each message on the connection of the wheel's rocker (any connection while it is not known): the press an app asked for, and its end
void skip_tick(void *self)
{
    if (t_sending) return;
    std::shared_ptr<vsomeip::message> m;
    uint8_t v = 0;
    const char *note = 0;
    const long now = mono_ms();
    pthread_mutex_lock(&g_mu);
    Skip &k = g_skip;
    const bool known = k.msg && *k.msg;
    if (k.down) {
        if (k.self == self && now >= k.due && (k.msg->use_count() == 1 || now >= k.due + VOICE_BUSY_MS)) { k.down = 0; m = *k.msg; }
    } else {
        if (now - k.checked >= 50) {
            k.checked = now;
            char b[8] = "";
            if (const long u = wish(SKIP_FILE, k.at, now, b, sizeof b)) { k.want = strncmp(b, "next", 4) == 0 ? 2 : strncmp(b, "prev", 4) == 0 ? 1 : 0; k.until = u; }
        }
        if (k.want && !known) { k.want = 0; note = "skip: not pressed, the wheel's rocker is not known yet"; }
        else if (k.want && k.self == self) {
            const long gap = worst_gap(self);
            if (k.car) { k.want = 0; note = "skip: not pressed, the rocker is in use"; }
            else if (gap < 0 || gap > VOICE_GAP_MS) { k.want = 0; note = "skip: not pressed, too few messages"; }
            else if (k.msg->use_count() == 1) { v = k.down = k.want; k.want = 0; k.due = now + SKIP_TAP_MS; m = *k.msg; note = v == 2 ? "skip: next pressed for the app" : "skip: prev pressed for the app"; }
            else if (now >= k.until) { k.want = 0; note = "skip: not pressed, the HMI is busy"; }
        }
    }
    pthread_mutex_unlock(&g_mu);
    if (note) log_text(note);
    if (!m) return;
    m->get_payload()->set_data(&v, 1);
    send_on(self, m);
}

// the rocker's own message: remembered for the next press. In the middle of ours: ours ends first
void skip_look(void *self, const std::shared_ptr<vsomeip::message> &msg)
{
    if (t_sending || !msg || msg->get_service() != SVC_WHEEL || msg->get_method() != EVT_SKIP || msg->get_message_type() != vsomeip::message_type_e::MT_NOTIFICATION) return;
    std::shared_ptr<vsomeip::payload> pl = msg->get_payload();
    if (!pl || pl->get_length() != 1) return;
    const uint8_t v = *static_cast<const vsomeip::payload &>(*pl).get_data();
    std::shared_ptr<vsomeip::message> end;
    pthread_mutex_lock(&g_mu);
    Skip &k = g_skip;
    if (k.down && k.self == self && v) { end = *k.msg; k.down = 0; }
    else if (k.down) k.down = 0;                       // the car's own "none" ends it
    if (!k.msg) k.msg = new std::shared_ptr<vsomeip::message>();
    *k.msg = msg; k.self = self; k.car = v == 1 || v == 2;
    pthread_mutex_unlock(&g_mu);
    if (end) { const uint8_t none = 0; end->get_payload()->set_data(&none, 1); send_on(self, end); }
}

// the knob's own message, once an app has turned the knob: its position goes on from there
void turn_shift(void *self, const std::shared_ptr<vsomeip::message> &msg)
{
    if (t_sending || !msg || msg->get_service() != SVC_CCU || msg->get_method() != EVT_ROTARY || msg->get_message_type() != vsomeip::message_type_e::MT_NOTIFICATION) return;
    std::shared_ptr<vsomeip::payload> pl = msg->get_payload();
    const uint32_t n = pl ? pl->get_length() : 0;
    uint8_t d[16];
    if (n < 5 || n > sizeof d) return;
    memcpy(d, static_cast<const vsomeip::payload &>(*pl).get_data(), n);
    pthread_mutex_lock(&g_mu);
    const uint16_t s = g_press.self == self ? g_press.shift : 0;
    pthread_mutex_unlock(&g_mu);
    if (!s || !filled(d)) return;
    shift_by(d, s);
    pl->set_data(d, n);
}

// the knob's own message: remembered for the next press. One that comes in the middle of ours: ours ends first (the car's may be kept from the HMI)
void press_look(void *self, const std::shared_ptr<vsomeip::message> &msg)
{
    if (t_sending || !msg || msg->get_service() != SVC_CCU || msg->get_method() != EVT_ROTARY || msg->get_message_type() != vsomeip::message_type_e::MT_NOTIFICATION) return;
    std::shared_ptr<vsomeip::payload> pl = msg->get_payload();
    const uint32_t n = pl ? pl->get_length() : 0;
    if (n < 5 || n > sizeof g_press.d) return;
    std::shared_ptr<vsomeip::message> end;
    uint8_t d[16];
    uint32_t len = 0;
    pthread_mutex_lock(&g_mu);
    Press &k = g_press;
    if (k.due && k.self == self) { k.d[3] = 0; k.d[0] = next_count(k.d[0]); len = k.n; memcpy(d, k.d, len); end = *k.msg; }
    if (!k.msg) k.msg = new std::shared_ptr<vsomeip::message>();
    memcpy(k.d, static_cast<const vsomeip::payload &>(*pl).get_data(), n);
    k.n = n; k.self = self; k.due = 0; *k.msg = msg;
    pthread_mutex_unlock(&g_mu);
    if (end) { end->get_payload()->set_data(d, len); send_on(self, end); }
}

// the knob's own message; true = not for the HMI (now)
bool tilt(void *self, const std::shared_ptr<vsomeip::message> &msg)
{
    if (msg->get_message_type() != vsomeip::message_type_e::MT_NOTIFICATION) return false;
    std::shared_ptr<vsomeip::payload> pl = msg->get_payload();
    uint8_t d[16];
    const uint32_t n = pl ? pl->get_length() : 0;
    if (n < 5 || n > sizeof d) return false;
    memcpy(d, static_cast<const vsomeip::payload &>(*pl).get_data(), n);
    tilt_tick(self, true);
    const int dir = d[4] == 0 ? 0 : d[4] <= 11 && d[4] % 3 != 0 ? d[4] / 3 + 1 : -1;       // -1: not known, the HMI's
    std::shared_ptr<vsomeip::message> first;
    const char *note = 0;
    bool hide = false, centre = false;
    pthread_mutex_lock(&g_mu);
    Tilt &k = g_tilt;
    const long now = mono_ms();
    if (!k.down) { k.down = new std::shared_ptr<vsomeip::message>(); k.up = new std::shared_ptr<vsomeip::message>(); }
    if (dir != k.dir) {
        const bool early = k.kept && k.self == self && now - k.from < k.hold;
        if (k.kept && dir == 0) {
            if (early) {
                first.swap(*k.down);
                const long gap = worst_gap(self);
                if (gap >= 0 && gap <= VOICE_GAP_MS) { *k.up = msg; k.due = now + TILT_TAP_MS; hide = true; }      // else both at once
                note = "tilt short: to BMW";
            } else note = "tilt held: kept from BMW";
        }
        k.kept = false;
        k.down->reset();
        const long hold = dir > 0 ? gate_tilt(dir) : 0;
        if (hold) { k.kept = true; k.self = self; k.from = now; k.hold = hold; *k.down = msg; hide = true; }
        k.dir = dir;
    } else if (k.kept) centre = true;                  // the knob turned, or the car says "long": the rest of it is the HMI's
    pthread_mutex_unlock(&g_mu);
    if (note) log_text(note);
    if (first) send_on(self, first);
    if (centre) { d[4] = 0; pl->set_data(d, n); }
    return hide;
}

// true = not for the HMI (the voice key and the joystick only)
bool look(void *self, const std::shared_ptr<vsomeip::message> &msg)
{
    if (!msg) return false;
    uint16_t svc = msg->get_service(), m = msg->get_method();
    if (first_seen(svc, m)) log_msg("new", msg, svc == SVC_CCU);
    if (svc == SVC_WHEEL) { look_wheel(msg, m); return m == EVT_VOICE && voice_key(self, msg); }
    if (svc != SVC_CCU) return false;
    if (m == EVT_ROTARY) return tilt(self, msg);
    if (m != EVT_BUTTONS || msg->get_message_type() != vsomeip::message_type_e::MT_NOTIFICATION) {
        log_msg("ccu", msg, true);
        return false;
    }
    std::shared_ptr<vsomeip::payload> pl = msg->get_payload();
    if (!pl) return false;
    uint32_t n = pl->get_length();
    uint8_t d[16];
    if (n < 7 || n > sizeof d) { log_msg("ccu", msg, true); return false; }
    memcpy(d, static_cast<const vsomeip::payload &>(*pl).get_data(), n);
    char note[64];
    pthread_mutex_lock(&g_mu);
    bool fresh = n != g_lastn || memcmp(d, g_last, n) != 0;
    if (fresh) { memcpy(g_last, d, n); g_lastn = n; }
    bool changed = gate_keys(d, n, note, sizeof note);
    pthread_mutex_unlock(&g_mu);
    if (fresh) log_msg(changed ? "key" : "ccu", msg, true);          // the real bytes, before the change
    if (changed) pl->set_data(d, n);
    if (note[0]) log_text(note + 1);
    return false;
}

}  // namespace

// For a look in /proc/<HMI>/maps: what this library is.
extern "C" __attribute__((visibility("default"), used))
const char sugar_buttongate_mode[] = "sugar-buttongate 1.1.0: hides a short NAV/MAP/COM/MEDIA/OPTION press, swaps the voice key, keeps a held joystick, while the gate is fresh; presses and turns the knob, presses a button and the track rocker when asked";

extern "C" void _ZN9CommonAPI6SomeIP10Connection18handleProxyReceiveERKSt10shared_ptrIN7vsomeip7messageEE(
    void *self, const std::shared_ptr<vsomeip::message> &msg)
{
    if (!g_real) g_real = reinterpret_cast<handle_proxy_receive_t>(dlsym(RTLD_NEXT, SYM));
    bool hide = false;
    try { voice_tick(self); tilt_tick(self, false); press_tick(self); key_tick(self); skip_tick(self); turn_shift(self, msg); press_look(self, msg); hide = look(self, msg); key_look(self, msg); skip_look(self, msg); } catch (...) { /* never break the HMI */ }
    if (g_real && !hide) g_real(self, msg);
}

__attribute__((constructor)) static void init()
{
    g_real = reinterpret_cast<handle_proxy_receive_t>(dlsym(RTLD_NEXT, SYM));
    char s[96];
    snprintf(s, sizeof s, "start sugar-buttongate 1.1.0 pid %d hook %s", int(getpid()), g_real ? "ok" : "MISSING");
    log_text(s);
}
