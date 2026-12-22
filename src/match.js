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
export function stem(w) {
  if (w.length <= 4) return w;
  for (const end of ['ations', 'ation', 'ments', 'ment', 'ings', 'ing', 'edly', 'ies', 'ed', 'es', 'ly', 's']) {
    if (w.endsWith(end) && w.length - end.length >= 4) return end === 'ies' ? `${w.slice(0, -3)}y` : w.slice(0, -end.length);
  }
  return w;
}

/** The words of a question that matter, after mapping synonyms and cutting endings. */
export function words(text) {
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
export function index(entries) {
  const docs = [];
  for (const e of entries) for (const q of [e.question, ...(e.alts ?? [])]) { const set = new Set(words(q)); if (set.size) docs.push({ id: e.id, set }); }
  const df = new Map();
  for (const d of docs) for (const w of d.set) df.set(w, (df.get(w) ?? 0) + 1);
  const n = Math.max(docs.length, 1);
  const idf = (w) => Math.log(1 + n / (df.get(w) ?? 0.5));
  return { docs, idf };
}

/** Scores from 0 to 1 for the best entries, highest first. */
export function rank(ix, question, top = 5) {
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
export function layout(rows) {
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
