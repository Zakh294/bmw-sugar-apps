// The test's HMI: sends messages through handleProxyReceive as CommonAPI would (through the PLT).
#include <vsomeip/vsomeip.hpp>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <string.h>
#include <vector>
#include <memory>
extern "C" int fake_calls;
extern "C" const void *fake_last;
namespace CommonAPI { namespace SomeIP {
struct Connection { void handleProxyReceive(const std::shared_ptr<vsomeip::message> &m); };
} }
using namespace vsomeip;
struct Pl : payload {
    std::vector<byte_t> d;
    bool operator==(const payload &) { return false; }
    byte_t *get_data() { return d.data(); }   // a look (mgu-inputgate reads this way); a change shows in d
    const byte_t *get_data() const { return d.data(); }
    void set_data(const byte_t *p, length_t n) { written++; d.assign(p, p + n); }
    void set_data(const std::shared_ptr<payload> &) { written++; }
    void set_data(const std::vector<byte_t> &v) { written++; d = v; }
    void set_data(std::vector<byte_t> &&v) { written++; d = v; }
    length_t get_length() const { return length_t(d.size()); }
    void set_capacity(length_t) {}
    bool serialize(serializer *) const { return true; }
    bool deserialize(deserializer *) { return true; }
    int written = 0;
};
struct Msg : message {
    service_t s; method_t m; std::shared_ptr<Pl> p;
    message_t get_message() const { return 0; } void set_message(message_t) {}
    service_t get_service() const { return s; } void set_service(service_t) {}
    instance_t get_instance() const { return 1; } void set_instance(instance_t) {}
    method_t get_method() const { return m; } void set_method(method_t) {}
    length_t get_length() const { return 0; } request_t get_request() const { return 0; }
    client_t get_client() const { return 0; } void set_client(client_t) {}
    session_t get_session() const { return 0; } void set_session(session_t) {}
    protocol_version_t get_protocol_version() const { return 1; }
    interface_version_t get_interface_version() const { return 1; } void set_interface_version(interface_version_t) {}
    message_type_e get_message_type() const { return message_type_e::MT_NOTIFICATION; } void set_message_type(message_type_e) {}
    return_code_e get_return_code() const { return return_code_e::E_OK; } void set_return_code(return_code_e) {}
    bool is_reliable() const { return false; } void set_reliable(bool) {}
    bool is_initial() const { return false; } void set_initial(bool) {}
    bool is_valid_crc() const { return true; } void set_is_valid_crc(bool) {}
    std::shared_ptr<payload> get_payload() const { return p; } void set_payload(std::shared_ptr<payload>) {}
    bool serialize(serializer *) const { return true; } bool deserialize(deserializer *) { return true; }
};
// "seq": lines "<wait ms> <hex bytes>" on stdin, each sent as FrontCCU's buttons (b508.8001); prints the bytes the
// real function got
static int seq(bool any)
{
    CommonAPI::SomeIP::Connection c, other;          // "*" before a line: on another connection
    const bool quiet = getenv("FAKE_SAY") != 0;     // the real function says what it got
    char line[256];
    while (fgets(line, sizeof line, stdin)) {
        char *p = line;
        const bool two = *p == '*';
        if (two) p++;
        long ms = strtol(p, &p, 10);
        if (ms > 0) usleep(useconds_t(ms) * 1000);
        auto msg = std::make_shared<Msg>();
        msg->s = 0xb508; msg->m = 0x8001; msg->p = std::make_shared<Pl>();
        if (any) { msg->s = service_t(strtol(p, &p, 16)); msg->m = method_t(strtol(p, &p, 16)); }
        for (;;) { char *e; long b = strtol(p, &e, 16); if (e == p) break; msg->p->d.push_back(byte_t(b)); p = e; }
        std::shared_ptr<message> mm = msg;
        (two ? other : c).handleProxyReceive(mm);
        if (quiet) continue;
        for (size_t i = 0; i < msg->p->d.size(); i++) printf(i ? " %02x" : "%02x", msg->p->d[i]);
        printf("\n");
        fflush(stdout);
    }
    return 0;
}

int main(int argc, char **argv)
{
    if (argc > 1 && !strcmp(argv[1], "seq")) return seq(false);
    if (argc > 1 && !strcmp(argv[1], "any")) return seq(true);   // "<wait ms> <service> <method> <hex bytes>"
    CommonAPI::SomeIP::Connection c;
    int n = argc > 1 ? atoi(argv[1]) : 3;
    int bad = 0;
    for (int i = 0; i < n; i++) {
        struct { uint16_t s, m; std::vector<byte_t> d; } cases[] = {
            {0xb508, 0x8001, {0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00}},
            {0xb508, 0x8002, {0x05, 0x00, 0x10, 0x00, 0x00}},
            {0x1234, 0x8003, {0xaa}},
        };
        for (auto &k : cases) {
            auto msg = std::make_shared<Msg>();
            msg->s = k.s; msg->m = k.m; msg->p = std::make_shared<Pl>(); msg->p->d = k.d;
            std::shared_ptr<message> mm = msg;
            int before = fake_calls;
            c.handleProxyReceive(mm);
            if (fake_calls != before + 1 || fake_last != msg.get()) bad++;          // passed on, the same message
            if (msg->p->written || msg->p->d != k.d) bad++;                          // untouched
        }
    }
    printf("calls %d bad %d\n", fake_calls, bad);
    return bad ? 1 : 0;
}
