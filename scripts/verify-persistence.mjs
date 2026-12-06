#!/usr/bin/env node
/**
 * Does the deployed database actually persist? SQLite on a serverless filesystem usually does NOT.
 *
 *   node scripts/verify-persistence.mjs write https://your-site.example/api      -> registers a marker user, saves its id/email in .persistence-marker.json
 *   (wait: trigger a redeploy, or wait 30+ minutes so serverless instances recycle)
 *   node scripts/verify-persistence.mjs check https://your-site.example/api      -> logs in as that user; PASS only if it still exists
 *
 * Creates one throw-away BUYER account on the target. Do not point it at a database you care about.
 */
import fs from 'node:fs';
const [mode, api] = process.argv.slice(2);
const file = '.persistence-marker.json';
if (!['write', 'check'].includes(mode) || !api) { console.error('usage: verify-persistence.mjs write|check <api-base-url>'); process.exit(2); }
const post = (p, b) => fetch(api.replace(/\/$/, '') + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });

if (mode === 'write') {
  const email = `persist-${Date.now()}@example.invalid`; const password = 'Persist-' + Math.random().toString(36).slice(2, 12);
  const r = await post('/auth/register', { name: 'Persistence Check', email, password, role: 'BUYER', state: 'Maharashtra', district: 'Pune' });
  if (r.status !== 201 && r.status !== 200) { console.error('FAIL  could not register:', r.status, await r.text()); process.exit(1); }
  fs.writeFileSync(file, JSON.stringify({ email, password, api, writtenAt: new Date().toISOString() }));
  console.log('WROTE marker user', email, '- now redeploy or wait, then run: check');
} else {
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  const r = await post('/auth/login', { email: m.email, password: m.password });
  if (r.status === 200) console.log(`PASS  marker user written ${m.writtenAt} still exists: the database persisted.`);
  else { console.error(`FAIL  login returned ${r.status}: the marker user is gone. The database is NOT persistent. Use Postgres or label the site a read-only demo.`); process.exit(1); }
}
