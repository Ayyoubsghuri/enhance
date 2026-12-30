// The lite network written directly for WebGL 2. Safari leaks memory with the
// general AI engine's GPU build, and its processor build is slow; this needs neither.
// Features live in texture arrays of 12 layers (48 channels) at half resolution.
import { createProgram } from './fastgl.js';

const HEAD = '#version 300 es\nprecision highp float; precision highp int; precision highp sampler2DArray;\n';
const OUTS = [0, 1, 2, 3].map((k) => `layout(location=${k}) out vec4 o${k};`).join('');

const READ = `${HEAD}${OUTS} uniform sampler2D t; uniform vec3 rd[48];
void main(){ ivec2 p = ivec2(gl_FragCoord.xy)*2; vec3 a=texelFetch(t,p,0).rgb, b=texelFetch(t,p+ivec2(1,0),0).rgb, c=texelFetch(t,p+ivec2(0,1),0).rgb, d=texelFetch(t,p+ivec2(1,1),0).rgb;
#define R(i) (dot(rd[4*(i)],a)+dot(rd[4*(i)+1],b)+dot(rd[4*(i)+2],c)+dot(rd[4*(i)+3],d))
o0=vec4(R(0),R(1),R(2),R(3)); o1=vec4(R(4),R(5),R(6),R(7)); o2=vec4(R(8),R(9),R(10),R(11)); o3=vec4(0); }`;

/** 3x3 convolution from `layers` to four output layers; outside the tile counts as zero. */
const conv = (layers) => {
  let body = '';
  for (let tap = 0; tap < 9; tap++) {
    body += `q=p+ivec2(${(tap % 3) - 1},${Math.floor(tap / 3) - 1}); if(q.x>=0&&q.y>=0&&q.x<size.x&&q.y<size.y){\n`;
    for (let l = 0; l < layers; l++) {
      const i = (tap * layers + l) * 4;
      body += `v=texelFetch(t,ivec3(q,${l}),0); if(relu) v=max(v,0.);`;
      for (let k = 0; k < 4; k++) body += `s${k}+=w${k}[${i}]*v.x+w${k}[${i + 1}]*v.y+w${k}[${i + 2}]*v.z+w${k}[${i + 3}]*v.w;`;
      body += '\n';
    }
    body += '}\n';
  }
  const n = layers * 36;
  return `${HEAD}${OUTS} uniform sampler2DArray t, r, g; uniform ivec2 size; uniform int first; uniform bool relu, addR, addG;
${[0, 1, 2, 3].map((k) => `layout(std140) uniform W${k}{ vec4 w${k}[${n + 1}]; };`).join('\n')}
void main(){ ivec2 p=ivec2(gl_FragCoord.xy), q; vec4 v, s0=w0[${n}], s1=w1[${n}], s2=w2[${n}], s3=w3[${n}];
${body}
${[0, 1, 2, 3].map((k) => `if(addR) s${k}+=texelFetch(r,ivec3(p,first+${k}),0); if(addG) s${k}+=texelFetch(g,ivec3(p,first+${k}),0); o${k}=s${k};`).join('\n')} }`;
};

// Smooth 2x enlargement plus the network's detail; `same` averages it back to 1x.
const LAST = `${HEAD}out vec4 o; uniform sampler2D t; uniform sampler2DArray h; uniform ivec2 size; uniform mat3 up[36]; uniform bool same;
vec3 at(ivec2 P){ ivec2 p=P/2, s=P-p*2, f=P/4, d=P-f*4; int k=(s.y*2+s.x)*9, n=d.y*4+d.x; vec3 c=vec3(0);
  for(int y=0;y<3;y++) for(int x=0;x<3;x++) c+=up[k+y*3+x]*texelFetch(t,clamp(p+ivec2(x-1,y-1),ivec2(0),size-1),0).rgb;
  for(int j=0;j<3;j++) c[j]+=texelFetch(h,ivec3(f,j*4+n/4),0)[n%4];
  return clamp(c,0.,1.); }
void main(){ ivec2 p=ivec2(gl_FragCoord.xy); o=vec4(same ? (at(p*2)+at(p*2+ivec2(1,0))+at(p*2+ivec2(0,1))+at(p*2+1))*.25 : at(p), 1); }`;

const half = (h) => {
  const e = (h >> 10) & 31, f = h & 1023, s = h & 32768 ? -1 : 1;
  return s * (e ? 2 ** (e - 15) * (1 + f / 1024) : (f / 1024) * 2 ** -14);
};

export class LiteGL {
  constructor(buffer) {
    const all = Float32Array.from(new Uint16Array(buffer), half);
    let at = 0;
    const take = (n) => all.subarray(at, (at += n));
    const gl = (this.gl = new OffscreenCanvas(1, 1).getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' }));
    if (!gl || !(gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'))) throw new Error('No WebGL 2 with 16-bit colour');
    gl.getExtension('EXT_color_buffer_float'); // makes RGBA16F renderable in WebGL 2
    gl.bindVertexArray(gl.createVertexArray());
    const make = (code, names) => {
      const s = createProgram(gl, code, names);
      gl.useProgram(s.p);
      for (const [i, n] of ['t', 'r', 'g', 'h'].entries()) if (names.includes(n)) gl.uniform1i(s[n], i);
      for (let k = 0; k < 4; k++) {
        const b = gl.getUniformBlockIndex(s.p, `W${k}`);
        if (b !== gl.INVALID_INDEX) gl.uniformBlockBinding(s.p, b, k);
      }
      return s;
    };
    const names = ['t', 'r', 'g', 'size', 'first', 'relu', 'addR', 'addG'];
    this.read = make(READ, ['t', 'rd']);
    gl.uniform3fv(this.read.rd, take(144));
    this.last = make(LAST, ['t', 'h', 'size', 'up', 'same']);
    gl.uniformMatrix3fv(this.last.up, false, take(324));
    this.stem = make(conv(3), names);
    this.conv = make(conv(12), names);
    const weights = (layers) => Array.from({ length: 12 }, () => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.UNIFORM_BUFFER, b);
      gl.bufferData(gl.UNIFORM_BUFFER, take(layers * 144 + 4), gl.STATIC_DRAW);
      return b;
    });
    this.weights = [weights(3), ...Array.from({ length: 15 }, () => weights(12))];
    this.fbo = gl.createFramebuffer();
    this.outFbo = gl.createFramebuffer();
  }

  resize(w, h) {
    if (this.w === w && this.h === h) return;
    const gl = this.gl;
    for (const t of this.textures ?? []) gl.deleteTexture(t);
    const make = (kind, alloc) => {
      const t = gl.createTexture();
      gl.bindTexture(kind, t);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(kind, k, gl.NEAREST);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(kind, k, gl.CLAMP_TO_EDGE);
      alloc();
      return t;
    };
    gl.activeTexture(gl.TEXTURE4);
    this.input = make(gl.TEXTURE_2D, () => gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h));
    this.output = make(gl.TEXTURE_2D, () => gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w * 2, h * 2));
    this.maps = Array.from({ length: 4 }, () => make(gl.TEXTURE_2D_ARRAY, () => gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA16F, w / 2, h / 2, 12)));
    this.textures = [this.input, this.output, ...this.maps];
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.outFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.output, 0);
    this.target(this.maps[0], 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE || gl.getError()) throw new Error('This graphics chip cannot hold the AI');
    this.w = w; this.h = h;
  }

  target(map, first) {
    const gl = this.gl, at = [0, 1, 2, 3].map((k) => gl.COLOR_ATTACHMENT0 + k);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    for (const [k, a] of at.entries()) gl.framebufferTextureLayer(gl.FRAMEBUFFER, a, map, 0, first + k);
    gl.drawBuffers(at);
  }

  bind(unit, kind, texture) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(kind, texture);
  }

  layer(prog, weights, from, to, { relu = false, r = null, g = null } = {}) {
    const gl = this.gl, A = gl.TEXTURE_2D_ARRAY;
    gl.useProgram(prog.p);
    this.bind(0, A, from); this.bind(1, A, r ?? from); this.bind(2, A, g ?? from);
    gl.uniform2i(prog.size, this.w / 2, this.h / 2);
    gl.uniform1i(prog.relu, relu); gl.uniform1i(prog.addR, !!r); gl.uniform1i(prog.addG, !!g);
    for (let first = 0; first < 12; first += 4) {
      this.target(to, first);
      gl.uniform1i(prog.first, first);
      for (let k = 0; k < 4; k++) gl.bindBufferBase(gl.UNIFORM_BUFFER, k, weights[first + k]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  /** `data`: w x h RGBA bytes. Returns RGBA bytes at twice the size, or the same size if `same`. */
  run(data, w, h, same) {
    const gl = this.gl;
    this.resize(w, h);
    const [stem, tmp] = this.maps;
    let [, , x, next] = this.maps;
    this.bind(4, gl.TEXTURE_2D, null);
    this.bind(0, gl.TEXTURE_2D_ARRAY, null);
    this.bind(0, gl.TEXTURE_2D, this.input);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.viewport(0, 0, w / 2, h / 2);
    gl.useProgram(this.read.p);
    this.target(tmp, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.bind(0, gl.TEXTURE_2D, null);
    this.layer(this.stem, this.weights[0], tmp, stem);
    for (let b = 0; b < 7; b++) {
      const from = b ? x : stem;
      this.layer(this.conv, this.weights[1 + 2 * b], from, tmp);
      this.layer(this.conv, this.weights[2 + 2 * b], tmp, next, { relu: true, r: from, g: b === 6 ? stem : null });
      [x, next] = [next, x];
    }
    this.layer(this.conv, this.weights[15], x, tmp);
    const W = same ? w : w * 2, H = same ? h : h * 2;
    gl.useProgram(this.last.p);
    for (let u = 0; u < 3; u++) this.bind(u, gl.TEXTURE_2D_ARRAY, null);
    this.bind(0, gl.TEXTURE_2D, this.input);
    this.bind(3, gl.TEXTURE_2D_ARRAY, tmp);
    gl.uniform2i(this.last.size, w, h);
    gl.uniform1i(this.last.same, same);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.outFbo);
    gl.viewport(0, 0, W, H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const out = new Uint8ClampedArray(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(out.buffer));
    this.bind(3, gl.TEXTURE_2D_ARRAY, null);
    if (gl.isContextLost() || gl.getError()) throw new Error('The graphics chip was reset by the system.');
    return out;
  }

  async release() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
