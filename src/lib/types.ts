import type { Question } from "./questions";
import type { Effort, ModelId, Pick } from "./models";
import type { PermissionMode } from "./permission-modes";
import type { Bot, Me, PersonalProject, DeletedBot } from "./personal";

export type AppMode = "personal" | "build";

export type InspectorTab = "tasks" | "approvals" | "identity";

export interface ToolTrace {
  id: string;
  label: string;
  status: "running" | "done" | "error";
  detail?: string;
  durationMs?: number;
}

export interface PendingApproval {
  id: string;
  threadId: string;
  toolName: string;
  toolkit: string;
  title: string;
  description: string;
  args: Record<string, unknown>;
  card?: import("./action-cards").ActionCard; // readable version of the action, never raw JSON
  // expired: Stop, timeout or a server restart; blocked: a hard limit, never allowed (src/lib/guard.ts)
  status: "pending" | "allowed_once" | "always_allowed" | "denied" | "expired" | "blocked";
  createdAt: string;
  result?: string;
  taskId?: string; // background task that asked for this approval (never expires after 5 min)
  questions?: Question[]; // the bot asks you something instead of asking for permission
  answers?: Record<string, string>;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: string;
  toolTraces?: ToolTrace[];
  approvalId?: string;
  route?: MessageRoute;
  fail?: import("./providers").ProviderFailure;
}

export type RouteProfile = "licht" | "project" | "planning";

// What the rules chose for a thread. The project stays until a message names another one; the model follows each message.
export interface ThreadRoute {
  profile: RouteProfile;
  project: string | null; // name from the project index, never a path from the model
  model: ModelId;
  effort: Effort;
  by: "regels" | "terugval";
  reason: string; // why this model, two to four words
  cwd?: string; // --resume only works from the same cwd
  account?: boolean; // in a project folder: had this session the account memory (left out = yes)
  at?: number;
}

// Small label under an answer: project, profile and the model that really ran.
export interface MessageRoute {
  project: string | null;
  profile: RouteProfile;
  model: string;
  by: ThreadRoute["by"];
  skills?: string[]; // skills loaded for this answer (src/lib/skills.ts)
  auto?: string; // reason of the Auto choice; left out when the owner picked the model
  note?: string;
  free?: boolean; // answered by a free model outside this Mac (src/lib/free-llm.ts)
  shop?: true; // a shopping answer: made apart from the chat, without memory, notes and apps
  account?: { id: string; name: string }; // the key or login that answered, named as it was then
}

export interface ChatThread {
  id: string;
  title: string;
  kind: "main" | "side";
  sharedMemory?: boolean;
  updatedAt: string;
  at?: number; // last message, for the order of loose chats
  messages: ChatMessage[];
  // In the browser only (src/lib/slim.ts): `count` set = the messages are not loaded or out of date.
  count?: number;
  preview?: string;
  rev?: string;
  claudeSessionId?: string; // local `claude -p` session, used with --resume
  claudeAccount?: string; // the Claude login that session belongs to; left out = main
  route?: ThreadRoute;
  pick?: Pick; // model and effort the owner set for this chat; left out = Auto
  mode?: PermissionMode; // left out = bypass, or supervised for a task (modeOf)
  // Personal (src/lib/personal.ts): who answers here, and the project it belongs to.
  bots?: string[];
  projectId?: string;
  home?: boolean; // in the sidebar: the own chat of a bot, or a group
  incognito?: boolean; // reads and writes no memory, never in search; the screen removes it on close
  apart?: boolean; // came out of a project without account memory: never in the search of the bots
  task?: string; // the task (src/lib/tasks.ts) that writes in this chat
  codeSince?: number; // first run in a linked folder: the Changes panel counts from here
  hud?: Omit<import("./hud").HudStats, "sessionCostUsd">; // the context as of the last answer, for the pill after a reload
}

export interface ScheduledTask {
  id: string;
  title: string;
  nextRunLabel: string;
  cadence: "Daily" | "Weekly" | "Hourly" | "Heartbeat";
  cronExpr: string;
  prompt: string;
  enabled: boolean;
  lastRunAt?: string;
}

export interface ActivityLogItem {
  id: string;
  title: string;
  summary: string;
  timeLabel: string;
  status: "completed" | "running" | "failed";
}

export interface ApprovalHistoryItem {
  id: string;
  toolkit: string;
  title: string;
  description: string;
  policy: "Always allowed" | "Allowed" | "Denied";
  timeAgo: string;
  toolName?: string;
  result?: string;
}

export interface IdeaItem {
  id: string;
  section: "main" | "shopping";
  icon: string;
  title: string;
  description: string;
  linkedGoal?: string;
  steps: string[];
  toolsRequired: string[];
  dismissed?: boolean;
  scope?: "personal" | "code" | "both"; // not set: personal
  projectId?: string;
}

export interface DocumentItem {
  id: string;
  title: string;
  subtitle: string;
  updatedAt: string;
  content: string;
}

export interface MediaAssetItem {
  id: string;
  kind: "image" | "video";
  title: string;
  subtitle: string;
  badge: string;
  src: string;
  shareUrl?: string;
}

export interface CompanionProfile {
  name: string;
  vibe: string;
  emoji: string;
  avatarUrl: string;
  standingAvatarUrl: string;
}

export interface WorkspaceFiles {
  soul: string;
  soulUpdatedAt: string;
  memory: string;
  memoryUpdatedAt: string;
  heartbeat: string;
  heartbeatUpdatedAt: string;
}

export interface RuntimeSettings {
  invitesRemaining: number;
  freeModels: string[]; // the free models the owner picked himself, at most MAX_FREE_MODELS
  favoriteModels: string[]; // at most MAX_FAVORITES
  autoSwitch?: boolean;
  keepAwake?: boolean;
}

export interface OpenMuseState {
  companion: CompanionProfile;
  settings: RuntimeSettings;
  threads: ChatThread[];
  pendingApprovals: PendingApproval[];
  approvalsHistory: ApprovalHistoryItem[];
  limits: import("./claude-stream").Limits | null; // last known plan limits
  accountLimits?: Record<string, import("./claude-stream").Limits>; // the same for added Claude logins
  scheduledTasks: ScheduledTask[];
  activityLog: ActivityLogItem[];
  ideas: IdeaItem[];
  documents: DocumentItem[];
  media: MediaAssetItem[];
  bots: Bot[];
  deletedBots: DeletedBot[];
  projects: PersonalProject[];
  me: Me;
  schemaVersion: number;
  unmigrated?: unknown;
}
