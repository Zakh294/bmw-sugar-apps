#!/bin/sh
# iDrive Buttons Service (sugar-buttongate): boot guard for sugar-buttongate.so in the HMI. A copy of mgu-inputgate's guard
# (cauliflowermossgrape/idrive7-apps kit/renderd/inputgate/tool/guard.sh) with our names, and the log folder.
# The HMI: Hmi8 (hmi8.service) on iDrive 8, HmiMain3D (hmi.service) on iDrive 7.
if [ ! -e /usr/bin/HmiMain3D ] && [ -e /usr/bin/Hmi8 ]; then UNIT=hmi8.service; PROC=Hmi8; else UNIT=hmi.service; PROC=HmiMain3D; fi
D=/var/opt/sugar-buttongate; SO=$D/current/sugar-buttongate.so; RUN=/run/sugar-buttongate.env; N=$D/strikes; MAX=2
n=$(cat "$N" 2>/dev/null); case "$n" in ''|*[!0-9]*) n=0;; esac
# a version installed since the count was kept starts it again
v=$(readlink "$D/current" 2>/dev/null)
if [ "$(cat "$D/strikes.version" 2>/dev/null)" != "$v" ]; then n=0; echo 0 > "$N"; echo "$v" > "$D/strikes.version"; fi
other_preload() {   # the HMI's LD_PRELOAD libraries without ours: the unit's Environment= lines and the files its
                    # other drop-ins read (EnvironmentFile=, another preload tool's /run/<id>.env), so both load
    systemctl cat $UNIT --no-pager 2>/dev/null | awk '
        /^# \// { ours = index($0, "sugar-buttongate") > 0; next }
        ours { next }
        /^[ \t]*Environment=/ && index($0, "LD_PRELOAD=") {
            v = substr($0, index($0, "LD_PRELOAD=") + 11)
            q = index(v, "\""); if (q) v = substr(v, 1, q - 1)
            print "lib " v
        }
        /^[ \t]*EnvironmentFile=/ { f = substr($0, index($0, "=") + 1); sub(/^-/, "", f); print "file " f }' |
    while read -r kind v; do
        if [ "$kind" = file ]; then
            [ -f "$v" ] && sed -n 's/^[ \t]*LD_PRELOAD=//p' "$v" | tr -d '"'
        else
            echo "$v"
        fi
    done | tr ':' ' ' | tr ' ' '\n' | grep -v '^$' | grep -v 'sugar-buttongate' | awk '!seen[$0]++' | tr '\n' ' ' | sed 's/ $//'
}
case "${1:-}" in
boot)
    rm -f "$RUN"
    [ -f "$SO" ] || exit 0
    if [ "$n" -ge $MAX ]; then
        echo "sugar-buttongate left out: $PROC did not come up healthy with it $n times in a row (remove and install it again to retry)"
        exit 0
    fi
    mkdir -p "$D/log" && chmod 1777 "$D/log"   # the HMI (any user) writes hmi.log there, NAV Probe reads it
    for f in "$D/log/hmi.log" "$D/log/hmi.log.1"; do   # a larger file of 0.2.1 or older (256 KB each) goes
        [ -f "$f" ] && [ "$(wc -c < "$f")" -gt 69632 ] && rm -f "$f"
    done
    mkdir -p /run/sugar-buttongate && chmod 1777 /run/sugar-buttongate   # the gate: Auto Drive Mode touches it, the HMI reads it
    echo $((n + 1)) > "$N"; sync
    other=$(other_preload)
    echo "LD_PRELOAD=${other:+$other }$SO" > "$RUN"
    ;;
check)   # (sugar-buttongate-check.service, after the HMI) the process has run with the library long enough
    sleep 120
    p=$(pidof $PROC 2>/dev/null | cut -d' ' -f1)
    if [ -n "$p" ] && grep -q "sugar-buttongate.so" "/proc/$p/maps" 2>/dev/null && systemctl is-active -q $UNIT; then
        up=$(cut -d. -f1 /proc/uptime); st=$(cut -d')' -f2 "/proc/$p/stat" | awk '{print $20}')
        if [ $((up - st / 100)) -ge 60 ]; then echo 0 > "$N"; sync; echo "sugar-buttongate: $PROC healthy with it"; fi
    fi
    # never exit: the head unit's lifecycle reboots the unit when a service stops
    while :; do sleep 86400; done
    ;;
esac
exit 0
