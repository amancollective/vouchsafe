// Made from src/ by scripts/build.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var mods = {};
mods["crypto"] = (function () {
// Random ids, hashes, and sealing your mail password and AI key with WebCrypto, so the same
// code runs in Node and in the browser demo.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A random id such as acc_k3j9x2m1q8w4. */
function newId(prefix, n = 12) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => ABC[b % 36]).join('');
}
/** A long random secret, as URL-safe base64. */
function newSecret(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(String(text)))); }

async function hmacHex(secret, text) {
  const key = await subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', key, enc.encode(String(text))));
}

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seals and opens account secrets (your mail password and AI key) with AES-256-GCM. */
async function sealer(secret) {
  const raw = await subtle().digest('SHA-256', enc.encode(`vouchsafe-tokens:${secret}`));
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(obj) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
      return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async open(sealed) {
      const [v, iv, ct] = String(sealed ?? '').split('.');
      if (v !== 'v1') throw new Error('This token is in a format Vouchsafe doesn\'t know.');
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
        return JSON.parse(new TextDecoder().decode(pt));
      } catch { throw new Error('Vouchsafe couldn\'t open a saved token. Was VOUCHSAFE_SECRET changed?'); }
    },
  };
}

return { newId, newSecret, sha256Hex, hmacHex, sealer };
})();
mods["store"] = (function () {
// Your settings, answer library, questionnaires, trust page and access requests, kept in one
// JSON file (or in memory, for the demo). Documents are kept as files beside it. Your mail
// password and AI key are kept encrypted.

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const defaultSettings = () => ({
  company: 'Your company', website: '', contactEmail: '', you: '',
  reviewMonths: 12,
  matchAt: 0.6, checkAt: 0.3,
  trust: { on: false, intro: '', accessDays: 7 },
  mail: { host: '', port: 587, user: '', pass: null, from: '' },
  claude: { key: null, model: '' },
});

class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: defaultSettings(), library: [], questionnaires: [], documents: [], subprocessors: [], requests: [], logs: [], ...(saved ?? {}) };
    this.data.settings = { ...defaultSettings(), ...this.data.settings };
    this.files = new Map();
  }
  save() { this.persist?.save(this.data); }
  iso(ms = this.now()) { return new Date(ms).toISOString(); }
  get settings() { return this.data.settings; }
  find(kind, id, what) { const x = this.data[kind].find((y) => y.id === id); if (!x) throw new InputError(`That ${what} isn't here any more.`, 404); return x; }
  entry(id) { return this.find('library', id, 'answer'); }
  questionnaire(id) { return this.find('questionnaires', id, 'questionnaire'); }
  document(id) { return this.find('documents', id, 'document'); }
  request(id) { return this.find('requests', id, 'request'); }
  /** A document's bytes. */
  putFile(id, bytes) { if (this.persist?.putFile) this.persist.putFile(id, bytes); else this.files.set(id, bytes); }
  getFile(id) { return this.persist?.getFile ? this.persist.getFile(id) : this.files.get(id) ?? null; }
  dropFile(id) { if (this.persist?.dropFile) this.persist.dropFile(id); else this.files.delete(id); }
  log(level, text) {
    this.data.logs.unshift({ at: this.iso(), level, text: String(text).slice(0, 500) });
    if (this.data.logs.length > 500) this.data.logs.length = 500;
    this.save();
  }
}

/** Keeps the store in vouchsafe.json in a folder, and documents in its files/ folder. Writes are gathered for a second. */
async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'vouchsafe.json');
  const fileOf = (id) => { if (!/^doc_[a-z0-9]+$/.test(id)) throw new Error('Bad document id.'); return path.join(dir, 'files', id); };
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
    putFile: (id, bytes) => fs.writeFileSync(fileOf(id), bytes, { mode: 0o600 }),
    getFile: (id) => { try { return new Uint8Array(fs.readFileSync(fileOf(id))); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    dropFile: (id) => fs.rmSync(fileOf(id), { force: true }),
  } });
  store.flush = flush;
  return store;
}

return { InputError, defaultSettings, Store, fileStore };
})();
mods["contacts"] = (function () {
// Cleaning contact details, and reading a CSV of clients.

const cleanEmail = (s) => {
  const v = String(s ?? '').trim().toLowerCase();
  if (!v) return '';
  return /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/.test(v) && v.length <= 200 ? v : null;
};

/** Phone numbers as +15551234567. A number without a country code gets the default one. */
function cleanPhone(s, country = '1') {
  const raw = String(s ?? '').trim();
  if (!raw) return '';
  const digits = raw.replace(/[^\d]/g, '');
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (country === '1' && digits.length === 10) return `+1${digits}`;
  if (country === '1' && digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? `+${country}${digits.replace(/^0/, '')}` : null;
}

const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] ?? '';

/** Rows from CSV text, as objects keyed by the header row (lower case). Handles quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const data = rows.filter((r) => r.some((x) => x.trim()));
  if (!data.length) return [];
  const head = data[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return data.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** Pulls the usual columns out of a CSV row, whatever the export called them. */
function fromRow(r) {
  const pick = (...keys) => { for (const k of keys) if (r[k]) return r[k]; return ''; };
  const name = pick('name', 'full_name', 'contact', 'contact_name') || [pick('first_name', 'firstname', 'first'), pick('last_name', 'lastname', 'last')].filter(Boolean).join(' ');
  return { name, email: pick('email', 'email_address', 'e_mail'), phone: pick('phone', 'phone_number', 'mobile', 'cell'), company: pick('company', 'business', 'organization', 'organisation'), notes: pick('notes', 'note', 'message') };
}

return { cleanEmail, cleanPhone, firstName, parseCsv, fromRow };
})();
mods["match"] = (function () {
// Matching a buyer's question to an answer in your library, by its words.
// Buyers ask the same thing in different words ("Is data encrypted when stored?", "Describe your
// encryption at rest controls"), so words are cut to their stems and common security terms are
// mapped to one word before comparing. Rare words count for more than common ones.
// Matching only picks an answer you approved. It never writes one.

const STOP = new Set(('a an and are as at be been by can could describe detail details do does done for from has have how if in into is it its of on or our please provide should that the their them there these they this those to use used using was we were what when where which who will with would you your yours yes no any all each such other than then also explain list confirm whether does doing per via within company organisation organization vendor supplier service services provider').split(' '));

// Words that mean the same thing in security questionnaires. Each maps to the first word.
const SAME = [
  ['encrypt', 'encryption', 'encrypted', 'encrypting', 'cryptographic', 'cipher', 'crypto'],
  ['rest', 'stored', 'storage', 'persisted', 'disk', 'database'],
  ['transit', 'tls', 'ssl', 'https', 'network'],
  ['mfa', '2fa', 'multifactor', 'multi-factor', 'two-factor', 'twofactor', 'second factor', 'totp'],
  ['sso', 'single sign-on', 'single sign on', 'saml', 'okta', 'oidc'],
  ['pentest', 'penetration', 'pen test', 'pen-test', 'pentesting'],
  ['vulnerability', 'vulnerabilities', 'cve', 'scanning', 'scan', 'scans'],
  ['backup', 'backups', 'snapshot', 'snapshots'],
  ['rto', 'recovery time', 'recovery time objective'],
  ['rpo', 'recovery point', 'recovery point objective'],
  ['incident', 'incidents', 'breach', 'breaches'],
  ['staff', 'employee', 'employees', 'personnel', 'workforce', 'contractors'],
  ['customer', 'customers', 'client', 'clients', 'tenant', 'tenants', 'user data'],
  ['subprocessor', 'subprocessors', 'sub-processor', 'sub-processors', 'third party', 'third-party', 'thirdparty'],
  ['soc2', 'soc 2', 'soc ii', 'soc-2'],
  ['iso27001', 'iso 27001', 'iso/iec 27001'],
  ['gdpr', 'general data protection regulation'],
  ['key', 'keys', 'kms', 'hsm'],
  ['rotate', 'rotated', 'rotation', 'rotating'],
  ['log', 'logs', 'logging', 'audit trail', 'audit log'],
  ['access', 'permission', 'permissions', 'privilege', 'privileges', 'rbac'],
  ['policy', 'policies', 'procedure', 'procedures'],
  ['train', 'training', 'awareness'],
  ['delete', 'deletion', 'deleted', 'erase', 'erasure', 'purge'],
  ['retain', 'retention', 'retained', 'kept'],
  ['host', 'hosted', 'hosting', 'cloud', 'aws', 'gcp', 'azure', 'datacenter', 'data center'],
  ['production', 'prod'],
];
const PHRASES = [];
const CANON = new Map();
for (const group of SAME) for (const w of group) { if (w.includes(' ') || w.includes('/')) PHRASES.push([w, group[0]]); else CANON.set(w, group[0]); }
PHRASES.sort((a, b) => b[0].length - a[0].length);

/** Cuts the usual endings off an English word. Rough, and good enough for matching. */
function stem(w) {
  if (w.length <= 4) return w;
  for (const end of ['ations', 'ation', 'ments', 'ment', 'ings', 'ing', 'edly', 'ies', 'ed', 'es', 'ly', 's']) {
    if (w.endsWith(end) && w.length - end.length >= 4) return end === 'ies' ? `${w.slice(0, -3)}y` : w.slice(0, -end.length);
  }
  return w;
}

/** The words of a question that matter, after mapping synonyms and cutting endings. */
function words(text) {
  let s = ` ${String(text ?? '').toLowerCase().replace(/[‘’]/g, "'")} `;
  for (const [p, c] of PHRASES) s = s.split(p).join(` ${c} `);
  const out = [];
  for (const raw of s.split(/[^a-z0-9-]+/)) {
    const w = raw.replace(/^-+|-+$/g, '');
    if (!w || STOP.has(w) || (w.length < 2 && !/\d/.test(w))) continue;
    out.push(CANON.get(w) ?? CANON.get(stem(w)) ?? stem(w));
  }
  return out;
}

/** An index over library entries: each entry's question and other wordings. */
function index(entries) {
  const docs = [];
  for (const e of entries) for (const q of [e.question, ...(e.alts ?? [])]) { const set = new Set(words(q)); if (set.size) docs.push({ id: e.id, set }); }
  const df = new Map();
  for (const d of docs) for (const w of d.set) df.set(w, (df.get(w) ?? 0) + 1);
  const n = Math.max(docs.length, 1);
  const idf = (w) => Math.log(1 + n / (df.get(w) ?? 0.5));
  return { docs, idf };
}

/** Scores from 0 to 1 for the best entries, highest first. */
function rank(ix, question, top = 5) {
  const q = new Set(words(question));
  if (!q.size) return [];
  const weight = (set) => { let t = 0; for (const w of set) t += ix.idf(w); return t; };
  const qw = weight(q);
  const best = new Map();
  for (const d of ix.docs) {
    let shared = 0;
    for (const w of q) if (d.set.has(w)) shared += ix.idf(w);
    if (!shared) continue;
    // Dice coefficient over weighted words: shared words count against both sides.
    const score = (2 * shared) / (qw + weight(d.set));
    if (score > (best.get(d.id) ?? 0)) best.set(d.id, score);
  }
  return [...best].map(([id, score]) => ({ id, score: Math.round(score * 100) / 100 })).sort((a, b) => b.score - a.score).slice(0, top);
}

/* ------------------------------------------------- finding the questions in a sheet */

const HEAD_Q = /^(question|questions|requirement|control question|security question|query|item|description|question text)s?$/i;
const HEAD_A = /^(answer|answers|response|responses|vendor response|supplier response|your response|reply|vendor answer|yes\/no|comments?|vendor comments?)$/i;
const HEAD_REF = /^(ref|reference|id|#|no\.?|number|question id|q#|control id|item #)$/i;

/** Looks like a question: long enough, and ends in "?" or starts with an asking word. */
const asks = (s) => { const t = String(s ?? '').trim(); return t.length >= 12 && (/\?$/.test(t) || /^(is|are|do|does|did|can|has|have|how|what|which|who|where|when|describe|explain|provide|list|please|state|confirm|indicate)\b/i.test(t)); };

/**
 * Finds the header row and the question, answer and reference columns of a sheet.
 * Returns null when the sheet doesn't look like a questionnaire.
 */
function layout(rows) {
  const width = Math.max(0, ...rows.map((r) => r.length));
  let head = -1, qCol = -1, aCol = -1, refCol = -1;
  for (let r = 0; r < Math.min(rows.length, 30) && head < 0; r++) {
    const row = rows[r] ?? [];
    const qi = row.findIndex((c) => HEAD_Q.test(String(c ?? '').trim()));
    if (qi >= 0) { head = r; qCol = qi; aCol = row.findIndex((c, i) => i !== qi && HEAD_A.test(String(c ?? '').trim())); refCol = row.findIndex((c, i) => i !== qi && HEAD_REF.test(String(c ?? '').trim())); }
  }
  if (qCol < 0) {
    // No header: take the column with the most questions in it.
    const count = Array.from({ length: width }, (_, c) => rows.filter((r) => asks(r?.[c])).length);
    const most = Math.max(0, ...count);
    if (most < 2) return null;
    qCol = count.indexOf(most);
    head = rows.findIndex((r) => asks(r?.[qCol])) - 1;
  }
  const body = rows.slice(head + 1).filter((r) => String(r?.[qCol] ?? '').trim());
  if (body.filter((r) => asks(r[qCol])).length < Math.max(1, Math.floor(body.length / 4))) return null;
  if (aCol < 0) {
    // The first mostly empty column to the right of the questions.
    for (let c = qCol + 1; c <= width; c++) { const filled = body.filter((r) => String(r?.[c] ?? '').trim()).length; if (filled <= body.length / 4) { aCol = c; break; } }
  }
  if (refCol < 0 && qCol > 0) { const c = qCol - 1; if (body.filter((r) => /^[A-Za-z]{0,4}[\s.-]?\d+(\.\d+)*[a-z]?$/.test(String(r?.[c] ?? '').trim())).length >= body.length / 2) refCol = c; }
  return { head, qCol, aCol, refCol };
}

return { stem, words, index, rank, layout };
})();
mods["xlsx"] = (function () {
// Reading and writing Excel (.xlsx) files with no dependencies, in Node and in the browser.
// A questionnaire comes in as a workbook; Vouchsafe reads the cells of each sheet as text, and
// gives the answers back as a new workbook with the same rows and columns. It keeps the cells,
// not the buyer's formatting (colours, widths, merged cells).

const enc = new TextEncoder();

/**
 * @param {Array<{name:string, rows:Array<Array<string|number|null|{date:string}|{money:number}>>, widths?:number[]}>} sheets
 * @returns {Uint8Array} the .xlsx file
 */
function writeXlsx(sheets) {
  const files = [];
  const add = (name, text) => files.push({ name, data: enc.encode(text) });
  const names = uniqueNames(sheets.map((s) => s.name));
  add('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  add('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  add('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  // Styles: 0 normal, 1 bold header, 2 date, 3 money
  add('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="#,##0.00;-#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  sheets.forEach((s, i) => add(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)));
  return zip(files);
}

function sheetXml(sheet) {
  const cols = sheet.widths ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const rows = sheet.rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, ref(c, r), r === 0 && sheet.header !== false)).join('')}</row>`).join('');
  const freeze = sheet.header !== false ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${freeze}${cols}<sheetData>${rows}</sheetData></worksheet>`;
}

function cell(v, r, bold) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') return `<c r="${r}"><v>${v}</v></c>`;
  if (typeof v === 'object' && 'date' in v) return `<c r="${r}" s="2"><v>${excelDate(v.date)}</v></c>`;
  if (typeof v === 'object' && 'money' in v) return v.money === null ? '' : `<c r="${r}" s="3"><v>${v.money}</v></c>`;
  return `<c r="${r}" t="inlineStr"${bold ? ' s="1"' : ''}><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
}

/** Excel's day number for a "YYYY-MM-DD" date (days since 1899-12-30). */
function excelDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}

function ref(c, r) {
  let s = '', n = c + 1;
  while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s + (r + 1);
}

function esc(s) {
  // Strip characters XML can't hold, then escape.
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function uniqueNames(names) {
  const seen = new Set();
  return names.map((n, i) => {
    let base = String(n || `Sheet${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`;
    let name = base, k = 2;
    while (seen.has(name.toLowerCase())) name = `${base.slice(0, 28)} (${k++})`;
    seen.add(name.toLowerCase());
    return name;
  });
}

// ---- A minimal ZIP writer (files stored without compression) ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(data) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true); local.setUint16(10, 0, true); local.setUint16(12, 0x21, true);
    local.setUint32(14, crc, true); local.setUint32(18, size, true); local.setUint32(22, size, true);
    local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true); cen.setUint16(12, 0, true); cen.setUint16(14, 0x21, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, size, true); cen.setUint32(24, size, true);
    cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + size;
  }
  const cenSize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

// ---- Reading ----

const dec = new TextDecoder();
const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

/**
 * The files in a ZIP. inflate(bytes) undoes "deflate" (raw) compression and may be async:
 * Node's zlib.inflateRawSync, or the browser's DecompressionStream('deflate-raw').
 */
async function unzip(bytes, inflate) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(b, i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('This isn\'t an .xlsx file (it isn\'t a ZIP).');
  const count = u16(b, end + 10);
  let p = u32(b, end + 16);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (u32(b, p) !== 0x02014b50) throw new Error('This .xlsx file looks damaged.');
    const method = u16(b, p + 10), csize = u32(b, p + 20), nlen = u16(b, p + 28), xlen = u16(b, p + 30), clen = u16(b, p + 32), off = u32(b, p + 42);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;
    const start = off + 30 + u16(b, off + 26) + u16(b, off + 28);
    const data = b.subarray(start, start + csize);
    if (method === 0) files[name] = data;
    else if (method === 8) files[name] = new Uint8Array(await inflate(data));
    else throw new Error('This .xlsx file uses a kind of compression Vouchsafe can\'t read. Save it again from Excel or Google Sheets.');
  }
  return files;
}

const unesc = (s) => s.replace(/&(lt|gt|quot|apos|amp|#x[0-9a-f]+|#\d+);/gi, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e.toLowerCase()] ?? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
const texts = (xml) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>|<(?:\w+:)?t\s*\/>/g)].map((m) => unesc(m[1] ?? '')).join('');
const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const colIndex = (ref) => { let n = 0; for (const c of /^[A-Z]+/.exec(ref)[0]) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };

/** The sheets of an .xlsx file: [{ name, rows: [[text, ...], ...] }]. Every cell comes back as text. */
async function readXlsx(bytes, inflate) {
  const files = await unzip(bytes, inflate);
  const read = (n) => (files[n] ? dec.decode(files[n]) : '');
  const book = read('xl/workbook.xml');
  if (!book) throw new Error('This file has no workbook in it. Is it an .xlsx file?');
  const rels = Object.fromEntries([...read('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));
  const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const sheets = [];
  for (const m of book.matchAll(/<sheet\b[^>]*>/g)) {
    const target = rels[attr(m[0], 'r:id')] ?? '';
    const file = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    const xml = read(file);
    const rows = [];
    for (const r of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g)) {
      const at = Number(attr(r[1] ?? r[3], 'r')) - 1;
      const row = [];
      for (const c of (r[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(c[1], 'r'), t = attr(c[1], 't'), inner = c[2] ?? '';
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        let text = '';
        if (t === 's') text = shared[Number(v)] ?? '';
        else if (t === 'inlineStr') text = texts(inner);
        else if (v !== undefined) text = unesc(v);
        row[ref ? colIndex(ref) : row.length] = text;
      }
      rows[Number.isInteger(at) && at >= 0 ? at : rows.length] = Array.from(row, (x) => x ?? '');
    }
    sheets.push({ name: unesc(attr(m[0], 'name') ?? `Sheet${sheets.length + 1}`), rows: Array.from(rows, (x) => x ?? []) });
  }
  return sheets;
}

return { writeXlsx, excelDate, crc32, zip, unzip, readXlsx };
})();
mods["core"] = (function () {
// Vouchsafe: one library of approved answers to security questions; questionnaires drafted from
// it (a buyer's spreadsheet in, the same spreadsheet with answers out); and a public trust page
// where buyers read your controls and ask for documents such as your SOC 2 report.
// Also the dashboard's routes, shared by the server and the demo.
// Every drafted answer is one you approved. Vouchsafe never writes an answer of its own: a
// question it can't match is left for a person.
const { newId, newSecret, sealer, sha256Hex } = mods["crypto"];
const { InputError } = mods["store"];
const { cleanEmail, parseCsv } = mods["contacts"];
const { index, rank, layout: findLayout } = mods["match"];
const { readXlsx, writeXlsx } = mods["xlsx"];

const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const longText = (s, max = 8000) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const DAY = 864e5;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(String(s ?? '')), (c) => c.charCodeAt(0));
const STATE = { matched: 'Drafted', check: 'Check', gap: 'Needs an answer', done: 'Approved' };
const ACCESS = { public: 'Anyone can download', request: 'On request', hidden: 'Not on the trust page' };

/** Raw rows of a CSV file (not keyed by header), for questionnaires. */
function csvRows(text) {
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

class Vouchsafe {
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
async function dashboard(v, method, path, b = {}) {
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

return { STATE, ACCESS, csvRows, Vouchsafe, dashboard };
})();
mods["pages"] = (function () {
// The public pages: your trust page, and the page a download link opens. Plain HTML with no
// scripts. Everything on them comes from what you chose to show; nothing else from your library.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const para = (s) => esc(s).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
const nice = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><link rel="stylesheet" href="/trust.css"></head><body>${body}</body></html>`;
}

/** The trust page's content. note is a line to show at the top, such as "Thanks, we'll be in touch." */
function trustBody(t, { note = '', error = '', action = '/trust/request', fileBase = '/trust/files/' } = {}) {
  const asked = t.documents.filter((d) => d.access === 'request');
  return `<main class="trust">
<header class="t-head"><p class="t-kicker">Trust center</p><h1>${esc(t.company)}</h1>${t.intro ? `<div class="t-intro">${para(t.intro)}</div>` : ''}
${t.contactEmail ? `<p class="t-contact">Security questions: <a href="mailto:${esc(t.contactEmail)}">${esc(t.contactEmail)}</a></p>` : ''}</header>
${note ? `<p class="t-note" role="status">${esc(note)}</p>` : ''}${error ? `<p class="t-error" role="alert">${esc(error)}</p>` : ''}
${t.topics.length ? `<section><h2>How we protect your data</h2><div class="t-topics">${t.topics.map((tp) => `<div class="t-topic"><h3>${esc(tp.name)}</h3><ul>${tp.items.map((i) => `<li><strong>${esc(i.title)}.</strong> ${esc(i.text)}</li>`).join('')}</ul></div>`).join('')}</div></section>` : ''}
${t.documents.length ? `<section><h2>Documents</h2><ul class="t-docs">${t.documents.map((d) => `<li><span class="t-doc"><span class="t-doc-name">${esc(d.name)}</span><span class="t-doc-meta">${esc(d.kind || 'Document')} · updated ${esc(nice(d.updated))}</span></span>${d.access === 'public' ? `<a class="t-btn" href="${esc(fileBase + d.id)}">Download</a>` : '<span class="t-tag">On request</span>'}</li>`).join('')}</ul></section>` : ''}
${asked.length ? `<section id="request"><h2>Ask for documents</h2><p class="t-small">We share these after a quick check. You'll get an email with a link that works for a few days.</p>
<form class="t-form" method="post" action="${esc(action)}">
<fieldset><legend>Documents</legend>${asked.map((d) => `<label class="t-check"><input type="checkbox" name="docs" value="${esc(d.id)}" checked> ${esc(d.name)}</label>`).join('')}</fieldset>
<div class="t-row"><label>Your name<input name="name" required maxlength="80" autocomplete="name"></label><label>Work email<input name="email" type="email" required maxlength="200" autocomplete="email"></label></div>
<label>Company<input name="company" required maxlength="120" autocomplete="organization"></label>
<label>Why you need them <span class="t-opt">(optional)</span><textarea name="reason" rows="2" maxlength="600"></textarea></label>
<label class="t-check"><input type="checkbox" name="agree" value="1" required> I'll keep these documents confidential and use them only to review ${esc(t.company)}.</label>
<button class="t-btn t-primary" type="submit">Ask for access</button>
</form></section>` : ''}
${t.subprocessors.length ? `<section><h2>Subprocessors</h2><table class="t-table"><thead><tr><th>Company</th><th>What for</th><th>Where</th></tr></thead><tbody>${t.subprocessors.map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.purpose)}</td><td>${esc(s.location)}</td></tr>`).join('')}</tbody></table></section>` : ''}
<footer class="t-foot">${t.website ? `<a href="${esc(t.website)}">${esc(t.website.replace(/^https?:\/\//, ''))}</a> · ` : ''}Trust page made with Vouchsafe</footer>
</main>`;
}

const trustPage = (t, opts) => page(`${t.company} · Trust center`, trustBody(t, opts));

function closedPage() { return page('Trust center', '<main class="trust"><h1>This trust page isn\'t open</h1><p>Ask the company\'s security team for what you need.</p></main>'); }

/** The page a download link opens: the documents this person was given. */
function downloadsPage(company, r, docs, token) {
  return page(`${company} · Your documents`, `<main class="trust"><header class="t-head"><p class="t-kicker">Trust center</p><h1>${esc(company)}</h1><p>Hi ${esc(r.name.split(' ')[0])}, here are the documents you asked for. This link works until ${esc(nice(r.expires.slice(0, 10)))}. Please keep them confidential, as you agreed.</p></header>
<ul class="t-docs">${docs.map((d) => `<li><span class="t-doc"><span class="t-doc-name">${esc(d.name)}</span><span class="t-doc-meta">${esc(d.kind || 'Document')} · updated ${esc(nice(d.updated))}</span></span><a class="t-btn" href="/trust/d/${esc(token)}/${esc(d.id)}">Download</a></li>`).join('')}</ul></main>`);
}

function expiredPage() { return page('Link expired', '<main class="trust"><h1>This link doesn\'t work any more</h1><p>Download links last a few days. Ask for the documents again on the trust page.</p><p><a class="t-btn" href="/trust">Go to the trust page</a></p></main>'); }

return { trustBody, trustPage, closedPage, downloadsPage, expiredPage };
})();
mods["sim"] = (function () {
// A made-up software company, Larchmont Data, with an answer library, two questionnaires, a
// trust page and a few access requests. For the demo and the tests. Everything here is invented.
const { writeXlsx } = mods["xlsx"];

const DEMO_NOW = Date.parse('2026-12-16T16:20:00Z');

const LIB = [
  ['Data protection', 'Is customer data encrypted at rest?', ['Describe your encryption at rest controls.', 'What cryptographic protection applies to persisted customer data?'], 'Yes. All customer data is encrypted at rest with AES-256, in our managed PostgreSQL database and in object storage. Encryption is on by default and can\'t be turned off.', 'Encryption at rest', 'Customer data is encrypted at rest with AES-256.'],
  ['Data protection', 'Is data encrypted in transit?', ['Do you use TLS for all connections?'], 'Yes. All traffic to and from Larchmont uses TLS 1.2 or later. Plain HTTP is redirected to HTTPS, and we send HSTS headers.', 'TLS configuration', 'All connections use TLS 1.2 or later.'],
  ['Data protection', 'How are encryption keys managed and rotated?', ['Describe your key management process.'], 'Keys are held in our cloud provider\'s key management service. Engineers can\'t read them. Data keys are rotated every year, and at once if we suspect a key was exposed.', 'Key management policy', ''],
  ['Data protection', 'How long do you keep customer data after the contract ends?', ['What is your data retention policy?', 'How is customer data deleted at termination?'], 'We delete customer data within 30 days of the contract ending, and from backups within a further 35 days. Customers can export their data at any time before then.', 'Data retention policy', 'Customer data is deleted within 30 days of the contract ending.'],
  ['Access control', 'Do you require MFA for all staff?', ['Is multi-factor authentication enforced for employees with production access?'], 'Yes. Every staff account uses multi-factor authentication through our identity provider, and production access needs a hardware security key.', 'Access control policy', 'Every staff account uses multi-factor authentication.'],
  ['Access control', 'Do you support single sign-on for customers?', ['Can customers sign in with SAML SSO?'], 'Yes. Customers on the Business plan can sign in with SAML 2.0 single sign-on, for example with Okta, Google Workspace or Microsoft Entra ID.', '', ''],
  ['Access control', 'How often do you review staff access?', ['Do you perform periodic access reviews?'], 'Every quarter. Each team lead confirms their team\'s access, and access is removed on the day someone leaves.', 'Access reviews', ''],
  ['Access control', 'Who at your company can access customer data?', ['How is access to production data restricted?'], 'Only the four engineers on the on-call rota, and only to fix a problem a customer reported. Every access is logged and reviewed weekly.', 'Access control policy', ''],
  ['Testing', 'How often do you run third-party penetration tests?', ['Do you conduct annual penetration testing?', 'When was your last pen test?'], 'Once a year, by an outside firm. The last test was in September 2026 and found no high-severity issues. A summary is on our trust page.', 'Penetration test summary', 'An outside firm tests us once a year.'],
  ['Testing', 'Do you scan for vulnerabilities?', ['Describe your vulnerability management process.'], 'Yes. Our code and dependencies are scanned on every change, and our cloud accounts are scanned every day. Critical issues are fixed within 7 days.', 'Vulnerability management', ''],
  ['Continuity', 'Do you back up customer data?', ['How often are backups taken and tested?'], 'Yes. The database is backed up continuously, with daily snapshots kept for 35 days in a second region. We test a restore every quarter.', 'Backup policy', 'Daily backups are kept in a second region and tested every quarter.'],
  ['Continuity', 'What are your RTO and RPO?', ['What are your recovery time and recovery point objectives?'], 'Our recovery time objective (RTO) is 4 hours and our recovery point objective (RPO) is 15 minutes.', 'Business continuity plan', ''],
  ['Incidents', 'How will you notify us of a security incident?', ['Describe your incident response process.', 'What is your breach notification timeline?'], 'We follow a written incident response plan. If customer data is affected, we tell affected customers by email within 72 hours of confirming the incident.', 'Incident response plan', 'We tell affected customers within 72 hours of confirming an incident.'],
  ['Compliance', 'Do you have a SOC 2 Type II report?', ['Are you SOC 2 compliant?'], 'Yes. Our SOC 2 Type II report covers security and availability for October 2025 to September 2026. It\'s available on our trust page under an NDA.', 'SOC 2 Type II report', 'We have a SOC 2 Type II report covering security and availability.'],
  ['Compliance', 'Are you GDPR compliant?', ['Do you offer a data processing agreement?'], 'Yes. We offer a data processing agreement with the EU standard contractual clauses, and keep EU customers\' data in our Frankfurt region on request.', 'Data processing agreement', ''],
  ['People', 'Do staff receive security awareness training?', ['Do employees complete security training?'], 'Yes. Everyone completes security training when they join and every year after, including phishing exercises.', 'Training records', ''],
  ['People', 'Do you run background checks on employees?', [], 'Yes, for every employee before they start, where the law allows.', '', ''],
  ['Infrastructure', 'Where is customer data hosted?', ['Which cloud provider do you use?', 'In which regions is data stored?'], 'On Amazon Web Services, in the us-east-1 region, with backups in us-west-2. EU customers can ask for the eu-central-1 region.', 'Subprocessor list', 'We host on Amazon Web Services in the US, with an EU region on request.'],
  ['Infrastructure', 'Do you keep audit logs?', ['Are system access logs retained?'], 'Yes. Access to production and admin actions are logged to a separate account that engineers can\'t change, and kept for one year.', 'Logging standard', ''],
];

const Q1 = [
  ['Northwind vendor security review'], [],
  ['Ref', 'Area', 'Question', 'Vendor response'],
  ['1.01', 'Data', 'Is customer data encrypted when it is stored?'],
  ['1.02', 'Data', 'What cryptographic protection applies to persisted customer data in backups?'],
  ['1.03', 'Data', 'Describe how encryption keys are managed and rotated.'],
  ['1.04', 'Data', 'Is all data encrypted in transit using TLS?'],
  ['2.01', 'Access', 'Do you enforce multi-factor authentication for staff with production access?'],
  ['2.02', 'Access', 'Does the product support SAML single sign-on?'],
  ['2.03', 'Access', 'How frequently are user access reviews performed?'],
  ['3.01', 'Continuity', 'Provide your RTO and RPO for the primary service.'],
  ['3.02', 'Continuity', 'How often are backups tested?'],
  ['4.01', 'Testing', 'When was your last third-party penetration test?'],
  ['4.02', 'Testing', 'Do you have a bug bounty program?'],
  ['5.01', 'Incidents', 'What is your breach notification timeline?'],
  ['6.01', 'Compliance', 'Please provide your most recent SOC 2 Type II report.'],
  ['6.02', 'Compliance', 'Do you hold ISO 27001 certification?'],
  ['7.01', 'People', 'Do employees complete annual security awareness training?'],
  ['8.01', 'Hosting', 'In which regions is customer data stored?'],
];

const Q2 = 'Question,Answer\nAre background checks performed on new hires?,\nHow is access to production data restricted?,\nDo you scan your code and dependencies for vulnerabilities?,\nDescribe your data retention and deletion practices.,\nDo you keep audit logs of administrative actions?,\nAre you GDPR compliant?,\n';

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };

/** Fills a Vouchsafe with the demo company. clock.t is moved as things happen. */
async function demoSetup(v, clock) {
  const s = v.settings;
  Object.assign(s, { company: 'Larchmont Data', website: 'https://larchmont.example', contactEmail: 'security@larchmont.example', you: 'Priya Shah' });
  s.trust = { on: true, intro: 'Larchmont Data helps finance teams close their books. Here is how we keep your data safe. Ask for anything not listed at security@larchmont.example.', accessDays: 7 };
  const start = clock.t;
  clock.t = Date.parse('2026-02-10T15:00:00Z');
  for (const [topic, question, alts, answer, evidence, publicText] of LIB) v.saveEntry({ topic, question, alts, answer, evidence, owner: topic === 'People' ? 'Dana Ruiz' : 'Priya Shah', public: !!publicText, publicText, approvedBy: 'Priya Shah' });
  // Two answers were checked again recently; one is overdue for review.
  clock.t = Date.parse('2026-10-02T15:00:00Z');
  for (const e of v.data.library) if (/penetration|SOC 2/.test(e.question)) v.reapprove(e.id, 'Priya Shah');
  const old = v.data.library.find((e) => /background checks/.test(e.question));
  old.approvedAt = '2025-08-20T15:00:00.000Z';
  old.approvedBy = 'Dana Ruiz';

  const fake = (title) => b64(new TextEncoder().encode(`${title}\n\nThis is a placeholder file in the Vouchsafe demo. Larchmont Data is a made-up company.\n`));
  v.addDocument({ name: 'SOC 2 Type II report (Oct 2025 to Sep 2026)', kind: 'Audit report', access: 'request', file: 'larchmont-soc2-type2-2026.pdf', data: fake('SOC 2 Type II report'), updated: '2026-10-14' });
  v.addDocument({ name: 'Penetration test summary, September 2026', kind: 'Test summary', access: 'request', file: 'larchmont-pentest-summary-2026.pdf', data: fake('Penetration test summary'), updated: '2026-09-30' });
  v.addDocument({ name: 'Information security policy', kind: 'Policy', access: 'public', file: 'larchmont-security-policy.pdf', data: fake('Information security policy'), updated: '2026-03-01' });
  v.addDocument({ name: 'Data processing agreement', kind: 'Agreement', access: 'public', file: 'larchmont-dpa.pdf', data: fake('Data processing agreement'), updated: '2026-01-15' });
  v.saveSubprocessors([
    { name: 'Amazon Web Services', purpose: 'Hosting and storage', location: 'United States' },
    { name: 'Postmark', purpose: 'Sending email', location: 'United States' },
    { name: 'Stripe', purpose: 'Billing', location: 'United States' },
  ]);

  clock.t = Date.parse('2026-12-09T14:10:00Z');
  const done = await v.importQuestionnaire({ name: 'Copperline security review', buyer: 'Copperline Logistics', file: 'copperline-security.csv', text: Q2 });
  v.approveDrafted(done.id, 'Priya Shah');
  for (const it of done.items) if (it.state !== 'done' && it.answer) v.answer(done.id, it.row, { approve: true, by: 'Priya Shah' });
  done.sentAt = '2026-12-10T17:30:00.000Z';

  clock.t = Date.parse('2026-12-15T13:00:00Z');
  await v.requestAccess({ name: 'Marcus Webb', email: 'marcus.webb@quarry.example', company: 'Quarry Analytics', reason: 'Vendor review before we sign.', docs: v.data.documents.filter((d) => d.access === 'request').map((d) => d.id), agree: true });
  const r = v.data.requests[0];
  clock.t = Date.parse('2026-12-15T15:40:00Z');
  await v.decide(r.id, { approve: true, by: 'Priya Shah' });
  clock.t = Date.parse('2026-12-16T09:05:00Z');
  await v.requestAccess({ name: 'Elena Park', email: 'elena.park@northwind.example', company: 'Northwind Health', reason: 'Our procurement team needs your SOC 2 report.', docs: [v.data.documents[0].id], agree: true });

  clock.t = Date.parse('2026-12-16T15:55:00Z');
  const xlsx = writeXlsx([{ name: 'Security', rows: Q1, header: false }]);
  const q = await v.importQuestionnaire({ name: 'Northwind vendor security review', buyer: 'Northwind Health', due: '2026-12-21', file: 'northwind-vendor-security.xlsx', data: b64(xlsx) });
  clock.t = start;
  return { q, done };
}

return { DEMO_NOW, demoSetup };
})();
window.VouchsafeEngine = mods;
})();
