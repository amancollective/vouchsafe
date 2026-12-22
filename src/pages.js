// The public pages: your trust page, and the page a download link opens. Plain HTML with no
// scripts. Everything on them comes from what you chose to show; nothing else from your library.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const para = (s) => esc(s).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
const nice = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><link rel="stylesheet" href="/trust.css"></head><body>${body}</body></html>`;
}

/** The trust page's content. note is a line to show at the top, such as "Thanks, we'll be in touch." */
export function trustBody(t, { note = '', error = '', action = '/trust/request', fileBase = '/trust/files/' } = {}) {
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

export const trustPage = (t, opts) => page(`${t.company} · Trust center`, trustBody(t, opts));

export function closedPage() { return page('Trust center', '<main class="trust"><h1>This trust page isn\'t open</h1><p>Ask the company\'s security team for what you need.</p></main>'); }

/** The page a download link opens: the documents this person was given. */
export function downloadsPage(company, r, docs, token) {
  return page(`${company} · Your documents`, `<main class="trust"><header class="t-head"><p class="t-kicker">Trust center</p><h1>${esc(company)}</h1><p>Hi ${esc(r.name.split(' ')[0])}, here are the documents you asked for. This link works until ${esc(nice(r.expires.slice(0, 10)))}. Please keep them confidential, as you agreed.</p></header>
<ul class="t-docs">${docs.map((d) => `<li><span class="t-doc"><span class="t-doc-name">${esc(d.name)}</span><span class="t-doc-meta">${esc(d.kind || 'Document')} · updated ${esc(nice(d.updated))}</span></span><a class="t-btn" href="/trust/d/${esc(token)}/${esc(d.id)}">Download</a></li>`).join('')}</ul></main>`);
}

export function expiredPage() { return page('Link expired', '<main class="trust"><h1>This link doesn\'t work any more</h1><p>Download links last a few days. Ask for the documents again on the trust page.</p><p><a class="t-btn" href="/trust">Go to the trust page</a></p></main>'); }
