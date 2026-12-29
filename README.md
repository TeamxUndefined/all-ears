# All Ears

[![Test](https://github.com/TeamxUndefined/all-ears/actions/workflows/test.yml/badge.svg)](https://github.com/TeamxUndefined/all-ears/actions/workflows/test.yml)

**Say what matters. Recordings play those passages at natural speed and the rest up to 1.4× by default. With text or pages, hear chosen passages first and tap any others.**

![Paused All Ears player with Birbal’s khichdi in Hindi](docs/wide.png)

All Ears keeps the original words instead of replacing them with a summary. Retell favourite childhood tales: **Birbal’s khichdi** in Hindi, **the tortoise who couldn’t stop talking** in Gujarati, Marathi, Tamil and Bengali, and **The Boy Who Lost His Ball** in English, a new story of my own.

## Try it in one minute

1. Open **[undefined-all-ears.vercel.app](https://undefined-all-ears.vercel.app)**.
2. Keep the first story opened by the app and one of its two prepared wishes, then press **Listen to the story**. Chosen passages stay at natural speed while other passages can ease up to 1.4× by default. Doubt stays natural, and the voice settles to 1.0× before a wanted passage’s first word.
3. Choose another story on the shelf. Try either prepared wish and notice how the choices change.
4. While listening, use **This mattered** or **Not for me** to change the plan in that page. Use the speed control or choose **Skipped** under **How the rest plays**.

The prepared wishes use checked-in plans; they do not make live model calls.

## Run it locally

You need Node.js 22 or newer. Install the pinned dependencies, including the server-only private budget-store client:

```sh
npm ci
npm start
```

After `npm ci`, both `npm start` and `npm test` work in a fresh clone. **Making the sample audio costs money:** the recordings command makes paid Sarvam calls and creates all six WAV files. Do not put a real key in a file or commit it.

```sh
SARVAM_API_KEY=your-key npm run recordings
npm start
```

Open **http://127.0.0.1:8424**. The page, prepared plans, and any recordings you have already generated work without a server key. Custom wishes and your own material need one when you start the server:

```sh
SARVAM_API_KEY=your-key npm start
```

Run the local checks separately:

```sh
npm run check:stories
npm test
```

## Add a story

Give it one lowercase, URL-safe folder under `public/stories/` with:

- `meta.json`: title, heading, language and two prepared wishes
- `text.json`: numbered passages with ordered start and end times
- `plan.json`: one prepared decision per passage for each wish
- `cover.svg`: its book illustration
- `recording.m4a` or `recording.wav`: one recording within 50 ms of the passage timeline

Run `npm run stories` to validate every folder and regenerate the shared index and server catalogue, then `npm run check:stories` to validate again without changing them. No application or API code changes are needed for another pack. The deployed index contains titles, paths, passage data and plans, not bundled recording bytes.

## How it works

For a custom wish about a sample, the server sends two differently worded reading requests to Sarvam 105B and one presence request to Sarvam Prism at the same time. Plain rules then make the playback plan: a recording passage plays faster only when both readings agree it is not needed; doubt stays at natural speed. Unwanted passages can stay fast until close to the wanted one. The voice takes 0.8 seconds to ease up and 0.9 seconds to settle back to 1.0× by the wanted passage’s first word. The faster target is 1.4× by default, not a constant speed; you can change it or choose to skip passages instead.

The two wishes on each story card use checked-in plans made earlier. The story texts and passage times are also checked in, with 9 to 12 short passages cut at the voice’s own pauses. The Gujarati tortoise tale’s prepared wishes and passage plans are reused in the Marathi, Tamil and Bengali versions: the same story, sentence by sentence. `npm run recordings` discovers those packs, asks Bulbul v4 Flash for each language stretch, and writes new audio and passage times.

For your own material, the app accepts pasted text or transcripts, PDFs, page photos, and audio. Document AI reads pages, Saaras v4 transcribes audio and spoken wishes, and the same two-readings-plus-presence step chooses passages.

With text or pages, Bulbul v4 Flash voices the chosen and uncertain passages first; the rest stays in a list you can tap to hear. Your own recording keeps its original voice and changes pace around your wish. Choosing another language for a recording translates the displayed words; it does not replace the recorded voice.

For text and pages, Mayura or Sarvam Translate runs whenever the input and speech languages differ. That can be because you choose another language. Under **As it is**, Urdu and Nepali still move to Hindi, and other source languages without a supported voice move to English.

The playback rules and speed curves are in [public/decide.mjs](public/decide.mjs) and [public/pace.mjs](public/pace.mjs). The server routes are in [server/api.mjs](server/api.mjs) and [server/own.mjs](server/own.mjs).

## Put it on Vercel

Every push to `main` runs the tests on GitHub and builds the live version on Vercel; other branches get a preview without a key.

1. Import your copy of this repository in Vercel. `vercel.json` already names the install step, the build step and the region.
2. Create a **private** Blob store and connect it to the project. It holds the recordings and one small file, `budget.json`, with the sum spent so far.
3. Upload each recording as `recordings/<story>.m4a` to that store. The build fetches them; they are not in this repository, because Sarvam does not allow passing them on as loose files.
4. Add `SARVAM_API_KEY` for Production only, marked as sensitive. `TOTAL_PAISE` changes the total allowed for the whole life of the link; without it the limit is 40000 paise (₹400). When it is used up, or cannot be read, paid calls stop and the six stories still play.

## Made with Sarvam, and how to check it

Sarvam Bulbul supplied the synthetic voices, Saaras checks their words, and two 105B readings plus Prism choose passages. The story texts, app, pause cutting and final playback rules are ours. [The evidence guide](proof/README.md) separates those roles, links every original saved call, and gives one command to reproduce a pack with your own key.

```sh
node scripts/check-with-sarvam.mjs --dry-run
SARVAM_API_KEY=your-key node scripts/check-with-sarvam.mjs --max-rupees 8
```

The checked-in [live proof](proof/check-2026-12-29.jsonl) covers all 59 passages and 12 wishes with Sarvam request IDs. It reports recognition and plan differences rather than claiming an exact match.

The office call at the end of the film has its own evidence in [proof/meeting](proof/meeting/README.md), and [film/](film/README.md) holds the scripts that make the whole film from this app.

## Limits

- One input can contain at most 20,000 letters, 10 pages, a 4 MB PDF, or 20 minutes of audio.
- The shared live link has **40,000 paise (₹400) for its lifetime**, not a fresh allowance every day or per visitor. Its private `budget.json` records only total spending; no visitor identity, hashes or salts are used.
- The server's paid routes reserve before calling Sarvam, refuse if the Blob cannot be read or the total would be exceeded, and retry an ETag conflict by re-reading the budget. Unreadable storage means no paid call; the six prepared stories keep working. Locally, Node's own checks do not need Blob.
- Selection is passage-level; a passage can contain several sentences or part of one long sentence.
- Generated sample audio is not committed. Each recordings run makes new paid calls and rewrites the six current audio files and their timing data.
- A live wish can return no plan or a clarification request; **Listen at natural speed** is then offered for a sample or recording. Feedback buttons can overrule passages.
- The automated tests use fake Sarvam responses. They do not measure recognition or transcription accuracy with a live account. Eleven output-language options are available; only the six checked-in story languages were tested as complete sample journeys.

## Privacy

Your wish, transcript, and spoken voice go to Sarvam when those features are used. Your own text, pages, and audio are also sent there for reading, transcription, translation, or speech as needed.

**All Ears doesn’t save your file, voice or text. Sarvam processes what you send. Usage counters are retained.** The hosted adapters use daily counters and a salted hash of a visitor's network address rather than storing that address directly.

Sarvam documents an [8-day capabilities window](https://docs.sarvam.ai/doc-ai/api/document-intelligence/languages-formats-limits) and [45-day default document/result retention](https://docs.sarvam.ai/doc-ai/resources/data-retention). Read its current terms for the rules on a particular upload; All Ears does not promise a deletion date.

Do not submit private or sensitive material to a public deployment you do not control.

## Licence and credits

The code and original stories are under Apache License 2.0; see [LICENSE](LICENSE) and [NOTICE](NOTICE). The included DM Sans and Noto Sans fonts are under the SIL Open Font License 1.1; their licence texts are in [public/fonts](public/fonts). All sample voices are synthetic.

See [CONTRIBUTING.md](CONTRIBUTING.md) for local checks and [SECURITY.md](SECURITY.md) for private security reports.
