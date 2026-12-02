// Analyst Assignments and Handover (module 87). Tasks with owner, due date, evidence and an append-only handover history.
// Labels are written as T(en, el) and follow the language switch (PY.lang()). No video or file is opened: uploads are references.
(function () {
  const { $, esc, api, msg, syn } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const ui = { id: null, filter: 'all' };
  const stText = (s) => ({ open: T('Open', 'Ανοιχτή'), in_progress: T('In progress', 'Σε εξέλιξη'), handed_over: T('Handed over', 'Παραδόθηκε'), done: T('Done', 'Ολοκληρώθηκε'), overdue: T('Overdue', 'Εκπρόθεσμη') }[s] || s);
  const stPill = (s) => ({ open: 'p-teal', in_progress: 'p-violet', handed_over: 'p-gold', done: '', overdue: 'p-red' }[s] || '');
  const RIGHTS = () => ({
    not_restricted: T('Not flagged restricted', 'Δεν έχει σημανθεί ως περιορισμένο'),
    no_rights_source: T('Restricted, no rights source linked: stays in the club queue', 'Περιορισμένο, χωρίς συνδεδεμένη πηγή δικαιωμάτων: μένει στην ουρά της ομάδας'),
    rights_source_missing: T('Restricted, linked rights source not found: stays in the club queue', 'Περιορισμένο, η συνδεδεμένη πηγή δικαιωμάτων δεν βρέθηκε: μένει στην ουρά της ομάδας'),
    rights_forbid: T('Restricted, the linked source does not allow sharing: stays in the club queue', 'Περιορισμένο, η συνδεδεμένη πηγή δεν επιτρέπει κοινοποίηση: μένει στην ουρά της ομάδας'),
    rights_allow: T('Restricted, but the linked source allows sharing', 'Περιορισμένο, αλλά η συνδεδεμένη πηγή επιτρέπει κοινοποίηση'),
  });
  // Greek for the server's notes and rights reasons, keyed by the exact English string; unknown text stays English.
  // Machine draft: a native Greek-speaking scout must review it in context before it is called reviewed.
  const EL = {
    'A task is a work item for a person. It makes no claim about a player. Evidence is a reference to an existing row, never free text that could state a fact.': 'Η εργασία είναι αντικείμενο δουλειάς για ένα πρόσωπο. Δεν διατυπώνει ισχυρισμό για παίκτη. Το τεκμήριο είναι παραπομπή σε υπάρχουσα εγγραφή, ποτέ ελεύθερο κείμενο που θα μπορούσε να δηλώνει γεγονός.',
    'Handover needs a new owner, a due date and at least one evidence reference that is still shareable. Each handover is appended to the history and cannot be edited or removed.': 'Η παράδοση χρειάζεται νέο υπεύθυνο, προθεσμία και τουλάχιστον μία παραπομπή τεκμηρίου που εξακολουθεί να μπορεί να κοινοποιηθεί. Κάθε παράδοση προστίθεται στο ιστορικό και δεν μπορεί να αλλάξει ή να αφαιρεθεί.',
    'Overdue is computed: due date earlier than the clock date, on an open, in-progress or handed-over task (a handed-over task still has an owner and a due date, so it counts as active). The clock is the as_of date the caller passes, else the latest data time in this workspace; the wall clock is never used. The stored status is always shown beside it.': 'Η καθυστέρηση υπολογίζεται: προθεσμία πριν από την ημερομηνία του ρολογιού, σε εργασία ανοιχτή, σε εξέλιξη ή παραδοσμένη (η παραδοσμένη εργασία έχει ακόμη υπεύθυνο και προθεσμία, άρα θεωρείται ενεργή). Ρολόι είναι η ημερομηνία as_of που δίνει ο χρήστης, αλλιώς η πιο πρόσφατη ημερομηνία δεδομένων του χώρου εργασίας· το ρολόι του διακομιστή δεν χρησιμοποιείται ποτέ. Η αποθηκευμένη κατάσταση εμφανίζεται πάντα δίπλα.',
    'A task with no due date is shown as unknown. It is not counted as overdue and not treated as due today.': 'Εργασία χωρίς προθεσμία εμφανίζεται ως άγνωστη. Δεν μετράει ως καθυστερημένη ούτε θεωρείται ότι λήγει σήμερα.',
    'A restricted upload (or an upload linked to a source that does not allow sharing, even if not flagged restricted) stays in the club queue (visible to the sporting director and analyst only). It is not attached to a task and not copied into handover evidence unless its linked source in the Rights Register allows sharing. Unknown rights mean not allowed.': 'Περιορισμένο ανέβασμα (ή ανέβασμα συνδεδεμένο με πηγή που δεν επιτρέπει κοινοποίηση, ακόμη κι αν δεν έχει σημανθεί ως περιορισμένο) μένει στην ουρά της ομάδας (ορατό μόνο στον αθλητικό διευθυντή και τον αναλυτή). Δεν συνδέεται με εργασία και δεν αντιγράφεται στα τεκμήρια παράδοσης, εκτός αν η συνδεδεμένη πηγή στο Μητρώο Δικαιωμάτων επιτρέπει κοινοποίηση. Άγνωστα δικαιώματα σημαίνουν όχι.',
    'No video or file is stored or opened here. An upload is a reference string typed by a person.': 'Δεν αποθηκεύεται ούτε ανοίγεται βίντεο ή αρχείο εδώ. Ένα ανέβασμα είναι αλφαριθμητική παραπομπή που πληκτρολογεί ένα πρόσωπο.',
    'Player names are shown only to roles that may view players (player.view); other roles see the player id only.': 'Τα ονόματα παικτών εμφανίζονται μόνο σε ρόλους που μπορούν να βλέπουν παίκτες (player.view)· οι άλλοι ρόλοι βλέπουν μόνο τον κωδικό του παίκτη.',
    'Lists are capped: a flag says when rows were left out. Each workspace also has row limits on tasks, uploads and handovers per task.': 'Οι λίστες έχουν όριο: μια ένδειξη λέει πότε αφέθηκαν έξω γραμμές. Κάθε χώρος εργασίας έχει επίσης όρια γραμμών για εργασίες, ανεβάσματα και παραδόσεις ανά εργασία.',
    'Only the current owner or a sporting director may hand a task over (others get 403). Status changes are still open to any user with assignments.write. Every action is in the audit chain with the acting user.': 'Μόνο ο τρέχων υπεύθυνος ή ο αθλητικός διευθυντής μπορεί να παραδώσει εργασία (οι άλλοι παίρνουν 403). Οι αλλαγές κατάστασης παραμένουν ανοιχτές σε κάθε χρήστη με assignments.write. Κάθε ενέργεια καταγράφεται στην αλυσίδα ελέγχου με τον χρήστη που την έκανε.',
    'For a missing-film task, a reference to the player alone does not count as evidence: a clip, upload or source reference is needed to hand it over.': 'Σε εργασία για βίντεο που λείπει, η παραπομπή μόνο στον παίκτη δεν μετράει ως τεκμήριο: χρειάζεται παραπομπή σε κλιπ, ανέβασμα ή πηγή για να γίνει παράδοση.',
    'Invented upload; its linked source does not allow sharing.': 'Επινοημένο ανέβασμα· η συνδεδεμένη πηγή δεν επιτρέπει κοινοποίηση.',
    'Invented upload with no rights source linked.': 'Επινοημένο ανέβασμα χωρίς συνδεδεμένη πηγή δικαιωμάτων.',
    'Invented upload; linked to the club video archive placeholder, which allows sharing.': 'Επινοημένο ανέβασμα· συνδεδεμένο με το προσωρινό αρχείο βίντεο της ομάδας, που επιτρέπει κοινοποίηση.',
    'Invented upload not flagged restricted.': 'Επινοημένο ανέβασμα χωρίς σήμανση περιορισμού.',
    'Not flagged restricted.': 'Δεν έχει σημανθεί ως περιορισμένο.',
    'Flagged restricted and no rights source is linked, so it stays in the club queue.': 'Σημασμένο ως περιορισμένο και χωρίς συνδεδεμένη πηγή δικαιωμάτων, άρα μένει στην ουρά της ομάδας.',
    'Synthetic sample: invented tasks and uploads on invented players, not real work': 'Συνθετικό δείγμα: επινοημένες εργασίες και ανεβάσματα σε επινοημένους παίκτες, όχι πραγματική δουλειά',
    'Synthetic sample: invented task on invented players, not real work or people': 'Συνθετικό δείγμα: επινοημένη εργασία σε επινοημένους παίκτες, όχι πραγματική δουλειά ή πρόσωπα',
    'The restricted-upload queue is visible to club-side roles only (sporting director, analyst).': 'Η ουρά περιορισμένων ανεβασμάτων είναι ορατή μόνο σε ρόλους της ομάδας (αθλητικός διευθυντής, αναλυτής).',
    'No tasks yet in this workspace.': 'Δεν υπάρχουν ακόμη εργασίες σε αυτόν τον χώρο εργασίας.',
    'Not flagged restricted, but the linked rights source was not found, so it is treated as restricted and stays in the club queue.': 'Δεν έχει σημανθεί ως περιορισμένο, αλλά η συνδεδεμένη πηγή δικαιωμάτων δεν βρέθηκε, άρα θεωρείται περιορισμένο και μένει στην ουρά της ομάδας.',
    'Not flagged restricted; the linked source allows sharing.': 'Δεν έχει σημανθεί ως περιορισμένο· η συνδεδεμένη πηγή επιτρέπει κοινοποίηση.',
    'Flagged restricted and the linked rights source was not found, so it stays in the club queue.': 'Σημασμένο ως περιορισμένο και η συνδεδεμένη πηγή δικαιωμάτων δεν βρέθηκε, άρα μένει στην ουρά της ομάδας.',
    'The referenced row no longer exists.': 'Η εγγραφή στην οποία γίνεται παραπομπή δεν υπάρχει πια.',
  };
  const RULES = [
    [/^Not flagged restricted, but the linked source "(.*)" does not allow sharing, so it is treated as restricted and stays in the club queue\.$/, (m) => `Δεν έχει σημανθεί ως περιορισμένο, αλλά η συνδεδεμένη πηγή "${m[1]}" δεν επιτρέπει κοινοποίηση, άρα θεωρείται περιορισμένο και μένει στην ουρά της ομάδας.`],
    [/^Flagged restricted and the linked source "(.*)" does not allow sharing, so it stays in the club queue\.$/, (m) => `Σημασμένο ως περιορισμένο και η συνδεδεμένη πηγή "${m[1]}" δεν επιτρέπει κοινοποίηση, άρα μένει στην ουρά της ομάδας.`],
    [/^Flagged restricted, but the linked source "(.*)" allows sharing \(export allowed in the Rights Register\)\.$/, (m) => `Σημασμένο ως περιορισμένο, αλλά η συνδεδεμένη πηγή "${m[1]}" επιτρέπει κοινοποίηση (εξαγωγή επιτρέπεται στο Μητρώο Δικαιωμάτων).`],
  ];
  const trs = (x) => { x = String(x ?? ''); if (PY.lang() !== 'el') return x; if (EL[x]) return EL[x]; for (const [re, fn] of RULES) { const m = re.exec(x); if (m) return fn(m); } return x; };
  PY.greek = PY.greek || {}; PY.greek.assignments = trs;
  const KIND = () => ({ player: T('Player', 'Παίκτης'), clip: T('Clip', 'Κλιπ'), source: T('Source', 'Πηγή'), upload: T('Upload', 'Ανέβασμα') });
  const unknown = () => `<span class="sub">${esc(T('unknown', 'άγνωστη'))}</span>`;
  const title = (t) => esc(t.title || (t.kind === 'missing_film' ? T('Missing film: ', 'Λείπει βίντεο: ') + (t.player_name || t.player_id || '') : T('Task', 'Εργασία')));
  const who = (o) => esc(o.owner_name || o.name || o.owner || o.id);
  function dueCell(t) {
    if (!t.due_known) return unknown();
    return esc(t.due_date) + (t.overdue ? ` <span class="pill p-red">${esc(T(t.days_overdue + ' d late', t.days_overdue + ' ημ. καθυστέρηση'))}</span>` : '');
  }
  function workloadTable(w, owners) {
    const name = Object.fromEntries(owners.map(o => [o.id, o.name]));
    const rows = w.by_owner.concat([w.totals]);
    return `<table><thead><tr><th>${esc(T('Analyst', 'Αναλυτής'))}</th><th>${esc(T('Active', 'Ενεργές'))}</th><th>${esc(stText('open'))}</th><th>${esc(stText('in_progress'))}</th><th>${esc(stText('overdue'))}</th><th>${esc(stText('handed_over'))}</th><th>${esc(stText('done'))}</th><th>${esc(T('Due date unknown', 'Άγνωστη προθεσμία'))}</th><th>${esc(T('Handed out', 'Παρέδωσε'))}</th></tr></thead><tbody>
    ${rows.map(r => `<tr${r.owner === 'all' ? ' style="font-weight:600"' : ''}><td>${esc(r.owner === 'all' ? T('All', 'Σύνολο') : (name[r.owner] || r.owner))}</td><td>${r.active}</td><td>${r.open}</td><td>${r.in_progress}</td><td>${r.overdue}</td><td>${r.handed_over}</td><td>${r.done}</td><td>${r.due_unknown}</td><td>${r.handed_out}</td></tr>`).join('')}</tbody></table>
    <div class="sub" style="margin-top:6px">${esc(T('Counts are computed by the server from the task rows. Overdue tasks are counted as overdue only; a task without a due date counts under "due date unknown", never as overdue.', 'Οι αριθμοί υπολογίζονται από τον διακομιστή. Οι εκπρόθεσμες εργασίες μετρώνται μόνο ως εκπρόθεσμες· εργασία χωρίς προθεσμία μετράται ως "άγνωστη προθεσμία", ποτέ ως εκπρόθεσμη.'))}</div>`;
  }
  function taskTable(o) {
    const list = o.tasks.filter(t => ui.filter === 'all' || t.status === ui.filter);
    if (!o.tasks.length) return `<div class="banner">${esc(T(o.empty_reason, 'Δεν υπάρχουν ακόμη εργασίες σε αυτόν τον χώρο εργασίας. Δεν εμφανίζεται τίποτα επειδή δεν έχει καταχωριστεί τίποτα· δεν προστίθενται δείγματα σε χώρο πραγματικών δεδομένων.'))}</div>`;
    return `<table><thead><tr><th>${esc(T('Task', 'Εργασία'))}</th><th>${esc(T('Owner', 'Υπεύθυνος'))}</th><th>${esc(T('Due', 'Προθεσμία'))}</th><th>${esc(T('Status', 'Κατάσταση'))}</th><th>${esc(T('Evidence', 'Τεκμήρια'))}</th><th>${esc(T('Handovers', 'Παραδόσεις'))}</th></tr></thead><tbody>
    ${list.map(t => `<tr class="as-row" data-id="${esc(t.id)}" style="cursor:pointer${t.id === ui.id ? ';background:rgba(52,211,181,.1)' : ''}"><td><a href="#" data-id="${esc(t.id)}">${title(t)}</a>${t.is_synthetic ? ' ' + syn : ''}</td><td>${who(t)}</td><td>${dueCell(t)}</td>
      <td><span class="pill ${stPill(t.status)}">${esc(stText(t.status))}</span>${t.overdue ? `<div class="sub">${esc(T('stored status: ', 'αποθηκευμένη κατάσταση: '))}${esc(stText(t.base_status))}</div>` : ''}</td><td>${t.evidence_count}</td><td>${t.handover_count}</td></tr>`).join('')}</tbody></table>`;
  }
  function detail(d, o) {
    const t = d.task, canW = o.can.write, owners = o.owners.filter(x => x.id !== t.owner);
    return `<h3>${title(t)} <span class="pill ${stPill(t.status)}">${esc(stText(t.status))}</span></h3>
    <div class="sub">${esc(T('Owner', 'Υπεύθυνος'))}: ${who(t)} · ${esc(T('Due', 'Προθεσμία'))}: ${t.due_known ? esc(t.due_date) : unknown()}${t.overdue ? ' · ' + esc(T(t.days_overdue + ' days overdue', t.days_overdue + ' ημέρες εκπρόθεσμη')) : ''}${t.overdue_unknown && !t.due_known && (t.base_status === 'open' || t.base_status === 'in_progress' || t.base_status === 'handed_over') ? ' · ' + esc(T('overdue cannot be computed without a due date', 'δεν υπολογίζεται καθυστέρηση χωρίς προθεσμία')) : ''}</div>
    <h4 style="margin-top:10px">${esc(T('Evidence', 'Τεκμήρια'))}</h4>${t.evidence.length ? `<ul>${t.evidence.map(e => `<li>${esc(KIND()[e.kind] || e.kind)}: ${e.exists ? esc(e.label != null ? e.label : '') : esc(T('row missing', 'η εγγραφή λείπει'))} <span class="sub">${esc(e.ref_id)}</span>${e.rights && e.rights.restricted ? ` <span class="pill p-gold">${esc(T('restricted, rights allow', 'περιορισμένο, επιτρέπεται'))}</span>` : ''}</li>`).join('')}</ul>` : `<div class="sub">${esc(T('No evidence attached yet. A handover needs at least one reference.', 'Δεν έχουν συνδεθεί τεκμήρια. Η παράδοση απαιτεί τουλάχιστον μία αναφορά.'))}</div>`}
    <h4 style="margin-top:10px">${esc(T('Handover history (append-only)', 'Ιστορικό παραδόσεων (μόνο προσθήκες)'))}</h4>
    ${t.handovers.length ? `<table><thead><tr><th>#</th><th>${esc(T('From', 'Από'))}</th><th>${esc(T('To', 'Προς'))}</th><th>${esc(T('Due', 'Προθεσμία'))}</th><th>${esc(T('Note', 'Σημείωση'))}</th><th>${esc(T('Evidence then', 'Τεκμήρια τότε'))}</th><th>${esc(T('When', 'Πότε'))}</th></tr></thead><tbody>${t.handovers.map(h => `<tr><td>${h.seq}</td><td>${esc(PY.userName(h.from_owner))}</td><td>${esc(PY.userName(h.to_owner))}</td><td>${esc(h.due_date)}</td><td>${esc(h.note || '')}</td><td>${h.evidence.map(e => esc((KIND()[e.kind] || e.kind) + ': ' + (e.label || e.ref_id))).join('<br>')}${h.withheld.length ? `<div class="sub">${esc(T(h.withheld.length + ' withheld by rights', h.withheld.length + ' αποκλείστηκαν λόγω δικαιωμάτων'))}</div>` : ''}</td><td>${esc(h.ts)}</td></tr>`).join('')}</tbody></table>` : `<div class="sub">${esc(T('No handovers yet.', 'Καμία παράδοση ακόμη.'))}</div>`}
    ${canW && t.base_status !== 'done' ? `<div class="form" style="margin-top:10px"><label>${esc(T('Attach evidence', 'Σύνδεση τεκμηρίου'))}<select id="as-ek">${['player', 'clip', 'source', 'upload'].map(k => `<option value="${k}">${esc(KIND()[k])}</option>`).join('')}</select></label><label>${esc(T('Row id', 'Κωδικός εγγραφής'))}<input id="as-er" size="18" placeholder="p_001"></label><button class="btn ghost" id="as-ea" type="button">${esc(T('Attach', 'Σύνδεση'))}</button></div>
    <div class="form"><label>${esc(T('Status', 'Κατάσταση'))}<select id="as-s">${['open', 'in_progress', 'done'].map(s => `<option value="${s}" ${t.base_status === s ? 'selected' : ''}>${esc(stText(s))}</option>`).join('')}</select></label><button class="btn ghost" id="as-sb" type="button">${esc(T('Set status', 'Αλλαγή κατάστασης'))}</button></div>
    <div class="form"><label>${esc(T('Hand over to', 'Παράδοση σε'))}<select id="as-to">${owners.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label><label>${esc(T('Due date', 'Προθεσμία'))}<input id="as-hd" type="date" value="${t.due_known ? esc(t.due_date) : ''}"></label><label>${esc(T('Note', 'Σημείωση'))}<input id="as-hn" size="26"></label><button class="btn" id="as-hb" type="button">${esc(T('Hand over', 'Παράδοση'))}</button></div>` : ''}
    <div id="as-derr"></div>`;
  }
  function queue(o) {
    if (o.club_queue == null) return `<div class="banner">${esc(T(o.queue_hidden_reason, 'Η ουρά περιορισμένων ανεβασμάτων είναι ορατή μόνο σε ρόλους της ομάδας (αθλητικός διευθυντής, αναλυτής).'))}</div>`;
    if (!o.club_queue.length) return `<div class="sub">${esc(T('No restricted uploads in the club queue.', 'Δεν υπάρχουν περιορισμένα ανεβάσματα στην ουρά της ομάδας.'))}</div>`;
    return `<table><thead><tr><th>${esc(T('Reference', 'Αναφορά'))}</th><th>${esc(T('Player', 'Παίκτης'))}</th><th>${esc(T('Why it is here', 'Γιατί βρίσκεται εδώ'))}</th><th>${esc(T('Can be attached to a task', 'Μπορεί να συνδεθεί σε εργασία'))}</th></tr></thead><tbody>${o.club_queue.map(u => `<tr><td>${esc(u.reference)}<div class="sub">${esc(u.id)}</div></td><td>${esc(u.player_id || '')}</td><td>${esc(RIGHTS()[u.rights.code] || trs(u.rights.reason))}</td><td>${u.rights.allowed ? esc(T('yes', 'ναι')) : esc(T('no', 'όχι'))}</td></tr>`).join('')}</tbody></table>`;
  }
  PY.register('assignments', 'Assignments', 65, 'Recruit', async () => {
    const o = await api('/assignments/overview'); if (!ui.id && o.tasks.length) ui.id = o.tasks[0].id; if (ui.id && !o.tasks.find(t => t.id === ui.id)) ui.id = o.tasks.length ? o.tasks[0].id : null;
    const clock = o.clock.as_of ? T('Clock: ', 'Ρολόι: ') + o.clock.as_of + (o.clock.source === 'latest_data' ? T(' (latest data time)', ' (τελευταία χρονική στιγμή δεδομένων)') : T(' (passed by caller)', ' (από τον καλούντα)')) : T('Clock: unknown, so overdue cannot be computed', 'Ρολόι: άγνωστο, άρα δεν υπολογίζεται καθυστέρηση');
    PY.shell('assignments', `${PY.head(T('Analyst Assignments', 'Αναθέσεις αναλυτών'), T('Assign a missing-film task and hand it over with an owner, due date and evidence. Restricted uploads stay in the club queue.', 'Αναθέστε εργασία για βίντεο που λείπει και παραδώστε την με υπεύθυνο, προθεσμία και τεκμήρια. Τα περιορισμένα ανεβάσματα μένουν στην ουρά της ομάδας.'))}
    <div class="row" style="gap:8px">${o.is_synthetic ? syn : ''}<span class="pill">${esc(clock)}</span>${o.tasks.length ? '' : `<span class="pill p-gold">${esc(T('Empty', 'Κενό'))}</span>`}</div>
    ${o.label ? `<div class="sub" style="margin:6px 0">${esc(T(o.label, 'Συνθετικό δείγμα: επινοημένες εργασίες και ανεβάσματα σε επινοημένους παίκτες, όχι πραγματική δουλειά'))}</div>` : ''}
    <div class="card"><h3>${esc(T('Workload per analyst', 'Φόρτος ανά αναλυτή'))}</h3>${workloadTable(o.workload, o.owners)}</div>
    <div class="card"><h3>${esc(T('Tasks', 'Εργασίες'))}</h3>${o.truncated ? `<div class="banner">${esc(T('Lists are capped: showing ' + o.tasks.length + ' of ' + o.total_tasks + ' tasks. Workload counts cover all tasks.', 'Οι λίστες έχουν όριο: εμφανίζονται ' + o.tasks.length + ' από ' + o.total_tasks + ' εργασίες. Οι αριθμοί φόρτου καλύπτουν όλες τις εργασίες.'))}</div>` : ''}<div class="form"><label>${esc(T('Show', 'Εμφάνιση'))}<select id="as-f"><option value="all">${esc(T('All', 'Όλες'))}</option>${o.statuses.map(s => `<option value="${s}" ${ui.filter === s ? 'selected' : ''}>${esc(stText(s))}</option>`).join('')}</select></label></div><div id="as-tasks">${taskTable(o)}</div></div>
    <div class="card" id="as-detail"><div class="sub">${esc(o.tasks.length ? T('Loading', 'Φόρτωση') : T('Select or create a task.', 'Επιλέξτε ή δημιουργήστε εργασία.'))}</div></div>
    ${o.can.write ? `<div class="card"><h3>${esc(T('New missing-film task', 'Νέα εργασία για βίντεο που λείπει'))}</h3><div class="form"><label>${esc(T('Player', 'Παίκτης'))}<select id="as-np">${o.players.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
      <label>${esc(T('Owner', 'Υπεύθυνος'))}<select id="as-no">${o.owners.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label><label>${esc(T('Due date (optional)', 'Προθεσμία (προαιρετική)'))}<input id="as-nd" type="date"></label><button class="btn" id="as-nb" type="button">${esc(T('Create', 'Δημιουργία'))}</button></div><div id="as-nerr"></div></div>
    <div class="card"><h3>${esc(T('Register an upload', 'Καταχώριση ανεβάσματος'))}</h3><div class="form"><label>${esc(T('Reference (text only, never opened)', 'Αναφορά (μόνο κείμενο, δεν ανοίγει ποτέ)'))}<input id="as-ur" size="30"></label>
      <label>${esc(T('Restricted?', 'Περιορισμένο;'))}<select id="as-ures"><option value="true">${esc(T('Yes, restricted', 'Ναι, περιορισμένο'))}</option><option value="false">${esc(T('No', 'Όχι'))}</option></select></label>
      <label>${esc(T('Rights source', 'Πηγή δικαιωμάτων'))}<select id="as-usrc"><option value="">${esc(T('none (unknown rights)', 'καμία (άγνωστα δικαιώματα)'))}</option>${(o.sources || []).map(s => `<option value="${esc(s.id)}">${esc(s.name)}${s.export_allowed ? '' : ' (' + esc(T('no sharing', 'χωρίς κοινοποίηση')) + ')'}</option>`).join('')}</select></label><button class="btn ghost" id="as-ub" type="button">${esc(T('Register', 'Καταχώριση'))}</button></div><div id="as-uerr"></div></div>` : ''}
    <div class="card"><h3>${esc(T('Club queue: restricted uploads', 'Ουρά ομάδας: περιορισμένα ανεβάσματα'))}</h3>${queue(o)}</div>
    <div class="rt-note"><b>${esc(T('What this does not show', 'Τι δεν δείχνει'))}</b><ul>${o.notes.map(n => `<li>${esc(trs(n))}</li>`).join('')}</ul></div>`);
    const loadDetail = async () => { if (!ui.id) return; try { const d = await api('/assignments/' + encodeURIComponent(ui.id)); $('#as-detail').innerHTML = detail(d, o); wireDetail(); } catch (e) { msg($('#as-detail'), e); } };
    const act = async (errSel, path, body) => { try { msg($(errSel), null); await api(path, body); await PY.render(); } catch (e) { msg($(errSel), e); } };
    function wireDetail() {
      const id = ui.id; const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = fn; };
      on('#as-ea', () => act('#as-derr', `/assignments/${encodeURIComponent(id)}/evidence`, { kind: $('#as-ek').value, ref_id: $('#as-er').value.trim() }));
      on('#as-sb', () => act('#as-derr', `/assignments/${encodeURIComponent(id)}/status`, { status: $('#as-s').value }));
      on('#as-hb', () => act('#as-derr', `/assignments/${encodeURIComponent(id)}/handover`, { to_owner: $('#as-to').value, due_date: $('#as-hd').value || null, note: $('#as-hn').value.trim() || null }));
    }
    const pick = (id) => { ui.id = id; PY.render(); };
    document.querySelectorAll('#as-tasks [data-id]').forEach(el => { el.onclick = (e) => { e.preventDefault(); pick(el.dataset.id); }; });
    $('#as-f').onchange = (e) => { ui.filter = e.target.value; PY.render(); };
    const nb = $('#as-nb'); if (nb) nb.onclick = () => act('#as-nerr', '/assignments', { kind: 'missing_film', player_id: $('#as-np').value, owner: $('#as-no').value, due_date: $('#as-nd').value || null });
    const ub = $('#as-ub'); if (ub) ub.onclick = () => act('#as-uerr', '/assignments/uploads', { reference: $('#as-ur').value.trim(), restricted: $('#as-ures').value === 'true', source_id: $('#as-usrc').value || null });
    loadDetail();
  });
})();
