#!/bin/sh
# Your own alarm sound: tools/custom-sound.sh <an audio file>
# Writes assets/sounds/custom.wav (mono, at most 28 s; a short clip repeats to about 24 s),
# which the next build carries and Settings lists as Lucia. Needs ffmpeg.
# It ships with every build, so it has to be a sound you have the right to distribute.
set -e
[ -f "$1" ] || { echo "usage: tools/custom-sound.sh <an audio file>"; exit 1; }
out="$(dirname "$0")/../assets/sounds/custom.wav"
seconds=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$1")
loops=$(python3 -c "import math; print(max(0, math.ceil(24 / max(float('$seconds'), 0.2)) - 1))")
ffmpeg -hide_banner -loglevel error -y -stream_loop "$loops" -i "$1" -t 28 -ac 1 -ar 44100 -af "loudnorm=I=-14:TP=-1.5" -c:a pcm_s16le "$out"
echo "wrote $out"
