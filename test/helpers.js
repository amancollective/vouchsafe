import { Store } from '../src/store.js';
import { Vouchsafe } from '../src/core.js';
import * as sim from '../src/sim.js';
import zlib from 'node:zlib';

export const NOW = sim.DEMO_NOW;
/** Vouchsafe with the demo company, and a sender that records the email that would have gone out. */
export async function demo({ setup = true, now = NOW, matcher = null } = {}) {
  const clock = { t: now };
  const sent = [];
  const send = { email: async (server, m) => { sent.push({ to: m.to, subject: m.subject, text: m.text }); } };
  const v = await Vouchsafe.create({ store: new Store({ now: () => clock.t }), now: () => clock.t, secret: 'test', send, demo: true, matcher, publicUrl: 'https://trust.example', inflate: (d) => zlib.inflateRawSync(d) });
  let d = {};
  if (setup) d = await sim.demoSetup(v, clock);
  v.demo = false;
  v.settings.mail = { host: 'smtp.example', port: 587, user: 'u', pass: await v.seal('p'), from: 'Larchmont Security <security@larchmont.example>' };
  return { v, clock, sent, ...d };
}
