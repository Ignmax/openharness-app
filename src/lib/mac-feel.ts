// Only in the Mac app: a window out of focus goes quiet, and a right click opens the own menu of a row, never the one of a web page.
export function macFeel() {
  const root = document.documentElement;
  const focus = () => root.classList.toggle("oh-behind", !document.hasFocus());
  const menu = (e: MouseEvent) => {
    const at = e.target as HTMLElement;
    // Text keeps the system menu: copy, look up, spelling.
    if (at.closest("input,textarea,[contenteditable=true],a[href]") || getSelection()?.toString()) return;
    e.preventDefault();
    const own = at.closest(".item,.tile,.pj-row")?.querySelector<HTMLElement>("[aria-haspopup]");
    if (own && own.getAttribute("aria-expanded") !== "true") own.click();
  };
  focus();
  addEventListener("focus", focus);
  addEventListener("blur", focus);
  document.addEventListener("contextmenu", menu);
  return () => {
    removeEventListener("focus", focus);
    removeEventListener("blur", focus);
    document.removeEventListener("contextmenu", menu);
  };
}
