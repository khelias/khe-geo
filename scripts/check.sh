#!/usr/bin/env bash
# The repo's whole check, what the commit gate and CI run. Runs everything, then exits 1 if anything failed.
set -u
cd "$(dirname "$0")/.." || exit 1

rc=0
fail() { echo "check: FAILED: $1" >&2; rc=1; }

bash -n scripts/check.sh || fail "bash -n scripts/check.sh"
for f in scripts/*.mjs; do node --check "$f" || fail "js syntax: $f"; done
# unittest reports on stderr: shown only when it fails
out=$(python3 -I tests/geo3d_tiles_test.py 2>&1) || { echo "$out" >&2; fail "geo3d_tiles.py"; }
if command -v uv >/dev/null; then
  out=$(uv run -q --script tests/found_test.py 2>&1) || { echo "$out" >&2; fail "heights.py, found.py"; }
else
  fail "no uv: brew install uv, or pipx install uv"
fi
node --test tests/geo3d-upload.test.mjs tests/geo3d-compare.test.mjs >/dev/null || fail "geo3d-upload.mjs, geo3d-compare.mjs"
if [ -d node_modules ]; then
  npm run -s typecheck || fail "typecheck"
  npm run -s lint || fail "lint"
  npm test --silent || fail "unit tests"
  npm run -s build || fail "build"
  # every file of the package can be imported, those that draw too
  node --input-type=module -e '
    import { readdirSync } from "node:fs";
    for (const dir of ["house", "state"]) for (const f of readdirSync(`dist/${dir}`)) if (f.endsWith(".js")) await import(`@khelias/geo/${dir}/${f.slice(0, -3)}`);
    await import("@khelias/geo/tiles");' || fail "the built package does not load"
else
  fail "no node_modules: run npm ci"
fi

[ "$rc" -eq 0 ] && echo "check: all passed"
exit "$rc"
