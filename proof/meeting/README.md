# The Monday call in the film

An invented office call of 54 seconds. We wrote the ten lines; every voice is Sarvam Bulbul v4 Flash.

| Step | Who did it | Where to check |
|---|---|---|
| Speak ten lines, three voices | Bulbul v4 Flash, 10 calls | `calls.jsonl`: text, speaker, price and Sarvam's request ID for each |
| Write the call down | Saaras | `meeting.json`, `transcribe`: the raw answers |
| Choose what matters | 105B twice, Prism once | `meeting.json`, `judge`: both readings and the presence score |

The wish was: **"What are my tasks from this call? I am Kabir."** Both readings kept the price list and the call to the printer. For the third task, booking the big room, one reading said keep and one said rest. The app treats such a doubt as important, so it plays at natural speed too. That is why all three tasks can be heard calmly.

Told plainly: the request IDs of the writing-down and choosing calls were not saved, only their answers. We tried three wordings of the question and two ways of cutting the call before filming, and the film uses this one.

## Do it yourself

```sh
cd proof/meeting && SARVAM_API_KEY=your-key node make.mjs && cd ../..
SARVAM_API_KEY=your-key npm start
node proof/meeting/ask.mjs http://127.0.0.1:8424 "What are my tasks from this call? I am Kabir."
```

`make.mjs` skips a line whose voice file is already there. Models vary, so your answer can differ from ours; it is written to `my-answer.json`.
