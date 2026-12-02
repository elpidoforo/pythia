'use strict';
// Collection agents: endpoints. Agents collect and propose; humans approve (agents.decide).
const { HttpError } = require('../lib/util');
const agents = require('../lib/agents');
function register(router) {
  router.get('/agents', 'agents.view', ({ tenant, user }) => ({
    is_synthetic: false, scheduler: { on: agents.schedulerRunning(), env: 'PYTHIA_AGENTS=on starts it', tick_seconds: 60 }, live: agents.liveStatus(tenant),
    can: { run: user.perms.includes('agents.run'), decide: user.perms.includes('agents.decide') },
    notice: 'Agents collect and propose. A human approves or rejects every proposal.', agents: agents.listAgents(tenant) }));
  router.get('/agents/summary', 'agents.view', ({ tenant }) => agents.summary(tenant));
  router.get('/agents/runs', 'agents.view', ({ tenant, query }) => ({ runs: agents.listRuns(tenant, { limit: +query.limit || 50, agent: query.agent }) }));
  router.get('/agents/proposals', 'agents.view', ({ tenant, query }) => ({ proposals: agents.listProposals(tenant, { status: query.status, limit: +query.limit || 200 }) }));
  router.post('/agents/proposals/:id/approve', 'agents.decide', ({ tenant, user, params, body }) => ({ proposal: agents.decide(tenant, user, params.id, 'approve', body && body.reason) }));
  router.post('/agents/proposals/:id/reject', 'agents.decide', ({ tenant, user, params, body }) => ({ proposal: agents.decide(tenant, user, params.id, 'reject', body && body.reason) }));
  router.post('/agents/:key/run', 'agents.run', async ({ tenant, user, params }) => {
    const r = await agents.runAgent(tenant, params.key, { actor: user.id });
    if (r.status === 'error') throw new HttpError(502, `Agent run failed: ${r.error}`, { run_id: r.id });
    return r;
  });
  router.post('/agents/:key/toggle', 'agents.decide', ({ tenant, user, params, body }) => agents.setEnabled(tenant, user, params.key, body && typeof body.enabled === 'boolean' ? body.enabled : undefined));
  agents.start();
}
module.exports = { register };
