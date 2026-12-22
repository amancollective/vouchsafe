import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, staticFile } from '../server.mjs';
import { NOW } from './helpers.js';

test('sign-in, a questionnaire in and out, the trust page, a request, approval and download', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vouchsafe-'));
  const sent = [];
  const clock = NOW;
  const sender = { email: async (s, m) => { sent.push(m); } };
  const server = await createServer({ env: { VOUCHSAFE_PASSWORD: 'correct horse', VOUCHSAFE_PUBLIC_URL: 'https://trust.acme.example' }, dataDir: dir, log: () => {}, now: () => clock, sender });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const form = typeof body === 'string';
    const res = await fetch(base + p, { method, redirect: 'manual', headers: { 'X-Vouchsafe': '1', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}), ...headers }, body: body ? (form ? body : JSON.stringify(body)) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = text; try { data = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, data, headers: res.headers };
  };
  try {
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'nope' })).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'correct horse' })).status, 200);
    assert.equal((await call('POST', '/api/settings', { company: 'Acme' }, { 'X-Vouchsafe': '' })).status, 403);
    const s = await call('POST', '/api/settings', { company: 'Acme', contactEmail: 'security@acme.example', trust: { on: false, intro: 'Hi.', accessDays: 7 }, mail: { host: 'smtp.acme.example', port: 587, user: 'u', pass: 'secret', from: 'Acme <security@acme.example>' } });
    assert.equal(s.status, 200);
    assert.equal(s.data.mail.pass, true);
    assert.ok(!JSON.stringify(s.data).includes('secret'));
    // A closed trust page.
    assert.equal((await call('GET', '/trust')).status, 404);
    // Library, then a questionnaire from a real Excel file.
    for (const [question, answer] of [['Is customer data encrypted at rest?', 'Yes, with AES-256.'], ['Do you require MFA for all staff?', 'Yes, for every account.']]) {
      assert.equal((await call('POST', '/api/library', { question, answer, topic: 'Security', public: true, publicText: answer })).status, 200);
    }
    const file = fs.readFileSync(new URL('./fixtures/questionnaire.xlsx', import.meta.url)).toString('base64');
    const q = await call('POST', '/api/questionnaires', { buyer: 'Northwind', file: 'questionnaire.xlsx', data: file });
    assert.equal(q.status, 200);
    assert.equal(q.data.total, 6);
    assert.equal(q.data.matched + q.data.check, 2);
    assert.equal((await call('POST', `/api/questionnaires/${q.data.id}/approve`, {})).data.approved, q.data.matched);
    const look = q.data.items.find((i) => i.state === 'check');
    if (look) assert.equal((await call('POST', `/api/questionnaires/${q.data.id}/items/${look.row}`, { approve: true })).status, 200);
    const out = await call('GET', `/api/questionnaires/${q.data.id}/export`);
    assert.match(out.data.name, /answered\.xlsx$/);
    assert.equal(out.data.open, 4);
    // A document on request, and the trust page.
    const doc = await call('POST', '/api/documents', { name: 'SOC 2 report', kind: 'Audit report', access: 'request', file: 'soc2.pdf', data: Buffer.from('%PDF-1.4 fake').toString('base64') });
    assert.equal(doc.status, 200);
    await call('POST', '/api/settings', { trust: { on: true, intro: 'How we keep data safe.', accessDays: 7 } });
    const page = await call('GET', '/trust', null, { 'X-Vouchsafe': '' });
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(page.data, /Yes, with AES-256\./);
    assert.match(page.data, /On request/);
    assert.equal((await call('GET', `/trust/files/${doc.data.id}`)).status, 404, 'not public');
    // A buyer asks.
    const form = new URLSearchParams({ name: 'Elena Park', email: 'elena@northwind.example', company: 'Northwind', docs: doc.data.id, agree: '1' }).toString();
    const asked = await call('POST', '/trust/request', form);
    assert.equal(asked.status, 303);
    const bad = await call('POST', '/trust/request', new URLSearchParams({ name: 'X', email: 'x@y.example', company: 'Y', docs: doc.data.id }).toString());
    assert.equal(bad.status, 400);
    assert.match(bad.data, /confidential/);
    const st = await call('GET', '/api/state');
    const req = st.data.requests.find((r) => r.email === 'elena@northwind.example');
    assert.ok(!('tokenHash' in req));
    await call('POST', `/api/requests/${req.id}`, { approve: true });
    assert.equal(sent.length, 1);
    const link = /https:\/\/trust\.acme\.example(\/trust\/d\/[A-Za-z0-9_-]{32})/.exec(sent[0].text)[1];
    const dl = await call('GET', link, null, { 'X-Vouchsafe': '' });
    assert.equal(dl.status, 200);
    assert.match(dl.data, /SOC 2 report/);
    const f = await fetch(`${base}${link}/${doc.data.id}`);
    assert.equal(f.status, 200);
    assert.match(f.headers.get('content-disposition'), /attachment; filename="soc2\.pdf"/);
    assert.equal(await f.text(), '%PDF-1.4 fake');
    assert.equal((await call('GET', `/trust/d/${'a'.repeat(32)}`)).status, 410);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('static files stay inside site/', () => {
  assert.equal(staticFile('/../server.mjs'), null);
  assert.equal(staticFile('/app/../../package.json'), null);
  assert.ok(staticFile('/trust.css'));
});

test('a wrong VOUCHSAFE_SECRET is refused at start, not later', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vouchsafe-'));
  try {
    const a = await createServer({ env: { VOUCHSAFE_SECRET: 'one-secret-that-is-long-enough-1234' }, dataDir: dir, log: () => {} });
    await a.hc.saveSettings({ mail: { host: 'h', pass: 'p', from: 'a@b.example' } });
    a.store.flush();
    await assert.rejects(createServer({ env: { VOUCHSAFE_SECRET: 'another-secret-that-is-long-enough-99' }, dataDir: dir, log: () => {} }), /VOUCHSAFE_SECRET/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
