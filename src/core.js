// Vouchsafe: one library of approved answers to security questions; questionnaires drafted from
// it (a buyer's spreadsheet in, the same spreadsheet with answers out); and a public trust page
// where buyers read your controls and ask for documents such as your SOC 2 report.
// Also the dashboard's routes, shared by the server and the demo.
// Every drafted answer is one you approved. Vouchsafe never writes an answer of its own: a
// question it can't match is left for a person.
import { newId, newSecret, sealer, sha256Hex } from './crypto.js';
import { InputError } from './store.js';
import { cleanEmail, parseCsv } from './contacts.js';
import { index, rank, layout as findLayout } from './match.js';
import { readXlsx, writeXlsx } from './xlsx.js';

const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const longText = (s, max = 8000) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const DAY = 864e5;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(String(s ?? '')), (c) => c.charCodeAt(0));
export const STATE = { matched: 'Drafted', check: 'Check', gap: 'Needs an answer', done: 'Approved' };
export const ACCESS = { public: 'Anyone can download', request: 'On request', hidden: 'Not on the trust page' };

/** Raw rows of a CSV file (not keyed by header), for questionnaires. */
export function csvRows(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  const sep = (s.split('\n')[0].match(/;/g)?.length ?? 0) > (s.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const csvOut = (rows) => rows.map((r) => r.map((c) => { const v = String(c ?? ''); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(',')).join('\r\n');

export class Vouchsafe {
  constructor({ store, now = () => Date.now(), log = () => {}, publicUrl = '', send = null, matcher = null, inflate = null, demo = false }) {
    Object.assign(this, { store, now, logger: log, publicUrl: publicUrl.replace(/\/$/, ''), sender: send, matcher, inflate, demo });
  }
  static async create(opts) {
    const v = new Vouchsafe(opts);
    v.box = await sealer(opts.secret);
    return v;
  }
  get settings() { return this.store.settings; }
  get data() { return this.store.data; }
  log(level, text) { this.store.log(level, text); this.logger(level, text); }
  async open(sealed) { return sealed ? (await this.box.open(sealed)).v : null; }
  async seal(v) { return this.box.seal({ v }); }
  today() { return new Date(this.now()).toISOString().slice(0, 10); }

  /* ------------------------------------------------------------ settings */
  async saveSettings(b) {
    const s = this.settings;
    if ('company' in b) s.company = clean(b.company, 80) || 'Your company';
    if ('website' in b) { const w = clean(b.website, 200); if (w && !/^https?:\/\/\S+$/.test(w)) throw new InputError('Write your website with https:// at the start.'); s.website = w; }
    if ('contactEmail' in b) { const e = cleanEmail(b.contactEmail); if (e === null) throw new InputError('That security contact email doesn\'t look right.'); s.contactEmail = e; }
    if ('you' in b) s.you = clean(b.you, 80);
    if ('reviewMonths' in b) { const n = Number(b.reviewMonths); if (!(Number.isInteger(n) && n >= 1 && n <= 36)) throw new InputError('Review answers every 1 to 36 months.'); s.reviewMonths = n; }
    if ('matchAt' in b || 'checkAt' in b) {
      const m = Number(b.matchAt ?? s.matchAt), c = Number(b.checkAt ?? s.checkAt);
      if (!(m > 0 && m <= 1 && c > 0 && c < m)) throw new InputError('The "check" level has to be below the "draft" level, and both between 0 and 1.');
      s.matchAt = m; s.checkAt = c;
    }
    if (b.trust) {
      const t = { ...s.trust, ...b.trust };
      const days = Number(t.accessDays);
      if (!(Number.isInteger(days) && days >= 1 && days <= 30)) throw new InputError('Document links can last 1 to 30 days.');
      s.trust = { on: !!t.on, intro: longText(t.intro, 1200), accessDays: days };
    }
    if (b.mail) {
      const m = b.mail, port = Number(m.port ?? s.mail.port);
      if (!(port > 0 && port < 65536)) throw new InputError('That mail port isn\'t right. It\'s usually 587 or 465.');
      if (m.from && !/@/.test(m.from)) throw new InputError('Write the "from" address like: Acme Security <security@acme.com>');
      s.mail = { host: clean(m.host ?? s.mail.host, 200), port, user: clean(m.user ?? s.mail.user, 200), from: clean(m.from ?? s.mail.from, 200), pass: m.pass ? await this.seal(String(m.pass)) : m.pass === '' ? null : s.mail.pass };
    }
    if (b.claude) {
      const c = b.claude;
      const model = clean(c.model ?? s.claude.model, 80);
      if (model && !/^[a-z0-9][a-z0-9.\-]*$/i.test(model)) throw new InputError('Write the model\'s ID exactly as Anthropic lists it.');
      const key = c.key ? await this.seal(String(c.key).trim()) : c.key === '' ? null : s.claude.key;
      if (key && !model) throw new InputError('Choose which Claude model to use. Anthropic lists the model IDs in its documentation.');
      s.claude = { key, model };
    }
    this.store.save();
    return this.settingsView();
  }
  settingsView() {
    const s = this.settings;
    return { ...s, mail: { ...s.mail, pass: !!s.mail.pass }, claude: { model: s.claude.model, key: !!s.claude.key }, trustUrl: this.publicUrl ? `${this.publicUrl}/trust` : '' };
  }

  /* -------------------------------------------------------------- library */
  due(e) {
    if (!e.approvedAt) return true;
    const months = e.reviewMonths ?? this.settings.reviewMonths;
    const d = new Date(e.approvedAt);
    d.setUTCMonth(d.getUTCMonth() + months);
    return d.getTime() <= this.now();
  }
  entryView(e) { return { ...e, due: this.due(e), used: this.data.questionnaires.reduce((n, q) => n + q.items.filter((i) => i.entryId === e.id && i.state === 'done').length, 0) }; }
  saveEntry(b, { id } = {}) {
    const question = longText(b.question, 600);
    const answer = longText(b.answer, 4000);
    if (!question) throw new InputError('Write the question this answer is for.');
    if (!answer) throw new InputError('Write the answer.');
    const alts = (Array.isArray(b.alts) ? b.alts : String(b.alts ?? '').split('\n')).map((x) => longText(x, 600)).filter(Boolean).slice(0, 30);
    const reviewMonths = b.reviewMonths === '' || b.reviewMonths == null ? null : Number(b.reviewMonths);
    if (reviewMonths !== null && !(Number.isInteger(reviewMonths) && reviewMonths >= 1 && reviewMonths <= 36)) throw new InputError('Review it every 1 to 36 months, or leave that empty to use your usual setting.');
    const fields = {
      topic: clean(b.topic, 60) || 'General', question, alts, answer,
      notes: longText(b.notes, 2000), evidence: clean(b.evidence, 200), owner: clean(b.owner, 80), reviewMonths,
      public: !!b.public, publicText: longText(b.publicText, 600),
    };
    if (fields.public && !fields.publicText) throw new InputError('Write the short version for your trust page, or untick "Show on the trust page".');
    const who = clean(b.approvedBy, 80) || this.settings.you || 'You';
    if (id) {
      const e = this.store.entry(id);
      const changed = e.answer !== answer;
      Object.assign(e, fields);
      if (changed || b.approve) Object.assign(e, { approvedBy: who, approvedAt: this.store.iso() });
      this.store.save();
      return e;
    }
    const e = { id: newId('ans_'), ...fields, approvedBy: who, approvedAt: this.store.iso(), createdAt: this.store.iso() };
    this.data.library.push(e);
    this.store.save();
    return e;
  }
  /** Marks an answer as checked and still right, without changing it. */
  reapprove(id, by) { const e = this.store.entry(id); Object.assign(e, { approvedBy: clean(by, 80) || this.settings.you || 'You', approvedAt: this.store.iso() }); this.store.save(); return e; }
  deleteEntry(id) {
    const e = this.store.entry(id);
    this.data.library = this.data.library.filter((x) => x !== e);
    for (const q of this.data.questionnaires) for (const it of q.items) if (it.entryId === id && it.state !== 'done') Object.assign(it, { entryId: null, answer: '', state: 'gap', score: 0 });
    this.store.save();
  }
  /** Adds answers from a CSV with columns question, answer and optionally topic, other wordings, owner. */
  importLibrary(text) {
    const rows = parseCsv(text);
    if (!rows.length) throw new InputError('That file has no rows. It needs a header row with "question" and "answer".');
    if (!('question' in rows[0]) || !('answer' in rows[0])) throw new InputError('The file needs columns named "question" and "answer".');
    let added = 0, same = 0;
    const seen = new Set(this.data.library.map((e) => e.question.toLowerCase()));
    for (const r of rows.slice(0, 2000)) {
      if (!r.question || !r.answer) continue;
      if (seen.has(r.question.toLowerCase())) { same++; continue; }
      this.saveEntry({ question: r.question, answer: r.answer, topic: r.topic || r.category || r.area, alts: (r.other_wordings || r.alts || '').split('|'), owner: r.owner, evidence: r.evidence });
      seen.add(r.question.toLowerCase());
      added++;
    }
    this.log('ok', `Added ${added} answers to the library from a file${same ? ` (${same} were already there)` : ''}.`);
    return { added, same };
  }

  /* -------------------------------------------------------- questionnaires */
  /**
   * Reads a buyer's questionnaire (.xlsx or .csv, as base64 or text), finds the questions and
   * drafts each answer from the library.
   */
  async importQuestionnaire({ name, buyer, due, file, data, text, sheet }) {
    const fname = clean(file, 200) || 'questionnaire.xlsx';
    let sheets;
    if (/\.xlsx$/i.test(fname)) {
      const inflate = this.inflate ?? (() => { throw new Error('This copy of Vouchsafe can\'t open compressed .xlsx files.'); });
      try { sheets = await readXlsx(unb64(data), inflate); } catch (e) { throw new InputError(e.message); }
    } else if (/\.(csv|tsv|txt)$/i.test(fname)) sheets = [{ name: fname.replace(/\.\w+$/, ''), rows: csvRows(text ?? new TextDecoder().decode(unb64(data))) }];
    else throw new InputError('Vouchsafe reads .xlsx and .csv files. Save the questionnaire as one of those. For a web portal, copy its questions into a spreadsheet.');
    const found = sheets.map((s, i) => ({ i, s, l: findLayout(s.rows) })).filter((x) => x.l);
    if (!found.length) throw new InputError('Vouchsafe couldn\'t find a column of questions in that file. It looks for a header such as "Question", or a column where most cells are questions.');
    const pick = sheet != null ? found.find((x) => x.s.name === sheet) : found.sort((a, b) => b.s.rows.length - a.s.rows.length)[0];
    if (!pick) throw new InputError('That sheet doesn\'t have questions in it.');
    const { s, l } = pick;
    const items = [];
    s.rows.forEach((r, i) => {
      if (i <= l.head) return;
      const q = longText(r?.[l.qCol], 1500);
      if (!q || q.length < 6) return;
      const existing = longText(r?.[l.aCol], 4000);
      items.push({ row: i, ref: clean(r?.[l.refCol], 20), text: q, entryId: null, score: 0, answer: '', state: 'gap', theirs: existing || '', by: '', at: null, why: '' });
    });
    if (!items.length) throw new InputError('Vouchsafe found the questions column but no questions under it.');
    const qn = {
      id: newId('q_'), name: clean(name, 120) || `${clean(buyer, 80) || 'Buyer'} questionnaire`, buyer: clean(buyer, 80),
      due: DATE.test(due ?? '') ? due : '', file: { name: fname, kind: /\.xlsx$/i.test(fname) ? 'xlsx' : 'csv', sheet: s.name, sheets: sheets.map((x) => x.name) },
      layout: l, rows: s.rows, items, createdAt: this.store.iso(), sentAt: null,
    };
    this.data.questionnaires.unshift(qn);
    await this.draft(qn);
    this.log('ok', `Read ${items.length} questions from "${fname}" and drafted ${items.filter((x) => x.state === 'matched').length} from the library.`);
    return qn;
  }
  /** Drafts every question that isn't approved yet. */
  async draft(qn) {
    const ix = index(this.data.library);
    const s = this.settings;
    const byId = new Map(this.data.library.map((e) => [e.id, e]));
    for (const it of qn.items) {
      if (it.state === 'done') continue;
      const ranked = rank(ix, it.text);
      const top = ranked[0];
      Object.assign(it, { entryId: null, score: top?.score ?? 0, answer: '', state: 'gap', why: '', candidates: ranked.filter((r) => r.score >= 0.12).map((r) => r.id) });
      if (top && top.score >= s.checkAt) {
        const e = byId.get(top.id);
        Object.assign(it, { entryId: e.id, answer: e.answer, state: top.score >= s.matchAt ? 'matched' : 'check', why: top.score >= s.matchAt ? '' : 'The wording is only partly the same. Check it\'s the right answer.' });
        const close = ranked[1];
        if (it.state === 'matched' && close && top.score - close.score < 0.05 && close.score >= s.matchAt) { it.state = 'check'; it.why = 'Two answers fit about as well. Check it\'s the right one.'; }
        if (this.due(e)) { it.state = 'check'; it.why = `This answer was last approved ${e.approvedAt ? e.approvedAt.slice(0, 10) : 'never'} and is due for review.`; }
      }
    }
    if (this.matcher && this.settings.claude.key) {
      const open = qn.items.filter((it) => (it.state === 'gap' || it.state === 'check') && it.candidates?.length);
      for (const it of open.slice(0, 200)) {
        const picked = await this.matcher({ question: it.text, candidates: it.candidates.map((id) => byId.get(id)).filter(Boolean).map((e) => ({ id: e.id, question: e.question, answer: e.answer })) });
        if (picked && byId.has(picked) && !this.due(byId.get(picked))) {
          const e = byId.get(picked);
          Object.assign(it, { entryId: e.id, answer: e.answer, state: 'check', why: 'Claude matched this one. Check it\'s the right answer.' });
        }
      }
    }
    this.store.save();
    return qn;
  }
  qView(qn, { full = false } = {}) {
    const count = (st) => qn.items.filter((i) => i.state === st).length;
    const base = { id: qn.id, name: qn.name, buyer: qn.buyer, due: qn.due, file: qn.file, createdAt: qn.createdAt, sentAt: qn.sentAt, total: qn.items.length, matched: count('matched'), check: count('check'), gap: count('gap'), done: count('done') };
    if (!full) return base;
    const byId = new Map(this.data.library.map((e) => [e.id, e]));
    return { ...base, items: qn.items.map((it) => ({ ...it, entry: it.entryId && byId.get(it.entryId) ? { id: it.entryId, question: byId.get(it.entryId).question, topic: byId.get(it.entryId).topic } : null, candidates: undefined })) };
  }
  item(qn, row) { const it = qn.items.find((x) => x.row === Number(row)); if (!it) throw new InputError('That question isn\'t in this questionnaire.', 404); return it; }
  /** A person's decision on one question: approve the draft, choose another answer, or write one. */
  answer(qid, row, b) {
    const qn = this.store.questionnaire(qid);
    const it = this.item(qn, row);
    const who = clean(b.by, 80) || this.settings.you || 'You';
    if (b.entryId) {
      const e = this.store.entry(b.entryId);
      Object.assign(it, { entryId: e.id, answer: e.answer, state: 'done', by: who, at: this.store.iso(), why: '' });
    } else if ('text' in b) {
      const text = longText(b.text, 4000);
      if (!text) throw new InputError('Write an answer, or choose one from the library.');
      let entryId = it.entryId && this.data.library.some((e) => e.id === it.entryId && e.answer === text) ? it.entryId : null;
      if (b.save) {
        const e = this.saveEntry({ question: it.text, answer: text, topic: b.topic, approvedBy: who });
        entryId = e.id;
      }
      Object.assign(it, { entryId, answer: text, state: 'done', by: who, at: this.store.iso(), why: '' });
    } else if (b.approve) {
      if (!it.answer) throw new InputError('There\'s no draft to approve yet. Write an answer or choose one.');
      Object.assign(it, { state: 'done', by: who, at: this.store.iso(), why: '' });
    } else if (b.reopen) {
      it.state = it.answer ? 'check' : 'gap';
    } else throw new InputError('Nothing to change.');
    this.store.save();
    return it;
  }
  /** Approves every draft that matched well. Ones to check and gaps stay for a person. */
  approveDrafted(qid, by) {
    const qn = this.store.questionnaire(qid);
    const who = clean(by, 80) || this.settings.you || 'You';
    let n = 0;
    for (const it of qn.items) if (it.state === 'matched') { Object.assign(it, { state: 'done', by: who, at: this.store.iso() }); n++; }
    this.store.save();
    return n;
  }
  /** The questionnaire with your answers filled in, in the format it came in. Only approved answers go in. */
  exportFile(qid) {
    const qn = this.store.questionnaire(qid);
    const rows = qn.rows.map((r) => [...(r ?? [])]);
    const col = qn.layout.aCol;
    for (const it of qn.items) {
      if (it.state !== 'done') continue;
      const r = rows[it.row];
      while (r.length < col) r.push('');
      r[col] = it.answer;
    }
    if (qn.layout.head >= 0 && rows[qn.layout.head] && !String(rows[qn.layout.head][col] ?? '').trim()) rows[qn.layout.head][col] = 'Answer';
    const base = qn.file.name.replace(/\.\w+$/, '');
    const open = qn.items.filter((i) => i.state !== 'done').length;
    if (qn.file.kind === 'csv') return { name: `${base} - answered.csv`, type: 'text/csv', bytes: new TextEncoder().encode(`\uFEFF${csvOut(rows)}`), open };
    const width = Math.max(...rows.map((r) => r.length));
    const widths = Array.from({ length: width }, (_, c) => (c === qn.layout.qCol || c === col ? 60 : 14));
    return { name: `${base} - answered.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: writeXlsx([{ name: qn.file.sheet, rows, widths, header: false }]), open };
  }
  markSent(qid) { const qn = this.store.questionnaire(qid); qn.sentAt = qn.sentAt ? null : this.store.iso(); this.store.save(); return qn; }
  deleteQuestionnaire(qid) { const qn = this.store.questionnaire(qid); this.data.questionnaires = this.data.questionnaires.filter((x) => x !== qn); this.store.save(); }

  /* ---------------------------------------------------- trust page: documents */
  addDocument({ name, kind, access = 'request', file, data, updated }) {
    const bytes = unb64(data);
    if (!bytes.length) throw new InputError('Choose a file to upload.');
    if (bytes.length > 15e6) throw new InputError('That file is over 15 MB.');
    if (!(access in ACCESS)) throw new InputError('Choose who can see it.');
    const fname = clean(file, 160).replace(/[\\/:*?"<>|]/g, '_') || 'document.pdf';
    const d = { id: newId('doc_'), name: clean(name, 120) || fname, kind: clean(kind, 60), access, file: fname, size: bytes.length, updated: DATE.test(updated ?? '') ? updated : this.today(), addedAt: this.store.iso() };
    this.store.putFile(d.id, bytes);
    this.data.documents.push(d);
    this.store.save();
    return d;
  }
  saveDocument(id, b) {
    const d = this.store.document(id);
    if ('name' in b) d.name = clean(b.name, 120) || d.name;
    if ('kind' in b) d.kind = clean(b.kind, 60);
    if ('access' in b) { if (!(b.access in ACCESS)) throw new InputError('Choose who can see it.'); d.access = b.access; }
    if ('updated' in b && DATE.test(b.updated)) d.updated = b.updated;
    this.store.save();
    return d;
  }
  deleteDocument(id) { const d = this.store.document(id); this.data.documents = this.data.documents.filter((x) => x !== d); this.store.dropFile(d.id); this.store.save(); }
  saveSubprocessors(list) {
    if (!Array.isArray(list)) throw new InputError('Send a list.');
    this.data.subprocessors = list.slice(0, 100).map((s) => ({ id: s.id || newId('sub_'), name: clean(s.name, 80), purpose: clean(s.purpose, 160), location: clean(s.location, 60) })).filter((s) => s.name);
    this.store.save();
    return this.data.subprocessors;
  }

  /** What the public trust page shows. Nothing here is private. */
  trustView() {
    const s = this.settings;
    const topics = new Map();
    for (const e of this.data.library.filter((x) => x.public && x.publicText)) {
      if (!topics.has(e.topic)) topics.set(e.topic, []);
      topics.get(e.topic).push({ title: e.question.replace(/\?$/, ''), text: e.publicText });
    }
    return {
      on: s.trust.on, company: s.company, website: s.website, contactEmail: s.contactEmail, intro: s.trust.intro,
      topics: [...topics].map(([name, items]) => ({ name, items })),
      documents: this.data.documents.filter((d) => d.access !== 'hidden').map((d) => ({ id: d.id, name: d.name, kind: d.kind, access: d.access, updated: d.updated })),
      subprocessors: this.data.subprocessors,
    };
  }

  /* ------------------------------------------------ trust page: access requests */
  /** Someone on the trust page asks for documents that are "on request". */
  async requestAccess(b) {
    if (!this.settings.trust.on) throw new InputError('This trust page is closed.', 404);
    const email = cleanEmail(b.email);
    if (!email) throw new InputError('Write your work email.');
    const name = clean(b.name, 80), company = clean(b.company, 120);
    if (!name || !company) throw new InputError('Write your name and company.');
    if (!b.agree) throw new InputError('Tick the box to agree to keep the documents confidential.');
    const wanted = (Array.isArray(b.docs) ? b.docs : []).filter((id) => this.data.documents.some((d) => d.id === id && d.access === 'request'));
    if (!wanted.length) throw new InputError('Choose at least one document.');
    const open = this.data.requests.filter((r) => r.email === email && r.state === 'new').length;
    if (open >= 3) throw new InputError('You already have requests waiting. The team will reply soon.', 429);
    const r = { id: newId('req_'), name, email, company, reason: longText(b.reason, 600), docs: wanted, at: this.store.iso(), state: 'new', decidedAt: null, by: '', tokenHash: null, expires: null, downloads: 0 };
    this.data.requests.unshift(r);
    if (this.data.requests.length > 2000) this.data.requests.length = 2000;
    this.store.save();
    this.log('ok', `${name} at ${company} asked for ${wanted.length} document${wanted.length === 1 ? '' : 's'}.`);
    return { ok: true };
  }
  /** You approve a request: the person gets an email with a link that works for a few days. */
  async decide(id, { approve, by }) {
    const r = this.store.request(id);
    if (r.state !== 'new' && approve) throw new InputError('That request was already answered.');
    r.state = approve ? 'approved' : 'declined';
    r.by = clean(by, 80) || this.settings.you || 'You';
    r.decidedAt = this.store.iso();
    let link = '';
    if (approve) {
      const token = newSecret(24);
      r.tokenHash = await sha256Hex(token);
      r.expires = new Date(this.now() + this.settings.trust.accessDays * DAY).toISOString();
      link = `${this.publicUrl}/trust/d/${token}`;
      const sent = await this.mail(r.email, `Documents from ${this.settings.company}`, [
        `Hi ${r.name.split(' ')[0]},`, '',
        `Here are the ${this.settings.company} documents you asked for:`, '',
        ...r.docs.map((d) => this.data.documents.find((x) => x.id === d)?.name).filter(Boolean).map((n) => `- ${n}`), '',
        link, '',
        `The link works until ${r.expires.slice(0, 10)}. Please keep the documents confidential, as you agreed.`, '',
        this.settings.company,
      ].join('\n'));
      if (!sent) r.copyLink = link;
      this.log('ok', `Approved ${r.name}'s request${sent ? ' and emailed the link' : '. Mail isn\'t set up, so copy the link to them'}.`);
    }
    this.store.save();
    return { ...r, link: r.copyLink ?? '' };
  }
  revoke(id) { const r = this.store.request(id); Object.assign(r, { state: 'revoked', tokenHash: null, copyLink: undefined }); this.store.save(); return r; }
  /** The request a download link belongs to, if it still works. */
  async byToken(token) {
    if (!/^[A-Za-z0-9_-]{32}$/.test(String(token ?? ''))) return null;
    const h = await sha256Hex(token);
    const r = this.data.requests.find((x) => x.tokenHash === h && x.state === 'approved');
    if (!r || Date.parse(r.expires) <= this.now()) return null;
    return r;
  }
  async download(token, docId) {
    const r = await this.byToken(token);
    if (!r || !r.docs.includes(docId)) return null;
    const d = this.data.documents.find((x) => x.id === docId);
    if (!d) return null;
    r.downloads++;
    this.store.save();
    return { doc: d, bytes: this.store.getFile(d.id) };
  }
  publicFile(docId) {
    const d = this.data.documents.find((x) => x.id === docId && x.access === 'public');
    return d && this.settings.trust.on ? { doc: d, bytes: this.store.getFile(d.id) } : null;
  }
  async mail(to, subject, text) {
    const m = this.settings.mail;
    if (this.demo) { this.log('ok', `(Demo) Would email ${to}: ${subject}`); return true; }
    if (!m.host || !m.from || !this.sender) return false;
    try {
      await this.sender.email({ host: m.host, port: m.port, user: m.user, pass: await this.open(m.pass) }, { from: m.from, to, subject, text, id: newId('m_') });
      return true;
    } catch (e) { this.log('warn', `Couldn't email ${to}: ${e.message}`); return false; }
  }

  /* --------------------------------------------------------------- overview */
  state() {
    const lib = this.data.library;
    return {
      settings: this.settingsView(),
      library: lib.map((e) => this.entryView(e)),
      questionnaires: this.data.questionnaires.map((q) => this.qView(q)),
      documents: this.data.documents,
      subprocessors: this.data.subprocessors,
      requests: this.data.requests.slice(0, 300).map(({ tokenHash, ...r }) => r),
      counts: { answers: lib.length, due: lib.filter((e) => this.due(e)).length, open: this.data.questionnaires.filter((q) => !q.sentAt).length, requests: this.data.requests.filter((r) => r.state === 'new').length },
      logs: this.data.logs.slice(0, 200),
      today: this.today(),
    };
  }
}

/** The dashboard's routes, shared by the server and the demo. */
export async function dashboard(v, method, path, b = {}) {
  const ok = (data) => ({ status: 200, data });
  let m;
  if (method === 'GET' && path === '/api/state') return ok(v.state());
  if (method === 'POST' && path === '/api/settings') return ok(await v.saveSettings(b));
  if (method === 'POST' && path === '/api/library') return ok(v.saveEntry(b));
  if (method === 'POST' && path === '/api/library/import') return ok(v.importLibrary(b.text));
  if ((m = /^\/api\/library\/(ans_\w+)$/.exec(path))) {
    if (method === 'POST') return ok(v.saveEntry(b, { id: m[1] }));
    if (method === 'DELETE') { v.deleteEntry(m[1]); return ok({ ok: true }); }
  }
  if (method === 'POST' && (m = /^\/api\/library\/(ans_\w+)\/reapprove$/.exec(path))) return ok(v.reapprove(m[1], b.by));
  if (method === 'POST' && path === '/api/questionnaires') return ok(v.qView(await v.importQuestionnaire(b), { full: true }));
  if ((m = /^\/api\/questionnaires\/(q_\w+)$/.exec(path))) {
    if (method === 'GET') return ok(v.qView(v.store.questionnaire(m[1]), { full: true }));
    if (method === 'POST') { const q = v.store.questionnaire(m[1]); if ('name' in b) q.name = clean(b.name, 120) || q.name; if ('buyer' in b) q.buyer = clean(b.buyer, 80); if ('due' in b) q.due = DATE.test(b.due) ? b.due : ''; v.store.save(); return ok(v.qView(q, { full: true })); }
    if (method === 'DELETE') { v.deleteQuestionnaire(m[1]); return ok({ ok: true }); }
  }
  if (method === 'POST' && (m = /^\/api\/questionnaires\/(q_\w+)\/redraft$/.exec(path))) return ok(v.qView(await v.draft(v.store.questionnaire(m[1])), { full: true }));
  if (method === 'POST' && (m = /^\/api\/questionnaires\/(q_\w+)\/approve$/.exec(path))) { const n = v.approveDrafted(m[1], b.by); return ok({ approved: n, q: v.qView(v.store.questionnaire(m[1]), { full: true }) }); }
  if (method === 'POST' && (m = /^\/api\/questionnaires\/(q_\w+)\/sent$/.exec(path))) return ok(v.qView(v.markSent(m[1])));
  if (method === 'POST' && (m = /^\/api\/questionnaires\/(q_\w+)\/items\/(\d+)$/.exec(path))) { v.answer(m[1], m[2], b); return ok(v.qView(v.store.questionnaire(m[1]), { full: true })); }
  if (method === 'GET' && (m = /^\/api\/questionnaires\/(q_\w+)\/export$/.exec(path))) { const f = v.exportFile(m[1]); return ok({ name: f.name, type: f.type, data: b64(f.bytes), open: f.open }); }
  if (method === 'POST' && path === '/api/documents') return ok(v.addDocument(b));
  if ((m = /^\/api\/documents\/(doc_\w+)$/.exec(path))) {
    if (method === 'POST') return ok(v.saveDocument(m[1], b));
    if (method === 'DELETE') { v.deleteDocument(m[1]); return ok({ ok: true }); }
  }
  if (method === 'POST' && path === '/api/subprocessors') return ok(v.saveSubprocessors(b.list));
  if (method === 'GET' && path === '/api/trust') return ok(v.trustView());
  if (method === 'POST' && (m = /^\/api\/requests\/(req_\w+)$/.exec(path))) return ok(await v.decide(m[1], b));
  if (method === 'POST' && (m = /^\/api\/requests\/(req_\w+)\/revoke$/.exec(path))) return ok(v.revoke(m[1]));
  return null;
}
