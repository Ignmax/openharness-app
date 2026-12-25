// Feature matrix of Claude Projects against OpenHarness. After an upstream update, only this file is diffed.
export type FeatureStatus = "parity" | "adapted" | "omitted" | "planned";

export interface Feature {
  id: string;
  area: "sidebar" | "overview" | "create" | "project" | "chats" | "memory" | "instructions" | "files" | "keyboard" | "code";
  personal: FeatureStatus;
  code: FeatureStatus;
}

export const upstreamCheckedAt = "2026-12-23";
export const sources = ["https://support.claude.com (article 9519177)", "https://code.claude.com", "https://docs.anthropic.com"];

const f = (area: Feature["area"], id: string, personal: FeatureStatus, code: FeatureStatus = "planned"): Feature => ({ id, area, personal, code });

export const features: Feature[] = [
  f("sidebar", "pinned-projects", "parity"),
  f("sidebar", "session-status-dots", "omitted"),
  f("overview", "search", "parity"),
  f("overview", "active-archived-tabs", "parity"),
  f("overview", "shared-tab", "omitted", "omitted"),
  f("overview", "sort-activity-name", "parity"),
  f("overview", "sort-date-created", "planned"),
  f("overview", "card-grid-menu", "parity"),
  f("overview", "archive-safety", "planned"),
  f("create", "name-and-description", "parity"),
  f("create", "link-folder", "omitted"),
  f("project", "two-column-layout", "parity"),
  f("project", "composer", "parity"),
  f("project", "icon-and-color", "adapted"),
  f("project", "project-switcher", "planned"),
  f("project", "sharing", "omitted", "omitted"),
  f("chats", "list", "parity"),
  f("chats", "rename-move-delete", "parity"),
  f("chats", "remove-from-project", "planned"),
  f("chats", "move-picker-search", "planned"),
  f("chats", "last-activity-time", "planned"),
  f("memory", "project-memory", "planned"),
  f("memory", "use-account-memory", "planned"),
  f("instructions", "edit", "parity"),
  f("files", "upload", "adapted", "omitted"),
  f("files", "add-text", "planned", "omitted"),
  f("files", "preview-and-formats", "planned", "omitted"),
  f("files", "capacity-meter", "adapted", "omitted"),
  f("files", "rag", "planned", "omitted"),
  f("files", "github-drive-sync", "omitted", "omitted"),
  f("keyboard", "enter-shift-enter-escape", "parity"),
  f("keyboard", "global-search", "parity"),
  f("keyboard", "skeleton-loading", "planned"),
  f("code", "folder-and-branch", "omitted"),
  f("code", "disk-sources", "omitted"),
  f("code", "permission-mode", "omitted"),
  f("code", "worktree-toggle", "omitted"),
  f("code", "diff-review", "omitted"),
  f("code", "terminal", "omitted"),
  f("code", "live-preview", "omitted"),
  f("code", "side-chat", "omitted"),
  f("code", "coordinator", "omitted"),
];
