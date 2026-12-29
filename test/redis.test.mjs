// The counting scripts run inside Redis, so they are tried in a real Redis. Needs redis-cli:
// REDIS_CLI="redis-cli -p 6379" (or any command that runs it). Skipped without one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { REFUND_LUA, SPEND_LUA, TAKE_LUA } from '../server/vercel.mjs';

const [command, ...args] = (process.env.REDIS_CLI || 'redis-cli').split(' ');
const redis = (...more) => execFileSync(command, [...args, ...more.map(String)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
let there = false;
try {
  there = redis('PING') === 'PONG';
} catch {
  // no Redis here
}

const keys = () => {
  const name = `ae-test:${process.pid}:${Math.random().toString(36).slice(2)}`;
  return [name + ':v', name + ':all'];
};
const used = (pair) => pair.map((k) => Number(redis('GET', k) || 0));

test('money in Redis: both totals or neither, with an end date, and given back', { skip: !there && 'no Redis' }, () => {
  const [mine, all] = keys();
  const spend = (paise) => Number(redis('EVAL', SPEND_LUA, 2, mine, all, paise, 100, 300, 60));
  assert.equal(spend(80), 1);
  assert.equal(spend(21), 0);
  assert.equal(spend(20), 1);
  assert.deepEqual(used([mine, all]), [100, 100]);
  for (const key of [mine, all]) assert.ok(Number(redis('TTL', key)) > 0);
  redis('EVAL', REFUND_LUA, 2, mine, all, 30);
  assert.deepEqual(used([mine, all]), [70, 70]);
  assert.ok(Number(redis('TTL', mine)) > 0);
  redis('EVAL', REFUND_LUA, 2, mine, all, 500);
  assert.deepEqual(used([mine, all]), [0, 0]);
  const [gone, goneAll] = keys();
  redis('EVAL', REFUND_LUA, 2, gone, goneAll, 5);
  assert.equal(redis('EXISTS', gone, goneAll), '0');
  redis('DEL', mine, all);
});

test('the day total in Redis stops the next visitor', { skip: !there && 'no Redis' }, () => {
  const [mine, all] = keys();
  const [other] = keys();
  redis('EVAL', SPEND_LUA, 2, mine, all, 100, 100, 150, 60);
  assert.equal(redis('EVAL', SPEND_LUA, 2, other, all, 51, 100, 150, 60), '0');
  assert.equal(redis('EXISTS', other), '0');
  redis('DEL', mine, all);
});

test('uses in Redis stop at the visitor limit', { skip: !there && 'no Redis' }, () => {
  const [mine, all] = keys();
  const take = () => Number(redis('EVAL', TAKE_LUA, 2, mine, all, 2, 10, 60));
  assert.deepEqual([take(), take(), take()], [1, 1, 0]);
  assert.deepEqual(used([mine, all]), [2, 2]);
  redis('DEL', mine, all);
});
