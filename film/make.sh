#!/bin/bash
# Makes the film again: picture, sound, one file. Needs Node 22, ffmpeg, Playwright with Chromium, and the recordings (npm run recordings; proof/meeting/make.mjs).
# film/make.sh [WORKERS]   about 25 minutes with 4 workers on 4 cores
set -e; cd "$(dirname "$0")"; W=${1:-4}; export GL=${GL:---disable-gpu}
for f in khichdi kachbo ball kasav aamai kochchhop; do [ -f ../public/stories/$f/recording.wav ] || { echo "missing: public/stories/$f/recording.wav"; exit 1; }; done
[ -f ../proof/meeting/monday-call.wav ] || { echo "missing: proof/meeting/monday-call.wav"; exit 1; }
[ -d sounds/piano ] || { echo "missing: film/sounds/piano, see film/README.md"; exit 1; }
node timeline.mjs; mkdir -p work/pieces work/frames
N=$(node -p 'JSON.parse(require("fs").readFileSync("timeline.json")).frames'); STEP=800
piece() { IFS=: read -r n s e <<<"$1"; [ -f work/pieces/$n.mp4 ] && return 0; rm -rf work/frames/$n
  node film.mjs work/frames/$n $s $e > work/$n.log 2>&1
  ffmpeg -v error -y -framerate 60 -start_number $s -i work/frames/$n/f%05d.jpg -c:v libx264 -preset veryfast -crf 11 -pix_fmt yuv420p work/$n.part.mp4
  mv work/$n.part.mp4 work/pieces/$n.mp4; rm -rf work/frames/$n; }
export -f piece; LIST=(); n=1; for ((s = 120; s < N; s += STEP)); do e=$((s + STEP < N ? s + STEP : N)); LIST+=("$n:$s:$e"); n=$((n + 1)); done
printf '%s\n' "${LIST[@]}" | xargs -P "$W" -I{} bash -ec 'piece {}'
node sound.mjs
for ((i = 1; i < n; i++)); do echo "file 'pieces/$i.mp4'"; done > work/list.txt
ffmpeg -v error -y -f concat -safe 0 -i work/list.txt -c copy work/body.mp4
ffmpeg -v error -y -t 2.5 -i opening.mp4 -an -r 60 -c:v libx264 -crf 11 -pix_fmt yuv420p work/opening.mp4
ffmpeg -v error -y -i work/opening.mp4 -i work/body.mp4 -i sound.wav -filter_complex "[0:v]fps=60[o];[1:v]fps=60[b];[o][b]xfade=transition=fade:duration=0.5:offset=2.0,format=yuv420p[v];[2:a]loudnorm=I=-16:TP=-1.5:LRA=14,aresample=48000[a]" -map "[v]" -map "[a]" -r 60 -c:v libx264 -preset fast -crf 18 -movflags +faststart -c:a aac -b:a 192k all-ears.mp4
ls -l all-ears.mp4
