// Dutch is in the HTML; English sits next to it in data-en (text), data-en-label and data-en-content.
const all = (s) => [...document.querySelectorAll(s)];
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};

const texts = [
  ...all("[data-en]").map((el) => [el.textContent, el.dataset.en, (v) => (el.textContent = v)]),
  ...all("[data-en-label]").map((el) => [el.getAttribute("aria-label"), el.dataset.enLabel, (v) => el.setAttribute("aria-label", v)]),
  ...all("[data-en-content]").map((el) => [el.content, el.dataset.enContent, (v) => (el.content = v)]),
];
function setLang(lang) {
  document.documentElement.lang = lang;
  for (const [nl, en, put] of texts) put(lang === "en" ? en : nl);
  for (const b of all("[data-lang]")) b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
}
for (const b of all("[data-lang]")) b.addEventListener("click", () => (setLang(b.dataset.lang), store.set("oh-lang", b.dataset.lang)));
if (store.get("oh-lang") === "en") setLang("en");

// The bot you choose is your bot on the whole page.
const FACE = { bean: "50%", cat: "54%", dog: "52%", block: "47%", ghost: "44%", fluff: "48%" };
function setBot(id) {
  for (const el of all("[data-self]")) {
    el.style.setProperty("--f", FACE[id]);
    el.querySelector("img").src = `assets/${id}.webp`;
  }
  for (const el of all("[data-paw]")) el.src = `assets/hand-${id}.webp`;
}
for (const r of all("[name=bot]")) r.addEventListener("change", () => setBot(r.value));
const kept = document.querySelector("[name=bot]:checked"); // some browsers restore the choice after a reload
if (kept && kept.value !== "bean") setBot(kept.value);

// The step whose text crosses the reading line decides what the screen shows.
const stage = document.querySelector(".stage");
const narrow = matchMedia("(max-width:960px)");
let watcher;
function watch() {
  watcher?.disconnect();
  watcher = new IntersectionObserver(
    (list) => { for (const e of list) if (e.isIntersecting) stage.dataset.step = e.target.dataset.s; },
    { rootMargin: narrow.matches ? "-80% 0px -19% 0px" : "-55% 0px -44% 0px" },
  );
  for (const a of all("[data-s]")) watcher.observe(a);
}
narrow.addEventListener("change", watch);
watch();
