// All Ears film. One virtual clock at 60 frames a second drives the real app; every frame is a picture of it.
// node film.mjs OUT START END   or   node film.mjs OUT look F,F,F
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createHash } from 'node:crypto';
const HERE = import.meta.dirname;
const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const [out, a, b] = process.argv.slice(2);
const APP = path.join(HERE, '..', 'public');
const TL = JSON.parse(fs.readFileSync(path.join(HERE, 'timeline.json')));
const MT = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'proof', 'meeting', 'meeting.json')));
// The answers Sarvam really gave for this call, kept in the repo; the film plays them back.
const heard = [...MT.transcribe].sort((x, y) => JSON.stringify(y).includes('Morning') - JSON.stringify(x).includes('Morning')).map(x => x.answer); let heardAt = 0;
const tracks = Object.fromEntries(TL.clips.map(c => [c.id, { at: c.at, end: c.end, wish: c.wish, s: c.map }]));
const TYPE = { html: 'text/html', mjs: 'text/javascript', js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', woff2: 'font/woff2', ttf: 'font/ttf', m4a: 'audio/mp4' };
const server = http.createServer((q, r) => { const p = decodeURIComponent(new URL(q.url, 'http://x').pathname); const f = path.join(APP, p === '/' ? 'index.html' : p); if (!f.startsWith(APP) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': TYPE[f.split('.').at(-1)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage', ...(process.env.GL || '').split(' ').filter(Boolean), '--autoplay-policy=no-user-gesture-required'] });
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, screen: { width: 1440, height: 810 }, colorScheme: 'light', reducedMotion: 'no-preference' });
await ctx.addInitScript({ path: path.join(HERE, 'virtual-clock.mjs') });
const page = await ctx.newPage();
page.on('pageerror', e => { errors.push(e.message); console.error('PAGE', e.message); });
page.on('console', m => { if (m.type() === 'error') { errors.push(m.text()); console.error('CONSOLE', m.text()); } });
await ctx.route('**/api/**', async route => { const u = new URL(route.request().url()), json = v => route.fulfill({ json: v }); let body = {}; try { body = route.request().postDataJSON() ?? {}; } catch {}
  if (u.pathname === '/api/status') return json({ live: true }); if (u.pathname === '/api/limits') return json({ live: true, left: { visitorPaise: 200, dayPaise: 600 } });
  if (u.pathname === '/api/recording') return json({ source: 'm4a' });
  if (u.pathname === '/api/transcribe') return json(heard[heardAt++]);
  if (u.pathname === '/api/judge') return json(MT.judge.at(-1).answer);
  console.error('API', u.pathname); return route.fulfill({ status: 403, json: {} }); });
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.addStyleTag({ content: fs.readFileSync(path.join(HERE, 'cards.css'), 'utf8') });
await page.evaluate(() => document.fonts.ready);
await page.evaluate(({ tracks, L, bring }) => {
  const $ = s => document.querySelector(s), vc = window.__vc, H = document.documentElement, B = document.body;
  const c01 = x => Math.min(1, Math.max(0, x)), inOut = x => (x = c01(x), x * x * x * (10 + x * (-15 + 6 * x))), out = x => 1 - (1 - c01(x)) ** 4, inn = x => c01(x) ** 2.4;
  // ---- lines of text: each word comes up out of a blur, and the whole line sinks back into it
  const TEXT = {
    why: '<h1>A long recording hides|the three minutes you need.</h1><p>A summary takes away the voice.</p>',
    tortoise: '<h1>Next, the one who|could never stay quiet.</h1>', bench: '<h1>And one from|the last bench.</h1>',
    tale: '<h1>One tale.|Three more languages.</h1><p>Marathi, Tamil, Bengali</p>',
    call: '<h1>Now bring your own.</h1><p>A Monday call. One minute long. Three things are for you.</p>',
    how: '<h2>Made with Sarvam</h2><ul><li>*Bulbul* speaks every story</li><li>*Saaras* writes down what was said</li><li>*Sarvam 105B* and *Prism* find your part</li><li>*Document AI* reads your pages</li></ul>',
    end: `<div class="fb">${$('.brand svg').outerHTML}<span>All Ears</span></div><h1>Keep the voice.|Skip the wait.</h1><p>github.com/TeamxUndefined/all-ears</p>` };
  const cards = L.map(({ id, from, to }) => { const d = document.createElement('div'); d.className = 'fc'; d.innerHTML = TEXT[id]; H.append(d); let n = 0; const words = [];
    for (const el of d.querySelectorAll('h1,h2,p,li')) { const strong = el.innerHTML; el.innerHTML = strong.split('|').map(line => line.trim().split(/\s+/).map(w => { const b = /^\*|\*$/.test(w); return `<span class="w${b ? ' b' : ''}">${w.replaceAll('*', '')}</span>`; }).join(' ')).join('<br>'); const first = n; for (const w of el.querySelectorAll('.w')) { words.push([w, .22 + n * .075 + (el.matches('p') ? .25 : 0)]); n++; } if (el.matches('li')) n = first + 5; }
    const brand = d.querySelector('.fb'); if (brand) words.unshift([brand, .05]); return { d, from, to, words }; });
  const cur = document.createElement('div'); cur.id = 'fcur'; cur.innerHTML = '<svg viewBox="0 0 24 24" width="30" height="30"><path d="M5 3l14 9.2-6.300 1.300L9.300 20z" fill="#fff" stroke="#173844" stroke-width="1.500" stroke-linejoin="round"/></svg>'; H.append(cur);
  let now = -1, lastF = 119, live = null, pos = { x: 1000, y: 640 }, move = null, press = -99;
  const nap = ms => new Promise(r => vc.native.timeout(r, ms));
  const until = async (t, l) => { for (let i = 0; i < 9000; i++) { if (t()) return; await nap(5); if (i % 4 === 3) vc.step(0); } throw new Error('waited for ' + l + ' view=' + B.dataset.view + ' err=' + $('#error').textContent + ' ' + $('#bring-status')?.textContent); };
  const go = (s, n = 46) => () => { const e = $(s); if (!e) throw new Error('no ' + s); const r = (e.closest('label') ?? e).getBoundingClientRect(); move = { from: { ...pos }, to: { x: r.x + Math.min(r.width * .5, 130), y: r.y + r.height * .56 }, f: now, n }; };
  const click = s => async () => { press = now; $(s).click(); await nap(30); };
  const wish = w => `[name=wish][value="${w}"]`, book = k => `.others [data-scene="${k}"]`;
  const open = k => async () => { live = null; $('#audio').pause(); if (B.dataset.view === 'player') { $('#back').click(); await nap(30); } if (B.dataset.scene !== k) { $(book(k)).click(); await until(() => B.dataset.scene === k && !$('#begin').disabled, k); } B.scrollTop = 0; };
  const begin = k => async () => { press = now; $('#begin').click(); await until(() => B.dataset.view === 'player', 'player ' + k); live = k; };
  const quiet = k => async () => { await open(k)(); $(wish(tracks[k].wish)).click(); await begin(k)(); };
  const st = k => tracks[k].at / 60, en = k => tracks[k].end / 60, E = [], at = (t, f) => E.push([Math.round(t * 60), f]), scenes = [], cam = [], curOn = [];
  const story = (k, from) => { const w = wish(tracks[k].wish), t = st(k); at(from - .5, open(k)); scenes.push([from, en(k) + .25]); cam.push([t - .4, en(k)]); curOn.push([from + .7, t - .5]); at(t - 2.75, go(w)); at(t - 1.95, click(w)); at(t - 1.75, go('#begin')); at(t - .95, begin(k)); };
  story('khichdi', 6.3); story('kachbo', en('khichdi') + 3.1); story('ball', en('kachbo') + 3.1);
  const T3 = ['kasav', 'aamai', 'kochchhop']; T3.forEach((k, i) => { at(st(k) - .85, quiet(k)); scenes.push([st(k) - .8, en(k) + (i < 2 ? .1 : .25)]); cam.push([st(k) - .5, en(k)]); });
  const O = bring; at(O - .6, async () => { live = null; $('#audio').pause(); $('#back').click(); await nap(30); $('#bring-back').click(); await nap(30); $('[data-bring]').click(); await until(() => $('#pick').offsetParent, 'bring'); B.scrollTop = 0; });
  scenes.push([O + .3, en('own') + .3]); cam.push([st('own') - .4, en('own')]); curOn.push([O + 1.2, st('own') - 1.2]);
  at(O + 1.5, go('#pick')); at(O + 2.4, async () => { press = now; window.__file(); await until(() => !$('#bring-have').hidden, 'the call'); });
  const type = (s, text, t0, t1) => { const n = Math.round((t1 - t0) * 60); for (let i = 0; i <= n; i++) at(t0 + i / 60, () => { const e = $(s); e.value = text.slice(0, Math.round(text.length * i / n)); e.dispatchEvent(new Event('input', { bubbles: true })); }); };
  at(O + 3.3, go('#own-text')); type('#own-text', 'What are my tasks from this call? I am Kabir.', O + 4.2, O + 6.4); at(O + 6.5, go('#own-listen'));
  at(st('own') - 1.0, async () => { press = now; $('#own-listen').click(); await until(() => B.dataset.view === 'player' && B.dataset.scene === 'own', 'own player'); live = 'own'; });
  E.sort((x, y) => x[0] - y[0]); let ei = 0;
  window.__f = async f => { now = f; while (ei < E.length && E[ei][0] <= f) { await E[ei][1](); ei++; }
    if (live) { const k = tracks[live], [s, r] = k.s[Math.min(k.s.length - 1, Math.max(0, f - k.at))]; const A = $('#audio'); A.currentTime = s; if (Math.abs(A.playbackRate - r) > .3) A.playbackRate = r; }
    vc.step((f - lastF) * 1000 / 60); lastF = f; const t = f / 60;
    for (const { d, from, to, words } of cards) { const on = t > from - .1 && t < to + .05; d.style.visibility = on ? 'visible' : 'hidden'; if (!on) continue; const gone = inn((t - (to - .62)) / .62); d.style.opacity = 1; for (const [w, delay] of words) { const p = out((t - from - delay) / 1.05); w.style.opacity = (p * (1 - gone)).toFixed(4); w.style.filter = p < .999 || gone > 0 ? `blur(${((1 - p) * 15 + gone * 11).toFixed(2)}px)` : 'none'; w.style.transform = `translateY(${((1 - p) * 20 - gone * 12).toFixed(3)}px)`; } }
    let v = 0; for (const [a, b] of scenes) v = Math.max(v, Math.min(inOut((t - a) / .95), 1 - inOut((t - b) / .7)));
    let z = 0; for (const [a, b] of cam) if (t > a && t < b + 1) z = Math.max(z, inOut((t - a) / Math.min(9, (b - a) * .6)) * (1 - .0 * t));
    B.style.opacity = v.toFixed(4); B.style.filter = v < .999 ? `blur(${((1 - v) * 14).toFixed(2)}px)` : 'none'; B.style.transformOrigin = '50% 44%'; B.style.transform = `scale(${(1 + .035 * z - .018 * (1 - v)).toFixed(5)})`;
    if (move) { const u = inOut((f - move.f) / move.n); pos = { x: move.from.x + (move.to.x - move.from.x) * u, y: move.from.y + (move.to.y - move.from.y) * u - Math.sin(u * Math.PI) * 14 }; }
    const cu = Math.max(0, ...curOn.map(([s, e]) => Math.min(inOut((t - s) / .45), inOut((e - t) / .45)))), pr = Math.max(0, 1 - Math.abs(f - press - 5) / 10); cur.style.opacity = cu.toFixed(3); cur.style.transform = `translate(${pos.x.toFixed(2)}px,${pos.y.toFixed(2)}px) scale(${(1 - .15 * pr).toFixed(3)})`;
    return { f, live, src: $('#audio').currentTime, rate: +$('#audio').playbackRate.toFixed(2), pace: $('#pace').textContent, view: B.dataset.view, scene: B.dataset.scene, shown: +v.toFixed(2) }; };
  window.__skip = async (from, to) => { let r; for (let f = from; f < to; f++) if (f >= to - 1 || f % 20 === 0 || E.some(e => e[0] === f)) r = await window.__f(f); return r; };
}, { tracks, L: TL.cards, bring: TL.bring });
await page.exposeFunction('__file', async () => page.setInputFiles('#file', { name: 'monday-call.wav', mimeType: 'audio/wav', buffer: fs.readFileSync(path.join(HERE, '..', 'proof', 'meeting', 'monday-call.wav')) }));
const cdp = await ctx.newCDPSession(page); fs.mkdirSync(out, { recursive: true });
const SC = 1.2; const shot = async (f, q = 95) => Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: q, optimizeForSpeed: true, clip: { x: 0, y: 0, width: 1600, height: 900, scale: SC } })).data, 'base64');
const START = 120; let at = START; // the film before second 2 is the opening clip
const skip = async to => { for (; at < to - 70;) { const n = Math.min(to - 70, at + 600); await page.evaluate(([x, y]) => window.__skip(x, y), [at, n]); at = n; } while (at < to) { await page.evaluate(f => window.__f(f), at); at++; } while (false) { const n = Math.min(to, at + 120); await page.evaluate(([x, y]) => window.__skip(x, y), [at, n]); at = n; } };
if (a === 'look') { for (const f of b.split(',').map(Number)) { await skip(f); const m = await page.evaluate(f => window.__f(f), f); at = f + 1; fs.writeFileSync(`${out}/look-${String(f).padStart(5, '0')}.jpg`, await shot(f, 88)); console.log(JSON.stringify(m)); } }
else { const s = Math.max(START, +a), e = +b, t0 = Date.now(); await skip(s); let prev = '', same = 0; for (let f = s; f < e; f++) { await page.evaluate(f => window.__f(f), f); const j = await shot(f); const h = createHash('md5').update(j).digest('hex'); if (h === prev) same++; prev = h; fs.writeFileSync(`${out}/f${String(f).padStart(5, '0')}.jpg`, j); if ((f - s) % 300 === 0) console.log(f, ((Date.now() - t0) / (f - s + 1)).toFixed(0) + 'ms'); } console.log('DONE', s, e, 'same as before:', same); }
console.log('errors', errors.length); await browser.close(); server.close();
