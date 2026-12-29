import test from 'node:test';
import assert from 'node:assert/strict';
import { passageTurn, passageFrame } from '../public/leaf-turn.mjs';

// Every fast layer finishes its own 700ms; the stagger is additional time.
test('each fast leaf completes 700ms and the selected turn stays 600ms', () => {
  const leaves = passageTurn(0, 'fast');
  assert.deepEqual(leaves.map(x => x.start), [0, 70, 135]);
  assert.deepEqual(leaves.map(x => x.duration), [700, 700, 700]);
  const rows = [{ start: 0, decision: 'keep' }, { start: 3, decision: 'rest' }, { start: 9, decision: 'keep' }];
  assert.equal(passageFrame(3.699, rows).filter(x => x.key === 0).length, 3, 'at 699ms every fast leaf is still moving');
  assert.equal(passageFrame(3.700 + 1e-6, rows).filter(x => x.key === 0).length, 2, 'only the first leaf has finished');
  assert.equal(passageFrame(3.834999, rows).filter(x => x.key === 0).length, 1, 'the last follower reaches its own end at 835ms');
  assert.equal(passageFrame(3.836, rows).filter(x => x.key === 0).length, 0);
  assert.deepEqual(passageTurn(0, 'selected').map(x => x.duration), [600]);
  assert.equal(passageFrame(0.6001, [{ start: 0, decision: 'keep' }, { start: 0.9, decision: 'keep' }]).filter(x => x.key === 0).length, 0);
});
