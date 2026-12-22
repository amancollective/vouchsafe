import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { demo } from './helpers.js';
import { readXlsx } from '../src/xlsx.js';
import { words, layout } from '../src/match.js';

const b64 = (buf) => Buffer.from(buf).toString('base64');
const item = (q, ref) => q.items.find((i) => i.ref === ref);

test('the same question in other words maps to the same words', () => {
  assert.deepEqual(words('Is data encrypted when stored?').sort(), ['data', 'encrypt', 'rest']);
  assert.deepEqual(words('Describe your encryption at rest controls').sort(), ['control', 'encrypt', 'rest']);
  assert.ok(words('Do you enforce 2FA?').includes('mfa'));
  assert.ok(words('multi-factor authentication').includes('mfa'));
});

test('a real Excel file: finds the sheet and columns, drafts from the library, leaves gaps', async () => {
  const { v } = await demo();
  const q = await v.importQuestionnaire({ buyer: 'Northwind', file: 'questionnaire.xlsx', data: b64(fs.readFileSync(new URL('./fixtures/questionnaire.xlsx', import.meta.url))) });
  assert.equal(q.file.sheet, 'Security');
  assert.deepEqual([q.layout.qCol, q.layout.aCol, q.layout.refCol], [2, 3, 0]);
  assert.equal(q.items.length, 6);
  assert.equal(item(q, '1.01').state, 'matched');
  assert.match(item(q, '1.01').answer, /AES-256/);
  assert.equal(item(q, '2.01').state, 'matched');
  assert.equal(item(q, '5.01').state, 'gap');
  assert.equal(item(q, '5.01').answer, '');
});

test('an answer due for review is never just drafted', async () => {
  const { v } = await demo();
  const q = await v.importQuestionnaire({ file: 'q.csv', text: 'Question\nDo you run background checks on employees?\n' });
  assert.equal(q.items[0].state, 'check');
  assert.match(q.items[0].why, /due for review/);
});

test('only approved answers go into the file you send back, in the same rows', async () => {
  const { v, q } = await demo();
  const n = v.approveDrafted(q.id, 'Priya');
  assert.ok(n >= 10);
  const gap = q.items.find((i) => i.state === 'gap');
  v.answer(q.id, gap.row, { text: 'No, we don\'t run a bug bounty program. Researchers can report issues to security@larchmont.example.', save: true, topic: 'Testing' });
  const out = v.exportFile(q.id);
  assert.match(out.name, /answered\.xlsx$/);
  const [sheet] = await readXlsx(out.bytes, (d) => zlib.inflateRawSync(d));
  assert.equal(sheet.rows[2][3], 'Vendor response');
  const r = sheet.rows[gap.row];
  assert.match(r[3], /bug bounty/);
  const check = q.items.find((i) => i.state === 'check');
  assert.equal(sheet.rows[check.row][3] ?? '', '');
  assert.ok(v.data.library.some((e) => /bug bounty/.test(e.answer) && e.approvedBy === 'Priya Shah'));
  assert.equal(out.open, q.items.filter((i) => i.state !== 'done').length);
});

test('CSV questionnaires come back as CSV', async () => {
  const { v } = await demo();
  const q = await v.importQuestionnaire({ file: 'short.csv', text: 'Question,Answer\n"Is data encrypted in transit, end to end?",\n' });
  v.approveDrafted(q.id);
  const out = v.exportFile(q.id);
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(out.bytes);
  assert.match(text, /^\uFEFFQuestion,Answer\r\n"Is data encrypted in transit, end to end\?","Yes\. All traffic/);
});

test('a file with no questions is turned away with a plain reason', async () => {
  const { v } = await demo();
  await assert.rejects(v.importQuestionnaire({ file: 'x.csv', text: 'Name,Total\nA,1\nB,2\n' }), /couldn't find a column of questions/);
  await assert.rejects(v.importQuestionnaire({ file: 'x.pdf', data: '' }), /reads \.xlsx and \.csv/);
  assert.equal(layout([['Just a title']]), null);
});

test('Claude only picks among approved answers, and its pick still waits for a person', async () => {
  let seen = null;
  const matcher = async ({ question, candidates }) => { seen = { question, candidates }; return candidates[0].id; };
  const { v } = await demo({ matcher });
  v.settings.claude = { key: await v.seal('k'), model: 'some-model' };
  const q = await v.importQuestionnaire({ file: 'q.csv', text: 'Question\nWhat happens to our files after we cancel?\n' });
  assert.ok(seen.candidates.length >= 1);
  assert.equal(q.items[0].state, 'check');
  assert.match(q.items[0].why, /Claude matched/);
  assert.equal(q.items[0].answer, v.data.library.find((e) => e.id === seen.candidates[0].id).answer);
});

test('trust page shows only what you chose, and documents on request need your yes', async () => {
  const { v, sent, clock } = await demo();
  const t = v.trustView();
  assert.ok(t.topics.length >= 4);
  assert.ok(!JSON.stringify(t).includes('on-call rota'));
  assert.ok(t.documents.every((d) => !('file' in d)));
  const soc2 = v.data.documents[0];
  await assert.rejects(v.requestAccess({ name: 'A', email: 'a@b.example', company: 'B', docs: [soc2.id] }), /confidential/);
  await v.requestAccess({ name: 'Ann Lee', email: 'ann@buyer.example', company: 'Buyer', docs: [soc2.id], agree: true });
  const r = v.data.requests[0];
  assert.equal(r.state, 'new');
  assert.equal(await v.download('a'.repeat(32), soc2.id), null);
  const res = await v.decide(r.id, { approve: true });
  assert.equal(sent.length, 1);
  const token = /\/trust\/d\/([A-Za-z0-9_-]{32})/.exec(sent[0].text)[1];
  assert.equal(res.link, '');
  const f = await v.download(token, soc2.id);
  assert.ok(f.bytes.length > 10);
  assert.equal(await v.download(token, v.data.documents[1].id), null, 'not a document they asked for');
  clock.t += 8 * 864e5;
  assert.equal(await v.download(token, soc2.id), null, 'link expired');
  assert.equal(v.publicFile(soc2.id), null, 'not public');
  assert.ok(v.publicFile(v.data.documents[2].id));
});

test('without mail set up, the link is shown to copy instead', async () => {
  const { v } = await demo();
  v.settings.mail.host = '';
  const r = v.data.requests.find((x) => x.state === 'new');
  const res = await v.decide(r.id, { approve: true });
  assert.match(res.link, /^https:\/\/trust\.example\/trust\/d\/[A-Za-z0-9_-]{32}$/);
  v.revoke(r.id);
  assert.equal(await v.byToken(res.link.split('/').pop()), null);
});

test('library: changing an answer approves it again; answers are due after the review period', async () => {
  const { v, clock } = await demo();
  const e = v.data.library.find((x) => /background/.test(x.question));
  assert.equal(v.due(e), true);
  v.saveEntry({ topic: e.topic, question: e.question, alts: e.alts, answer: 'Yes, for every employee before they start.' }, { id: e.id });
  assert.equal(v.due(e), false);
  assert.equal(e.approvedBy, 'Priya Shah');
  clock.t += 400 * 864e5;
  assert.equal(v.due(e), true);
  assert.throws(() => v.saveEntry({ question: 'Q?', answer: 'A', public: true }), /short version/);
  const r = v.importLibrary('question,answer,topic\nDo you have a bug bounty?,No.,Testing\nAre you GDPR compliant?,Yes.,Compliance\n');
  assert.deepEqual(r, { added: 1, same: 1 });
});
