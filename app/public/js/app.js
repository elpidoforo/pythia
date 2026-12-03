'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const USERS = [['u_sd', 'Sporting Director'], ['u_an', 'Analyst'], ['u_s1', 'Scout 1'], ['u_s2', 'Scout 2'], ['u_hc', 'Head Coach'], ['u_ad', 'Admin']];
const me = () => (document.cookie.match(/pythia_user=([^;]+)/) || [])[1] || 'u_sd';
// Route lifecycle (P7). renderGen counts page loads; startGen is set only while a page function runs its synchronous start, so the requests it
// makes first are tagged with that load. A tagged response that arrives after a newer load began throws a stale error before the page can draw.
let renderGen = 0, startGen = null, shownRoute = '', loadSnap = null;
const isStale = (e) => !!(e && e.stale);
async function api(path, body, method) {
  const tag = startGen;
  const r = await fetch('/api' + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': me() }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (tag !== null && tag !== renderGen) { const s = new Error('stale page load'); s.stale = true; throw s; }
  if (!r.ok) { const e = new Error(j.error || r.statusText); e.data = j; e.status = r.status; throw e; } return j;
}
const PM = new Proxy(window.PYM || {}, { get: (o, k) => o[k] || (() => '') }); // motion + floating UI (js/motion.js); harmless if absent
const NAV = []; // filled by PY.register: [key, label, order, group]
const BASE = [['home', 'Home', 0, 'Start'], ['brief', 'Brief Builder', 10, 'Recruit'], ['scouting', 'Scouting', 20, 'Recruit'], ['forecast', 'Forecast & Fees', 30, 'Decide'], ['decisions', 'Funnel & Decisions', 40, 'Decide'], ['vortex', 'Recruitment Vortex', 50, 'Recruit'], ['sources', 'Sources & Rights', 60, 'Data'], ['ledger', 'Validation Ledger', 70, 'Prove'], ['chat', 'Pythia Chat', 90, 'Start']];
BASE.forEach(b => NAV.push(b));
const syn = '<span class="syn">Synthetic sample</span>';
let state = { brief: null, player: null };
const pages = {};
// A 403 about a missing role permission gets a plain explanation (EN/EL) with the permission name in small text. Other 403 reasons (for example the
// handover rule) are shown as the server wrote them. lang and t() are defined further down; this only runs after they exist.
const permOf = (e) => { const m = e && e.status === 403 && /^Role (\S+) lacks permission (\S+)$/.exec(e.message || ''); return m ? { role: m[1], perm: m[2] } : null; };
const denied = (e, cls) => { const p = permOf(e); return `<div class="${cls || 'err'} denied"><b>${esc(t('denied_t'))}</b> ${esc(t('denied_b'))}<div class="sub denied-perm">${esc(t('denied_p'))}: ${esc(p.perm)} · ${esc(t('denied_r'))}: ${esc(ROLE_EL_OR(p.role))}</div></div>`; };
const ROLE_EL_OR = (r) => (lang === 'el' ? (ROLE_EL[r] || r) : r.replace('_', ' '));
const userName = (id) => { if (id == null || id === '') return ''; if (id === 'system') return t('u_system'); const u = USERS.find(x => x[0] === id); return u ? (lang === 'el' ? (USER_EL[u[1]] || u[1]) : u[1]) : String(id); };
const briefLabel = (b) => `${b.title} · v${b.current.version} ${b.current.status === 'locked' ? t('b_locked') : t('b_draft')}`;
// Which brief a page shows: the one picked (kept across reloads), else the first. Several briefs exist (for example the locked nominated-player brief).
const pickBrief = (briefs) => { const want = state.brief || ls.get('pythia_brief'); const b = briefs.find(x => x.id === want) || briefs[0]; if (b) state.brief = b.id; return b; };
const briefPicker = (briefs, b) => briefs.length > 1 ? `<div class="card briefpick"><label>${esc(t('b_pick'))} <select id="bsel">${briefs.map(x => `<option value="${esc(x.id)}" ${b && x.id === b.id ? 'selected' : ''}>${esc(briefLabel(x))}</option>`).join('')}</select></label></div>` : '';
const wireBriefPicker = () => { const el = $('#bsel'); if (el) el.onchange = () => { state.brief = el.value; ls.set('pythia_brief', el.value); render(); }; };
const msg = (el, e) => { el.innerHTML = e ? (permOf(e) ? denied(e) : `<div class="err">${esc(e.message)}${e.data?.missing ? ' — ' + (lang === 'el' ? 'λείπει' : 'missing') + ': ' + e.data.missing.map(k => esc(PYFMT.label(k, lang))).join(', ') : ''}${e.data?.reasons ? ' — ' + e.data.reasons.map(esc).join('; ') : ''}</div>`) : ''; };

/* ---------- storage + motion helpers ---------- */
const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } } };
const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

/* ---------- i18n (shell, menu, home, welcome only; page-internal strings stay English) ---------- */
let lang = ls.get('pythia_lang') === 'el' ? 'el' : 'en';
const I18N = {
  en: {
    menu: 'Menu', search: 'Search pages…', nomatch: 'No page matches', viewing: 'Viewing as', about: 'About', aboutTip: 'Mission and principles', synPill: 'Synthetic sample', foot: 'Concept build · synthetic demo data',
    g_Start: 'Start', g_Recruit: 'Recruit', g_Decide: 'Decide', g_Data: 'Data', g_Agents: 'Agents', g_Prove: 'Prove', g_Pathways: 'Pathways', g_Evidence: 'Evidence', g_Other: 'More',
    w_eyebrow: 'Welcome to Pythia', w_title: 'Recruitment decisions you can check later', w_mission: 'Pythia helps a football club make recruitment decisions that can be reviewed afterwards: a locked brief, independent scouting, honest forecasts and a ledger that scores them.',
    w_p1t: 'Checkable decisions', w_p1: 'Briefs are locked and versioned, and every action is logged.',
    w_p2t: 'Independent scoring', w_p2: 'Scouts score before they see the model; big gaps go to arbitration.',
    w_p3t: 'Forecasts abstain when evidence is thin', w_p3: 'No number is better than a made-up number, and the reason is shown.',
    w_syn: 'Everything here is synthetic demo data. It shows how the workflow runs, not how well it predicts on real football.', w_start: 'Start exploring', w_close: 'Close',
    h_eyebrow: 'Live from the workspace', h_title: 'Recruit decisions you can check later', h_sub: 'Data flows from collecting agents and sources into one record, then through the loop: brief, score, forecast, decide, prove. Counts and titles are real rows; the demo pool is synthetic.', h_open: 'Open the Vortex', h_records: 'records', h_empty: 'No records in the pool yet.',
    st_long_list: 'Long list', st_shortlist: 'Shortlist', st_approached: 'Approached', st_negotiating: 'Negotiating', st_signed: 'Signed', st_rejected: 'Rejected',
    k_briefs: 'Briefs', k_frozen: 'Frozen forecasts', k_sources: 'Registered sources', k_audit: 'Audit events (recent)', k_chain: 'Audit chain', k_intact: 'Intact', k_broken: 'Broken',
    map_title: 'Platform map', map_sub: 'Each menu section is a box: fold it, pin it as a floating panel, or drag it by its header.', open: 'Open',
    s_built: 'Built', s_data: 'Needs real data', s_script: 'Scripted demo', s_unknown: 'Status not declared',
    m_title: 'Your missions', m_none: 'No missions for this role.', unavail: 'Some figures are unavailable for this role.',
    notice: 'Everything in this workspace is synthetic demo data. The guide and chat are scripted, not a live AI model. Forecast scores shown are not evidence the method works on real football data.',
    c_none: 'No data to chart yet.',
    loading: 'Loading…', loading_note: 'Loading the workspace. Figures and the audit chain status appear only once they have been read.', k_pending: 'Not read yet',
    st_unassigned: 'Not in funnel', k_pool: 'Centre-backs in demo pool (own squad included)',
    denied_t: 'Your role cannot open this page.', denied_b: 'Switch to another role in the Viewing as menu, or ask a Sporting Director.', denied_p: 'Permission needed', denied_r: 'your role',
    b_pick: 'Brief', b_locked: 'locked', b_draft: 'draft', u_system: 'System (automatic)',
    f_noedit_t: 'Your role cannot move players in the funnel.', f_noedit_b: 'Moving a player needs the pool.edit permission, which the Analyst role has. You can still read the funnel and the decision log.',
    v_open_list: 'Open the named shortlist', v_list_h: 'Shortlisted players', v_list_close: 'Close the list', v_el_active: 'active target', v_el_reopened: 'reopened, active again', v_el_rejected: 'rejected, not reopened: not an active target', v_el_unknown: 'eligibility unknown', v_c_elig: 'Eligibility', v_na_note: 'of these are not active targets (rejected and not reopened). They are shown, not hidden.', v_notset: 'not set', v_c_club: 'Club', v_c_pos: 'Position', v_c_stage: 'Stage', v_c_owner: 'Owner', v_c_next: 'Next action', v_c_last: 'Last decision', v_review_by: 'Review by', v_no_sl: 'No players are shortlisted in this scope.', v_hidden: 'Names are hidden for your role: only the count is shown.', v_open_prof: 'Open profile', v_dot_help: 'Select a dot with a tap or click, or focus the chart and use the arrow keys, then press Enter to see its detail.', v_dot_none: 'No dot selected.', v_scope_l: 'Scope', v_scope_brief: 'brief', v_scope_nobrief: 'all briefs (none selected)', v_scope_pos: 'position', v_scope_cb: 'centre-back (CB)', v_scope_excl: 'own-squad players are excluded', v_chart_lbl: 'Recruitment Vortex chart, one dot per external centre-back; arrow keys move between dots, Enter opens the detail', v_as_of: 'as of', v_shortlisted: 'shortlisted',
    v_scope: 'Counts external centre-backs only: own-squad centre-backs and players in other positions are not shown here, so this total is lower than the Home count and the Funnel table.',
    k_records_v: 'dots in total', v_legend_note: 'Grey dots are not yet in any funnel stage.', f_scope: 'Funnel rows cover every position; the Vortex shows centre-backs only.', f_total: 'players in funnel'
  },
  el: {
    menu: 'Μενού', search: 'Αναζήτηση σελίδων…', nomatch: 'Καμία σελίδα δεν ταιριάζει', viewing: 'Προβολή ως', about: 'Σχετικά', aboutTip: 'Αποστολή και αρχές', synPill: 'Συνθετικό δείγμα', foot: 'Πρότυπο έργο · συνθετικά δεδομένα επίδειξης',
    g_Start: 'Έναρξη', g_Recruit: 'Στρατολόγηση', g_Decide: 'Απόφαση', g_Data: 'Δεδομένα', g_Agents: 'Πράκτορες', g_Prove: 'Απόδειξη', g_Pathways: 'Διαδρομές', g_Evidence: 'Τεκμηρίωση', g_Other: 'Περισσότερα',
    w_eyebrow: 'Καλώς ήρθατε στην Pythia', w_title: 'Αποφάσεις στρατολόγησης που μπορούν να ελεγχθούν', w_mission: 'Η Pythia βοηθά μια ποδοσφαιρική ομάδα να παίρνει αποφάσεις στρατολόγησης που μπορούν να αξιολογηθούν εκ των υστέρων: κλειδωμένο brief, ανεξάρτητο σκάουτινγκ, ειλικρινείς προβλέψεις και ένα μητρώο που τις βαθμολογεί.',
    w_p1t: 'Ελέγξιμες αποφάσεις', w_p1: 'Τα brief κλειδώνουν και έχουν εκδόσεις, και κάθε ενέργεια καταγράφεται.',
    w_p2t: 'Ανεξάρτητη βαθμολόγηση', w_p2: 'Οι σκάουτ βαθμολογούν πριν δουν το μοντέλο· οι μεγάλες διαφωνίες πάνε σε διαιτησία.',
    w_p3t: 'Η πρόβλεψη δεν απαντά όταν τα στοιχεία δεν αρκούν', w_p3: 'Καλύτερα κανένας αριθμός παρά ένας επινοημένος, και εμφανίζεται ο λόγος.',
    w_syn: 'Όλα εδώ είναι συνθετικά δεδομένα επίδειξης. Δείχνουν πώς λειτουργεί η ροή εργασίας, όχι πόσο καλά προβλέπει στο πραγματικό ποδόσφαιρο.', w_start: 'Ξεκινήστε', w_close: 'Κλείσιμο',
    h_eyebrow: 'Ζωντανά από τον χώρο εργασίας', h_title: 'Αποφάσεις στρατολόγησης που μπορείτε να ελέγξετε', h_sub: 'Τα δεδομένα ρέουν από πράκτορες και πηγές σε μία εγγραφή και μετά στον κύκλο: brief, βαθμολόγηση, πρόβλεψη, απόφαση, απόδειξη. Οι αριθμοί και οι τίτλοι είναι πραγματικές εγγραφές· το δείγμα επίδειξης είναι συνθετικό.', h_open: 'Άνοιγμα της Δίνης', h_records: 'εγγραφές', h_empty: 'Δεν υπάρχουν ακόμη εγγραφές.',
    st_long_list: 'Μακρά λίστα', st_shortlist: 'Σύντομη λίστα', st_approached: 'Επαφή', st_negotiating: 'Διαπραγμάτευση', st_signed: 'Υπογραφή', st_rejected: 'Απόρριψη',
    k_briefs: 'Brief', k_frozen: 'Παγωμένες προβλέψεις', k_sources: 'Καταχωρημένες πηγές', k_audit: 'Συμβάντα ελέγχου (πρόσφατα)', k_chain: 'Αλυσίδα ελέγχου', k_intact: 'Άθικτη', k_broken: 'Κατεστραμμένη',
    map_title: 'Χάρτης πλατφόρμας', map_sub: 'Κάθε ενότητα του μενού είναι ένα κουτί: συμπτύξτε το, καρφιτσώστε το ως πλωτό πάνελ ή σύρτε το από την κεφαλίδα.', open: 'Άνοιγμα',
    s_built: 'Έτοιμο', s_data: 'Χρειάζεται πραγματικά δεδομένα', s_script: 'Σεναριακή επίδειξη', s_unknown: 'Μη δηλωμένη κατάσταση',
    m_title: 'Οι αποστολές σας', m_none: 'Καμία αποστολή για αυτόν τον ρόλο.', unavail: 'Ορισμένα στοιχεία δεν είναι διαθέσιμα για αυτόν τον ρόλο.',
    notice: 'Όλα σε αυτόν τον χώρο εργασίας είναι συνθετικά δεδομένα επίδειξης. Ο οδηγός και η συνομιλία είναι σεναριακά, όχι ζωντανό μοντέλο AI. Οι βαθμολογίες πρόβλεψης δεν αποτελούν απόδειξη ότι η μέθοδος δουλεύει σε πραγματικά δεδομένα ποδοσφαίρου.',
    c_none: 'Δεν υπάρχουν ακόμη δεδομένα για γράφημα.',
    loading: 'Φόρτωση…', loading_note: 'Φόρτωση του χώρου εργασίας. Οι αριθμοί και η κατάσταση της αλυσίδας ελέγχου εμφανίζονται μόνο αφού διαβαστούν.', k_pending: 'Δεν έχει διαβαστεί ακόμη',
    st_unassigned: 'Εκτός χοάνης', k_pool: 'Στόπερ στο δείγμα επίδειξης (με την ομάδα μας)',
    denied_t: 'Ο ρόλος σας δεν μπορεί να ανοίξει αυτή τη σελίδα.', denied_b: 'Αλλάξτε ρόλο από το μενού Προβολή ως ή ζητήστε από έναν Αθλητικό Διευθυντή.', denied_p: 'Απαιτούμενη άδεια', denied_r: 'ο ρόλος σας',
    b_pick: 'Brief', b_locked: 'κλειδωμένο', b_draft: 'πρόχειρο', u_system: 'Σύστημα (αυτόματο)',
    f_noedit_t: 'Ο ρόλος σας δεν μπορεί να μετακινεί παίκτες στη χοάνη.', f_noedit_b: 'Η μετακίνηση παίκτη απαιτεί την άδεια pool.edit, που έχει ο ρόλος του Αναλυτή. Μπορείτε να διαβάσετε τη χοάνη και το αρχείο αποφάσεων.',
    v_open_list: 'Άνοιγμα ονομαστικής λίστας', v_list_h: 'Παίκτες στη βραχεία λίστα', v_list_close: 'Κλείσιμο λίστας', v_el_active: 'ενεργός στόχος', v_el_reopened: 'άνοιξε ξανά, ενεργός', v_el_rejected: 'απορρίφθηκε, δεν άνοιξε ξανά: όχι ενεργός στόχος', v_el_unknown: 'άγνωστη επιλεξιμότητα', v_c_elig: 'Επιλεξιμότητα', v_na_note: 'από αυτούς δεν είναι ενεργοί στόχοι (απορρίφθηκαν και δεν άνοιξαν ξανά). Εμφανίζονται, δεν κρύβονται.', v_notset: 'δεν έχει οριστεί', v_c_club: 'Σύλλογος', v_c_pos: 'Θέση', v_c_stage: 'Στάδιο', v_c_owner: 'Υπεύθυνος', v_c_next: 'Επόμενη ενέργεια', v_c_last: 'Τελευταία απόφαση', v_review_by: 'Επανεξέταση έως', v_no_sl: 'Δεν υπάρχουν παίκτες στη βραχεία λίστα σε αυτό το πεδίο.', v_hidden: 'Τα ονόματα είναι κρυφά για τον ρόλο σας: εμφανίζεται μόνο το πλήθος.', v_open_prof: 'Άνοιγμα προφίλ', v_dot_help: 'Επιλέξτε μια κουκκίδα με πάτημα ή κλικ, ή εστιάστε στο διάγραμμα και χρησιμοποιήστε τα βέλη και μετά το Enter για λεπτομέρειες.', v_dot_none: 'Δεν έχει επιλεγεί κουκκίδα.', v_scope_l: 'Πεδίο', v_scope_brief: 'brief', v_scope_nobrief: 'όλα τα brief (κανένα επιλεγμένο)', v_scope_pos: 'θέση', v_scope_cb: 'στόπερ (CB)', v_scope_excl: 'οι παίκτες της δικής μας ομάδας εξαιρούνται', v_chart_lbl: 'Διάγραμμα Δίνης Στρατολόγησης, μία κουκκίδα ανά εξωτερικό στόπερ· τα βέλη μετακινούν ανάμεσα στις κουκκίδες, το Enter ανοίγει τις λεπτομέρειες', v_as_of: 'στις', v_shortlisted: 'στη βραχεία λίστα',
    v_scope: 'Μετρά μόνο εξωτερικούς στόπερ: οι στόπερ της δικής μας ομάδας και οι παίκτες άλλων θέσεων δεν εμφανίζονται εδώ, γι' + "'" + 'αυτό το σύνολο είναι μικρότερο από της Αρχικής και του πίνακα Χοάνης.',
    k_records_v: 'κουκκίδες συνολικά', v_legend_note: 'Οι γκρίζες κουκκίδες δεν ανήκουν ακόμη σε κανένα στάδιο της χοάνης.', f_scope: 'Οι γραμμές της Χοάνης καλύπτουν κάθε θέση· η Δίνη δείχνει μόνο στόπερ.', f_total: 'παίκτες στη χοάνη'
  }
};
const t = (k) => (I18N[lang] && I18N[lang][k]) ?? I18N.en[k] ?? k;
const NAV_LABELS = { el: { guidereport: 'Αναφορά οδηγού', home: 'Αρχική', brief: 'Δημιουργία Brief', scouting: 'Σκάουτινγκ', forecast: 'Πρόβλεψη & Τιμήματα', decisions: 'Χοάνη & Αποφάσεις', vortex: 'Δίνη Στρατολόγησης', sources: 'Πηγές & Δικαιώματα', ledger: 'Μητρώο Επικύρωσης', chat: 'Συνομιλία Pythia', uncertainty: 'Εργαστήριο Μικρών Δειγμάτων', linkage: 'Σύνδεση Ταυτότητας', scoutai: 'Scout ΤΝ', ratings: 'Φόρμα Προσαρμοσμένη στο Πρόγραμμα', similar: 'Παρόμοιοι Παίκτες', cliptag: 'Επισήμανση Κλιπ', signedreports: 'Παγωμένες Αναφορές', assignments: 'Αναθέσεις Αναλυτών', nominated: 'Προτεινόμενοι Παίκτες', observation: 'Κάλυψη Παρατήρησης', playback: 'Επισημασμένη Αναπαραγωγή', cohortcoverage: 'Κάλυψη Cohort', youthformat: 'Μορφές Νέων', decisionpack: 'Πακέτο Απόφασης', claimrec: 'Έλεγχος Ισχυρισμών', evidenceprofile: 'Προφίλ Τεκμηρίων', leaguebridge: 'Γέφυρα Πρωταθλημάτων' } };
const navLabel = (k, l) => (lang === 'el' && NAV_LABELS.el[k]) || l;
const ROLE_EL = { sporting_director: 'Αθλητικός Διευθυντής', analyst: 'Αναλυτής', scout: 'Σκάουτ', head_coach: 'Προπονητής', admin: 'Διαχειριστής' };
const USER_EL = { 'Sporting Director': 'Αθλητικός Διευθυντής', 'Analyst': 'Αναλυτής', 'Scout 1': 'Σκάουτ 1', 'Scout 2': 'Σκάουτ 2', 'Head Coach': 'Προπονητής', 'Admin': 'Διαχειριστής' };
const MISSION_EL = { 'Lock your first brief': 'Κλειδώστε το πρώτο σας brief', 'Seal the club list': 'Σφραγίστε τη λίστα ομάδων', 'Review arbitration cases': 'Εξετάστε τις υποθέσεις διαιτησίας', 'Record a decision with a reason': 'Καταγράψτε μια απόφαση με αιτιολογία', 'Check data coverage': 'Ελέγξτε την κάλυψη δεδομένων', 'Run a destination forecast': 'Τρέξτε πρόβλεψη προορισμού', 'Freeze a forecast in the ledger': 'Παγώστε μια πρόβλεψη στο μητρώο', 'Score a player before seeing the model': 'Βαθμολογήστε έναν παίκτη πριν δείτε το μοντέλο', 'Flag a concern with an evidence label': 'Σημειώστε μια ανησυχία με ετικέτα τεκμηρίου', 'Review the shortlist': 'Εξετάστε τη σύντομη λίστα', 'Check source licences': 'Ελέγξτε τις άδειες των πηγών', 'Verify the audit chain': 'Επαληθεύστε την αλυσίδα ελέγχου' };
// One-line purpose + honest status per known tool key. status: built | data (needs real data) | script
const TOOL_BLURBS = {
  brief: { s: 'built', en: 'Lock a recruitment brief, keep its versions and seal the club list.', el: 'Κλειδώστε ένα brief στρατολόγησης, κρατήστε εκδόσεις και σφραγίστε τη λίστα ομάδων.' },
  scouting: { s: 'built', en: 'Scouts score before seeing the model; big gaps go to arbitration.', el: 'Οι σκάουτ βαθμολογούν πριν δουν το μοντέλο· τα μεγάλα χάσματα πάνε σε διαιτησία.' },
  forecast: { s: 'data', en: 'Minutes-played forecast that abstains when evidence is thin, plus fee ranges.', el: 'Πρόβλεψη λεπτών συμμετοχής που απέχει όταν τα στοιχεία είναι λίγα, και εύρη τιμημάτων.' },
  decisions: { s: 'built', en: 'Move players through the funnel with an owner and log every decision.', el: 'Μετακινήστε παίκτες στη χοάνη με υπεύθυνο και καταγράψτε κάθε απόφαση.' },
  vortex: { s: 'built', en: 'Every centre-back record, placed by funnel stage.', el: 'Κάθε εγγραφή στόπερ, τοποθετημένη ανά στάδιο της χοάνης.' },
  sources: { s: 'built', en: 'Source register, licence rights, coverage audit and export gating.', el: 'Μητρώο πηγών, δικαιώματα αδειών, έλεγχος κάλυψης και περιορισμοί εξαγωγής.' },
  ledger: { s: 'data', en: 'Frozen forecasts scored against a baseline once outcomes mature; audit chain.', el: 'Παγωμένες προβλέψεις που βαθμολογούνται έναντι βάσης όταν ωριμάσουν τα αποτελέσματα· αλυσίδα ελέγχου.' },
  roleprofiles: { s: 'unknown', en: 'Role Profile Studio: describe what a position needs before the search starts.', el: 'Role Profile Studio: περιγράψτε τι χρειάζεται μια θέση πριν ξεκινήσει η αναζήτηση.' },
  opposition: { s: 'unknown', en: 'Opposition Pack: prepare a view of the opponents you will face.', el: 'Opposition Pack: προετοιμάστε μια εικόνα των αντιπάλων που θα αντιμετωπίσετε.' },
  coachevidence: { s: 'unknown', en: 'Coach Evidence Sheet: compare coaches side by side on recorded evidence.', el: 'Coach Evidence Sheet: συγκρίνετε προπονητές δίπλα-δίπλα με βάση καταγεγραμμένα στοιχεία.' },
  alerts: { s: 'unknown', en: 'Rule-based checks that list the rows behind each alert.', el: 'Έλεγχοι βάσει κανόνων που δείχνουν τις γραμμές πίσω από κάθε ειδοποίηση.' },
  succession: { s: 'unknown', en: 'Squad succession: who can replace whom.', el: 'Διαδοχή στο ρόστερ: ποιος μπορεί να αντικαταστήσει ποιον.' },
  availability: { s: 'unknown', en: 'Club-approved player status: who set it, when, from which source.', el: 'Κατάσταση παικτών εγκεκριμένη από τη λέσχη: ποιος, πότε, από ποια πηγή.' },
  pitch: { s: 'unknown', en: 'Layers over the pitch, one mark per player row.', el: 'Στρώματα πάνω στον αγωνιστικό χώρο, ένα σημάδι ανά παίκτη.' },
  atlas: { s: 'unknown', en: 'Researched real data sources, coverage and licences.', el: 'Πραγματικές πηγές δεδομένων, κάλυψη και άδειες.' },
  feeds: { s: 'unknown', en: 'Data feeds and their status.', el: 'Τροφοδοσίες δεδομένων και η κατάστασή τους.' },
  bigpicture: { s: 'unknown', en: 'Real counts and titles flowing through the recruitment loop.', el: 'Πραγματικοί αριθμοί και τίτλοι μέσα στον κύκλο στρατολόγησης.' },
  decisionroom: { s: 'unknown', en: 'Rule-based seats review one decision; a human approves the verdict.', el: 'Θέσεις βάσει κανόνων εξετάζουν μια απόφαση· άνθρωπος εγκρίνει την κρίση.' },
  agents: { s: 'unknown', en: 'Agent work waiting for a human approval.', el: 'Εργασίες πρακτόρων που περιμένουν ανθρώπινη έγκριση.' },
  // The first sentence of each blurb (up to 42 characters) is what the menu shows under the name.
  uncertainty: { s: 'data', en: 'Honest error bars for thin data. Shrinkage, conformal intervals, return curves, calibration and drift; each part abstains when its gate is not met.', el: 'Τίμια όρια σφάλματος για λίγα δεδομένα. Συρρίκνωση, συμμορφικά διαστήματα, καμπύλες επιστροφής, βαθμονόμηση και μετατόπιση· κάθε μέρος δεν υπολογίζει όταν δεν πληροί το όριό του.' },
  linkage: { s: 'data', en: 'Match one player across sources. Proposes same-player pairs with a human review queue; nothing is merged.', el: 'Ο ίδιος παίκτης σε πηγές. Προτείνει ζεύγη ίδιου παίκτη με ουρά ανθρώπινου ελέγχου· τίποτα δεν συγχωνεύεται.' },
  scoutai: { s: 'data', en: 'Checked reports and note checks. Every sentence is tied to a row, and a scout note is compared with the numbers.', el: 'Ελεγμένες αναφορές και σημειώσεις. Κάθε πρόταση δένεται με μια γραμμή και μια σημείωση σκάουτ συγκρίνεται με τους αριθμούς.' },
  ratings: { s: 'data', en: 'Team strength adjusted for schedule. Attack and defence ratings with intervals, and how they would adjust a player\'s per-90 numbers.', el: 'Δύναμη ομάδων με βάση το πρόγραμμα. Βαθμολογίες επίθεσης και άμυνας με διαστήματα και πώς θα προσάρμοζαν τους αριθμούς ανά 90 ενός παίκτη.' },
  similar: { s: 'data', en: 'Players with a similar per-90 profile. Standardised within position and league group, with distance and a low-contrast warning.', el: 'Παίκτες με παρόμοιο προφίλ ανά 90. Τυποποιημένοι εντός θέσης και ομάδας πρωταθλημάτων, με απόσταση και προειδοποίηση χαμηλής αντίθεσης.' },
  cliptag: { s: 'data', en: 'Tag clips and calibrate the pitch. Manual tags with a pitch point from clicked landmarks and a stated pitch size.', el: 'Επισήμανση κλιπ και βαθμονόμηση γηπέδου. Χειροκίνητες ετικέτες με σημείο στο γήπεδο από σημεία αναφοράς και δηλωμένο μέγεθος γηπέδου.' },
  signedreports: { s: 'built', en: 'Dated, versioned player reports. A hash-chained record, unsigned unless a report key is set; rights rechecked at retrieval.', el: 'Αναφορές παικτών με εκδόσεις. Αλυσίδα κατακερματισμού, χωρίς υπογραφή αν δεν οριστεί κλειδί· επανέλεγχος δικαιωμάτων κατά την ανάκτηση.' },
  assignments: { s: 'built', en: 'Hand out missing-film tasks. An owner, due date and evidence for each analyst task.', el: 'Αναθέσεις για βίντεο που λείπει. Υπεύθυνος, προθεσμία και τεκμήρια για κάθε εργασία αναλυτή.' },
  nominated: { s: 'built', en: 'Clubs nominate players for a brief. Brief filters are re-run and any exception is recorded.', el: 'Οι ομάδες προτείνουν παίκτες για brief. Τα φίλτρα εκτελούνται ξανά και κάθε εξαίρεση καταγράφεται.' },
  observation: { s: 'built', en: 'Which minutes of a match we actually have footage of, per player. Overlapping clips count once (0-20 and 15-30 is 30 minutes). The rest is unknown, not zero, and nothing is extrapolated. No score.', el: 'Ποια λεπτά ενός αγώνα έχουμε πράγματι σε βίντεο, ανά παίκτη. Τα κλιπ που επικαλύπτονται μετρούν μία φορά (0-20 και 15-30 είναι 30 λεπτά). Τα υπόλοιπα είναι άγνωστα, όχι μηδέν, και τίποτα δεν εικάζεται. Χωρίς βαθμό.' },
  playback: { s: 'built', en: 'Open a timed action from a tagged clip only where a grant you typed in covers it. Expired, missing or unknown-expiry grants deny playback with a reason; the tag, match time and note stay visible. Pythia never plays or checks video.', el: 'Ανοίξτε μια χρονισμένη ενέργεια από επισημασμένο κλιπ μόνο όπου την καλύπτει άδεια που καταχωρίσατε. Λήξασες, ελλιπείς ή άδειες με άγνωστη λήξη απορρίπτουν την αναπαραγωγή με λόγο· η ετικέτα, ο χρόνος αγώνα και η σημείωση μένουν ορατά. Το Pythia δεν παίζει ούτε ελέγχει βίντεο.' },
  cohortcoverage: { s: 'built', en: "How many peers sit behind each women's cohort. The sample size is always shown; a percentile appears only from a stated minimum (default 10) and is otherwise withheld, with a task for observation. No score. Invented sample only.", el: 'Πόσες ομότιμες υπάρχουν πίσω από κάθε γυναικείο cohort. Το μέγεθος δείγματος εμφανίζεται πάντα· ποσοστιαία θέση εμφανίζεται μόνο από δηλωμένο ελάχιστο (προεπιλογή 10), αλλιώς αποκρύπτεται, με εργασία παρατήρησης. Χωρίς βαθμό. Μόνο επινοημένο δείγμα.' },
  youthformat: { s: 'built', en: 'How long a youth match lasts depends on the season, the age category and the competition. Check those, then see what share of a match a player played. No length is built in: each is cited or a labelled assumption, and with no rule the answer is unknown.', el: 'Η διάρκεια ενός αγώνα νέων εξαρτάται από τη σεζόν, την ηλικιακή κατηγορία και τη διοργάνωση. Ελέγξτε τα και δείτε ποιο ποσοστό του αγώνα έπαιξε ο παίκτης. Καμία διάρκεια δεν είναι ενσωματωμένη: καθεμία παρατίθεται ή είναι επισημασμένη υπόθεση, και χωρίς κανόνα η απάντηση είναι άγνωστο.' },
  decisionpack: { s: 'built', en: 'One page for the meeting: up to three finalists for one locked brief, side by side: brief fit, deal cost, a strength, a concern, playable film, scout agreement and next action. No score, no ranking.', el: 'Μία σελίδα για τη συνάντηση: έως τρεις φιναλίστ για ένα κλειδωμένο brief, δίπλα-δίπλα: ταίριασμα με το brief, κόστος συμφωνίας, μία δύναμη, μία ανησυχία, βίντεο, συμφωνία σκάουτ και επόμενη ενέργεια. Χωρίς βαθμό, χωρίς κατάταξη.' },
  claimrec: { s: 'built', en: 'Claims from an agent, CV or club are checked against stored rows: supported, contradicted or not checkable. No score.', el: 'Οι ισχυρισμοί ατζέντη, βιογραφικού ή ομάδας ελέγχονται με τις αποθηκευμένες γραμμές: επιβεβαιώνεται, αντικρούεται ή δεν ελέγχεται. Χωρίς βαθμό.' },
  evidenceprofile: { s: 'built', en: 'Each per-90 metric of a player with the minutes behind it, a cautious estimate, an interval and a plain verdict. No overall rating.', el: 'Κάθε μετρική ανά 90 ενός παίκτη με τα λεπτά πίσω της, μια προσεκτική εκτίμηση, ένα διάστημα και μια απλή κρίση. Χωρίς συνολική βαθμολογία.' },
  leaguebridge: { s: 'built', en: 'How per-90 numbers change for players who moved between two competitions. Shrunk factor with interval and n movers; abstains under 5 movers; no chaining.', el: 'Πώς αλλάζουν τα νούμερα ανά 90 για παίκτες που μετακινήθηκαν μεταξύ δύο πρωταθλημάτων. Συρρικνωμένος συντελεστής με διάστημα και αριθμό μετακινούμενων· δεν απαντά κάτω από 5 μετακινούμενους· χωρίς αλυσίδωση.' },
  chat: { s: 'script', en: 'Scripted keyword assistant over this workspace. Not a language model.', el: 'Σεναριακός βοηθός λέξεων-κλειδιών πάνω στον χώρο εργασίας. Όχι γλωσσικό μοντέλο.' }
};
const STAGES_COL = { unassigned: '#93A1B5', long_list: '#6EA8FF', shortlist: '#A78BFA', approached: '#F2B84B', negotiating: '#34D3B5', signed: '#5BE08A', rejected: '#FF6B6B' };

/* ---------- tooltip + chart kit (dependency-free inline SVG) ---------- */
const PAL = ['#34D3B5', '#6EA8FF', '#A78BFA', '#F2B84B', '#5BE08A', '#FF6B6B'];
const tip = {
  el: null,
  show(html, x, y) { if (!this.el) { this.el = document.createElement('div'); this.el.className = 'pytip'; document.body.appendChild(this.el); } const e = this.el; e.innerHTML = html; e.style.display = 'block'; const w = e.offsetWidth, h = e.offsetHeight; e.style.left = Math.max(6, Math.min(innerWidth - w - 6, x + 14)) + 'px'; e.style.top = Math.max(6, Math.min(innerHeight - h - 6, y + 14)) + 'px'; },
  hide() { if (this.el) this.el.style.display = 'none'; }
};
function wireTips(root) {
  root.addEventListener('mousemove', (ev) => { const n = ev.target.closest && ev.target.closest('[data-tip]'); if (n && root.contains(n)) tip.show(n.getAttribute('data-tip'), ev.clientX, ev.clientY); else tip.hide(); });
  root.addEventListener('mouseleave', () => tip.hide());
}
const fmtN = (v) => (typeof v === 'number' ? (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : String(Math.round(v * 100) / 100)) : String(v));
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const emptyChart = (el) => { el.innerHTML = `<div class="sub chart-empty">${esc(t('c_none'))}</div>`; };
const charts = {
  // data: [{label, value, color?}] -> horizontal bars
  bar(el, data, o = {}) {
    data = (data || []).filter(d => d && typeof d.value === 'number'); if (!data.length) return emptyChart(el);
    const rowH = 28, W = 560, lw = o.labelWidth || 170, rw = 56, H = data.length * rowH + 6, max = Math.max(...data.map(d => d.value), 1);
    const rows = data.map((d, i) => { const c = d.color || PAL[0], bw = Math.max(d.value > 0 ? 3 : 0, (W - lw - rw) * d.value / max), y = i * rowH + 4;
      return `<g class="bar-row" data-tip="${esc(esc(d.label))}: <b>${esc(fmtN(d.value))}${o.unit ? ' ' + esc(esc(o.unit)) : ''}</b>"><rect x="0" y="${y - 2}" width="${W}" height="${rowH - 2}" fill="transparent"/><text x="0" y="${y + 14}" class="ct">${esc(clip(d.label, 26))}</text><rect x="${lw}" y="${y + 3}" width="${W - lw - rw}" height="12" rx="6" class="ctrack"/><rect x="${lw}" y="${y + 3}" width="${bw}" height="12" rx="6" fill="${c}" class="cbar" style="animation-delay:${i * 50}ms"/><text x="${lw + bw + 8}" y="${y + 14}" class="ct cv">${esc(fmtN(d.value))}</text></g>`; }).join('');
    el.innerHTML = `<svg class="ch" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(o.label || 'bar chart')}">${rows}</svg>`; wireTips(el);
  },
  // series: [{name, values:[n|null], color?}], o.labels: x labels
  line(el, series, o = {}) {
    series = (series || []).filter(s => s && (s.values || []).some(v => typeof v === 'number')); if (!series.length) return emptyChart(el);
    const n = Math.max(...series.map(s => s.values.length)), W = 560, H = o.height || 210, L = 44, R = 14, T = 12, B = 30, labels = o.labels || Array.from({ length: n }, (_, i) => String(i + 1));
    const all = series.flatMap(s => s.values.filter(v => typeof v === 'number')); let lo = Math.min(...all, o.zero === false ? Infinity : 0), hi = Math.max(...all); if (hi === lo) hi = lo + 1;
    const x = (i) => n === 1 ? (L + (W - R)) / 2 : L + (W - L - R) * i / (n - 1), y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
    const grid = [0, 1, 2, 3].map(k => { const v = lo + (hi - lo) * k / 3; return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="cgrid"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="ct">${esc(fmtN(v))}</text>`; }).join('');
    const step = Math.ceil(n / 8), xl = labels.map((l, i) => i % step === 0 ? `<text x="${x(i)}" y="${H - 10}" text-anchor="middle" class="ct">${esc(clip(l, 10))}</text>` : '').join('');
    const lines = series.map((s, si) => { const c = s.color || PAL[si % PAL.length]; let d = '', open = false; s.values.forEach((v, i) => { if (typeof v !== 'number') { open = false; return; } d += (open ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); open = true; });
      return `<path d="${d}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" pathLength="1" class="cline"/>` + s.values.map((v, i) => typeof v === 'number' ? `<circle cx="${x(i)}" cy="${y(v)}" r="3.4" fill="${c}" stroke="#0C1320" stroke-width="1.5"/>` : '').join(''); }).join('');
    const leg = series.map((s, si) => `<span class="lg"><i style="background:${s.color || PAL[si % PAL.length]}"></i>${esc(s.name)}</span>`).join('');
    el.innerHTML = `<svg class="ch" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(o.label || 'line chart')}">${grid}${xl}${lines}<line class="cguide" x1="0" x2="0" y1="${T}" y2="${H - B}" style="display:none"/><rect class="chit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent"/></svg><div class="legend">${leg}</div>`;
    const svg = el.querySelector('svg'), g = svg.querySelector('.cguide'), hit = svg.querySelector('.chit');
    hit.addEventListener('mousemove', (ev) => { const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) * W / r.width; let i = n === 1 ? 0 : Math.round((px - L) / ((W - L - R) / (n - 1))); i = Math.max(0, Math.min(n - 1, i)); g.setAttribute('x1', x(i)); g.setAttribute('x2', x(i)); g.style.display = '';
      tip.show(`<b>${esc(labels[i] ?? i + 1)}</b>` + series.map((s, si) => `<div><i class="dot" style="background:${s.color || PAL[si % PAL.length]}"></i>${esc(s.name)}: <b>${typeof s.values[i] === 'number' ? esc(fmtN(s.values[i])) : '—'}</b></div>`).join(''), ev.clientX, ev.clientY); });
    hit.addEventListener('mouseleave', () => { g.style.display = 'none'; tip.hide(); });
  },
  // data: [{label, value, color?}]
  donut(el, data, o = {}) {
    data = (data || []).filter(d => d && typeof d.value === 'number' && d.value > 0); const tot = data.reduce((a, d) => a + d.value, 0); if (!tot) return emptyChart(el);
    const R = 52, C = 2 * Math.PI * R; let off = 0;
    const segs = data.map((d, i) => { const len = C * d.value / tot, c = d.color || PAL[i % PAL.length], s = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${c}" stroke-width="18" stroke-dasharray="${Math.max(0, len - (data.length > 1 ? 2 : 0)).toFixed(2)} ${(C - len + (data.length > 1 ? 2 : 0)).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 70 70)" class="cseg" data-tip="${esc(esc(d.label))}: <b>${esc(fmtN(d.value))}</b> (${Math.round(100 * d.value / tot)}%)"/>`; off += len; return s; }).join('');
    const leg = data.map((d, i) => `<div class="lgrow"><i style="background:${d.color || PAL[i % PAL.length]}"></i><span>${esc(clip(d.label, 24))}</span><b>${esc(fmtN(d.value))}</b></div>`).join('');
    el.innerHTML = `<div class="donut"><svg viewBox="0 0 140 140" width="140" height="140" role="img" aria-label="${esc(o.label || 'donut chart')}"><circle cx="70" cy="70" r="${R}" fill="none" stroke="rgba(255,255,255,.06)" stroke-width="18"/>${segs}<text x="70" y="68" text-anchor="middle" class="cc">${esc(fmtN(tot))}</text><text x="70" y="84" text-anchor="middle" class="ct">${esc(o.center || '')}</text></svg><div class="dleg">${leg}</div></div>`; wireTips(el);
  },
  sparkline(el, vals, o = {}) {
    vals = (vals || []).filter(v => typeof v === 'number'); if (vals.length < 2) { el.innerHTML = ''; return; }
    const W = o.width || 120, H = o.height || 30, p = 3, lo = Math.min(...vals), hi = Math.max(...vals), c = o.color || PAL[0], x = (i) => p + (W - 2 * p) * i / (vals.length - 1), y = (v) => hi === lo ? H / 2 : H - p - (H - 2 * p) * (v - lo) / (hi - lo);
    const d = vals.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join('');
    el.innerHTML = `<svg class="spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(o.label || 'trend')}"><path d="${d}L${x(vals.length - 1)} ${H}L${x(0)} ${H}Z" fill="${c}" opacity=".13"/><path d="${d}" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>${vals.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="${i === vals.length - 1 ? 3 : 5}" fill="${i === vals.length - 1 ? c : 'transparent'}" data-tip="${esc(esc((o.labels && o.labels[i]) || '#' + (i + 1)))}: <b>${esc(fmtN(v))}</b>"/>`).join('')}</svg>`; wireTips(el);
  }
};

/* ---------- shell ---------- */
const GROUP_ORDER = ['Start', 'Recruit', 'Decide', 'Data', 'Agents', 'Prove', 'Evidence', 'Pathways'];
const GROUP_COL = { Start: 'teal', Recruit: 'blue', Decide: 'violet', Data: 'gold', Agents: 'rose', Prove: 'green', Pathways: 'gold', Evidence: 'blue' };
function navGroups() {
  const m = new Map(); [...NAV].sort((a, b) => a[2] - b[2]).forEach(n => { const g = n[3] || 'Other'; if (!m.has(g)) m.set(g, []); m.get(g).push(n); });
  const keys = [...m.keys()].sort((a, b) => { const ia = GROUP_ORDER.indexOf(a), ib = GROUP_ORDER.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
  return keys.map(k => [k, m.get(k)]);
}
const collapsedSet = () => { try { return new Set(JSON.parse(ls.get('pythia_nav_collapsed') || '[]')); } catch { return new Set(); } };
const logoHtml = `<a class="logo" href="#/home" aria-label="Pythia">
  <span class="logo-full"><img src="/logo_full.svg" alt="Pythia"><svg class="orbit" viewBox="0 0 760 200" aria-hidden="true"><g transform="translate(104 82)"><g class="orbit-spin"><circle r="52" fill="none" stroke="rgba(93,240,210,.25)" stroke-dasharray="3 7"/><circle cx="52" cy="0" r="5" fill="#5DF0D2"/></g></g></svg></span>
  <span class="logo-mark"><img src="/mark.svg" alt="Pythia"><svg class="orbit" viewBox="0 0 200 200" aria-hidden="true"><g transform="translate(104 82)"><g class="orbit-spin"><circle cx="52" cy="0" r="6" fill="#5DF0D2"/></g></g></svg></span></a>`;
// Form values: what a person typed or picked in the page while a reload was still loading is kept, so a late response cannot put the old default back.
const formFields = () => { const pg = $('#page'); return pg ? [...pg.querySelectorAll('input[id],select[id],textarea[id]')].filter(el => !/^(checkbox|radio|file|button|submit)$/.test(el.type || '') && !el.multiple) : []; };
const snapForm = () => new Map(formFields().map(el => [el.id, el.value]));
function shell(route, inner) {
  // The URL decides which page may draw. A page the person already left (its response came late) must not overwrite the page now shown.
  const want = pages[hashRoute().r] ? hashRoute().r : 'home'; if (route !== want) return;
  const edits = loadSnap && loadSnap.route === route ? formFields().filter(el => loadSnap.vals.has(el.id) && loadSnap.vals.get(el.id) !== el.value).map(el => [el.id, el.value]) : [];
  shownRoute = route;
  const groups = navGroups();
  const side = groups.map(([g, items]) => { const hasOn = items.some(n => n[0] === route);
    return `<section class="grp ${hasOn ? 'has-on' : ''} gc-${GROUP_COL[g] || 'blue'}" data-g="${esc(g)}"><div class="gh"><span class="gt"><b>${esc(I18N[lang]['g_' + g] || g)}</b><small>${esc(PM.question(g))}</small></span></div><div class="gi">${items.map(([k, l]) => `<a class="nav ${k === route ? 'on' : ''}" href="#/${k}" data-k="${esc(k)}" data-n="${esc((navLabel(k, l) + ' ' + l).toLowerCase())}" title="${esc(navLabel(k, l))}">${PM.icon(k)}<span class="nt"><b>${esc(navLabel(k, l))}</b><small>${esc(PM.hint(k, TOOL_BLURBS[k]))}</small></span></a>`).join('')}</div></section>`; }).join('');
  const roleOpts = USERS.map(([id, n]) => `<option value="${id}" ${id === me() ? 'selected' : ''}>${esc(lang === 'el' ? (USER_EL[n] || n) : n)}</option>`).join('');
  $('#app').innerHTML = `<main class="main" id="main"><header class="floatbar">${logoHtml}<button class="tbtn menubtn" id="menubtn" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="pymenu"><svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>${esc(t('menu'))}</span></button><label class="searchbox"><svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M13 13l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><input id="navq" type="search" autocomplete="off" placeholder="${esc(t('search'))}" aria-label="${esc(t('search'))}"><kbd>/</kbd></label>
  <span class="grow"></span><button class="tbtn legendbtn" id="legendbtn" type="button" aria-haspopup="dialog" aria-expanded="false" title="${esc(PM.s('legend_t'))}"><i>?</i><span>${esc(PM.s('legend'))}</span></button><button class="tbtn" id="about" type="button" title="${esc(t('aboutTip'))}">${esc(t('about'))}</button><label class="rolebox"><span>${esc(t('viewing'))}</span><select id="who" data-ui="pop" aria-label="${esc(t('viewing'))}">${roleOpts}</select></label>
  <div class="seg" role="group" aria-label="Language"><button type="button" data-l="en" class="${lang === 'en' ? 'on' : ''}">EN</button><button type="button" data-l="el" class="${lang === 'el' ? 'on' : ''}">EL</button></div><span class="syn">${esc(t('synPill'))}</span></header><div class="page" id="page">${inner}</div></main>
  <div class="pymenu" id="pymenu" hidden><div class="pymenu-bg" id="pymenubg"></div><div class="pymenu-in" role="dialog" aria-modal="true" aria-label="${esc(t('menu'))}"><nav class="navs" id="navs">${side}<div class="nomatch" id="nomatch" hidden>${esc(t('nomatch'))}</div></nav><div class="sidefoot">${esc(t('foot'))}</div></div></div>`;
  $('#who').onchange = (e) => { document.cookie = 'pythia_user=' + e.target.value + ';path=/'; render(); };
  document.querySelectorAll('.seg button').forEach(b => b.onclick = () => setLang(b.dataset.l));
  $('#about').onclick = () => openWelcome();
  const q = $('#navq'), filt = () => { const v = q.value.trim().toLowerCase(); let any = false; document.querySelectorAll('#navs .grp').forEach(s => { let vis = 0; s.querySelectorAll('.nav').forEach(a => { const m = !v || a.dataset.n.includes(v); a.classList.toggle('hide', !m); if (m) vis++; }); s.classList.toggle('hide', !vis); s.classList.toggle('searching', !!v); if (vis) any = true; }); $('#nomatch').hidden = any; };
  q.oninput = () => { if (q.value.trim()) PM.openMenu(); filt(); PM.settle(); }; q.onkeydown = (e) => { if (e.key === 'Enter') { const a = document.querySelector('#navs .nav:not(.hide)'); if (a) { q.value = ''; filt(); PM.closeMenu(); location.hash = a.getAttribute('href'); } } else if (e.key === 'Escape') { q.value = ''; filt(); PM.closeMenu(); q.blur(); } };
  document.documentElement.lang = lang;
  for (const [id, v] of edits) { const el = $('#' + id); if (!el) continue; if (el.tagName === 'SELECT' && ![...(el.options || [])].some(o => o.value === v)) continue; el.value = v; }
  PM.after(route);
}
function setLang(l) { if (l === lang) return; lang = l; ls.set('pythia_lang', l); if ($('#welcome')) openWelcome(true); render(); }
const head = (t, s) => `<div class="top"><div><h1>${t}</h1><div class="sub">${s || ''}</div></div></div>`;
// One date formatter for every page (public/js/fmt.js): '2 December 2026, 09:05 UTC' / '2 Δεκεμβρίου 2026, 09:05 UTC'; never a locale-dependent 12/2/2026. Stored values stay ISO.
const dt = (s) => esc(PYFMT.dateTime(s, lang)); // escaped: an unrecognised input is returned as typed, so it must be HTML-safe
const dd = (s) => esc(PYFMT.date(s, lang));

/* ---------- welcome pop-up ---------- */
function openWelcome(keep) {
  let w = $('#welcome'); if (!w) { w = document.createElement('div'); w.id = 'welcome'; document.body.appendChild(w); }
  w.className = 'welcome-wrap'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true'); w.setAttribute('aria-label', t('w_title'));
  w.innerHTML = `<div class="welcome glass"><img class="wmark" src="/mark.svg" alt=""><div class="eyebrow">${esc(t('w_eyebrow'))}</div><h2>${esc(t('w_title'))}</h2><p class="wm">${esc(t('w_mission'))}</p>
  <ol class="princ">${[1, 2, 3].map(i => `<li><b>${esc(t('w_p' + i + 't'))}</b><span>${esc(t('w_p' + i))}</span></li>`).join('')}</ol>
  <div class="warn">${esc(t('w_syn'))}</div><div class="wact"><div class="seg"><button type="button" data-l="en" class="${lang === 'en' ? 'on' : ''}">EN</button><button type="button" data-l="el" class="${lang === 'el' ? 'on' : ''}">EL</button></div><button class="btn ghost" id="wreset" type="button">${esc(PM.s('fb_reset'))}</button><button class="btn" id="wgo" type="button">${esc(t('w_start'))}</button></div></div>`;
  const close = () => { ls.set('pythia_welcome_seen', '1'); w.remove(); document.removeEventListener('keydown', esc_); };
  const esc_ = (e) => { if (e.key === 'Escape') close(); };
  if (!keep) document.addEventListener('keydown', esc_); else document.addEventListener('keydown', esc_);
  w.querySelectorAll('.seg button').forEach(b => b.onclick = () => setLang(b.dataset.l));
  w.onclick = (e) => { if (e.target === w) close(); };
  $('#wreset').onclick = () => PM.resetFloat();
  $('#wgo').onclick = close; $('#wgo').focus();
}
let welcomeChecked = false;
function maybeWelcome() { if (welcomeChecked) return; welcomeChecked = true; if (!ls.get('pythia_welcome_seen')) openWelcome(); }
addEventListener('keydown', (e) => { if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) { const q = $('#navq'); if (q) { e.preventDefault(); q.focus(); } } });

/* ---------- Home ---------- */
// Counts are written as their real value at once. The old count-up started at 0, which on a slow load read as a confirmed zero (P7).
function countUp(root) {
  root.querySelectorAll('.cu').forEach(el => { const to = Number(el.dataset.to); if (isFinite(to)) el.textContent = to.toLocaleString(); });
}
function heroFunnel(cv, v) {
  const ctx = cv.getContext('2d'), main = v.stages.filter(s => s !== 'rejected'), by = {}; v.stages.forEach(s => by[s] = []);
  v.dots.forEach(d => (by[d.stage] || (by[d.stage] = [])).push(d));
  const dots = []; v.stages.forEach(s => by[s].forEach((d, i) => dots.push({ ...d, a: (i * 2.399963) % 6.283, r0: 0.3 + 0.7 * ((i * 37 % 100) / 100), k: v.stages.indexOf(s) })));
  let W = 0, H = 0, tt = 0, hover = null, raf = 0; const dpr = Math.min(2, devicePixelRatio || 1);
  const geo = () => { const top = H * 0.05, bh = (H * 0.9) / main.length, hw = (i) => W * 0.30 * (1 - i * 0.15); return { top, bh, hw }; };
  const place = (d) => { const g = geo(), isRej = d.stage === 'rejected', i = main.indexOf(d.stage);
    if (isRej) { const cx = W * 0.86, cy = H * 0.74, rr = W * 0.08 * d.r0; const an = d.a + tt * 0.5; return [cx + Math.cos(an) * rr, cy + Math.sin(an) * rr * 0.4, 0.5 + 0.5 * Math.sin(an)]; }
    const cx = W * 0.5, cy = g.top + g.bh * (i + 0.5), rx = (g.hw(i) + g.hw(i + 1)) / 2 * 0.92 * d.r0, an = d.a + tt * (0.35 + i * 0.12); return [cx + Math.cos(an) * rx, cy + Math.sin(an) * g.bh * 0.26 * d.r0, 0.5 + 0.5 * Math.sin(an)]; };
  const draw = () => { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); const g = geo();
    main.forEach((s, i) => { const y0 = g.top + g.bh * i, y1 = y0 + g.bh, c = STAGES_COL[s], cx = W * 0.5, a = g.hw(i), b = g.hw(i + 1);
      ctx.beginPath(); ctx.moveTo(cx - a, y0 + 3); ctx.lineTo(cx + a, y0 + 3); ctx.lineTo(cx + b, y1 - 3); ctx.lineTo(cx - b, y1 - 3); ctx.closePath();
      const gr = ctx.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, c + '26'); gr.addColorStop(1, c + '0D'); ctx.fillStyle = gr; ctx.fill(); ctx.strokeStyle = c + '66'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#93A1B5'; ctx.font = '12px Inter, sans-serif'; ctx.textAlign = 'left'; const lab = t('st_' + s), lw = ctx.measureText(lab).width; ctx.fillText(lab, 10, y0 + g.bh / 2 + 4);
      ctx.fillStyle = c; ctx.font = '700 14px Montserrat, Inter, sans-serif'; ctx.fillText(String(by[s].length), 10 + lw + 8, y0 + g.bh / 2 + 5); });
    if (v.stages.includes('rejected')) { const cx = W * 0.86, cy = H * 0.74, rr = W * 0.1; ctx.beginPath(); ctx.ellipse(cx, cy, rr, rr * 0.42, 0, 0, 7); ctx.fillStyle = '#FF6B6B14'; ctx.fill(); ctx.strokeStyle = '#FF6B6B55'; ctx.stroke(); ctx.fillStyle = '#93A1B5'; ctx.font = '12px Inter, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(t('st_rejected') + ' · ' + by.rejected.length, cx, cy + rr * 0.42 + 18); }
    dots.forEach(d => { const [x, y, z] = place(d); d.x = x; d.y = y; const c = STAGES_COL[d.stage] || '#fff', h = hover === d; ctx.globalAlpha = h ? 0.3 : 0.14 * (0.5 + z); ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, h ? 11 : 7, 0, 7); ctx.fill(); ctx.globalAlpha = h ? 1 : 0.55 + 0.4 * z; ctx.beginPath(); ctx.arc(x, y, h ? 5 : 2.6 + z * 1.2, 0, 7); ctx.fill(); }); ctx.globalAlpha = 1; };
  const size = () => { W = cv.clientWidth; H = cv.clientHeight; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); draw(); };
  const loop = () => { if (!document.contains(cv)) return; tt += 0.006; draw(); raf = requestAnimationFrame(loop); };
  size(); if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (document.contains(cv)) size(); }).observe(cv); if (!reduced()) raf = requestAnimationFrame(loop);
  cv.onmousemove = (e) => { const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top; hover = dots.find(d => Math.hypot(d.x - mx, d.y - my) < 9) || null; if (hover) tip.show(`<b>${esc(hover.name)}</b><div>${esc(t('st_' + hover.stage))} · ${esc(hover.id)}</div>`, e.clientX, e.clientY); else tip.hide(); if (reduced()) draw(); };
  cv.onmouseleave = () => { hover = null; tip.hide(); if (reduced()) draw(); };
}
let heroHandle = null; // the hero animation handle (if any); destroyed when we leave or redraw Home
const HOME_WINS = [
  { k: 'sources', c: 'blue', en: ['Sources', 'Where the data comes from', 'The register of every source with its licence and what it may be used for.'], el: ['Πηγές', 'Από πού έρχονται τα δεδομένα', 'Το μητρώο όλων των πηγών με την άδεια και τι επιτρέπεται να γίνει με αυτές.'], keys: ['sources', 'feeds', 'catalogue', 'atlas'] },
  { k: 'checks', c: 'teal', en: ['Checks', 'Is the record clean?', 'Collector agents propose; identities are linked and claims reconciled before anything is used.'], el: ['Έλεγχοι', 'Είναι καθαρή η εγγραφή;', 'Οι πράκτορες προτείνουν· οι ταυτότητες συνδέονται και οι ισχυρισμοί συμφωνούνται πριν χρησιμοποιηθεί οτιδήποτε.'], keys: ['agents', 'linkage', 'claimrec', 'leaguebridge'] },
  { k: 'evidence', c: 'violet', en: ['Evidence', 'How much can we trust it?', 'Every number carries its evidence level and its uncertainty, including video and coach evidence.'], el: ['Τεκμήρια', 'Πόσο μπορούμε να το εμπιστευτούμε;', 'Κάθε αριθμός φέρει το επίπεδο τεκμηρίου και την αβεβαιότητά του, μαζί με βίντεο και στοιχεία προπονητών.'], keys: ['evidenceprofile', 'uncertainty', 'methods', 'observation', 'playback', 'coachevidence', 'cliptag'] },
  { k: 'brief', c: 'gold', en: ['Brief', 'What do we need?', 'Describe the position, lock the brief with its versions and seal the club list.'], el: ['Brief', 'Τι χρειαζόμαστε;', 'Περιγράψτε τη θέση, κλειδώστε το brief με τις εκδόσεις του και σφραγίστε τη λίστα ομάδων.'], keys: ['roleprofiles', 'brief', 'sealedplayers', 'assignments', 'nominated'] },
  { k: 'scout', c: 'blue', en: ['Scouting', 'Who should we look at?', 'Scouts score before they see the model; similar players, form and alerts help the search.'], el: ['Σκάουτινγκ', 'Ποιους να κοιτάξουμε;', 'Οι σκάουτ βαθμολογούν πριν δουν το μοντέλο· όμοιοι παίκτες, φόρμα και ειδοποιήσεις βοηθούν την αναζήτηση.'], keys: ['scouting', 'scoutai', 'ratings', 'similar', 'pitch', 'vortex', 'alerts'] },
  { k: 'forecast', c: 'green', en: ['Forecast', 'What happens next?', 'Minutes and fee ranges that abstain when the evidence is thin; succession and availability.'], el: ['Πρόβλεψη', 'Τι θα συμβεί;', 'Λεπτά και εύρη τιμημάτων που απέχουν όταν τα στοιχεία είναι λίγα· διαδοχή και διαθεσιμότητα.'], keys: ['forecast', 'succession', 'availability', 'youthformat', 'cohortcoverage'] },
  { k: 'decide', c: 'violet', en: ['Decision', 'What do we decide?', 'Move players through the funnel with an owner, argue it in the room, export the decision pack.'], el: ['Απόφαση', 'Τι αποφασίζουμε;', 'Μετακινήστε παίκτες στη χοάνη με υπεύθυνο, συζητήστε στην αίθουσα, εξάγετε το πακέτο απόφασης.'], keys: ['decisions', 'decisionroom', 'opposition', 'decisionpack'] },
  { k: 'audit', c: 'rose', en: ['Audit', 'Can we prove it later?', 'Frozen forecasts scored when outcomes arrive, signed reports and a tamper-evident audit chain.'], el: ['Έλεγχος', 'Μπορούμε να το αποδείξουμε αργότερα;', 'Παγωμένες προβλέψεις που βαθμολογούνται όταν έρθουν τα αποτελέσματα, υπογεγραμμένες αναφορές και αλυσίδα ελέγχου.'], keys: ['ledger', 'signedreports', 'guidereport', 'bigpicture', 'chat'] },
];
const HOME_COL = { blue: '#6ea8ff', teal: '#5df0d2', violet: '#a78bfa', gold: '#f2b84b', green: '#5be08a', rose: '#ff7a9c' };
const homeAgo = (iso) => { const m = iso ? Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)) : NaN; if (!isFinite(m)) return lang === 'el' ? 'χωρίς εκτέλεση ακόμη' : 'no run yet'; if (m < 1) return lang === 'el' ? 'έτρεξε μόλις τώρα' : 'ran just now'; if (m < 90) return lang === 'el' ? `έτρεξε πριν ${m} λεπτά` : `ran ${m} min ago`; const h = Math.round(m / 60); if (h < 48) return lang === 'el' ? `έτρεξε πριν ${h} ώρες` : `ran ${h} h ago`; const d = Math.round(h / 24); return lang === 'el' ? `έτρεξε πριν ${d} ημέρες` : `ran ${d} d ago`; };
pages.home = async () => {
  const T = (en, el) => (lang === 'el' ? el : en);
  // Until the data is read the page shows a loading state: a dash for every figure and no audit verdict, never a zero or an Intact that was not checked.
  if (shownRoute !== 'home') shell('home', `<section class="hm-intro" aria-busy="true"><div class="eyebrow">${esc(t('h_eyebrow'))}</div><h1>${esc(t('h_title'))}</h1><p>${esc(t('h_sub'))}</p></section><div class="banner" role="status">${esc(t('loading'))} ${esc(t('loading_note'))}</div>`);
  const safe = (p) => api(p).catch((e) => { if (isStale(e)) throw e; return null; });
  const [g, briefs, pl, a, v, led, src, ag] = await Promise.all([safe('/guide'), safe('/briefs'), safe('/players'), safe('/audit'), safe('/vortex'), safe('/ledger'), safe('/sources'), safe('/agents')]);
  const num = (x) => (x == null ? '—' : Number(x).toLocaleString());
  const agList = ag && ag.agents ? ag.agents : null, lastRun = agList ? agList.map((x) => x.last_run).filter(Boolean).sort().pop() : null;
  const agOn = agList ? agList.filter((x) => x.enabled).length : null;
  const intact = a ? (a.verify.ok ? t('k_intact') : t('k_broken')) : '—';
  // the presentation path: the real flow of the platform, one step per window
  const path = HOME_WINS.map((w, i) => `<a class="hm-step" href="#/${esc(w.keys[0])}" style="--c:${HOME_COL[w.c]}"><i>${i + 1}</i><span>${esc(w[lang][0])}</span></a>`).join('<u aria-hidden="true"></u>');
  const labels = [['built', 'blue'], ['data', 'gold'], ['script', 'violet'], ['unknown', 'rose']].map(([s, c]) => `<span class="hm-badge" style="--c:${HOME_COL[c]}"><i></i>${esc(t('s_' + s))}</span>`).join('') + `<span class="hm-badge" style="--c:${HOME_COL.green}"><i></i>${esc(T('Human decides', 'Αποφασίζει άνθρωπος'))}</span><span class="hm-badge" style="--c:${HOME_COL.teal}"><i></i>${esc(T('Audited', 'Με έλεγχο'))}</span>`;
  const sc = (cls, col, big, name, sub, href) => `<${href ? 'a href="' + href + '"' : 'div'} class="hm-card ${cls}" style="--c:${col}"><span class="hm-led" aria-hidden="true"></span><b class="hm-n${big.length > 3 ? ' wd' : ''}">${esc(big)}</b><strong>${esc(name)}</strong><small>${esc(sub)}</small></${href ? 'a' : 'div'}>`;
  const left = [
    sc('hm-src', HOME_COL.blue, num(src && src.length), T('Registered sources', 'Καταχωρημένες πηγές'), T('with licence and rights', 'με άδεια και δικαιώματα'), '#/sources'),
    sc('hm-src', HOME_COL.violet, num(agList && agList.length), T('Collector agents', 'Πράκτορες συλλογής'), agList ? `${agOn} ${T('switched on', 'ενεργοί')} · ${homeAgo(lastRun)}` : T('not available to this role', 'μη διαθέσιμο σε αυτόν τον ρόλο'), '#/agents'),
    sc('hm-src', HOME_COL.teal, num(pl && pl.length), T('Player records', 'Εγγραφές παικτών'), T('in the pool', 'στη δεξαμενή'), '#/vortex'),
  ].join('');
  const right = [
    sc('hm-out', HOME_COL.gold, num(briefs && briefs.length), T('Brief', 'Brief'), T('locked or draft', 'κλειδωμένα ή πρόχειρα'), '#/brief'),
    sc('hm-out', HOME_COL.blue, '→', T('Scouting', 'Σκάουτινγκ'), T('scores before the model', 'βαθμολογία πριν το μοντέλο'), '#/scouting'),
    sc('hm-out', HOME_COL.green, num(led && led.frozen), T('Forecast', 'Πρόβλεψη'), T('frozen forecasts', 'παγωμένες προβλέψεις'), '#/forecast'),
    sc('hm-out', HOME_COL.violet, '→', T('Decision Pack', 'Πακέτο απόφασης'), T('what the board sees', 'τι βλέπει το διοικητικό'), '#/decisionpack'),
    sc('hm-out', HOME_COL.rose, intact, T('Audit chain', 'Αλυσίδα ελέγχου'), `${num(a && a.events.length)} ${T('recent events', 'πρόσφατα συμβάντα')}`, '#/ledger'),
  ].join('');
  const hero = `<section class="hm-hero" id="hmstage" aria-label="${esc(T('Platform at a glance: sources, the Pythia core, outputs', 'Η πλατφόρμα με μια ματιά: πηγές, ο πυρήνας Pythia, έξοδοι'))}"><canvas class="hm-cv" aria-hidden="true"></canvas>
    <div class="hm-col hm-l"><h2 class="hm-cap">${esc(T('Comes in', 'Μπαίνουν'))}</h2>${left}</div>
    <div class="hm-mid"><div class="hm-core" aria-hidden="true"><img src="/mark.svg" alt=""></div><p class="hm-note">${esc(T('Decorative animation. Every number is on a card.', 'Διακοσμητική κίνηση. Κάθε αριθμός είναι σε κάρτα.'))}</p></div>
    <div class="hm-col hm-r"><h2 class="hm-cap">${esc(T('Goes out', 'Βγαίνουν'))}</h2>${right}</div></section>`;
  const known = new Set(NAV.map((n) => n[0])), used = new Set();
  const wins = HOME_WINS.map((w, i) => {
    const keys = w.keys.filter((k) => known.has(k) && k !== 'home'); keys.forEach((k) => used.add(k));
    if (i === HOME_WINS.length - 1) NAV.forEach((n) => { if (n[0] !== 'home' && !used.has(n[0]) && !keys.includes(n[0])) keys.push(n[0]); });
    const lab = (k) => navLabel(k, (NAV.find((n) => n[0] === k) || [])[1] || k);
    const cnt = {}; keys.forEach((k) => { const s = (TOOL_BLURBS[k] || {}).s || 'unknown'; cnt[s] = (cnt[s] || 0) + 1; });
    const chips = Object.keys(cnt).map((s) => `<span class="hm-badge sm"><i></i>${esc(t('s_' + s))} ${cnt[s]}</span>`).join('');
    const tiles = keys.map((k) => { const b = TOOL_BLURBS[k] || {}, s = b.s || 'unknown'; return `<a class="hm-tile st-${s}" href="#/${esc(k)}"><b>${esc(lab(k))}</b><small>${esc(b[lang] || b.en || '')}</small><em>${esc(t('s_' + s))}</em></a>`; }).join('');
    return `<article class="hm-win" style="--c:${HOME_COL[w.c]}"><header><span class="hm-num">${i + 1}</span><div><h3>${esc(w[lang][0])}</h3><p class="hm-q">${esc(w[lang][1])}</p></div></header><p class="hm-d">${esc(w[lang][2])}</p><div class="hm-chips">${chips}</div><div class="hm-tl">${tiles}</div></article>`;
  }).join('');
  const kp = (key, val) => { const n = Number(String(val).replace(/,/g, '')); return `<div class="card kpi tile">${val !== '—' && isFinite(n) ? `<b class="cu" data-to="${n}">${esc(val)}</b>` : `<b>${esc(val)}</b>`}<span>${esc(t(key))}</span></div>`; };
  const roleName = g ? (lang === 'el' ? (ROLE_EL[g.role] || g.role) : g.role.replace('_', ' ')) : '';
  const miss = g ? `<section><h2 class="sec">${esc(t('m_title'))} <span class="pill p-blue">${esc(roleName)}</span></h2><div class="missions">${g.missions.map((m, i) => `<a class="card mission" href="${esc(m.href)}"><span class="n">${i + 1}</span>${esc(lang === 'el' ? (MISSION_EL[m.title] || m.title) : m.title)}</a>`).join('') || `<span class="sub">${esc(t('m_none'))}</span>`}</div></section>` : '';
  if (heroHandle && heroHandle.destroy) { try { heroHandle.destroy(); } catch (e) { /* already gone */ } heroHandle = null; }
  shell('home', `<section class="hm-intro"><div class="eyebrow">${esc(T('Pythia, the whole platform at a glance', 'Η Pythia, ολόκληρη η πλατφόρμα με μια ματιά'))}</div>
    <h1>${esc(T('Eight steps,', 'Οκτώ βήματα,'))} <span>${esc(T('one loop you can audit', 'ένας κύκλος που ελέγχεται'))}</span></h1>
    <p>${esc(T('Sources are checked, weighed as evidence, turned into a brief, scouted, forecast and decided by a person, and every step is written to the audit chain. Each tile below opens one tool.', 'Οι πηγές ελέγχονται, σταθμίζονται ως τεκμήρια, γίνονται brief, σκάουτινγκ, πρόβλεψη και απόφαση από άνθρωπο, και κάθε βήμα καταγράφεται στην αλυσίδα ελέγχου. Κάθε πλακίδιο παρακάτω ανοίγει ένα εργαλείο.'))}</p>
    <div class="hm-badges" aria-label="${esc(T('Status labels', 'Ετικέτες κατάστασης'))}">${labels}</div>
    <nav class="hm-path" aria-label="${esc(T('Presentation path', 'Διαδρομή παρουσίασης'))}">${path}<button class="btn hm-go" type="button" id="hmtour">${esc(T('Start the tour', 'Ξεκινήστε την ξενάγηση'))}</button></nav></section>
    ${hero}
    <div class="kpis">${kp('k_briefs', num(briefs && briefs.length))}${kp('k_pool', num(pl && pl.length))}${kp('k_frozen', num(led && led.frozen))}${kp('k_sources', num(src && src.length))}${kp('k_audit', num(a && a.events.length))}${kp('k_chain', intact)}</div>
    <section><h2 class="sec">${esc(T('The eight windows', 'Τα οκτώ παράθυρα'))}</h2><div class="sub secsub">${esc(T('Pick a window, then a tool. Status labels are honest: Built works now; Needs real data waits for a real feed.', 'Διαλέξτε παράθυρο και μετά εργαλείο. Οι ετικέτες είναι ειλικρινείς: το Έτοιμο λειτουργεί τώρα· το Χρειάζεται πραγματικά δεδομένα περιμένει πραγματική τροφοδοσία.'))}</div><div class="hm-wins" id="pyboxes-home">${wins}</div></section>${miss}<div class="banner">${esc(t('notice'))}</div>`);
  const st = $('#hmstage');
  if (st) {
    const counts = [{ n: pl ? pl.length : null, label: T('player records', 'εγγραφές παικτών') }, { n: src ? src.length : null, label: T('sources', 'πηγές') }, { n: a && a.events ? a.events.length : null, label: T('audit events', 'συμβάντα ελέγχου') }];
    try { heroHandle = window.PYHERO ? PYHERO.mount(st, { word: 'PYTHIA', counts }) : null; } catch (e) { console.warn('hero failed', e); heroHandle = null; }
    if (!heroHandle && window.PYTFX && PYTFX.hero) { try { heroHandle = PYTFX.hero(st, { dots: v ? v.dots.length : 120, word: 'PYTHIA' }); } catch (e) { console.warn('hero animation failed', e); } }
  }
  const tb = $('#hmtour'); if (tb) tb.onclick = () => { if (window.PYG && PYG.tour) PYG.tour(); else location.hash = '#/' + HOME_WINS[0].keys[0]; };
  countUp($('#page'));
};
pages.brief = async () => {
  const [briefs, targets, clubs] = await Promise.all([api('/briefs'), api('/targets'), api('/clubs')]);
  const b = pickBrief(briefs);
  const cur = b?.current, sp = cur?.spec || {};
  shell('brief', `${head('Brief Builder', 'Lock a brief, version it, then seal the club list')}
  ${briefPicker(briefs, b)}
  <div class="card"><h3>New brief</h3><div class="form"><label>Title<input id="nt" value="Centre-back, first team"></label><label>Role<input id="nr" value="CB" size="4"></label><button class="btn" id="nb">Create</button></div><div id="e1"></div></div>
  ${b ? `<div class="card"><h3>${esc(b.title)} <span class="pill ${cur.status === 'locked' ? 'p-teal' : 'p-gold'}">v${cur.version} ${cur.status === 'locked' ? 'locked' : 'draft'}</span></h3>
   <div class="form"><label>Success target<select id="st"><option value="">— unresolved —</option>${Object.entries(targets).map(([k, t]) => `<option value="${k}" ${sp.success_target === k ? 'selected' : ''}>${k}: ${t.label}</option>`).join('')}</select></label>
   <label>${lang === 'el' ? 'Προϋπολογισμός € (όριο, μόνο κάλυψη)' : 'Budget € (ceiling, affordability only)'}<input id="bu" type="number" value="${sp.budget_eur ?? ''}"></label><label>Max age<input id="ag" type="number" value="${sp.age_max ?? ''}" style="width:80px"></label><label>Wage ceiling €/yr<input id="wc" type="number" value="${sp.wage_ceiling_eur ?? ''}"></label>
   <label>${lang === 'el' ? 'Τύπος συμφωνίας' : 'Deal type'}<select id="dt"><option value="">${lang === 'el' ? '— δεν επιλέχθηκε —' : '— not chosen —'}</option><option value="purchase" ${sp.deal_type === 'purchase' ? 'selected' : ''}>${lang === 'el' ? 'Αγορά' : 'Purchase'}</option><option value="loan" ${sp.deal_type === 'loan' ? 'selected' : ''}>${lang === 'el' ? 'Δανεισμός' : 'Loan'}</option></select></label>
   <label>${lang === 'el' ? 'Προτεινόμενο τίμημα μεταγραφής € (0 = ελεύθερη, κενό = άγνωστο)' : 'Proposed transfer fee € (0 = free, blank = unknown)'}<input id="pf" type="number" min="0" value="${sp.proposed_fee_eur ?? ''}"></label><label><input id="ac" type="checkbox" ${sp.at_ceiling_scenario ? 'checked' : ''}> ${lang === 'el' ? 'Σενάριο στο όριο (τίμημα = προϋπολογισμός· όχι προσφορά)' : 'At-ceiling scenario (fee = budget; not an offer)'}</label><label>${lang === 'el' ? 'Έτη συμβολαίου (αγορά)' : 'Contract years (purchase)'}<input id="dy" type="number" step="0.5" value="${sp.contract_years ?? ''}" style="width:80px"></label><label>${lang === 'el' ? 'Τίμημα δανεισμού €' : 'Loan fee €'}<input id="lf" type="number" value="${sp.loan_fee_eur ?? ''}"></label><label>${lang === 'el' ? 'Διάρκεια δανεισμού (μήνες)' : 'Loan months'}<input id="lm" type="number" value="${sp.loan_months ?? ''}" style="width:80px"></label><label>${lang === 'el' ? 'Ποσοστό μισθού %' : 'Wage share %'}<input id="ws" type="number" value="${sp.wage_share_pct ?? ''}" style="width:80px"></label>
   <button class="btn ghost" id="sv">${cur.status === 'locked' ? 'Save as new version' : 'Save draft'}</button><button class="btn" id="lk">Lock</button></div><div id="e2"></div>
   <p class="sub">Locked versions are never edited. Editing creates a new draft version. Lock requires success target, budget and max age.</p>
   <p class="sub">${lang === 'el' ? 'Χρονοδιάγραμμα που θεωρείται: ολόκληρο το προτεινόμενο τίμημα καταβάλλεται εξαρχής στο πρώτο έτος. Ο προϋπολογισμός ελέγχει μόνο τη δυνατότητα κάλυψης και δεν αλλάζει το κόστος.' : 'Payment schedule assumed: the whole proposed fee is paid upfront in year one. The budget only tests affordability and never changes the cost.'}</p>
   <table><tr><th>Version</th><th>Status</th><th>Locked at</th><th>Hash</th></tr>${b.versions.map(v => `<tr><td>v${v.version}</td><td>${v.status}</td><td>${dt(v.locked_at)}</td><td class="hash">${esc(v.lock_hash || '—')}</td></tr>`).join('')}</table></div>
   <div class="card"><h3>Sealed club list</h3>${b.club_list ? `<p class="sub">Sealed ${dt(b.club_list.sealed_at)} · <span class="hash">${b.club_list.seal_hash}</span></p><p>${JSON.parse(b.club_list.clubs).map(c => `<span class="pill">${esc(c)}</span>`).join(' ')}</p>` : '<p class="sub">Not sealed. Requires a locked brief.</p>'}
   <div class="form"><label>Pick clubs (multi-select)<select id="cl" multiple size="6">${clubs.map(c => `<option value="${c.id}">${esc(c.name)} · ${esc(c.competition)}</option>`).join('')}</select></label><button class="btn" id="sl">Seal list</button></div><div id="e3"></div></div>` : ''}`);
  wireBriefPicker();
  $('#nb').onclick = async () => { try { const n = await api('/briefs', { title: $('#nt').value, role: $('#nr').value }); state.brief = n.id; ls.set('pythia_brief', n.id); render(); } catch (e) { msg($('#e1'), e); } };
  if (!b) return;
  const num = (id) => $(id).value === '' ? null : Number($(id).value);
  $('#sv').onclick = async () => { try { await api(`/briefs/${b.id}/edit`, { spec: { success_target: $('#st').value || null, budget_eur: num('#bu'), age_max: num('#ag'), wage_ceiling_eur: num('#wc'), deal_type: $('#dt').value || null, contract_years: num('#dy'), proposed_fee_eur: num('#pf'), at_ceiling_scenario: $('#ac').checked ? true : null, loan_fee_eur: num('#lf'), loan_months: num('#lm'), wage_share_pct: num('#ws') } }); render(); } catch (e) { msg($('#e2'), e); } };
  $('#lk').onclick = async () => { try { await api(`/briefs/${b.id}/edit`, { spec: { success_target: $('#st').value || null, budget_eur: num('#bu'), age_max: num('#ag'), wage_ceiling_eur: num('#wc'), deal_type: $('#dt').value || null, contract_years: num('#dy'), proposed_fee_eur: num('#pf'), at_ceiling_scenario: $('#ac').checked ? true : null, loan_fee_eur: num('#lf'), loan_months: num('#lm'), wage_share_pct: num('#ws') } }); await api(`/briefs/${b.id}/lock`, {}); render(); } catch (e) { msg($('#e2'), e); } };
  $('#sl').onclick = async () => { try { await api(`/briefs/${b.id}/club-list`, { clubs: [...$('#cl').selectedOptions].map(o => o.value) }); render(); } catch (e) { msg($('#e3'), e); } };
};

pages.scouting = async () => {
  const [briefs, players] = await Promise.all([api('/briefs'), api('/players')]);
  const b = pickBrief(briefs);
  const pid = state.player || players[0]?.id; state.player = pid;
  const [det, arb, vs] = await Promise.all([api('/players/' + pid), b ? api(`/briefs/${b.id}/arbitration`) : [], api(`/players/${pid}/verdicts`).catch(() => [])]);
  const m = det.model, L = (en, el) => (lang === 'el' ? el : en);
  shell('scouting', `${head('Independent-first scoring', 'Scouts score before they see the model. Large disagreements go to arbitration.')}
  <button class="btn ghost scjump" id="scjump" type="button">${esc(L('Go to the score form', 'Μετάβαση στη φόρμα βαθμολογίας'))}</button>
  ${b ? '' : '<div class="banner">Create a brief first (Brief Builder).</div>'}
  ${briefPicker(briefs, b)}
  <div class="grid2"><div class="card" style="max-height:60vh;overflow:auto"><h3>Centre-backs</h3><table><tr><th>Player</th><th>Club</th><th>Wage</th></tr>${players.map(p => `<tr class="click" data-p="${p.id}"><td>${p.id === pid ? '▶ ' : ''}${esc(p.name)}</td><td>${esc(p.club)}</td><td>${p.wage_eur ? '€' + p.wage_eur.toLocaleString() : 'unknown'}</td></tr>`).join('')}</table></div>
  <div class="col"><div class="card"><h3>${esc(det.player.name)}</h3><p class="sub">${esc(det.player.role)} · foot ${esc(det.player.foot)} · contract to ${esc(det.player.contract_end)} · wage ${det.player.wage_eur ? '€' + det.player.wage_eur.toLocaleString() + ' (' + det.player.wage_status + ')' : 'unknown (not zero)'}</p>
   ${m?.hidden ? `<div class="banner">${esc(L('Model score hidden until you save your own score for this player.', 'Η βαθμολογία του μοντέλου κρύβεται μέχρι να αποθηκεύσετε τη δική σας βαθμολογία για αυτόν τον παίκτη.'))}</div>` : m ? `${det.scored_by_you ? `<p class="sub">${esc(L('You have already saved a score for this player, so the model score is shown.', 'Έχετε ήδη αποθηκεύσει βαθμολογία για αυτόν τον παίκτη, γι\' αυτό εμφανίζεται η βαθμολογία του μοντέλου.'))}</p>` : ''}<p>Baseline model score <b>${m.score}</b> / 100 <span class="sub">(${m.minutes} min, ${m.season})</span></p><p class="sub">${esc(m.method)}</p>` : '<p class="sub">No season data.</p>'}
   <div class="form"><label>Your score 0–100<input id="sc" type="number" min="0" max="100"></label><label>Note<input id="sn"></label><button class="btn" id="ss" ${b ? '' : 'disabled'}>Submit score</button></div><div id="e1"></div></div>
   <div class="card"><h3>Flag / dossier</h3><div class="form"><label>Kind<input id="fk" value="injury-history"></label><label>Evidence label<select id="fl">${['club-confirmed', 'vendor-described', 'research-method', 'proposed for our product', 'unknown'].map(l => `<option>${l}</option>`).join('')}</select></label><label>Detail<input id="fd"></label><button class="btn ghost" id="fb">Raise flag</button></div><div id="e2"></div>
   ${det.flags.map(f => `<p><span class="pill p-gold">${esc(f.evidence_label)}</span> ${esc(f.kind)}: ${esc(f.detail)}</p>`).join('')}
   <h3 style="margin-top:12px">Video verdict</h3><div id="vpanel"></div></div>
   <div class="card"><h3>Arbitration log</h3>${arb.length ? `<table><tr><th>Player</th><th>Spread</th><th>Resolution</th></tr>${arb.map(a => `<tr><td>${esc(a.name)}</td><td>${a.spread}</td><td>${a.resolution ? esc(a.resolution) : `<input class="res" data-a="${a.id}" placeholder="resolution"> <button class="btn ghost rb" data-a="${a.id}">Resolve</button>`}</td></tr>`).join('')}</table>` : '<p class="sub">No disagreements ≥ 15 points yet.</p>'}</div></div></div>`);
  wireBriefPicker();
  document.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => { state.player = tr.dataset.p; ls.set('pythia_player', tr.dataset.p); render(); }); // the pick is remembered for Forecast & Fees
  // The server contract is a JSON number from 0 to 100 (modules/20_scoring.js). The field value is text, so it is parsed here; blank or non-numeric input is refused before sending, never sent as a string.
  if ($('#scjump')) $('#scjump').onclick = () => { const el = $('#sc'); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } };
  $('#ss').onclick = async () => { try { const raw = String($('#sc').value).trim(), n = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN; if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(PY.lang() === 'el' ? 'Εισάγετε βαθμό από 0 έως 100.' : 'Enter a score from 0 to 100.'); await api(`/briefs/${b.id}/scores`, { player_id: pid, score: n, note: $('#sn').value }); render(); } catch (e) { msg($('#e1'), e); } };
  $('#fb').onclick = async () => { try { await api(`/players/${pid}/flags`, { kind: $('#fk').value, evidence_label: $('#fl').value, detail: $('#fd').value }); render(); } catch (e) { msg($('#e2'), e); } };
  if (PY.mountVerdict) PY.mountVerdict($('#vpanel'), pid); // video verdict panel lives in pages/scouting.js
  document.querySelectorAll('.rb').forEach(btn => btn.onclick = async () => { try { await api(`/arbitration/${btn.dataset.a}/resolve`, { resolution: $(`.res[data-a="${btn.dataset.a}"]`).value }); render(); } catch (e) { alert(e.message); } });
};

pages.decisions = async () => {
  const [briefs, players] = await Promise.all([api('/briefs'), api('/players')]);
  const b = pickBrief(briefs);
  if (!b) return shell('decisions', head('Funnel & Decisions') + '<div class="banner">Create a brief first.</div>');
  const [fn, ds] = await Promise.all([api(`/briefs/${b.id}/funnel`), api(`/briefs/${b.id}/decisions`)]);
  const opts = players.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  const canMove = fn.can ? fn.can.move : true;
  shell('decisions', `${head('Funnel & Decisions', esc(b.title))}
  ${briefPicker(briefs, b)}
  <div class="card"><h3>Funnel</h3><div class="sub">${esc(fn.rows.length)} ${esc(t('f_total'))}. ${esc(t('f_scope'))}</div><div class="row">${fn.stages.map(s => `<div class="card grow kpi"><b>${fn.counts[s]}</b><span>${s.replace('_', ' ')}</span></div>`).join('')}</div>
  ${canMove ? `<div class="form" style="margin-top:12px"><label>Player<select id="mp">${opts}</select></label><label>Stage<select id="ms">${fn.stages.map(s => `<option>${s}</option>`).join('')}</select></label><label>Owner (required)<input id="mo"></label><button class="btn" id="mb">Move</button></div><div id="e1"></div>` : `<div class="banner" style="margin-top:12px"><b>${esc(t('f_noedit_t'))}</b> ${esc(t('f_noedit_b'))}</div>`}
  <table><tr><th>Player</th><th>Stage</th><th>Owner</th></tr>${fn.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.stage}</td><td>${esc(r.owner)}</td></tr>`).join('')}</table></div>
  <div class="card"><h3>Decision log</h3><div class="form"><label>Player<select id="dp">${opts}</select></label><label>State<select id="dst">${['shown', 'recommended', 'approached', 'signed', 'rejected'].map(s => `<option>${s}</option>`).join('')}</select></label><label>Reason (required for reject)<input id="dr"></label><button class="btn" id="db">Log</button></div><div id="e2"></div>
  <table><tr><th>When</th><th>Player</th><th>State</th><th>Reason</th><th>By</th></tr>${ds.map(d => `<tr><td>${dt(d.ts)}</td><td>${esc(d.name)}</td><td>${d.state}</td><td>${esc(d.reason || '')}</td><td>${d.actor}</td></tr>`).join('')}</table></div>`);
  wireBriefPicker();
  if ($('#mb')) $('#mb').onclick = async () => { try { await api(`/briefs/${b.id}/funnel`, { player_id: $('#mp').value, stage: $('#ms').value, owner: $('#mo').value }); render(); } catch (e) { msg($('#e1'), e); } };
  $('#db').onclick = async () => { try { await api(`/briefs/${b.id}/decisions`, { player_id: $('#dp').value, state: $('#dst').value, reason: $('#dr').value }); render(); } catch (e) { msg($('#e2'), e); } };
};

pages.vortex = async () => {
  const bl = await api('/briefs').catch(() => []), bv = bl.length ? pickBrief(bl) : null;
  const v = await api('/vortex' + (bv ? '?brief=' + encodeURIComponent(bv.id) : ''));
  const sl = v.shortlist || { count: 0, rows: [], names_hidden: false }, ns = t('v_notset');
  const cntOf = (s) => v.dots.filter(d => d.stage === s).length;
  const pill = (s) => s === 'shortlist'
    ? `<button type="button" class="pill vl-btn" id="vlb" aria-expanded="false" aria-controls="vlist" aria-label="${esc(t('v_open_list'))}: ${cntOf(s)} ${esc(t('v_shortlisted'))}"><i class="dot" style="background:${STAGES_COL[s] || '#fff'}"></i> ${esc(t('st_' + s))}: ${cntOf(s)}</button>`
    : `<span class="pill"><i class="dot" style="background:${STAGES_COL[s] || '#fff'}"></i> ${esc(t('st_' + s))}: ${cntOf(s)}</span>`;
  const scopeTxt = `${esc(t('v_scope_l'))}: ${esc(t('v_scope_brief'))} ${bv ? '<b>' + esc(bv.title) + '</b>' : esc(t('v_scope_nobrief'))} · ${esc(t('v_scope_pos'))} ${esc(t('v_scope_cb'))} · ${esc(t('v_scope_excl'))}.`;
  shell('vortex', `${head('Recruitment Vortex', 'One dot per external centre-back record. Position = funnel stage. No decorative data.')}${bv ? briefPicker(bl, bv) : ''}<div class="sub vscope" id="vscope">${scopeTxt}</div><canvas id="vortex" tabindex="0" role="group" aria-label="${esc(t('v_chart_lbl'))}"></canvas><div class="row">${v.stages.map(pill).join('')}</div><div class="sub">${esc(v.dots.length)} ${esc(t('k_records_v'))}. ${esc(t('v_scope'))} ${esc(t('v_legend_note'))}</div><div id="vlist" class="card vl" hidden></div><div id="vi" class="sub" aria-live="polite">${esc(t('v_dot_help'))}</div>`);
  wireBriefPicker();
  const go = (id) => { state.player = id; if (location.hash === '#/scouting') render(); else location.hash = '#/scouting'; };
  const fld = (k, val) => `<span class="vf"><em>${esc(t(k))}</em> <span>${val == null || val === '' ? `<i class="vns">${esc(ns)}</i>` : esc(val)}</span></span>`;
  const rowHtml = (r) => { const na = r.next_action ? `${t('v_review_by')} ${dd(r.next_action.date)}` : null, ld = r.last_decision ? `${String(r.last_decision.state).replace('_', ' ')} · ${dt(r.last_decision.ts)}` : null;
    return `<li><button type="button" class="vrow" data-p="${esc(r.id)}" aria-label="${esc(t('v_open_prof'))}: ${esc(r.name || ns)}"><b class="vn">${esc(r.name || ns)}</b>${fld('v_c_club', r.club)}${fld('v_c_pos', r.position)}${fld('v_c_stage', t('st_' + r.stage))}${fld('v_c_elig', r.eligibility ? t('v_el_' + ({ active_target: 'active', reopened: 'reopened', rejected: 'rejected' }[r.eligibility.state] || 'unknown')) : null)}${fld('v_c_owner', userName(r.owner) || null)}${fld('v_c_next', na)}${fld('v_c_last', ld)}</button></li>`; };
  const lb = $('#vlb'), lp = $('#vlist');
  const fill = () => { lp.innerHTML = `<h3 id="vlh">${esc(t('v_list_h'))}: <span id="vlc">${sl.count}</span></h3>` + (sl.not_active_count ? `<p class="sub" id="vna">${sl.not_active_count} ${esc(t('v_na_note'))}</p>` : '') + (sl.names_hidden ? `<p class="sub">${esc(t('v_hidden'))}</p>` : sl.rows.length ? `<ul class="vl-ul" role="list" aria-labelledby="vlh">${sl.rows.map(rowHtml).join('')}</ul>` : `<p class="sub">${esc(t('v_no_sl'))}</p>`) + `<button type="button" class="btn ghost" id="vlx">${esc(t('v_list_close'))}</button>`;
    lp.querySelectorAll('.vrow').forEach(b => b.onclick = () => go(b.dataset.p));
    $('#vlx').onclick = () => { lp.hidden = true; lb.setAttribute('aria-expanded', 'false'); lb.focus(); }; };
  if (lb) lb.onclick = () => { const open = lp.hidden; if (open) { fill(); lp.hidden = false; lb.setAttribute('aria-expanded', 'true'); const f = lp.querySelector('.vrow') || $('#vlx'); f.focus(); } else { lp.hidden = true; lb.setAttribute('aria-expanded', 'false'); } };
  const cv = $('#vortex'), W = cv.width = cv.clientWidth * 2, H = cv.height = cv.clientHeight * 2, ctx = cv.getContext('2d');
  const col = { unassigned: '#93A1B5', long_list: '#6EA8FF', shortlist: '#A78BFA', approached: '#F2B84B', negotiating: '#34D3B5', signed: '#5BE08A', rejected: '#FF6B6B' };
  const idx = Object.fromEntries(v.stages.map((s, i) => [s, i]));
  const dots = v.dots.map((d, i) => ({ ...d, a: (i * 2.399963) % 6.283, r0: 0.25 + 0.75 * ((i * 37 % 100) / 100) }));
  let tt = 0, hover = null, cur = -1, shown = null;
  const pos = (d) => { const k = idx[d.stage] / 5, cy = d.stage === 'long_list' ? H * (0.08 + 0.38 * d.r0) : H * (0.52 + 0.4 * ((idx[d.stage] - 1) / 4)), rad = (W * 0.42) * (1 - k * 0.8) * d.r0, an = d.a + tt * (0.25 + k * 0.6); return [W / 2 + Math.cos(an) * rad, cy + Math.sin(an) * rad * 0.28]; };
  const info = (d) => { $('#vi').innerHTML = `${esc(d.name || ns)} · ${esc(t('st_' + d.stage))}${d.name ? ' <button type="button" class="btn ghost" id="vop">' + esc(t('v_open_prof')) + '</button>' : ''}`; const b = $('#vop'); if (b) b.onclick = () => go(d.id); };
  (function frame() { if (!$('#vortex')) return; tt += 0.008; ctx.clearRect(0, 0, W, H);
    dots.forEach((d, i) => { const [x, y] = pos(d); d.x = x; d.y = y; const on = hover === d || cur === i; ctx.beginPath(); ctx.fillStyle = col[d.stage]; ctx.globalAlpha = on ? 1 : 0.75; ctx.arc(x, y, on ? 11 : 6, 0, 7); ctx.fill(); if (cur === i) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke(); } });
    requestAnimationFrame(frame); })();
  const at = (e) => { const r = cv.getBoundingClientRect(), mx = (e.clientX - r.left) * 2, my = (e.clientY - r.top) * 2; return dots.find(d => Math.hypot(d.x - mx, d.y - my) < 14) || null; };
  cv.onmousemove = (e) => { hover = at(e); if (hover) info(hover); };
  cv.onclick = (e) => { const d = at(e); if (d) { cur = dots.indexOf(d); shown = d; info(d); } };
  cv.onkeydown = (e) => { if (!dots.length) return; const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowUp') { e.preventDefault(); cur = cur < 0 ? 0 : (cur + (k === 'ArrowRight' || k === 'ArrowDown' ? 1 : -1) + dots.length) % dots.length; const d = dots[cur]; $('#vi').textContent = `${d.name || ns} · ${t('st_' + d.stage)} (${cur + 1}/${dots.length})`; }
    else if ((k === 'Enter' || k === ' ') && cur >= 0) { e.preventDefault(); shown = dots[cur]; info(shown); const b = $('#vop'); if (b) b.focus(); }
    else if (k === 'Escape') { cur = -1; $('#vi').textContent = t('v_dot_none'); } };
};

pages.sources = async () => {
  const [src, cov, held] = await Promise.all([api('/sources'), api('/coverage'), api('/identity/held')]);
  shell('sources', `${head('Sources & Rights', 'Unknown licence terms are treated as not exportable.')}
  <div class="card"><h3>Source register</h3><table><tr><th>Source</th><th>Kind</th><th>Commercial use</th><th>Export</th><th>Renewal</th><th></th></tr>${src.map(s => `<tr><td>${esc(s.name)}<div class="sub">${esc(s.notes || '')}</div></td><td>${s.kind}</td><td>${esc(s.commercial_use)}</td><td>${s.export_allowed ? '<span class="pill p-teal">allowed</span>' : '<span class="pill p-red">restricted</span>'}</td><td>${esc(s.renewal_date || '—')}</td><td><button class="btn ghost del" data-s="${s.id}">Delete</button></td></tr>`).join('')}</table>
  <div class="form" style="margin-top:12px"><label>Name<input id="sn"></label><label>Kind<select id="sk"><option>licensed</option><option>club-owned</option><option>open</option><option>scraped</option></select></label><button class="btn" id="sa">Add (export off by default)</button></div><div id="e1"></div></div>
  <div class="grid2"><div class="card"><h3>Source rights at a glance</h3><div id="ch_rights"></div></div><div class="card"><h3>Players per competition</h3><div id="ch_cov"></div></div></div>
  <div class="grid2"><div class="card"><h3>Coverage auditor</h3><p class="sub">${esc(cov.note)}</p><table><tr><th>Competition</th><th>Players</th><th>≥900 min seasons</th></tr>${cov.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.players}</td><td>${r.with_900 || 0}</td></tr>`).join('')}</table></div>
  <div class="card"><h3>Club-owned export</h3><p class="sub">Only rows from exportable sources. Restricted sources are named and withheld.</p><button class="btn" id="ex">Run export</button><div id="exo"></div><h3 style="margin-top:14px">Identity resolver</h3><p class="sub">Unmatched or ambiguous records are held, never guessed. Held now: ${held.length}</p><div class="form"><label>Name<input id="in" value="Player A1"></label><label>DOB<input id="id"></label><button class="btn ghost" id="ir">Resolve</button></div><div id="iro"></div></div></div>`);
  charts.donut($('#ch_rights'), [{ label: 'Export allowed', value: src.filter(x => x.export_allowed).length, color: '#34D3B5' }, { label: 'Export restricted', value: src.filter(x => !x.export_allowed).length, color: '#FF6B6B' }], { center: 'sources', label: 'Sources by export rights' });
  charts.bar($('#ch_cov'), cov.rows.map(r => ({ label: r.name, value: r.players })), { unit: 'players', label: 'Players per competition' });
  document.querySelectorAll('.del').forEach(b => b.onclick = async () => { try { await api('/sources/' + b.dataset.s, null, 'DELETE'); render(); } catch (e) { msg($('#e1'), e); } });
  $('#sa').onclick = async () => { try { await api('/sources', { name: $('#sn').value, kind: $('#sk').value }); render(); } catch (e) { msg($('#e1'), e); } };
  $('#ex').onclick = async () => { try { const x = await api('/export/players'); $('#exo').innerHTML = `<p>${x.exported_rows} rows exported. Withheld sources: ${x.withheld_sources.map(esc).join(', ') || 'none'}.</p>`; } catch (e) { msg($('#exo'), e); } };
  $('#ir').onclick = async () => { try { const o = await api('/identity/resolve', { records: [{ name: $('#in').value, dob: $('#id').value || undefined, source_id: 'manual' }] }); $('#iro').innerHTML = o.map(r => `<p>${esc(r.name)}: <b>${r.status}</b> ${esc(r.reason || r.player_id || '')}</p>`).join(''); } catch (e) { msg($('#iro'), e); } };
};

pages.ledger = async () => {
  const ABST = { abstain: true, reason: lang === 'el' ? 'δεν είναι ακόμη διαθέσιμο' : 'not available yet', value: null, median: null, mean: null }, safeObj = (o) => (o && typeof o === 'object' ? o : ABST);
  const [l, a] = await Promise.all([api('/ledger'), api('/audit')]);
  const L = (en, el) => (lang === 'el' ? el : en), pc = (v) => (v == null ? '—' : Math.round(v * 100) + '%'), ab = (b) => (b && b.abstain ? `<span class="sub">${L('Abstains', 'Αποχή')}: ${esc(b.reason)}</span>` : null);
  const iqCard = (iq0) => { const iq = { min_rows: 30, level: 0.9, ...(iq0 || {}) }; for (const k of ['coverage', 'width', 'crossing', 'p_target', 'interval_score']) iq[k] = safeObj(iq[k]); return `<div class="card"><h3>${L('How useful are the ranges?', 'Πόσο χρήσιμα είναι τα εύρη;')}</h3><div class="grid3">
    <div class="card kpi"><b>${ab(iq.coverage) ? '—' : pc(iq.coverage.value)}</b><span>${L('Interval coverage (' + pc(iq.level) + ' nominal)', 'Κάλυψη διαστήματος (ονομαστικά ' + pc(iq.level) + ')')}</span>${ab(iq.coverage) || ''}</div>
    <div class="card kpi"><b>${ab(iq.width) ? '—' : iq.width.median + ' min'}</b><span>${L('Median range width', 'Διάμεσο πλάτος εύρους')}</span>${ab(iq.width) || ''}</div>
    <div class="card kpi"><b>${ab(iq.crossing) ? '—' : iq.crossing.crossing + ' / ' + iq.crossing.n}</b><span>${L('Ranges that contain the locked target (leave the question open)', 'Εύρη που περιέχουν τον κλειδωμένο στόχο (αφήνουν το ερώτημα ανοιχτό)')}</span>${ab(iq.crossing) || ''}</div>
    <div class="card kpi"><b>${ab(iq.p_target) ? '—' : pc(iq.p_target.mean)}</b><span>${L('Mean probability of meeting the locked target', 'Μέση πιθανότητα επίτευξης του κλειδωμένου στόχου')}</span>${ab(iq.p_target) || ''}</div>
    <div class="card kpi"><b>${ab(iq.interval_score) ? '—' : iq.interval_score.model_mean + ' vs ' + iq.interval_score.baseline_mean}</b><span>${L('Interval score, model vs baseline (lower is better)', 'Βαθμός διαστήματος, μοντέλο έναντι βάσης (χαμηλότερο = καλύτερο)')}</span>${ab(iq.interval_score) || ''}</div></div>
    <p class="sub">${L('High coverage with very wide ranges is not useful: a range that contains the target cannot answer whether the player will reach it. The interval score penalises width and misses together (Gneiting and Raftery; Hyndman and Athanasopoulos, section 5.9).', 'Υψηλή κάλυψη με πολύ ευρέα διαστήματα δεν είναι χρήσιμη: ένα εύρος που περιέχει τον στόχο δεν απαντά αν ο παίκτης θα τον πετύχει. Ο βαθμός διαστήματος τιμωρεί μαζί το πλάτος και τα αστοχήματα.')}</p>
    <p class="sub">${L('Baseline: ', 'Βάση: ')}${esc(iq.baseline || '')} ${L('Figures abstain below ' + iq.min_rows + ' usable rows.', 'Οι δείκτες αποφεύγονται κάτω από ' + iq.min_rows + ' χρήσιμες γραμμές.')}</p></div>`; };
  const REQ = { provenance: ['Provenance', 'Προέλευση'], cohort: ['Cohort (target, horizon)', 'Cohort (στόχος, ορίζοντας)'], brief_version: ['Locked brief version', 'Κλειδωμένη έκδοση brief'], cutoff: ['Information cutoff check', 'Έλεγχος ορίου πληροφορίας'], attribution: ['Forecast author', 'Συντάκτης πρόβλεψης'], outcome: ['Observed outcome', 'Παρατηρηθέν αποτέλεσμα'], outcome_source: ['Outcome source', 'Πηγή αποτελέσματος'] };
  const WHY = { synthetic: ['Synthetic replay row: it never counts toward the real-world release.', 'Συνθετική επανάληψη: δεν προσμετράται ποτέ στην πραγματική έγκριση.'], origin_unknown: ['Unknown provenance (legacy row with no provenance record): it is not counted.', 'Άγνωστη προέλευση (παλιά εγγραφή χωρίς καταγραφή προέλευσης): δεν προσμετράται.'], cohort_unknown: ['Target or horizon is unknown, so no matching cohort exists.', 'Άγνωστος στόχος ή ορίζοντας, άρα δεν υπάρχει cohort.'], brief_version_missing: ['No locked brief version is linked to this forecast.', 'Δεν συνδέεται κλειδωμένη έκδοση brief.'], brief_version_after_freeze: ['The linked brief version was not locked at or before the freeze time.', 'Η έκδοση brief δεν είχε κλειδωθεί έως τη στιγμή του παγώματος.'], cutoff_unproven: ['Information cutoff is unproven (no input manifest).', 'Το όριο πληροφορίας δεν αποδεικνύεται (χωρίς μανιφέστο εισόδων).'], cutoff_violated: ['Information cutoff check failed: stored inputs do not support the freeze date.', 'Ο έλεγχος ορίου απέτυχε: οι είσοδοι δεν στηρίζουν την ημερομηνία παγώματος.'], cutoff_not_evaluated: ['The information cutoff check has not been evaluated.', 'Ο έλεγχος ορίου πληροφορίας δεν έχει εκτελεστεί.'], author_unknown: ['The author who froze the forecast is not recorded (unknown, not guessed).', 'Ο συντάκτης του παγώματος δεν είναι καταγεγραμμένος (άγνωστο, όχι εικασία).'], outcome_pending: ['No observed outcome has been recorded yet.', 'Δεν έχει καταγραφεί ακόμη παρατηρηθέν αποτέλεσμα.'], outcome_source_missing: ['No observed-outcome source is recorded.', 'Δεν έχει καταγραφεί πηγή του αποτελέσματος.'] };
  const reqHtml = (e) => e.evidence_class === 'real_pilot' ? (e.eligible ? `<span class="pill p-teal">${L('Eligible', 'Επιλέξιμο')}</span>` : `<span class="pill p-gold">${L('Not eligible', 'Μη επιλέξιμο')}</span><ul class="sub">${e.requirements.filter(r => !r.met).map(r => `<li><b>${L(...REQ[r.key])}</b>: ${esc(L(...(WHY[r.code] || [r.reason, r.reason])))}</li>`).join('')}</ul>`) : `<span class="sub">${e.evidence_class === 'synthetic_replay' ? L('Counts zero toward the real release', 'Μετρά μηδέν στην πραγματική έγκριση') : L('Unknown provenance: counts zero', 'Άγνωστη προέλευση: μετρά μηδέν')}</span>`;
  const secs = l.sections, rel = l.release, signed = (v) => (v == null ? '—' : (v > 0 ? '+' : '') + v);
  const scoreLine = (sc) => !sc ? '' : sc.abstain ? `<span class="sub">${L('Abstains', 'Αποχή')}: ${esc(sc.reason)}</span>` : `${L('Brier model', 'Brier μοντέλο')} ${sc.brier_model} ${L('vs baseline', 'έναντι βάσης')} ${sc.brier_baseline} (${signed(sc.brier_vs_baseline)}, ${sc.brier_beats_baseline ? L('better than baseline', 'καλύτερο από τη βάση') : L('not better than baseline', 'όχι καλύτερο από τη βάση')}) · ${L('interval score', 'βαθμός διαστήματος')} ${sc.interval_score_model ?? '—'} ${L('vs', 'έναντι')} ${sc.interval_score_baseline ?? '—'} (${signed(sc.interval_score_vs_baseline)}) · ${L('coverage', 'κάλυψη')} ${sc.coverage_count}/${sc.n} · ${L('median width', 'διάμεσο πλάτος')} ${sc.median_width ?? '—'} min`;
  const unkCell = (d) => `<span class="sub">${L('unknown', 'άγνωστο')}</span>`, dispCells = (d) => !d || !d.coverage || !d.interval_width || !d.baseline_comparison ? '<td></td><td></td><td></td>' : `<td>${d.coverage.value == null ? unkCell() : d.coverage.value}</td><td>${d.interval_width.value == null ? unkCell() : d.interval_width.value + ' min'}</td><td>${d.baseline_comparison.value == null ? unkCell() : (d.baseline_comparison.value.brier_beats_baseline ? L('better than baseline', 'καλύτερο από τη βάση') : L('not better than baseline', 'όχι καλύτερο από τη βάση')) + ' (' + signed(d.baseline_comparison.value.brier_vs_baseline) + ')'}</td>`;
  const cohLabel = (c) => `${esc(c.target || '?')} · ${c.horizon_days ?? '?'} ${L('days', 'ημέρες')}`;
  const relCard = `<div class="card"><h3>${L('Real-world release gate (real pilot evidence only)', 'Πύλη πραγματικής έγκρισης (μόνο πραγματικά πιλοτικά τεκμήρια)')}</h3>
    <p class="sub">${L('Synthetic replay and unknown-provenance rows contribute zero. A real record counts only in its own target and horizon cohort, and only when it has a locked brief version, a proven cutoff check, a recorded author and an observed-outcome source.', 'Οι συνθετικές επαναλήψεις και οι εγγραφές άγνωστης προέλευσης μετρούν μηδέν. Μια πραγματική εγγραφή μετρά μόνο στο δικό της cohort (στόχος, ορίζοντας) και μόνο με κλειδωμένη έκδοση brief, αποδεδειγμένο όριο πληροφορίας, καταγεγραμμένο συντάκτη και πηγή αποτελέσματος.')}</p>
    <table><tr><th>${L('Target', 'Στόχος')}</th><th>${L('Horizon', 'Ορίζοντας')}</th><th>${L('Real records', 'Πραγματικές εγγραφές')}</th><th>${L('Eligible real cases', 'Επιλέξιμες πραγματικές περιπτώσεις')}</th><th>${L('Clubs', 'Ομάδες')}</th><th>${L('Gate', 'Πύλη')}</th><th>${L('Coverage', 'Κάλυψη')}</th><th>${L('Median interval width', 'Διάμεσο πλάτος διαστήματος')}</th><th>${L('Baseline comparison', 'Σύγκριση με βάση')}</th><th>${L('Score relative to baseline', 'Βαθμολογία έναντι βάσης')}</th></tr>
    ${rel.cohorts.map(c => `<tr><td>${esc(c.target)}${c.label ? ' <span class="sub">' + esc(c.label) + '</span>' : ''}</td><td>${c.horizon_days} ${L('days', 'ημέρες')}</td><td>${c.real_records}</td><td><b>${c.eligible_real_cases}</b>${c.ineligible_real_records ? ` <span class="sub">(${c.ineligible_real_records} ${L('not eligible', 'μη επιλέξιμες')})</span>` : ''}</td><td>${c.destination_clubs}</td><td>${c.releasable ? '<span class="pill p-teal">' + L('Met', 'Ικανοποιείται') + '</span>' : '<span class="pill p-gold">' + L('Not met', 'Δεν ικανοποιείται') + '</span>'}</td>${dispCells(c.display)}<td>${c.scores ? scoreLine(c.scores) : `<span class="sub">${L('Withheld: need ' + l.gate.min_matured + ' eligible real matured outcomes across ' + l.gate.min_dest_clubs + ' destination clubs in this cohort (have ' + c.eligible_real_cases + ' / ' + c.destination_clubs + ').', 'Αποκρύπτεται: απαιτούνται ' + l.gate.min_matured + ' επιλέξιμα πραγματικά ώριμα αποτελέσματα σε ' + l.gate.min_dest_clubs + ' ομάδες σε αυτό το cohort (υπάρχουν ' + c.eligible_real_cases + ' / ' + c.destination_clubs + ').')}</span>`}</td></tr>`).join('')}</table>
    <p class="sub">${L('Gate: ≥' + l.gate.min_matured + ' matured outcomes, ≥' + l.gate.min_dest_clubs + ' destination clubs, coverage ' + l.gate.coverage_lo + '–' + l.gate.coverage_hi + ', Brier better than baseline, per cohort. This is our proposal, not an industry standard.', 'Πύλη: ≥' + l.gate.min_matured + ' ώριμα αποτελέσματα, ≥' + l.gate.min_dest_clubs + ' ομάδες, κάλυψη ' + l.gate.coverage_lo + '–' + l.gate.coverage_hi + ', Brier καλύτερο από τη βάση, ανά cohort. Πρόταση δική μας, όχι βιομηχανικό πρότυπο.')}</p></div>`;
  const secCard = (cls, title, note, tag) => { const sc = secs[cls]; return `<div class="card"><h3>${title} ${tag || ''}</h3><p class="sub">${note}</p><p>${L('Frozen', 'Παγωμένες')} <b>${sc.frozen}</b> · ${L('matured', 'ώριμες')} <b>${sc.matured}</b>${cls === 'real_pilot' ? ` · ${L('eligible real cases', 'επιλέξιμες πραγματικές περιπτώσεις')} <b>${sc.eligible_real_cases}</b>` : ''}</p>${sc.cohorts.map(c => `<div class="sub"><b>${c.cohort ? cohLabel(c) : L('Unknown target or horizon', 'Άγνωστος στόχος ή ορίζοντας')}</b>: ${c.frozen} ${L('frozen', 'παγωμένες')}, ${c.matured} ${L('matured', 'ώριμες')} (${c.destination_clubs} ${L('clubs', 'ομάδες')}) — ${scoreLine(c.scores)}</div>`).join('') || `<p class="sub">${L('No rows.', 'Καμία εγγραφή.')}</p>`}</div>`; };
  const synCohort = secs.synthetic_replay.cohorts.filter(c => c.cohort);
  const exportBtn = `<button class="btn ghost" id="lx">${L('Export ledger (JSON, three separate sections)', 'Εξαγωγή μητρώου (JSON, τρία χωριστά τμήματα)')}</button> <span id="lxo" class="sub"></span>`;
  const rowsHtml = l.entries.map(e => `<tr><td>${dt(e.frozen_at)}<div class="hash">${e.hash.slice(0, 16)}…</div></td><td>${esc(e.player_name || e.player_id)} → ${esc(e.club_name || e.dest_club_id)}<div class="sub">${e.evidence_class === 'real_pilot' ? L('Real pilot', 'Πραγματικό πιλοτικό') : e.evidence_class === 'synthetic_replay' ? L('Synthetic replay (demo data)', 'Συνθετική επανάληψη (δεδομένα επίδειξης)') : L('Unknown provenance', 'Άγνωστη προέλευση')}</div></td><td>${esc(e.target)} · ${e.target_minutes ?? '—'} min / ${e.horizon_days ?? '—'} d</td><td>${e.predicted} (${e.interval[0]}–${e.interval[1]})<div class="sub">${L('width', 'πλάτος')} ${e.width}${e.leaves_question_open ? ` · <span class="pill p-gold">${L('leaves the question open', 'αφήνει το ερώτημα ανοιχτό')}</span>` : ''}</div></td><td>${pc(e.p_model)} / ${pc(e.p_baseline)}</td><td>${e.outcome_minutes ?? L('pending', 'εκκρεμεί')}</td><td>${reqHtml(e)}</td><td><a href="#/ledger/${esc(e.id)}">${L('Details', 'Λεπτομέρειες')}</a>${e.outcome_minutes == null ? `<br><input class="om" data-i="${e.id}" type="number" style="width:80px" placeholder="min"> <input class="os" data-i="${e.id}" type="text" style="width:140px" placeholder="${L('source', 'πηγή')}" aria-label="${L('Outcome source', 'Πηγή αποτελέσματος')}"> <button class="btn ghost ob" data-i="${e.id}">${L('Record', 'Καταγραφή')}</button>` : ''}</td></tr>`).join('');
  const rid = location.hash.split('/')[2]; let det = '';
  if (rid) {
    try {
      const FIND = { brief_locked_after_freeze: ['Brief version locked after the freeze: ', 'Έκδοση brief κλειδώθηκε μετά το πάγωμα: '], training_rows_after_freeze: ['Training rows dated after the freeze (count): ', 'Γραμμές εκπαίδευσης με ημερομηνία μετά το πάγωμα (πλήθος): '], player_season_ends_after_freeze: ['Latest season of the player ends after the freeze: ', 'Η τελευταία σεζόν του παίκτη λήγει μετά το πάγωμα: '],
        as_of_after_freeze: ['Input date (as of) is after the freeze: ', 'Η ημερομηνία εισόδων είναι μετά το πάγωμα: '], manifest_hash_mismatch: ['Stored training manifest no longer reproduces: ', 'Το αποθηκευμένο μανιφέστο εκπαίδευσης δεν αναπαράγεται: '], manifest_not_verifiable: ['Manifest cannot be verified: ', 'Το μανιφέστο δεν μπορεί να επαληθευτεί: '], manifest_as_of_unreadable: ['Manifest date unreadable: ', 'Μη αναγνώσιμη ημερομηνία μανιφέστου: '] };
      const d = await api('/ledger/' + encodeURIComponent(rid)), k = (en, el, v) => `<tr><th>${L(en, el)}</th><td>${v}</td></tr>`, ck = d.information_cutoff, num = (v) => (v == null ? L('unknown', 'άγνωστο') : v);
      det = `<div class="card" id="rowdet"><h3>${L('Row detail', 'Λεπτομέρειες γραμμής')} ${syn} <a href="#/ledger" style="float:right">${L('Close', 'Κλείσιμο')}</a></h3><table>
        ${k('Evidence class', 'Κατηγορία τεκμηρίων', (d.evidence_class === 'real_pilot' ? L('Real pilot', 'Πραγματικό πιλοτικό') : d.evidence_class === 'synthetic_replay' ? L('Synthetic replay (demo data)', 'Συνθετική επανάληψη (δεδομένα επίδειξης)') : L('Unknown provenance', 'Άγνωστη προέλευση')) + ' · ' + (d.eligible_for_real_release ? L('eligible for the real release', 'επιλέξιμο για την πραγματική έγκριση') : L('not counted toward the real release', 'δεν προσμετράται στην πραγματική έγκριση')))}
        ${k('Real-release requirements', 'Απαιτήσεις πραγματικής έγκρισης', '<ul>' + d.requirements.map(r => '<li>' + (r.met ? '✓ ' : '✗ ') + '<b>' + L(...REQ[r.key]) + '</b>' + (r.met ? '' : ': ' + esc(L(...(WHY[r.code] || [r.reason, r.reason])))) + '</li>').join('') + '</ul>')}
        ${k('Player', 'Παίκτης', esc(d.player_name || L('unknown', 'άγνωστο')) + ' <span class="hash">' + esc(d.player_id) + '</span>')}${k('Destination club', 'Ομάδα προορισμού', esc(d.club_name || L('unknown', 'άγνωστο')) + ' <span class="hash">' + esc(d.dest_club_id) + '</span>')}
        ${k('Brief version', 'Έκδοση brief', d.brief ? esc(d.brief.title || d.brief.id) + ' v' + num(d.brief.version) + (d.brief.locked_at ? ', ' + L('locked', 'κλειδώθηκε') + ' ' + dt(d.brief.locked_at) : '') + (d.brief.version_note ? '<div class="sub">' + esc(d.brief.version_note) + '</div>' : '') : L('unknown: frozen without a brief', 'άγνωστο: πάγωμα χωρίς brief'))}
        ${k('Frozen (cutoff)', 'Πάγωμα (όριο πληροφορίας)', dt(d.frozen_at) + ' · ' + L('by', 'από') + ' ' + (d.frozen_by ? esc(userName(d.frozen_by)) : L('unknown', 'άγνωστο')))}
        ${k('Target and horizon', 'Στόχος και ορίζοντας', esc(d.target_label) + ' (' + d.target_minutes + ' min, ' + d.horizon_days + ' ' + L('days', 'ημέρες') + ')')}
        ${k('Forecast', 'Πρόβλεψη', d.predicted + ' min, ' + pc(d.interval_level) + ' ' + L('range', 'εύρος') + ' ' + d.interval[0] + '–' + d.interval[1] + ' (' + L('width', 'πλάτος') + ' ' + d.width + ')' + (d.leaves_question_open ? ' <span class="pill p-gold">' + L('leaves the question open', 'αφήνει το ερώτημα ανοιχτό') + '</span>' : ''))}
        ${k('Probability of meeting the target', 'Πιθανότητα επίτευξης στόχου', L('model', 'μοντέλο') + ' ' + d.p_model + ' · ' + L('baseline', 'βάση') + ' ' + d.p_baseline + ' (' + esc(d.baseline_label || '') + ')')}
        ${k('Baseline range', 'Εύρος βάσης', d.baseline_interval ? d.baseline_interval[0] + '–' + d.baseline_interval[1] : L('unknown: too few earlier outcomes', 'άγνωστο: λίγα προηγούμενα αποτελέσματα'))}
        ${k('Actual result', 'Πραγματικό αποτέλεσμα', d.outcome_minutes == null ? L('pending', 'εκκρεμεί') : d.outcome_minutes + ' min (' + (d.hit ? L('target met', 'ο στόχος επιτεύχθηκε') : L('target not met', 'ο στόχος δεν επιτεύχθηκε')) + ') · ' + dt(d.outcome_at))}
        ${k('Outcome source', 'Πηγή αποτελέσματος', d.outcome_source ? (d.outcome_source.kind === 'recorded_source' ? esc(d.outcome_source.source) + ' · ' + L('entered by', 'καταχωρήθηκε από') + ' ' + esc(userName(d.outcome_source.actor)) : d.outcome_source.kind === 'manual_entry' ? L('entered by', 'καταχωρήθηκε από') + ' ' + esc(userName(d.outcome_source.actor)) + ' ' + dt(d.outcome_source.at) : esc(d.outcome_source.note)) : '—')}
        ${k('Brier terms', 'Όροι Brier', d.brier_model_term == null ? '—' : L('model', 'μοντέλο') + ' ' + d.brier_model_term + ' · ' + L('baseline', 'βάση') + ' ' + d.brier_baseline_term)}
        ${k('Interval score', 'Βαθμός διαστήματος', d.interval_score_model == null ? '—' : L('model', 'μοντέλο') + ' ' + Math.round(d.interval_score_model) + ' · ' + L('baseline', 'βάση') + ' ' + (d.interval_score_baseline == null ? L('unknown', 'άγνωστο') : Math.round(d.interval_score_baseline)))}
        ${k('Information cutoff check', 'Έλεγχος ορίου πληροφορίας', '<b>' + (ck.status === 'violated' ? L('Violated', 'Παραβιάζεται') : ck.status === 'proven' ? L('Proven', 'Αποδεδειγμένο') : L('Unproven', 'Αναπόδεικτο')) + '</b>: ' + esc(lang === 'el' ? ck.label_el : ck.label) + (ck.manifest ? ' (' + L('inputs as of ', 'είσοδοι έως ') + esc(ck.manifest.as_of) + ', ' + ck.manifest.training.n + ' ' + L('training rows', 'γραμμές εκπαίδευσης') + ')' : '') + '. ' + (lang === 'el' ? '' : esc(ck.note)) + (ck.findings.length ? '<ul>' + ck.findings.map(f => '<li>' + esc((FIND[f.code] || [f.code, f.code])[lang === 'el' ? 1 : 0] + f.detail) + '</li>').join('') + '</ul>' : ''))}
        </table></div>`;
    } catch (e) { det = `<div class="err">${esc(e.message)}</div>`; }
  }
  shell('ledger', `${head('Validation Ledger', 'Frozen forecasts are scored against a baseline once outcomes mature.')}
  <div class="grid3"><div class="card kpi"><b>${l.frozen}</b><span>${L('Frozen forecasts (all classes, not pooled)', 'Παγωμένες προβλέψεις (όλες οι κατηγορίες, όχι ενιαίες)')}</span><div id="sp_fz"></div></div><div class="card kpi"><b>${rel.eligible_real_cases}</b><span>${L('Eligible real cases', 'Επιλέξιμες πραγματικές περιπτώσεις')}</span></div><div class="card kpi"><b>${rel.releasable ? L('Supported', 'Υποστηρίζεται') : L('NOT supported', 'ΔΕΝ υποστηρίζεται')}</b><span>${L('by real pilot evidence (synthetic replay counts zero)', 'από πραγματικά πιλοτικά τεκμήρια (η συνθετική επανάληψη μετρά μηδέν)')}</span></div></div>
  <div class="banner" id="rel-headline"><b>${esc(lang === 'el' ? rel.headline.text_el : rel.headline.text)}</b></div>
  <p class="sub">${exportBtn}</p>
  ${relCard}
  ${secCard('real_pilot', L('Real pilot evidence', 'Πραγματικά πιλοτικά τεκμήρια'), L('Rows frozen in a non-synthetic workspace. Each counts only when every requirement is met.', 'Εγγραφές από μη συνθετικό χώρο εργασίας. Κάθε μία μετρά μόνο όταν πληρούνται όλες οι απαιτήσεις.'))}
  ${secCard('synthetic_replay', L('Synthetic replay', 'Συνθετική επανάληψη'), L('Demonstration scores on generated data. They show the arithmetic works. They are not evidence the method works on real football data and contribute zero to the real release.', 'Βαθμολογίες επίδειξης σε παραγόμενα δεδομένα. Δείχνουν ότι η αριθμητική δουλεύει. Δεν αποδεικνύουν ότι η μέθοδος δουλεύει σε πραγματικά δεδομένα και μετρούν μηδέν στην πραγματική έγκριση.'), syn)}
  ${secs.unknown.frozen ? secCard('unknown', L('Unknown provenance (legacy rows)', 'Άγνωστη προέλευση (παλιές εγγραφές)'), L('Rows frozen before provenance was recorded. Their origin and author are shown as unknown and nothing is guessed. They contribute zero.', 'Εγγραφές πριν καταγραφεί η προέλευση. Η προέλευση και ο συντάκτης εμφανίζονται ως άγνωστα, χωρίς εικασίες. Μετρούν μηδέν.')) : ''}
  ${synCohort.map(c => iqCard(c.interval_quality)).join('')}${det}
  <div class="grid2"><div class="card"><h3>Predicted vs outcome minutes</h3><div id="ch_pred"></div><p class="sub">Frozen forecasts in order of freezing. Outcome stays empty until recorded; unknown is never plotted as zero.</p></div><div class="card"><h3>Recent audit events by action</h3><div id="ch_aud"></div></div></div>
  <div class="card"><h3>${L('Entries', 'Εγγραφές')}</h3><table><tr><th>${L('Frozen', 'Παγώθηκε')}</th><th>${L('Player → Club', 'Παίκτης → Ομάδα')}</th><th>${L('Target / horizon', 'Στόχος / ορίζοντας')}</th><th>${L('Predicted (range)', 'Πρόβλεψη (εύρος)')}</th><th>${L('P model / baseline', 'Π μοντέλο / βάση')}</th><th>${L('Outcome', 'Αποτέλεσμα')}</th><th>${L('Real-release requirements', 'Απαιτήσεις πραγματικής έγκρισης')}</th><th></th></tr>${rowsHtml}</table></div>
  <div class="card"><h3>Audit chain: ${a.verify.ok ? '<span class="pill p-teal">intact</span>' : '<span class="pill p-red">BROKEN at ' + a.verify.brokenAt + '</span>'}</h3><table>${a.events.slice(0, 15).map(e => `<tr><td>${e.seq}</td><td>${dt(e.ts)}</td><td>${esc(e.actor)}</td><td>${esc(e.action)}</td><td class="hash">${e.hash.slice(0, 12)}</td></tr>`).join('')}</table></div>`);
  const es = [...l.entries].sort((x, y) => String(x.frozen_at).localeCompare(String(y.frozen_at)));
  charts.sparkline($('#sp_fz'), es.map(e => e.predicted), { labels: es.map((e, i) => 'Forecast #' + (i + 1)), label: 'Predicted minutes trend' });
  charts.line($('#ch_pred'), [{ name: 'Predicted', values: es.map(e => e.predicted), color: '#34D3B5' }, { name: 'Outcome', values: es.map(e => e.outcome_minutes ?? null), color: '#F2B84B' }], { labels: es.map((e, i) => '#' + (i + 1)), label: 'Predicted versus outcome minutes' });
  const byAct = {}; a.events.forEach(e => { byAct[e.action] = (byAct[e.action] || 0) + 1; });
  charts.donut($('#ch_aud'), Object.entries(byAct).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k, v]) => ({ label: k, value: v })), { center: 'events', label: 'Audit events by action' });
  const lx = $('#lx'); if (lx) lx.onclick = async () => { try { const x = await api('/ledger/export'); const u = URL.createObjectURL(new Blob([JSON.stringify(x, null, 2)], { type: 'application/json' })), A = document.createElement('a'); A.href = u; A.download = 'pythia-validation-ledger.json'; A.click(); URL.revokeObjectURL(u); $('#lxo').textContent = x.sections.synthetic_replay.entries.length + ' / ' + x.sections.real_pilot.entries.length + ' / ' + x.sections.unknown.entries.length + ' ' + L('rows (synthetic / real / unknown)', 'εγγραφές (συνθετικές / πραγματικές / άγνωστες)'); } catch (e) { msg($('#lxo'), e); } };
  document.querySelectorAll('.ob').forEach(b => b.onclick = async () => { try { const om = $(`.om[data-i="${b.dataset.i}"]`), os = $(`.os[data-i="${b.dataset.i}"]`); if (om.value === '') throw new Error(L('Enter the observed minutes (an empty box is not zero).', 'Εισάγετε τα παρατηρηθέντα λεπτά (το κενό δεν είναι μηδέν).')); await api(`/ledger/${b.dataset.i}/outcome`, { minutes: Number(om.value), source: os ? os.value : undefined }); render(); } catch (e) { alert(e.message); } });
};

pages.chat = async () => {
  shell('chat', `${head('Pythia Chat', 'Simulated assistant: keyword answers from this workspace. Not a language model.')}<div class="card"><div class="chatlog" id="cl"></div><div class="form" style="margin-top:10px"><input id="cm" size="50" placeholder="Ask about briefs, forecasts, sources, ledger"><button class="btn" id="cs">Send</button></div></div>`);
  const send = async () => { const t = $('#cm').value.trim(); if (!t) return; $('#cl').insertAdjacentHTML('beforeend', `<div class="msg me">${esc(t)}</div>`); $('#cm').value = ''; const r = await api('/chat', { message: t }); $('#cl').insertAdjacentHTML('beforeend', `<div class="msg">${esc(r.answer)}</div>`); };
  $('#cs').onclick = send; $('#cm').onkeydown = (e) => { if (e.key === 'Enter') send(); };
};


// Hash params carry the working context between workspaces, for example #/forecast?player=p_1&brief=b_1&dest=c_1. A value in the link is applied and remembered.
function hashRoute() { const raw = location.hash.replace('#/', '') || 'home', i = raw.indexOf('?'); return { r: (i < 0 ? raw : raw.slice(0, i)).split('/')[0] || 'home', qs: i < 0 ? '' : raw.slice(i + 1) }; }
function applyHashParams(qs) { const u = new URLSearchParams(qs); for (const [k, lk] of [['player', 'pythia_player'], ['brief', 'pythia_brief'], ['dest', 'pythia_dest']]) { const v = u.get(k); if (v) { state[k === 'dest' ? 'dest' : k] = v; ls.set(lk, v); } } }
async function render() {
  const hr = hashRoute(); applyHashParams(hr.qs); const r = hr.r; const p = pages[r] || pages.home;
  tip.hide();
  if (heroHandle) { try { heroHandle.destroy(); } catch { /* already gone */ } heroHandle = null; }
  const my = ++renderGen; loadSnap = { route: shownRoute, vals: snapForm() };
  try { startGen = my; let run; try { run = p(); } finally { startGen = null; } await run; }
  catch (e) { if (!isStale(e) && my === renderGen) shell(pages[r] ? r : 'home', permOf(e) ? denied(e, 'banner') : `<div class="err">${esc(e.message)}</div>`); }
  if (my !== renderGen) return;
  loadSnap = null; maybeWelcome();
}
// Plug-in contract: files in public/js/pages/*.js call PY.register(key, label, order, group, asyncPageFn).
if (window.PYM) PYM.ctx = () => ({ groups: navGroups(), label: navLabel, blurbs: TOOL_BLURBS, gcol: GROUP_COL, glabel: (g) => I18N[lang]['g_' + g] || g });
window.PY = { $, esc, dt, dd, fmt: PYFMT, field: (k) => PYFMT.label(k, lang), syn, head, shell, api, state, msg, USERS, me, userName, render, charts, tip, t, lang: () => lang, setLang,
  // For pages that keep loading after their first draw: const live = PY.live() at the top of the page, then if (!live()) return; after each await.
  live() { const g = renderGen; return () => g === renderGen; },
  register(key, label, order, group, fn) { pages[key] = fn; if (!NAV.find(n => n[0] === key)) NAV.push([key, label, order, group]); } };
(async () => {
  try { const list = await (await fetch('/js/pages.json')).json(); for (const f of list) await new Promise(r => { const sc = document.createElement('script'); sc.src = '/js/pages/' + f; sc.onload = sc.onerror = r; document.body.appendChild(sc); }); } catch {}
  addEventListener('hashchange', render); render();
})();
