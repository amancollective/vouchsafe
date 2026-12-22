// A made-up software company, Larchmont Data, with an answer library, two questionnaires, a
// trust page and a few access requests. For the demo and the tests. Everything here is invented.
import { writeXlsx } from './xlsx.js';

export const DEMO_NOW = Date.parse('2026-12-16T16:20:00Z');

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
export async function demoSetup(v, clock) {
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
