// The glossy bots of the app, with the same controls as fur.js. Classic script, one global: Gloss.
// The bodies come from the app's own drawing code (src/components/bots/gloss.ts, bot-avatars, MIT). Drawing one takes about
// 50 ms, so assets/gloss/<shape>.webp holds 13 turned pictures (yaw -0.6 to 0.6, 5 in a row) and two neighbours are blended.
// The eyes follow BotArt.tsx: white with a dark edge and a pupil.
const Gloss = (() => {
  // face: height of the eyes, edge: colour of their outline, d: how deep the face sits, all in a box of 100
  const SHAPES = {
    bean: { face: 50, edge: "#171176" },
    cat: { face: 54, edge: "#6e1742" },
    block: { face: 47, edge: "#550d4a" },
    ghost: { face: 44, edge: "#1d1072" },
  };
  const CELL = 576, DEPTH = 30;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const sheets = {};
  const sheet = (id) => (sheets[id] ??= Object.assign(new Image(), { src: `assets/gloss/${id}.webp` }));

  function create(canvas) {
    const g = canvas.getContext("2d");
    if (!g) return null;
    const want = { yaw: 0, pitch: 0, roll: 0, squash: 0, lookX: 0, lookY: 0, warmth: 0.35, night: 0, lean: 0, lid: 1 };
    const is = { ...want }, speed = {};
    for (const k in want) speed[k] = 0;
    let shape = "bean", mood = "open", shown = "open", px = 0, first = true, dirty = true, last = 0, shutUntil = 0, nextBlink = 0;

    function body(img, i, alpha) {
      g.globalAlpha = alpha;
      g.drawImage(img, (i % 5) * CELL, Math.floor(i / 5) * CELL, CELL, CELL, -10, -10, 120, 120);
    }
    function eye(side) {
      const { face, edge } = SHAPES[shape], yaw = is.yaw, a = Math.asin(side * 0.34) + yaw, cos = Math.cos(a);
      if (cos < 0.12) return; // round the corner
      g.save();
      g.translate(50 + DEPTH * Math.sin(a) + is.lookX * 2.4, face + is.pitch * 20 + is.lookY * 3);
      g.scale(clamp(cos * 1.06, 0, 1), 1);
      const stroke = (path) => {
        g.lineCap = "round";
        for (const [w, c] of [[7, edge], [4.6, "#fff"]]) { g.lineWidth = w; g.strokeStyle = c; g.stroke(path); }
      };
      if (is.lid < 0.3 && (shown === "happy" || shown === "closed")) stroke(new Path2D(shown === "happy" ? "M-6 2.5Q0-6.500 6 2.500" : "M-5-1Q0 3 5-1"));
      else {
        const wide = shown === "wide", w = wide ? 15 : 11.2, h = Math.max((wide ? 17 : 21) * clamp(is.lid, 0, 1.15), 2), r = Math.min(w, h) / 2;
        g.beginPath();
        g.roundRect(-w / 2, -h / 2, w, h, r);
        g.lineWidth = 2.4;
        g.strokeStyle = edge;
        g.stroke();
        g.fillStyle = "#fff";
        g.fill();
        g.clip();
        const p = w * 0.31, x = is.lookX * 1.5, y = h * 0.08 + is.lookY * 3.4;
        g.fillStyle = "#12162b";
        g.beginPath(); g.arc(x, y, p, 0, 7); g.fill();
        g.fillStyle = "#fff";
        g.beginPath(); g.arc(x + p * 0.35, y - p * 0.4, p * 0.34, 0, 7); g.fill();
      }
      g.restore();
    }
    function draw() {
      const img = sheet(shape), u = canvas.width / 120;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      if (!img.complete || !img.naturalWidth) { img.onload = () => ((dirty = true), api.onready?.()); return; }
      // everything turns and flattens round the point where he stands
      g.setTransform(u, 0, 0, u, 10 * u, 10 * u);
      g.translate(50, 94);
      g.rotate(-is.roll);
      g.transform(1 + is.squash, 0, -is.lean, 1 - is.squash, 0, 0);
      g.translate(-50, -94);
      // his back is the front in a mirror, without a face
      const back = Math.cos(is.yaw) < 0, yaw = back ? Math.PI - is.yaw : is.yaw, at = clamp(yaw / 0.1 + 6, 0, 12), i = Math.floor(at), f = at - i, thin = 1 - 0.16 * clamp((Math.abs(yaw) - 0.6) / 0.97, 0, 1);
      g.save();
      g.translate(50, 0); g.scale(back ? -thin : thin, 1); g.translate(-50, 0);
      body(img, i, 1);
      if (f > 0.02) body(img, i + 1, f);
      g.globalAlpha = 1;
      g.restore();
      // the light of the hour, only on what is already painted
      g.globalCompositeOperation = "source-atop";
      const warm = clamp((is.warmth - 0.35) * 0.3, 0, 0.2), night = clamp(is.night * 0.5, 0, 0.34);
      if (warm > 0.004) { g.fillStyle = `rgba(255,150,60,${warm.toFixed(3)})`; g.fillRect(-20, -20, 140, 140); }
      if (night > 0.004) { g.fillStyle = `rgba(18,20,66,${night.toFixed(3)})`; g.fillRect(-20, -20, 140, 140); }
      g.globalCompositeOperation = "source-over";
      if (!back) { eye(-1); eye(1); }
    }

    const api = {
      still: false,
      set(o) {
        dirty = true;
        for (const k in want) if (k in o) want[k] = o[k];
        if (o.eyes) mood = o.eyes;
        if (o.shape && SHAPES[o.shape]) { shape = o.shape; sheet(shape); }
      },
      resize(css) {
        px = Math.round(css * Math.min(devicePixelRatio || 1, 2));
        canvas.width = canvas.height = px;
        dirty = true;
      },
      // no hair to comb: he wobbles like jelly
      pet(x, y, dx, dy) { speed.lean += clamp(dx * 9, -1.6, 1.6); speed.squash += clamp(dy * 5, -1, 1); dirty = true; },
      kick(ax) { speed.lean -= clamp(ax * 0.05, -0.5, 0.5); },
      hit: (x, y) => Math.hypot(x - 0.5, y - 0.52) < 0.37,
      blink() { shutUntil = last + 120; dirty = true; },
      frame(now) {
        const t = clamp((now - last) / 1000, 0, 0.034);
        last = now;
        if (now > nextBlink) { if (nextBlink && mood === "open") shutUntil = now + 120; nextBlink = now + 3200 + Math.random() * 3000; }
        // eyes change while they are shut
        want.lid = now < shutUntil || mood === "closed" || mood === "happy" ? 0 : 1;
        if (shown !== mood && (is.lid < 0.3 || (want.lid && shown !== "happy" && shown !== "closed"))) shown = mood;
        let busy = false;
        for (const k in want) {
          if (first) { is[k] = want[k]; continue; }
          const [stiff, damp] = k === "lean" ? [170, 9] : k === "squash" ? [300, 17] : k === "lid" ? [1500, 70] : [150, 22];
          for (let n = 0; n < 2; n++) { speed[k] += ((want[k] - is[k]) * stiff - speed[k] * damp) * (t / 2); is[k] += speed[k] * (t / 2); }
          if (Math.abs(want[k] - is[k]) + Math.abs(speed[k]) * 0.1 > 0.002) busy = true;
        }
        if (first) shown = mood;
        first = false;
        if (busy || dirty) { dirty = false; draw(); }
        return busy || dirty;
      },
    };
    return api;
  }
  return { create, SHAPES };
})();
