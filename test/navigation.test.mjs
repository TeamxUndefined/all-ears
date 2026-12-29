import test from 'node:test';
import assert from 'node:assert/strict';
import { connectBackNavigation } from '../public/navigation.mjs';

function fixture(initial = null) {
  const entries = [{ state: initial }], views = [];
  let at = 0, listener;
  const history = {
    get state() { return entries[at].state; },
    replaceState(state) { entries[at] = { state }; },
    pushState(state) { entries.splice(at + 1); entries.push({ state }); at++; },
    back() { at--; listener({ state: entries[at].state }); },
  };
  const navigation = connectBackNavigation({
    history,
    listen(event, callback) { assert.equal(event, 'popstate'); listener = callback; },
    onBack: () => views.push('ask'),
    onForward: () => views.push('player'),
  });
  return { navigation, history, entries, views, pop: listener };
}

test('a played story leaves an ask entry, so browser Back returns to asking', () => {
  const { navigation, history, entries, views } = fixture();
  navigation.enteredPlayer();
  assert.deepEqual(history.state, { allEars: 'player' });
  assert.equal(entries.length, 2);
  navigation.back();
  assert.equal(history.state.allEars, 'ask');
  assert.deepEqual(views, ['ask']);
});

test('Back does not store a wish, text, recording or visitor in a history entry', () => {
  const { navigation, entries } = fixture({ host: 'existing-state' });
  navigation.enteredPlayer();
  assert.deepEqual(entries.map(entry => entry.state), [
    { host: 'existing-state', allEars: 'ask' },
    { allEars: 'player' },
  ]);
});

test('returning forward restores the player without adding an extra history entry', () => {
  const { navigation, history, entries, views, pop } = fixture();
  navigation.enteredPlayer();
  navigation.back();
  pop({ state: { allEars: 'player' } });
  assert.deepEqual(views, ['ask', 'player']);
  assert.equal(entries.length, 2);
});

test('the in-page back falls back to asking if there is no player history entry', () => {
  const { navigation, views } = fixture();
  navigation.back();
  assert.deepEqual(views, ['ask']);
});
