// Prints required properties and Preview/deprecated hints per module key from the schema bundled in @forge/cli 14.2.0.
const s = require('@forge/cli/node_modules/@forge/manifest/out/schema/manifest-schema.json');
const mods = s.definitions.ModuleSchema.properties;
const want = ['jira:issuePanel','jiraServiceManagement:portalRequestDetailPanel','jira:globalPage','trigger','scheduledTrigger','webtrigger','rovo:agent','action','function','rovo:skill','rovo:mcp'];
const deref = (n) => { if (n && n.$ref) { const p = n.$ref.replace('#/', '').split('/'); return p.reduce((a, k) => a && a[k], s); } return n; };
for (const k of want) {
  const m = mods[k];
  if (!m) { console.log(k, '-> NOT IN SCHEMA'); continue; }
  let item = deref(m.items || m);
  const alts = item.oneOf || item.anyOf;
  const variants = alts ? alts.map(deref) : [item];
  console.log('\n' + k, '(' + (m.description ? m.description.slice(0, 100) : '') + ')');
  variants.forEach((v, i) => {
    console.log('  variant', i, 'required=', JSON.stringify(v.required || []), 'props=', Object.keys(v.properties || {}).join(','));
    for (const [pk, pv] of Object.entries(v.properties || {})) { const d = (pv.description || '') + ' ' + (pv.title || ''); if (/preview|deprecat|experimental|early access/i.test(d)) console.log('    note', pk, ':', d.trim().slice(0, 140)); }
  });
  const d = (m.description || '') + (item.description || '');
  if (/preview|deprecat|experimental|early access/i.test(d)) console.log('  MODULE NOTE:', d.slice(0, 200));
}
console.log('\nruntime names:', JSON.stringify((s.definitions?.AppSchema || s.properties.app)?.properties?.runtime?.properties?.name));
