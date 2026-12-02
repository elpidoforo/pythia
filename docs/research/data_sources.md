# Pythia data-source registry (Cyprus pilot)
2 December 2026 | 31 sources | machine-readable: `data_sources.json`, app seed: `app/seed/sources_registry.json`

Evidence labels: club-confirmed / vendor-described / research-method / regulatory / unknown. No club-confirmed evidence was gathered in this pass. Terms were read from each source's own published pages where the fetcher could open them; the web fetcher could not open several pages (listed at the end), so "unknown" is used rather than a guess. "Cyprus coverage: confirmed" means a page showing Cyprus fixtures or competition data was seen; it does not mean events, video or tracking exist.

## Headline findings
- Only 8 of 31 sources show Cyprus data in what was opened, and all 8 are fixtures/results, competition or aggregate level (openfootball, TheSportsDB, Sofascore, FotMob, FootyStats, CFA, UEFA, FIFA TMS aggregates). No paid event, video or tracking vendor has publicly confirmed Cyprus First Division coverage. Every vendor coverage claim requires a fixture-level sample manifest (as Sprint 03 proposed).
- Free and open licences are rare: only openfootball (CC0) and Wikidata (CC0) are clearly permissive. Everything else is restricted, prohibited or unread.
- Several well-known free sources prohibit what a platform would do with them (FBref, UEFA, FotMob, Sofascore, Sportmonks ToS, Sportradar display-only).

## What to combine first (ranked)

**1. Free/open identity and baseline layer (build now, low legal risk)**
1. Wikidata plus Reep (CC0) as the player/club identity spine. Measure Cypriot completeness before relying on it. Use only Wikidata-sourced Reep rows until the Opta-sourced rows are cleared (Reep README says gaps are filled from Opta's F1 player database).
2. openfootball `cyprus` folder (CC0) for fixtures/results history, after checking last-commit freshness.
3. TheSportsDB (free key, 30 req/min) as a cross-check for current fixtures/results. Licence unread; treat as a validator, not a stored source. Its Cyprus page lists 14 teams for a 12-team league, so it needs reconciliation.
4. ClubElo for team-strength priors, only after terms are read (none found).
5. StatsBomb open data to prototype and validate models (Sprint 04 M01-M02). It has no Cyprus data and its commercial licence file was not read.

**2. Official fixture denominator layer**
- CFA is the only independent record of which Cyprus fixtures were played (2026/27 first-phase schedule published 24 July 2026, from Sprint 03). No API or licence found. Action: ask the CFA in writing for a fixture/result feed, the 2026/27 registration regulations and a data-use licence. Until then, use manual reading and reconcile against openfootball and TheSportsDB. Do not bulk-copy.
- UEFA.com and FIFA TMS are context only. UEFA terms prohibit scraping and database building. FIFA TMS public data is aggregate and rounded, so it cannot support player-level work.

**3. Paid event/video layer to sample, not buy (ordered by evidence)**
1. Hudl Wyscout: only vendor with any historical Cyprus indication (a 2023 Greek analysis, secondary, Sprint 03). Request a licensed sample manifest for Cyprus First Division plus two feeder leagues. Ask for multi-club display, derived-rating and post-termination terms in writing.
2. Opta, Impect, Driblab, SkillCorner: coverage claims name no country; each must supply a Cyprus fixture list. Driblab on-demand tagging and SkillCorner custom feeds are the only routes where coverage is made rather than found.
3. Hudl Statsbomb: likely no domestic coverage; useful only for the free Wyscout-Statsbomb ID mapping if both APIs are held.
4. Sportmonks/API-Football: cheap fixtures/lineups API tier. Only after written commercial licences (Sportmonks ToS says non-commercial and bans storage).
5. Feeder leagues: Genius Sports holds exclusive betting-data rights for the Greek Super League and Israeli league (press, Aug 2025); this shows who controls those leagues' official data, not a scouting source.

## Licence red flags
- **Sportmonks ToS:** use limited to "personal and non-commercial" purposes; storage prohibited without consent; no making data available via APIs. Contradicts plan marketing. Get it in writing.
- **Sportradar (non-betting):** display-only on named properties; no derivative works; destroy historical data on termination; trial non-commercial.
- **SkillCorner standard T&Cs (2023):** permitted use defined per Work Order; no sublicensing or derivative works; derived material deleted on termination.
- **Hudl Organisation ToS (9 Feb 2026 PDF):** internal use only; no redistribution to third parties; no training ML/AI on content; deletion of downloads at term end. This text is amateur-sport oriented, so professional Wyscout order forms may differ. A multi-club platform needs an explicit grant.
- **FBref:** bans building competing databases and AI training; 10 requests/min cap; Opta terminated Sports Reference's advanced feed in January 2026 (press; Sports Reference denies breach). Do not build on FBref.
- **UEFA.com:** no scraping, no database building, non-commercial licence only (s6.2).
- **FotMob:** scraping, bulk retrieval and commercial use need written consent.
- **Sofascore:** says its data cannot be offered as an API because of provider agreements; no licence exists.
- **football-data.org:** attribution required; cannot keep referencing data after cancellation; account data deleted on end of subscription.
- **Reep:** CC0 label but includes Opta-sourced rows; unresolved.
- **Derived-data pattern:** deletion-on-termination clauses (SkillCorner, Sportradar, Hudl, football-data.org) conflict with keeping a dated recommendation history. Negotiate retention of derived scores or store only licensed-permitted fields.
- **Personal data:** player-level data is personal data under GDPR [regulatory; not verified with counsel; CFA/legal confirmation needed].

## Could not be verified, and what would verify it
| Item | Why unknown | What would verify |
|---|---|---|
| Transfermarkt terms and Cyprus page | Site blocked earlier and not located in search | Read terms page in a browser; ask for a licence |
| football-data.co.uk terms and Cyprus | Fetch blocked | Open data page in a browser |
| API-Football terms | Terms page failed to load twice | Open in a browser; test `/leagues?country=Cyprus` |
| football-data.org paid tiers/prices and Cyprus | Pricing page blocked; free list from a third party | Open pricing page |
| ClubElo terms and Cyprus | Only wrapper docs read | Read clubelo.com; query the API for country CYP |
| Understat coverage and terms | No official page opened | Open site; likely not Cyprus |
| StatsBomb open data LICENSE.pdf, competition list | PDF/JSON not read | Read both |
| CFA site terms, data feed, registration data | cfa.com.cy blocked; Sprint 03 page not reopened | Email the CFA; read terms page |
| TheSportsDB terms; premium price | Terms page blocked | Open terms and pricing pages |
| Wyscout current Cyprus coverage, price, professional terms | No coverage page opened; price not published on pages opened | Sample manifest and order form |
| Opta/Impect/Driblab/SkillCorner/InStat football/SciSports Cyprus coverage and terms | Coverage lists not public | Written coverage-request responses |
| Sportradar coverage matrix for Cyprus | Matrix not opened | Open Coverage Matrix / request trial key |
| Reep v1 and Cypriot completeness | v0 frozen; v1 not opened | Count rows by nationality in the CSV |
| Wikidata Cypriot completeness | Not measured | SPARQL count |
| FIFA TMS club-level access | Public pages only aggregate | Check regulations / ask CFA |
| UEFA Cyprus ranking | Dynamic page (Sprint 03 gap) | Read in browser |
| Identity key formats for Opta, Sportradar, SkillCorner, Impect | Not in pages opened | API docs after contract |
| Sofascore/FotMob terms of service (Sofascore) | Sofascore ToS not opened (FotMob read) | Read in browser |

Prices stated only where an official page showed them (Sportmonks plans, API-Football request quotas without prices, Sports Reference custom data minimum). All other prices are "unknown".
