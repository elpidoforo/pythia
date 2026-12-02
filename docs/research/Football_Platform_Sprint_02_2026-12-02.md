# Rival scouting and recruitment products
2 December 2026 · Product research checkpoint 02

Checkpoint 01 established two club requests: find candidates for a role and assess a named candidate. This audit follows those requests through eight competing offerings. Evidence comes from public release notes, documentation, a published webinar walkthrough and customer accounts. No paid accounts were tested. A release note establishes what its publisher said shipped on that date. It does not establish present entitlement or forecast accuracy.

## Feature evidence for the consolidated register

| Capability | Evidence and how it works | Product implication |
|---|---|---|
| Start a search without configuring weights | TransferLab’s April 2020 release documented default positional profiles in Quick Mode. The same release let scouts view up to three candidates per position in its league XI. Historical release, vendor evidence. [1] | Offer a preset role with optional edits. Record which preset version generated each shortlist. |
| Review the player as of a past season | TransferLab’s historical view fixed a specific error: a past-season ranking displayed the player’s present club. Historical release, vendor evidence. [1] | Reconstruct team, role, age, eligible matches and available contract facts at the cutoff. A historical display alone does not demonstrate a leakage-free model backtest. |
| Explain positional use | TransferLab’s player page included a positional usage map and heat map as well as a shareable profile image. Vendor release. [1] | Show where a nominal full-back actually played. Carry the period, sample and rights restrictions into any export. |
| Adjust for opposition | TransferLab v3 launched club-strength adjustments in January 2024. Its earlier approach used league or tier. In the same announcement, future salary projections and transfer simulation were roadmap items. [2] | Record model and vintage. Require separate release evidence for each promised feature. |
| Assess wage affordability | In March 2024 Analytics FC announced a Capology integration distinguishing verified salary values from algorithmic estimates in its covered data. This establishes a release, not audited wages or confirmed Cyprus coverage. [3] | Keep current wage, expected wage demand, transfer fee and the buyer’s ceiling separate. Store currency, gross/net basis, effective date and provenance. |
| Seek a second opinion across leagues | Pluto describes a club analyst and machine-learning-based destination assessment. Its engineering role mentions maintaining internal and client-facing systems and developing APIs. This is hiring evidence about engineering, not proof of an API available to club customers. [4,5] | Create an analyst request linked to a candidate and target league. Public evidence leaves input fields, confidence display and client export rights unresolved. |
| Forecast how a skill changes over a contract | In its June 2026 webinar account, Teamworks describes shrinking unusual performances, emphasising recent seasons and applying skill-specific ageing curves. This adds detail beyond its generic player projection claims. [6] | Retain the history used and forecast horizon. Evaluate a two-year contract separately from a five-year contract. |
| Detect a standout season driven by unusual events | Teamworks illustrates this using Nicolas Pépé and penalties won. Rare, high-value events can dominate an action-value score without repeating. Its example is illustrative, not an independent backtest. [6] | Let the analyst recalculate an assessment with a high-leverage event category excluded and inspect the change. Record both results. |
| Estimate what level a player may reach | Teamworks’ public club session shows a target-position percentile and projection range. AZ discussed an unsuccessful transfer pursuit, while VVV discussed a completed signing. Vendor-published session with named club participants. [7] | Record forecast, pursuit, bid and signing as distinct events. Keep unsuccessful pursuits available for evaluation. |
| Route a recommendation to the scout | MRKT describes a management workspace built on monday.com. A user can add a candidate to a positional shortlist and progress through a scouting checklist. The player record links to Wyscout under a separate agreement. Vendor documentation with product screenshots. [8] | A small club can buy an existing workflow layer. Build the proprietary parts around its licensed data, forecast and decision records. |
| Compare within a league | MRKT explicitly describes its standard player profiles as same-league, same-position comparisons, with no blanket quality adjustment for league level. The profiles group metrics by attacking, defending, passing and style. [8] | Distinguish a strong local performer from a player predicted to succeed after transfer. Use separate fields, labels and tests. |
| Convert a coach’s playing identity into recruitment criteria | MRKT describes measuring patterns and sequences, agreeing club targets, monitoring deviations and showing progress to leadership. This links performance analysis to what recruitment should prioritise. Vendor evidence. [8] | Start a recruitment brief from an observed squad weakness and capture whether coaching or a signing is the preferred intervention. |
| Build an internal department | Houston Dynamo confirms hiring SRC FTBL to build analytics infrastructure and assist scouting and first-team performance. SRC also lists valuation, squad planning, technical due diligence, academy and coach evaluation. Only the first scope is established by this customer source. [9,10] | Offer a service role with ownership of implementation and training. No public documentation reviewed establishes an off-the-shelf SRC dashboard or customer API. |
| Start recruitment from an outgoing player | Agency Four pairs squad members flagged for review or release with potential replacements. Its documentation describes peer performance, age, minutes played and positional cover as components of its verdict. [11] | Launch succession search directly from a squad position. Display the reasons and allow football staff to override them. |
| Restrict search to realistic feeder leagues | Agency Four says its candidate pool uses three seasons of incoming transfers, typical signing ages and a league-strength cutoff based on past moves. Its general player search is broader. Vendor explanation. [11] | Add separate views for established routes and exploratory markets. Disclose who was excluded, otherwise the system can perpetuate scouting blind spots. |
| Avoid premature youth decisions | Agency Four describes assigning young players aged 21 or under with few minutes to development rather than judging them on the small sample. The documentation does not specify its exact minutes cutoff. [11] | For our product, make insufficient evidence explicit and permit a development review without an automated release recommendation. |
| Place a candidate against target-league peers | Comparisonator documents selecting a destination league, season or match and comparison position, then visualising a hypothetical rank. It also lists similarity search and portfolios with notes and sharing. Vendor product documentation. [12] | A hypothetical rank is a comparison. A forecast of future playing time needs a time horizon, an outcome and validation data. |
| Buy coverage for one overlooked league | PlayMakerAI reports an agreement giving Lunds BK coverage of both its own league and Division 2 Södra Götaland. Swedish-market provider case, not independent validation of completeness. [13] | Specify the buyer’s feeder competition, season, sample completeness and footage before selling a coverage package. |

## Original acceptance tests for the Cyprus pilot

1. A director supplies the same defender for two destinations. Preserve a single player identity with two distinct destination assessments. Display local performance and destination forecast separately.
2. Reopen an old shortlist after a January transfer. Its historic club and wage evidence remain the values available at the original cutoff. Show later information only on the current view.
3. Two players rank equally and one has a verified current wage while the other has an estimate. Display provenance and uncertainty for each. An unknown wage must never be converted to zero or automatically classified as affordable.
4. A plausible low-volume feeder league falls outside the historic recruitment route. The scout can include it explicitly, see the coverage warning and identify which player entered through that decision.
5. A single match drives much of a candidate’s score. Show the sensitivity to that match and the number of independent matches supporting each forecast. Record why the scout retains or removes the player.
6. Staff can open player reports without a third-party video licence. The platform requests the appropriate video entitlement before displaying restricted footage. The decision and original evidence references remain readable.

## Priority and evidence gaps

For the first paid pilot, prioritise dated positional shortlists, evidence provenance, affordability status, comparable-player views, analyst assignments and scout decisions. Include destination forecasts once locally tested. Test historic-market filtering against a wider search with the same scout-hour budget. Secondary modules include squad succession, coach game-model dashboards and contract-horizon projections. These are original prioritisation decisions.

The reviewed material gives no comparable independent Cyprus error rates, standardised contractual response times or complete client data entitlements. Do not use a supplier's historic release, selected transfer case or engineering job description as evidence for those fields.

## Public sources

[1] Analytics FC, TransferLab v2 release and illustrated workflow, 10 April 2020. https://analyticsfc.co.uk/blog/2020/04/10/transferlab-v2-launch/
[2] Analytics FC, v3 release and roadmap, 15 January 2024. https://analyticsfc.co.uk/blog/2024/01/15/get-ready-for-the-best-ever-version-of-transferlab/
[3] Analytics FC, salary data release, 14 March 2024. https://analyticsfc.co.uk/blog/2024/03/14/beyond-performance-metrics-transferlab-now-includes-player-salary-data/
[4] Pluto, club service. https://www.plutodata.co.uk/clubs
[5] Pluto, engineering careers. https://www.plutodata.co.uk/careers
[6] Teamworks, published webinar and slide walkthrough, 9 June 2026 session. https://teamworks.com/blog/signing-the-player-they-are-vs-the-player-theyll-be
[7] Teamworks, AZ and VVV-Venlo recruitment walkthrough. https://teamworks.com/blog/recruiting-with-player-id
[8] MRKT Insights, illustrated analytics department product description, 26 July 2024. https://mrktinsights.com/index.php/2024/07/26/analytics-department-in-a-box/
[9] SRC FTBL, catalogue of advisory services. https://www.srcftbl.com/
[10] Houston Dynamo, club announcement. https://www.houstondynamofc.com/news/houston-dynamo-fc-hire-src-ftbl-to-build-analytics-department
[11] Agency Four, Team Scout methodology and product FAQ. https://agencyfour.app/team-scout
[12] Comparisonator, Virtual Transfer product guide. https://comparisonator.com/products/virtual-transfer
[13] PlayMakerAI, Lunds BK case. https://www.playmaker.ai/posts/lunds-bk-gain-access-to-scouting-of-division-2-sodra-gotaland-with-playmakerai
