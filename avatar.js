// Silnik twarzy: ożywia jedno zdjęcie w WebGL2 (usta, mrugnięcia, wzrok, ruch głowy).
// Całość liczy karta graficzna telefonu. Nowy awatar = zdjęcie + plik JSON z punktami twarzy.

const VERT = `#version 300 es
in vec2 a; out vec2 v;
void main(){ v = vec2(a.x*.5+.5, .5-a.y*.5); gl_Position = vec4(a,0.,1.); }`;

const FRAG = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform sampler2D img;
uniform sampler2D lut;      // r: linia ust, g: górna powieka, b: dolna powieka, a: maska oka
uniform sampler2D hairTex;  // maska luźnych pasm: r lewe, g prawe
uniform vec2 hair[10];      // wychylenie 5 punktów każdego pasma (lewe, prawe)
uniform vec2 hairY;         // nasada i koniec pasm
uniform vec4 view;          // x0,y0,szer,wys kadru w pikselach zdjęcia
uniform float S;            // rozmiar zdjęcia
uniform vec4 face;          // cx,cy,rx,ry
uniform vec3 ys;            // broda, nos, szyja
uniform vec4 mouth;         // cx, połowa szerokości, y kącików, y środka
uniform vec4 iris;          // xy lewe, xy prawe
uniform float irisR;
uniform vec4 brows;
uniform vec4 head;          // odchylenie x, y, obrót, skala oddechu
uniform float jaw, wide, press, relax, blink, brow, upper;
uniform vec2 gaze;

float g(vec2 p, vec2 c, vec2 r){ vec2 d=(p-c)/r; return exp(-dot(d,d)); }
vec4 L(float x){   // odczyt krzywych z wygładzeniem między pikselami
  x = clamp(x, 0., S-2.); float i = floor(x);
  return mix(texelFetch(lut, ivec2(int(i),0), 0), texelFetch(lut, ivec2(int(i)+1,0), 0), x-i);
}
vec3 px(vec2 p){ return texture(img, p/S).rgb; }

// Jak mocno żuchwa ciągnie dany punkt w dół
float jawW(vec2 p, float lipY){
  float dy = max(0., p.y-lipY);
  float hw = mix(mouth.y*1.0, mouth.y*2.5, smoothstep(0., ys.x-mouth.w, dy));
  float t = clamp(abs(p.x-mouth.x)/hw, 0., 1.);
  float sx = pow(1.-t*t, mix(1.05+max(0.,-wide)*5.,1.6,smoothstep(0.,120.,dy)));
  float sy = 1.-smoothstep(ys.x-20., ys.z, p.y);
  return sx*sy;
}
float upW(vec2 p, float lipY){
  float t = clamp(abs(p.x-mouth.x)/mouth.y, 0., 1.);
  return (1.-t*t)*smoothstep(ys.y, lipY, p.y);
}

// Wychylenie pasma w danym punkcie: od nasady (0) po końcówkę
vec2 hairAt(vec2 p){
  vec2 w = texture(hairTex, p/S).rg;
  if(w.x+w.y < .004) return vec2(0.);
  float f = clamp((p.y-hairY.x)/(hairY.y-hairY.x), 0., 1.)*4.;
  int i = int(min(f,3.)); float k = f-float(i);
  vec2 l = mix(hair[i],hair[i+1],k), r = mix(hair[5+i],hair[6+i],k);
  float own = 1.+.22*sin(p.x*.055+p.y*.012);      // sąsiednie kosmyki nie ruszają się identycznie
  return (l*w.x + r*w.y)*own;
}

void main(){
  vec2 p = view.xy + v*view.zw;
  vec2 hd = hairAt(p); hd = hairAt(p-hd); hd = hairAt(p-hd);
  p -= hd;

  // --- ruch głowy: łagodna paralaksa, ramiona zostają w miejscu
  vec2 fd = (p-face.xy)/face.zw;
  float r2 = dot(fd,fd);
  float hw = 1.-smoothstep(.55, 1.9, r2);
  hw *= 1.-smoothstep(ys.x-30., ys.z+90., p.y);
  float depth = sqrt(max(0., 1.-min(r2,1.)));
  vec2 sh = head.xy*(.45+.75*depth);
  float a = -head.z*hw, ca=cos(a), sa=sin(a);
  vec2 piv = vec2(face.x, ys.x+60.);
  vec2 q = p-sh*hw; q = piv + mat2(ca,sa,-sa,ca)*(q-piv);
  q.y -= head.w*smoothstep(ys.x, S, p.y)*4.;

  // --- brwi
  float bw = g(q,brows.xy,vec2(110.,45.)) + g(q,brows.zw,vec2(110.,45.));
  q.y += brow*bw*11.;

  // --- szerokość ust i rozluźnienie uśmiechu
  float mw = g(q, vec2(mouth.x, mouth.w+10.), vec2(mouth.y*1.35, 95.));
  q.x = mouth.x + (q.x-mouth.x)/(1.+wide*mw);
  float cor = g(q, vec2(mouth.x-mouth.y,mouth.z), vec2(75.,55.)) + g(q, vec2(mouth.x+mouth.y,mouth.z), vec2(75.,55.));
  q.y -= relax*cor*11.;

  float lipY = L(q.x).r;
  float t = (q.x-mouth.x)/mouth.y;
  float inX = step(abs(t),1.);
  // zaciśnięte wargi (p, b, m) lekko się chowają
  float pr = press*inX*(1.-t*t)*exp(-pow((q.y-lipY)/34.,2.));
  q.y = lipY + (q.y-lipY)*(1.+.28*pr);

  float J = jaw*54., U = upper*11.+jaw*7.;
  float dn = J*jawW(vec2(q.x,lipY),lipY)*inX;
  float up = U*(1.-t*t)*inX;
  float top = lipY-up, bot = lipY+dn;
  vec3 inside = vec3(0.); float inA = 0.;

  if(q.y > top && q.y < bot){
    float h = bot-top;
    float yy = q.y-top;
    float ax = abs(t);
    vec3 c = mix(vec3(.17,.05,.05), vec3(.07,.018,.02), smoothstep(0.,.8,ax));
    // język
    float tongue = smoothstep(bot-h*.42, bot-h*.12, q.y+ax*ax*30.)*smoothstep(22.,46.,h)*(1.-smoothstep(.2,.62,ax));
    c = mix(c, vec3(.55,.24,.23), tongue*.75);
    // górne zęby
    float th = 23.*(1.-ax*ax*.9);
    float teeth = (1.-smoothstep(th-3., th+1.5, yy))*(1.-smoothstep(.55,.82,ax));
    float n = abs(fract((q.x-mouth.x)/mix(23.,17.,ax*1.6)+.0)-.0); n=min(n,1.-n);
    float gap = 1.-.13*(1.-smoothstep(.0,.09,n))*smoothstep(4.,16.,yy);
    vec3 tc = vec3(.87,.80,.73)*gap*mix(.52,1.,smoothstep(0.,13.,yy))*(1.-.62*ax);
    c = mix(c, tc, teeth);
    // cień od warg
    c *= mix(.62,1.,smoothstep(0.,9.,yy))*mix(.55,1.,smoothstep(0.,8.,bot-q.y));
    inside = c;
    inA = smoothstep(0.,2.2,yy)*smoothstep(0.,2.2,bot-q.y)*smoothstep(1.5,6.,h);
  }

  vec2 s = q;
  if(q.y >= mix(top,bot,.5)){
    s.y = q.y;
    for(int i=0;i<6;i++) s.y = q.y - J*jawW(s,lipY)*step(.0001,jaw);
    s.y = max(s.y, lipY+.5);
  } else {
    for(int i=0;i<4;i++) s.y = q.y + U*upW(s,lipY);
    s.y = min(s.y, lipY-.5);
  }

  // --- oczy
  vec4 e = L(s.x);
  float shade = 1., eyeA = 0.; vec3 eye = vec3(0.);
  if(e.a > .001){
    float yU=e.g, yL=e.b, yT=yU-34.;
    float open = max(yL-yU,0.);
    float lid = yU + (open+2.5)*blink;
    if(s.y > yT && s.y < lid){
      float k = (s.y-yT)/max(lid-yT,1.);
      float src = yT + k*(yU+1.5-yT);
      s.y = mix(s.y, src, e.a);
      shade = 1.-.10*blink*k*e.a;
    } else if(s.y >= lid && s.y < yL+1.5 && blink < .985){
      // Dwie warstwy: białko odtworzone w miejscu tęczówki, a na nim przesunięta tęczówka.
      vec2 c = abs(s.x-iris.x) < abs(s.x-iris.z) ? iris.xy : iris.zw;
      float k = clamp((s.y-yU)/max(yL-yU,1.), 0., 1.), dx = s.x-c.x, R = irisR+5.;
      vec3 white = px(s);
      if(abs(dx) < R){
        vec4 l = L(c.x-R), r = L(c.x+R);
        white = mix(px(vec2(c.x-R, mix(l.g,l.b,k))), px(vec2(c.x+R, mix(r.g,r.b,k))), smoothstep(-R,R,dx));
      }
      vec2 m = s-gaze; vec4 em = L(m.x);
      float disc = 1.-smoothstep(.95, 1.06, length(m-c)/irisR);
      m.y = clamp(m.y, em.g+3., em.b-3.);
      eye = mix(white, px(m), disc);
      eyeA = smoothstep(0.,1.5,length(gaze))*smoothstep(-.5,1.5,s.y-yU)*(1.-smoothstep(yL,yL+1.5,s.y));
      shade = 1.-.35*blink;
    }
  }

  vec3 col = mix(px(s), eye, eyeA)*shade;
  // cień pod dolną wargą pogłębia się przy otwarciu
  col *= 1.-.10*jaw*g(q, vec2(mouth.x, bot+72.), vec2(95.,26.));
  o = vec4(mix(col, inside, inA), 1.);
}`;

const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

function curve(pts, x) {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    return lerp(y0, y1, (x - x0) / (x1 - x0));
  }
  return pts[pts.length - 1][1];
}

// Kształty ust dla 15 wizemów: [żuchwa, szerokość, zaciśnięcie, górna warga]
export const VISEMES = ['sil','PP','FF','TH','DD','kk','CH','SS','nn','RR','aa','E','I','O','U'];
const SHAPES = {
  sil:[0,0,0,0], PP:[0,-.03,1,0], FF:[.10,.02,.35,.45], TH:[.28,.02,0,.35], DD:[.26,.04,0,.35],
  kk:[.34,.03,0,.3], CH:[.24,-.15,0,.6], SS:[.17,.07,0,.55], nn:[.22,.04,0,.3], RR:[.26,-.09,0,.35],
  aa:[1,.02,0,.55], E:[.60,.08,0,.5], I:[.36,.11,0,.5], O:[.68,-.19,0,.3], U:[.36,-.27,0,.25],
};

export class Avatar {
  static async load(canvas, url) {
    const cfg = await (await fetch(url)).json();
    const img = new Image();
    img.src = new URL(cfg.image, new URL(url, location.href)).href;
    await img.decode();
    return new Avatar(canvas, cfg, img);
  }

  constructor(canvas, cfg, img) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('Ta przeglądarka nie obsługuje WebGL2.');
    Object.assign(this, { canvas, cfg, img, gl });
    this.state = 'idle';
    this.weights = new Float32Array(15);
    this.energy = 0;
    this.m = { jaw: 0, wide: 0, press: 0, upper: 0, relax: 0, brow: 0, x: 0, y: 0, rot: 0 };
    this.gaze = [0, 0]; this.gazeT = [0, 0];
    this.nextGaze = 1; this.nextBlink = 1.5; this.blinkAt = -9; this.nod = 0; this.browT = 0;
    this.init();
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => this.init());
    this.last = performance.now();
    const loop = (t) => { if (!this.manual) this.tick(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  init() {
    const { gl, cfg, img } = this;
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    this.u = {};
    for (let i = 0; i < gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS); i++) {
      const n = gl.getActiveUniform(pr, i).name; this.u[n] = gl.getUniformLocation(pr, n);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'a');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.initHair();

    // krzywe ust i powiek jako tekstura 1D
    const S = cfg.size, raw = new Float32Array(S * 4), d = new Float32Array(S * 4);
    for (let x = 0; x < S; x++) {
      raw[x * 4] = curve(cfg.lips, x);
      for (const e of cfg.eyes) {
        const a = e.upper[0][0], b = e.upper[e.upper.length - 1][0];
        if (x < a - 12 || x > b + 12) continue;
        raw[x * 4 + 1] = curve(e.upper, x); raw[x * 4 + 2] = curve(e.lower, x);
        raw[x * 4 + 3] = clamp(Math.min(x - a + 6, b + 6 - x) / 16);
      }
    }
    d.set(raw);
    for (let x = 4; x < S - 4; x++) for (let c = 0; c < 3; c++) {
      if (c && !(raw[(x - 4) * 4 + 1] && raw[(x + 4) * 4 + 1])) continue;
      let s = 0; for (let k = -4; k <= 4; k++) s += raw[(x + k) * 4 + c]; d[x * 4 + c] = s / 9;
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, S, 1, 0, gl.RGBA, gl.FLOAT, d);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);

    const u = this.u, f = cfg.face, lp = cfg.lips, l0 = lp[0], l1 = lp[lp.length - 1];
    const mx = (l0[0] + l1[0]) / 2;
    gl.uniform1i(u.img, 0); gl.uniform1i(u.lut, 1); gl.uniform1f(u.S, S);
    gl.uniform4f(u.face, f.cx, f.cy, f.rx, f.ry);
    gl.uniform3f(u.ys, cfg.chinY, cfg.noseY, cfg.neckY);
    gl.uniform4f(u.mouth, mx, (l1[0] - l0[0]) / 2, (l0[1] + l1[1]) / 2, curve(lp, mx));
    gl.uniform4f(u.iris, ...cfg.eyes[0].iris, ...cfg.eyes[1].iris);
    gl.uniform1f(u.irisR, cfg.irisRadius);
    gl.uniform4f(u.brows, ...cfg.brows[0], ...cfg.brows[1]);
  }

  // Maska pasm z linii w pliku JSON: [x, y, połowa szerokości]. Awatar bez pola „hair” działa bez tego ruchu.
  initHair() {
    const { gl, cfg, u } = this, h = cfg.hair, N = h ? 256 : 1, d = new Uint8Array(N * N * 4);
    this.hair = Array.from({ length: 2 }, () => Array.from({ length: 5 }, () => ({ x: 0, y: 0, vx: 0, vy: 0 })));
    if (h) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = (i + .5) / N * cfg.size, y = (j + .5) / N * cfg.size;
      [h.left, h.right].forEach((path, c) => {
        let best = 0;
        for (let n = 1; n < path.length; n++) {
          const [ax, ay, aw] = path[n - 1], [bx, by, bw] = path[n], dx = bx - ax, dy = by - ay;
          const k = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy));
          const e = 1 - clamp((Math.hypot(x - ax - dx * k, y - ay - dy * k) - lerp(aw, bw, k)) / h.feather);
          best = Math.max(best, e * e * (3 - 2 * e));
        }
        d[(j * N + i) * 4 + c] = Math.round(best * 255);
      });
    }
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, d);
    for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, f, gl.LINEAR);
    for (const f of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, f, gl.CLAMP_TO_EDGE);
    gl.uniform1i(u.hairTex, 2);
    gl.uniform2f(u.hairY, h ? h.top : 0, h ? h.bottom : 1);
  }

  // Każde pasmo to łańcuch 5 punktów: pierwszy trzyma się głowy, kolejne gonią poprzedni z oporem powietrza.
  stepHair(dt, t) {
    const m = this.m, h = this.cfg.hair;
    if (!h) return;
    const steps = Math.max(1, Math.ceil(dt * 90)), s = dt / steps;
    this.hair.forEach((c, side) => {
      const root = c[0], w = side ? 6.1 : 5.4;                 // strony mają różny rytm
      const rx = (m.x + m.rot * 420) * 2.2, ry = m.y * 1.1;
      const x0 = root.x, y0 = root.y;
      for (let q = 1; q <= steps; q++) {
        root.x = lerp(x0, rx, q / steps); root.y = lerp(y0, ry, q / steps);
        for (let i = 1; i < 5; i++) {
          const a = c[i], b = c[i - 1];
          const air = (Math.sin(t * .9 + side * 2 - i * .6) + .6 * Math.sin(t * 1.7 + side * 4 - i * .8)) * 30;
          a.vx += (w * w * (b.x - a.x) - w * .85 * a.vx + air) * s;
          a.vy += (w * w * 1.6 * (b.y - a.y) - w * 1.2 * a.vy) * s;
          a.x += a.vx * s; a.y += a.vy * s;
        }
      }
    });
  }

  setState(s) { if (s !== this.state) { this.state = s; if (s === 'thinking') this.nextGaze = 0; } }
  setMouth(weights, energy) { this.weights = weights; this.energy = energy; }
  acknowledge() { this.nod = 1; }        // drobne skinienie, gdy uczeń skończy mówić

  tick(now) {
    const dt = clamp((now - this.last) / 1000, 0, .1); this.last = now;
    const t = now / 1000, m = this.m, speaking = this.state === 'speaking';

    // usta
    let jaw = 0, wide = 0, press = 0, upper = 0;
    for (let i = 0; i < 15; i++) {
      const w = this.weights[i], s = SHAPES[VISEMES[i]];
      jaw += w * s[0]; wide += w * s[1]; press += w * s[2]; upper += w * s[3];
    }
    const loud = .55 + .45 * clamp(this.energy);
    jaw *= loud * (1 - .8 * clamp(press));
    const k = (rate) => 1 - Math.exp(-dt * rate);
    m.jaw = lerp(m.jaw, jaw, k(26)); m.wide = lerp(m.wide, wide, k(20));
    m.press = lerp(m.press, press, k(30)); m.upper = lerp(m.upper, upper * loud, k(22));
    m.relax = lerp(m.relax, speaking ? .75 : this.state === 'thinking' ? .5 : .15, k(3));

    // głowa: suma wolnych fal o różnych okresach, żywsza podczas mówienia
    const n = (a, b, c) => Math.sin(t * a + c) * .6 + Math.sin(t * b + c * 2.3) * .4;
    const amp = speaking ? 1.5 : 1;
    const tilt = this.state === 'listening' ? .012 : 0;
    this.nod = Math.max(0, this.nod - dt * 1.8);
    const nod = Math.sin((1 - this.nod) * Math.PI * 2) * (this.nod > 0 ? 7 : 0);
    m.x = lerp(m.x, n(.61, 1.13, 1) * 8 * amp, k(4));
    m.y = lerp(m.y, n(.53, 1.31, 2) * 5 * amp + (speaking ? this.energy * 7 : 0) + nod, k(7));
    m.rot = lerp(m.rot, n(.37, .83, 3) * .011 * amp + tilt, k(3));

    this.stepHair(dt, t);

    // brwi: akcent przy głośniejszych sylabach
    this.browT = Math.max(this.browT - dt * 1.5, speaking && this.energy > .75 ? .8 : 0);
    m.brow = lerp(m.brow, this.browT + (this.state === 'listening' ? .2 : 0), k(6));

    // wzrok
    if (t > this.nextGaze || this.nextGaze === 0) {
      const wander = this.state === 'thinking' ? 1 : .35;
      this.gazeT = this.state === 'thinking' ? [(Math.random() < .5 ? -7 : 7), -5]
        : [(Math.random() - .5) * 8 * wander, (Math.random() - .5) * 4 * wander];
      this.nextGaze = t + .7 + Math.random() * 2.2;
    }
    this.gaze = this.gaze.map((g, i) => lerp(g, this.gazeT[i], k(28)));

    // mrugnięcia
    if (t > this.nextBlink) { this.blinkAt = t; this.nextBlink = t + (Math.random() < .12 ? .32 : 2.2 + Math.random() * 3.6); }
    const b = t - this.blinkAt;
    const blink = b < .07 ? b / .07 : b < .10 ? 1 : b < .24 ? 1 - (b - .10) / .14 : 0;

    this.draw({ ...m, blink: blink * blink * (3 - 2 * blink), breath: Math.sin(t * 1.5), gaze: this.gaze });
  }

  draw(p) {
    const { gl, u, canvas, cfg } = this, S = cfg.size;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.min(1440, Math.round(canvas.clientWidth * dpr)) || 768;
    const h = Math.round(w * (canvas.clientHeight / canvas.clientWidth)) || 768;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    // kadr „cover” z twarzą w środku, lekko przybliżony, żeby ruch nie odsłaniał krawędzi
    const ar = w / h, z = .97;
    const vw = ar < 1 ? S * z * ar : S * z, vh = ar < 1 ? S * z : S * z / ar;
    const x0 = clamp(cfg.face.cx - vw / 2, 0, S - vw), y0 = clamp(cfg.face.cy + 40 - vh / 2, 0, S - vh);
    gl.uniform4f(u.view, x0, y0, vw, vh);
    gl.uniform4f(u.head, p.x, p.y, p.rot, p.breath);
    for (const n of ['jaw', 'wide', 'press', 'relax', 'blink', 'brow', 'upper']) gl.uniform1f(u[n], p[n]);
    gl.uniform2f(u.gaze, p.gaze[0], p.gaze[1]);
    if (cfg.hair) gl.uniform2fv(u['hair[0]'], (p.hair || this.hair).flatMap((c) =>
      c.flatMap((a) => [clamp(a.x - c[0].x, -30, 30), clamp(a.y - c[0].y, -12, 12)])));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
