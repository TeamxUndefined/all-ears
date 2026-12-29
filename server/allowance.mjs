// How often the app may ask Sarvam. One wish costs about 0.03 rupees, one spoken wish about 0.12.
export const LIMITS = {
  wish: { visitor: 20, day: 400 },
  voice: { visitor: 8, day: 80 },
};

/** A wish and a spoken wish of up to 30 seconds in paise, rounded up: two 105B readings and one Prism question. */
export const WISH_PAISE = { wish: 10, voice: 25 };

/** Counts per day. `store` needs get(name) and set(name, number). */
export function takeOne(store, kind, visitor) {
  const mine = `${kind}:${visitor}`;
  const all = `${kind}:all`;
  if (store.get(mine) >= LIMITS[kind].visitor || store.get(all) >= LIMITS[kind].day) return false;
  store.set(mine, store.get(mine) + 1);
  store.set(all, store.get(all) + 1);
  return true;
}

/** Own material costs money, so it is counted in paise, not in uses. */
// One visitor's share fits the largest single input (20 minutes of audio, about 10 rupees);
// the day holds three such visitors, so that one person cannot use it up.
export const MONEY = { visitor: 1100, day: 3300 };

/** VISITOR_PAISE and DAY_PAISE change the two totals; anything odd keeps the default. */
export function moneyLimits(env = {}, usualMoney = MONEY) {
  const read = (value, usual) => (/^\d{1,9}$/.test(String(value ?? '').trim()) ? Number(value) : usual);
  return { visitor: read(env.VISITOR_PAISE, usualMoney.visitor), day: read(env.DAY_PAISE, usualMoney.day) };
}

/** Charges both totals or neither. */
export function spendPaise(store, visitor, paise, limits = MONEY) {
  const mine = `paise:${visitor}`;
  const all = 'paise:all';
  if (!Number.isInteger(paise) || paise <= 0) return false;
  if (store.get(mine) + paise > limits.visitor || store.get(all) + paise > limits.day) return false;
  store.set(mine, store.get(mine) + paise);
  store.set(all, store.get(all) + paise);
  return true;
}

/** Gives back a charge for a call that cost nothing. No total goes below zero. */
export function refundPaise(store, visitor, paise) {
  for (const name of [`paise:${visitor}`, 'paise:all']) store.set(name, Math.max(0, store.get(name) - paise));
}

export const paiseLeft = (store, visitor, limits = MONEY) => ({
  visitorPaise: Math.max(0, limits.visitor - store.get(`paise:${visitor}`)),
  dayPaise: Math.max(0, limits.day - store.get('paise:all')),
});

/** Someone with IPv6 owns a whole block of addresses, so the block counts as one visitor. */
export function network(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const middle = tail === undefined ? [] : Array(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...middle, ...right]
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':');
}
