// The only page an unpaired phone can see. Plain HTML: nothing of the app is in it.
const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pair with OpenHarness</title>
<style>
:root{color-scheme:light dark}body{margin:0;min-height:100dvh;display:grid;place-items:center;font:17px/1.4 -apple-system,system-ui,sans-serif}
form{width:min(320px,calc(100vw - 48px));display:grid;gap:12px}h1{font-size:22px;margin:0}
input,button{font:inherit;padding:12px 14px;border-radius:12px;border:1px solid #8886}input{font-size:24px;letter-spacing:4px;text-align:center}
button{background:CanvasText;color:Canvas;border:0}p{margin:0;min-height:1.4em}
</style>
<form><h1>Pair with OpenHarness</h1><label for="c">Code from your Mac</label>
<input id="c" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required>
<button>Pair</button><p role="alert"></p></form>
<script>
document.querySelector("form").onsubmit = async (e) => {
  e.preventDefault();
  const r = await fetch("/api/phone/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: c.value }) }).catch(() => null);
  if (r && r.ok) location.replace("/");
  else document.querySelector("p").textContent = "Wrong or expired code. Make a new one on your Mac.";
};
</script></html>`;

export function GET() {
  return new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
