// The soft background of a chat. The app only keeps the hue: personal.css fixes the lightness, so text stays readable on any colour.
import { mark } from "./i18n.ts";
export const BACKDROPS = [
  ["bot", mark("Bot colour"), null],
  ["blue", mark("Blue"), "#2563EB"],
  ["mint", mark("Mint"), "#10B981"],
  ["peach", mark("Peach"), "#F97316"],
  ["lilac", mark("Lilac"), "#8B5CF6"],
  ["plain", mark("Plain"), null],
] as const;

const HEX = /^#[0-9a-f]{6}$/i;
export const cleanBackdrop = (v: unknown): string => (typeof v === "string" && (HEX.test(v) || BACKDROPS.some(([id]) => id === v)) ? v : "blue");

/** The colour to tint with, or null for no background at all. */
export const backdropColor = (choice: string, bot: string | undefined): string | null =>
  choice === "plain" ? null : HEX.test(choice) ? choice : choice === "bot" ? (bot ?? "#2563EB") : (BACKDROPS.find(([id]) => id === choice)?.[2] ?? "#2563EB");
