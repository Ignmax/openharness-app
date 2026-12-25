<img src="assets/logo-1024.png" width="64" height="64" alt="">

# OpenHarness

A personal chatbot that runs on your Mac. For everyday things: figuring something out, planning your week, finding a file. Not for coding.

**[Look at the website](https://mb-openharness.web.app)** · [What's new](CHANGELOG.md)

> Still in development. There is no ready-made download: you build it yourself.

## What it does

- **Bots:** make your own bots, each with a look, a tone and its own apps.
- **Your computer:** a bot can find and read files for you.
- **Projects:** keep chats and files together, including PDF and Word.
- **Tasks:** let a bot do something at a set time.
- **Memory:** see what your bots remember, and let them forget it.
- **Private chat:** a chat without memory that is deleted when you close it.
- **Connections:** choose for each bot which connected apps it may use.
- **iPhone:** open the same chats in your phone's browser, through Tailscale. Off by default.
- **Languages:** English, Dutch, German, French and Spanish.

## What you need

- A Mac
- Node.js 22.22.3 or newer, with pnpm 9 or newer
- Your own account with an AI provider. By default OpenHarness uses the `claude` command line tool with your Claude subscription.

## Start

```bash
pnpm install
pnpm build
pnpm start      # http://127.0.0.1:3000
```

`pnpm dev` starts the development server and `pnpm test` runs the tests.

`pnpm app` builds the Mac app and puts it in `/Applications`, replacing the version that is there. This also needs Rust.

## Privacy and safety

- Chats, notes and settings are stored on your Mac, in `data/`. Your questions do go to the AI provider you choose.
- The server only listens on `127.0.0.1`. Phone access is a separate switch, and each phone is paired with a code.
- The default mode is Bypass: a bot works on its own, and asks before it pays, deletes or sends something. You can pick a stricter mode for each chat.

Read [SECURITY.md](SECURITY.md) before you open it up beyond your own Mac.

## Built with

Next.js 15, React 19, Tailwind CSS 4 and Tauri 2.

## License

All rights reserved (c) 2026 Ignmax, see [LICENSE](LICENSE). You may look at the code, but not use or copy it without permission.

OpenHarness is based on [OpenMuse](https://github.com/nickvasilescu/openmuse) by Nick Vasilescu. Those parts remain MIT, see [LICENSE-openmuse.txt](LICENSE-openmuse.txt). Other borrowed work is listed in [ASSETS_PROVENANCE.md](ASSETS_PROVENANCE.md). Not affiliated with Meta.
