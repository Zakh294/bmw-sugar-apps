// The test's stand-in for libCommonAPI-SomeIP: the real handleProxyReceive, which records what it was given.
#include <vsomeip/vsomeip.hpp>
#include <memory>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
extern "C" {
int fake_calls = 0;
const void *fake_last = 0;
}
namespace CommonAPI { namespace SomeIP {
struct Connection { void handleProxyReceive(const std::shared_ptr<vsomeip::message> &m); };
void Connection::handleProxyReceive(const std::shared_ptr<vsomeip::message> &m) { fake_calls++; fake_last = m.get();
    static const bool say = getenv("FAKE_SAY") != 0;          // "<ms> <service> <method> <hex bytes>": what the HMI really got
    if (!say) return;
    timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
    printf("%ld %04x %04x", t.tv_sec * 1000L + t.tv_nsec / 1000000L, unsigned(m->get_service()), unsigned(m->get_method()));
    std::shared_ptr<const vsomeip::payload> p = m->get_payload();
    for (unsigned i = 0; p && i < p->get_length(); i++) printf(" %02x", p->get_data()[i]);
    printf("\n");
}
} }
