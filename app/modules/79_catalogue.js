'use strict';
// Data Catalogue: which datasets each tool needs, the synthetic version, the real-source plan, and the collector agent per dataset.
const { q } = require('../lib/db'); const collectors = require('../lib/collectors'); const agents = require('../lib/agents');
function register(router) {
  router.get('/catalogue', null, ({ tenant }) => {
    const C = collectors.CATALOGUE; agents.ensureAgents(tenant);
    const rows = q.all('SELECT key,enabled,status,last_run FROM agents WHERE tenant_id=?', tenant), by = Object.fromEntries(rows.map(a => [a.key, a]));
    const datasets = C.datasets.map(d => { const a = by['collect_' + d.key] || null;
      return { ...d, synthetic_rows: collectors.counts(d, tenant), agent: { key: 'collect_' + d.key, enabled: a ? !!a.enabled : null, status: a ? a.status : null, last_run: a ? a.last_run : null } }; });
    return { rule: C.rule, datasets, tools: C.tools, note: 'Row counts are for the synthetic demo workspace. Real-source status says whether real collection is possible today.' };
  });
}
module.exports = { register };
