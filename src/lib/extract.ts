import { spawn } from "node:child_process";
import { ActionError } from "./personal.ts";
import { tr } from "./i18n.ts";

// Text out of PDF and Word files with what macOS already has: PDFKit and textutil. The file goes in through stdin.
const PDF = `ObjC.import("Quartz");
function run() {
  const d = $.PDFDocument.alloc.initWithData($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile);
  return d.isNil() ? "" : ObjC.unwrap(d.string) || "";
}`;
export const MAX_DOC_BYTES = 7_000_000; // as base64 this just fits in the 10 MB body limit of Next
export const DOC_TYPES = /\.(pdf|docx?|rtf|odt)$/i;

export async function extractText(name: string, data: Buffer): Promise<string> {
  const ext = DOC_TYPES.exec(name)?.[1].toLowerCase();
  if (!ext) throw new ActionError(tr("This file type does not work yet."));
  if (data.length > MAX_DOC_BYTES) throw new ActionError(tr("This file is too big."));
  const [cmd, args] = ext === "pdf" ? ["/usr/bin/osascript", ["-l", "JavaScript", "-e", PDF]] : ["/usr/bin/textutil", ["-convert", "txt", "-stdout", "-encoding", "UTF-8", "-format", ext, "-stdin"]];
  const text = await new Promise<string>((done, fail) => {
    const p = spawn(cmd as string, args as string[], { stdio: ["pipe", "pipe", "ignore"], timeout: 30_000 });
    const out: Buffer[] = [];
    let size = 0;
    p.stdout.on("data", (b: Buffer) => ((size += b.length) > 5_000_000 ? p.kill() : out.push(b)));
    p.on("error", fail);
    p.on("close", (code) => (code === 0 ? done(Buffer.concat(out).toString("utf8")) : fail(new ActionError(tr("This file could not be read.")))));
    p.stdin.on("error", () => {}); // it stopped reading: "close" tells why
    p.stdin.end(data);
  });
  if (!text.trim()) throw new ActionError(ext === "pdf" ? tr("No text found. A scan has only pictures.") : tr("This file could not be read."));
  return text.replace(/\0/g, "").replace(/\n{3,}/g, "\n\n").trim();
}
