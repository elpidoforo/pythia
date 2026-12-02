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
