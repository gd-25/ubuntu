#!/usr/bin/env bash
# M1: tests the Tapo camera's RTSP stream from the PC (must be on the same LAN).
#
# Usage:
#   ./scripts/test_rtsp.sh 'rtsp://USER:PASS@192.168.1.50:554/stream2'
#   (or without an argument if CAMERA_RTSP_URL is set in agent/.env)
#
# Passes when: ffprobe lists an audio track AND ffplay shows picture + sound.
set -euo pipefail

URL="${1:-}"
if [[ -z "$URL" && -f "$(dirname "$0")/../agent/.env" ]]; then
  URL=$(grep -E '^CAMERA_RTSP_URL=' "$(dirname "$0")/../agent/.env" | cut -d= -f2- || true)
fi
if [[ -z "$URL" ]]; then
  echo "Usage: $0 'rtsp://USER:PASS@CAMERA_IP:554/stream2'" >&2
  exit 1
fi

for tool in ffprobe ffplay; do
  if ! command -v "$tool" >/dev/null; then
    echo "✗ $tool not found. Install ffmpeg:" >&2
    echo "    Debian/Ubuntu: sudo apt install ffmpeg" >&2
    echo "    macOS        : brew install ffmpeg" >&2
    exit 1
  fi
done

echo "→ 1/3 Inspecting the streams (ffprobe)…"
ffprobe -rtsp_transport tcp -v error -show_entries stream=codec_type,codec_name,sample_rate \
  -of default=noprint_wrappers=1 "$URL"

echo
echo "→ 2/3 Checking the audio track…"
AUDIO=$(ffprobe -rtsp_transport tcp -v error -select_streams a \
  -show_entries stream=codec_name -of csv=p=0 "$URL" || true)
if [[ -z "$AUDIO" ]]; then
  echo "✗ No audio track detected!" >&2
  echo "  Check in the Tapo app that the microphone is not disabled." >&2
  exit 1
fi
echo "✓ Audio track present: $AUDIO"

echo
echo "→ 3/3 Live playback (ffplay). Close the window to finish."
echo "  Check: picture visible + sound audible (speak in front of the camera)."
ffplay -rtsp_transport tcp -loglevel warning "$URL"
