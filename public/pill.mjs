// A choice between a few words: the chip slides and takes the width of the word.
const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;

export function pill(root, opts = {}) {
  const b = [...root.querySelectorAll(':scope>button')], chip = document.createElement('span'); chip.className = 'lv-pill__chip'; chip.setAttribute('aria-hidden', 'true'); chip.innerHTML = '<i class="lv-pill__time"></i>'; root.prepend(chip);
  let at = Math.max(0, b.findIndex(x => x.getAttribute('aria-checked') === 'true')), run = null; const free = () => b.map((x, i) => i).filter(i => !b[i].disabled);
  const place = () => { const x = b[at]; chip.style.width = x.offsetWidth + 'px'; chip.style.transform = `translateX(${x.offsetLeft}px)`; };
  const show = () => { b.forEach((x, i) => { x.setAttribute('aria-checked', i === at); x.tabIndex = i === at ? 0 : -1; }); place(); if (root.scrollWidth > root.clientWidth) root.scrollTo({ left: b[at].offsetLeft - (root.clientWidth - b[at].offsetWidth) / 2, behavior: calm() ? 'auto' : 'smooth' }); };
  const go = (i, tell = true) => { if (i === at || b[i].disabled) return; at = i; show(); if (tell) opts.change?.(i, b[i]); };
  const stop = () => { run?.cancel(); run = null; opts.auto = 0; };
  const next = () => { if (!opts.auto || calm()) return; run = chip.firstChild.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], opts.auto); if (document.hidden) run.pause(); run.onfinish = () => { const f = free(); go(f[(f.indexOf(at) + 1) % f.length]); next(); }; };
  const click = e => { const i = b.indexOf(e.target.closest('button')); if (i >= 0) { stop(); go(i); } };
  const key = e => { const f = free(), k = f.indexOf(at), rtl = getComputedStyle(root).direction === 'rtl' ? -1 : 1; const t = { ArrowRight: k + rtl, ArrowDown: k + 1, ArrowLeft: k - rtl, ArrowUp: k - 1, Home: 0, End: f.length - 1 }[e.key]; if (t === undefined) return; e.preventDefault(); stop(); go(f[(t + f.length) % f.length]); b[at].focus(); };
  const more = () => { const l = Math.abs(root.scrollLeft), m = root.scrollWidth - root.clientWidth; root.classList.toggle('more-before', l > 4); root.classList.toggle('more-after', l < m - 4); };
  const seen = () => run && (document.hidden ? run.pause() : run.play());
  root.addEventListener('click', click); root.addEventListener('keydown', key); root.addEventListener('pointerdown', stop); root.addEventListener('scroll', more, { passive: true }); document.addEventListener('visibilitychange', seen);
  const ro = new ResizeObserver(() => { root.classList.remove('is-ready'); place(); more(); void chip.offsetWidth; root.classList.add('is-ready'); }); b.forEach(x => ro.observe(x)); ro.observe(root); show(); next();
  const off = () => { stop(); ro.disconnect(); root.removeEventListener('click', click); root.removeEventListener('keydown', key); root.removeEventListener('pointerdown', stop); root.removeEventListener('scroll', more); document.removeEventListener('visibilitychange', seen); chip.remove(); root.classList.remove('is-ready', 'more-before', 'more-after'); };
  off.go = i => go(i, false); return off;
}
