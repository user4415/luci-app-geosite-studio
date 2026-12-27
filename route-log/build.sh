#!/bin/sh
# Run from route-log/ with apk-tools 3. Use a build root that maps file owners to root.
set -eu
apk=${APK:-apk}
out=packages/luci-app-podkop-route-log-1.0.0-r1.apk
mkdir -p packages
"$apk" --root "${BUILDROOT:-/}" mkpkg --info name:luci-app-podkop-route-log --info version:1.0.0-r1 --info arch:noarch --info depends:'luci-base ucode ucode-mod-fs curl' --info description:'Read-only Podkop and WAN connection log for LuCI' --files "$PWD/root" --output "$PWD/$out"
sed -i "s/    digest=.*/    digest='$(sha256sum "$out"|cut -d' ' -f1)'/" install.sh
sha256sum "$out" install.sh > SHA256SUMS
sh -n install.sh
