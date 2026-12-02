# Football data, scouting video and Cyprus coverage
2 December 2026 | Checkpoint 03 | Product and procurement evidence for a Cyprus recruitment pilot

## Procurement decision
Shortlist Wyscout first for a domestic data and video sample. A Greek-language analysis published on 4 December 2023 used Wyscout to compare Cypriot first-division teams, including APOEL, Aris Limassol, Pafos, Omonia and Anorthosis. It discussed expected goal difference and other performance indicators. This is historical evidence of data for domestic league matches. A separate interview with Enosis Neon Paralimniou academy staff describes submitting games for analysis in the Hudl/Wyscout ecosystem. That is a club workflow, not an entitlement to other academies’ footage. [1,2]

The CFA published the 2026/27 first-phase fixture schedule on 24 July 2026. Use the official schedule, updated for played, postponed and abandoned games, as an independent denominator. AnySport separately advertises a Cyprus first-division feed and publishes 2025/26 standings. It is a candidate for a low-cost fixture and result reconciliation source, subject to licence and accuracy checks. These sources establish that domestic competition information exists. Neither establishes which tracking or event product covers each fixture. [3,4]

## Coverage and workflow audit

| Product | Publicly documented capability | What is actually established for Cyprus | Commercial or technical dependency |
|---|---|---|---|
| Hudl Wyscout | Filter and compare players, inspect tagged actions in context, open full matches, shortlist and report. Its business data API advertises an OpenAPI specification. [5,6] | Historic domestic league performance data and an academy’s own upload workflow [1,2]. Current match-by-match video, events, archive depth, women's and youth catalogue remain unverified. | Video library, data APIs, download allowances and onward use require separate scope checks. Hudl says coverage and history vary by competition and package. |
| Hudl Statsbomb | Event data API, custom weighted search profiles, playlists and visual reports. The 360 product captures visible player positions at on-ball events. Broadcast tracking is a separate continuous-position product. [8] | No public evidence reviewed established domestic Cyprus 2026/27 event, 360 or tracking coverage. An appearance by a Cyprus club in UEFA competition would establish only the specific fixture and product. | Wyscout video is available when included in the package. Hudl documents a cross-product ID service for joint API subscribers; see below. [7,8] |
| Stats Perform Opta | Structured sports data feeds; Opta Vision synchronises event data and player tracking. Its documented process includes modelling players outside the camera frame and human quality review. [10,11] | Domestic 2026/27 fixtures, league phases, detailed events and Vision tracking were not confirmed for a named Cypriot fixture in the reviewed supplier sources. | Price feed, depth, competition, season and historic archive separately. Coverage of basic scores cannot qualify a fixture for tactical tracking. |
| SkillCorner | Its SDK documents standard data and custom-video endpoints. For custom physical output it can select a tactical, clean or broadcast feed. The provider directs buyers to request a competition inventory. [12,13] | Cyprus domestic competition, season and fixture completeness were unverified publicly. A custom-feed service is a potential way to process permitted film. | Verify feed eligibility, input ownership, off-camera inference, match failure reports, metric version and export rights. Do not sell off-ball features before a sample passes. |
| Driblab | Platform filters, customisable league packages and data export via API and files. The firm describes client API documentation and an on-demand youth service that ingests recorded competition games. [14–16] | No current domestic Cyprus event or tracking inventory established. On-demand examples are from other markets. | Distinguish catalogue access from bespoke collection. Agree source video, tagging definition, historic backfill, turnaround, corrections and commercial output. |

## One integration shortcut with a precise limit
Hudl's cross-product mapping API maps competitions, teams, matches and players between Wyscout and Statsbomb in either direction. Hudl says the service comes without an additional charge for customers subscribing to both APIs. The announcement does not establish event-to-event mappings, media licences, complete competition overlap or accurate frame-level synchronisation. Preserve unmatched records. Validate the video timebase separately. [7]

## Rights for a multi-club service
Hudl's public organisational terms grant limited internal-use access to the organisation and its authorised users, subject to the agreement. Hudl also markets a business API to third-party platforms. Taken together, these are reasons to obtain the intended business grant explicitly. A scout's ability to watch footage in an account cannot establish a consultancy's right to send clips to multiple clients. The CFA’s historic benchmarking report also documents multiple domestic broadcast-rights arrangements for earlier contract periods. It is historical context, not a 2026 rights inventory. [6,9,17]

Proposed procurement fields, to confirm per supplier and contract: competitions and seasons; authorised clubs/users and territories; internal analytics; derived ratings in paid client reports; model training and retention; source-data display and export; full-match playback, deep links, embedded streams, clipping and downloads; subcontractors; use after expiry; deletion and reissue policy. Store grant, effective dates, allowed outputs and evidence reference. No licences were purchased or checked against a negotiated order form.

## A fixture-level test before paying for a full season
1. Obtain a licensed sample manifest for the men’s First Division and two candidate feeder leagues. Request women’s, youth, Cup and Second Division as separate rows where relevant. For each fixture ask for provider IDs, completed status, event layer, lineup/minutes, video availability, angles and tracking product.
2. Compare against official played fixtures, stratifying by home club, month and phase. Report numerator and denominator independently for events, playable video, tracking and complete player minutes. Treat postponed fixtures and unplayed phase-two games separately. A combined “league covered” flag conceals missing products.
3. For manual review propose 12 completed matches across different teams and venues, plus six historical split-stage matches if a split has yet to take place. Check three timed actions per match against the licensed footage, including one in the second half. Record half-relative versus match-relative seconds, stoppage time, edits and any offset. The proposed sample is a procurement test, not a statistical guarantee.
4. Under each intended client role, test the actual journey: shortlist → role statistic → event → authorised playback → approved report. With no video grant, show the metric and a permitted reference. With no external report grant, block export of the affected field. Never replace an unavailable metric with zero.
5. Request correction and expiry samples. A changed lineup should trigger a versioned metric update while preserving the original dated recommendation. A revoked clip must cease playback even if it sits on an old shortlist.

## Developer handoff
Proposed entities: provider competition/season, internal fixture, provider entity crosswalk, fixture asset, evidence timestamp, coverage observation and rights grant. Key each coverage observation by supplier, product, fixture, layer and check date. Store separate statuses for supplier advertised, sampled, contractually permitted and unavailable. Keep unknown as a distinct value. Record the source and reason for each manual identity match. For off-camera positions retain provider provenance and any exposed observed/inferred flags; where absent flag the product-level limitation. Use one independently inspected sample before promising client playback. The first club pilot can deliver event analysis and analyst observations while tracking coverage is unresolved.

## Sources checked on 2 December 2026
[1] Gazzetta Greek-language domestic Wyscout analysis, 4 December 2023. https://www.gazzetta.gr/football/protathlima-cyta/2280902/wyscout-analysis-oi-arithmoi-piso-apo-haos-tis-koryfis-toy
[2] To Thema Online, Paralimni academy interview. https://www.tothemaonline.com/article/243772/oikonomoy-kainotomia-gia-thn-kypro-%E2%80%93-me-ta-lefta-poy-dineis-se-shesh-me-to-ti-pairneis-to-kostos-gia-to%E2%80%A6-binteo
[3] Cyprus FA, 2026/27 first-phase schedule. https://www.cfa.com.cy/Gr/news/53562
[4] AnySport Cyprus domestic product and dated standings. https://anysport.io/leagues/cyprus-1-division/
[5] Hudl Wyscout FAQ. https://www.hudl.com/products/wyscout/faq
[6] Hudl Wyscout business API. https://www.hudl.com/products/wyscout/football-api
[7] Hudl Statsbomb–Wyscout mapping API release. https://www.hudl.com/blog/new-statsbomb-wyscout-id-mapping-api
[8] Hudl Statsbomb product FAQ. https://www.hudl.com/products/statsbomb/faq
[9] Hudl organisational terms, section 1.2. https://www.hudl.com/eula
[10] Opta data feeds. https://www.statsperform.com/products/opta-data-feeds/
[11] Opta Vision technical overview. https://www.statsperform.com/products/opta-vision/
[12] SkillCorner coverage policy. https://www.skillcorner.com/articles/our-global-data-coverage
[13] SkillCorner Python SDK guide. https://skillcorner.gitlab.io/shared/skillcorner/getting_started/
[14] Driblab club services and exports. https://www.driblab.com/clubs
[15] Driblab API documentation release. https://www.driblab.com/blog/driblabpro-release-notes-march-2022
[16] Driblab on-demand collection. https://www.driblab.com/blog/scouting-beyond-the-second-divisions-on-demand-data-and-coverage
[17] Cyprus FA benchmarking report, historical broadcast agreements. https://www.cfa.com.cy/images/DownloadsGr/CYP_BM_report_07072022.pdf#page=59
