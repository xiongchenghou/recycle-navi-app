#!/usr/bin/env bash
# 受付の声の録音（public/voice/guide/*.mp3）の響度を量り、src/utils/counterVoiceLoudness.json を書き直す。
# 録音を足す・録り直す・音量を直したら必ず流す（counterVoiceLoudness.guard.test.ts が sha256 の食い違いで赤になる）。
# 要 ffmpeg・shasum。響度は ITU-R BS.1770（ffmpeg ebur128 の Integrated）を 0.1 LUFS で。
set -euo pipefail
cd "$(dirname "$0")/.."
DIR=public/voice/guide
OUT=src/utils/counterVoiceLoudness.json
{
  echo "{"
  first=1
  for f in $(ls "$DIR"/*.mp3 | LC_ALL=C sort); do
    name=$(basename "$f")
    sha=$(shasum -a 256 "$f" | awk '{print $1}')
    lufs=$(ffmpeg -nostats -i "$f" -af ebur128 -f null - 2>&1 | grep -E '^\s+I:' | tail -1 | awk '{print $2}')
    [ $first -eq 1 ] || echo ","
    first=0
    printf '  "%s": { "sha256": "%s", "lufs": %s }' "$name" "$sha" "$lufs"
  done
  echo ""
  echo "}"
} > "$OUT"
echo "wrote $OUT ($(grep -c sha256 "$OUT") files)"
