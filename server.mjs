// Runs Vouchsafe.
//   /app/                        the dashboard: questionnaires, the answer library, the trust page
//   /trust                       your public trust page, where buyers ask for documents
//   /trust/d/<link>              where an approved buyer downloads documents
// Settings:
//   PORT, HOST                   where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   VOUCHSAFE_PASSWORD           the dashboard password (needed when not on your own computer)
//   VOUCHSAFE_SECRET             encrypts your mail password and AI key, and signs sign-ins
//   VOUCHSAFE_PUBLIC_URL         the https address of this server, for links in emails
//   VOUCHSAFE_DATA_DIR           where everything is kept (default ./data)
//   VOUCHSAFE_TRUST_PROXY        set to 1 behind a proxy such as Render's
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fileStore, InputError } from './src/store.js';
import zlib from 'node:zlib';
import { Vouchsafe, dashboard } from './src/core.js';
import { trustPage, closedPage, downloadsPage, expiredPage } from './src/pages.js';
import { claudeMatcher } from './src/claude.js';
import * as send from './src/send.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const PUBLIC_CSP = "default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'trust.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export async function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: f = globalThis.fetch, sender } = {}) {
  const dir = dataDir ?? env.VOUCHSAFE_DATA_DIR ?? path.join(here, 'data');
  const store = await fileStore(dir, { now });
  const password = env.VOUCHSAFE_PASSWORD || '';
  const trustProxy = env.VOUCHSAFE_TRUST_PROXY === '1';
  const secret = loadSecret(env, dir);
  const auth = sessions(secret, { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const publicUrl = String(env.VOUCHSAFE_PUBLIC_URL || '').replace(/\/$/, '');
  let cached = null;
  const matcher = async (x) => {
    const c = hc.settings.claude;
    if (!c.key || !c.model) return null;
    if (!cached || cached.sealed !== c.key || cached.model !== c.model) cached = { sealed: c.key, model: c.model, fn: claudeMatcher({ apiKey: await hc.open(c.key), model: c.model, log: (level, text) => hc.log(level, text) }) };
    return cached.fn(x);
  };
  const hc = await Vouchsafe.create({ store, secret: secret.toString('base64'), now, publicUrl, send: sender ?? { email: send.email }, matcher, inflate: (d) => zlib.inflateRawSync(d, { maxOutputLength: 200e6 }), log: (level, text) => { if (level !== 'ok') log(text); } });
  const sample = store.data.settings.mail.pass ?? store.data.settings.claude.key;
  if (sample) { try { await hc.open(sample); } catch { throw new Error('Vouchsafe can\'t read its saved keys with this VOUCHSAFE_SECRET. Use the secret they were saved with, or enter your mail password and Claude key again.'); } }
  const requestLimit = limiter({ max: 5, windowMs: 60 * 60e3, now });
  const json = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const ses = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (ses?.who === 'owner' && password && ses.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readRaw(req, max) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big.', 413); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  const readJson = async (req, max = 3e6) => { const t = (await readRaw(req, max)).toString('utf8'); try { return JSON.parse(t || '{}'); } catch { throw new InputError("The request isn't valid JSON."); } };
  const readForm = async (req) => Object.fromEntries(new URLSearchParams((await readRaw(req, 20000)).toString('utf8')));

  const html = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': PUBLIC_CSP }); res.end(body); };
  const fileOut = (res, f) => {
    if (!f?.bytes) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
    const type = /\.pdf$/i.test(f.doc.file) ? 'application/pdf' : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${f.doc.file.replace(/[^\w.\- ]/g, '_')}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.end(Buffer.from(f.bytes));
  };
  /** The public trust page, its request form, and download links. */
  async function trust(req, res, url) {
    const route = url.pathname.replace(/\/+$/, '') || '/trust';
    let m;
    if (route === '/trust' && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!hc.settings.trust.on) return html(res, 404, closedPage());
      return html(res, 200, trustPage(hc.trustView(), { note: url.searchParams.get('sent') ? 'Thanks. The team will look at your request and email you a link.' : '' }));
    }
    if (route === '/trust/request' && req.method === 'POST') {
      if (!hc.settings.trust.on) return html(res, 404, closedPage());
      const raw = (await readRaw(req, 20000)).toString('utf8');
      const p = new URLSearchParams(raw);
      if (!requestLimit.take(remoteOf(req))) return html(res, 429, trustPage(hc.trustView(), { error: 'Too many requests from here. Try again in an hour, or email the security team.' }));
      try {
        await hc.requestAccess({ name: p.get('name'), email: p.get('email'), company: p.get('company'), reason: p.get('reason'), docs: p.getAll('docs'), agree: p.get('agree') === '1' });
      } catch (e) {
        if (!(e instanceof InputError)) throw e;
        return html(res, e.status === 404 ? 404 : 400, trustPage(hc.trustView(), { error: e.message }));
      }
      res.writeHead(303, { Location: '/trust?sent=1#request' });
      return res.end();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
    if ((m = /^\/trust\/files\/(doc_[a-z0-9]+)$/.exec(route))) return fileOut(res, hc.publicFile(m[1]));
    if ((m = /^\/trust\/d\/([A-Za-z0-9_-]{32})$/.exec(route))) {
      const r = await hc.byToken(m[1]);
      if (!r) return html(res, 410, expiredPage());
      return html(res, 200, downloadsPage(hc.settings.company, r, r.docs.map((id) => hc.data.documents.find((d) => d.id === id)).filter(Boolean), m[1]));
    }
    if ((m = /^\/trust\/d\/([A-Za-z0-9_-]{32})\/(doc_[a-z0-9]+)$/.exec(route))) {
      const f = await hc.download(m[1], m[2]);
      if (!f) return html(res, 410, expiredPage());
      return fileOut(res, f);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found.');
  }

  async function dash(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-vouchsafe'] !== '1') return json(res, 403, { error: 'Sign in from the dashboard.' });
      if (!loginLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req, 10000);
      if (!password || !sameText(String(b.password ?? ''), password)) return json(res, 401, { error: password ? 'That password isn\'t right.' : 'Set VOUCHSAFE_PASSWORD to sign in from another device.' });
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
    }
    if (route === '/api/logout' && method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return json(res, 401, { error: 'Please sign in.' });
    if (method !== 'GET' && req.headers['x-vouchsafe'] !== '1') return json(res, 403, { error: 'Changes must come from the dashboard.' });
    const body = method === 'GET' ? {} : await readJson(req, 25e6);
    const r = await dashboard(hc, method, route, body);
    if (r) return json(res, r.status, r.data);
    return json(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let m;
    try {
      if (url.pathname === '/health') return json(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await dash(req, res, url);
      if (url.pathname === '/trust' || url.pathname.startsWith('/trust/')) return await trust(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? e.status : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      json(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  server.on('close', () => store.flush());
  Object.assign(server, { store, hc, password });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = await createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Vouchsafe is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No VOUCHSAFE_PASSWORD set, so the dashboard only works from this computer.');
    if (!process.env.VOUCHSAFE_PUBLIC_URL) console.log('  No VOUCHSAFE_PUBLIC_URL set, so links in emails won\'t work.');
  });
  const stop = () => { server.store.flush(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
