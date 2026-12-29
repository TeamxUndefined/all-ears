# The film, and how to make it again

The film is not a screen recording and not a mock-up. `film.mjs` opens the app from `public/` in Chromium, puts it on a virtual clock and photographs every frame, 60 for each second. What you see is the app's own page, glass, threads and page turn.

Three things are arranged for the camera, and you should know them:

- **No live calls while filming.** The plans are the ones in `public/stories/*/plan.json`. In the last scene the app gets the answers Sarvam gave for that call earlier the same day; they are in `../proof/meeting/meeting.json`.
- **The cards between the scenes** and the opening clip (`opening.mp4`) belong to the film, not to the app.
- **We hear parts of the stories**, not each one from start to end. `timeline.mjs` says which. Inside a part nothing is cut.

## Make it

You need Node.js 22, ffmpeg, Playwright with Chromium, and your own Sarvam key for the voices. The voice files are not in this repo, because Sarvam does not allow passing them on as loose files. New voices sound a little different each time, so your film will not match ours byte for byte.

```sh
SARVAM_API_KEY=your-key npm run recordings          # the six stories, paid
(cd proof/meeting && SARVAM_API_KEY=your-key node make.mjs)   # the Monday call, about 1.4 rupees
film/sounds/get.sh                                  # piano and paper sounds, free
npm install --no-save playwright && npx playwright install chromium
film/make.sh 4                                      # about 25 minutes on 4 cores
```

If your voices have other lengths, cut the passages again (`scripts/cut-passages.mjs`) and ask for the plans again first; `../proof/README.md` shows how.

| File | What it does |
|---|---|
| `timeline.mjs` | one plan for picture and sound: which second of which voice is heard at each frame |
| `film.mjs`, `virtual-clock.mjs`, `cards.css` | drive the app and take the pictures |
| `sound.mjs` | the voices at the app's own speeds, the piano between the stories, the pages |
| `make.sh` | all of it, joined into `all-ears.mp4` |

The piano is [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) (CC0). The paper sounds are by Kenney (CC0).
