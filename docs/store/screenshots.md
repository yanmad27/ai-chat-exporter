# Store screenshots

Chrome Web Store needs at least one screenshot, up to five.

## Ready-made assets (upload as-is)
Committed, correctly sized, no alpha channel:
- `docs/store/screenshots/01-export-light.png` — supported state: conversation title above the three buttons (Export Markdown, Export JSON, Export JSONL) and the hidden-context note
- `docs/store/screenshots/02-success-light.png` — "Exported 4 messages as Markdown" with the three-button popup
- `docs/store/screenshots/03-export-dark.png` — success state with the three-button popup, dark theme
- `docs/store/screenshots/04-unsupported-light.png` — empty state on a non-chat page
- `docs/store/screenshots/05-markdown-output.png` — exported Markdown (schema v1: YAML frontmatter, `<!-- ace:message -->` markers, `## User` / `## Assistant` headings) in a plain editor panel, synthesized demo conversation
- `docs/store/promo-440x280.png` — small promo tile

They show the real built popup (with a mocked `chrome` API) over a generic, synthesized chat UI with harmless demo text. Regenerate with `node tools/store-assets/render.mjs` (needs `npm run build` prerequisites and a local Chromium; macOS `sips` is used to drop alpha).

The sections below are the alternative: capturing screenshots manually from the real extension.

## Sizes
- Screenshots: **1280×800** (preferred) or **640×400**, JPEG or 24-bit PNG (no alpha).
- Small promo tile (optional): **440×280**.
- The 128×128 store icon is `assets/icons/icon-128.png` (also in the package).

## Safety rule
Use only a **synthesized demo conversation** you create for this purpose, in a throwaway or logged-out-of-real-data context. Never capture real conversations, names, emails, or the account menu / email address. Crop or hide anything personal.

## Suggested demo prompt
Start a new chat and send:

> Give me a three-step checklist for watering houseplants, and a short haiku about ferns.

Use the reply as-is. Nothing in it is personal.

## Load the unpacked extension
1. `npm install` (first time), then `npm run build`. This creates `dist/`.
2. Open `chrome://extensions`, enable **Developer mode**.
3. Click **Load unpacked** and select the repo's `dist/` folder. Pin the extension from the puzzle-piece menu.

## Capture
1. Open the demo conversation on chatgpt.com.
2. Page-only images: set the capture area to 1280×800 (DevTools device toolbar at 1280×800, then "Capture screenshot"). DevTools capture does **not** include the extension popup.
   Popup images: use the OS screenshot tool (macOS: Cmd+Shift+4, then Space to capture a window, or drag a region), with the popup open. Resize or crop to 1280×800 or 640×400 afterwards.
3. Shots to take:
   1. **Supported:** the demo chat with the popup open, showing the provider and the conversation title above the Export Markdown / Export JSON / Export JSONL buttons.
   2. **Success:** the popup after exporting, showing "Exported N messages as Markdown".
   3. **Unsupported:** the popup on a non-chat tab (for example a blank new tab with a harmless page), showing "Open a conversation on a supported site to export it" and the supported-sites chip.
   4. Optional, **failure with details:** the plain-language error with **Details** expanded. Only use a synthesized failure; the details contain codes and counts, never chat text.
   5. The downloaded Markdown file opened in a text editor.

   The popup follows the system light/dark setting. Capture in **light** for the main set; add a **dark** variant of one or two shots if you like (switch the OS appearance, reopen the popup).
4. Check dimensions, remove alpha if your tool adds it, and review each image for personal data before uploading.

## Reference previews
`node tools/popup-preview/render.mjs [outDir]` renders every popup state (light and dark) with a mocked `chrome` API into a temporary folder, using a locally installed Chromium. Use them to see what each state should look like, and use `tools/store-assets/render.mjs` for the store images.

## Promo tile (optional, 440×280)
Committed as `docs/store/promo-440x280.png`. Plain background with the icon and the text "AI Chat Exporter". Avoid third-party logos.
