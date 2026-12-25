import { locale, mark, tr } from "./i18n.ts";
// The connectors OpenHarness offers itself. Pure data: no fs and no "@/" imports, so the browser and node --test can load it.
// Only remote servers that work with a pasted key or without one. Every address, sign-in form and price was read in the
// official docs (`source`) on `checked`, and every address answered an initialize call without a key that day.
export type Category = "social" | "work" | "notes" | "web" | "code" | "design";
export const CATEGORIES: [Category | "all", string][] = [["all", mark("All")], ["social", mark("Social")], ["work", mark("Work")], ["notes", mark("Notes")], ["web", mark("Web")], ["code", mark("Code")], ["design", mark("Design")]];

export interface CatalogEntry {
  id: string;
  name: string;
  category: Category;
  url: string;
  auth: "none" | "optional" | "key";
  header?: string; // "Authorization" when left out
  template?: string; // "Bearer {key}" when left out
  line: string;
  examples: [string, string];
  reads: string;
  changes: string; // "" when it can only read
  needs: string;
  cost: string;
  getKey?: string;
  keyHint?: string;
  via?: string; // what a third party gets to see
  covers?: string[]; // other apps it reaches; only for searching, never shown as connectable themselves
  words?: string;
  logo?: string; // file in public/assets/connectors; without it a letter
  source: string;
  checked: string;
}

const D = "2026-12-24";
const pipeworx = (id: string, name: string, category: Category, line: string, reads: string, examples: [string, string]): CatalogEntry => ({
  id: `${id}-lookup`, name: `${name} lookup`, category, url: `https://gateway.pipeworx.io/${id}/mcp`, auth: "none", line, examples, reads, changes: "", logo: id, words: "pipeworx",
  needs: mark("Nothing"), cost: mark("Free for 50 questions a day"), get via() { return tr("This goes through Pipeworx, not {name} itself. Pipeworx sees what your bot looks up.", { name }); }, // translated when read
  source: `https://pipeworx.io/packs/${id}/`, checked: D, // limits: https://pipeworx.io/docs/guides/rate-limits/
});

export const CATALOG: CatalogEntry[] = [
  // Social
  {
    id: "buffer", name: "Buffer", category: "social", url: "https://mcp.buffer.com/mcp", auth: "key", logo: "buffer",
    line: mark("Plans and posts to your social accounts"),
    examples: [mark("Plan this photo for Instagram on Friday at 5"), mark("Which of my posts did best this month?")],
    reads: mark("Your channels, posts and results"), changes: mark("Makes, plans and publishes posts"),
    needs: mark("A Buffer account with your social accounts linked, and an API key"), cost: mark("Free for 3 channels, paid above that"),
    getKey: "https://publish.buffer.com/settings/api", via: mark("Buffer gets every post you send through it, and can post to the accounts you linked there."),
    covers: ["Instagram", "TikTok", "YouTube", "LinkedIn", "Facebook", "Threads", "Pinterest", "Bluesky", "Mastodon", "X", "Google Business Profile"], words: "twitter social media post schedule",
    source: "https://developers.buffer.com/guides/integrations/other-ai-tools.md", checked: D, // channels: buffer.com/mcp, price: buffer.com/pricing
  },
  {
    id: "upload-post", name: "Upload-Post", category: "social", url: "https://mcp.upload-post.com/mcp", auth: "key", template: "ApiKey {key}",
    line: mark("Uploads videos and photos to many apps at once"),
    examples: [mark("Upload this video to YouTube and Instagram"), mark("Did my last upload work everywhere?")],
    reads: mark("Your profiles, uploads and results"), changes: mark("Uploads, plans and publishes posts"),
    needs: mark("An Upload-Post account with your social accounts linked, and an API key"), cost: mark("Free for 10 uploads a month, without TikTok. From $24 a month with TikTok"),
    getKey: "https://app.upload-post.com/", via: mark("Upload-Post gets every file you send through it, and can post to the accounts you linked there."),
    covers: ["Instagram", "TikTok", "YouTube", "LinkedIn", "Facebook", "Threads", "Pinterest", "Bluesky", "Reddit", "X"], words: "twitter social media post video schedule",
    source: "https://docs.upload-post.com/guides/mcp-server-integration", checked: D, // price: upload-post.com/pricing
  },
  {
    id: "postiz", name: "Postiz", category: "social", url: "https://mcp.postiz.com/mcp", auth: "key", logo: "postiz",
    line: mark("Plans posts for your social accounts"),
    examples: [mark("Plan three posts for next week"), mark("Which accounts are linked?")],
    reads: mark("Your linked accounts and planned posts"), changes: mark("Makes and plans posts"),
    needs: mark("A Postiz account with your social accounts linked, and an API key"), cost: mark("From $29 a month, after 7 days free"),
    getKey: "https://docs.postiz.com/public-api/introduction", via: mark("Postiz gets every post you send through it, and can post to the accounts you linked there."),
    covers: ["Instagram", "TikTok", "YouTube", "LinkedIn", "Facebook", "Threads", "Pinterest", "Bluesky", "Mastodon", "X"], words: "twitter social media post schedule",
    source: "https://docs.postiz.com/mcp/introduction", checked: D, // price and channels: postiz.com/pricing
  },
  {
    id: "x", name: "X", category: "social", url: "https://api.x.com/mcp", auth: "key", logo: "x",
    line: mark("Searches and reads public posts"),
    examples: [mark("What are people saying about Astro on X?"), mark("Show the latest posts of @NASA")],
    reads: mark("Public posts and profiles"), changes: "", needs: mark("An X developer app, and its app-only Bearer token"),
    cost: mark("Paid: about $0.005 for every post it reads"), getKey: "https://console.x.com", keyHint: mark("Take the app-only Bearer token. It can read, not post."), words: "twitter tweet",
    source: "https://docs.x.com/tools/mcp", checked: D, // price: docs.x.com/x-api/getting-started/pricing
  },
  pipeworx("youtube", "YouTube", "social", mark("Finds public videos, channels and transcripts"), mark("Public videos, channels, comments and transcripts"), [mark("Find a short video about photosynthesis"), mark("Summarise this YouTube video")]),
  pipeworx("reddit", "Reddit", "social", mark("Searches public posts and subreddits"), mark("Public posts and subreddits"), [mark("What does Reddit say about the M2 Air?"), mark("Top posts in r/webdev this week")]),
  pipeworx("twitch", "Twitch", "social", mark("Shows who is live and what they play"), mark("Public channels, streams and clips"), [mark("Which games are popular on Twitch now?"), mark("Is this streamer live?")]),
  pipeworx("spotify", "Spotify", "social", mark("Looks up songs, artists and albums"), mark("Public songs, artists and albums, not your playlists"), [mark("Which songs are on this album?"), mark("What are the top tracks of this artist?")]),
  pipeworx("bluesky", "Bluesky", "social", mark("Searches public posts and profiles"), mark("Public posts, profiles and followers"), [mark("Search Bluesky for web design tips"), mark("Who does this account follow?")]),
  pipeworx("mastodon", "Mastodon", "social", mark("Searches public posts and trends"), mark("Public posts, accounts and trends"), [mark("What is trending on Mastodon?"), mark("Find posts about Obsidian")]),
  // Work
  {
    id: "zapier", name: "Zapier", category: "work", url: "https://mcp.zapier.com/api/v1/connect", auth: "key", logo: "zapier",
    line: mark("Runs actions in other apps you link there"),
    examples: [mark("Add a row to my leads list"), mark("Send me a message when this is done")],
    reads: mark("What the actions you pick can read"), changes: mark("What the actions you pick can change"),
    needs: mark("A Zapier account, a server made there, and its connection token"), cost: mark("Free for now; some actions use tasks from your Zapier plan"),
    getKey: "https://mcp.zapier.com", keyHint: mark("Pick only the actions your bots need."), via: mark("Zapier handles everything your bot does through it, and holds the logins of the apps you link there."), words: "automation slack notion gmail trello",
    source: "https://docs.zapier.com/mcp/get-started/connect/other", checked: D, // price: docs.zapier.com/mcp/get-started/quickstart
  },
  {
    id: "airtable", name: "Airtable", category: "work", url: "https://mcp.airtable.com/mcp", auth: "key", logo: "airtable",
    line: mark("Works with your bases and tables"),
    examples: [mark("Which clients still need an answer?"), mark("Make a base for my website projects")],
    reads: mark("The bases your token can see"), changes: mark("Adds and changes records and bases"),
    needs: mark("An Airtable account, and a personal access token"), cost: mark("Works with the free plan"),
    getKey: "https://support.airtable.com/docs/creating-personal-access-tokens", keyHint: mark("Give the token only the bases your bots need."), words: "database spreadsheet table",
    source: "https://support.airtable.com/docs/using-the-airtable-mcp-server", checked: D, // price: airtable.com/pricing
  },
  {
    id: "linear", name: "Linear", category: "work", url: "https://mcp.linear.app/mcp", auth: "key", logo: "linear",
    line: mark("Keeps track of your tasks and projects"),
    examples: [mark("What is still open in my project?"), mark("Make an issue for this bug")],
    reads: mark("Your issues, projects and comments"), changes: mark("Makes and changes issues, projects and comments"),
    needs: mark("A Linear account, and a personal API key"), cost: mark("Works with the free plan, up to 250 issues"),
    getKey: "https://linear.app/settings/account/security", keyHint: mark("A read-only key works too."), words: "issues tasks",
    source: "https://linear.app/docs/mcp", checked: D, // price: linear.app/pricing
  },
  {
    id: "stripe", name: "Stripe", category: "work", url: "https://mcp.stripe.com", auth: "key", logo: "stripe",
    line: mark("Reads and manages your payments"),
    examples: [mark("Which invoices are not paid yet?"), mark("How much came in last month?")],
    reads: mark("Customers, payments and invoices"), changes: mark("Makes and changes customers, invoices and refunds"),
    needs: mark("A Stripe account, and an agent API key"), cost: mark("Free to connect; Stripe takes a fee on payments"),
    getKey: "https://dashboard.stripe.com/apikeys", keyHint: mark("Choose “Giving an AI agent access” and allow only what your bots need. Other keys stop working on 11 January 2027."), words: "payments money invoice",
    source: "https://docs.stripe.com/mcp", checked: D, // agent keys: docs.stripe.com/keys
  },
  // Web
  {
    id: "exa", name: "Exa", category: "web", url: "https://mcp.exa.ai/mcp", auth: "optional", header: "x-api-key", template: "{key}",
    line: mark("Searches the web and reads pages"),
    examples: [mark("Find bakeries in Tilburg with a new website"), mark("Read this page and give me the main points")],
    reads: mark("Public web pages"), changes: "", needs: mark("Nothing. A key gives higher limits"), cost: mark("Free with a limit"),
    getKey: "https://dashboard.exa.ai/api-keys", via: mark("Exa sees what your bot searches for."), words: "search google research",
    source: "https://docs.exa.ai/docs/get-started/exa-mcp", checked: D,
  },
  {
    id: "firecrawl", name: "Firecrawl", category: "web", url: "https://mcp.firecrawl.dev/v2/mcp", auth: "optional",
    line: mark("Turns web pages into clean text"),
    examples: [mark("Get all the text from this website"), mark("What does this shop charge for delivery?")],
    reads: mark("Public web pages and files"), changes: "", needs: mark("Nothing. A key gives more tools and higher limits"), cost: mark("Free with a daily limit"),
    getKey: "https://www.firecrawl.dev/app/api-keys", via: mark("Firecrawl sees which pages your bot opens."), words: "scrape crawl website",
    source: "https://docs.firecrawl.dev/mcp-server/keyless", checked: D, // limits: docs.firecrawl.dev/rate-limits
  },
  {
    id: "apify", name: "Apify", category: "web", url: "https://mcp.apify.com", auth: "key",
    line: mark("Runs ready-made tools that collect web data"),
    examples: [mark("Find a tool that reads Google Maps reviews"), mark("Collect the prices on this page")],
    reads: mark("The tools in the Apify store, and your results"), changes: mark("Starts tools, which uses your credit"),
    needs: mark("An Apify account, and an API token"), cost: mark("$5 of use free every month, paid above that"),
    getKey: "https://console.apify.com", via: mark("Apify runs these tools on its own servers and keeps the results in your account."), words: "scrape crawl actor",
    source: "https://docs.apify.com/mcp", checked: D, // price: apify.com/pricing
  },
  // Code
  {
    id: "github", name: "GitHub", category: "code", url: "https://api.githubcopilot.com/mcp/", auth: "key", logo: "github",
    line: mark("Works with your code, issues and pull requests"),
    examples: [mark("What changed in my project this week?"), mark("Make an issue for this bug")],
    reads: mark("The repositories your token can see"), changes: mark("Makes and changes issues, pull requests and files"),
    needs: mark("A GitHub account, and a personal access token"), cost: mark("Free with a GitHub account"),
    getKey: "https://github.com/settings/personal-access-tokens/new", keyHint: mark("Pick only the repositories your bots need."), words: "git repo",
    source: "https://github.com/github/github-mcp-server", checked: D,
  },
  {
    id: "context7", name: "Context7", category: "code", url: "https://mcp.context7.com/mcp", auth: "optional",
    line: mark("Finds current docs for code libraries"),
    examples: [mark("How do I make a form in React 19?"), mark("What changed in Tailwind 4?")],
    reads: mark("Public code documentation"), changes: "", needs: mark("Nothing. A free key gives higher limits"), cost: mark("Free"),
    getKey: "https://context7.com/dashboard?tab=settings", words: "documentation library", source: "https://context7.com/docs/resources/all-clients", checked: D,
  },
  {
    id: "deepwiki", name: "DeepWiki", category: "code", url: "https://mcp.deepwiki.com/mcp", auth: "none",
    line: mark("Explains any public GitHub project"),
    examples: [mark("How does the Astro router work?"), mark("Where does this project keep its settings?")],
    reads: mark("Public GitHub projects"), changes: "", needs: mark("Nothing"), cost: mark("Free"), words: "github repo documentation",
    source: "https://docs.devin.ai/work-with-devin/deepwiki-mcp", checked: D,
  },
  {
    id: "supabase", name: "Supabase", category: "code", url: "https://mcp.supabase.com/mcp", auth: "key", logo: "supabase",
    line: mark("Works with your databases and projects"),
    examples: [mark("Which tables does my project have?"), mark("Why is this query slow?")],
    reads: mark("Your projects, tables and logs"), changes: mark("Runs SQL and changes projects"),
    needs: mark("A Supabase account, and a personal access token"), cost: mark("Works with the free plan"),
    getKey: "https://supabase.com/dashboard/account/tokens", keyHint: mark("Use it on a test project, not on one with real customers."), words: "database sql postgres",
    source: "https://supabase.com/docs/guides/ai-tools/mcp", checked: D,
  },
  {
    id: "neon", name: "Neon", category: "code", url: "https://mcp.neon.tech/mcp", auth: "key", logo: "neon",
    line: mark("Works with your Postgres databases"),
    examples: [mark("Which databases do I have?"), mark("Make a test branch of my database")],
    reads: mark("Your projects and tables"), changes: mark("Runs SQL and changes projects"),
    needs: mark("A Neon account, and an API key"), cost: mark("Works with the free plan"),
    getKey: "https://neon.com/docs/manage/api-keys", words: "database sql postgres", source: "https://neon.com/docs/ai/neon-mcp-server", checked: D,
  },
  {
    id: "huggingface", name: "Hugging Face", category: "code", url: "https://huggingface.co/mcp", auth: "optional", logo: "huggingface",
    line: mark("Finds AI models, datasets and apps"),
    examples: [mark("Find a small model that writes Dutch"), mark("What is in this dataset?")],
    reads: mark("Public models, datasets and apps"), changes: "", needs: mark("Nothing. A token shows your own things too"), cost: mark("Free"),
    getKey: "https://huggingface.co/settings/tokens", keyHint: mark("Make a token that can only read."), words: "ai model dataset",
    source: "https://github.com/huggingface/hf-mcp-server", checked: D,
  },
  {
    id: "astro", name: "Astro docs", category: "code", url: "https://mcp.docs.astro.build/mcp", auth: "none", logo: "astro",
    line: mark("Searches the official Astro docs"),
    examples: [mark("How do I add a blog in Astro?"), mark("What are Astro islands?")],
    reads: mark("The public Astro docs"), changes: "", needs: mark("Nothing"), cost: mark("Free"), words: "documentation website",
    source: "https://docs.astro.build/en/guides/build-with-ai/", checked: D,
  },
  {
    id: "svelte", name: "Svelte docs", category: "code", url: "https://mcp.svelte.dev/mcp", auth: "none", logo: "svelte",
    line: mark("Searches the official Svelte docs and checks code"),
    examples: [mark("How do runes work?"), mark("Check this Svelte component")],
    reads: mark("The public Svelte docs, and code you send"), changes: "", needs: mark("Nothing"), cost: mark("Free"), words: "documentation website",
    source: "https://svelte.dev/docs/ai/remote-setup", checked: D,
  },
  {
    id: "mslearn", name: "Microsoft Learn", category: "code", url: "https://learn.microsoft.com/api/mcp", auth: "none",
    line: mark("Searches the official Microsoft docs"),
    examples: [mark("How do I make a pivot table in Excel?"), mark("Show an example in C#")],
    reads: mark("The public Microsoft docs"), changes: "", needs: mark("Nothing"), cost: mark("Free"), words: "documentation azure windows excel office",
    source: "https://learn.microsoft.com/en-us/training/support/mcp", checked: D,
  },
];

// At most four; the page leaves out what is connected already.
export const RECOMMENDED = ["buffer", "youtube-lookup", "exa", "github"];

// These only offer a sign-in page of their own. Found when searched for, never offered.
export const SIGN_IN_ONLY = ["Notion", "Slack", "Todoist", "Readwise", "Vercel", "Dropbox"];

export const templateOf = (e: Pick<CatalogEntry, "template">) => e.template ?? "Bearer {key}";
export const headerOf = (e: Pick<CatalogEntry, "header">) => e.header ?? "Authorization";
export const catalogEntry = (id?: string) => CATALOG.find((e) => e.id === id);
// Stored addresses went through URL, so ours have to as well.
export const catalogIdOf = (url?: string) => (url ? CATALOG.find((e) => new URL(e.url).href === url)?.id : undefined);

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
const names = (l: string[]) => new Intl.ListFormat(locale(), { type: "conjunction" }).format(l);

/** What a search in the catalog gives: entries, best first, and one honest line about an app that cannot be connected itself. */
export function searchCatalog(query: string, category: Category | "all" = "all"): { entries: CatalogEntry[]; note: string } {
  const q = fold(query);
  const all = CATALOG.filter((e) => category === "all" || e.category === category);
  if (!q) return { entries: all, note: "" };
  const score = (e: CatalogEntry) => {
    const name = fold(e.name);
    const covers = (e.covers ?? []).map(fold);
    if (name === q) return 5;
    if (name.startsWith(q)) return 4;
    // One letter would find every app with an x in it.
    if (covers.some((c) => c === q || (q.length > 2 && c.startsWith(q)))) return 3;
    if (q.length > 1 && name.includes(q)) return 2;
    return q.length > 2 && fold(`${e.line} ${e.words ?? ""} ${e.category}`).split(/\W+/).some((w) => w.startsWith(q)) ? 1 : 0;
  };
  const entries = all.map((e) => ({ e, s: score(e) })).filter((x) => x.s).sort((a, b) => b.s - a.s).map((x) => x.e);
  if (q.length < 3) return { entries, note: "" };
  const signIn = SIGN_IN_ONLY.find((n) => fold(n).startsWith(q));
  if (signIn) return { entries, note: tr("{app} asks for a sign-in that OpenHarness cannot do yet.", { app: signIn }) };
  const app = CATALOG.flatMap((e) => e.covers ?? []).find((c) => fold(c).startsWith(q));
  const through = app ? entries.filter((e) => e.covers?.includes(app)) : [];
  if (!app || !through.length) return { entries, note: "" };
  return { entries, note: tr("{app} has no own connector. {others} can post for you.", { app, others: names(through.map((e) => e.name)) }) };
}

// The connectors that come with the app (CONNECTORS in personal.ts), for the same page.
export interface BuiltinInfo {
  category: Category;
  examples: [string, string];
  words: string;
}
export const BUILTIN: Record<string, BuiltinInfo> = {
  calendar: { category: "work", examples: [mark("What do I have on Friday?"), mark("Plan an hour of homework tomorrow")], words: "google agenda planning events" },
  obsidian: { category: "notes", examples: [mark("What did I write about this project?"), mark("Quiz me on my history notes")], words: "vault notes markdown" },
  drive: { category: "work", examples: [mark("Find the quote for the bakery"), mark("What is in my school folder?")], words: "google files storage" },
  docs: { category: "notes", examples: [mark("Start a report about solar energy"), mark("Make this document shorter")], words: "google documents writing word" },
  sheets: { category: "work", examples: [mark("Add up my costs for this month"), mark("Make a table of these prices")], words: "google spreadsheet table excel" },
  slides: { category: "design", examples: [mark("Make five slides about volcanoes"), mark("Improve the text on these slides")], words: "google presentation powerpoint" },
  canva: { category: "design", examples: [mark("Make a poster for the open day"), mark("Find my last flyer")], words: "poster flyer thumbnail" },
  figma: { category: "design", examples: [mark("What is in this design?"), mark("Which colours does this file use?")], words: "ui wireframe prototype" },
};
export const builtinMatches = (id: string, name: string, query: string) => {
  const q = fold(query);
  return q.length > 0 && (fold(name).split(/\s+/).some((w) => w.startsWith(q)) || fold(name).startsWith(q) || (q.length > 2 && (BUILTIN[id]?.words ?? "").split(" ").some((w) => w.startsWith(q))));
};
/** "yt_video_details" -> "Yt video details" */
export const toolLabel = (t: string) => {
  const words = t.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : t;
};
