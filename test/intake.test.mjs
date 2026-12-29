import test from 'node:test';
import assert from 'node:assert/strict';
import { costOf, fitsToday, kindOf, languageOf, textPassages } from '../public/intake.mjs';

const bytes = (...b) => Uint8Array.from(b);
const PDF = bytes(0x25, 0x50, 0x44, 0x46, 0x2d);
const JPG = bytes(0xff, 0xd8, 0xff);

test('a file is taken by what is in it, and a renamed one is refused', () => {
  assert.equal(kindOf({ name: 'a.pdf' }, PDF), 'pdf');
  assert.equal(kindOf({ name: 'photo.JPG' }, JPG), 'image');
  assert.equal(kindOf({ name: 'fake.pdf', type: 'application/pdf' }, bytes(1, 2, 3)), 'wrong');
  assert.equal(kindOf({ name: 'talk.mp3', type: 'audio/mpeg' }), 'audio');
  assert.equal(kindOf({ name: 'notes.srt' }), 'text');
  assert.equal(kindOf({ name: 'sheet.xlsx', type: 'application/zip' }), 'wrong');
});

test('text: empty, broken, too long, and timestamps are not counted', () => {
  assert.equal(textPassages('  \n ').status, 'empty');
  assert.equal(textPassages('\u0000\u0001\u0002abc').status, 'wrong-type');
  assert.equal(textPassages('word '.repeat(4100)).status, 'too-long-text');
  assert.equal(textPassages('x'.repeat(200_000)).status, 'too-long-text');
  const lines = ["red fox", "blue hen", "green frog", "old crow"];
  const cues = lines.map((l, i) => `0:0${i}\n${l}`).join("\n");
  assert.equal(textPassages(cues).letters, lines.join(" ").length);
});

test('the language is read from the letters', () => {
  assert.equal(languageOf('यह कहानी है'), 'hi-IN');
  assert.equal(languageOf('આ વાર્તા છે'), 'gu-IN');
  assert.equal(languageOf('This is a story'), 'en-IN');
  assert.equal(languageOf('123 !'), 'auto');
});

test('costs are compared with what is left today', () => {
  assert.equal(costOf.audio(1200), 980);
  assert.equal(costOf.pages(10), 500);
  assert.ok(fitsToday(null, 9999));
  assert.ok(!fitsToday({ visitorPaise: 100, dayPaise: 900 }, 101));
  assert.ok(!fitsToday({ visitorPaise: 900, dayPaise: 100 }, 101));
});
