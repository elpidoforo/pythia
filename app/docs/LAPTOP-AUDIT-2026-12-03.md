# Laptop audit, 3 Dec 2026

Method: Playwright at 1440x800 and 1280x720 (390 spot-check), every registered route as scouting director, analyst, scout and admin. Screenshots: `/tmp/wow/w4/before_*.png`, `/tmp/wow/w4/after_*.png`, final run `/tmp/wow/w4/final_*.png`. Numbers come from `/tmp/wow/w4/before.json` and `after.json`.

| Route(s) | Problem | Fix | Screenshot |
|---|---|---|---|
| all | Content column only 1166px wide beside the sidebar; narrow, cards cramped | `#page` centred, max 1320px, responsive side padding (laptop.css) | after_u_sd_home_1440.png |
| all | Switching page left the previous scroll position or lost it unpredictably; Save/Lock re-render jumped to top | laptop.js: new page scrolls to 0 and focuses the heading; same-page re-render keeps position; hash-param pages (decisionpack, assignments) unaffected | after_u_sd_decisionpack_1440.png |
| all | No way back up on long pages | Back-to-top button after 600px (EN/EL label, reduced-motion aware, hidden in print) | after_u_sd_ledger_1440.png |
| all | 5868 text elements under 11.5px | Minimum size floor in laptop.css; 2712 remain (chart labels, deliberately tiny) | after_u_sd_forecast_1440.png |
| all | Pages had different header and card spacing | One header pattern (h1 32px, accent rule, subtitle) and one card pattern | after_u_sd_brief_1440.png |
| brief, opposition | Native multi-select list with its own scrollbar | Left to worker 3 (ui.js upgrades selects) | after_u_sd_brief_1440.png |
| scouting, forecast, cliptag, ratings, roleprofiles, availability | Small fixed-height panels (320-520px) scrolling inside the page | Panels allowed up to min(74vh,780px) with scroll chaining to the page | after_u_sd_cliptag_1440.png |
| ledger, bigpicture, others | Wide tables squeezed or clipped | Tables wrapped for horizontal scroll, tall ones capped at 70vh with sticky header, numbers right-aligned | after_u_ad_ledger_1440.png |
| decisionpack | Horizontal page scroll from a long red pill | Pills may wrap (laptop.css) | final_u_sd_decisionpack_1440.png |
| forms everywhere | Stacked full-width fields | Auto-fill grid of labelled fields, checkbox rows | after_u_sd_assignments_1440.png |

Open items: the number of inner scrollers rose in the counter because panels are now measured against the taller cap; they are intentional. One intermittent "Maximum call stack size exceeded" showed once during the "after" run (one role, one route, not reproducible in 18 repeat loads); likely a concurrent edit of ui.js at that moment, re-checked in the final run. Re-run the audit after the new shell (top bar and Menu) lands.
