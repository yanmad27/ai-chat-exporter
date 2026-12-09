// Uploads a zip to the Chrome Web Store (API v2) and submits it for review.
// Docs: https://developer.chrome.com/docs/webstore/using-api
// Secrets come from env; error text is sanitized and secrets are redacted/masked.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const API = 'https://chromewebstore.googleapis.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REQUIRED = ['CWS_PUBLISHER_ID', 'CWS_EXTENSION_ID', 'CWS_CLIENT_ID', 'CWS_CLIENT_SECRET', 'CWS_REFRESH_TOKEN'];
const TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 180_000;

export function missingSecrets(env) {
  return REQUIRED.filter((k) => !env[k] || !String(env[k]).trim());
}

/** Remove sensitive values, strip CR/LF/% (workflow-command injection), truncate. */
export function sanitize(text, sensitive = []) {
  let s = String(text);
  for (const v of sensitive) if (v) s = s.split(String(v)).join('[redacted]');
  return s.replace(/[\r\n%]/g, ' ').slice(0, 300);
}

class StepError extends Error {}

export async function publishToStore({
  env, zipBytes, expectedVersion, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  pollAttempts = 10, pollDelayMs = 6000, log = console.log,
}) {
  const missing = missingSecrets(env);
  if (missing.length === REQUIRED.length) {
    log('::notice::Chrome Web Store secrets not configured; skipping store upload.');
    return { skipped: true };
  }
  if (missing.length) throw new Error(`Chrome Web Store secrets partially configured; missing: ${missing.join(', ')}`);

  const sensitive = [env.CWS_CLIENT_SECRET, env.CWS_REFRESH_TOKEN, env.CWS_CLIENT_ID];
  const clean = (t) => sanitize(t, sensitive);

  // One request: bounded by timeout, controlled error text only.
  const call = async (step, url, init, timeoutMs = TIMEOUT_MS) => {
    let res;
    try {
      res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new StepError(clean(`${step} failed: request error (${e?.name ?? 'Error'})`));
    }
    let body = {};
    try { body = JSON.parse(await res.text()) ?? {}; } catch { /* non-JSON body */ }
    if (!res.ok) {
      const err = body?.error;
      const parts = [];
      if (typeof err === 'string') parts.push(err);
      else if (err && typeof err === 'object') {
        if (typeof err.status === 'string') parts.push(err.status);
        if (typeof err.message === 'string') parts.push(err.message);
      }
      if (typeof body?.error_description === 'string') parts.push(body.error_description);
      throw new StepError(clean(`${step} failed: HTTP ${res.status}${parts.length ? ` - ${parts.join(': ')}` : ''}`));
    }
    return body;
  };

  const tokenBody = await call('OAuth token exchange', TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.CWS_CLIENT_ID, client_secret: env.CWS_CLIENT_SECRET,
      refresh_token: env.CWS_REFRESH_TOKEN, grant_type: 'refresh_token',
    }).toString(),
  });
  const token = tokenBody.access_token;
  if (typeof token !== 'string' || !token) throw new StepError('OAuth token exchange failed: no access_token in response');
  log(`::add-mask::${token}`);
  sensitive.push(token);

  const item = `publishers/${encodeURIComponent(env.CWS_PUBLISHER_ID)}/items/${encodeURIComponent(env.CWS_EXTENSION_ID)}`;
  const auth = { Authorization: `Bearer ${token}` };
  const fetchStatus = () => call('fetchStatus', `${API}/v2/${item}:fetchStatus`, { method: 'GET', headers: auth });

  log('Uploading package to Chrome Web Store...');
  const bytes = typeof zipBytes === 'function' ? zipBytes() : zipBytes;
  const up = await call('Upload', `${API}/upload/v2/${item}:upload`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/zip' }, body: bytes,
  }, UPLOAD_TIMEOUT_MS);
  let state = up.uploadState;
  for (let i = 0; state === 'IN_PROGRESS'; i++) {
    if (i >= pollAttempts) throw new StepError(`Upload still IN_PROGRESS after ${pollAttempts} status checks`);
    log(`Upload in progress; checking status (${i + 1}/${pollAttempts})...`);
    await sleep(pollDelayMs);
    state = (await fetchStatus()).lastAsyncUploadState;
  }
  if (state !== 'SUCCEEDED') throw new StepError(clean(`Upload ended in state ${state ?? 'unknown'}`));

  log('Submitting for review...');
  // No skipReview: the item always goes through store review.
  const pub = await call('Publish', `${API}/v2/${item}:publish`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}',
  });
  const bad = ['REJECTED', 'CANCELLED', 'ITEM_STATE_UNSPECIFIED'];
  if (typeof pub.state !== 'string' || bad.includes(pub.state)) {
    throw new StepError(clean(`Publish returned unexpected state ${pub.state ?? 'none'}`));
  }
  log(`Submitted; item state: ${clean(pub.state)}`);

  // Best-effort sanity check; never fails the run.
  if (expectedVersion) {
    try {
      const st = await fetchStatus();
      const seen = (st.submittedItemRevisionStatus?.distributionChannels ?? []).map((c) => c.crxVersion).filter(Boolean);
      if (seen.length && !seen.includes(expectedVersion)) {
        log(`::warning::Store reports submitted version ${clean(seen.join(','))}, expected ${clean(expectedVersion)}`);
      }
    } catch (e) { log(`::warning::${clean(e.message)}`); }
  }
  return { skipped: false, state: pub.state };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const zip = process.argv[2];
  const env = process.env;
  const expectedVersion = zip?.match(/-(\d+\.\d+\.\d+[^/]*)\.zip$/)?.[1];
  publishToStore({
    env, expectedVersion,
    zipBytes: () => { if (!zip) throw new Error('usage: cws-publish.mjs <zip>'); return readFileSync(zip); },
  }).catch((e) => {
    console.error(`::error::${sanitize(e.message, [env.CWS_CLIENT_SECRET, env.CWS_REFRESH_TOKEN, env.CWS_CLIENT_ID])}`);
    process.exit(1);
  });
}
