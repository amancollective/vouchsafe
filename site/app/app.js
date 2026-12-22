/* Vouchsafe's dashboard: questionnaires, the answer library, the trust page, document requests
   and settings. On GitHub Pages (or with #demo) it runs a demo: the same code, with a made-up
   company, kept in this tab. Nothing in it is real and nothing is sent. */
(function () {
  'use strict';
  var E = window.VouchsafeEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('vouchsafe-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('vouchsafe-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null, CLOCK = null, Q = null;
  var ui = { busy: false, filter: 'open', q: '', lib: 'all', edit: null, open: null };
  var STATE = { matched: 'Drafted', check: 'Check', gap: 'Needs an answer', done: 'Approved' };
  var ACCESS = { public: 'Anyone can download', request: 'On request', hidden: 'Not on the trust page' };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function head(title, acts, sub) { return el('div', { class: 'head' }, [el('div', {}, [el('h1', { text: title }), sub ? el('p', { class: 'meta', text: sub }) : null]), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function check(label, input) { return el('label', { class: 'check' }, [input, label]); }
  function now() { return DEMO ? CLOCK.t : Date.now(); }
  function ago(iso) { var s = Math.round((now() - Date.parse(iso)) / 1000); if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' d ago'; }
  function niceDate(d) { return d ? new Date(d.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.slice(0, 4) === S.today.slice(0, 4) ? undefined : 'numeric', timeZone: 'UTC' }) : ''; }
  function copy(text) { navigator.clipboard.writeText(text).then(function () { toast('Copied.'); }, function () { toast('Your browser didn\'t allow copying. Select it instead.'); }); }
  function b64(buf) { var u = new Uint8Array(buf), s = ''; for (var i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
  function save(name, type, data) {
    var bytes = Uint8Array.from(atob(data), function (c) { return c.charCodeAt(0); });
    var a = el('a', { href: URL.createObjectURL(new Blob([bytes], { type: type })), download: name });
    document.body.appendChild(a); a.click(); a.remove();
  }
  async function inflate(bytes) {
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {});
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Vouchsafe': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.status >= 400) throw new Error(r.data.error || 'Something went wrong. Try again.');
    return r.data;
  }
  async function refresh() { S = await call('GET', '/api/state'); if (Q) { try { Q = await call('GET', '/api/questionnaires/' + Q.id); } catch (e) { Q = null; } } }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try {
      var r = await call(method, path, body);
      if (r && r.items && r.layout === undefined && r.file) Q = r;
      if (r && r.q && r.q.items) Q = r.q;
      await refresh();
      var msg = typeof done === 'function' ? done(r) : done;
      if (msg) toast(msg);
      return r;
    } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }
  async function demoSetup() {
    CLOCK = { t: E.sim.DEMO_NOW };
    D = await E.core.Vouchsafe.create({ store: new E.store.Store({ now: function () { return CLOCK.t; } }), now: function () { return CLOCK.t; }, secret: 'demo-secret', publicUrl: 'https://trust.larchmont.example', demo: true, inflate: inflate });
    await E.sim.demoSetup(D, CLOCK);
    S = D.state();
  }

  function route() { var h = location.hash.replace(/^#\/?/, ''); return (h || 'questionnaires').split('/'); }
  async function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var v = route();
    var nav = { q: 'questionnaires' }[v[0]] || v[0];
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === nav); });
    var count = function (id, n) { var b = $(id); b.textContent = n ? String(n) : ''; b.hidden = !n; };
    count('n-req', S.counts.requests); count('n-due', S.counts.due);
    if (v[0] === 'q' && (!Q || Q.id !== v[1])) { try { Q = await call('GET', '/api/questionnaires/' + v[1]); } catch (e) { location.hash = '#/questionnaires'; return; } }
    var main = $('main');
    var keep = document.activeElement && main.contains(document.activeElement) ? document.activeElement.id : null;
    main.textContent = '';
    var page;
    if (v[0] === 'q' && Q) page = questionnairePage(Q);
    else if (v[0] === 'library') page = libraryPage();
    else if (v[0] === 'trust') page = trustPage();
    else if (v[0] === 'requests') page = requestsPage();
    else if (v[0] === 'settings') page = settingsPage();
    else if (v[0] === 'logs') page = logsPage();
    else page = questionnairesPage();
    main.appendChild(page);
    if (keep && $(keep)) $(keep).focus();
  }

  /* ---------------------------------------------------------- questionnaires */
  function bar(q) {
    var t = q.total || 1;
    var part = function (n, cls) { return n ? el('span', { class: 'seg ' + cls, style: null, 'data-w': String(Math.round(n / t * 100)) }) : null; };
    var b = el('span', { class: 'bar', 'aria-hidden': 'true' }, [part(q.done, 'done'), part(q.matched, 'matched'), part(q.check, 'check'), part(q.gap, 'gap')]);
    Array.prototype.forEach.call(b.children, function (s) { s.style.width = s.getAttribute('data-w') + '%'; });
    return b;
  }
  function counts(q) {
    return [q.done ? q.done + ' approved' : '', q.matched ? q.matched + ' drafted' : '', q.check ? q.check + ' to check' : '', q.gap ? q.gap + ' need an answer' : ''].filter(Boolean).join(' · ');
  }
  function questionnairesPage() {
    var list = S.questionnaires;
    var f = { buyer: el('input', { id: 'nq-buyer', placeholder: 'e.g. Northwind Health' }), due: el('input', { id: 'nq-due', type: 'date' }), file: el('input', { id: 'nq-file', type: 'file', accept: '.xlsx,.csv' }) };
    var upload = async function (e) {
      e.preventDefault();
      var file = f.file.files[0];
      if (!file) { toast('Choose the questionnaire file.'); return; }
      var body = { buyer: f.buyer.value, due: f.due.value, file: file.name };
      if (/\.csv$/i.test(file.name)) body.text = await file.text(); else body.data = b64(await file.arrayBuffer());
      var r = await act('POST', '/api/questionnaires', body, function (q) { return 'Read ' + q.total + ' questions. ' + (q.matched + q.check) + ' drafted from your library.'; });
      if (r) location.hash = '#/q/' + r.id;
    };
    return el('div', {}, [head('Questionnaires', [], 'A buyer\'s spreadsheet in, the same spreadsheet with your approved answers out.'),
      el('form', { class: 'card stack wide', onsubmit: upload }, [el('h2', { text: 'New questionnaire' }), el('div', { class: 'inline' }, [field('Buyer', f.buyer), field('Due', f.due)]), field('File', f.file, 'An Excel (.xlsx) or CSV file. For a web portal, copy its questions into a spreadsheet.'), el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Read and draft' })])]),
      list.length ? el('div', { class: 'card' }, list.map(function (q) {
        return el('a', { class: 'qrow', href: '#/q/' + q.id }, [el('span', { class: 'qmain' }, [el('b', { text: q.name }), el('span', { class: 'meta', text: [q.buyer, q.total + ' questions', q.due ? 'due ' + niceDate(q.due) : '', q.sentAt ? 'sent ' + niceDate(q.sentAt) : ''].filter(Boolean).join(' · ') })]), el('span', { class: 'qside' }, [bar(q), el('span', { class: 'meta', text: q.sentAt ? 'Sent' : counts(q) })])]);
      })) : el('p', { class: 'card meta', text: 'No questionnaires yet.' }),
    ]);
  }

  function libraryPicker(it) {
    var sel = el('select', { id: 'pick-' + it.row, 'aria-label': 'Choose an answer from the library' }, [el('option', { value: '', text: 'Choose a library answer…' })].concat(S.library.slice().sort(function (a, b) { return a.topic.localeCompare(b.topic) || a.question.localeCompare(b.question); }).map(function (e) { return el('option', { value: e.id, text: e.topic + ': ' + e.question, selected: e.id === it.entryId }); })));
    return sel;
  }
  function itemCard(q, it) {
    var open = ui.open === it.row;
    var text = el('textarea', { id: 'ans-' + it.row, rows: 4, value: it.answer });
    var keep = el('input', { type: 'checkbox', id: 'keep-' + it.row, checked: it.state === 'gap' });
    var pick = libraryPicker(it);
    var send = function (body, msg) { return act('POST', '/api/questionnaires/' + q.id + '/items/' + it.row, body, msg); };
    return el('div', { class: 'item ' + it.state + (open ? ' open' : '') }, [
      el('button', { class: 'item-head', type: 'button', 'aria-expanded': open ? 'true' : 'false', onclick: function () { ui.open = open ? null : it.row; render(); } }, [
        el('span', { class: 'ref', text: it.ref || '#' + (it.row + 1) }),
        el('span', { class: 'qtext', text: it.text }),
        el('span', { class: 'st ' + it.state, text: STATE[it.state] }),
      ]),
      !open && it.answer ? el('p', { class: 'answer-preview', text: it.answer }) : null,
      open ? el('div', { class: 'item-body stack' }, [
        it.why ? el('p', { class: 'note', text: it.why }) : null,
        it.entry ? el('p', { class: 'meta', text: 'From the library: "' + it.entry.question + '"' + (it.score && it.score < 1 ? ' (' + Math.round(it.score * 100) + '% match)' : '') }) : el('p', { class: 'meta', text: it.state === 'gap' ? 'Nothing in your library answers this. Write an answer, or choose one.' : '' }),
        it.theirs ? el('p', { class: 'meta', text: 'Already in their file: "' + it.theirs + '"' }) : null,
        field('Answer', text),
        check('Save this answer to the library for next time', keep),
        el('div', { class: 'row' }, [
          el('button', { class: 'btn primary', type: 'button', text: it.state === 'done' ? 'Save' : 'Approve', onclick: function () { if (text.value.trim() === it.answer.trim() && it.answer && !keep.checked) send({ approve: true }, 'Approved.').then(next); else send({ text: text.value, save: keep.checked }, keep.checked ? 'Approved and saved to the library.' : 'Approved.').then(next); } }),
          el('span', { class: 'or', text: 'or' }), pick,
          el('button', { class: 'btn small', type: 'button', text: 'Use it', onclick: function () { if (!pick.value) { toast('Choose an answer first.'); return; } send({ entryId: pick.value }, 'Approved.').then(next); } }),
          it.state === 'done' ? el('button', { class: 'btn small', type: 'button', text: 'Not approved yet', onclick: function () { send({ reopen: true }); } }) : null,
        ]),
      ]) : null,
    ]);
    function next(r) { if (!r) return; var rest = Q.items.filter(function (x) { return x.state !== 'done'; }); ui.open = rest.length ? rest[0].row : null; render(); }
  }
  function questionnairePage(q) {
    var tabs = [['open', 'To review'], ['check', 'Check'], ['gap', 'Needs an answer'], ['matched', 'Drafted'], ['done', 'Approved'], ['all', 'All']];
    var items = q.items.filter(function (i) { return ui.filter === 'all' || (ui.filter === 'open' ? i.state !== 'done' : i.state === ui.filter); });
    var exportIt = async function () { var r = await act('GET', '/api/questionnaires/' + q.id + '/export'); if (r) { save(r.name, r.type, r.data); toast(r.open ? 'Downloaded. ' + r.open + ' questions aren\'t approved yet, so their answers are blank.' : 'Downloaded with every answer.'); } };
    return el('div', {}, [head(q.name, [
      q.matched ? el('button', { class: 'btn', type: 'button', text: 'Approve ' + q.matched + ' drafted', onclick: function () { act('POST', '/api/questionnaires/' + q.id + '/approve', {}, function (r) { return 'Approved ' + r.approved + '. The rest need a look.'; }); } }) : null,
      el('button', { class: 'btn primary', type: 'button', text: 'Download answered file', onclick: exportIt }),
    ], [q.buyer, q.file.name, q.due ? 'due ' + niceDate(q.due) : ''].filter(Boolean).join(' · ')),
      el('div', { class: 'card qsum' }, [bar(q), el('span', { text: counts(q) }), el('span', { class: 'acts' }, [
        el('button', { class: 'btn small', type: 'button', text: 'Draft again from the library', onclick: function () { act('POST', '/api/questionnaires/' + q.id + '/redraft', {}, 'Drafted again. Approved answers stayed as they were.'); } }),
        el('button', { class: 'btn small', type: 'button', text: q.sentAt ? 'Mark not sent' : 'Mark as sent', onclick: function () { act('POST', '/api/questionnaires/' + q.id + '/sent', {}); } }),
        el('button', { class: 'btn small', type: 'button', text: 'Delete', onclick: function () { if (confirm('Delete this questionnaire? Your library stays as it is.')) act('DELETE', '/api/questionnaires/' + q.id).then(function (r) { if (r) { Q = null; location.hash = '#/questionnaires'; } }); } }),
      ])]),
      el('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, tabs.map(function (t) { return el('button', { type: 'button', class: ui.filter === t[0] ? 'on' : '', 'aria-pressed': ui.filter === t[0] ? 'true' : 'false', text: t[1], onclick: function () { ui.filter = t[0]; render(); } }); })),
      items.length ? el('div', { class: 'items' }, items.map(function (it) { return itemCard(q, it); })) : el('p', { class: 'card meta', text: ui.filter === 'open' ? 'Every answer is approved. Download the file and send it to ' + (q.buyer || 'the buyer') + '.' : 'None here.' }),
    ]);
  }

  /* ---------------------------------------------------------------- library */
  function entryForm(e) {
    e = e || {};
    var f = { topic: el('input', { id: 'e-topic', value: e.topic || '', list: 'topics' }), question: el('textarea', { id: 'e-q', rows: 2, value: e.question || '' }), alts: el('textarea', { id: 'e-alts', rows: 3, value: (e.alts || []).join('\n'), placeholder: 'Other ways buyers ask it, one per line' }), answer: el('textarea', { id: 'e-a', rows: 5, value: e.answer || '' }), evidence: el('input', { id: 'e-ev', value: e.evidence || '', placeholder: 'e.g. Access control policy' }), owner: el('input', { id: 'e-owner', value: e.owner || '' }), review: el('input', { id: 'e-rev', type: 'number', min: 1, max: 36, class: 'w90', value: e.reviewMonths == null ? '' : e.reviewMonths, placeholder: String(S.settings.reviewMonths) }), pub: el('input', { type: 'checkbox', id: 'e-pub', checked: e.public }), pubText: el('textarea', { id: 'e-pt', rows: 2, value: e.publicText || '', placeholder: 'One plain sentence buyers can read' }), notes: el('textarea', { id: 'e-notes', rows: 2, value: e.notes || '', placeholder: 'Only your team sees this' }) };
    var topics = el('datalist', { id: 'topics' }, Array.from(new Set(S.library.map(function (x) { return x.topic; }))).map(function (t) { return el('option', { value: t }); }));
    var submit = function (ev) {
      ev.preventDefault();
      act('POST', e.id ? '/api/library/' + e.id : '/api/library', { topic: f.topic.value, question: f.question.value, alts: f.alts.value, answer: f.answer.value, evidence: f.evidence.value, owner: f.owner.value, reviewMonths: f.review.value, public: f.pub.checked, publicText: f.pubText.value, notes: f.notes.value }, e.id ? 'Saved. A changed answer counts as approved today.' : 'Added to the library.').then(function (r) { if (r) { ui.edit = null; render(); } });
    };
    return el('form', { class: 'card stack wide', onsubmit: submit }, [el('h2', { text: e.id ? 'Edit answer' : 'New answer' }), topics,
      el('div', { class: 'two-col' }, [field('Topic', f.topic), field('Owner', f.owner, 'Who keeps it right')]),
      field('Question', f.question), field('Other wordings', f.alts, 'Helps matching. Vouchsafe already knows that "stored" means "at rest", "2FA" means "MFA" and so on.'), field('Answer', f.answer, 'Exactly what buyers get. Write it once, carefully.'),
      el('div', { class: 'two-col' }, [field('Evidence', f.evidence, 'The document that backs it up'), field('Review every (months)', f.review, 'Empty uses your usual setting')]),
      check('Show a short version on the trust page', f.pub), field('Short version for the trust page', f.pubText), field('Notes', f.notes),
      el('div', { class: 'row' }, [el('button', { class: 'btn primary', type: 'submit', text: e.id ? 'Save and approve' : 'Add answer' }), el('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: function () { ui.edit = null; render(); } }), e.id ? el('button', { class: 'btn small', type: 'button', text: 'Delete', onclick: function () { if (confirm('Delete this answer? Drafts that used it go back to needing an answer.')) act('DELETE', '/api/library/' + e.id).then(function () { ui.edit = null; render(); }); } }) : null])]);
  }
  function libraryPage() {
    if (ui.edit) return entryForm(ui.edit === 'new' ? null : S.library.find(function (e) { return e.id === ui.edit; }));
    var search = el('input', { id: 'lib-search', type: 'search', placeholder: 'Find an answer', value: ui.q, oninput: function () { ui.q = search.value; render(); } });
    var list = S.library.filter(function (e) { return (ui.lib === 'all' || (ui.lib === 'due' && e.due) || (ui.lib === 'public' && e.public)) && (!ui.q || (e.question + ' ' + e.answer + ' ' + e.topic).toLowerCase().indexOf(ui.q.toLowerCase()) >= 0); });
    var groups = {};
    list.forEach(function (e) { (groups[e.topic] = groups[e.topic] || []).push(e); });
    var csv = el('textarea', { id: 'lib-csv', rows: 3, placeholder: 'question,answer,topic\nDo you encrypt data at rest?,"Yes, with AES-256.",Data protection' });
    var file = el('input', { type: 'file', accept: '.csv,text/csv', onchange: function () { var f = file.files[0]; if (f) f.text().then(function (t) { csv.value = t; }); } });
    var tabs = [['all', 'All'], ['due', 'Due for review'], ['public', 'On the trust page']];
    return el('div', {}, [head('Answer library', [search, el('button', { class: 'btn primary', type: 'button', text: 'New answer', onclick: function () { ui.edit = 'new'; render(); } })], S.library.length + ' approved answers. Every draft comes from here.'),
      el('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, tabs.map(function (t) { return el('button', { type: 'button', class: ui.lib === t[0] ? 'on' : '', 'aria-pressed': ui.lib === t[0] ? 'true' : 'false', text: t[1] + (t[0] === 'due' && S.counts.due ? ' (' + S.counts.due + ')' : ''), onclick: function () { ui.lib = t[0]; render(); } }); })),
      Object.keys(groups).length ? el('div', {}, Object.keys(groups).sort().map(function (t) {
        return el('div', { class: 'card' }, [el('h2', { text: t }), el('div', {}, groups[t].map(function (e) {
          return el('div', { class: 'entry' }, [el('div', { class: 'entry-main' }, [el('b', { text: e.question }), el('p', { text: e.answer }), el('span', { class: 'meta', text: ['Approved by ' + (e.approvedBy || 'someone') + ' ' + niceDate(e.approvedAt), e.owner ? 'owner ' + e.owner : '', e.evidence ? 'evidence: ' + e.evidence : '', e.used ? 'used ' + e.used + ' time' + (e.used === 1 ? '' : 's') : ''].filter(Boolean).join(' · ') })]),
            el('div', { class: 'entry-side' }, [e.due ? el('span', { class: 'st check', text: 'Due for review' }) : null, e.public ? el('span', { class: 'st pub', text: 'On trust page' }) : null, e.due ? el('button', { class: 'btn small', type: 'button', text: 'Still right', onclick: function () { act('POST', '/api/library/' + e.id + '/reapprove', {}, 'Approved again today.'); } }) : null, el('button', { class: 'btn small', type: 'button', text: 'Edit', onclick: function () { ui.edit = e.id; render(); } })])]);
        }))]);
      })) : el('p', { class: 'card meta', text: 'No answers here.' }),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Import answers' }), el('p', { class: 'meta', text: 'A CSV with "question" and "answer" columns, and "topic" if you have it. A spreadsheet of old answers works once you check each one: importing counts as approving.' }), file, csv, el('div', {}, [el('button', { class: 'btn', type: 'button', text: 'Import', onclick: function () { act('POST', '/api/library/import', { text: csv.value }, function (r) { return 'Added ' + r.added + (r.same ? '. ' + r.same + ' were already there.' : '.'); }); } })])]),
    ]);
  }

  /* -------------------------------------------------------------- trust page */
  function trustPage() {
    var s = S.settings;
    var f = { on: el('input', { type: 'checkbox', id: 't-on', checked: s.trust.on }), intro: el('textarea', { id: 't-intro', rows: 3, value: s.trust.intro }), days: el('input', { id: 't-days', type: 'number', min: 1, max: 30, class: 'w90', value: s.trust.accessDays }) };
    var d = { name: el('input', { id: 'd-name' }), kind: el('input', { id: 'd-kind', placeholder: 'e.g. Audit report' }), access: el('select', { id: 'd-access' }, Object.keys(ACCESS).map(function (k) { return el('option', { value: k, text: ACCESS[k], selected: k === 'request' }); })), updated: el('input', { id: 'd-updated', type: 'date', value: S.today }), file: el('input', { id: 'd-file', type: 'file' }) };
    var subs = el('textarea', { id: 't-subs', rows: 4, value: S.subprocessors.map(function (x) { return [x.name, x.purpose, x.location].join(' | '); }).join('\n'), placeholder: 'Amazon Web Services | Hosting | United States' });
    var upload = async function (e) {
      e.preventDefault();
      var file = d.file.files[0];
      if (!file) { toast('Choose a file.'); return; }
      await act('POST', '/api/documents', { name: d.name.value || file.name.replace(/\.\w+$/, ''), kind: d.kind.value, access: d.access.value, updated: d.updated.value, file: file.name, data: b64(await file.arrayBuffer()) }, 'Uploaded.');
    };
    var preview = el('div', { class: 'preview' });
    call('GET', '/api/trust').then(function (t) {
      preview.innerHTML = E.pages.trustBody(t, { action: '#', fileBase: '#' });
      var form = preview.querySelector('form');
      if (form) form.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        if (!DEMO) { toast('The preview doesn\'t send. Open your trust page to try the form.'); return; }
        var fd = new FormData(form);
        try { await D.requestAccess({ name: fd.get('name'), email: fd.get('email'), company: fd.get('company'), reason: fd.get('reason'), docs: fd.getAll('docs'), agree: fd.get('agree') === '1' }); await refresh(); toast('Your request is under Requests, as the team would see it.'); location.hash = '#/requests'; } catch (err) { toast(err.message); }
      });
      preview.querySelectorAll('a[href="#"]').forEach(function (a) { a.addEventListener('click', function (ev) { ev.preventDefault(); toast('In the preview, links don\'t open.'); }); });
    });
    return el('div', {}, [head('Trust page', [s.trustUrl && !DEMO ? el('a', { class: 'btn', href: s.trustUrl, target: '_blank', rel: 'noopener', text: 'Open it' }) : null], 'A public page where buyers read how you protect data, download what\'s public and ask for the rest.'),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { trust: { on: f.on.checked, intro: f.intro.value, accessDays: f.days.value } }, 'Saved.'); } }, [
        check('The trust page is open', f.on), field('A few words at the top', f.intro), field('Download links last (days)', f.days),
        el('p', { class: 'meta', text: 'What shows: the short versions of library answers marked "Show on the trust page", your documents (not hidden ones), and your subprocessors.' + (s.trustUrl ? ' Address: ' + s.trustUrl : '') }),
        el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Save' })])]),
      el('div', { class: 'card' }, [el('h2', { text: 'Documents' }), S.documents.length ? el('div', {}, S.documents.map(function (doc) {
        var sel = el('select', { 'aria-label': 'Who can see ' + doc.name, onchange: function () { act('POST', '/api/documents/' + doc.id, { access: sel.value }, 'Saved.'); } }, Object.keys(ACCESS).map(function (k) { return el('option', { value: k, text: ACCESS[k], selected: k === doc.access }); }));
        return el('div', { class: 'entry' }, [el('div', { class: 'entry-main' }, [el('b', { text: doc.name }), el('span', { class: 'meta', text: [doc.kind, doc.file, Math.max(1, Math.round(doc.size / 1024)) + ' KB', 'updated ' + niceDate(doc.updated)].filter(Boolean).join(' · ') })]), el('div', { class: 'entry-side' }, [sel, el('button', { class: 'btn small', type: 'button', text: 'Delete', onclick: function () { if (confirm('Delete ' + doc.name + '? Links you sent stop working for it.')) act('DELETE', '/api/documents/' + doc.id); } })])]);
      })) : el('p', { class: 'meta', text: 'No documents yet.' })]),
      el('form', { class: 'card stack wide', onsubmit: upload }, [el('h2', { text: 'Add a document' }), el('div', { class: 'two-col' }, [field('Name', d.name), field('Kind', d.kind)]), el('div', { class: 'inline' }, [field('Who can see it', d.access), field('Last updated', d.updated)]), field('File', d.file, 'Up to 15 MB. A PDF is best.'), el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Upload' })])]),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/subprocessors', { list: subs.value.split('\n').map(function (l) { var p = l.split('|'); return { name: (p[0] || '').trim(), purpose: (p[1] || '').trim(), location: (p[2] || '').trim() }; }) }, 'Saved.'); } }, [el('h2', { text: 'Subprocessors' }), field('One per line: company | what for | where', subs), el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Save' })])]),
      el('div', { class: 'card' }, [el('h2', { text: 'Preview' }), preview]),
    ]);
  }

  function requestsPage() {
    var docName = function (id) { var d = S.documents.find(function (x) { return x.id === id; }); return d ? d.name : 'a deleted document'; };
    var LABEL = { new: 'Waiting', approved: 'Approved', declined: 'Declined', revoked: 'Link stopped' };
    return el('div', {}, [head('Requests', [], 'People who asked for documents on your trust page. Check who they are before you approve.'),
      S.requests.length ? el('div', { class: 'card' }, S.requests.map(function (r) {
        var expired = r.state === 'approved' && Date.parse(r.expires) <= now();
        return el('div', { class: 'entry' }, [el('div', { class: 'entry-main' }, [el('b', { text: r.name + ', ' + r.company }), el('span', { class: 'meta', text: r.email + ' · asked ' + ago(r.at) }), el('p', { text: r.docs.map(docName).join(', ') }), r.reason ? el('p', { class: 'meta', text: '"' + r.reason + '"' }) : null,
          r.state === 'approved' ? el('span', { class: 'meta', text: (expired ? 'Link expired ' : 'Link works until ') + niceDate(r.expires) + ' · downloaded ' + r.downloads + ' time' + (r.downloads === 1 ? '' : 's') + ' · approved by ' + r.by }) : null,
          r.copyLink ? el('div', { class: 'linkbox' }, [el('code', { text: r.copyLink }), el('button', { class: 'btn small', type: 'button', text: 'Copy', onclick: function () { copy(r.copyLink); } })]) : null]),
          el('div', { class: 'entry-side' }, [el('span', { class: 'st ' + (expired ? 'gap' : r.state), text: expired ? 'Expired' : LABEL[r.state] }),
            r.state === 'new' ? el('button', { class: 'btn small primary', type: 'button', text: 'Approve and send', onclick: function () { act('POST', '/api/requests/' + r.id, { approve: true }, function (x) { return x.link ? 'Approved. Mail isn\'t set up, so copy the link to them.' : 'Approved. ' + r.name.split(' ')[0] + ' gets an email with the link.'; }); } }) : null,
            r.state === 'new' ? el('button', { class: 'btn small', type: 'button', text: 'Decline', onclick: function () { act('POST', '/api/requests/' + r.id, { approve: false }, 'Declined. Nothing was sent.'); } }) : null,
            r.state === 'approved' && !expired ? el('button', { class: 'btn small', type: 'button', text: 'Stop the link', onclick: function () { act('POST', '/api/requests/' + r.id + '/revoke', {}, 'The link doesn\'t work any more.'); } }) : null])]);
      })) : el('p', { class: 'card meta', text: 'No requests yet.' }),
    ]);
  }

  /* ---------------------------------------------------------- settings, logs */
  function settingsPage() {
    var s = S.settings;
    var inp = function (id, v, extra) { return el('input', Object.assign({ id: id, value: v == null ? '' : String(v) }, extra || {})); };
    var f = { company: inp('s-company', s.company), website: inp('s-web', s.website, { placeholder: 'https://' }), contact: inp('s-contact', s.contactEmail, { type: 'email' }), you: inp('s-you', s.you, { placeholder: 'Your name, for "approved by"' }), review: inp('s-review', s.reviewMonths, { type: 'number', class: 'w90' }), matchAt: inp('s-match', s.matchAt, { type: 'number', step: '0.05', class: 'w90' }), checkAt: inp('s-check', s.checkAt, { type: 'number', step: '0.05', class: 'w90' }),
      mHost: inp('s-m-host', s.mail.host), mPort: inp('s-m-port', s.mail.port, { type: 'number', class: 'w90' }), mUser: inp('s-m-user', s.mail.user), mPass: el('input', { id: 's-m-pass', type: 'password', autocomplete: 'off', placeholder: s.mail.pass ? 'Saved. Type a new one to change it.' : '' }), mFrom: inp('s-m-from', s.mail.from, { placeholder: 'Acme Security <security@acme.com>' }),
      cKey: el('input', { id: 's-c-key', type: 'password', autocomplete: 'off', placeholder: s.claude.key ? 'Saved. Paste a new one to change it.' : '' }), cModel: inp('s-c-model', s.claude.model, { placeholder: 'A model ID from Anthropic\'s docs' }) };
    var submit = function (e) { e.preventDefault(); act('POST', '/api/settings', { company: f.company.value, website: f.website.value, contactEmail: f.contact.value, you: f.you.value, reviewMonths: f.review.value, matchAt: f.matchAt.value, checkAt: f.checkAt.value, mail: DEMO ? undefined : { host: f.mHost.value, port: f.mPort.value, user: f.mUser.value, pass: f.mPass.value, from: f.mFrom.value }, claude: DEMO ? undefined : { key: f.cKey.value, model: f.cModel.value } }, 'Saved.'); };
    return el('form', { onsubmit: submit }, [head('Settings', [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Your company' }), el('div', { class: 'two-col' }, [field('Company', f.company), field('Website', f.website)]), el('div', { class: 'two-col' }, [field('Security contact email', f.contact, 'On the trust page'), field('Your name', f.you)])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Answers' }), el('div', { class: 'inline' }, [field('Review answers every (months)', f.review), field('Draft when the match is at least', f.matchAt), field('Ask to check from', f.checkAt)]), el('p', { class: 'meta', text: 'A match is how much of the question\'s wording an answer shares, from 0 to 1. Above the first level, Vouchsafe drafts the answer; between the two, it drafts it and asks you to check; below, it leaves the question for you. An answer due for review is always marked to check.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Email, for document links' }), DEMO ? el('p', { class: 'note', text: 'In the demo, nothing is sent.' }) : null, el('div', { class: 'two-col' }, [field('SMTP server', f.mHost), field('Port', f.mPort, '465 or 587')]), el('div', { class: 'two-col' }, [field('User name', f.mUser), field('Password', f.mPass)]), field('From', f.mFrom), el('p', { class: 'meta', text: 'Without mail, approving a request gives you a link to copy to the person.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Claude, for harder matches (optional)' }), el('div', { class: 'two-col' }, [field('Claude API key', f.cKey), field('Model', f.cModel)]), el('p', { class: 'meta', text: 'For questions that word matching can\'t settle, Claude reads the question and your closest library answers and says which one fits, or that none does. It never writes an answer, and what it picks waits for your approval. Each question it reads is sent to Anthropic with your library answers that might fit.' })]),
    ]);
  }
  function logsPage() {
    return el('div', {}, [head('Logs'), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { return el('tr', {}, [el('td', { class: 'meta nowrap', text: ago(l.at) }), el('td', { class: l.level === 'warn' ? 'bad-text' : '', text: l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vouchsafe': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { ui.open = null; ui.edit = null; render(); $('main').focus(); });
  async function start() {
    try { if (DEMO) await demoSetup(); else S = await call('GET', '/api/state'); render(); } catch (e) { if (!$('login').hidden) return; toast(e.message); }
  }
  start();
})();
