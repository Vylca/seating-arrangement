#!/usr/bin/env bash
# Seating Planner: install or update with one command.
#
#   curl -fsSL https://raw.githubusercontent.com/Vylca/seating-arrangement/main/install.sh | bash
#
# Run the same command again to update. Options (after `bash -s --`):
#   --force       rebuild even if already up to date
#   --uninstall   remove the app and the build files
#
# The app is built on this computer from the latest source, so no download is
# blocked by Gatekeeper and no Apple developer account is needed.

TMP=""

main() {
  set -euo pipefail

  local REPO="Vylca/seating-arrangement"
  local BRANCH="${SEATING_BRANCH:-main}"
  local APP_NAME="Seating Planner"
  local BASE="${SEATING_HOME:-$HOME/.seating-planner}"
  local SRC="$BASE/src"
  local NODE_DIR="$BASE/node"
  local NODE_LINE="latest-v22.x"

  local FORCE=0 UNINSTALL=0
  for arg in "$@"; do
    case "$arg" in
      --force) FORCE=1 ;;
      --uninstall) UNINSTALL=1 ;;
      *) die "Unknown option: $arg" ;;
    esac
  done

  local OS ARCH PLATFORM NODE_ARCH
  OS="$(uname -s)"
  ARCH="$(uname -m)"
  case "$OS" in
    Darwin) PLATFORM=darwin ;;
    Linux) PLATFORM=linux ;;
    *) die "This installer supports macOS and Linux. On Windows, build with: npm install && npm run dist:win" ;;
  esac
  case "$ARCH" in
    arm64 | aarch64) NODE_ARCH=arm64 ;;
    x86_64 | amd64) NODE_ARCH=x64 ;;
    *) die "Unsupported processor: $ARCH" ;;
  esac

  # Where the finished app goes.
  local DEST LINUX_APP_DIR=""
  if [ "$PLATFORM" = darwin ]; then
    if [ -w /Applications ]; then DEST="/Applications"; else DEST="$HOME/Applications"; fi
  else
    LINUX_APP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/seating-planner"
    DEST="$LINUX_APP_DIR"
  fi

  if [ "$UNINSTALL" = 1 ]; then
    uninstall
    return
  fi

  need curl
  need tar

  # 1. Is there anything new?
  local LATEST INSTALLED=""
  LATEST="$(curl -fsSL -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/$REPO/commits/$BRANCH" 2>/dev/null || true)"
  [ -f "$BASE/version" ] && INSTALLED="$(cat "$BASE/version")"
  if [ "$FORCE" = 0 ] && [ -n "$LATEST" ] && [ "$LATEST" = "$INSTALLED" ] && app_installed; then
    say "$APP_NAME is up to date (${LATEST:0:7})."
    return
  fi
  if [ -n "$INSTALLED" ] && app_installed; then
    say "Updating $APP_NAME ${INSTALLED:0:7} → ${LATEST:0:7}"
  else
    say "Installing $APP_NAME"
  fi

  mkdir -p "$BASE"

  # 2. Node.js (uses yours if it is v20+, otherwise a private copy in $BASE/node).
  ensure_node

  # 3. Latest source.
  say "Downloading the latest version"
  TMP="$(mktemp -d)"
  trap 'rm -rf "${TMP:-}"' EXIT
  curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" | tar -xz -C "$TMP"
  local extracted
  extracted="$(find "$TMP" -mindepth 1 -maxdepth 1 -type d | head -1)"
  [ -n "$extracted" ] || die "The download was empty. Please try again."
  rm -rf "$SRC"
  mv "$extracted" "$SRC"

  # 4. Build.
  say "Installing build tools (first run takes a few minutes)"
  (cd "$SRC" && npm ci --no-audit --no-fund --loglevel=error </dev/null)
  say "Building the app"
  (cd "$SRC" && npm run --silent build:web </dev/null >/dev/null)
  if [ "$PLATFORM" = darwin ]; then
    (cd "$SRC" && CSC_IDENTITY_AUTO_DISCOVERY=false npx --no-install electron-builder --mac --dir "--$NODE_ARCH" --publish never </dev/null >"$BASE/build.log" 2>&1) ||
      die "Build failed. Details: $BASE/build.log"
  else
    (cd "$SRC" && npx --no-install electron-builder --linux --dir "--$NODE_ARCH" --publish never </dev/null >"$BASE/build.log" 2>&1) ||
      die "Build failed. Details: $BASE/build.log"
  fi

  # 5. Install.
  if [ "$PLATFORM" = darwin ]; then
    install_mac
  else
    install_linux
  fi

  # Keep only what is needed for the next update (npm and Electron keep their own caches).
  rm -rf "$SRC/node_modules" "$SRC/release" "$SRC/dist"
  [ -n "$LATEST" ] && printf '%s\n' "$LATEST" >"$BASE/version"

  say "Done. $APP_NAME ${LATEST:0:7} is installed in $DEST."
  echo "    Run the same command again any time to update."
}

say() { printf '\033[1;34m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
die() {
  printf '\033[1;31mError:\033[0m %s\n' "$*" >&2
  exit 1
}
need() { command -v "$1" >/dev/null 2>&1 || die "$1 is required but was not found."; }

app_installed() {
  if [ "$PLATFORM" = darwin ]; then
    [ -d "$DEST/$APP_NAME.app" ]
  else
    [ -x "$LINUX_APP_DIR/app/seating-planner" ]
  fi
}

node_ok() {
  command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 || return 1
  local major
  major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  [ "$major" -ge 20 ]
}

ensure_node() {
  if [ -x "$NODE_DIR/bin/node" ]; then
    export PATH="$NODE_DIR/bin:$PATH"
  fi
  if node_ok; then
    return
  fi
  say "Downloading Node.js (only used to build the app)"
  local file sums
  sums="$(curl -fsSL "https://nodejs.org/dist/$NODE_LINE/SHASUMS256.txt")"
  file="$(printf '%s\n' "$sums" | awk '{print $2}' | grep -E "^node-v[0-9.]+-$PLATFORM-$NODE_ARCH\.tar\.gz$" | head -1)"
  [ -n "$file" ] || die "Could not find a Node.js download for $PLATFORM-$NODE_ARCH."
  local tmp
  tmp="$(mktemp -d)"
  curl -fsSL "https://nodejs.org/dist/$NODE_LINE/$file" -o "$tmp/$file"
  local expected actual
  expected="$(printf '%s\n' "$sums" | awk -v f="$file" '$2 == f {print $1}')"
  if command -v shasum >/dev/null 2>&1; then
    actual="$(shasum -a 256 "$tmp/$file" | awk '{print $1}')"
  else
    actual="$(sha256sum "$tmp/$file" | awk '{print $1}')"
  fi
  [ "$expected" = "$actual" ] || die "Node.js download failed its checksum. Please try again."
  rm -rf "$NODE_DIR"
  mkdir -p "$NODE_DIR"
  tar -xzf "$tmp/$file" -C "$NODE_DIR" --strip-components=1
  rm -rf "$tmp"
  export PATH="$NODE_DIR/bin:$PATH"
  node_ok || die "Node.js could not be set up."
}

install_mac() {
  local built
  built="$(find "$SRC/release" -maxdepth 2 -type d -name "$APP_NAME.app" | head -1)"
  [ -n "$built" ] || die "Build finished but the app was not found. Details: $BASE/build.log"

  # Ad-hoc signature so macOS runs the locally built app.
  codesign --force --deep --sign - "$built" >>"$BASE/build.log" 2>&1 ||
    printf 'Warning: could not sign the app (see %s). It may not open.\n' "$BASE/build.log" >&2

  if pgrep -f "$APP_NAME.app/Contents/MacOS" >/dev/null 2>&1; then
    say "Closing $APP_NAME to update it"
    osascript -e "quit app \"$APP_NAME\"" >/dev/null 2>&1 || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      pgrep -f "$APP_NAME.app/Contents/MacOS" >/dev/null 2>&1 || break
      sleep 1
    done
  fi

  mkdir -p "$DEST"
  rm -rf "$DEST/$APP_NAME.app"
  ditto "$built" "$DEST/$APP_NAME.app"
  xattr -dr com.apple.quarantine "$DEST/$APP_NAME.app" >/dev/null 2>&1 || true
  # Register .seatplan files with the app.
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$DEST/$APP_NAME.app" >/dev/null 2>&1 || true
}

install_linux() {
  local built
  built="$(find "$SRC/release" -maxdepth 1 -type d -name 'linux*-unpacked' | head -1)"
  [ -n "$built" ] || die "Build finished but the app was not found. Details: $BASE/build.log"
  mkdir -p "$LINUX_APP_DIR"
  rm -rf "$LINUX_APP_DIR/app"
  cp -R "$built" "$LINUX_APP_DIR/app"
  cp "$SRC/build/icon.png" "$LINUX_APP_DIR/icon.png"

  # Launcher. Some distributions block Chromium's sandbox for apps outside the package manager.
  local bin="$HOME/.local/bin"
  mkdir -p "$bin"
  cat >"$bin/seating-planner" <<EOF
#!/usr/bin/env bash
flags=()
if [ "\$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = "1" ]; then flags+=(--no-sandbox); fi
exec "$LINUX_APP_DIR/app/seating-planner" "\${flags[@]}" "\$@"
EOF
  chmod +x "$bin/seating-planner"

  local apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  mkdir -p "$apps"
  cat >"$apps/seating-planner.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=$APP_NAME
Comment=Classroom layouts and seating plans
Exec=$bin/seating-planner %f
Icon=$LINUX_APP_DIR/icon.png
Categories=Education;
MimeType=application/x-seatplan;
Terminal=false
EOF
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" >/dev/null 2>&1 || true
}

uninstall() {
  if [ "$PLATFORM" = darwin ]; then
    osascript -e "quit app \"$APP_NAME\"" >/dev/null 2>&1 || true
    rm -rf "/Applications/$APP_NAME.app" "$HOME/Applications/$APP_NAME.app"
  else
    rm -rf "$LINUX_APP_DIR" "$HOME/.local/bin/seating-planner" "${XDG_DATA_HOME:-$HOME/.local/share}/applications/seating-planner.desktop"
  fi
  rm -rf "$BASE"
  say "$APP_NAME was removed. Your .seatplan project files were not touched."
}

# Everything runs from main() so the whole script is read before anything executes
# (important when it is piped from curl).
main "$@"
