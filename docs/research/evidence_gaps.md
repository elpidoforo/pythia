# Evidence gaps and unverified items (2 Dec 2026)

Method note: every source in evidence.json was opened on 2 Dec 2026 through a fetch tool that returns an extracted summary, not raw page text. Numbers should be re-checked against the PDFs before external use. Direct curl downloads were blocked by the proxy.

## Could not be opened (UNVERIFIED, not in evidence.json)
- Shaikh, "Hierarchical Bayesian Modeling of Cross-League Performance Translation in Elite Football" (SAGE DOI 10.1177/22150218261481583; SportRxiv preprint 953). Both URLs failed. Sprint_04 states it was "viewed directly" and quotes 45 attacking/midfield and 35 defensive moves, a 450-minute threshold and 88.9% to 93.3% interval coverage; I could not confirm any of that. Treat as unverified. 03_methods.md also records it as not opened.
- Mitchell, Russo and Pennington 1989 (prospective hindsight) and the Klein HBR premortem article: not opened. Veinott, Klein and Wiggins 2010 (ISCRAM): only the title and authors page opened; no abstract or results seen, so not used.
- Hvattum and Arntzen 2010 (Elo), Whitaker et al. 2021, PlayeRank, Pappalardo Wyscout dataset, Karun Singh xT original, TacticAI paper, Rossi injury paper, Muehlheusser and Bryson coach papers, CIES MR53, Football Benchmark: carried in earlier notes, not re-opened in this pass, so excluded.
- Emerald "Blind scouting" full text (paywalled): abstract only; sample size and effects unknown. Peer-reviewed label rests on the Emerald abstract page.
- ResearchGate pages (scouting-in-English-football review, conformal NCAA win probability) and PubMed relative-age page: blocked.

## No evidence found in this pass (absence of search hits, not proof of absence)
- A football study reporting AUC, Brier or calibration for "transfer success" with a time-ordered test. Closest (Cwiklinski 2021) has no baseline and no temporal split.
- Public minutes or playing-time forecasting after transfer.
- Conformal prediction applied to football recruitment (only cycling and theory papers opened).
- A direct scout-versus-model agreement study in football. Closest: Jumbo-Visma coaches vs model (cycling) and Owen et al. (scouts, video vs in-person).
- Controlled evidence that decision logs or decision journals improve decisions. Only outcome-feedback and forecasting-training studies opened (indirect).
- Controlled evidence that premortems improve decision accuracy. Only an unrefereed MS thesis (process outcomes) opened.
- Controlled test of independent-first scoring in recruitment; the Kahneman et al. protocol article is practitioner opinion; the structured-interview evidence is from general hiring.

## Discrepancies with earlier notes
- 03_methods.md said Hudl midfielders "near zero"; the paper says fullbacks, centre backs and central midfielders showed no significant relation, and that these were excluded from final modelling as too hard to define. Correlations are test-set feature-to-target fits within five-league data, not validation on real moves.
- The VAEP and Transfer Portal figures in 03_methods.md match what I extracted; the ScoutGPT date is still not stated.
