<img src="assets/logo-1024.png" width="64" height="64" alt="OpenHarness">

# OpenHarness

> **Status: early UI prototype, running fully locally.**
>
> This is a local fork of [OpenMuse](https://github.com/nickvasilescu/openmuse) by Nick Vasilescu (MIT License, see [`LICENSE-openmuse.txt`](LICENSE-openmuse.txt)). It keeps the companion UI shell and removes all paid/cloud integrations, so it needs no API keys. A local engine is planned for a later step; until then chat replies with a fixed placeholder.
>
> *Independent open-source project. Not affiliated with, endorsed by, or sponsored by Meta Platforms, Inc.*

---

## What it is

A dark-mode Next.js 15 / React 19 / Tailwind CSS v4 frontend shell for a personal AI companion workspace, with a small local server.

- **Screens:** Chat with side chats and inline Approval Cards, Feed, Ideas, Goals, Library (spaces, documents, media), Spaces, Cmd+K search, inspector drawer (tasks, approvals history, identity, SOUL/MEMORY/HEARTBEAT editors), Settings (scheduled tasks and workspace files).
- **Persistence:** local JSON file (`data/openmuse-state.json`) and local Markdown files (`data/workspace/*.md`).
- **Not included:** any model, cloud service, voice or shader. Feed generation returns "no local engine yet".

## Local setup

Requirements: Node.js `>=22.22.3`, pnpm `>=9`.

```bash
pnpm install
pnpm build
pnpm start      # http://127.0.0.1:3000
```

`pnpm dev` runs the dev server. `pnpm test` runs the security tests.

On first run, clean starter Markdown files are copied from `data/workspace.example/` into `data/workspace/`.

### SOUL.md opschonen (Kompas)

Jouw eigen `data/workspace/SOUL.md` wordt nooit overschreven door een update. Wil je hem opschonen:

1. Maak eerst een back-up: `cp data/workspace/SOUL.md ~/Documents/_backups/agent-app/SOUL-$(date +%Y%m%d).md`
2. Vergelijk met het schone voorbeeld: `diff data/workspace/SOUL.md data/workspace.example/SOUL.md`
3. Pas daarna alleen de regels aan die je kwijt wilt, in Kompas via Identiteit → Ziel, of in je editor.

Sneltoetsen: `⌘K` zoeken, `⌘,` instellingen, `⌘G` terug naar de hoofdchat (alleen als je niet in een tekstveld typt), `Escape` sluit een venster of de zijbalk rechts.

## Security model

- **Localhost-only by default:** `pnpm dev`, `pnpm start`, and `scripts/keepalive-server.sh` bind to `127.0.0.1:3000`.
- **CSRF and DNS-rebinding protection:** [`src/middleware.ts`](src/middleware.ts) validates `Host`, blocks `Sec-Fetch-Site: cross-site` and cross-origin mutations, and requires `application/json`.
- **Fail-closed remote auth:** non-localhost hosts are blocked unless `OPENMUSE_ALLOWED_HOSTS` and a strong `OPENMUSE_API_TOKEN` are set (see `.env.example`).
- **Local data hygiene:** `.env.local`, `data/openmuse-state.json` and `data/workspace/*.md` are gitignored and written with `0600` permissions.

See [`SECURITY.md`](SECURITY.md) and [`ASSETS_PROVENANCE.md`](ASSETS_PROVENANCE.md) before hosting or redistributing.

## License

All rights reserved (c) 2026 Ignmax, see [LICENSE](LICENSE). Parts from OpenMuse remain MIT (c) 2026 Nick Vasilescu, see [LICENSE-openmuse.txt](LICENSE-openmuse.txt).
