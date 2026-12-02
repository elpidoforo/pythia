# PYTHIA evidence gaps, corrections and caveats

Compiled 2 December 2026 from research reports 01-06, Football_Platform_Sprint_01-04, and the handoff files. Nothing here comes from outside those files. Claim IDs refer to claims.json.

## 1. Corrections found in the reports (do not repeat the original statements)

1. **MRKT / Plymouth Argyle testimonial is wrong.** The handoff register (Football_Analytics_Competitors.csv, "Its site carries testimony from Plymouth Argyle") is contradicted by report 01: MRKT's about-us page showed no Plymouth testimonial or client name. Plymouth is unknown for MRKT. Plymouth Argyle IS documented for Twenty First Group, as a vendor case study, not a club statement. See C068, C079.
2. **Retexo client logos.** The services page shows 17 logos with no alt text. Names such as QPR and Real Madrid came from file names and are unknown as client claims. Only QPR is supported, by a press article (C096).
3. **Driblab and driblabPRO.** Driblab's consultancy page does not mention driblabPRO. A separate blog does (C070).
4. **Dinamo Zagreb page.** gnkdinamo.hr failed to load in the research pass, yet the handoff labels it club-confirmed. The same renewal is on Driblab's blog, dated "10/6/2025" (day/month order ambiguous). Treat as vendor-described until the club page is re-opened (C072).
5. **Celtic-Pluto.** The Celtic page returned only a one-line summary: no quotes, term or deliverables. Evidence is thin (C061).
6. **Aris Limassol labelled inconsistently.** Report 04 says "club-confirmed only for Aris". Report 06 says the Analytics FC case is vendor-described. The CEO confirmation reaches us only through Analytics FC's own 2021 blog and the handoff. Use vendor-described (C044).
7. **Shaikh cross-league paper: conflict between reports.** Report 03 states the paper (SAGE DOI 10.1177/22150218261481583) was NOT opened (fetch failed) and its Premier-League-only restriction is unconfirmed. Sprint 04 cites the same URL as an "A: viewed directly" source with specific figures (45 + 35 moves, 450-minute floor, 88.9%-93.3% coverage). Do not use these numbers in the deck without re-opening the paper (see claims on Shaikh, caveated).
8. **Wyscout coverage figures disagree.** 1,000+ competitions (FAQ) vs 600+ (API and pro soccer pages). IMPECT: 150+ vs 160+ competitions. SkillCorner: 150+ vs 120+ leagues. Eyeball: two different figures on one page. Unresolved; figures.json holds both values with separate group labels.
9. **Djurgården role title.** Sprint 01 attributes the quote to the chief executive (Bollsvenskan); the founder brief names head of football Maximilian Hahn (dif.se). Different sources may both be right; do not merge.
10. **Pluto vacancy inference.** The "bias-audit routine" reading of the 5 Nov 2026 job ad is the report's inference, not a stated process (C060).

## 2. Undated or ambiguously dated sources

- **Edinburgh News Hearts workflow article** (edinburghnews.scotsman.com ... 5084662): no date given in Sprint 01 or the later findings. Sprint 01 calls it "a later interview" than 5 Dec 2024. The ratings-projected-into-the-Scottish-Premiership claim rests on it (C022). The other Edinburgh News piece (McKinlay, 5 Dec 2024) is dated.
- Houston Dynamo / SRC FTBL announcement: undated on the page; schedule link hints early 2026, unverified.
- Driblab-Dinamo renewal "10/6/2025"; PAOK-Driblab "5/7/2022"; AS Monaco-Gemini "04/09/2025": format ambiguous.
- Undated vendor pages: Sheffield United-Driblab, Denver Summit (dated in URL 2026-04-27 but "undated" per report 04), Eye4Talent/KMD, PAOK-Opta Vision, J.League-DataStadium, Bengaluru-StepOut, Smartodds job ad, Celtic term.
- Teamworks sessions: report 01 cites a 29-30 Sep 2026 conference session (article 15 Oct 2026); Sprint 02 cites a 9 Jun 2026 webinar. Two different Teamworks sources.
- Dated or possibly obsolete: Analytics FC 2019 prices; Delphlyx Oct 2021 prices (domain for sale, likely inactive); smarterscout 2019 post; Midtjylland piece; Lewis Silkin 2018 GDPR; White & Case Cyprus guide 2022; Soccermetrics commentary; Computerworld baseball article.

## 3. Unverified, blocked or not opened

**Blocked or failed to fetch:** Transfermarkt (terms and professional product); ESPN Liverpool profile (empty); Southampton Head of Data and Research Workday page (did not render); StatsBomb/Hudl LICENSE.pdf; PMC pages for the injury review and ageing curves; CAF RFPs 2026-539 and 2026-449; Shaikh paper (report 03 only).

**Not opened (search listing only):** Panathinaikos and AEK StatsBomb deals; Hudl rights deals with Czech league, Malta, Iceland, Switzerland, Romania, Slovakia, Andorra, Rwanda, Malaysia, Cambodia; Saudi Pro League/OptaAI; FK Vojvodina (Driblab, SciSports); Analytics FC-AIK; Scout7; Scoutium, ScoutDecision (detail), Hudl Fastmodel, PFF, Kognia, Twelve; Nealon Sports Group; ACI Sport and Blue Crow Analytics (competitor-authored listicle leads only); Cyprus procurement law 73(I)/2016 guides; Cyprus Law 125(I)/2018 text; EU Database Directive text (metadata only); VANAD-SciSports acquisition; MLS-Second Spectrum renewal; Sportlogiq ownership.

**Not used because unverifiable:** a competitor listicle's claim that Football Radar runs quarterly custom-model reviews; Red Bull network blog (flagged unknown, C015 only); Football Whispers is a betting/fan site with no scouting product.

## 4. Unknown: things no source establishes

**Jamestown.** UI, API endpoints, languages, model family, data suppliers, security design, ranking weights, forecast accuracy, fee tariff, term, success fees, renewal rate, headcount, technical lead, commercial rights between entities, where models are built, whether a client in one league can be served in another, treatment on promotion/relegation. Starlizard job ads and a client club's vacancies cannot establish Jamestown's stack. Marketing claims of global leadership carry no comparative accuracy measure. The Nduka case verifies one decision only; an overall hit rate needs all recommendations.

**Competitors.** Forecast accuracy is unpublished for every advisory firm. No firm publishes fees except Analytics FC (2019) and Delphlyx (2021). Onboarding steps unpublished for Pluto, Ludonautics, SRC FTBL, Olocip, Upside. Pricing unknown for Pluto, MRKT (except "on application"), Driblab, Teamworks, Twenty First Group, SRC, Olocip, Gemini, Marquee, StatsBomb, Opta, IMPECT, SkillCorner, TransferRoom club tiers, SciSports club tiers. Contract terms, renewals, churn and satisfaction for any named client are unknown. Marquee testimonials unconfirmed as paying. No independent validation of ClubStrength+, Football Benchmark, Hudl similar-player, Teamworks, TransferRoom 90%, AI Player Summaries, 360 player ID.

**Cyprus.** No public Cyprus football-data tender or Hudl rights notice for Cyprus found (not proof of absence; ask the CFA and league). Cyprus league video/event rights holder unknown. Current match-by-match Wyscout/Statsbomb/Opta/SkillCorner/Driblab coverage of 2026/27 fixtures unconfirmed. Agency Four lists Cyprus leagues on its home page only. Current contractual status of Aris, Nea Salamina, Apollon and AEL with Analytics FC unknown. Cyprus FA agent regulations not found. Cyprus Commissioner guidance on sport/profiling not found. No Cyprus error rates or Cyprus-bound transfer counts exist.

**Methods.** No public method for minutes/playing-time forecasting after a transfer, validated squad succession, wage models, coach-appointment success, or conformal prediction in recruitment. Defender and goalkeeper translation weakly predictable in the only recent cross-league test read (Hudl 2025, single season, vendor-hosted). Transfer Portal predicts per-90 rates, not minutes. Several summaries are from partially read papers (EPV, PlayeRank, Whitaker, van Arem, Bayes-xG, TacticAI, Bryson); numbers should be re-checked against the PDFs. Fetch tool summarised pages, so exact wording was not captured.

**Data rights.** Commercial use of StatsBomb/Hudl, SkillCorner and Metrica open data unverified (treat as not cleared). Transfermarkt CC0 dataset label does not clearly cover site rights. Whether a third-party firm may license event data from clubs directly is unknown. Whether supplier licences allow ML training, client-report resale or clip redistribution is unknown. No licence purchased or order form checked. EU sui generis database right not verified. Stats Perform "derived data" undefined. Player-data-ownership (Project Red Card) 2026 status not checked.

**Regulatory (LAWYER items).** FIFA agent regulations are contested after C-209/23 RRC Sports (16 Jul 2026); fee-cap and "other services" applicability need checking. Whether UEFA Art 5 catches a provider serving several clubs is unanswered. RSTP Art 18bis/18ter content not retrieved. Success-fee structures may conflict with agent rules. Whether valuation profiling triggers GDPR Art 22 is unclear. Minors/academy profiling needs DPIA and legal sign-off. Reports are not legal advice.

**Cross-sport and process.** No club-confirmed example of formally scoring scouts or models against outcomes. No primary process descriptions from Benfica, Porto, Monaco, Forest, Red Bull, Ajax. Basketball, cricket, rugby, hockey, esports process-level sources not found. CRM and data-room audit-log patterns not researched. Brentford and Union SG silent on red-flag checklists and post-signing review. Pre-mortem 30% figure is second-hand from a 1989 study.

**Market sizing.** A registry entry verifies an offer, not active contracts, revenue or an available territory. Club-level price points unknown anywhere. Typical sales-cycle length, advisory-board effects and reference-call practice not evidenced. Benelux, Eastern Europe, LatAm, Gulf, Africa club buyers not covered.

## 5. Numbers deliberately left out (no source in the reports)

- The founder brief's illustrative pricing (80 hours at EUR 45, EUR 1,800 data rights, EUR 600 video/QA, EUR 6,000 total, EUR 8,572 for 30% margin, EUR 3,600 doubled licence, EUR 7,800, EUR 11,143) is a stated planning assumption with no source. Excluded from claims.json and figures.json.
- The brief's 13-week pilot structure, the "ten candidates at 60% give about six successes" example, and the 900-minute target are proposals, not evidence.
- Sprint 04 build/test parameters (12 x 8 grid, smoothing weights of 20, 10, 5 and 8, the 30-outcome and 80%-98% coverage display rule, season split 2022/23-2025/26) are original design proposals, not findings.
- The 38-organisation register count, "eight closest rivals" and the 14 new firms counted in report 01 are internal counts, not sourced figures.
- Sprint 01-04 "acceptance tests" and "proposed" designs are original product requirements and are not claims.

## 6. Label notes for the deck builder

- claims.json uses the requested labels plus one extra, **regulatory** (14 claims), for law, court, regulator, governing-body and public-tender-notice sources that do not fit the five labels. Federation or club tender documents (AIFF, PZPN, Irish FA) are marked club-confirmed per report 04's definition (the buyer's own publication). Press-reported items are labelled journalism. Law-firm commentary is labelled journalism with a "commentary grade" caveat.
- Club statements reached through secondary media (Brentford via Training Ground Guru, Hearts via Edinburgh News) keep club-confirmed with a caveat; Liverpool accounts from former staff via Sky/Football365 are labelled journalism.
- Vendor-hosted club quotes (FC Utrecht on Hudl's blog) stay club-confirmed with a "club-quoted via vendor blog" caveat.
- date_opened is 2026-12-01 for research reports 01-06 and handoff material, and 2026-12-02 for Sprint 01-04 sources (their stated check date).
