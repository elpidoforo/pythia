'use strict';
// How two or more scouts' views are described. Pure; no database, clock or network. One table, used by the Decision Pack page, its print/PDF export and its API, in both languages.
//
// Stances: for, against, watch. "watch" (keep watching) is treated as DEFERRED: the person has not yet taken a side. It is never counted as agreement and never as a weak "for".
// The club has not yet said whether keep watching means deferred or weakly positive; that is an open question (PENDING_QUESTION) shown wherever a watch stance appears. The
// working treatment is deferred only because it is the conservative one: it never makes two views look closer than they were recorded.
// Where a label could be read as agreement between different stances, show_stances is true and the page lists the stances themselves beside the label.
// reviewed_by is null until a person at the club has signed off the wording. The wording below is a proposal for that review, not a reviewed text.
const KEYS = ['none', 'one', 'for+for', 'against+against', 'for+against', 'for+watch', 'against+watch', 'watch+watch', 'for+against+watch'];
const L = (key, agreement, show_stances, en, el) => [key, { key, agreement, show_stances, en, el, reviewed_by: null }];
const LABELS = Object.fromEntries([
  L('none', false, false, 'Nobody has recorded an opinion.', 'Κανείς δεν έχει καταγράψει γνώμη.'),
  L('one', false, false, 'One opinion only.', 'Μία μόνο γνώμη.'),
  L('for+for', true, false, 'Agree: everyone is for.', 'Συμφωνία: όλοι είναι υπέρ.'),
  L('against+against', true, false, 'Agree: everyone is against.', 'Συμφωνία: όλοι είναι κατά.'),
  L('for+against', false, true, 'Disagree: someone is for and someone is against.', 'Διαφωνία: κάποιος είναι υπέρ και κάποιος κατά.'),
  L('for+watch', false, true, 'Not settled: someone is for; someone else has deferred (keep watching) and has not taken a side. This is not agreement.', 'Δεν έχει κλείσει: κάποιος είναι υπέρ· κάποιος άλλος έχει αναβάλει (συνεχίστε την παρακολούθηση) και δεν έχει πάρει θέση. Δεν είναι συμφωνία.'),
  L('against+watch', false, true, 'Not settled: someone is against; someone else has deferred (keep watching) and has not taken a side. This is not agreement.', 'Δεν έχει κλείσει: κάποιος είναι κατά· κάποιος άλλος έχει αναβάλει (συνεχίστε την παρακολούθηση) και δεν έχει πάρει θέση. Δεν είναι συμφωνία.'),
  L('watch+watch', false, true, 'Everyone has deferred (keep watching): nobody has taken a side yet, neither for nor against. This is not agreement on the player.', 'Όλοι έχουν αναβάλει (συνεχίστε την παρακολούθηση): κανείς δεν έχει πάρει θέση ακόμη, ούτε υπέρ ούτε κατά. Δεν είναι συμφωνία για τον παίκτη.'),
  L('for+against+watch', false, true, 'Disagree: someone is for and someone is against; someone else has deferred (keep watching).', 'Διαφωνία: κάποιος είναι υπέρ και κάποιος κατά· κάποιος άλλος έχει αναβάλει (συνεχίστε την παρακολούθηση).')
]);
const PENDING_QUESTION = {
  code: 'watch_meaning_unconfirmed',
  en: 'Open question for the club: does "keep watching" mean deferred (no view yet) or weakly positive? Until the club confirms, Pythia shows it as deferred and never as agreement. This is not an answer.',
  el: 'Ανοιχτό ερώτημα προς την ομάδα: το "συνεχίστε την παρακολούθηση" σημαίνει αναβολή (καμία άποψη ακόμη) ή ήπια θετική στάση; Μέχρι να το επιβεβαιώσει η ομάδα, το Pythia το εμφανίζει ως αναβολή και ποτέ ως συμφωνία. Δεν είναι απάντηση.'
};
// stances: a list of 'for' | 'against' | 'watch', one per PERSON (already the latest opinion of each person, already without video verdicts that are not tied to the player).
// Returns the table entry plus pending_question (true whenever a watch stance is present). Order and repeats do not matter; a stance the table does not know is ignored.
function classify(stances) {
  const list = (stances || []).filter(s => s === 'for' || s === 'against' || s === 'watch'), set = new Set(list);
  let key;
  if (!list.length) key = 'none'; else if (list.length === 1) key = 'one';
  else if (set.size === 1) key = list[0] === 'watch' ? 'watch+watch' : list[0] + '+' + list[0];
  else key = ['for', 'against', 'watch'].filter(s => set.has(s)).join('+');
  return { ...LABELS[key], people: list.length, pending_question: set.has('watch'), stances: ['for', 'against', 'watch'].filter(s => set.has(s)) };
}
module.exports = { KEYS, LABELS, PENDING_QUESTION, classify };
