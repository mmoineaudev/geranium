#!/usr/bin/env bash
# GERANIUM launcher — SPEC.html §1.1
#
#   ./launch.sh              dev server (no-store headers) + print the play URL
#   ./launch.sh PORT         same, on PORT (default 8231; falls forward if busy)
#   ./launch.sh --release    production build -> dist/            (lands with P8)
#   ./launch.sh gates        every verification gate, headless
#   ./launch.sh perf         frame-time p99 + draw-call run       (lands with P8)
#   ./launch.sh clean        remove dist/, logs/, build artefacts
#   ./launch.sh help
#
# The game is a static ES-module site (index.html + src/ + vendor/three/),
# served by the embedded dev server below. No backend, no accounts (§1.1).
set -euo pipefail
cd "$(dirname "$0")"

PORT="${GERANIUM_PORT:-8231}"

# §1.1: until the scaffold exists, fail honestly — name the phase that
# creates the missing pieces, never a raw toolchain error.
scaffold_check() {
  local missing=()
  [ -f index.html ]                    || missing+=("index.html")
  [ -f src/main.js ]                   || missing+=("src/main.js")
  [ -f vendor/three/three.module.js ]  || missing+=("vendor/three/three.module.js")
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "GERANIUM: scaffold incomplete — missing: ${missing[*]}" >&2
    echo "The P0 phase (scaffold + boot gate G1) creates these. Until P0 lands" >&2
    echo "there is nothing to serve — this is not a toolchain error." >&2
    exit 1
  fi
}

CMD="serve"
while [ $# -gt 0 ]; do
  case "$1" in
    serve)     CMD="serve" ;;
    gates)     CMD="gates" ;;
    perf)      CMD="perf" ;;
    clean)     CMD="clean" ;;
    --release) CMD="release" ;;
    help|-h)   CMD="help" ;;
    ''|*[!0-9]*) echo "GERANIUM launcher: unknown arg: $1 (try ./launch.sh help)" >&2; exit 2 ;;
    *)         PORT="$1" ;;
  esac
  shift
done

case "$CMD" in
  help)
    cat <<'EOF'
GERANIUM launcher (SPEC §1.1)
  ./launch.sh              dev server (no-store headers) + print the play URL
  ./launch.sh PORT         dev server on PORT (default 8231, falls forward if busy)
  ./launch.sh --release    production build -> dist/            (lands with P8)
  ./launch.sh gates        every verification gate, headless
  ./launch.sh perf         frame-time p99 + draw-call run       (lands with P8)
  ./launch.sh clean        remove dist/, logs/, build artefacts
  ./launch.sh help         this text
Env: GERANIUM_PORT overrides the default port.
EOF
    ;;
  gates)
    scaffold_check
    shopt -s nullglob
    gates=(tools/gates/*.mjs)
    if [ "${#gates[@]}" -eq 0 ]; then
      echo "gates: no gates registered yet (G1 lands with the P0 constants step)"
      exit 0
    fi
    for g in "${gates[@]}"; do
      echo "== $g"
      node "$g" || { echo "gates: RED at $g" >&2; exit 1; }
    done
    echo "gates: ALL GREEN (${#gates[@]})"
    ;;
  perf)
    echo "GERANIUM: perf harness lands with P8 (§3.3): p99 ≤ 16.7 ms @1080p," >&2
    echo "≤ 260 draw calls, ≤ 12 night lights, zero steady-state heap growth." >&2
    exit 1
    ;;
  release)
    echo "GERANIUM: --release lands with P8. The site is static ES modules;" >&2
    echo "a production build is a minified copy into dist/ — not wired yet." >&2
    exit 1
    ;;
  clean)
    rm -rf dist logs
    find . -name '*.log' -not -path './.git/*' -delete
    echo "clean: removed dist/, logs/, stray *.log (saves/ untouched)"
    ;;
  serve)
    scaffold_check
    command -v python3 >/dev/null 2>&1 || {
      echo "GERANIUM: python3 not found — needed for the dev server" >&2
      exit 1
    }
    exec python3 - "$PORT" <<'PY'
import errno
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

port = int(sys.argv[1])


class Handler(SimpleHTTPRequestHandler):
    """Static file server with no-store headers (§1.1: no-cache dev server)."""

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()


class Server(ThreadingHTTPServer):
    allow_reuse_address = True  # SO_REUSEADDR: rebind cleanly over TIME-WAIT
    daemon_threads = True


server = None
for candidate in range(port, port + 25):
    try:
        server = Server(("0.0.0.0", candidate), Handler)
        break
    except OSError as err:
        if err.errno != errno.EADDRINUSE:  # (socket.EADDRINUSE was removed in py3.14)
            raise
        print(f"port {candidate} busy, trying {candidate + 1}…", file=sys.stderr)
if server is None:
    sys.exit(f"no free port in {port}..{port + 24}")

print("GERANIUM dev server (no-store headers, SO_REUSEADDR)")
print(f"  play:  http://localhost:{server.server_address[1]}/")
print("  stop:  Ctrl-C")
sys.stdout.flush()
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
finally:
    server.server_close()
PY
    ;;
esac