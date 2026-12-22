// Your settings, answer library, questionnaires, trust page and access requests, kept in one
// JSON file (or in memory, for the demo). Documents are kept as files beside it. Your mail
// password and AI key are kept encrypted.

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export const defaultSettings = () => ({
  company: 'Your company', website: '', contactEmail: '', you: '',
  reviewMonths: 12,
  matchAt: 0.6, checkAt: 0.3,
  trust: { on: false, intro: '', accessDays: 7 },
  mail: { host: '', port: 587, user: '', pass: null, from: '' },
  claude: { key: null, model: '' },
});

export class Store {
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
export async function fileStore(dir, opts = {}) {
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
