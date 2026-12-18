// Offline manifest validation using the validator bundled inside @forge/cli (no login, no network).
// This is the same @forge/manifest package that `forge lint` / `forge deploy` use for local checks;
// `forge lint` additionally needs a login (see lint-run1.txt), so this is what can be checked offline.
// Usage: node validate-manifest.cjs <dir-containing-manifest.yml>
const path = require('node:path');
const { validate } = require('@forge/cli/node_modules/@forge/manifest');
const dir = path.resolve(process.argv[2] || '.');
process.chdir(dir);
validate(false).then((r) => {
  console.log('dir:', dir);
  console.log('success:', r.success);
  for (const e of r.errors || []) console.log('ERROR:', e.message, e.reference ? '(' + e.reference + ')' : '', e.level || '');
  for (const w of r.warnings || []) console.log('WARN:', w.message || JSON.stringify(w));
  for (const k of Object.keys(r)) if (!['success', 'errors', 'warnings', 'manifestObject'].includes(k)) console.log('other key:', k);
}).catch((e) => { console.log('THROWN:', e && e.message ? e.message : e); process.exit(2); });
