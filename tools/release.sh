#!/bin/sh
# The build for TestFlight and the App Store: tools/release.sh <version> <build number>
#   tools/release.sh 1.0.0 1     writes dist/EventAlarm-1.0.0-1.ipa
# App Store Connect takes a build number once, so each upload needs a higher one.
# Signs with this Mac's Apple Distribution identity and its App Store profiles for
# com.maktouch.eventalarm and com.maktouch.eventalarm.widgets.
# assets/sounds/custom.wav (Lucia in Settings; tools/custom-sound.sh) ships with it.
set -e
cd "$(dirname "$0")/.."
version="$1"; build="$2"
[ -n "$version" ] && [ -n "$build" ] || { echo "usage: tools/release.sh <version> <build number>"; exit 1; }
export PATH="$HOME/.bun-1.4.2/bin:$HOME/.cargo/bin:$PATH"

identity=$(security find-identity -v -p codesigning | awk '/Apple Distribution/ { print $2; exit }')
[ -n "$identity" ] || { echo "no Apple Distribution identity in the keychain"; exit 1; }
profile=""; widgets=""
for file in "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"/*.mobileprovision; do
  name=$(security cms -D -i "$file" 2>/dev/null | plutil -extract Name raw -o - - 2>/dev/null || true)
  [ "$name" = "iOS Team Store Provisioning Profile: com.maktouch.eventalarm" ] && profile="$file"
  [ "$name" = "iOS Team Store Provisioning Profile: com.maktouch.eventalarm.widgets" ] && widgets="$file"
done
[ -n "$profile" ] && [ -n "$widgets" ] || { echo "this Mac lacks an App Store provisioning profile for com.maktouch.eventalarm or for com.maktouch.eventalarm.widgets"; exit 1; }

mkdir -p dist
out="dist/EventAlarm-$version-$build.ipa"
EXACT_IDENTITY="$identity" EXACT_PROFILE="$profile" EXACT_VERSION="$version" EXACT_BUILD_NUMBER="$build" \
  EXACT_NON_EXEMPT_ENCRYPTION=false bun exact.mjs ios --device --archive "$out"

# Three things in Exact's archive are put right before upload, and it is signed again:
# - the alarm's widget extension carries the app's provisioning profile, which App Store
#   Connect refuses (90164): it gets its own;
# - the privacy manifest App Store Connect asks for is added (store/PrivacyInfo.xcprivacy);
# - this Mac's host name, which Exact stamps into Info.plist, is taken out.
resign() {
  codesign -d --entitlements - --xml "$1" > "$work/entitlements.plist" 2>/dev/null
  codesign --force --sign "$identity" --entitlements "$work/entitlements.plist" --generate-entitlement-der "$1" 2>/dev/null
}
work=$(mktemp -d)
unzip -q "$out" -d "$work"
app="$work/Payload/Event Alarm.app"
cp "$widgets" "$app/PlugIns/ExactWidgets.appex/embedded.mobileprovision"
resign "$app/PlugIns/ExactWidgets.appex"
cp store/PrivacyInfo.xcprivacy "$app/PrivacyInfo.xcprivacy"
plutil -remove ExactBuildHost "$app/Info.plist"
resign "$app"
codesign --verify --deep --strict "$app"
rm -f "$out"
(cd "$work" && zip -qry "$OLDPWD/$out" Payload)
rm -rf "$work"
echo "wrote $out"
