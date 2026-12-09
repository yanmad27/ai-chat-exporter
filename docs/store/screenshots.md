# Store screenshots

Chrome Web Store needs at least one screenshot, up to five. Do not commit image files to the repo.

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
   1. The demo chat with the extension popup open (Markdown / JSON buttons).
   2. The popup after a successful export (it shows a success message with the message count).
   3. The downloaded Markdown file opened in a text editor.
4. Check dimensions, remove alpha if your tool adds it, and review each image for personal data before uploading.

## Promo tile (optional, 440×280)
Plain background with the icon and the text "AI Chat Exporter". Avoid third-party logos.
