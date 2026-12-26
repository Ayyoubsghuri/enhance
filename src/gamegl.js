// "Game look": makes footage resemble an early-2000s 3D game. The picture is
// rendered small, surfaces are flattened into painted textures, edges are kept
// clean but soft, and exposure and color are pulled towards the dim, warm,
// slightly brown light of games from that time.
import { createProgram, createTexture } from './fastgl.js';

const HEAD = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D t, b; uniform vec2 size; uniform float amount, color, flip;
float luma(vec3 c){ return dot(c, vec3(.299,.587,.114)); }`;

// Kuwahara filter over eight soft sectors: flat patches, crisp borders. The
// samples are written out with their weights precomputed, which keeps it fast.
const SAMPLES = (() => {
  const R = 3, out = [];
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
    const r2 = x * x + y * y;
    if (!r2 || r2 > R * R + 0.5) continue;
    const g = Math.exp(-r2 / 5), a = (Math.atan2(y, x) / (Math.PI / 4) + 8) % 8, k = Math.floor(a), f = a - k;
    let line = `c=texture(t,q+vec2(${x}.,${y}.)/size).rgb;`;
    for (const [n, w] of [[k % 8, g * (1 - f)], [(k + 1) % 8, g * f]]) {
      if (w > 1e-4) line += `m${n}+=vec4(c,1.)*${w.toFixed(5)};v${n}+=c*c*${w.toFixed(5)};`;
    }
    out.push(line);
  }
  return out.join('\n');
})();
const each = (f) => [0, 1, 2, 3, 4, 5, 6, 7].map(f).join('\n');
const PAINT = `${HEAD}
void main(){
  vec2 q = vec2(uv.x, mix(uv.y, 1.-uv.y, flip));
  vec3 c = texture(t, q).rgb, sum = vec3(0), s; float ws = 0., w;
  ${each((n) => `vec4 m${n}=vec4(c,1.)*.25; vec3 v${n}=c*c*.25;`)}
  ${SAMPLES}
  ${each((n) => `c=m${n}.rgb/m${n}.w; s=abs(v${n}/m${n}.w-c*c); w=dot(s,vec3(500)); w=max(1./(1.+w*w*sqrt(w)),1e-7); sum+=c*w; ws+=w;`)}
  o = vec4(sum/ws, 1.);
}`;

const GLOW = `${HEAD}
void main(){
  vec2 q = vec2(uv.x, 1.-uv.y); vec3 s = vec3(0); float n = 0.;
  for(int y=-3;y<=3;y++) for(int x=-3;x<=3;x++){
    vec3 c = texture(t, q+vec2(x,y)*3./size).rgb; float w = exp(-float(x*x+y*y)/7.);
    s += c*smoothstep(.62,1.,luma(c))*w; n += w;
  }
  o = vec4(s/n, 1.);
}`;

const FINISH = `${HEAD}
uniform sampler2D raw; uniform float gamma;
void main(){
  vec2 q = vec2(uv.x, 1.-uv.y), px = 1./size;
  vec3 e = texture(t,q).rgb, soft = e*4.;
  for(int i=0;i<4;i++){
    vec2 d = vec2(i<2?1:-1, (i&1)==0?1:-1);
    soft += texture(t,q+d*px*.7).rgb*.8;
  }
  soft /= 7.2; // smooth, anti-aliased borders instead of jagged paint patches
  vec3 fine = texture(raw,uv).rgb;
  // A little of the real surface comes back, like a low-resolution photo texture.
  vec3 c = soft + clamp(luma(fine)-luma(soft), -.05, .05)*.16;
  c = pow(clamp(c,0.,1.), vec3(gamma));
  if(color > .5){
    // Vegetation of that era is olive, never neon.
    float green = max(0., c.g-max(c.r,c.b));
    c += green*vec3(.42,-.2,.12);
    float y = luma(c);
    c = mix(vec3(y), c, 1.16);
    c += texture(b,q).rgb*vec3(.1,.07,.03);
    // Sunlit warmth in the middle, brown shadows, whites that never burn out.
    c *= mix(vec3(1.05,1.,.93), vec3(1.), smoothstep(.45,.85,y));
    c = vec3(.05,.034,.028) + c*vec3(.93,.945,.95);
    c = mix(c, .62+(1.-exp(-(c-.62)*2.2))*.42, step(.62,c));
  }
  o = vec4(clamp(mix(fine, c, amount),0.,1.), 1.);
}`;

export class GameLook {
  constructor(w, h, outW, outH) {
    const s = Math.min(1, 720 / Math.min(w, h));
    this.w = Math.max(2, Math.round(w * s)); this.h = Math.max(2, Math.round(h * s));
    this.small = new OffscreenCanvas(this.w, this.h);
    this.ctx = this.small.getContext('2d');
    this.ctx.imageSmoothingQuality = 'high';
    this.tiny = new OffscreenCanvas(32, 32).getContext('2d', { willReadFrequently: true });
    this.gamma = 0;
    this.canvas = new OffscreenCanvas(outW, outH);
    const gl = (this.gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true }));
    if (!gl) throw new Error('This browser has no WebGL 2, which the game look needs.');
    [this.paint, this.glow, this.finish] = [PAINT, GLOW, FINISH].map((f) => createProgram(gl, f, ['t', 'b', 'raw', 'gamma', 'size', 'amount', 'color', 'flip']));
    this.raw = createTexture(gl);
    this.stages = [0, 1, 2].map(() => {
      const tex = createTexture(gl), fbo = gl.createFramebuffer();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.w, this.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fbo };
    });
    gl.bindVertexArray(gl.createVertexArray());
  }

  /** Brings the middle brightness of the scene near that of a game render.
   *  Follows the footage slowly so the picture does not flicker, but jumps on a cut. */
  exposure() {
    this.tiny.drawImage(this.small, 0, 0, 32, 32);
    const d = this.tiny.getImageData(0, 0, 32, 32).data, y = [];
    for (let i = 0; i < d.length; i += 4) y.push((d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255);
    y.sort((a, b) => a - b);
    const mid = Math.min(0.9, Math.max(0.08, y[512]));
    const want = Math.min(1.7, Math.max(0.85, Math.log(0.37) / Math.log(mid)));
    const jump = !this.gamma || Math.abs(mid - this.mid) > 0.12;
    this.gamma = jump ? want : this.gamma + (want - this.gamma) * 0.06;
    this.mid = mid;
    return this.gamma;
  }

  pass(prog, inputs, target, set = {}) {
    const gl = this.gl;
    gl.useProgram(prog.p);
    inputs.forEach(([name, tex], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(prog[name], i); });
    gl.uniform2f(prog.size, this.w, this.h);
    for (const [k, v] of Object.entries(set)) gl.uniform1f(prog[k], v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.fbo ?? null);
    gl.viewport(0, 0, target ? this.w : this.canvas.width, target ? this.h : this.canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  render(source, w, h, { strength, color }) {
    const gl = this.gl, [a, b, c] = this.stages;
    if (gl.isContextLost()) throw new Error('The graphics chip was reset by the system. Please try again.');
    this.ctx.drawImage(source, 0, 0, this.w, this.h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.raw);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, this.small);
    this.pass(this.paint, [['t', this.raw]], a, { flip: 0 });
    // Each pass merges more small detail into one surface.
    this.pass(this.paint, [['t', a.tex]], c, { flip: 1 });
    this.pass(this.paint, [['t', c.tex]], a, { flip: 1 });
    this.pass(this.paint, [['t', a.tex]], b, { flip: 1 });
    this.pass(this.glow, [['t', b.tex]], c);
    this.pass(this.finish, [['t', b.tex], ['b', c.tex], ['raw', this.raw]], null, { amount: Math.min(1, strength * 1.18), color: color ? 1 : 0, gamma: color ? this.exposure() : 1 });
    return this.canvas;
  }

  dispose() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
