// Real-time video enhancement on the GPU: smooth upscale, light edge-preserving
// denoise, contrast-adaptive sharpening and a touch of contrast and vibrance.

const VERT = `#version 300 es
out vec2 uv;
void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); uv = vec2(p.x, 1.0-p.y); gl_Position = vec4(p*2.0-1.0,0,1); }`;

// Catmull-Rom in 9 bilinear taps
const SCALE = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D t; uniform vec2 size;
void main(){
  vec2 p = uv*size, c = floor(p-.5)+.5, f = p-c;
  vec2 w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f);
  vec2 w12=w1+w2, a=(c-1.)/size, b=(c+w2/w12)/size, d=(c+2.)/size;
  vec3 s = texture(t,vec2(a.x,a.y)).rgb*w0.x*w0.y + texture(t,vec2(b.x,a.y)).rgb*w12.x*w0.y + texture(t,vec2(d.x,a.y)).rgb*w3.x*w0.y
         + texture(t,vec2(a.x,b.y)).rgb*w0.x*w12.y + texture(t,b).rgb*w12.x*w12.y + texture(t,vec2(d.x,b.y)).rgb*w3.x*w12.y
         + texture(t,vec2(a.x,d.y)).rgb*w0.x*w3.y + texture(t,vec2(b.x,d.y)).rgb*w12.x*w3.y + texture(t,d).rgb*w3.x*w3.y;
  o = vec4(clamp(s,0.,1.),1.);
}`;

const FINISH = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D t; uniform vec2 size; uniform float amount, color, spread;
float luma(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
void main(){
  vec2 q = vec2(uv.x, 1.-uv.y), px = spread/size;
  vec3 e = texture(t,q).rgb, sum = e, lo = e, hi = e; float wsum = 1.;
  vec3 cross_ = vec3(0);
  for(int i=0;i<8;i++){
    vec2 d = i<4 ? vec2(i==0?1:i==1?-1:0, i==2?1:i==3?-1:0) : vec2(i<6?1:-1, (i&1)==0?1:-1);
    vec3 s = texture(t,q+d*px).rgb;
    float dl = luma(s)-luma(e), w = exp(-dl*dl*900.)*(i<4?.6:.35)*amount;
    sum += s*w; wsum += w;
    if(i<4){ cross_ += s; lo = min(lo,s); hi = max(hi,s); }
  }
  vec3 smooth_ = sum/wsum;
  // Sharpen by how much local headroom there is, and leave flat noisy areas alone.
  vec3 amp = sqrt(clamp(min(lo,1.-hi)/max(hi,1e-3),0.,1.));
  float edge = smoothstep(.015,.09, luma(hi)-luma(lo));
  vec3 c = mix(smooth_, e, edge) + (e - cross_*.25)*(.35+.65*luma(amp))*edge*amount*1.5;
  c = clamp(c, 0., 1.);
  vec3 curved = mix(c, c*c*(3.-2.*c), .16*color);
  float y = luma(curved), sat = max(max(curved.r,curved.g),curved.b)-min(min(curved.r,curved.g),curved.b);
  o = vec4(clamp(mix(vec3(y), curved, 1.+.25*color*(1.-sat)),0.,1.),1.);
}`;

export function createProgram(gl, frag, names) {
  const p = gl.createProgram();
  for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, code);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'Shader failed');
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  return { p, ...Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(p, n)])) };
}

export function createTexture(gl) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  return t;
}

export class FastEnhancer {
  constructor(outW, outH) {
    this.canvas = new OffscreenCanvas(outW, outH);
    const gl = (this.gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true }));
    if (!gl) throw new Error('This browser has no WebGL 2, which fast video needs.');
    if (Math.max(outW, outH) > gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw new Error('That size is too large for this device.');
    this.scale = createProgram(gl, SCALE, ['size', 'amount', 'color', 'spread']);
    this.finish = createProgram(gl, FINISH, ['size', 'amount', 'color', 'spread']);
    this.src = createTexture(gl);
    this.mid = createTexture(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, outW, outH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.mid, 0);
    gl.bindVertexArray(gl.createVertexArray());
    gl.viewport(0, 0, outW, outH);
  }

  /** `source` is a canvas or bitmap of w x h. Returns the finished canvas. */
  render(source, w, h, { strength, color }) {
    const gl = this.gl, { width, height } = this.canvas;
    if (gl.isContextLost()) throw new Error('The graphics chip was reset by the system. Please try again.');
    gl.bindTexture(gl.TEXTURE_2D, this.src);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.useProgram(this.scale.p);
    gl.uniform2f(this.scale.size, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, this.mid);
    gl.useProgram(this.finish.p);
    gl.uniform2f(this.finish.size, width, height);
    gl.uniform1f(this.finish.amount, strength);
    gl.uniform1f(this.finish.color, color ? 1 : 0);
    gl.uniform1f(this.finish.spread, Math.min(2, Math.max(1, (width / w) * 0.75)));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return this.canvas;
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
