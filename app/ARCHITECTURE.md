# Pythia app contract (read before editing)

Stack: Node 22, `node:http`, `node:sqlite`, no npm packages (network installs are not available). Vanilla JS front end.

## Backend
- A module is `modules/NN_name.js` exporting `register(router)`. Auto-loaded in filename order. Own tables via `migrate('unique_name', sql)` from `lib/db.js`. Every row carries `tenant_id`. Seed demo rows only through a function the module owns and calls once, guarded by "table empty", using the `rng` from `lib/util.js` (deterministic) and tenant `t_demo`.
- Routes: `router.get|post|del(pattern, perm, handler)`; handler gets `{user, tenant, params, query, body}` and returns JSON. Throw `HttpError(status,msg,extra)`. Perm strings are in `lib/auth.js` (add new ones there, to the right roles; do not remove any).
- Every write calls `audit.log(tenant, user.id, action, entity, id, payload)`.
- Existing numbering: 10 briefs, 20 scoring, 30 forecast, 40 rights, 50 guide. New agents use these ranges: 60-64 feeds/data, 65-69 tools A, 70-74 tools B, 75-79 UI/support.
- Tests: add `test/<name>.test.js` and add the filename to the `test` script in `package.json` (append, keep the others). Run `npm test`.

## Honesty rules (non-negotiable)
- Synthetic data is tagged `is_synthetic: true` in API responses and shown with the `PY.syn` pill. Never mix synthetic and real/open data in one table or chart; real/open data goes in its own tenant `t_open` and is labelled with its source and licence.
- Evidence labels: club-confirmed / vendor-described / research-method / proposed for our product / unknown. Unknown is a value, never zero. Models abstain with a reason below their gate. No invented statistics, no fake validation numbers, no real player or club names in synthetic data.
- Never claim a feature works on real football data unless it was run on real data in this session.

## Front end
- `public/js/app.js` is the shell. Do NOT edit it (the UI agent owns it). Add pages as `public/js/pages/<name>.js` which call:
  `PY.register(key, 'Menu label', order, 'Group', async () => { PY.shell(key, html); wire events });`
  Helpers on `window.PY`: `$ esc dt syn head(title, sub) shell(route, html) api(path, body?, method?) state msg(el, err) USERS me render`.
  Orders: Home 0, Brief 10, Scouting 20, Forecast 30, Funnel 40, Vortex 50, Sources 60, Ledger 70, Chat 90. New pages pick unused numbers (e.g. 15, 25, 35, 55, 65, 75, 85).
- Style: use classes from `public/css/screens.css` (card, kpi, pill p-teal/p-gold/p-red, row, grid2, grid3, form, banner, table). Own CSS goes in `public/css/<name>.css`, linked from the page file by appending a `<link>` once. Charts: write small inline-SVG or canvas helpers inside your page file; no libraries.
- All API calls go through `PY.api`. API prefix is `/api` and is added for you.

## Run
`DATA_DIR=/tmp/x PYTHIA_DB=/tmp/x/t.db PORT=8200 node --no-warnings server.js` (pick your own port and temp dir to avoid collisions with other agents). Screenshots with Python Playwright (installed).
Do not run git commands; the lead commits.
