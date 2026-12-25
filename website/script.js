// Dutch is in the HTML; English sits next to it in data-en (text), data-en-label and data-en-content.
const all = (s, el = document) => [...el.querySelectorAll(s)];
const one = (s, el = document) => el.querySelector(s);
const root = document.documentElement;
const moves = root.classList.contains("mo"); // off with reduced motion: the page is then a normal page
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const ramp = (v, a, b) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

const texts = [
  ...all("[data-en]").map((el) => [el.textContent, el.dataset.en, (v) => (el.textContent = v)]),
  ...all("[data-en-label]").map((el) => [el.getAttribute("aria-label"), el.dataset.enLabel, (v) => el.setAttribute("aria-label", v)]),
  ...all("[data-en-content]").map((el) => [el.content, el.dataset.enContent, (v) => (el.content = v)]),
];
function setLang(lang) {
  root.lang = lang;
  for (const [nl, en, put] of texts) put(lang === "en" ? en : nl);
  for (const b of all("[data-lang]")) b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
  decide("");
  wake();
}
for (const b of all("[data-lang]")) b.addEventListener("click", () => (setLang(b.dataset.lang), store.set("oh-lang", b.dataset.lang)));

// The bot you choose is your bot on the whole page.
const FACE = { bean: "50%", cat: "54%", dog: "52%", block: "47%", ghost: "44%", fluff: "48%" };
const crowdBots = all(".row6 .bot");
for (const el of crowdBots) el.dataset.shape = one("img", el).getAttribute("src").match(/(\w+)\.webp/)[1];
// Furry is the normal look. Glossy exists for four of the shapes.
let glossy = false;
function draw(el, id, gloss) {
  el.style.setProperty("--f", FACE[id]);
  el.style.setProperty("--e", gloss ? Gloss.SHAPES[id].edge : "");
  el.classList.toggle("g", gloss);
  one("img", el).src = gloss ? `assets/gloss/still/${id}.webp` : `assets/${id}.webp`;
}
function setBot(id) {
  const gloss = glossy && id in Gloss.SHAPES;
  for (const el of all("[data-self]")) draw(el, id, gloss);
  // paws belong to fur, as in the app
  for (const el of all("[data-paw]")) {
    el.hidden = gloss;
    if (!gloss) el.src = `assets/hand-${id}.webp`;
  }
  for (const el of crowdBots) el.classList.toggle("same", moves && el.dataset.shape === id);
  pluis.shape(id, gloss);
}
function setLook() {
  glossy = one("[name=look]:checked").value === "gloss";
  for (const r of all("[name=bot]")) {
    const label = r.closest("label"), has = r.value in Gloss.SHAPES;
    label.hidden = glossy && !has;
    draw(one(".bot", label), r.value, glossy && has);
  }
  if (one("[name=bot]:checked").closest("label").hidden) one("[name=bot][value=bean]").checked = true;
  setBot(one("[name=bot]:checked").value);
}

// ---- Pluis ----
// Without WebGL he is the existing picture with the same controls as Fur.
function pictureBot(box) {
  const bot = document.createElement("span");
  bot.className = "bot";
  bot.innerHTML = '<img alt=""><i></i><i></i><img class="paw" alt=""><img class="paw r" alt="">';
  box.append(bot);
  const [body, handL, handR] = all("img", bot), eyes = all("i", bot);
  const want = { yaw: 0, roll: 0, squash: 0, lookX: 0, lookY: 0 }, is = { ...want }, speed = { ...want };
  let mood = "open", hands = false, dirty = true, last = 0, blinkAt = 0;
  return {
    set(o) {
      dirty = true;
      for (const k in want) if (k in o) want[k] = o[k];
      if (o.eyes) mood = o.eyes;
      if ("paws" in o) hands = o.paws;
      if (o.shape) {
        body.src = `assets/${o.shape}.webp`;
        handL.src = handR.src = `assets/hand-${o.shape}.webp`;
        bot.style.setProperty("--f", FACE[o.shape]);
      }
    },
    resize(px) {
      const z = px / 1.2;
      bot.style.cssText += `;--z:${z}px;left:${z * 0.1}px;top:${z * 0.1}px`;
      handL.style.cssText = `left:12.5%;top:79%`;
      handR.style.cssText = `left:62.5%;top:79%`;
    },
    pet() {}, kick() {},
    hit: (x, y) => Math.hypot(x - 0.5, y - 0.52) < 0.36,
    blink() { blinkAt = last + 130; dirty = true; },
    frame(now) {
      const t = clamp((now - last) / 1000, 0, 0.04);
      last = now;
      let busy = now < blinkAt;
      for (const k in want) {
        speed[k] += ((want[k] - is[k]) * 220 - speed[k] * 20) * t;
        is[k] += speed[k] * t;
        if (Math.abs(want[k] - is[k]) + Math.abs(speed[k]) > 0.004) busy = true;
      }
      if (busy || dirty) {
        const shut = now < blinkAt || mood === "closed", [w, h] = shut ? [1.2, 0.12] : mood === "happy" ? [1.25, 0.25] : mood === "wide" ? [1.12, 1.12] : [1, 1];
        bot.style.transformOrigin = "50% 95%";
        bot.style.transform = `rotate(${-is.roll}rad) scale(${1 + is.squash},${1 - is.squash})`;
        for (const e of eyes) {
          e.style.transform = `translate(${(is.lookX * 45 + is.yaw * 90).toFixed(0)}%,${(is.lookY * 24).toFixed(0)}%) scale(${w},${h})`;
          e.style.opacity = Math.abs(is.yaw) > 1.5 ? 0 : 1;
        }
        handL.style.opacity = handR.style.opacity = hands ? 1 : 0;
      }
      const go = busy || dirty;
      dirty = false;
      return go;
    },
  };
}

// Where he is, from which moment of the day (in screens scrolled), and how he is there. The place is the .seat with that data-k.
// down: how far he sinks below his seat (1 = gone). dive: straight up and down instead of a jump.
const KEYS = [
  { from: 0, eyes: "open", paws: true },
  { from: 0.66, look: [0.5, -0.5], eyes: "happy" },
  { from: 1.72, look: [-0.5, 0.9] },
  { from: 2.4, look: [0.4, 0.9] },
  { from: 2.85, seat: 4, down: 0.85, dive: false, look: [0, 1] },
  { from: 3.15, seat: 4, down: -0.12, dive: true, eyes: "happy" },
  { from: 3.47, paws: true, look: [0, 1] },
  { from: 5.12, look: [-0.8, -0.8] },
  { from: 6.45, look: [-0.5, -0.9] },
  { from: 7.4, yaw: 2.75 },
  { from: 8.02, look: [-0.7, 0.7], paws: true },
  { from: 9.6, look: [0, 0] },
  { from: 10.05, seat: 11, eyes: "closed", hide: true },
];
const CROWD = KEYS.push({ from: Infinity, seat: 12, enter: -1.1, look: [0, 1] }) - 1;
const END = KEYS.push({ from: Infinity, seat: 13, enter: 0.7, paws: true, eyes: "open" }) - 1;
KEYS.forEach((k, i) => (k.el = one(`[data-k="${k.seat ?? i}"]`)));

const pluis = (() => {
  const box = document.createElement("div");
  box.className = "pluis";
  box.setAttribute("aria-hidden", "true");
  let f, shape = "bean", shiny = false, size = 0, sent = "";
  // Glossy and furry bots are drawn by a different script. Each gets its own layer, made the first time it is needed.
  const made = {};
  function engine() {
    const kind = shiny ? "gloss" : "fur";
    if (!made[kind]) {
      const layer = document.createElement("div"), canvas = document.createElement("canvas");
      box.append(layer);
      let e = (kind === "gloss" ? Gloss : window.Fur)?.create(canvas);
      if (e) {
        layer.append(canvas);
        const { resize } = e;
        e.resize = (px) => { canvas.style.width = canvas.style.height = `${px}px`; resize(px); };
        e.onready = wake;
      } else e = pictureBot(layer);
      made[kind] = { e, layer };
    }
    for (const k in made) made[k].layer.hidden = k !== kind;
    if (f !== made[kind].e) { f = made[kind].e; size = 0; sent = ""; }
    f.set({ shape });
  }
  const extra = { squash: 0, yaw: 0, roll: 0, pitch: 0, eyes: "", until: 0 }; // short reactions on top of the pose
  let goal = -1, at = null, start = null, t = 1, dur = 0.8, fresh = true, asleep = true, bounce = 0, bounceV = 0, last = 0, pointer = null, pointerAt = 0;

  const seatPose = (k) => {
    const r = k.el.getBoundingClientRect(), h = box.parentElement.getBoundingClientRect();
    return { x: r.left - h.left + r.width / 2, y: r.top - h.top + r.height / 2 + (k.down ?? 0) * r.height, z: r.width };
  };
  function go(n) {
    const k = KEYS[n], host = n === CROWD ? one(".hold") : n === END ? one(".end") : one(".stage"), old = goal;
    goal = n;
    if (box.parentElement !== host || old < 0) {
      host.append(box);
      at = seatPose(k);
      start = null;
      t = k.enter && old >= 0 ? 0.2 : 1;
      if (t < 1) { start = { ...at, y: at.y + k.enter * at.z * (k.enter < 0 ? 2.4 : 1) }; dur = 1; }
      return;
    }
    const to = seatPose(k), far = Math.hypot(to.x - at.x, to.y - at.y);
    start = t < 1 ? { ...at } : null; // halfway a jump: turn around in the air
    t = t < 1 ? 0.2 : 0;
    dur = k.dive ? 0.7 : clamp(0.62 + far / 2600, 0.62, 1.05);
    pluis.from = KEYS[old];
  }
  function land(k) {
    bounceV += 3.4;
    // what he lands on feels it
    const floor = k.el.closest("h2,.lit,.perch,.card");
    if (floor && !k.enter) floor.animate([{ translate: "0 0" }, { translate: "0 9px" }, { translate: "0 -3px" }, { translate: "0 0" }], { duration: 480, easing: "ease-out" });
  }
  // One picture. Returns true while something moves.
  function frame(now, u) {
    const dt = clamp((now - last) / 1000, 0, 0.04);
    last = now;
    const k = KEYS[goal], to = seatPose(k);
    let roll = 0, yaw = k.yaw ?? 0, squash = 0, pitch = 0;
    const was = at;
    if (t < 1) {
      const wasT = t;
      t = Math.min(1, t + dt / dur);
      const a = start ?? seatPose(pluis.from), q = clamp((t - 0.2) / 0.66);
      if (k.dive || k.down > 0.5 && pluis.from?.dive) {
        const e = q * q * (3 - 2 * q);
        at = { x: mix(a.x, to.x, e), y: mix(a.y, to.y, e), z: mix(a.z, to.z, e) };
        squash = -0.16 * Math.sin(Math.PI * q);
      } else {
        const far = Math.hypot(to.x - a.x, to.y - a.y), arc = k.enter ? 0 : Math.max(a.z * 0.32, Math.min(far * 0.3, 260)), dir = clamp((to.x - a.x) / 300, -1, 1);
        at = { x: mix(a.x, to.x, q), y: mix(a.y, to.y, k.enter < 0 ? q * q : q) - arc * 4 * q * (1 - q), z: mix(a.z, to.z, q) };
        squash = t < 0.2 ? 0.26 * Math.sin((Math.PI * t) / 0.26) : q < 1 ? -0.17 * Math.abs(1 - 2 * q) - 0.03 : 0;
        if (q > 0 && q < 1) { roll = -dir * 0.3 * Math.cos(Math.PI * q); yaw = mix(dir * 0.75, yaw, q * q); pitch = -0.25 * (1 - q); }
        else if (q === 0) yaw = dir * 0.4;
      }
      if (wasT < 0.86 && t >= 0.86 && !k.dive) land(k);
      if (t === 1) pluis.from = null;
    } else at = to;
    bounceV += (-bounce * 420 - bounceV * 17) * dt;
    bounce += bounceV * dt;
    if (Math.abs(bounce) + Math.abs(bounceV) < 0.003) bounce = bounceV = 0;
    if (now > extra.until) Object.assign(extra, { squash: 0, yaw: 0, roll: 0, pitch: 0, eyes: "" });

    // the backing store follows in steps, never during a jump
    const css = at.z * 1.2;
    if (!size || (t === 1 && Math.abs(size / css - 1) > 0.04)) {
      size = Math.round(css);
      f.resize(size);
    }
    box.style.transform = `translate(${(at.x - css / 2).toFixed(2)}px,${(at.y - css / 2).toFixed(2)}px) scale(${(css / size).toFixed(4)})`;
    box.style.opacity = k.hide && t === 1 ? 0 : 1;
    if (was && t < 1 && !fresh) f.kick(at.x - was.x, at.y - was.y);

    const looking = pointer && now - pointerAt < 2600 && !asleep, h = looking && box.parentElement.getBoundingClientRect();
    let [lookX, lookY] = k.look ?? [0, 0];
    if (looking) {
      const x = pointer.x - h.left - at.x, y = pointer.y - h.top - at.y, d = Math.max(Math.hypot(x, y), 220);
      lookX = x / d; lookY = y / d;
      if (!k.yaw && t === 1) { yaw += lookX * 0.32; pitch += lookY * 0.16; }
    }
    const sleeping = asleep && goal === 0;
    const pose = {
      yaw: yaw + extra.yaw, roll: roll + extra.roll, pitch: pitch + extra.pitch + (sleeping ? 0.16 : 0), squash: clamp(squash + bounce * 1.4 + extra.squash + (sleeping ? 0.1 : 0), -0.3, 0.3),
      lookX, lookY, eyes: extra.eyes || (sleeping ? "closed" : t < 1 && t > 0.2 && !k.dive ? "wide" : k.eyes ?? "open"), paws: !!k.paws && t > 0.8,
      warmth: goal >= CROWD ? 0.3 : ramp(u, 0.6, 2) * 0.35 + ramp(u, 4.6, 6.2) * 0.65, night: goal >= CROWD ? 0 : ramp(u, 7.8, 9.8) * 0.62,
    };
    for (const n in pose) if (typeof pose[n] === "number") pose[n] = +pose[n].toFixed(3);
    const key = JSON.stringify(pose);
    if (key !== sent) f.set(pose);
    const changed = key !== sent;
    sent = key;
    fresh = false;
    const alive = f.frame(now);
    return { moving: t < 1 || changed || bounce !== 0 || now < extra.until, alive };
  }
  const react = (o, ms) => { if (moves) { Object.assign(extra, { squash: 0, yaw: 0, roll: 0, pitch: 0, eyes: "" }, o, { until: performance.now() + ms }); wake(); } };
  return {
    from: null, box, go, frame, react,
    start: engine,
    shape(id, gloss) { shape = id; shiny = gloss; if (f) { engine(); pluis.happy(0.2); } },
    happy(push = 0.12) { bounceV += push * 32; react({ eyes: "happy" }, 750); },
    set still(v) { if (f) f.still = v; },
    get goal() { return goal; },
    get flying() { return t < 1; },
    wakeUp() {
      if (!asleep) return;
      asleep = false;
      bounceV -= 1.6;
      react({ eyes: "wide", squash: -0.06 }, 420);
      // he stretches and bumps the headline
      const words = all(".s1 h1 .w");
      words.forEach((w, i) => w.animate([{ transform: "none" }, { transform: `translateY(-${i === Math.floor(words.length / 2) ? 0.2 : 0.11}em) rotate(${(i - words.length / 2) * 0.8}deg)` }, { transform: "translateY(.03em)" }, { transform: "none" }], { duration: 700, delay: 90 + Math.abs(i - words.length / 2) * 45, easing: "cubic-bezier(.3,.7,.4,1)" }));
    },
    point(e) { pointer = { x: e.clientX, y: e.clientY }; pointerAt = performance.now(); },
    stroke(e) {
      const r = box.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height, on = f.hit(x, y);
      if (on && pointer) {
        f.pet(x, y, (e.clientX - pointer.x) / r.width, (e.clientY - pointer.y) / r.height);
        react({ eyes: "happy", roll: clamp((x - 0.5) * -0.16, -0.08, 0.08) }, 600);
      }
      return on;
    },
  };
})();

// ---- The day ----
// u = screens scrolled. Text of a scene is there between on[0] and on[1] and appears by itself, so it never hangs half visible.
const SCENES = [[".s1", 0, 0.5], [".s2", 0.88, 1.6], [".s3", 1.95, 3.55], [".s4", 3.95, 4.95], [".s5", 5.3, 6.02], [".s6", 6.4, 7.3], [".s7", 8.4, 9.35], [".s8", 9.75, 99]].map(([s, a, b]) => ({ el: one(s), a, b }));
// Things slide in and out with the scroll: [what, in from, in to, [x vw, y vh, degrees, scale], out from, out to, [the same]]
const PARTS = [
  [".s1 .perch", -1, -1, [0, 0], 0.52, 0.85, [0, 75]],
  [".s2 h2", 0.5, 0.82, [0, 70], 1.76, 2.05, [0, 75]],
  [".brief", 0.78, 1.05, [108, 10, 14], 1.6, 1.95, [108, -10, 10]],
  [".f1>:not(.seat)", 1.58, 1.9, [0, 60, -5], 3.52, 3.78, [0, 60]],
  [".f2>:not(.seat)", 1.64, 1.96, [0, 60, 4], 3.55, 3.8, [0, 60]],
  [".f3>:not(.seat)", 1.7, 2.02, [0, 60, 6], 3.42, 3.7, [0, 76]],
  [".card", 3.76, 4.0, [0, 102, -7], 5.16, 5.45, [0, 102, 5]],
  [".win", 4.9, 5.32, [0, 85, 0, 0.94], 6.05, 6.5, () => (tall() ? [-110, 4, -6, 0.7] : [(clamp(innerWidth * 0.04, 20, 56) - one(".win").offsetLeft) / (innerWidth / 100), 0, 0, 0.36]), [7.42, 7.75]],
  [".phone,.bezel", 6.08, 6.5, [0, 100, 9], 7.42, 7.78, [0, 100, 6]],
  [".play", 8.0, 8.42, [0, 100, 0, 0.94], 9.62, 9.95, [0, 105]],
  [".room,.leaf", 9.42, 9.75, [0, 85], 99, 99, [0, 0]],
].map(([s, a, b, from, c, d, to, gone]) => ({ els: all(s), a, b, from, c, d, to, gone })); // gone: the small window leaves later
const HOURS = [[0, 7.5], [0.6, 8], [1.6, 8.1], [1.95, 10.25], [3.55, 10.3], [3.95, 13], [4.95, 13.1], [5.3, 17], [6.02, 17.1], [6.5, 17.67], [7.3, 17.8], [8.4, 20], [9.35, 20.2], [9.75, 22.5], [11, 22.75]];
const LIGHT = { noon: [1.5, 2.4], gold: [4.95, 5.25], rose: [7.36, 7.8], dusk: [7.75, 8.3], night: [9.4, 9.95] };
const tall = () => innerWidth <= innerHeight;
const hourAt = (u) => { const i = Math.max(1, HOURS.findIndex((h) => h[0] >= u)), [a, x] = HOURS[i === 0 ? 1 : i - 1] ?? HOURS.at(-2), [b, y] = HOURS[i] ?? HOURS.at(-1); return mix(x, y, clamp((u - a) / (b - a))); };

const day = one(".day"), stage = one(".stage"), sky = one(".sky"), crowd = one(".crowd"), end = one(".end");
const lights = Object.keys(LIGHT).map((n) => [n, all(`.sky .${n}`)]);
const sun = one(".sun"), moon = one(".moon"), stars = one(".stars"), clock = one(".clock span"), hands = [one(".hr"), one(".mn")];
let view = 0, drawn = -1, frameId = 0, touched = 0, idleTimer = 0;

function paint(u) {
  const w = innerWidth / 100, h = stage.clientHeight / 100;
  for (const s of SCENES) s.el.classList.toggle("on", u >= s.a && u < s.b);
  for (const p of PARTS) {
    const i = 1 - ramp(u, p.a, p.b), o = p.c < 99 ? ramp(u, p.c, p.d) : 0, [x, y, r = 0, s = 1] = i > 0 ? p.from : typeof p.to === "function" ? p.to() : p.to, k = i > 0 ? i : o;
    const css = k ? `translate(${(x * w * k).toFixed(1)}px,${(y * h * k).toFixed(1)}px) rotate(${(r * k).toFixed(2)}deg) scale(${mix(1, s, k).toFixed(4)})` : "";
    for (const el of p.els) if (el.classList.contains("leaf")) el.style.translate = `0 ${(y * h * k).toFixed(1)}px`; else el.style.transform = css;
    if (p.gone) for (const el of p.els) el.style.translate = `0 ${(110 * h * ramp(u, ...p.gone)).toFixed(1)}px`;
  }
  one(".s8").classList.toggle("shut", u > 10.2);
  one(".s8").classList.toggle("gone", u > 10.55);
  if (u < 1.6 || u > 4.1) for (const b of all(".open>.f-front")) { b.parentElement.classList.remove("open"); b.setAttribute("aria-pressed", "false"); }
  one(".f1").classList.toggle("up", u > 1.95 && u < 2.45);
  one(".f2").classList.toggle("up", u > 2.6 && u < 2.95);
  one(".f3").classList.toggle("up", u > 3.2);

  for (const [n, els] of lights) for (const el of els) { const o = ramp(u, ...LIGHT[n]); el.style.opacity = o.toFixed(3); el.style.display = o ? "" : "none"; }
  stage.style.setProperty("--gold", (ramp(u, 4.4, 5.8) * (1 - ramp(u, 7.6, 8.3))).toFixed(2));
  const hour = hourAt(u), W = innerWidth, H = sky.clientHeight, d = sun.clientWidth, arc = clamp((hour - 6.6) / 11.4);
  // the sun rises on the left, goes down behind the hill where he sits and watches; then the moon comes up
  const set = ramp(u, 7.35, 8.3);
  sun.style.visibility = set < 1 ? "" : "hidden";
  sun.style.transform = `translate(${(W * mix(0.04, 0.58, arc) - d / 2).toFixed(1)}px,${(H * (0.7 - Math.sin(Math.PI * Math.min(arc, 0.94)) * 0.34 + set * 0.32) - d / 2).toFixed(1)}px)`;
  const rise = ramp(u, 8.5, tall() ? 9.7 : 10.4);
  moon.style.transform = `translate(${(W * mix(0.8, 0.86, rise) - d / 2).toFixed(1)}px,${(H * mix(0.9, tall() ? 0.1 : 0.2, rise) - d / 2).toFixed(1)}px)`;
  stars.style.opacity = ramp(u, 8.3, 10).toFixed(2);
  const m = Math.floor(hour * 60 + 0.01), label = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  if (clock.textContent !== label) {
    clock.textContent = label;
    hands[0].style.transform = `rotate(${m / 2}deg)`;
    hands[1].style.transform = `rotate(${m * 6}deg)`;
  }
}

function tick(now) {
  frameId = 0;
  const h = stage.clientHeight, u = clamp(scrollY / h, 0, 11.2), c = crowd.getBoundingClientRect(), e = end.getBoundingClientRect();
  view = Math.abs(u - view) > 3 || drawn < 0 ? u : view + (u - view) * 0.24; // a little weight on the wheel
  if (Math.abs(u - view) < 0.0008) view = u;
  if (view !== drawn) paint((drawn = view));
  const where = e.top < h * 0.75 ? END : c.top < h * 0.5 ? CROWD : KEYS.findLastIndex((k) => view >= k.from);
  if (where !== pluis.goal) pluis.go(where);
  if (scrollY > h * 0.12) pluis.wakeUp();
  if (c.top < h && c.bottom > 0) (c.top < h * 0.45 ? pit.drop : pit.wake)();
  else pit.rest(c.top >= h);

  const s = pluis.frame(now, view), busy = s.moving || view !== u;
  if (busy) touched = now;
  // quiet for a while: stop drawing, only blink now and then
  const rest = now - touched > 9000;
  pluis.still = rest;
  if (busy || s.alive || !rest) frameId = requestAnimationFrame(tick);
  else idleTimer = setTimeout(() => { touched = performance.now() - 7500; wake(true); }, 5000);
}
function wake(keep) {
  if (!moves || !live) return;
  clearTimeout(idleTimer);
  if (keep !== true) touched = performance.now();
  if (!frameId && !document.hidden) frameId = requestAnimationFrame(tick);
}
let live = false;

// To a moment of the day, for links and for the keyboard.
const goTo = (u, soft) => scrollTo({ top: u * stage.clientHeight, behavior: soft ? "smooth" : "instant" });

function startDay() {
  const words = one(".s1 h1");
  const cut = () => words.replaceChildren(...words.textContent.split(" ").flatMap((t, i) => { const s = document.createElement("span"); s.className = "w"; s.textContent = t; return i ? [" ", s] : [s]; }));
  cut();
  for (const b of all("[data-lang]")) b.addEventListener("click", cut);
  for (const el of all(".brief,.card .ask,.win,.phone .sheet,.f-front")) el.append(Object.assign(document.createElement("i"), { className: "glow" }));
  paint(clamp(scrollY / stage.clientHeight, 0, 11.2));
  // building the fur takes a moment, so the picture is on screen first
  requestAnimationFrame(() => setTimeout(() => {
    pluis.start();
    live = true;
    wake();
    root.classList.add("live");
    setTimeout(pluis.wakeUp, 1500);
  }));

  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", () => { drawn = -1; wake(); });
  document.addEventListener("visibilitychange", wake);
  document.fonts?.ready.then(wake);
  matchMedia("(prefers-reduced-motion:no-preference) and (min-height:500px)").addEventListener("change", () => location.reload());

  // Enter plays the day by itself. Enter again, or anything else the visitor does, stops it.
  let playing = 0;
  const stop = () => { cancelAnimationFrame(playing); playing = 0; };
  function play() {
    const top = () => root.scrollHeight - innerHeight;
    let y = scrollY >= top() - 2 ? 0 : scrollY, last = performance.now(), speed = 0;
    const step = (now) => {
      if (Math.abs(scrollY - y) > 60 && speed) return stop(); // moved by something else, such as the scroll bar
      const dt = clamp((now - last) / 1000, 0, 0.05);
      last = now;
      speed = Math.min(1, speed + dt * 1.4); // a soft start
      y = Math.min(y + stage.clientHeight * 0.3 * speed * dt, top());
      scrollTo({ top: y, behavior: "instant" });
      playing = y < top() ? requestAnimationFrame(step) : 0;
    };
    scrollTo({ top: y, behavior: "instant" });
    playing = requestAnimationFrame(step);
  }
  addEventListener("keydown", (e) => {
    if (playing) { stop(); if (e.key === "Enter") return; }
    else if (e.key === "Enter" && !e.repeat && !e.defaultPrevented && !e.isComposing && !(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) && !e.target.closest?.("a,button,input,select,textarea,label,summary,[contenteditable]")) play();
  });
  for (const n of ["wheel", "touchstart", "pointerdown"]) addEventListener(n, stop, { passive: true });

  let quiet = false;
  const pet = one(".pet");
  addEventListener("pointermove", (e) => {
    if (e.target === pet) pluis.stroke(e);
    pluis.point(e);
    wake();
  }, { passive: true });
  pet.addEventListener("click", () => (pluis.wakeUp(), pluis.happy(0.22)));

  one('.bar[href="#probeer"]').addEventListener("click", (e) => { e.preventDefault(); quiet = true; one("[data-ask]").focus({ preventScroll: true }); quiet = false; goTo(8.7, true); });
  if (location.hash === "#probeer") goTo(8.7);
  // Tab to a button of another hour: the day goes there
  stage.addEventListener("focusin", (e) => {
    const s = SCENES.find((s) => s.el.contains(e.target));
    if (!s || quiet) return;
    if (view < s.a || view >= s.b) goTo(s.a === 0 ? 0 : e.target.closest(".f3") ? 3.3 : Math.min((s.a + Math.min(s.b, 11)) / 2, s.a + 0.35));
  });
}

// 10:15: look in a folder yourself
for (const b of all(".f-front")) b.addEventListener("click", () => {
  const open = b.parentElement.classList.toggle("open");
  b.setAttribute("aria-pressed", String(open));
  pluis.react({ yaw: { f1: -0.5, f2: 0, f3: 0.5 }[b.parentElement.classList[1]], eyes: "wide" }, 700);
});

// 13:00: your answer decides what happens
const card = one(".ask");
function decide(what) {
  card.classList.remove("yes", "no");
  one("[role=status]", card).textContent = what ? words()[what === "yes" ? "tidy" : "left"] : "";
  if (what) card.classList.add(what);
}
for (const b of all("[data-do]")) b.addEventListener("click", () => {
  const what = b.dataset.do;
  decide(what);
  one(what ? '[data-do=""]' : "[data-do=yes]").focus({ preventScroll: true });
  if (what === "yes") for (const ms of [120, 300, 480]) setTimeout(() => pluis.happy(0.13), ms); // hap, hap, hap
  if (what === "no") [-0.55, 0.55, -0.4, 0].forEach((yaw, i) => setTimeout(() => pluis.react({ yaw, eyes: i < 3 ? "closed" : "open", pitch: 0.12 }, 400), i * 190));
});

// Round bodies with gravity. Only transform is written; the loop stops when everything lies still or is out of view.
const pit = (() => {
  const hold = one(".hold"), bots = all(".row6 .bot");
  const SIZE = [1.02, 0.9, 1.12, 0.94, 0.86, 1.06], FROM = [0.16, 0.36, 0.55, 0.76, 0.9, 0.06];
  const list = bots.map((el, i) => ({ el, i, z: 1, r: 1, x: 0, y: 0, vx: 0, vy: 0, a: 0, w: 0, sq: 0, sv: 0, on: false, held: null }));
  let W = 0, H = 0, frame = 0, last = 0, still = 0, dropped = false, timers = [];
  function size() {
    W = hold.clientWidth;
    H = hold.clientHeight;
    const base = Math.min(Math.max(W * 0.225, 150), 330);
    for (const b of list) {
      b.z = base * SIZE[b.i];
      b.r = b.z * 0.41;
      b.el.style.setProperty("--z", b.z.toFixed(0) + "px");
      b.x = Math.min(Math.max(b.x, b.r), W - b.r);
    }
  }
  const draw = (b) => (b.el.style.transform = `translate(${(b.x - b.z / 2).toFixed(1)}px,${(b.y - b.z / 2).toFixed(1)}px) rotate(${b.a.toFixed(3)}rad) scale(${(1 + b.sq).toFixed(3)},${(1 - b.sq).toFixed(3)})`);
  const bump = (b, v) => { if (v > 260) b.sv += Math.min(v * 0.0016, 3); };
  function step(t) {
    for (const b of list) {
      if (!b.on) continue;
      if (b.held) {
        b.vx = (b.held.x - b.x) * 20;
        b.vy = (b.held.y - b.y) * 20;
        b.w += (b.vx * 0.004 - b.w) * 8 * t;
      } else b.vy += 2900 * t;
      b.x += b.vx * t;
      b.y += b.vy * t;
      const floor = H - b.z * 0.44;
      if (b.y > floor) {
        b.y = floor;
        bump(b, b.vy);
        if (b.vy > 0) b.vy = b.vy > 110 ? b.vy * -0.36 : 0;
        b.vx *= 1 - 3.2 * t;
        b.w += (b.vx / b.r - b.w) * Math.min(1, 9 * t);
      }
      if (b.x < b.r || b.x > W - b.r) {
        b.x = b.x < b.r ? b.r : W - b.r;
        bump(b, Math.abs(b.vx));
        b.vx *= -0.5;
      }
      // a roly-poly: it rolls, but always wants to sit upright
      b.a = Math.atan2(Math.sin(b.a), Math.cos(b.a));
      b.w += (-b.a * 26 - b.w * 2.6) * t;
      b.a += b.w * t;
      b.sv += (-b.sq * 380 - b.sv * 15) * t;
      b.sq = Math.min(Math.max(b.sq + b.sv * t, -0.14), 0.17);
    }
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (!a.on || !b.on) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, gap = a.r + b.r - d;
      if (gap <= 0) continue;
      const nx = dx / d, ny = dy / d, ma = a.held ? 0 : 0.5, mb = b.held ? 0 : 0.5, m = ma + mb || 1;
      a.x -= nx * gap * (ma / m); a.y -= ny * gap * (ma / m);
      b.x += nx * gap * (mb / m); b.y += ny * gap * (mb / m);
      const v = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (v >= 0) continue;
      const push = v * (v < -120 ? 1.25 : 1);
      bump(a, -v * 0.7); bump(b, -v * 0.7);
      a.vx += nx * push * (ma / m); a.vy += ny * push * (ma / m);
      b.vx -= nx * push * (mb / m); b.vy -= ny * push * (mb / m);
    }
  }
  function tick(now) {
    const t = Math.min(Math.max(now - last, 0) / 1000, 0.034) / 4; // the first frame can carry an older time
    last = now;
    for (let k = 0; k < 4; k++) step(t);
    let busy = false;
    for (const b of list) {
      if (!b.on) continue;
      draw(b);
      if (b.held || Math.abs(b.vx) + Math.abs(b.vy) > 45 || Math.abs(b.w) > 0.05 || Math.abs(b.sv) > 0.05) busy = true;
    }
    still = busy ? 0 : still + 1;
    frame = still < 30 ? requestAnimationFrame(tick) : 0;
  }
  function wake() {
    if (!dropped) return;
    still = 0;
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  function drop() {
    if (dropped) return;
    for (const b of list) b.skip = b.el.classList.contains("same");
    dropped = true;
    size();
    timers = list.filter((b) => !b.skip).map((b) => setTimeout(() => {
      Object.assign(b, { on: true, x: Math.min(Math.max(W * FROM[b.i], b.r), W - b.r), y: -b.z, vx: (b.i % 2 ? -1 : 1) * 120, vy: 300, a: (b.i % 2 ? 1 : -1) * 0.9, w: 0 });
      wake();
    }, b.i * 130));
    wake();
  }
  // Out of view: stop. Scrolled back above it: the next visit starts again.
  function rest(above) {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!above || !dropped) return;
    dropped = false;
    timers.forEach(clearTimeout);
    for (const b of list) {
      b.on = false;
      b.el.style.transform = "";
    }
  }
  if (moves) {
    for (const b of list) {
      const at = (e) => { const r = hold.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      let start;
      b.el.addEventListener("pointerdown", (e) => {
        if (b.held || e.button) return;
        b.el.setPointerCapture(e.pointerId);
        start = at(e);
        b.id = e.pointerId;
        b.off = { x: b.x - start.x, y: b.y - start.y };
        b.held = { x: b.x, y: b.y };
        b.el.classList.add("held");
        wake();
      });
      b.el.addEventListener("pointermove", (e) => {
        if (!b.held || e.pointerId !== b.id) return;
        const p = at(e);
        b.held = { x: p.x + b.off.x, y: Math.min(p.y + b.off.y, H - b.z * 0.44) };
      });
      const free = (e) => {
        if (!b.held || e.pointerId !== b.id) return;
        const p = at(e), tap = e.type === "pointerup" && Math.hypot(p.x - start.x, p.y - start.y) < 8;
        b.held = null;
        b.el.classList.remove("held");
        const cap = (v) => Math.min(Math.max(v, -2600), 2600);
        b.vx = cap(b.vx);
        b.vy = tap ? -1150 : cap(b.vy);
        if (tap) {
          b.el.classList.add("happy");
          setTimeout(() => b.el.classList.remove("happy"), 700);
        }
        wake();
      };
      b.el.addEventListener("pointerup", free);
      b.el.addEventListener("pointercancel", free);
    }
    one(".toss").addEventListener("click", () => {
      drop();
      for (const b of list) if (b.on) Object.assign(b, { vy: -Math.sqrt(2 * 2900 * H * (0.3 + 0.05 * ((b.i * 5) % 6))), vx: ((b.i * 7) % 5 - 2) * 170, w: ((b.i % 3) - 1) * 9 });
      wake();
    });
    addEventListener("resize", () => dropped && (size(), wake()));
  }
  return { drop, wake, rest };
})();

// The playable screen. Fixed answers, real buttons.
const SAY = {
  nl: {
    plan: "Dat kan. Zal ik dit in je agenda zetten?", what: "Tandarts", when: "Dinsdag, 15.00 tot 15.30", day: "di", yes: "Toestaan", no: "Weigeren", tidy: "Opgeruimd. De originelen staan er nog.", left: "Goed, dan laat ik alles staan.", added: "Staat erin.", skipped: "Goed, dan doe ik niets.",
    dark: "Zo, een stuk rustiger voor je ogen.", light: "Het licht is weer aan.", keep: "Onthouden. Ik stel geen gerechten met vlees meer voor.", fact: "Eet geen vlees", forget: "Vergeten", gone: "Vergeten. Ik weet er niets meer van.",
    color: ["Groen staat je goed.", "Roze dan.", "En weer terug naar blauw."], toDark: "Maak het scherm donker", toLight: "Maak het scherm weer licht",
  },
  en: {
    plan: "Sure. Shall I put this in your calendar?", what: "Dentist", when: "Tuesday, 3:00 to 3:30 pm", day: "Tue", yes: "Allow", no: "Deny", tidy: "Tidied up. The originals are still there.", left: "Fine, I'll leave everything as it is.", added: "It's in there.", skipped: "Fine, I won't do anything.",
    dark: "There, much easier on your eyes.", light: "The lights are back on.", keep: "Got it. No more dishes with meat.", fact: "Doesn't eat meat", forget: "Forget", gone: "Forgotten. I don't know a thing about it.",
    color: ["Green suits you.", "Pink, then.", "And back to blue."], toDark: "Make the screen dark", toLight: "Make the screen light again",
  },
};
const words = () => SAY[document.documentElement.lang] ?? SAY.nl;
function setupPlay() {
  const play = one(".play"), log = one(".log"), typed = one(".typed"), send = one(".play .bar b"), darkChip = one("[data-ask=dark]");
  const COLORS = ["green", "pink", ""];
  let run = 0, color = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, moves ? ms : 0));
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const enter = (e, from = "translateY(12px)") => moves && e.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: "none" }], { duration: 420, easing: "cubic-bezier(.23,1,.32,1)" });
  function say(text) {
    const p = el("p", "them");
    p.append(...text.split(" ").flatMap((w, i) => [i ? " " : "", el("span", "w", w)]));
    log.append(p);
    if (moves) [...p.querySelectorAll(".w")].forEach((w, i) => w.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 300, delay: i * 45, fill: "backwards", easing: "cubic-bezier(.23,1,.32,1)" }));
  }
  const slip = (...parts) => {
    const s = el("div", "slip");
    s.append(...parts);
    log.append(s);
    enter(s, "translateY(18px) scale(.97)");
    return s;
  };
  // After a button is used it goes; the keyboard stays in the conversation.
  const button = (text, cls, on) => {
    const b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", () => {
      on();
      log.focus({ preventScroll: true });
      pluis.happy(0.12);
    });
    return b;
  };
  log.tabIndex = -1;
  const ACT = {
    plan(t) {
      const go = el("div", "go"), text = el("div");
      text.append(el("b", "", t.what), el("small", "", t.when));
      say(t.plan);
      const card = slip(el("span", "day", t.day), text, go);
      const end = (line) => (go.remove(), say(line));
      go.append(button(t.yes, "p", () => end(t.added)), button(t.no, "", () => (card.remove(), end(t.skipped))));
    },
    dark(t) {
      const on = play.classList.toggle("dark");
      darkChip.textContent = on ? t.toLight : t.toDark;
      say(on ? t.dark : t.light);
    },
    keep(t) {
      say(t.keep);
      const text = el("b", "", t.fact);
      const card = slip(text, button(t.forget, "", () => {
        const away = () => (card.remove(), say(t.gone));
        if (!moves) return away();
        card.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(34px) rotate(-5deg)" }], { duration: 320, easing: "cubic-bezier(.23,1,.32,1)", fill: "forwards" }).onfinish = away;
      }));
    },
    color(t) {
      play.classList.remove("green", "pink");
      if (COLORS[color]) play.classList.add(COLORS[color]);
      say(t.color[color]);
      color = (color + 1) % 3;
    },
  };
  async function ask(id, text) {
    const me = ++run; // a new question replaces the one that is still running
    typed.classList.add("on");
    if (moves) for (let i = 1; i <= text.length; i += 2) {
      typed.textContent = text.slice(0, i);
      await wait(22);
      if (me !== run) return;
    }
    log.replaceChildren();
    const q = el("p", "me", text), from = typed.getBoundingClientRect();
    log.append(q);
    typed.classList.remove("on");
    typed.textContent = document.documentElement.lang === "en" ? "Message Pluis" : "Bericht aan Pluis";
    if (moves) {
      const to = q.getBoundingClientRect();
      q.animate([{ opacity: 0.4, transform: `translate(${from.left - to.left}px,${from.top - to.top}px)` }, { opacity: 1, transform: "none" }], { duration: 560, easing: "cubic-bezier(.32,.72,0,1)" });
      send.animate([{ transform: "scale(.86)" }, { transform: "none" }], { duration: 260, easing: "ease-out" });
      pluis.happy(0.14);
    }
    await wait(720);
    if (me === run) ACT[id](words());
  }
  for (const b of all("[data-ask]")) b.addEventListener("click", () => ask(b.dataset.ask, b.textContent));
  // another language: start clean, but keep how it looks
  for (const b of all("[data-lang]")) b.addEventListener("click", () => {
    run++;
    log.replaceChildren(el("p", "hint", document.documentElement.lang === "en" ? "What can I do for you?" : "Wat kan ik voor je doen?"));
    if (play.classList.contains("dark")) darkChip.textContent = words().toLight;
  });
}

setupPlay();
setLook(); // some browsers restore the choice after a reload
for (const r of all("[name=bot]")) r.addEventListener("change", () => (pluis.wakeUp(), setBot(r.value)));
for (const r of all("[name=look]")) r.addEventListener("change", () => (pluis.wakeUp(), setLook()));
if (store.get("oh-lang") === "en") setLang("en");
if (moves) startDay();
