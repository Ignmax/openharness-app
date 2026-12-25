import { loadState } from "@/lib/store";
import { NextResponse } from "next/server";
import { dirExists, VAULT_DIR } from "@/lib/local-context";
import { sanitizeErrorMessage } from "@/lib/security";
import { backlinks, listNotes, readNote } from "@/lib/vault-notes";
import { tr } from "@/lib/i18n";

// Read only. ?exists, ?id=<note>, ?backlinks=<note>, or the list of notes.
export async function GET(req: Request) {
  loadState(); // sets the language before the first tr()
  try {
    const q = new URL(req.url).searchParams;
    if (q.has("exists")) return NextResponse.json({ exists: await dirExists(VAULT_DIR) });
    const id = q.get("id");
    const back = q.get("backlinks");
    if (id === null && back === null) return NextResponse.json(await listNotes(VAULT_DIR));
    const found = id !== null ? await readNote(VAULT_DIR, id) : await backlinks(VAULT_DIR, back!);
    if (!found) return NextResponse.json({ error: tr("Note not found.") }, { status: 404 });
    return NextResponse.json(id !== null ? found : { notes: found });
  } catch (err) {
    return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: 500 });
  }
}
