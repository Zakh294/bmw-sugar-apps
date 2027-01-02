#!/bin/sh
# (nav-buttongate's build.sh by shakhid, MIT, for sugar-buttongate)
# Builds sugar-buttongate.so for the head unit: g++ 7 and glibc 2.27 from Ubuntu 18.04 (the MGU's glibc), like
# mgu-inputgate.so (kit/renderd Makefile, Docker ubuntu:18.04). Without Docker: the 18.04 packages are unpacked
# into a folder (BIONIC, default /tmp/bionic) and used as the sysroot. Then: strip, and the symbol versions checked.
set -e
cd "$(dirname "$0")"
B=${BIONIC:-/tmp/bionic}
INC=vsomeip-include/interface/compat
if [ ! -x "$B/root/usr/bin/g++-7" ]; then
    mkdir -p "$B/debs" "$B/root" "$B/cclib"
    for s in bionic bionic-updates; do curl -sSf -o "$B/Packages-$s.xz" "http://archive.ubuntu.com/ubuntu/dists/$s/main/binary-amd64/Packages.xz"; done
    python3 - "$B" <<'PY'
import lzma, re, sys
B = sys.argv[1]
want = ('gcc-7 g++-7 cpp-7 gcc-7-base libgcc-7-dev libstdc++-7-dev libc6 libc6-dev linux-libc-dev libisl19 libmpc3 '
        'libmpfr6 libgmp10 libstdc++6 libgcc1 zlib1g libitm1 libasan4 libquadmath0 libgomp1 libatomic1 libcilkrts5 '
        'liblsan0 libtsan0 libubsan0 libmpx2').split()
found = {}
for s in ('bionic', 'bionic-updates'):          # the updates last: they win
    for blk in lzma.open('%s/Packages-%s.xz' % (B, s), 'rt').read().split('\n\n'):
        m = re.search(r'^Package: (\S+)', blk, re.M)
        if m and m.group(1) in want:
            found[m.group(1)] = re.search(r'^Filename: (\S+)', blk, re.M).group(1)
open(B + '/list', 'w').write('\n'.join(found[p] for p in want))
PY
    (cd "$B/debs" && for f in $(cat "$B/list"); do curl -sSf -O "http://archive.ubuntu.com/ubuntu/$f"; done)
    for d in "$B"/debs/*.deb; do dpkg-deb -x "$d" "$B/root"; done
    # absolute links (libc.so -> /lib/...) as links inside the sysroot (some tar setups unpack them as small files
    # that hold the target)
    python3 - "$B/root" <<'PY'
import os, sys
root = sys.argv[1]
for dp, ds, fs in os.walk(root):
    for f in fs:
        p = os.path.join(dp, f)
        if os.path.islink(p):
            t = os.readlink(p)
        elif os.path.getsize(p) < 200:
            try: t = open(p, 'rb').read().decode().strip()
            except Exception: continue
        else:
            continue
        if t.startswith('/') and '\n' not in t and os.path.exists(root + t):
            os.remove(p); os.symlink(os.path.relpath(root + t, dp), p)
PY
    for l in libisl.so.19 libmpc.so.3 libmpfr.so.6 libgmp.so.10; do ln -sf "$(find "$B/root" -name "$l*" -size +20k | head -1)" "$B/cclib/$l"; done
fi
LD_LIBRARY_PATH="$B/cclib" "$B/root/usr/bin/g++-7" --sysroot="$B/root" -B"$B/root/usr/lib/gcc/x86_64-linux-gnu/7/" \
    -std=c++14 -O2 -g0 -Wall -Wextra -shared -fPIC -I"$INC" -o sugar-buttongate.so sugar-buttongate.cpp -ldl
strip sugar-buttongate.so
# nothing newer than the unit has (glibc 2.27, libstdc++ of GCC 7)
bad=$(objdump -T sugar-buttongate.so | grep -oE '\((GLIBC|GLIBCXX|CXXABI)_[0-9.]+\)' | tr -d '()' | sort -u |
    awk -F_ '{ split($NF, v, "."); if (($1 == "GLIBC" && (v[1] > 2 || v[2] > 27)) || ($1 == "GLIBCXX" && v[3] > 24)) print }')
[ -z "$bad" ] || { echo "too new for the unit: $bad"; exit 1; }
mv sugar-buttongate.so prebuilt/sugar-buttongate.so
sha256sum prebuilt/sugar-buttongate.so
