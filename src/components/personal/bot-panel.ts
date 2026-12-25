import type { BotLook } from "../bots/shapes";

// Two menus per bot: what it knows (brain) and how it looks plus its apps (looks). They never show parts of each other.
export type PanelKind = "brain" | "looks";
export type Panel = { bot: string; kind: PanelKind } | null;
export type Entry = "sitter" | "hello" | "message" | "shortcut" | "settings" | "pill" | "new-bot";
const KIND: Record<Entry, PanelKind> = { sitter: "brain", hello: "brain", message: "brain", shortcut: "brain", settings: "brain", pill: "looks", "new-bot": "looks" };

// The same entry again closes the menu, the other one switches to it.
export const openPanel = (now: Panel, entry: Entry, bot: string): Panel => (now?.bot === bot && now.kind === KIND[entry] ? null : { bot, kind: KIND[entry] });

export const PANEL_PARTS: Record<PanelKind, readonly string[]> = {
  brain: ["Name", "Job", "Personality", "Rules", "Memory", "Projects"],
  looks: ["Look", "Connectors", "Delete"],
};

// Paws: only on the chat bar, only for fur, and only while they are on.
export const showPaws = (look: Pick<BotLook, "style" | "hands">, onChatBar: boolean) => onChatBar && look.style === "fur" && look.hands;
