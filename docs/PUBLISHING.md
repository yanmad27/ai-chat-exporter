# Publishing guide (first time)

The Chrome Web Store API cannot create a new item, so the **first** upload is manual. After that, releases are automated. Official reference: https://developer.chrome.com/docs/webstore/using-api (API v2).

Listing text, permission justifications, and privacy answers: [`store/listing.md`](store/listing.md). Screenshots: [`store/screenshots.md`](store/screenshots.md). Privacy policy: [`../PRIVACY.md`](../PRIVACY.md).

## Part 1: Developer account and first manual upload

1. Turn on **2-step verification** on the Google account that will own the extension.
2. Register at https://chrome.google.com/webstore/devconsole and pay the one-time developer registration fee (currently US$5). Accept the developer agreement.
3. Build and zip:
   ```
   npm ci
   npm test
   npm run build
   cd dist && zip -r ../ai-chat-exporter.zip . && cd ..
   ```
   (The zip must contain `manifest.json` at its root.) A release zip is also attached to each GitHub release once automation is running.
4. In the Developer Dashboard click **Add new item** and upload the zip.
5. **Store listing** tab: fill in from `docs/store/listing.md` (description, category, language), upload screenshots (see `docs/store/screenshots.md`) and the 128×128 icon.
6. **Privacy** tab: enter the single purpose, each permission justification, the data-use answers and certifications, and the privacy policy URL `https://github.com/yanmad27/ai-chat-exporter/blob/main/PRIVACY.md` (all from `listing.md`).
7. Choose distribution (public/unlisted) and **Submit for review**.
8. Note the two IDs:
   - **Extension ID**: 32 characters, shown on the item page and in the item URL. → `CWS_EXTENSION_ID`
   - **Publisher ID**: Dashboard → **Publisher → Settings** (switch to the right publisher if you have several). → `CWS_PUBLISHER_ID`

## Part 2: Google Cloud credentials for the API

1. In https://console.cloud.google.com create or select a project.
2. **APIs & Services → Library** → enable **Chrome Web Store API**.
3. **OAuth consent screen**: choose **External**, set app name, support email, developer contact; skip scopes; add your own Google account as a **test user**.
   - Warning: while the consent screen is in **Testing** status, Google expires refresh tokens after **7 days**. Either click **Publish app** (move to production; an unverified-app warning may appear for your own account, which is acceptable) or accept re-issuing the token each week.
4. **Credentials → Create credentials → OAuth client ID**, type **Web application**, add authorized redirect URI `https://developers.google.com/oauthplayground`. Save the client ID (→ `CWS_CLIENT_ID`) and secret (→ `CWS_CLIENT_SECRET`).
5. Get a refresh token with https://developers.google.com/oauthplayground:
   1. Gear icon → check **Use your own OAuth credentials**, enter the client ID and secret.
   2. In the scope box enter `https://www.googleapis.com/auth/chromewebstore` and click **Authorize APIs**.
   3. Sign in with the account that owns the item, allow access.
   4. Click **Exchange authorization code for tokens**. Copy the **refresh token** (→ `CWS_REFRESH_TOKEN`).

## Part 3: GitHub settings

1. Repo → **Settings → Secrets and variables → Actions → New repository secret**. Add exactly these five:
   - `CWS_PUBLISHER_ID`
   - `CWS_EXTENSION_ID`
   - `CWS_CLIENT_ID`
   - `CWS_CLIENT_SECRET`
   - `CWS_REFRESH_TOKEN`
2. Repo → **Settings → Actions → General → Workflow permissions** → tick **Allow GitHub Actions to create and approve pull requests** and save. release-please needs this to open release PRs with `GITHUB_TOKEN`. (You change this; automation does not.)

Note: PRs opened with `GITHUB_TOKEN` do not trigger other pull-request workflows. This is fine today because no checks are required. If you later add required status checks, switch release-please to a personal access token or GitHub App token.

## Part 4: Release flow

1. Use **conventional commits** on `main`: `feat:` bumps the minor version, `fix:` the patch, and `feat!:` / a `BREAKING CHANGE:` footer the major (while 0.x, per release-please config). `docs:`/`chore:` alone do not produce a release.
2. release-please keeps a **release PR** open with the version bump and changelog.
3. **Merge the release PR.** The workflow then creates the GitHub release, builds `dist/`, zips it and attaches the zip to the release, and, if all five secrets exist, uploads the zip to the Chrome Web Store (API v2 `:upload`) and submits it for review (`:publish`).
4. If any secret is missing, only the store step is skipped, with a log line in the workflow run; the GitHub release and zip are still produced. You can upload that zip manually in the Dashboard.

## Review behavior

Automated publishing uses `skipReview: false`, so every upload goes through Chrome Web Store review before it goes live. The workflow waits out an in-progress upload (`uploadState` `IN_PROGRESS`) before it publishes.

## Verifying

- GitHub: **Actions** tab → the release workflow run → store step log.
- Chrome Web Store: Developer Dashboard → your item → **Status** (Pending review / Published / Rejected, with reviewer notes). Reviews can take from hours to several days.
- Uploads fail if the manifest `version` was not increased; release-please handles this by bumping the version.
- If the store step fails with an auth error, the refresh token has likely expired (see the Testing warning above); re-issue it and update `CWS_REFRESH_TOKEN`.
