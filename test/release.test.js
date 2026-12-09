// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { missingSecrets, publishToStore, sanitize } from '../scripts/cws-publish.mjs';
import { packageZip } from '../scripts/package.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

describe('version sync', () => {
  const cfg = read('release-please-config.json');
  it('config has manifest extra-file', () => {
    expect(cfg.packages['.']['release-type']).toBe('node');
    expect(cfg.packages['.']['extra-files']).toContainEqual({ type: 'json', path: 'src/manifest.json', jsonpath: '$.version' });
  });
  it('package.json == manifest.json == release-please manifest', () => {
    const v = read('package.json').version;
    expect(read('src/manifest.json').version).toBe(v);
    expect(read('.release-please-manifest.json')['.']).toBe(v);
  });
});

describe('package zip', () => {
  it('contains exactly the dist files, manifest at root', () => {
    const dist = mkdtempSync(join(tmpdir(), 'dist-'));
    mkdirSync(join(dist, 'icons'));
    writeFileSync(join(dist, 'manifest.json'), '{"version":"1.2.3"}');
    writeFileSync(join(dist, 'popup.js'), 'x');
    writeFileSync(join(dist, 'icons', 'a.png'), Buffer.from([0, 1, 2, 255]));
    const out = mkdtempSync(join(tmpdir(), 'rel-'));
    const { zipPath } = packageZip({ distDir: dist, outDir: out });
    expect(zipPath.endsWith('ai-chat-exporter-1.2.3.zip')).toBe(true);
    const names = execFileSync('unzip', ['-Z1', zipPath]).toString().trim().split('\n');
    expect(names).toEqual(['icons/a.png', 'manifest.json', 'popup.js']);
    const ex = mkdtempSync(join(tmpdir(), 'ex-'));
    execFileSync('unzip', ['-q', zipPath, '-d', ex]);
    expect(readFileSync(join(ex, 'icons/a.png'))).toEqual(readFileSync(join(dist, 'icons/a.png')));
    expect(readdirSync(ex).sort()).toEqual(['icons', 'manifest.json', 'popup.js']);
  });
});

const SECRETS = { id: 'client-id-AAAA1111', secret: 'client-secret-BBBB2222', refresh: 'refresh-token-CCCC3333' };
const env = { CWS_PUBLISHER_ID: 'pub1', CWS_EXTENSION_ID: 'ext1', CWS_CLIENT_ID: SECRETS.id, CWS_CLIENT_SECRET: SECRETS.secret, CWS_REFRESH_TOKEN: SECRETS.refresh };
const TOKEN = 'access-token-DDDD4444';
const J = (body, status = 200) => new Response(JSON.stringify(body), { status });
const ITEM = 'publishers/pub1/items/ext1';
const U = {
  token: 'https://oauth2.googleapis.com/token',
  upload: `https://chromewebstore.googleapis.com/upload/v2/${ITEM}:upload`,
  status: `https://chromewebstore.googleapis.com/v2/${ITEM}:fetchStatus`,
  publish: `https://chromewebstore.googleapis.com/v2/${ITEM}:publish`,
};
function mockFetch(routes) {
  return vi.fn(async (url, init) => {
    const h = routes[`${init?.method ?? 'GET'} ${url}`];
    if (!h) throw new Error(`unexpected request ${init?.method} ${url}`);
    return typeof h === 'function' ? h(init) : h;
  });
}
const tokenOk = () => J({ access_token: TOKEN });
const run = (f, extra = {}) => {
  const logs = [];
  const p = publishToStore({ env, zipBytes: Buffer.from('ZIPDATA'), expectedVersion: '1.2.3', fetchImpl: f, sleep: async () => {}, log: (m) => logs.push(m), ...extra });
  return { p, logs };
};
const happy = (over = {}) => mockFetch({
  [`POST ${U.token}`]: tokenOk, [`POST ${U.upload}`]: () => J({ uploadState: 'SUCCEEDED' }),
  [`GET ${U.status}`]: () => J({ submittedItemRevisionStatus: { distributionChannels: [{ crxVersion: '1.2.3' }] } }),
  [`POST ${U.publish}`]: () => J({ state: 'PENDING_REVIEW' }), ...over,
});

describe('cws publish (mocked fetch)', () => {
  it('all secrets absent: notice and skip, no network', async () => {
    const f = vi.fn();
    const { p, logs } = run(f, { env: {} });
    expect((await p).skipped).toBe(true);
    expect(f).not.toHaveBeenCalled();
    expect(logs).toEqual(['::notice::Chrome Web Store secrets not configured; skipping store upload.']);
  });
  it('partial secrets: fails listing names only', async () => {
    const f = vi.fn();
    expect(missingSecrets({ ...env, CWS_REFRESH_TOKEN: ' ' })).toEqual(['CWS_REFRESH_TOKEN']);
    const { p } = run(f, { env: { ...env, CWS_REFRESH_TOKEN: '', CWS_CLIENT_ID: '' } });
    const err = await p.catch((e) => e);
    expect(err.message).toMatch(/missing: CWS_CLIENT_ID, CWS_REFRESH_TOKEN$/);
    expect(err.message).not.toContain(SECRETS.secret);
    expect(f).not.toHaveBeenCalled();
  });
  it('happy path: exact URLs, methods, headers, bodies; review not skipped', async () => {
    const f = happy();
    const { p, logs } = run(f);
    expect(await p).toEqual({ skipped: false, state: 'PENDING_REVIEW' });
    const calls = f.mock.calls.map(([u, i]) => [i.method, u]);
    expect(calls).toEqual([['POST', U.token], ['POST', U.upload], ['POST', U.publish], ['GET', U.status]]);
    const [tok, up, pub] = f.mock.calls.map((c) => c[1]);
    const form = new URLSearchParams(tok.body);
    expect(Object.fromEntries(form)).toEqual({
      client_id: SECRETS.id, client_secret: SECRETS.secret, refresh_token: SECRETS.refresh, grant_type: 'refresh_token',
    });
    expect(tok.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(up.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(up.headers['Content-Type']).toBe('application/zip');
    expect(Buffer.from(up.body).toString()).toBe('ZIPDATA');
    expect(pub.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(pub.body).toBe('{}');
    expect(f.mock.calls.every(([, i]) => i.signal instanceof AbortSignal)).toBe(true);
    expect(logs).toContain(`::add-mask::${TOKEN}`);
    expect(logs).toContain('Submitted; item state: PENDING_REVIEW');
  });
  it('warns (does not fail) on submitted version mismatch or status failure', async () => {
    const mism = happy({ [`GET ${U.status}`]: () => J({ submittedItemRevisionStatus: { distributionChannels: [{ crxVersion: '0.0.1' }] } }) });
    const a = run(mism);
    expect((await a.p).skipped).toBe(false);
    expect(a.logs.some((l) => l.startsWith('::warning::') && l.includes('0.0.1'))).toBe(true);
    const b = run(happy({ [`GET ${U.status}`]: () => J({}, 500) }));
    await b.p;
    expect(b.logs.some((l) => l.startsWith('::warning::'))).toBe(true);
  });
  it('polls through IN_PROGRESS then succeeds', async () => {
    const states = ['IN_PROGRESS', 'SUCCEEDED'];
    const f = happy({
      [`POST ${U.upload}`]: () => J({ uploadState: 'IN_PROGRESS' }),
      [`GET ${U.status}`]: () => J({ lastAsyncUploadState: states.shift() }),
    });
    const { p } = run(f);
    expect((await p).state).toBe('PENDING_REVIEW');
    expect(f.mock.calls.filter(([u]) => u === U.status).length).toBeGreaterThanOrEqual(2);
  });
  it('fails when IN_PROGRESS never ends', async () => {
    const f = happy({ [`POST ${U.upload}`]: () => J({ uploadState: 'IN_PROGRESS' }), [`GET ${U.status}`]: () => J({ lastAsyncUploadState: 'IN_PROGRESS' }) });
    await expect(run(f, { pollAttempts: 2 }).p).rejects.toThrow(/IN_PROGRESS after 2/);
  });
  it('fails on upload HTTP error, FAILED state, publish error, token error', async () => {
    await expect(run(happy({ [`POST ${U.upload}`]: () => J({ error: { status: 'INVALID_ARGUMENT', message: 'version not increased' } }, 400) })).p)
      .rejects.toThrow(/Upload failed: HTTP 400 - INVALID_ARGUMENT: version not increased/);
    await expect(run(happy({ [`POST ${U.upload}`]: () => J({ uploadState: 'FAILED' }) })).p).rejects.toThrow(/FAILED/);
    await expect(run(happy({ [`POST ${U.publish}`]: () => J({ error: { message: 'bad' } }, 403) })).p).rejects.toThrow(/Publish failed: HTTP 403/);
    await expect(run(happy({ [`POST ${U.token}`]: () => J({ error: 'invalid_grant' }, 400) })).p).rejects.toThrow(/token exchange failed: HTTP 400 - invalid_grant/);
  });
  it('network error and timeout produce controlled messages', async () => {
    const f = vi.fn(async () => { throw Object.assign(new Error(`boom ${SECRETS.secret}`), { name: 'TimeoutError' }); });
    const err = await run(f).p.catch((e) => e);
    expect(err.message).toBe('OAuth token exchange failed: request error (TimeoutError)');
  });
  it('never leaks secrets/token from echoing error bodies, in any output', async () => {
    const echo = `${SECRETS.secret} ${SECRETS.refresh} ${SECRETS.id} ${TOKEN}\r\n::error::x 100%`;
    const shapes = [{ error: { status: 'S', message: echo } }, { error: echo }, { error: { nested: echo } }, { error: { message: echo }, error_description: echo }];
    for (const body of shapes) {
      for (const key of [`POST ${U.token}`, `POST ${U.upload}`, `POST ${U.publish}`]) {
        const f = happy({ [key]: () => J(body, 500) });
        const { p, logs } = run(f);
        const err = await p.catch((e) => e);
        const out = [err.message, ...logs.filter((l) => !l.startsWith('::add-mask::'))].join('\n');
        for (const v of [...Object.values(SECRETS),]) expect(out).not.toContain(v);
        if (!key.includes('token')) expect(out).not.toContain(TOKEN);
        expect(err.message).not.toMatch(/[\r\n%]|\[object Object\]/);
        expect(err.message.length).toBeLessThan(400);
      }
    }
  });
  it('sanitize redacts, strips CR/LF/% and truncates', () => {
    const s = sanitize(`a\r\nb%c ${TOKEN} ${'x'.repeat(500)}`, [TOKEN]);
    expect(s).not.toMatch(/[\r\n%]/);
    expect(s).not.toContain(TOKEN);
    expect(s.length).toBe(300);
  });
});
