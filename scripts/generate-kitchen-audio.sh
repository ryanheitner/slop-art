#!/usr/bin/env bash
# Regenerate Kitchen Symphony hover clips via ElevenLabs SFX v3.
# Requires: `elevenlabs auth login` or ELEVENLABS_API_KEY in the environment.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/public/audio/kitchen"
mkdir -p "$OUT"

CLI=(npx -y @elevenlabs/cli@latest text-to-sound-effects convert --model-id eleven_text_to_sound_v3 --output-format mp3_44100_128 --prompt-influence 0.65)

gen() {
  local file="$1"
  local duration="$2"
  shift 2
  echo "→ $file"
  "${CLI[@]}" --duration-seconds "$duration" --text "$*" --output "$OUT/$file"
}

gen kettle.mp3 2.0 \
  "Playful tea kettle whistle, kitchen scale, rising pitch, cartoonish and brief, not harsh"

gen violin.mp3 1.2 \
  "Tiny violin pluck phrase, whimsical kitchen orchestra, bright and short"

gen cello.mp3 1.3 \
  "Warm cello pizzicato or short bowed phrase, cozy kitchen orchestra, playful"

gen double-bass.mp3 1.2 \
  "Low double bass thump, bouncy kitchen orchestra, short and cartoonish"

gen clarinet.mp3 1.2 \
  "Clarinet squeak or chirpy note, playful kitchen band, brief single phrase"

gen french-horn.mp3 1.3 \
  "French horn heroic blip, miniature kitchen orchestra, warm brass, very short"

gen tuba.mp3 1.3 \
  "Tuba oompah blart, silly kitchen orchestra, low and punchy, under two seconds"

echo "Done: $OUT"