# Simulated walkthrough, 3 December 2026

**SIMULATION. NOT USER RESEARCH.** Fifteen language-model personas (football roles) each read screenshots and text of the local build (synthetic demo data) and answered the same tasks. Their answers are hypotheses to test with real people. They are not evidence of what real coaches, scouts or directors would do or pay. No quote here is from a real person.

Personas: sporting director, head coach, academy director, chief scout, part-time scout, data analyst, video analyst, goalkeeping coach, Greek-first assistant coach, club owner, agent, performance coach, U17 youth coach, club administrator, technical director (ex-player).

## What came up most (count of 15 personas)
| Finding | Count | Status |
|---|---|---|
| No single plain line at the top saying who gets another viewing, why, who acts, by when. Everyone said "Actionable: No" and could not tell what to do. Correct answers to the director question varied; self-rated confidence 2 to 4 of 5. | about 10 | Design change: needs approval |
| Phone layout: wide tables cut off, rejected-player row squeezed into a narrow column, labelled-less icon rail, truncated Brief dropdown, score form far below an 80-row list. | 6 | Design change: needs approval |
| "Active target" or "recommended" next to "Hard failures" reads as a contradiction; "Unknown inputs (not failures)" sounds harmless; "which decision governs" not stated. | 6 | Wording; part of the top-line change |
| Named person and date for the decision; pack says "made by system"; next owner is a role. | 5 | Needs a field: approver and decision date |
| Scout saw the model before scoring. Checked: the demo seed already holds a Scout 1 score for Player A1, so showing the model is correct; unscored players stay hidden. The screen did not say so. | 2 | Fixed: both states now explained, EN and EL |
| Film task Done rule not visible; no visible difference between film supplied and closed without footage. | 1 | Backend rule and form exist; the Assignments help text is stale and says any user can mark Done |
| Greek: stitched strings, wrong plural ("1 ακόμη ανησυχίες"), English sample notes and "Player B1" inside Greek, hash shown, "Χοάνη" for funnel. | 1 | Plural fixed; rest open |
| Cost: no worked line (fee + wage x years), no currency basis, no change history or approver. Total commitment shows unknown when no fee. | 2 | Open |
| Evidence Profile: interval meaning, verdict rule and group mean not stated; "8 more seasons" is unhelpful. | 2 | Open |
| Exports could leak ceilings, rejection reasons and decision routes to agents; needs a redacted external view. | 1 | Open, security-relevant |
| Minors and data protection: no consent, retention or minor flag shown per player. | 1 | Open |
| Availability: age, injuries, minutes by season missing. | 1 | Open |
| Phone users prefer a WhatsApp voice note; would use Pythia only for a two-tap opinion form. | 2 | Open |
| Forecast and Ledger honesty (synthetic labelled, release gate closed) was praised by the analyst and the technical director's scepticism targeted the wide ranges. | 2 | Keep |

## Price signals
One simulated owner said 150 euro per month today and 300 after a real pilot. This is one model's guess, not market evidence.

## To test with real people
Every row above. Start with the top-line decision banner and the phone opinion form.
