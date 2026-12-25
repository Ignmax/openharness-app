// Pluis: a bot of real 3D fur in plain WebGL2. Classic script, no files, no libraries. Global: Fur.
//   const f = Fur.create(canvas)  -> null without WebGL2
//   f.set({shape, color, yaw, pitch, roll, squash, lookX, lookY, eyes, warmth, night, paws})   targets, the engine springs to them
//   f.pet(x, y, dx, dy)  x,y and the movement since the last call, all as a fraction of the canvas (y down)
//   f.kick(ax, ay)       movement of the canvas in CSS px since the last frame (y down). Any size is safe, it is soft-clamped
//   f.blink() f.hit(x, y) f.frame(ms) f.resize(cssPx) f.dispose() f.still
// Every hair is one small tapered blade (instanced), drawn opaque with MSAA. The space is the 100 x 100 box of the
// bots in the app: here x is -50..50, y is up, z is to the viewer and the canvas shows 120 units.
(() => {
  "use strict";
  const SHAPES = ["bean", "cat", "dog", "block", "ghost", "fluff"];
  const square = (cx, cy, rx, ry, k) => `M${cx} ${cy - ry}C${cx + k * rx} ${cy - ry} ${cx + rx} ${cy - k * ry} ${cx + rx} ${cy}S${cx + k * rx} ${cy + ry} ${cx} ${cy + ry}S${cx - rx} ${cy + k * ry} ${cx - rx} ${cy}S${cx - k * rx} ${cy - ry} ${cx} ${cy - ry}Z`;
  // d: outline, cy: middle, z: depth, n: how boxy from the side, face: eye height, len/wild: hair, pal: [top, middle, bottom, light]
  const DEF = {
    bean: { d: "M36 11C56 3 77 14 80 34C82 47 93 54 92 71C91 87 74 93 53 93C29 93 11 85 10 65C9 51 17 44 17 31C17 20 25 15 36 11Z", cy: 56, z: 36, n: 2.3, face: 50, len: 1, wild: 0, pal: ["#86a4ff", "#4a5cff", "#2417c8", "#8fd6ff"] },
    cat: { d: square(50, 57, 39, 36, 0.7), cy: 57, z: 35, n: 2.3, face: 54, len: 1, wild: 0, pal: ["#ffa44e", "#ff6a3d", "#d2235f", "#ffcf7c"] },
    dog: { d: square(50, 56, 39, 37, 0.7), cy: 56, z: 35, n: 2.3, face: 52, len: 1, wild: 0, pal: ["#4fd9aa", "#10b080", "#04594f", "#8df5c4"] },
    block: { d: square(50, 50, 39, 39, 0.86), cy: 50, z: 34, n: 2.7, face: 47, len: 1, wild: 0, pal: ["#ff92cb", "#ee4299", "#a01070", "#ffc0ea"] },
    ghost: { d: "M50 8C75 8 88 26 88 49L88 81C88 90 82 94 75.5 94C69 94 66 90 62.5 90C59 90 56 94 50 94C44 94 41 90 37.5 90C34 90 31 94 24.5 94C18 94 12 90 12 81L12 49C12 26 25 8 50 8Z", cy: 54, z: 35, n: 2.4, face: 44, len: 0.85, wild: 0, pal: ["#a58bff", "#6a48ff", "#2f16c0", "#8fc0ff"] },
    fluff: { d: square(50, 51, 37, 37, 0.5523), cy: 51, z: 37, n: 2, face: 48, len: 1.6, wild: 1, pal: ["#ffc93d", "#f09a00", "#b34a00", "#ffe07a"] },
  };
  // half width, half height, bend of the eye
  const EYES = { open: [5, 10.5, 0], wide: [6.2, 12.4, 0], closed: [6.8, 1.35, -3.8], happy: [7, 1.5, 5.6] };
  const PARTS = [40000, 3400, 3400, 2000, 2000, 2600, 2600]; // body, ears, feet, paws
  const GROUND = -45, TW = 1024, GRID = 32, TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), lerp = (a, b, t) => a + (b - a) * t;
  const num = (v) => Number.isFinite(+v) ? +v : 0;

  // ---------- colour ----------
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const mix = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));
  const lum = (c) => c.reduce((s, v, i) => s + (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i], 0);
  function turn([r, g, b], deg) {
    const M = Math.max(r, g, b), m = Math.min(r, g, b), d = M - m; if (!d) return [r, g, b];
    const l = (M + m) / 2, s = d / (1 - Math.abs(2 * l - 1)), H = ((M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 + deg + 360) % 360;
    return [0, 8, 4].map((n) => { const k = (n + H / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); });
  }
  // a colour becomes the five steps from the deepest shadow to the lightest tip (same recipe as the app)
  function stops(color, shape) {
    let p = null;
    if (color) {
      let c = typeof color === "string" ? (/^#[0-9a-f]{6}$/i.test(color) ? hex(color) : null) : color.slice(0, 3).map(num);
      if (c && typeof color !== "string" && Math.max(...c) > 1) c = c.map((v) => v / 255);
      if (c) {
        const known = SHAPES.find((s) => hex(DEF[s].pal[1]).every((v, i) => Math.abs(v - c[i]) < 0.006));
        if (known) p = DEF[known].pal.map(hex);
        else { while (lum(c) > 0.42) c = mix(c, [0, 0, 0], 0.08); p = [mix(c, [1, 1, 1], 0.3), c, mix(turn(c, 18), hex("#08062e"), 0.45), mix(turn(c, -18), [1, 1, 1], 0.5)]; }
      }
    }
    const [a, b, c, l] = p || DEF[shape].pal.map(hex);
    return [mix(c, [0, 0, 0], 0.25), mix(c, b, 0.45), b, a, mix(l, [1, 1, 1], 0.35)].flat();
  }

  // ---------- shape ----------
  // distance from the middle to the outline for 256 directions
  function outline(def) {
    // only absolute M, C, S and L: all these outlines need
    const R = new Float32Array(256); let x = 0, y = 0, sx = 0, sy = 0;
    const curve = (a, b, c, d, e, f) => {
      for (let i = 0; i < 150; i++) {
        const t = i / 150, u = 1 - t, px = u * u * u * x + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * e - 50, py = def.cy - (u * u * u * y + 3 * u * u * t * b + 3 * u * t * t * d + t * t * t * f), k = Math.round(Math.atan2(py, px) / TAU * 256) & 255;
        R[k] = Math.max(R[k], Math.hypot(px, py));
      }
      sx = 2 * e - c; sy = 2 * f - d; x = e; y = f;
    };
    for (const [, op, rest] of def.d.matchAll(/([MCSL])([^A-Z]*)/g)) {
      const n = rest.match(/-?[\d.]+/g).map(Number);
      if (op === "M") [x, y] = n; else if (op === "L") curve(x, y, n[0], n[1], n[0], n[1]);
      else for (let i = 0; i < n.length; i += op === "C" ? 6 : 4) op === "C" ? curve(...n.slice(i, i + 6)) : curve(sx, sy, ...n.slice(i, i + 4));
    }
    for (let i = 0; i < 512; i++) if (!R[i & 255]) R[i & 255] = R[(i - 1) & 255];
    return R.map((_, i) => (R[(i + 255) & 255] + 2 * R[i] + R[(i + 1) & 255]) / 4);
  }
  // from the middle in direction d (length 1) to the skin
  function reach(def, x, y, z) {
    const a = (Math.atan2(y, x) / TAU * 256 + 256) % 256, i = a | 0, R = lerp(def.R[i], def.R[(i + 1) & 255], a - i);
    return Math.pow(Math.pow(Math.sqrt(x * x + y * y) / R, def.n) + Math.pow(Math.abs(z) / def.z, def.n), -1 / def.n);
  }
  const bodyAt = (def, d) => { const r = reach(def, d[0], d[1], d[2]) * 0.97; return [d[0] * r, d[1] * r + 50 - def.cy, d[2] * r]; };
  // height of the skin above the point x,y of the face
  function skinZ(def, x, y) {
    y -= 50 - def.cy; const a = (Math.atan2(y, x) / TAU * 256 + 256) % 256, q = Math.hypot(x, y) / def.R[a | 0];
    return q < 1 ? def.z * Math.pow(1 - Math.pow(q, def.n), 1 / def.n) : 0;
  }
  const PAW = (def) => [17, -38.5, skinZ(def, 17, -38.5) * 0.6 + 18];
  // the skin of a loose part; null when this shape does not have it
  function partAt(name, def, part, d) {
    const side = part % 2 ? -1 : 1;
    if (part < 3) {
      if (name === "dog") return [side * 29 + d[0] * 12, 28 + d[1] * 12, -3 + d[2] * 8];
      if (name !== "cat") return null;
      const h = (d[1] + 1) / 2, w = 13.5 * (1 - 0.6 * h * h); // a blunt cone that leans outwards
      return [side * (23.5 + 7 * h) + d[0] * w, 9 + 34 * h, -3 + d[2] * w * 0.62];
    }
    if (part < 5) return name === "block" ? [side * 17 + d[0] * 11, -41 + d[1] * 6, 4 + d[2] * 13] : name === "fluff" ? [side * 14 + d[0] * 10, -42 + d[1] * 6, 4 + d[2] * 12] : null;
    const c = PAW(def); return [side * c[0] + d[0] * 8.2, c[1] + d[1] * 6.6, c[2] + d[2] * 7.5];
  }

  let DATA = null; // the hairs, made once for all bots on the page
  function build() {
    if (DATA) return DATA;
    let sd = 7; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    for (const s of SHAPES) DEF[s].R = outline(DEF[s]);
    const hairs = PARTS.reduce((a, b) => a + b), dirs = [], part = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    PARTS.forEach((n, p) => { for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * golden + rnd() * 0.6; dirs.push([r * Math.cos(a), clamp(y + (rnd() - 0.5) * 0.012, -1, 1), r * Math.sin(a)]); part.push(p); } });
    // mixed, so that the first k hairs are always a fair sample: small canvases just draw fewer
    for (let i = hairs - 1; i > 0; i--) { const j = rnd() * (i + 1) | 0; [dirs[i], dirs[j]] = [dirs[j], dirs[i]]; [part[i], part[j]] = [part[j], part[i]]; }
    // the skin under the hair: a closed ball per part
    const index = [];
    PARTS.forEach((_, p) => {
      const a = p ? 16 : 56, b = p ? 10 : 36, o = dirs.length;
      for (let j = 0; j <= b; j++) for (let i = 0; i <= a; i++) { const v = j / b * Math.PI, u = i / a * TAU; dirs.push([Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u)]); part.push(p); }
      for (let j = 0; j < b; j++) for (let i = 0; i < a; i++) { const k = o + j * (a + 1) + i; index.push(k, k + 1, k + a + 1, k + 1, k + a + 2, k + a + 1); }
    });
    const total = dirs.length, H = Math.ceil(total / TW), layer = TW * H * 4, tex = new Float32Array(layer * SHAPES.length * 2);
    const attr = new Float32Array(total * 8);
    for (let i = 0; i < total; i++) {
      const d = dirs[i], p = part[i], cell = Math.sin(Math.floor(d[0] * 9 + rnd() * 0.7) * 127.1 + Math.floor(d[1] * 9 + rnd() * 0.7) * 311.7 + Math.floor(d[2] * 9) * 74.7) * 43758.5453, c = (cell - Math.floor(cell)) * TAU;
      attr.set([rnd(), rnd() - 0.5, (rnd() - 0.5) * 0.62 + Math.cos(c) * 0.16, (rnd() - 0.5) * 0.62 + Math.sin(c) * 0.16, p, (rnd() - 0.5) * 0.6, 0.55 + rnd() * 0.9, i], i * 8);
      // two directions along the ball, to find the normal and how far the skin is stretched
      const u = Math.abs(d[1]) < 0.9 ? [d[2], 0, -d[0]] : [0, -d[2], d[1]], ul = Math.hypot(u[0], u[1], u[2]), e = 0.02;
      const v = [(d[1] * u[2] - d[2] * u[1]) / ul, (d[2] * u[0] - d[0] * u[2]) / ul, (d[0] * u[1] - d[1] * u[0]) / ul];
      const step = (w, k) => { const x = d[0] + w[0] * k, y = d[1] + w[1] * k, z = d[2] + w[2] * k, l = Math.sqrt(x * x + y * y + z * z); return [x / l, y / l, z / l]; }, near = [step(u, e / ul), step(u, -e / ul), step(v, e), step(v, -e)];
      SHAPES.forEach((name, s) => {
        const def = DEF[name], at = (q) => p ? partAt(name, def, p, q) : bodyAt(def, q), P = at(d), o = (layer * s * 2) + i * 4, o2 = o + layer;
        if (!P) { tex.set([(p % 2 ? -1 : 1) * 18, p < 3 ? 12 : -28, 0, 1], o); tex.set([0, 1, 0, 0], o2); return; }
        const [a, b, f, g] = near.map(at);
        const A = a.map((x, j) => (x - b[j]) / (2 * e)), B = f.map((x, j) => (x - g[j]) / (2 * e));
        let N = [A[1] * B[2] - A[2] * B[1], A[2] * B[0] - A[0] * B[2], A[0] * B[1] - A[1] * B[0]]; const l = Math.hypot(...N) || 1;
        N = N.map((x) => x / l); if (N[0] * d[0] + N[1] * d[1] + N[2] * d[2] < 0) N = N.map((x) => -x);
        tex.set([...P, p ? 1 : clamp(Math.sqrt(l) / 37, 0.8, 1.5)], o);
        tex.set([...N, p ? (p < 3 ? 0.6 : p < 5 ? 0.6 : 0.52) : def.len], o2);
      });
    }
    return (DATA = { tex, attr, index: new Uint16Array(index), hairs, H, total });
  }

  // ---------- shaders ----------
  const FUR_VS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray;
layout(location=0) in vec4 aR; // length, tone, sideways, up
layout(location=1) in vec4 aQ; // part, depth, stiffness, id
uniform sampler2DArray uData; uniform sampler2D uComb;
uniform float uW[6]; uniform mat3 uRot; uniform vec3 uScale; uniform vec4 uLag; uniform vec2 uEar;
uniform vec4 uPaw; uniform vec4 uEye[2]; uniform vec3 uStop[5]; uniform vec3 uMul, uAdd, uSun; uniform vec2 uHair; // width, wild
uniform float uSkin, uTime;
out vec3 vC;
vec3 ramp(float s){ s=clamp(s,0.,.9999)*4.; int i=int(s); return mix(uStop[i],uStop[i+1],s-float(i)); }
vec3 body(vec3 p){ p*=uScale; p.y+=(uScale.y-1.)*${-GROUND}.; float h=clamp((p.y+${-GROUND}.)/90.,0.,1.2); p.xy+=uLag.zw*h*h; return p; }
void main(){
  int id=int(aQ.w), part=int(aQ.x); ivec2 at=ivec2(id%${TW},id/${TW});
  vec4 A=vec4(0.),B=vec4(0.);
  for(int i=0;i<6;i++) if(abs(uW[i])>.002){ A+=uW[i]*texelFetch(uData,ivec3(at,i*2),0); B+=uW[i]*texelFetch(uData,ivec3(at,i*2+1),0); }
  vec3 P=A.xyz, N=normalize(B.xyz+vec3(0.,0.,1e-4)); float len=B.w, side=mod(aQ.x,2.)>.5?-1.:1., tone=0.;
  if(part==1||part==2){ float a=part==1?uEar.x:uEar.y; vec2 o=vec2(side*24.,14.); mat2 m=mat2(cos(a),sin(a),-sin(a),cos(a)); P.xy=m*(P.xy-o)+o; N.xy=m*N.xy; tone=.05-.3*smoothstep(27.,13.,P.y); }
  if(part==3||part==4){ float k=1.-clamp(uPaw.w,0.,1.); P=mix(vec3(side*16.,-30.,0.),P,k); len*=k; tone=-.1; }
  if(part>4){ float k=max(uPaw.w,0.); P=mix(vec3(side*uPaw.x,uPaw.y+6.,uPaw.z-14.),P,k); len*=min(k,1.); tone=.1; }
  gl_Position=vec4(2.,2.,2.,1.); vC=vec3(0.);
  vec3 n=uRot*N; if(len<.04||(uSkin<.5&&n.z<-.5)) return;
  vec3 p0=body(P);
  // what lies on the body throws a soft shadow on it
  if(part==0){ vec3 q=(P-vec3(sign(P.x)*uPaw.x,uPaw.y-1.,uPaw.z))/vec3(8.6,7.,7.5); float k=clamp(uPaw.w,0.,1.)*smoothstep(2.1,1.1,length(q)); tone-=.32*k; len*=1.-.65*k; }
  float s=.5+dot(n.xy,uSun.xy)*(.22+.98*dot(n.xy,n.xy))+(p0.y)*.002+aR.y*.17+tone+sin(P.x*.23+sin(P.y*.16)*2.)*.025;
  if(uSkin>.5){ vec3 v=uRot*p0; float w=1.-v.z/520.; gl_Position=vec4(v.xy/60.,-v.z/160.*w,w); vC=ramp(s-.24)*uMul+uAdd; return; }

  // groom: out of the skin, combed down, with loose tufts
  vec3 down=vec3(0.,-1.,0.)-N*-N.y; float loose=mix(1.,1.55,uHair.y);
  vec3 dir=N*.62+down*.62+vec3(aR.z+sin(P.y*.2+P.x*.12)*.16,aR.w,aQ.y)*loose;
  float L=len*(3.5+aR.x*3.6+smoothstep(.88,1.,aR.x)*2.6)*1.08; 
  if(part==0&&P.z>0.) for(int i=0;i<2;i++){ vec2 q=(P.xy-uEye[i].xy)/(uEye[i].zw+1.); float d=length(q), k=smoothstep(1.55,.8,d); dir+=vec3(q/max(d,.1),0.)*k*1.1; L*=1.-.35*k; s-=.1*k; } // the hair makes room for the eyes
  dir=normalize(dir);
  vec2 c=texture(uComb,P.xy/120.+.5).xy*smoothstep(-14.,4.,P.z); float cl=length(c);
  if(cl>.004){ vec3 w=vec3(c/cl,0.); w-=N*dot(w,N); float k=min(cl,1.); vec3 flat_=normalize(w+N*.2+vec3(aR.zw,aQ.y)*.3); dir=normalize(mix(dir,flat_,k*.95)); L*=1.+.22*k; s+=dot((uRot*w).xy,uSun.xy)*.6*k-.04*k; }
  vec3 pullTo=dir*L; pullTo.xy+=uLag.xy*aQ.z*len*(.7+.6*dot(N.xy,N.xy)); pullTo.y-=.5*len; float far=length(pullTo); vec3 tip=p0+pullTo/far*min(far,L*1.3); tip.x+=sin(uTime*1.3+P.x*.09+P.y*.05)*.16*len;
  vec3 knee=p0+normalize(mix(N,dir,.62))*L*.52;
  int v=gl_VertexID; float t=float(v/2)/3.; float e=v==6?0.:(v%2==0?-1.:1.);
  vec3 a=uRot*p0,b=uRot*knee,d=uRot*tip, q=mix(mix(a,b,t),mix(b,d,t),t), g=mix(b-a,d-b,t);
  vec2 x=vec2(-g.y,g.x); x/=max(length(x),.001);
  q.xy+=x*e*uHair.x*A.w*(.3+aQ.z*.24)*(1.-t)*(1.+t*1.3)*mix(1.,1.15,uHair.y);
  float w=1.-q.z/520.; gl_Position=vec4(q.xy/60.,-q.z/160.*w,w);
  float rim=smoothstep(.55,1.,length(n.xy))*max(0.,dot(normalize(n.xy+1e-4),normalize(uSun.xy)));
  vC=ramp(s+mix(-.12,.06,t)+rim*t*.1)*uMul+uAdd*(1.+rim*uSun.z);
}`;
  const FUR_FS = `#version 300 es
precision mediump float; in vec3 vC; out vec4 o; void main(){ o=vec4(vC,1.); }`;
  const EYE_VS = `#version 300 es
precision highp float; uniform vec3 uC[2], uX[2], uY[2]; uniform vec4 uE; out vec2 vP; flat out float vA;
void main(){ vec2 c=vec2(gl_VertexID%2==0?-1.:1.,gl_VertexID<2?-1.:1.); vP=c*(uE.xy+vec2(6.,abs(uE.z)+7.)); int i=gl_InstanceID;
  vec3 q=uC[i]+uX[i]*vP.x+uY[i]*vP.y, n=cross(uX[i],uY[i]); vA=smoothstep(.02,.2,n.z); float w=1.-q.z/520.; gl_Position=vec4(q.xy/60.,0.,w); }`;
  const EYE_FS = `#version 300 es
precision highp float; in vec2 vP; flat in float vA; uniform vec4 uE; uniform vec3 uShade; out vec4 o;
float pill(vec2 p){ float r=min(uE.x,uE.y); vec2 q=abs(p)-uE.xy+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
// a bent line with round ends, in ten straight pieces
float bow(vec2 p){ float m=99., w=max(uE.x-uE.y,.1); vec2 a=vec2(-w,-.5*uE.z); for(int i=1;i<=10;i++){ float x=sin((float(i)*.2-1.)*1.5708); vec2 b=vec2(x*w,uE.z*(.5-(1.-sqrt(1.-.88*x*x))/.6536)), g=b-a, k=p-a; m=min(m,length(k-g*clamp(dot(k,g)/dot(g,g),0.,1.))); a=b; } return m-uE.y; }
float eye(vec2 p){ float k=clamp(abs(uE.z)-.5,0.,1.); return k<=0.?pill(p):mix(pill(p),bow(p),k); }
void main(){ float d=eye(vP), f=max(fwidth(d),.001), a=clamp(.5-d/f,0.,1.), sh=.42*smoothstep(3.6,-1.,eye(vP+vec2(-.3,1.1)));
  vec3 c=mix(vec3(.87,.91,1.),vec3(1.),smoothstep(-uE.y*1.3,uE.y*.8,vP.y)); o=vec4(mix(uShade*sh,c,a),mix(sh,1.,a))*vA; }`;

  function program(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) console.warn("fur:", gl.getShaderInfoLog(s)); gl.deleteShader(s); }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const n = gl.getActiveUniform(p, i).name; u[n.replace("[0]", "")] = gl.getUniformLocation(p, n); }
    return { p, u };
  }

  function create(canvas) {
    let gl = null; try { gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, powerPreference: "low-power" }); } catch { /* no WebGL */ }
    if (!gl) return null;
    const D = build();
    let fur, eye, vao, skinVao, none, combTex;
    function init() {
      fur = program(gl, FUR_VS, FUR_FS); eye = program(gl, EYE_VS, EYE_FS); if (!fur || !eye) return false;
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, D.attr, gl.STATIC_DRAW);
      const make = (div) => { const a = gl.createVertexArray(); gl.bindVertexArray(a); for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16); gl.vertexAttribDivisor(i, div); } return a; };
      vao = make(1); skinVao = make(0); none = gl.createVertexArray(); gl.bindVertexArray(skinVao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, D.index, gl.STATIC_DRAW); gl.bindVertexArray(null);
      const tex = (unit, target, filter) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, t); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(target, k, filter); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(target, k, gl.CLAMP_TO_EDGE); return t; };
      tex(0, gl.TEXTURE_2D_ARRAY, gl.NEAREST); gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA16F, TW, D.H, SHAPES.length * 2, 0, gl.RGBA, gl.FLOAT, D.tex);
      combTex = tex(1, gl.TEXTURE_2D, gl.LINEAR); combUp = true;
      gl.clearColor(0, 0, 0, 0);
      return true;
    }

    // ---------- state: [value, speed, target, stiffness, damping] ----------
    const sp = (v, k, d) => ({ v, s: 0, t: v, k, d });
    const S = {
      yaw: sp(0, 90, 15), pitch: sp(0, 90, 15), roll: sp(0, 90, 14), squash: sp(0, 260, 15), lookX: sp(0, 150, 20), lookY: sp(0, 150, 20), warmth: sp(0.35, 16, 8), night: sp(0, 16, 8),
      paws: sp(0, 170, 17), ex: sp(5, 320, 30), ey: sp(10.5, 320, 30), eb: sp(0, 320, 30), lagX: sp(0, 150, 9), lagY: sp(0, 150, 9), earL: sp(0, 210, 11), earR: sp(0, 210, 11),
      ...Object.fromEntries(SHAPES.map((n) => [n, sp(n === "bean" ? 1 : 0, 70, 15)])),
    };
    const all = Object.values(S);
    let shape = "bean", color = null, colT = stops(null, shape), col = colT.slice(), fresh = true, dirty = true, lost = false, dead = false;
    let last = 0, drawn = 0, time = 0, blinkT = 9, nextBlink = 2.2, nextEar = 5, combUp = true, combLive = false, css = 0, eyesNow = "open";
    const comb = new Float32Array(GRID * GRID * 2), combT = new Float32Array(GRID * GRID * 2), combS = new Float32Array(GRID * GRID * 2);
    const R = new Float32Array(9), scale = [1, 1, 1];
    if (!init()) return null;
    const onLost = (e) => { e.preventDefault(); lost = true; }, onBack = () => { lost = !init(); dirty = true; };
    canvas.addEventListener("webglcontextlost", onLost); canvas.addEventListener("webglcontextrestored", onBack);

    const blend = (f) => { let a = 0, w = 0; for (const n of SHAPES) if (Math.abs(S[n].v) > 0.002) { a += S[n].v * f(DEF[n]); w += S[n].v; } return a / (w || 1); };
    const toView = (x, y, z) => [R[0] * x + R[3] * y + R[6] * z, R[1] * x + R[4] * y + R[7] * z, R[2] * x + R[5] * y + R[8] * z];
    const toLocal = (x, y, z) => [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];
    const squeeze = (x, y, z) => [x * scale[0], y * scale[1] - (scale[1] - 1) * GROUND, z * scale[2]];
    function pose() {
      const a = S.yaw.v, b = S.pitch.v, c = S.roll.v, [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
      // roll * pitch * yaw, column by column. yaw > 0 looks to the right, pitch > 0 looks down
      const m = [[ca, sb * sa, -cb * sa], [0, cb, sb], [sa, -sb * ca, cb * ca]];
      m.forEach(([x, y, z], i) => R.set([cc * x + sc * y, -sc * x + cc * y, z], i * 3));
      const sleep = eyesNow === "closed" && !api.still, breath = api.still ? 0 : Math.sin(time * (sleep ? 1.25 : 1.9)) * (sleep ? 0.016 : 0.006), q = clamp(S.squash.v, -0.45, 0.45);
      scale[1] = 1 - q + breath; scale[0] = scale[2] = 1 + q * 0.55 - breath * 0.35;
    }
    // the point of the body under a point of the canvas, or null
    function trace(cx, cy, room) {
      const vx = (cx - 0.5) * 120, vy = (0.5 - cy) * 120, mid = 50 - blend((d) => d.cy), ear = S.cat.v + S.dog.v;
      for (let z = 48; z > -44; z -= 1.5) {
        const w = 1 - z / 520, p = toLocal(vx * w, vy * w, z); p[0] /= scale[0]; p[1] = (p[1] + (scale[1] - 1) * GROUND) / scale[1]; p[2] /= scale[2];
        const y = p[1] - mid, l = Math.hypot(p[0], y, p[2]) || 1;
        if (l - room < blend((d) => reach(d, p[0] / l, y / l, p[2] / l))) return p;
        if (ear > 0.5 && Math.hypot((Math.abs(p[0]) - 28) / 11, (p[1] - 28) / 13, (p[2] + 3) / 8) < 1 + room / 11) return p;
      }
      return null;
    }

    function step(dt) {
      for (let left = dt; left > 1e-5; left -= 1 / 120) { const h = Math.min(left, 1 / 120); for (const q of all) { q.s += ((q.t - q.v) * q.k - q.s * q.d) * h; q.v += q.s * h; } }
      let busy = false;
      for (const q of all) { if (Math.abs(q.t - q.v) + Math.abs(q.s) * 0.1 > 0.0015) busy = true; else { q.v = q.t; q.s = 0; } }
      const k = 1 - Math.exp(-dt * 7);
      for (let i = 0; i < 15; i++) { const d = colT[i] - col[i]; if (Math.abs(d) > 0.002) { col[i] += d * k; busy = true; } else col[i] = colT[i]; }
      if (combLive) {
        // the wish fades slowly, the hair follows it with a little bounce
        const fade = Math.exp(-dt / 1.9), n = Math.max(1, Math.ceil(dt * 120)), h = dt / n; let max = 0;
        for (let i = 0; i < comb.length; i++) { combT[i] *= fade; for (let j = 0; j < n; j++) { combS[i] += ((combT[i] - comb[i]) * 240 - combS[i] * 17) * h; comb[i] += combS[i] * h; } max = Math.max(max, Math.abs(comb[i]), Math.abs(combT[i])); }
        if (max < 0.006) { comb.fill(0); combT.fill(0); combS.fill(0); combLive = false; }
        combUp = busy = true;
      }
      return busy;
    }

    function draw() {
      const W = canvas.width, small = clamp((150 - W) / 100, 0, 1);
      pose(); gl.viewport(0, 0, W, canvas.height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (combUp) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, combTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, GRID, GRID, 0, gl.RG, gl.FLOAT, comb); combUp = false; }
      // eyes: on the skin, looking around over it
      let b = blinkT < 0.09 ? blinkT / 0.09 : blinkT < 0.24 ? 1 - (blinkT - 0.09) / 0.15 : 0; b = b * b * (3 - 2 * b);
      const big = 1 + small * 0.2, ex = lerp(S.ex.v, S.ex.v + 1, b) * big, ey = lerp(S.ey.v, Math.min(S.ey.v, 1.3), b) * big, eb = S.eb.v * big, face = 50 - blend((d) => d.face) + S.lookY.v * -4.5;
      const pts = [-1, 1].map((s) => {
        const x = s * 10.4 * (1 + small * 0.12) + S.lookX.v * 5.5, z = (a, c) => blend((d) => skinZ(d, a, c)), h = z(x, face), gx = clamp((z(x + 4, face) - z(x - 4, face)) / 8, -1, 1) * 0.8, gy = clamp((z(x, face + 6) - z(x, face - 6)) / 12, -1, 1) * 0.5;
        const l = Math.hypot(1, gx), m = Math.hypot(1, gy);
        return { x, c: toView(...squeeze(x, face, h + 2.6)), r: toView(1 / l * scale[0], 0, gx / l), u: toView(0, 1 / m * lerp(1, scale[1], 0.6), gy / m) };
      });
      const night = clamp(S.night.v, 0, 1), warm = clamp(S.warmth.v, 0, 1), cool = clamp(1 - warm / 0.35, 0, 1), gold = clamp((warm - 0.35) / 0.65, 0, 1);
      let mul = [1, 1, 1]; mul = mix(mul, [0.95, 0.99, 1.05], cool); mul = mix(mul, [1.09, 0.95, 0.8], gold); mul = mix(mul, [0.5, 0.52, 0.72], night);
      let add = [0, 0, 0]; add = mix(add, [0.015, 0.03, 0.05], cool); add = mix(add, [0.05, 0.022, 0], gold); add = mix(add, [0.02, 0.028, 0.085], night);
      const count = Math.round(D.hairs * clamp(Math.pow(W / 620, 1.35), 0.07, 1)), thick = Math.pow(D.hairs / count, 0.44);
      const paw = PAWS.reduce((a, p, i) => a.map((v, j) => v + p[j] * S[SHAPES[i]].v), [0, 0, 0]);
      let u = fur.u; gl.useProgram(fur.p); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      gl.uniform1i(u.uData, 0); gl.uniform1i(u.uComb, 1); gl.uniform1fv(u.uW, SHAPES.map((n) => S[n].v)); gl.uniformMatrix3fv(u.uRot, false, R); gl.uniform3fv(u.uScale, scale);
      gl.uniform4f(u.uLag, S.lagX.v * 4.2, S.lagY.v * 4.2, S.lagX.v * 2.6, S.lagY.v * 0.8); gl.uniform2f(u.uEar, S.earL.v + S.lagX.v * -0.1, S.earR.v + S.lagX.v * -0.1);
      gl.uniform4f(u.uPaw, ...paw, S.paws.v); gl.uniform4fv(u.uEye, pts.flatMap((p) => [p.x, face, ex, Math.max(ey, Math.abs(eb) * 0.6)]));
      gl.uniform3fv(u.uStop, col); gl.uniform3fv(u.uMul, mul); gl.uniform3fv(u.uAdd, add); gl.uniform3f(u.uSun, lerp(-0.2, -0.27, gold), lerp(0.33, 0.24, gold), 1.5 + night * 2.5);
      gl.uniform2f(u.uHair, thick, clamp(S.fluff.v, 0, 1)); gl.uniform1f(u.uTime, time);
      gl.uniform1f(u.uSkin, 1); gl.bindVertexArray(skinVao); gl.drawElements(gl.TRIANGLES, D.index.length, gl.UNSIGNED_SHORT, 0);
      gl.uniform1f(u.uSkin, 0); gl.bindVertexArray(vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 7, count);
      u = eye.u; gl.useProgram(eye.p); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform3fv(u.uC, pts.flatMap((p) => p.c)); gl.uniform3fv(u.uX, pts.flatMap((p) => p.r)); gl.uniform3fv(u.uY, pts.flatMap((p) => p.u)); gl.uniform4f(u.uE, ex, ey, eb, 0);
      gl.uniform3fv(u.uShade, col.slice(0, 3).map((v, i) => v * mul[i] * 0.7)); gl.bindVertexArray(none); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 2);
    }

    const api = {
      still: false,
      set(o) {
        dirty = true;
        if (DEF[o.shape]) { shape = o.shape; for (const n of SHAPES) S[n].t = n === shape ? 1 : 0; }
        if ("color" in o) color = o.color;
        if ("color" in o || o.shape) colT = stops(color, shape);
        if (EYES[o.eyes]) { eyesNow = o.eyes; [S.ex.t, S.ey.t, S.eb.t] = EYES[eyesNow]; }
        for (const k of ["yaw", "pitch", "roll"]) if (k in o) S[k].t = num(o[k]);
        for (const k of ["lookX", "lookY"]) if (k in o) S[k].t = clamp(num(o[k]), -1, 1);
        for (const k of ["warmth", "night"]) if (k in o) S[k].t = clamp(num(o[k]), 0, 1);
        if ("squash" in o) S.squash.t = clamp(num(o.squash), -0.3, 0.3);
        if ("paws" in o) S.paws.t = o.paws ? 1 : 0;
      },
      pet(x, y, dx, dy) {
        if (fresh) return; // no pose yet
        const m = Math.hypot(dx, dy), p = m > 1e-5 && trace(x, y, 5); if (!p) return;
        const v = toLocal(dx / m, -dy / m, 0), k = Math.min(1, m * 26), r = 11;
        for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
          const d = Math.hypot((i + 0.5) / GRID * 120 - 60 - p[0], (j + 0.5) / GRID * 120 - 60 - p[1]) / r; if (d > 2.2) continue;
          const f = k * Math.exp(-d * d), o = (j * GRID + i) * 2; combT[o] += (v[0] - combT[o]) * f; combT[o + 1] += (v[1] - combT[o + 1]) * f;
        }
        combLive = true; S.lagX.s += dx / m * k * 0.7; S.lagY.s -= dy / m * k * 0.5;
        if (p[1] > 22 && Math.abs(p[0]) > 15) S[p[0] < 0 ? "earL" : "earR"].s -= dx / m * k * 1.2;
      },
      kick(ax, ay) {
        const m = Math.hypot(ax, ay); if (!(m > 0.01) || m === Infinity) return;
        const k = 5 * m / (m + 24) / m; S.lagX.s -= ax * k; S.lagY.s += ay * k; // the hair stays behind
        S.lagX.s = clamp(S.lagX.s, -26, 26); S.lagY.s = clamp(S.lagY.s, -26, 26);
      },
      blink() { if (blinkT > 0.24) blinkT = 0; },
      hit: (x, y) => { if (fresh) pose(); return !!trace(x, y, 2.5); },
      frame(now) {
        if (dead || lost) return false;
        const gap = last ? (now - last) / 1000 : 0;
        if (fresh) { for (const q of all) { q.v = q.t; q.s = 0; } col = colT.slice(); }
        const idle = !api.still; let dt = clamp(gap, 0, 0.05);
        // only breathing: 30 pictures a second is enough
        if (!fresh && !dirty && idle && !drawn && gap < 0.03) return true;
        last = now; if (idle) time += dt;
        const blinking = blinkT < 0.24; blinkT += dt;
        if (idle) {
          if ((nextBlink -= dt) < 0) { nextBlink = 2.4 + Math.random() * 3.6; if (eyesNow === "open" || eyesNow === "wide") api.blink(); }
          if ((nextEar -= dt) < 0) { nextEar = 4 + Math.random() * 6; S[Math.random() < 0.5 ? "earL" : "earR"].s += (Math.random() < 0.5 ? -1 : 1) * 2.6; }
        }
        const busy = step(dt) || blinking || blinkT < 0.24;
        if (fresh || dirty || idle || busy || drawn) draw();
        drawn = busy; fresh = dirty = false;
        return busy || idle;
      },
      resize(px) {
        css = Math.max(1, num(px)); const w = Math.max(16, Math.round(css * Math.min(window.devicePixelRatio || 1, 1.5)));
        if (canvas.width !== w || canvas.height !== w) { canvas.width = canvas.height = w; }
        dirty = true;
      },
      dispose() { dead = true; canvas.removeEventListener("webglcontextlost", onLost); canvas.removeEventListener("webglcontextrestored", onBack); gl.getExtension("WEBGL_lose_context")?.loseContext(); },
    };
    const PAWS = SHAPES.map((n) => PAW(DEF[n]));
    api.resize(canvas.clientWidth || canvas.width);
    return api;
  }
  window.Fur = { create };
})();
