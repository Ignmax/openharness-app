// "Keep this Mac awake": on while the owner switched it on, or while phone access is on.
import { isAwake, keepAwake } from "@/lib/keep-awake";
import { loadPhone } from "@/lib/phone";
import { loadState } from "@/lib/store";
import type { EngineSettings } from "@/lib/models";

const g = globalThis as unknown as { __ohStay?: (() => void) | null };

export function syncAwake() {
  const manual = (loadState().settings as EngineSettings).stayAwake === true;
  const phone = !!loadPhone().host;
  if (manual || phone) g.__ohStay ??= keepAwake();
  else {
    g.__ohStay?.();
    g.__ohStay = null;
  }
  return { on: isAwake(), manual, phone };
}
