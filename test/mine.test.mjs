// The bring-your-own screen against a stand-in page: only what its own code decides.
import test from 'node:test';
import assert from 'node:assert/strict';

const element = () => ({
  hidden: false,
  disabled: false,
  value: '',
  textContent: '',
  dataset: {},
  files: [],
  style: { setProperty() {} },
  classList: { add() {}, remove() {}, toggle() {} },
  offsetWidth: 0,
  offsetLeft: 0,
  setAttribute() {},
  getAttribute: () => null,
  removeAttribute() {},
  addEventListener() {},
  removeEventListener() {},
  focus() {},
  click() {},
  append() {},
  prepend() {},
  before() {},
  replaceChildren() {},
  querySelector: () => element(),
  querySelectorAll: () => [element()],
});
const found = new Map();
const $ = (s) => found.get(s) ?? found.set(s, element()).get(s);
const track = { stopped: 0, stop() { this.stopped++; } };
let recorder;

Object.assign(globalThis, {
  window: globalThis,
  document: { querySelector: $, querySelectorAll: () => [], createElement: element, body: element(), addEventListener() {}, removeEventListener() {} },
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  addEventListener() {},
  ResizeObserver: class { observe() {} disconnect() {} },
  MediaRecorder: class {
    constructor() {
      recorder = this;
      this.state = 'inactive';
    }
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.onstop();
    }
  },
});
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { onLine: true, mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } },
});

const { makeMine } = await import('../public/mine.mjs');
const nothing = () => {};
makeMine({ show: nothing, leave: nothing, mic: () => ({ stop: nothing }), audio: { load: nothing } });

test('"Use this text" while recording switches the microphone off', async () => {
  await $('#record').onclick();
  assert.equal(recorder.state, 'recording');
  $('#paste').value = 'A few words to listen to.';
  $('#use-paste').onclick();
  assert.equal(recorder.state, 'inactive');
  assert.equal(track.stopped, 1);
  assert.equal($('#have-name').textContent, 'Your text');
});

test('an empty paste leaves the recording running', async () => {
  await $('#record').onclick();
  $('#paste').value = '  ';
  $('#use-paste').onclick();
  assert.equal(recorder.state, 'recording');
  assert.match($('#bring-status').textContent, /nothing to read/);
  // Stop it, or its clock keeps the test running.
  $('#paste').value = 'Some words.';
  $('#use-paste').onclick();
  assert.equal(recorder.state, 'inactive');
});
