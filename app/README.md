# Pythia app (concept build)

Zero-dependency Node 22 app (`node:http`, `node:sqlite`, vanilla JS). **All data is synthetic**; the guide and chat are scripted, not a live AI.

Run: `cd app && npm start` (port `PORT`, data in `DATA_DIR`). Test: `npm test`.

## What exists
Brief Builder (lock, versions), Sealed Club List, Funnel Tracker, Decision Log, independent-first scoring, Arbitration Log, Flags, Video verdicts, league translation, Destination Forecaster (abstains below gate, split-conformal interval, baseline), Fee & Wage Scenarios, Validation Ledger, Identity Resolver, Coverage Auditor, Sources & Rights register, Club-owned Export, Recruitment Vortex, scripted Guide and Chat, hash-chained audit log, role permissions.

## Added in the second build
Nemesis-style shell (grouped floating menu, welcome pop-up, EN/EL for shell/menu/home only, chart kit), Role Profile Studio, Opposition Pack, Coach Evidence Sheet, Alerts, Squad Succession, Availability, Pitch Stack, Data Feeds (open-data connectors, tested on fixtures only; never run on real data yet), Data Atlas (31 real sources researched 2 Dec 2026, see docs/research/data_sources.md).

## Not built yet
Real data connectors, real AI agents/chat, Greek/English switch, Greek text inside individual pages, alert scheduler, authentication (the role switcher is a demo control, not security), multi-tenant onboarding.

Forecast numbers come from synthetic data and are not evidence the method works on real football data.

## Agents
Collection agents (module 76, `lib/agents.js`, page Agents under Data) collect and propose; a person approves or rejects every proposal. They never decide anything and never change exportability.

| Agent | What it does | Network | Default |
| --- | --- | --- | --- |
| fixtures | openfootball (CC0) fixtures via the feeds layer into t_open | raw.githubusercontent.com | disabled |
| identity | Wikidata (CC0) Cypriot association-football players into `open_people` (t_open) | query.wikidata.org | disabled |
| licence | proposes a review when a `sources.renewal_date` is within the window | none | enabled |
| coverage | compares `open_fixtures` with a complete double round-robin for the teams seen; records gaps as proposals | none | enabled |
| scout | proposes sources from `seed/sources_registry.json` that are not in `sources` (never prohibited or restricted ones); no crawling | none | enabled |
| alerts | calls the alerts evaluation for the workspace | none | enabled |

Environment variables:
- `PYTHIA_AGENTS=on` starts the in-process scheduler (a tick every minute, runs due agents one at a time). Unset or any other value: no scheduler (tests never set it). "Run now" works without the scheduler.
- `PYTHIA_AGENT_INTERVAL_<KEY>` minutes between runs, e.g. `PYTHIA_AGENT_INTERVAL_FIXTURES=720` (defaults: fixtures 1440, identity 10080, licence 1440, coverage 1440, scout 10080, alerts 60). A failed run waits a full interval; there is no retry loop.
- `PYTHIA_AGENT_MAX_RUN_SEC` runtime cap per run (default 120). Response size is capped by the feeds layer (5 MB per fetch).
- `PYTHIA_AGENT_CYPRUS_PATHS` comma-separated openfootball/europe Football.TXT files for the fixtures agent (default `cyprus/2023-24_cy1.txt,cyprus/2024-25_cy1.txt,cyprus/2024-25_cycup.txt`; the folder listing was seen on 2 Dec 2026). `PYTHIA_AGENT_FIXTURES_PATH`, if set, makes the agent read one openfootball football.json file instead.
- `PYTHIA_WIKIDATA_MAX_PAGES` (default 3 pages of 500 rows), `PYTHIA_WIKIDATA_DELAY_MS` (default 1500), `PYTHIA_CONTACT` (put a contact URL or email in the Wikidata User-Agent; please set it).
- `PYTHIA_AGENT_LICENCE_DAYS` (default 270), `PYTHIA_AGENT_SCOUT_BATCH` (new source proposals per run, default 8).
- Allow-list: fetches go only through `lib/feeds.js`, https only, hosts `raw.githubusercontent.com` and `query.wikidata.org`. Unknown terms mean disabled by default. Approving a source proposal adds it to `sources` with `export_allowed=0`; rejecting needs a reason. Every run, toggle and decision is written to the audit log.
- Permissions: `agents.view` (sporting director, analyst, admin), `agents.run` (analyst, admin), `agents.decide` (sporting director, admin; also needed to enable/disable an agent).

Status: the fixtures and identity agents have been exercised only against fixtures. They have never been run live. A run made with an injected fetch is stamped `[not live: injected fetch]` and does not remove the page banner.
