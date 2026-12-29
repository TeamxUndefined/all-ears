// The reading glass and its small sister, the bead on the thread. Drawn once per size.
const TAU = 2 * Math.PI;
const LOOK = {
  light: { pane: ['#f7fcff', '#e7f2f9', '#e0eef7'], rim: ['#ffffff', '#bed3df', '#8eaebe', '#eaf8ff'], line: '#b1c5c8', glint: '#ffffff', ink: '#203d48', shadow: '#31546d3d' },
  dark: { pane: ['#233d4c', '#1c3240', '#213746'], rim: ['#bce1e5', '#456474', '#96b8c2', '#d2ebea'], line: '#658489', glint: '#d8ffff', ink: '#e3eff0', shadow: '#000a' },
};

/** back lies under the threads, front over them. */
export function drawGlass(back, front, { w, h, x, y, r, dark, scale, reading }) {
  const look = LOOK[dark ? 'dark' : 'light'];
  const [b, f] = [back, front].map((c) => {
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    const ctx = c.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    return ctx;
  });
  const disc = (radius) => {
    b.beginPath();
    b.arc(x, y, radius, 0, TAU);
    b.fill();
  };
  const small = Math.min(1, r / 40);
  const [first, ...rest] = look.pane;

  b.save();
  Object.assign(b, { shadowColor: look.shadow, shadowBlur: (3 + 6 * small) * scale, shadowOffsetX: small * scale, shadowOffsetY: (1.5 + 2.5 * small) * scale, fillStyle: rest[0] });
  disc(r - 0.5);
  b.restore();
  const pane = b.createRadialGradient(x - r * 0.32, y - r * 0.35, 0, x, y, r);
  [first, ...rest].forEach((c, i) => pane.addColorStop([0, 0.83, 1][i], c));
  b.fillStyle = pane;
  disc(r);

  const ring = (radius, from, to, width, colour, alpha) => {
    f.globalAlpha = alpha;
    f.lineWidth = width;
    f.strokeStyle = colour;
    f.beginPath();
    f.arc(x, y, radius, from, to);
    f.stroke();
  };
  const rim = f.createLinearGradient(x - r, y - r, x + r, y + r);
  look.rim.forEach((c, i) => rim.addColorStop([0, 0.45, 0.68, 1][i], c));
  ring(r - 0.2, 0, TAU, 1, look.line, 1);
  ring(r - 0.9, 0, TAU, 1.1, rim, 0.7);
  // The light: long soft arcs that fade out at both ends, strong at the upper left, faint across from it.
  const middle = Math.PI * 1.31;
  const arc = (towards, reach, width, strength) => {
    const fade = f.createConicGradient(towards - reach, x, y);
    for (let i = 0; i <= 12; i++) {
      const near = Math.sin((Math.PI * i) / 12) ** 2;
      fade.addColorStop((i / 12) * (reach / Math.PI), look.glint + Math.round(255 * near * strength).toString(16).padStart(2, '0'));
    }
    ring(r - 0.6 - width / 2, towards - reach, towards + reach, width, fade, 1);
  };
  arc(middle, 0.95, 1.1 + 1.5 * small, dark ? 0.42 : 0.7);
  arc(middle, 0.5, 0.8 + 0.9 * small, dark ? 0.75 : 1);
  arc(middle - Math.PI, 0.7, 0.7 + 0.8 * small, dark ? 0.24 : 0.6);
  if (!reading) return;

  // The reading line: what crosses it is what you hear now.
  const dot = y + r * 0.19;
  f.globalAlpha = 0.85;
  f.strokeStyle = f.fillStyle = look.ink;
  f.lineWidth = 1.2;
  f.beginPath();
  f.moveTo(x, y - r + 8);
  f.lineTo(x, dot - 6);
  f.moveTo(x, dot + 6);
  f.lineTo(x, y + r - 8);
  f.stroke();
  f.beginPath();
  f.arc(x, dot, 2.7, 0, TAU);
  f.fill();
}
