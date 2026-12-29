#!/bin/bash
# Fetches the piano (VSCO 2 Community Edition, CC0) and turns every sound into the shape sound.mjs reads. Needs curl and ffmpeg.
set -e; cd "$(dirname "$0")"; mkdir -p piano
for n in 008 010 012 014 016 018 020 022 024 026 028 030 032; do
  curl -fsSL "https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/Keys/Upright%20Piano/Player_dyn2_rr1_$n.wav" -o piano/$n.raw.wav
  ffmpeg -v error -y -i piano/$n.raw.wav -ac 2 -ar 48000 -c:a pcm_f32le piano/$n.wav; rm piano/$n.raw.wav
done
for f in bookOpen bookClose bookFlip1 bookFlip2 bookFlip3; do ffmpeg -v error -y -i $f.ogg -ac 1 -ar 48000 -c:a pcm_s16le $f.wav; done
