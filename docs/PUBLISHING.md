# Publishing guide (first time)

## Quick checklist

What you do with your own accounts. Depth for each step is in Parts 1–4 below.

0. ✅ **Done:** Chrome Web Store developer account registered and fee paid.
1. **First upload.** Open https://chrome.google.com/webstore/devconsole → **Add new item** → upload `ai-chat-exporter-0.2.0.zip`, downloaded from https://github.com/yanmad27/ai-chat-exporter/releases/download/ai-chat-exporter-v0.2.0/ai-chat-exporter-0.2.0.zip
2. **Store listing tab.** From [`store/listing.md`](store/listing.md) paste the **Short description** and **Long description** and pick the **Category** (Productivity); language English. Upload `docs/store/screenshots/01…05` (`01-export-light.png` … `05-markdown-output.png`) and `docs/store/promo-440x280.png`. Store icon: `assets/icons/icon-128.png`.
3. **Privacy tab.** From `listing.md` paste **Single purpose**, each entry under **Permission justifications** (activeTab, scripting, Host / remote access), and answer remote code **No** (the **Remote code** entry). Under **Privacy practices tab**, tick Website content, Personal communications and Authentication information, plus the three certifications. Privacy policy URL: `https://github.com/yanmad27/ai-chat-exporter/blob/main/PRIVACY.md`
4. **Submit for review.** Then note the **Extension ID** (32 characters, in the item's URL on the dashboard) and the **Publisher ID** (dashboard → **Publisher → Settings**).
5. **Google Cloud OAuth** (details: Part 2):
   1. Enable the API: https://console.cloud.google.com/apis/library/chromewebstore.googleapis.com
   2. OAuth consent screen: https://console.cloud.google.com/auth/overview (older UI: https://console.cloud.google.com/apis/credentials/consent). Choose **External**, fill app name and emails, then click **Publish app**: in Testing mode refresh tokens expire after 7 days.
   3. Create a client: https://console.cloud.google.com/apis/credentials → **Create credentials → OAuth client ID → Web application**, authorized redirect URI `https://developers.google.com/oauthplayground`.
   4. Refresh token at https://developers.google.com/oauthplayground: gear → **Use your own OAuth credentials** (client ID and secret) → scope `https://www.googleapis.com/auth/chromewebstore` → **Authorize APIs** → **Exchange authorization code for tokens** → copy the refresh token.
6. **Add 5 repository secrets** at https://github.com/yanmad27/ai-chat-exporter/settings/secrets/actions (**New repository secret**):

   | Secret | Source |
   |---|---|
   | `CWS_PUBLISHER_ID` | Step 4, dashboard → Publisher → Settings |
   | `CWS_EXTENSION_ID` | Step 4, item URL / item page |
   | `CWS_CLIENT_ID` | Step 5.3, OAuth client |
   | `CWS_CLIENT_SECRET` | Step 5.3, OAuth client |
   | `CWS_REFRESH_TOKEN` | Step 5.4, OAuth Playground |

After that, every merged release PR uploads and submits to the store automatically.

The "Allow GitHub Actions to create and approve pull requests" repository setting is already enabled; nothing to do.

The Chrome Web Store API cannot create a new item, so the **first** upload is manual. After that, releases are automated. Official reference: https://developer.chrome.com/docs/webstore/using-api (API v2).

Listing text, permission justifications, and privacy answers: [`store/listing.md`](store/listing.md). Screenshots: [`store/screenshots.md`](store/screenshots.md). Privacy policy: [`../PRIVACY.md`](../PRIVACY.md).

## Part 1: Developer account and first manual upload

1. Turn on **2-step verification** on the Google account that will own the extension.
2. Register at https://chrome.google.com/webstore/devconsole and pay the one-time developer registration fee (currently US$5). Accept the developer agreement.
3. Build and zip:
   ```
   npm ci
   npm test
   npm run package
   ```
   This builds `dist/` and writes `release/ai-chat-exporter-<version>.zip` with `manifest.json` at its root. A release zip is also attached to each GitHub release once automation is running.
4. In the Developer Dashboard click **Add new item** and upload the zip.
5. **Store listing** tab: fill in from `docs/store/listing.md` (description, category, language), upload `docs/store/screenshots/*.png` and the small promo tile `docs/store/promo-440x280.png` (see `docs/store/screenshots.md`) and the 128×128 icon.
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
2. Repo → **Settings → Actions → General → Workflow permissions** → **Allow GitHub Actions to create and approve pull requests** (already enabled; release-please needs it to open release PRs with `GITHUB_TOKEN`).

Note: PRs opened with `GITHUB_TOKEN` do not trigger other pull-request workflows. This is fine today because no checks are required. If you later add required status checks, switch release-please to a personal access token or GitHub App token.

## Part 4: Release flow

The workflow is `.github/workflows/release.yml`; it runs on every push to `main`.

1. Use **conventional commits** on `main`: `feat:` bumps the minor version, `fix:` the patch, and `feat!:` / a `BREAKING CHANGE:` footer the major (while 0.x, per release-please config). `docs:`/`chore:` alone do not produce a release. Older commits are not conventional and are ignored (the config starts from a bootstrap commit).
2. release-please keeps a **release PR** open with the version bump and `CHANGELOG.md`. It bumps `package.json` and `src/manifest.json` together. The first release PR should move both from 0.1.0 to **0.2.0**: check its diff before merging.
3. **Merge the release PR** (you do this; nothing merges automatically). The workflow's `publish` job then:
   1. checks out the release tag, runs `npm ci` and `npm test`;
   2. runs `npm run package` (build + `release/ai-chat-exporter-<version>.zip`);
   3. attaches the zip to the GitHub release with `gh release upload --clobber`, so re-running a failed publish job safely replaces the asset;
   4. runs `scripts/cws-publish.mjs`: OAuth refresh-token exchange, API v2 `:upload` (polling `fetchStatus` while the upload is `IN_PROGRESS`, bounded to 10 checks), then `:publish`.
4. **Secrets behavior:**
   - all five absent: a notice is logged, the store step is skipped and the job succeeds (the release and zip still exist; upload the zip manually if you wish);
   - one to four present: the step **fails** and lists the missing secret names (never values);
   - all five present: upload and submit.
5. Publishing is always **with review**: `skipReview` is never set. After `:publish`, the script logs the item state and checks the submitted version; a mismatch with the zip's version only produces a `::warning::`, not a failure. Any HTTP error or bad state fails the job with a sanitized message (secrets and the access token are redacted and masked).
6. If the store step fails, fix the cause (for example an expired token) and **re-run the failed job**. Note the store rejects an upload whose version was not increased, so if the first run already uploaded that version, finish from the Dashboard instead.

## Recommended hardening

The automation did **not** add an `environment:` line to the workflow: referencing a GitHub Environment auto-creates it, which is a repository-settings change that only you should make. To restrict the store credentials, you do the following:

1. **Settings → Environments → New environment** named `chrome-web-store`. Under deployment branches, restrict it to `main`; optionally add required reviewers.
2. Move the five `CWS_*` secrets from repository secrets into that environment's secrets.
3. Add `environment: chrome-web-store` to the `publish` job in `.github/workflows/release.yml` (a small change you commit). Without step 2 first, the store step would see empty secrets and skip.
4. Enable **branch protection** on `main` (require pull requests, restrict who can push), since anything merged to `main` can reach the release workflow. If you add required status checks, see the `GITHUB_TOKEN` note above.

## Verifying

- GitHub: **Actions** tab → the release workflow run → store step log.
- Chrome Web Store: Developer Dashboard → your item → **Status** (Pending review / Published / Rejected, with reviewer notes). Reviews can take from hours to several days.
- Uploads fail if the manifest `version` was not increased; release-please handles this by bumping the version.
- If the store step fails with an auth error, the refresh token has likely expired (see the Testing warning above); re-issue it and update `CWS_REFRESH_TOKEN`.
