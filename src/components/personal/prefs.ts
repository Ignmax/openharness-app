import { useEffect, useState } from "react";
import { COLORS } from "./ui";
import { DEFAULT_UI, paletteFor, parsePrefs, themeVars, type UiPrefs } from "@/lib/palettes";
import { UI_STORAGE } from "@/lib/ui-boot";

export { DEFAULT_UI, type UiPrefs };

function read(): UiPrefs {
  try {
    return parsePrefs(localStorage.getItem(UI_STORAGE), COLORS);
  } catch {
    return DEFAULT_UI; // storage can be blocked
  }
}

export function useUiPrefs(): [UiPrefs, (p: UiPrefs) => void] {
  const [ui, setUi] = useState(DEFAULT_UI);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setUi(read());
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return; // before that, the boot script in layout.tsx has already set the saved look
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const vars = {
      light: themeVars(paletteFor(ui.palette, ui.custom, "light", ui.accentHex), "light", ui.contrast, !!ui.accentHex),
      dark: themeVars(paletteFor(ui.palette, ui.custom, "dark", ui.accentHex), "dark", ui.contrast, !!ui.accentHex),
    };
    const paint = () => {
      const r = document.documentElement;
      const mode = ui.theme === "dark" || (ui.theme === "auto" && mq.matches) ? "dark" : "light";
      r.dataset.ohTheme = mode;
      for (const [k, v] of Object.entries(vars[mode])) r.style.setProperty(k, v);
      r.style.setProperty("--zm", { s: ".92", m: "1", l: "1.14" }[ui.size]);
      r.classList.toggle("oh-still", !ui.motion);
      const bar = vars[mode]["--t-frame"] ?? (mode === "dark" ? "#12151A" : "#EDF1F6");
      for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.setAttribute("content", bar);
    };
    paint();
    try {
      localStorage.setItem(UI_STORAGE, JSON.stringify({ ...ui, vars }));
    } catch {}
    mq.addEventListener("change", paint);
    return () => mq.removeEventListener("change", paint);
  }, [ui, ready]);
  return [ui, setUi];
}
