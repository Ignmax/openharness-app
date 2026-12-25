# Asset Provenance & Rights Audit

This document records the provenance of all visual assets shipped in this repository.

> **Disclaimer:** OpenMuse is an independent, unofficial open-source UI exploration inspired by Meta Muse. It is **not** affiliated with, endorsed by, or sponsored by Meta Platforms, Inc. All product names, logos, and brands mentioned as optional integration or model targets are property of their respective owners.

---

## 1. Original / Self-Authored Assets Shipped in This Repository

| Path | Provenance | Status |
| --- | --- | --- |
| `assets/logo-1024.png`, `src/app/icon.png`, `src/app/apple-icon.png`, `src-tauri/icons/*.png`, `src-tauri/icons/icon.icns` | App logo, drawn for OpenHarness. | Original |
| `assets/icon.svg`, `src-tauri/icons/source.svg` | Old logo of OpenMuse, no longer used. | Original |
| `public/assets/design/companion-headshot.svg`, `companion-standing.svg` | Freshly authored minimalist dark-mode orb companion SVGs. | Original |
| `public/assets/design/icon-3d-*.svg`, `icon-space-*.svg` (11 SVGs) | Freshly authored 72×72 dark-mode geometric icon SVGs. | Original |
| `src/components/icons.tsx` | Hand-coded monochrome stroke SVGs and neutral dark-mode semantic badges (`ChannelBridgeIcon`, `ToolkitIconBadge`, `CompanionVibeBadge`, `QrBadge`, etc.). | Original |

### Palettes and pickers from T3 Code

The Default, Rose, Grove, Ocean, Ember and Iris themes in `src/lib/palettes.ts` (ids `mono`, `rose`, `grove`, `ocean`, `ember`, `iris`) come from [T3 Code](https://github.com/pingdotgg/t3code) (`packages/shared/src/themePalettes.ts`; Default and Rose are called "T3 Code" and "T3 Chat" there; Default as `apps/web/src/index.css` paints it). Values were converted to hex and reduced to the roles this app uses: sheet, frame, pop, soft, sel, hover, track, line, input, ink, muted, accent, on, me, meInk, send and sendInk. The info, success, warning and danger text colours are theirs too, in light and dark; text colours are shifted where needed to keep WCAG AA.

The colour maths in `src/lib/color.ts` and the layout and behaviour of `src/components/personal/ColorPicker.tsx` and `ModelPicker.tsx` are adapted from the same project (`color-picker.tsx`, `ThemeColorPicker.tsx`, `ModelPickerContent.tsx`, `ModelPickerSidebar.tsx`).

The approval card and the question panel in `src/components/personal/Ask.tsx` follow the layout and behaviour of `TimelinePendingApprovalRow.tsx` and `ComposerPendingUserInputPanel.tsx`.

The provider logos `openai.svg` (T3 Code, MIT) and `openrouter.svg`, `deepseek.svg`, `gemini.svg` ([Simple Icons](https://github.com/simple-icons/simple-icons), CC0) in `public/assets/logos/` only mark those services; the names and marks belong to their owners.

The connector logos in `public/assets/connectors/` come from [Simple Icons](https://github.com/simple-icons/simple-icons) (CC0) and only mark those services; the names and marks belong to their owners. Connectors without a clean logo there get a neutral letter.

> MIT License. Copyright (c) 2026 T3 Tools Inc.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### Provider catalogue and logos from models.dev

The provider catalogue in `src/lib/provider-catalog.json` and the monochrome provider logos in `public/assets/providers/` come from [models.dev](https://models.dev) and only mark those services; the names and marks belong to their owners.

> MIT License. Copyright (c) 2025 models.dev.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

---

## 2. Excluded Screenshot-Derived & Brand Assets

During early local UI exploration, raster crops from Meta Muse screenshots and inline SVG approximations of third-party logos were used locally. **None of those files or brand-approximating marks are included in this public release:**

- The Meta Muse screenshot raster crops (`nimbus-*.jpg`, `icon-3d-*.png`, `icon-space-*.png`) were excluded and replaced with original SVGs in `public/assets/design/`.
- Third-party brand-approximating SVG badges (`WhatsAppIcon`, Notion `"N"` cube, Google Drive colored triangle, `SpotifyBadge`) and the snowman character badge (`SnowmanBadge`) were replaced with neutral original semantic icons in `src/components/icons.tsx`.
- Plain-text integration and model labels (e.g., `Notion`, `Google Drive`, `Slack`, `WhatsApp`, `Gmail`, `GitHub`, `YouTube`) remain solely as factual nominative references for optional connectors.

---

## 3. Contributor Asset Policy

When contributing artwork, icons, or screenshots to OpenMuse:
- Submit only original assets or assets with a verified MIT-compatible license (include attribution if required).
- Do not commit screenshots, cropped icons, mascots, or proprietary brand marks from third-party products.

## Packages for the bots and motion

- `bot-avatars` 0.2.2, MIT: draws the glossy body in the browser (`src/components/bots/gloss.ts`). Its own face is off; the eyes are ours.
- `motion` 15.0.3, MIT: springs (`src/components/personal/motion.ts`).
