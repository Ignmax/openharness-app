#!/bin/sh
# Builds the Mac app and leaves exactly one: /Applications/OpenHarness.app.
# The build folder ends in .noindex, so macOS never lists what is in it, also after a plain `tauri build`.
set -e
cd "$(dirname "$0")/.."
PATH="$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/bin:$PATH"
export PATH
# The open app reads the build that is replaced here, so it closes first.
osascript -e 'tell application id "app.openharness.desktop" to quit' >/dev/null 2>&1 || true
corepack pnpm build
corepack pnpm tauri build
built="src-tauri/target.noindex/release/bundle/macos/OpenHarness.app"
app="/Applications/OpenHarness.app"
test -x "$built/Contents/MacOS/openharness"
rm -rf "$app.new"
ditto "$built" "$app.new"
rm -rf "$app"
mv "$app.new" "$app"
rm -rf "$built"
echo "OpenHarness apps on this Mac:"
sleep 3
mdfind "kMDItemCFBundleIdentifier == 'app.openharness.desktop'"
