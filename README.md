# All Ears

**Say what matters. Recordings play those passages at natural speed and the rest up to 1.4× by default. With text or pages, hear chosen passages first and tap any others.**

![Paused All Ears player showing a Gujarati passage from the night train at natural speed](docs/wide.png)

All Ears keeps the original words instead of replacing them with a summary. Six short, original stories show how it works: Hindi rain in a lane, Gujarati kites, a Tamil Sunday, a Bengali letter, a Marathi summer terrace, and a night train told in those five languages plus English.

## Try it in one minute

1. Open **LIVE_LINK** or watch **FILM_LINK**.
2. On **पहली बारिश**, leave the first prepared wish selected and press **Listen to the story**. Chosen passages stay at natural speed while other passages can ease up to 1.4× by default. Doubt, lead-ins, and browsers without pitch preservation stay at natural speed.
3. Go back and choose **रात की गाड़ी** on the shelf. Try its prepared wish about tea and shared food.
4. While listening, use **This mattered** or **Not for me** to change the plan in that page. Use the speed control or choose **Skipped** under **How the rest plays**.

The prepared wishes use checked-in plans; they do not make live model calls.

## Run it locally

You need Node.js 22 or newer. There are no runtime packages to install. **Making the sample audio costs money:** the recordings command makes paid Sarvam calls and creates all six WAV files. Do not put a real key in a file or commit it.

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
npm test
```

## How it works

For a custom wish about a sample, the server sends two differently worded reading requests to Sarvam 105B and one presence request to Sarvam Prism at the same time. Plain rules then make the playback plan: a recording passage plays faster only when both readings agree it is not needed; doubt and the lead-in to a wanted passage stay at natural speed. The faster target is 1.4× by default, not a constant speed; you can change it or choose to skip passages instead.

The two wishes on each story card use checked-in plans made earlier. The six story texts and passage times are also checked in. `npm run recordings` reads those texts, asks Bulbul v4 Flash for each language stretch, and writes new audio and passage times.

For your own material, the app accepts pasted text or transcripts, PDFs, page photos, and audio. Document AI reads pages, Saaras v4 transcribes audio and spoken wishes, and the same two-readings-plus-presence step chooses passages.

With text or pages, Bulbul v4 Flash voices the chosen and uncertain passages first; the rest stays in a list you can tap to hear. Your own recording keeps its original voice and changes pace around your wish. Choosing another language for a recording translates the displayed words; it does not replace the recorded voice.

For text and pages, Mayura or Sarvam Translate runs whenever the input and speech languages differ. That can be because you choose another language. Under **As it is**, Urdu and Nepali still move to Hindi, and other source languages without a supported voice move to English.

The playback rules and speed curves are in [public/decide.mjs](public/decide.mjs) and [public/pace.mjs](public/pace.mjs). The server routes are in [server/api.mjs](server/api.mjs) and [server/own.mjs](server/own.mjs).

## Limits

- One input can contain at most 20,000 letters, 10 pages, a 4 MB PDF, or 20 minutes of audio.
- The server's paid routes check usage and spending allowances before calling Sarvam.
- Selection is passage-level; a passage can contain several sentences or part of one long sentence.
- Generated sample audio is not committed. Each recordings run makes new paid calls and rewrites the six audio files and their timing data.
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
