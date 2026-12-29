// Twenty-five silk threads, drawn in one pass. The graphics chip works out every curve,
// so a picture costs the page nothing but a handful of numbers.
const THREADS = 25;
export const SILK = {
  light: { threads: ['#607990', '#9bb8bf', '#9cbac5', '#cddcdb', '#56819f', '#aac2d2', '#95afba', '#c7ccc1'], body: ['#84a0b2', 0.175], cord: ['#7596a8', 0.86], shadow: ['#335a77', 0.3], sheen: 0.5, back: 0.8 },
  dark: { threads: ['#a2c2cf', '#83afb8', '#6babbb', '#b5cdc9', '#8bb7de', '#84b3c4', '#92a8b7', '#a9b0a3'], body: ['#0a1c28', 0.1], cord: ['#47707f', 0.8], shadow: ['#020a10', 0.55], sheen: 0.22, back: 0.6 },
};
const COMMON = `#version 300 es
precision highp float;
uniform vec2 uSize, uCentre; uniform float uR, uFlow, uAmp, uBase, uFan, uScale, uSegments, uMargin, uWave, uLens;
uniform sampler2D uOpen;
float openAt(float x){ return texture(uOpen, vec2(clamp(x/uSize.x,0.,1.),.5)).r; }
// Where thread k runs round the cord at x: sine is its height, cosine tells front from back.
float turn(float k, float s){ return (k/24.-.5)*3.7 + 1.2*sin(s*.0217+3.3) + .45*sin(s*.0129+2.) + .15*sin(s*.037+k*2.1); }
// a thread's height at x: wound into the cord, or laid out flat beside the others
float thread(float k, float x, float o){
  float f = k/${THREADS - 1}.-.5, s = x-uCentre.x+uFlow;
  float d = (abs(x-uCentre.x)/uR-1.)*3.4, pinch = 1.-.42*exp(-d*d);
  float cord = (7.6+1.2*sin(s*.019+4.2))*pinch*sin(turn(k,s)) + uWave*(3.6*sin(s*.0217+3.62) + .7*sin(s*.041+k*.9));
  return uCentre.y + mix(cord*uAmp + uBase, uBase + f*uFan + .22*sin(s*.032+k*2.4), o);
}
// the reading glass enlarges its middle by half and lets go softly at the rim
vec2 seen(vec2 q){
  vec2 d = (q-uCentre)/uR; float r2 = dot(d,d);
  return r2>=1. ? q : uCentre + d*uR*(1.+uLens*pow(1.-r2*sqrt(r2),2.4));
}
vec4 place(vec2 p){ return vec4(p.x/uSize.x*2.-1., 1.-p.y/uSize.y*2., 0., 1.); }
float across(){ return mix(-uMargin, uSize.x+uMargin, float(gl_VertexID>>1)/uSegments); }
float side(){ return float(gl_VertexID&1)*2.-1.; }`;
const THREAD_VS = `${COMMON}
uniform float uWidth; uniform vec3 uShades[8];
out float vD, vX, vHalf; flat out vec3 vColour; out float vSheen, vFace, vDeep; uniform float uDeep;
void main(){
  float k = float(gl_InstanceID), x = across(), e = .75;
  vec2 a = seen(vec2(x-e, thread(k,x-e,openAt(x-e)))), b = seen(vec2(x+e, thread(k,x+e,openAt(x+e))));
  vec2 p = seen(vec2(x, thread(k,x,openAt(x)))), t = normalize(b-a), n = vec2(-t.y,t.x);
  float strong = mod(k,4.)<.5 ? 1.12 : .80, wide = uWidth*mix(1., strong, openAt(x));
  float reach = wide*.5 + 1.3 + 1./uScale;
  p += n*side()*reach;
  vD = side()*reach; vX = p.x; vColour = uShades[int(k)%8]; vHalf = wide*.5;
  float s = x+uFlow; vSheen = smoothstep(.25,.95,sin(s*.021+k*2.1)*.6+sin(s*.047+k*4.7)*.4);
  float o = openAt(x); vDeep = mix(uDeep,1.,o); vFace = mix(cos(turn(k, x-uCentre.x+uFlow)), 1., smoothstep(0.,.35,o)); vSheen *= .12+.88*o;
  gl_Position = place(p);
}`;
const THREAD_FS = `#version 300 es
precision highp float;
in float vD, vX, vHalf, vSheen, vFace, vDeep; uniform float uFace, uBack; flat in vec3 vColour; uniform float uScale, uGloss, uPlayed, uFaint, uBlend; out vec4 colour;
float line(float d, float h){ return clamp((h-abs(d))*uScale+.5, 0., 1.)*min(1., h*2.*uScale); }
void main(){
  float turned = smoothstep(-.42,-.12,vFace*uFace);
  if(turned<=0.) discard;
  float a = line(vD, vHalf)*turned, g = line(vD+vHalf+.28, .34)*uGloss*vSheen;
  float round_ = (1.08-.16*smoothstep(-vHalf,vHalf,vD))*mix(uBack,1.,smoothstep(-.5,.45,vFace))*vDeep;
  float to = uPlayed<0. ? 1. : mix(uFaint, 1., smoothstep(uPlayed+uBlend,uPlayed-uBlend,vX));
  vec4 c = vec4(min(vColour*round_,1.),1.)*a; c = c + vec4(g)*(1.-c.a);
  colour = c*to;
}`;
const FILL_VS = `${COMMON}
uniform float uKind; out float vV, vO, vX;
void main(){
  float x = across(), o = openAt(x), top = 1e4, low = -1e4;
  for(int k=0;k<${THREADS};k++){ float y = thread(float(k),x,o); top=min(top,y); low=max(low,y); }
  float s = side();
  vec2 p = uKind<.5 ? seen(vec2(x, s<0.?top:low)) : seen(vec2(x+1.2, low)) + vec2(0., s<0.?-3.5:6.5);
  vV = s; vO = o; vX = p.x; gl_Position = place(p);
}`;
const FILL_FS = `#version 300 es
precision highp float;
in float vV, vO, vX; uniform float uKind, uAlpha, uPlayed, uFaint, uCord, uBlend; uniform vec3 uTone, uCordTone; out vec4 colour;
void main(){
  float a = uAlpha;
  if(uKind>.5){ float u = vV*.5+.5; a *= smoothstep(0.,.34,u)*pow(1.-u,1.5)*1.5*(1.-.72*vO); }
  if(uPlayed>=0.) a *= mix(uFaint,1.,smoothstep(uPlayed+uBlend,uPlayed-uBlend,vX));
  vec3 tone = uTone;
  if(uKind<.5){ float c = 1.-smoothstep(0.,.55,vO); a = mix(a,uCord,c); tone = mix(tone,uCordTone,c); }
  colour = vec4(tone,1.)*a;
}`;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
  }
  gl.linkProgram(p);
  const at = new Map();
  return { use: () => gl.useProgram(p), at: (n) => (at.has(n) ? at.get(n) : at.set(n, gl.getUniformLocation(p, n)).get(n)) };
}

/** Fallback 2D renderer used only when WebGL 2 is unavailable. */
function makeSilk2D(canvas, z) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  let W = 1, H = 1, S = 1;
  const turn2 = (k, s) => (k / 24 - 0.5) * 3.7 + 1.2 * Math.sin(s * 0.0217 + 3.3) + 0.45 * Math.sin(s * 0.0129 + 2) + 0.15 * Math.sin(s * 0.037 + k * 2.1);
  const threadY = (k, x, o, flow, c, r) => {
    const f = k / (THREADS - 1) - 0.5, s = x - c[0] + flow;
    const d = (Math.abs(x - c[0]) / r - 1) * 3.4, pinch = 1 - 0.42 * Math.exp(-d * d);
    const cord = (7.6 + 1.2 * Math.sin(s * 0.019 + 4.2)) * pinch * Math.sin(turn2(k, s)) + z.wave * (3.6 * Math.sin(s * 0.0217 + 3.62) + 0.7 * Math.sin(s * 0.041 + k * 0.9));
    return c[1] + (cord * z.amp + z.base) * (1 - o) + (z.base + f * z.fan + 0.22 * Math.sin(s * 0.032 + k * 2.4)) * o;
  };
  const lens = (qx, qy, c, r) => {
    const dx = (qx - c[0]) / r, dy = (qy - c[1]) / r, r2 = dx * dx + dy * dy;
    if (r2 >= 1) return [qx, qy];
    const m = 1 + z.lens * Math.pow(1 - r2 * Math.sqrt(r2), 2.4);
    return [c[0] + dx * r * m, c[1] + dy * r * m];
  };
  return {
    canvas,
    size(w, h, scale) { [W, H, S] = [w, h, scale]; canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale); },
    draw({ flow, open, dark, centre, r, played = -1 }) {
      const look = SILK[dark ? 'dark' : 'light'];
      ctx.setTransform(S, 0, 0, S, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const steps = Math.min(120, z.segments);
      for (let k = 0; k < THREADS; k++) {
        ctx.beginPath();
        ctx.strokeStyle = look.threads[k % 8];
        ctx.lineWidth = z.width * (k % 4 === 0 ? 1.12 : 0.9);
        ctx.globalAlpha = played < 0 ? 0.92 : 0.85;
        for (let i = 0; i <= steps; i++) {
          const x = -z.margin + (i / steps) * (W + 2 * z.margin);
          const [px, py] = lens(x, threadY(k, x, open(x), flow, centre, r), centre, r);
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    },
  };
}

/** shape: {amp, base, fan, width, segments, faint}; draw({flow, open(x)->0..1 or same, dark, played}) */
export function makeSilk(canvas, shape) {
  const z = { amp: 1, base: 0, fan: 64, width: 0.78, segments: 240, faint: 0.4, margin: 6, wave: 1, lens: 0.5, ...shape };
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, premultipliedAlpha: true });
  if (!gl) return makeSilk2D(canvas, z);
  const threads = program(gl, THREAD_VS, THREAD_FS);
  const fill = program(gl, FILL_VS, FILL_FS);
  gl.bindVertexArray(gl.createVertexArray());
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.clearColor(0, 0, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const table = new Float32Array(512);
  let W = 1, H = 1, S = 1;
  return {
    canvas,
    size(w, h, scale) { [W, H, S] = [w, h, scale]; canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale); gl.viewport(0, 0, canvas.width, canvas.height); },
    draw({ flow, open, dark, centre, r, played = -1 }) {
      for (let i = 0; i < 512; i++) table[i] = open(((i + 0.5) / 512) * W);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, 512, 1, 0, gl.RED, gl.FLOAT, table);
      const look = SILK[dark ? 'dark' : 'light'];
      const shared = (p) => {
        p.use();
        gl.uniform2f(p.at('uSize'), W, H); gl.uniform2f(p.at('uCentre'), centre[0], centre[1]);
        for (const [n, v] of [['uR', r], ['uFlow', flow], ['uAmp', z.amp], ['uBase', z.base], ['uFan', z.fan], ['uScale', S], ['uSegments', z.segments], ['uMargin', z.margin], ['uWave', z.wave], ['uLens', z.lens], ['uPlayed', played], ['uFaint', z.faint], ['uBlend', r]]) gl.uniform1f(p.at(n), v);
      };
      gl.clear(gl.COLOR_BUFFER_BIT);
      shared(fill);
      for (const [kind, [tone, alpha]] of [[1, look.shadow], [0, look.body]]) {
        gl.uniform1f(fill.at('uKind'), kind); gl.uniform1f(fill.at('uAlpha'), alpha); gl.uniform1f(fill.at('uCord'), look.cord[1]); gl.uniform3fv(fill.at('uCordTone'), rgb(look.cord[0])); gl.uniform3fv(fill.at('uTone'), rgb(tone));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 2 * (z.segments + 1));
      }
      shared(threads);
      gl.uniform1f(threads.at('uWidth'), z.width); gl.uniform1f(threads.at('uGloss'), look.sheen); gl.uniform3fv(threads.at('uShades[0]'), look.threads.flatMap(rgb));
      gl.uniform1f(threads.at('uBack'), look.back);
      gl.uniform1f(threads.at('uDeep'), dark ? 1 : 0.9);
      // the back of the cord first, then the front over it
      for (const face of [-1, 1]) {
        gl.uniform1f(threads.at('uFace'), face);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (z.segments + 1), THREADS);
      }
    },
  };
}

const step = (x) => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };
/** How far the threads lie open at distance d from the middle of a glass of radius r. */
export const openUnderGlass = (d, r) => step((0.957 - Math.abs(d) / r) / 0.523);
