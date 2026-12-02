# Football intelligence models for a Cyprus club
2 December 2026 | 07:16 Cyprus scheduled run | Football_Platform_Sprint_04 | Research checkpoint

## What to build first

For a sporting director seeking a right-back, answer three questions separately. What did the player contribute in observed games? What output and playing time could the club expect after a move? What financial terms can the club afford? Give each answer its own evidence, population, date and uncertainty. In an unfamiliar transfer route, the analyst can still deliver a film-backed observed profile with minutes and comparable players.

Checkpoint 01 documented Hearts' role brief, budget, destination assessment and human review. Checkpoint 02 documented, among other differences, TransferLab's club-strength adjustment, MRKT's same-league profiles and Teamworks' skill projections. Checkpoint 03 found historical evidence of domestic Cyprus data and left current fixture-level tracking, commercial training and onward-use rights unresolved. This checkpoint adds independent design and evaluation methods. Jamestown's model weights, training sets, accuracy and interfaces remain unknown.

Evidence key used below. A = identified primary method, official definition, club report or published study viewed directly. B = supplier's published account of its own implementation. Each grade applies to the stated fact only. “Inference” explains an implication. “Build/test” specifies original work. No rival model was accessed or benchmarked.

## M01. Value a player's on-ball actions

Evidence A/B. The public VAEP implementation predicts goals scored and conceded in the next ten actions from recent game states. Hudl says its OBV omits possession-history variables because they can capture team strength. It also describes a deliberate choice about crediting a pass recipient. These choices affect which players look valuable. Neither source establishes Jamestown's choices. [1,2]

Build/test. Start with two smoothed empirical tables on a 12 × 8 pitch grid, indexed by possession team's location and restart/open play. Count states followed by a goal for or against inside ten actions and within the same period. Smooth each count with 20 training observations at the corresponding overall base rate. Score each action by the change in scoring probability minus conceding probability, keeping the acting team's perspective through turnovers. Mark goals as terminal outcomes and reset at the restart. Store offensive and defensive deltas, sample minutes, attempts, successful moves and failed moves. Link aggregate contributions to individual actions where the club has playback rights. This is an independent grid baseline. Add pressure and prior actions as separate experiments only where those inputs exist.

Hold out complete later matches. Compare both probabilities with constant-rate and location-only baselines using Brier score and reliability plots. Compare player stability across separate match blocks within role. Test mirrored pitch direction, goals, period boundaries, own goals and possession changes with fixtures. Break out clubs by strength. Disable off-ball attribution with event-only data. Unknown: Cyprus event definitions and field completeness by supplier.

## M02. Translate performance after a transfer

Evidence A. A published Premier League destination study tested 45 attacking/midfield and 35 defensive cross-border moves. Players needed at least 450 minutes in both seasons. Its nominal 90% attacking/midfield intervals covered 88.9% to 93.3%, depending on the metric. That evidence concerns players who reached the minutes threshold in those routes. [3]

Inference. If a scout asks whether a signing will contribute, a per-90 projection among players who earned minutes leaves a separate risk unanswered. Build two outputs: probability of reaching 450 league minutes in the first 180 days after registration, and projected contributions per 90 conditional on that threshold. Include every eligible registration with complete follow-up in the minutes test, including zero-minute signings. Mark moves without a full outcome window as censored. For a move with fewer than 450 minutes the conditional rate target is inapplicable.

Build/test. Compare the player's unadjusted rate with a destination role median and a shrunk route estimate. For pairs of past movers with the same roles and comparable event definitions, compute log((destination rate + 0.1)/(source rate + 0.1)). Multiply the mean change by n/(n+10) and apply it to the candidate's offset source rate, then remove the offset. Treat 10 as an initial prior weight, chosen before the holdout. Benchmark a regularised regression adding age, prior minutes and team strength as known on decision day. Use chronological windows and a separate unseen-route test. Score minutes with Brier and reliability, conditional rates with absolute error, interval coverage and width. Report transfer counts, distinct clubs and missing registrations. Zero route observations return the baseline internally and trigger “route unvalidated” on the scout screen. Unknown: quantity of licensed, matched Cyprus-bound transfers by route, sex and role.

## M03. Estimate squad availability

Evidence A. The football-specific IOC extension distinguishes match and training exposure and defines time lost through return to football. Omonia's own Greek-language squad announcement ahead of Krasava gave different reasons for two absences. That announcement supports specific observations on its publication date. It does not supply a complete medical history. [4,5]

Build/test. Define three outcomes for a fixture: eligible and available for selection, selected, and minutes played. Store separate grounds for unavailability where authorised, including administrative grounds. An unused substitute is selected with zero minutes. A player omitted from a list without a stated reason has unknown availability. For the club's own players the authorised staff status is the label of record. Restrict detailed reasons to authorised roles. For external recruitment use observed participation and source scope. Keep those labels separate. This is an operational availability forecast, with clinical decisions reserved for club staff.

Start with a rolling rate over the last ten fixtures with the player on the roster, counting only known status and smoothing with five prior games at the club rate. Where no labels exist, return insufficient evidence for that player. Forecast 24 hours before kickoff. Compare with the club base rate and last confirmed status on later fixtures. Score Brier, known-label fraction, false availability calls and number of players wrongly treated as known. Recalculate by fixture congestion and evidence source. Do not feed later squad announcements into an earlier cutoff. Unknown: access to club status labels and their permitted use.

## M04. Estimate price and cash exposure

Evidence A. FIFA's international transfer reporting aggregates fixed, conditional and release fees and treats payments as upfront in its calculations. CIES describes contract time remaining, player characteristics, season, and sporting and financial characteristics of clubs as valuation inputs. Neither provides a club with a complete ledger of Cyprus deal terms. [6,7]

Build/test. Set the prediction target to guaranteed fixed compensation in euros for a specified transaction type at a specified window. Store options, contingent payments, sell-on share, wages, agent fees and dated instalments separately. Preserve unknown, confirmed zero and undisclosed. A loan with an option stays in the loan cohort until the option event. Store original currency, conversion date and source. Show an asking price as a negotiation input. Compute a buyer's maximum from its own authorised cash and wage limits.

Use the median of comparable earlier disclosed deals by deal type, age band, contract term and competition level. Record the cohort and any widening of the filters. With adequate data, fit a separate probability of a confirmed zero fee and quantile regression on log positive fees. Evaluate out-of-time euro median absolute error, signed bias, 10th/90th percentile pinball loss and interval coverage. Report the fraction of deals with known fees, error by fee band and sensitivity to excluding dominant clubs. Never silently train on estimated player values as realised prices. In the interface, separately sum instalments due in each budget period and show contingent payments under explicit scenarios. Unknown: selection bias from undisclosed deals, especially local loans and free transfers.

## M05. Assess head coaches

Evidence A. Bryson and colleagues compared teams following a dismissal or resignation with teams retaining their coach, balancing prior performance trends. They found different results for different departure circumstances. A raw post-appointment improvement gives weak evidence for attributing performance to an individual. [8]

Build/test. Show two cards. Style fit uses a club-approved vector, for example field tilt, direct progression and set-play shot share, with frozen definitions and role weights summing to one. Standardise against the training competition and compute weighted absolute distance. Performance context uses observed xG difference minus a pre-match prediction based on club strength, venue and opponents. Report the mean residual over the spell shrunk towards zero by n/(n+10). Freeze xG model version. If shot quality data is absent use a separately labelled goal-difference benchmark. The residual describes a spell and cannot identify the appointment's causal impact.

Test style persistence on the coach's next club where available. Compare with the destination club's prior style and a league average. Evaluate performance forecasts against retaining the incumbent club rating. Use first ten league matches as a fixed horizon and record early departures separately. Leave clubs out in sensitivity tests and run placebo appointment dates during unchanged regimes. Record roster turnover, budget changes, sample, availability for interview and the director's override. Unknown: transferability of a coach's style to this squad and coaching resources.

## M06. Prepare for opponents

Evidence A. Liverpool FC and DeepMind's TacticAI research concerned corner kicks. Its 90% figure describes experts' preference for suggested setups in an evaluation. It is not a measured goal uplift. [9]

Build/test. Start where the video analyst can verify each claim. Split attacking corners by side, delivery zone, score state and observed first contact. Count coded corners by routine, show the sample and smooth a zone share with eight prior corners at the league distribution. Display observed counts beside the estimate. Preserve uncodable deliveries in the completeness denominator. Attach representative and contradictory examples with permitted video references. Add open-play reports for buildup exit side and final-third entry channel using separate denominators. Freeze opponent and lineup information 24 hours before kickoff.

Use rolling next-match tests against league zone frequency and the opponent's recent unadjusted rate. Score zone predictions with multiclass log loss. Blind two analysts to the prediction and measure their agreement on zones and first contacts. Record time to prepare a brief and coach-rated relevance separately from forecasting accuracy. Insufficient tracking or rights keeps defender-position simulation unavailable. Unknown: Cyprus filming angles and usable sample across venues.

## M07. Plan a squad under transfer and wage constraints

Evidence A. Pantuso and Hvattum published a chance-constrained transfer planning model linking performance, budgets and financial risk. An optimisation result depends on the constraints and player values supplied. [10]

Build/test. A director defines required roles, dates, roster slots, committed wages and cash per period. Finance supplies terms and approved scenarios. Track registration rules by competition, season and effective date with a named club verifier. Begin by enumerating feasible combinations for a shortlist of up to twelve. Assign one player to at most one simultaneous starting role. Maximise the sum of club-agreed role scores subject to the budget and role minima. Add a no-signing scenario and compare incumbents, loans and academy cover. Show any infeasible requirement and which relaxation restores feasibility. Keep transfer fee currency and wage period explicit.

Stress test delayed sales, failed recruitment, missed minutes and add-ons triggered together. Show worst-case cash and uncovered roles. Only attach scenario probabilities if defensible. Verify a tiny shortlist against exhaustive enumeration before scaling to an integer solver. Test cash per period, a shared secondary position, an expired registration rule and an outgoing sale that does not complete. Unknown: current club-specific limits, contract data and registration-rule versions.

## M08. Show uncertainty and withhold unsupported estimates

Evidence A. Conformal prediction under covariate shift requires assumptions about how the target population differs. A weighted extension uses a known or accurately estimated density ratio. Historic global calibration therefore provides limited evidence for a new Cyprus market. [11]

Build/test. Fit the numeric predictor on earlier observations. On a later calibration block sort absolute prediction residuals. For desired coverage c and n observations take residual rank ceil((n+1)c), using one-indexing. If the rank exceeds n, report insufficient calibration. Construct the symmetric interval around the prediction. For a nonnegative target truncate the lower bound at zero. Evaluate the untouched next period. Show interval width, empirical coverage, eligible observations and club count by role, route, competition and coverage tier. Correlated matches and market shifts weaken the statistical guarantee. Report block-bootstrap uncertainty by club or window where the sample permits it.

Proposed pilot display rule: show calibrated ranges for a route only after at least 30 matured holdout outcomes across at least three destination clubs, with observed coverage for a nominal 90% interval between 80% and 98%. Require a director-agreed maximum useful width by metric before launch. These are triage thresholds. Thirty observations can still give a wide confidence interval. Log abstentions, the population left uncovered and any subgroup failure. Without sufficient support, retain prior observations, verified clips and an analyst review action.

## Evaluation contract and release order

1. Freeze the data manifest, supplier schema, rights grant, metric version and observation timestamps. Separate event time from the time the club could access the observation. Key records by club, model version, entity, decision cutoff and horizon.
2. Proposed season split where rights and completeness permit: fit through 2022/23, tune on 2023/24, calibrate on 2024/25, and score 2025/26 once. Include a row in a split only after its full target horizon ends before that split's closing date. Exclude incomplete windows and log counts. Freeze role weights, smoothing and baselines before scoring. Keep matches intact and block by transfer window for transfer tests. Repeat with a held-out destination and with no overlapping players as stress tests. The split is a specification, not a claim that those seasons were acquired.
3. Keep a benchmark ledger for each feature: count eligible, count forecast, observed labels, missing reasons, error, reliability and analyst override. Compare on identical cases. Report uncertainty on differences. An additional complicated model ships only if it improves the agreed primary metric out of time without breaching a subgroup or rights gate.
4. Proposed output contract: model_id, version, tenant_id, subject_id, target, unit, horizon, as_of, source_cutoff, cohort_id, eligible_count, known_count, destination_clubs, point, lower, upper, coverage_target, baseline, validation_id, evidence_refs, rights_scope, abstention_reason. Nullable forecasts require a reason. Keep raw medical and financial terms in restricted records. Exports inherit the recipient's entitlements.
5. Pilot order: release the role brief, action evidence and manually verified opposition patterns first after clearance. Enable route projections and fee ranges following local holdout evaluation. Deliver availability initially from club-approved operational statuses. Keep coach residuals and automated squad plans in analyst review through one decision cycle.

## Runnable engineering check

The companion football_model_examples.py uses standard Python 3.10+ and synthetic inputs. Run “python3 football_model_examples.py”. Eleven assertions were executed at checkpoint creation. They check a possession turnover, unobserved and sparse transfer routes, unknown availability, a confirmed zero fee, coach distance, corner smoothing, feasible and infeasible squad choices, finite-sample calibration and insufficient calibration. The two-move example changes 2.4 actions per 90 to 2.14. Six near-zone deliveries from twelve, with a 25% league prior worth eight corners, produce an estimate of 40%. This verifies arithmetic and edge cases. No performance measurement on Cypriot players or transfers has yet been made.

## Sources checked 2 December 2026

[1] KU Leuven socceraction, VAEP method and implementation. https://github.com/ml-kuleuven/socceraction/blob/master/docs/documentation/valuing_actions/vaep.rst
[2] Hudl Statsbomb, Introducing On-Ball Value. https://www.hudl.com/blog/introducing-on-ball-value-obv
[3] M. A. Shaikh, Hierarchical Bayesian modeling of cross-league performance translation in elite football, methods and validation tables. https://journals.sagepub.com/doi/10.1177/22150218261481583
[4] Football-specific extension of the IOC consensus, 2023. https://doi.org/10.1136/bjsports-2022-106405
[5] ΟΜΟΝΟΙΑ, Ολοκληρώθηκε η προετοιμασία ενόψει Κρασάβα, Greek-language club announcement. https://www.omonoiafc.com.cy/ολοκληρώθηκε-η-προετοιμασία-ενόψει-κ-3/
[6] FIFA, Transfer reports methodology, section on fees and transaction types. https://ipt.fifa.com/transfer-system/transfer-reports/methodology
[7] CIES Football Observatory, Monthly Report 53, variables used in transfer valuation. https://football-observatory.com/IMG/pdf/mr53en.pdf
[8] Bryson, Buraimo, Farnell and Simmons, Special Ones? The Effect of Head Coaches on Football Team Performance. https://iza.org/publications/dp/14104/special-ones-the-effect-of-head-coaches-on-football-team-performance
[9] Google DeepMind, TacticAI, research team account and expert evaluation. https://deepmind.google/blog/tacticai-ai-assistant-for-football-tactics/
[10] Pantuso and Hvattum, Maximizing performance with an eye on the finances, TOP 29, 2021. https://doi.org/10.1007/s11750-020-00584-9
[11] Tibshirani, Barber, Candès and Ramdas, Conformal Prediction Under Covariate Shift, NeurIPS 2019. https://proceedings.neurips.cc/paper_files/paper/2019/hash/8fb21ee7a2207526da55a679f0332de2-Abstract.html
