// Tagged Playback (module 96, F16): playlists of tagged clips and whether each stored link may be opened, from grants a person typed in.
// Pythia never plays, embeds or checks video. Denied clips keep their permitted text (tag, match time, note) visible.
(function () {
  const { $, esc, api, msg, syn, dt } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  if (!document.getElementById('playback-css')) {
    const s = document.createElement('style'); s.id = 'playback-css';
    s.textContent = '.pb-item{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:8px 0}.pb-ok{border-left:4px solid #34d3b5}.pb-no{border-left:4px solid var(--gold)}.pb-chip{display:inline-block;border:1px solid var(--line);border-radius:10px;padding:1px 7px;margin:1px 4px 1px 0;font-size:11px}.pb-unk{color:var(--gold)}.pb-form label{display:block;margin:4px 0}.pb-form input,.pb-form select{max-width:100%}';
    document.head.appendChild(s);
  }
  const ui = { pl: null, opened: {} };
  const USE = { link: ['link', 'σύνδεσμος'], embed: ['embed', 'ενσωμάτωση'], clip: ['clip', 'κλιπ'], download: ['download', 'λήψη'] };
  const REASON = {
    allowed: ['Allowed: a grant of this type covers now and a link is stored.', 'Επιτρέπεται: υπάρχει άδεια αυτού του τύπου για τώρα και είναι αποθηκευμένος σύνδεσμος.'],
    source_unknown: ['Denied: no source is stated for this clip.', 'Απορρίπτεται: δεν δηλώνεται πηγή για αυτό το κλιπ.'],
    no_grant: ['Denied: no grant has been entered for this source.', 'Απορρίπτεται: δεν έχει καταχωριστεί άδεια για αυτή την πηγή.'],
    grant_type_missing: ['Denied: grants exist for this source, but not of this type.', 'Απορρίπτεται: υπάρχουν άδειες για την πηγή, αλλά όχι αυτού του τύπου.'],
    withdrawn: ['Denied: the latest grant of this type was withdrawn.', 'Απορρίπτεται: η τελευταία άδεια αυτού του τύπου ανακλήθηκε.'],
    start_unknown: ['Denied: the grant has no start date (unknown).', 'Απορρίπτεται: η άδεια δεν έχει ημερομηνία έναρξης (άγνωστη).'],
    expiry_unknown: ['Denied: the grant has no expiry date (unknown is not permission).', 'Απορρίπτεται: η άδεια δεν έχει ημερομηνία λήξης (το άγνωστο δεν είναι άδεια).'],
    not_started: ['Denied: the grant has not started yet.', 'Απορρίπτεται: η άδεια δεν έχει ξεκινήσει ακόμη.'],
    expired: ['Denied: the grant has expired.', 'Απορρίπτεται: η άδεια έχει λήξει.'],
    no_stored_link: ['Denied: no link is stored for this clip.', 'Απορρίπτεται: δεν υπάρχει αποθηκευμένος σύνδεσμος για αυτό το κλιπ.'],
    invalid_use: ['Denied: unknown use.', 'Απορρίπτεται: άγνωστη χρήση.'],
  };
  const OFFSET = { offset_unknown: ['No opening offset recorded.', 'Δεν έχει καταγραφεί σημείο έναρξης.'], length_unknown: ['Clip length unknown: no offset offered.', 'Άγνωστη διάρκεια κλιπ: δεν προσφέρεται σημείο έναρξης.'], offset_out_of_bounds: ['The offset is beyond the clip length: not offered.', 'Το σημείο έναρξης είναι πέρα από τη διάρκεια του κλιπ: δεν προσφέρεται.'], offset_invalid: ['Offset is not valid.', 'Μη έγκυρο σημείο έναρξης.'], length_invalid: ['Clip length is not valid.', 'Μη έγκυρη διάρκεια κλιπ.'], playback_denied: ['No offset, playback is denied.', 'Κανένα σημείο έναρξης, η αναπαραγωγή απορρίπτεται.'] };
  const TIME = { minute_unknown: ['Match time unknown', 'Άγνωστος χρόνος αγώνα'], half_invalid: ['Half not valid', 'Μη έγκυρο ημίχρονο'], minute_out_of_bounds: ['Minute out of bounds', 'Λεπτό εκτός ορίων'], beyond_90: ['Beyond 90 minutes: not placed in a half', 'Πέρα από τα 90 λεπτά: δεν τοποθετείται σε ημίχρονο'] };
  const NOT_SHOWN_EL = [
    'Το Pythia δεν παίζει, δεν ενσωματώνει, δεν κατεβάζει και δεν ελέγχει βίντεο. Αποφασίζει από άδειες που πληκτρολόγησε άνθρωπος και επιστρέφει τον αποθηκευμένο σύνδεσμο μόνο όταν η απόφαση είναι επιτρέπεται. Ο σύνδεσμος μπορεί να είναι παλιός ή να οδηγεί αλλού.',
    'Καμία άδεια δεν θεωρείται δεδομένη. Μια ετικέτα άδειας ή η σήμανση εξαγωγής στο Μητρώο Δικαιωμάτων εμφανίζεται μόνο ως πλαίσιο και δεν είναι άδεια. Άδεια ενός τύπου (σύνδεσμος, ενσωμάτωση, κλιπ, λήψη) δεν συνεπάγεται άλλον.',
    'Άγνωστη λήξη, άγνωστη έναρξη ή απουσία άδειας δεν είναι άδεια: η αναπαραγωγή απορρίπτεται και εμφανίζεται ο λόγος.',
    'Μια ημερομηνία λήξης χωρίς ώρα ισχύει μέχρι το τέλος εκείνης της ημέρας (UTC). Η απόφαση χρησιμοποιεί το ρολόι τη στιγμή που ανοίγετε το κλιπ.',
    'Όταν η αναπαραγωγή απορρίπτεται, το επιτρεπτό κείμενο παραμένει ορατό: η ετικέτα, ο χρόνος αγώνα ως λεπτό μέσα στο ημίχρονο και η σημείωση. Αυτό το κείμενο είναι η δική σας επισήμανση της ομάδας, όχι αδειοδοτημένη τροφοδοσία.',
    'Ο χρόνος αγώνα είναι το ημίχρονο και το λεπτό μέσα σε αυτό (π.χ. δεύτερο ημίχρονο, 22ο λεπτό). Το 45ο λεπτό διαβάζεται ως πρώτο ημίχρονο· λεπτό πέρα από το 90 δεν τοποθετείται σε ημίχρονο.',
    'Το σημείο έναρξης προσφέρεται μόνο όταν βρίσκεται μέσα στη διάρκεια του κλιπ. Με άγνωστη διάρκεια δεν προσφέρεται σημείο έναρξης.',
    'Την πηγή ενός κλιπ τη δηλώνει άνθρωπος. Ο κατάλογος κλιπ δεν καταγράφει πηγή.',
    'Άδειες, λίστες, στοιχεία λιστών και ανοίγματα δεν αλλάζουν ούτε διαγράφονται. Μεταγενέστερη άδεια για την ίδια πηγή και τύπο αντικαθιστά την προηγούμενη στην απόφαση· το ιστορικό μένει.',
    'Παίκτης που έχει σημανθεί ως ανήλικος εμφανίζεται μόνο με αρχικά και το ελεύθερο κείμενο των στοιχείων του αποκρύπτεται, εκτός αν ο ρόλος σας βλέπει ανηλίκους. Χωρίς player.view (admin) δεν εμφανίζονται ονόματα, ετικέτες, σημειώσεις ή σύνδεσμοι, μόνο καταστάσεις και αριθμοί.',
  ];
  const L = (m, k) => { const e = m[k]; return e ? T(e[0], e[1]) : k; };
  const unk = (en, el) => `<span class="pb-unk">${esc(T(en, el))}</span>`;
  const date = (v) => (v ? esc(v) : unk('unknown', 'άγνωστο'));
  const user = (id) => esc(id === 'system' ? T('system', 'σύστημα') : PY.userName(id));
  function timeLabel(t, reason) { return t ? esc(T(`${t.half === 1 ? 'First' : 'Second'} half, minute ${t.minute_in_half}`, `${t.half === 1 ? 'Πρώτο' : 'Δεύτερο'} ημίχρονο, ${t.minute_in_half}ο λεπτό`)) : unk(...(TIME[reason] || ['Match time unknown', 'Άγνωστος χρόνος αγώνα'])); }
  // The same film status as Scouting, the Decision Pack and Clip Tagger (lib/filmstatus.js). A grant never makes a reserved or synthetic address playable.
  const FILM = { metadata_only: ['Metadata only', 'Μόνο μεταδεδομένα'], demonstration_placeholder: ['Demonstration placeholder', 'Δείγμα επίδειξης'], unverified_link: ['Unverified link', 'Μη επαληθευμένος σύνδεσμος'], playable_authorized: ['Playable, authorized', 'Αναπαραγώγιμο με άδεια'], unavailable: ['Unavailable', 'Μη διαθέσιμο'] };
  const filmName = (k) => (FILM[k] ? T(FILM[k][0], FILM[k][1]) : T('unknown status', 'άγνωστη κατάσταση'));
  function item(it, canOpen) {
    const d = it.decision, ok = d.allow, o = ui.opened[it.id];
    const g = d.grant ? `${esc(L(USE, d.grant.grant_type))}: ${date(d.grant.valid_from)} → ${date(d.grant.expires_at)}` : '';
    return `<div class="pb-item ${ok ? 'pb-ok' : 'pb-no'}"><div class="row" style="gap:8px;justify-content:space-between"><div><b>#${it.seq}</b> <span class="pb-chip">${esc(L(USE, it.use))}</span> ${it.source_label ? `<span class="pb-chip">${esc(it.source_label)}</span>` : unk('source not stated', 'πηγή μη δηλωμένη')} ${it.is_synthetic ? syn : ''}</div>
      <div><span class="pill">${esc(ok ? T('allowed', 'επιτρέπεται') : T('denied', 'απορρίπτεται'))}</span> <span class="pb-chip">${esc(d.reason)}</span> <span class="pill ${it.playable ? 'p-green' : 'p-gold'}">${esc(filmName(it.film_status))}</span></div></div>
      <div class="sub" style="margin-top:4px">${esc(L(REASON, d.reason))}${g ? ' · ' + g : ''}</div>
      <div style="margin-top:6px"><b>${esc(T('Permitted text', 'Επιτρεπτό κείμενο'))}</b>${it.text_withheld ? ` <span class="sub">${esc(T('(tag and note withheld for your role)', '(η ετικέτα και η σημείωση αποκρύπτονται για τον ρόλο σας)'))}</span>` : ''}:
        ${it.text.tag ? `<span class="pb-chip">${esc(it.text.tag)}</span>` : ''} ${timeLabel(it.text.match_time, it.text.match_time_reason)}${it.second_half ? ` <span class="pb-chip">${esc(T('second half', 'δεύτερο ημίχρονο'))}</span>` : ''}${it.text.note ? `<div>${esc(it.text.note)}</div>` : ''}</div>
      <div class="sub" style="margin-top:4px">${esc(T('Opens at', 'Άνοιγμα στο'))}: ${it.open_at.ok ? `<b>${esc(it.open_at.label)}</b> ${esc(T('of', 'από'))} ${esc(String(it.open_at.length_s))} s` : esc(L(OFFSET, it.open_at.reason))}</div>
      ${canOpen ? `<div class="row" style="margin-top:6px"><button class="btn pb-open" data-id="${esc(it.id)}">${esc(T('Request link', 'Αίτημα συνδέσμου'))}</button></div>` : ''}
      ${o ? `<div class="banner">${o.allow ? `${esc(T('Stored link', 'Αποθηκευμένος σύνδεσμος'))}: <code>${esc(o.link)}</code> <span class="sub">${esc(T('Not opened or checked by Pythia.', 'Δεν ανοίγεται ούτε ελέγχεται από το Pythia.'))}</span>` : esc(L(REASON, o.reason))}</div>` : ''}</div>`;
  }
  function grantsCard(o) {
    return `<div class="card"><h3>${esc(T('Grants entered by people', 'Άδειες που καταχώρισαν άνθρωποι'))} <span class="pill">${o.grants.length}</span></h3>
      <div class="sub">${esc(T('Nothing is assumed: a source with no grant here has no playback. The newest record for a source and type is the one that counts.', 'Τίποτα δεν θεωρείται δεδομένο: πηγή χωρίς άδεια εδώ δεν έχει αναπαραγωγή. Μετράει η νεότερη εγγραφή για πηγή και τύπο.'))}</div>
      ${o.grants.length ? `<table><thead><tr><th>${esc(T('Source', 'Πηγή'))}</th><th>${esc(T('Type', 'Τύπος'))}</th><th>${esc(T('Status', 'Κατάσταση'))}</th><th>${esc(T('From', 'Από'))}</th><th>${esc(T('Expires', 'Λήγει'))}</th><th>${esc(T('Entered', 'Καταχωρίστηκε'))}</th></tr></thead><tbody>
      ${o.grants.map(g => `<tr><td>${esc(g.source_label)} ${g.is_synthetic ? syn : ''}${g.rights_register ? `<div class="sub">${esc(T('Rights Register', 'Μητρώο Δικαιωμάτων'))}: ${esc(g.rights_register.licence_type)}${g.rights_register.renewal_date ? ' · ' + esc(g.rights_register.renewal_date) : ''} (${esc(T('context, not a grant', 'πλαίσιο, όχι άδεια'))})</div>` : ''}</td><td>${esc(L(USE, g.grant_type))}</td><td>${esc(g.status === 'granted' ? T('granted', 'χορηγήθηκε') : T('withdrawn', 'ανακλήθηκε'))}</td><td>${date(g.valid_from)}</td><td>${date(g.expires_at)}</td><td>${user(g.recorded_by)}<div class="sub">${esc(dt(g.recorded_at))}</div></td></tr>`).join('')}</tbody></table>` : `<div class="banner">${esc(T('No grants entered.', 'Δεν έχουν καταχωριστεί άδειες.'))}</div>`}</div>`;
  }
  function forms(o, cur) {
    if (!o.can_write) return '';
    const srcOpt = `<option value="">${esc(T('Typed label below', 'Ετικέτα που πληκτρολογείται παρακάτω'))}</option>` + o.sources.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
    const useOpt = o.grant_types.map(t => `<option value="${t}">${esc(L(USE, t))}</option>`).join('');
    return `<div class="card pb-form"><h3>${esc(T('Enter a grant', 'Καταχώριση άδειας'))}</h3><div class="sub">${esc(T('Type what the source actually allows. Leave a date empty only if it is unknown: playback then stays denied.', 'Πληκτρολογήστε ό,τι επιτρέπει πραγματικά η πηγή. Αφήστε ημερομηνία κενή μόνο αν είναι άγνωστη: η αναπαραγωγή τότε παραμένει απορριφθείσα.'))}</div>
      <label>${esc(T('Source (Rights Register)', 'Πηγή (Μητρώο Δικαιωμάτων)'))} <select id="pb-gs">${srcOpt}</select></label><label>${esc(T('or source label', 'ή ετικέτα πηγής'))} <input id="pb-gl" maxlength="120"></label>
      <label>${esc(T('Grant type', 'Τύπος άδειας'))} <select id="pb-gt">${useOpt}</select></label><label>${esc(T('Status', 'Κατάσταση'))} <select id="pb-gst"><option value="granted">${esc(T('granted', 'χορηγήθηκε'))}</option><option value="withdrawn">${esc(T('withdrawn', 'ανακλήθηκε'))}</option></select></label>
      <label>${esc(T('Valid from', 'Ισχύει από'))} <input id="pb-gf" type="date"></label><label>${esc(T('Expires (end of day, UTC)', 'Λήγει (τέλος ημέρας, UTC)'))} <input id="pb-ge" type="date"></label>
      <label>${esc(T('Where this was stated (note)', 'Πού δηλώθηκε (σημείωση)'))} <input id="pb-gn" maxlength="500"></label><div class="row"><button class="btn" id="pb-gsave">${esc(T('Save grant', 'Αποθήκευση άδειας'))}</button></div><div id="pb-e1"></div></div>
      <div class="card pb-form"><h3>${esc(T('New playlist', 'Νέα λίστα'))}</h3><label>${esc(T('Title', 'Τίτλος'))} <input id="pb-pt" maxlength="120"></label>
      <label>${esc(T('Player', 'Παίκτης'))} <select id="pb-pp">${o.players.map(p => `<option value="${esc(p.id)}">${esc(p.name || p.id)}</option>`).join('')}</select></label><div class="row"><button class="btn" id="pb-psave">${esc(T('Make playlist', 'Δημιουργία λίστας'))}</button></div><div id="pb-e2"></div></div>
      ${cur ? `<div class="card pb-form"><h3>${esc(T('Add a clip to this playlist', 'Προσθήκη κλιπ σε αυτή τη λίστα'))}</h3>
      <label>${esc(T('Clip', 'Κλιπ'))} <select id="pb-ic">${o.clips.map(c => `<option value="${esc(c.clip_ref)}">${esc(c.clip_ref)} · ${esc(c.tag || '')}${c.minute != null ? ' · ' + c.minute + "'" : ''}</option>`).join('')}</select></label>
      <label>${esc(T('Use wanted', 'Χρήση'))} <select id="pb-iu">${useOpt}</select></label><label>${esc(T('Source (Rights Register)', 'Πηγή (Μητρώο Δικαιωμάτων)'))} <select id="pb-is">${srcOpt}</select></label><label>${esc(T('or source label', 'ή ετικέτα πηγής'))} <input id="pb-il" maxlength="120"></label>
      <label>${esc(T('Stored link (optional)', 'Αποθηκευμένος σύνδεσμος (προαιρετικό)'))} <input id="pb-iurl" maxlength="500"></label>
      <label>${esc(T('Half (1 or 2)', 'Ημίχρονο (1 ή 2)'))} <input id="pb-ih" type="number" min="1" max="2"></label><label>${esc(T('Minute within the half', 'Λεπτό μέσα στο ημίχρονο'))} <input id="pb-im" type="number" min="0" max="60"></label>
      <label>${esc(T('Open at (seconds into the clip)', 'Άνοιγμα στο (δευτερόλεπτα μέσα στο κλιπ)'))} <input id="pb-io" type="number" min="0" step="0.5"></label><label>${esc(T('Clip length (seconds, if not in the index)', 'Διάρκεια κλιπ (δευτ., αν λείπει από τον κατάλογο)'))} <input id="pb-il2" type="number" min="1" step="0.5"></label>
      <label>${esc(T('Note', 'Σημείωση'))} <input id="pb-in" maxlength="500"></label><div class="row"><button class="btn" id="pb-isave">${esc(T('Add clip', 'Προσθήκη κλιπ'))}</button></div><div id="pb-e3"></div></div>` : ''}`;
  }
  const num = (id) => { const v = $(id).value; return v === '' ? null : Number(v); };
  PY.register('playback', 'Tagged Playback', 72, 'Evidence', async () => {
    const o = await api('/playback'), sel = o.playlists.find(p => p.id === ui.pl) || o.playlists[0] || null, cur = sel ? await api('/playback/playlists/' + encodeURIComponent(sel.id)) : null;
    const s = cur ? cur.summary : null;
    PY.shell('playback', `${PY.head(T('Tagged Playback', 'Επισημασμένη Αναπαραγωγή'), T('Open a timed action from a tagged clip only where a grant you entered covers it. Where playback is denied, the tag, match time and note stay visible.', 'Ανοίξτε μια χρονισμένη ενέργεια από επισημασμένο κλιπ μόνο όπου την καλύπτει άδεια που καταχωρίσατε. Όπου η αναπαραγωγή απορρίπτεται, η ετικέτα, ο χρόνος αγώνα και η σημείωση παραμένουν ορατά.'))}
    <div class="rt-wrap">${o.is_synthetic ? `<div class="row" style="gap:8px">${syn}</div><div class="banner">${esc(T('Synthetic sample: invented players, sources, grants and dates, not real rights.', 'Συνθετικό δείγμα: επινοημένοι παίκτες, πηγές, άδειες και ημερομηνίες, όχι πραγματικά δικαιώματα.'))}</div>` : ''}
      <div class="banner">${esc(T('Pythia never plays, fetches or checks video. It only decides and shows the link you stored.', 'Το Pythia δεν παίζει, δεν κατεβάζει και δεν ελέγχει βίντεο. Μόνο αποφασίζει και δείχνει τον σύνδεσμο που αποθηκεύσατε.'))}</div>
      ${o.empty ? `<div class="banner">${esc(T('No grant and no playlist has been entered in this workspace. Grants are typed in per source and are never assumed; nothing is invented to fill the gap.', 'Δεν έχει καταχωριστεί άδεια ή λίστα σε αυτόν τον χώρο εργασίας. Οι άδειες πληκτρολογούνται ανά πηγή και δεν θεωρούνται δεδομένες· τίποτα δεν επινοείται.'))}</div>` : ''}
      ${o.playlists.length ? `<div class="card"><h3>${esc(T('Playlists', 'Λίστες'))} <span class="pill">${o.total}</span></h3><table><thead><tr><th>${esc(T('Playlist', 'Λίστα'))}</th><th>${esc(T('Player', 'Παίκτης'))}</th><th>${esc(T('Clips', 'Κλιπ'))}</th><th>${esc(T('Allowed', 'Επιτρέπονται'))}</th><th>${esc(T('Denied', 'Απορρίπτονται'))}</th></tr></thead><tbody>
        ${o.playlists.map(p => `<tr class="pb-pick" data-id="${esc(p.id)}" style="cursor:pointer;${sel && p.id === sel.id ? 'background:rgba(52,211,181,.1)' : ''}"><td>${esc(p.title || T('(title withheld)', '(τίτλος κρυφός)'))} ${p.is_synthetic ? syn : ''}</td><td>${esc(p.player ? (p.player.name || (p.player.name_hidden ? T('name hidden', 'όνομα κρυφό') : p.player.id)) : '')}</td><td>${p.summary.items}</td><td>${p.summary.allowed}</td><td>${p.summary.denied}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${cur ? `<div class="card"><h3>${esc(cur.title || T('Playlist', 'Λίστα'))}</h3><div class="sub">${esc(T(`${s.allowed} allowed, ${s.denied} denied of ${s.items}. Decided at ${dt(cur.decided_at)}.`, `${s.allowed} επιτρέπονται, ${s.denied} απορρίπτονται από ${s.items}. Απόφαση στις ${dt(cur.decided_at)}.`))}</div>
        <div style="margin-top:6px">${Object.entries(s.by_reason).map(([k, n]) => `<span class="pb-chip">${esc(k)}: ${n}</span>`).join('')}</div>${cur.items.length ? cur.items.map(i => item(i, o.can_open)).join('') : `<div class="banner">${esc(T('No clips in this playlist yet.', 'Δεν υπάρχουν κλιπ σε αυτή τη λίστα ακόμη.'))}</div>`}</div>` : ''}
      ${grantsCard(o)}${forms(o, cur)}
      <div class="rt-note"><b>${esc(T('What this does not show', 'Τι δεν δείχνει'))}</b><ul>${o.not_shown.map((x, i) => `<li>${esc(T(x, NOT_SHOWN_EL[i] || x))}</li>`).join('')}</ul></div></div>`);
    document.querySelectorAll('.pb-pick').forEach(r => { r.onclick = () => { ui.pl = r.dataset.id; ui.opened = {}; PY.render(); }; });
    document.querySelectorAll('.pb-open').forEach(b => { b.onclick = async () => { try { ui.opened[b.dataset.id] = await api('/playback/items/' + encodeURIComponent(b.dataset.id) + '/open', {}); PY.render(); } catch (e) { alert(e.message); } }; });
    if ($('#pb-gsave')) $('#pb-gsave').onclick = async () => { try { await api('/playback/grants', { source_id: $('#pb-gs').value || undefined, source_label: $('#pb-gl').value, grant_type: $('#pb-gt').value, status: $('#pb-gst').value, valid_from: $('#pb-gf').value || null, expires_at: $('#pb-ge').value || null, evidence_note: $('#pb-gn').value }); PY.render(); } catch (e) { msg($('#pb-e1'), e); } };
    if ($('#pb-psave')) $('#pb-psave').onclick = async () => { try { const r = await api('/playback/playlists', { title: $('#pb-pt').value, player_id: $('#pb-pp').value }); ui.pl = r.id; PY.render(); } catch (e) { msg($('#pb-e2'), e); } };
    if ($('#pb-isave')) $('#pb-isave').onclick = async () => { try { await api('/playback/playlists/' + encodeURIComponent(cur.id) + '/items', { clip_ref: $('#pb-ic').value, use: $('#pb-iu').value, source_id: $('#pb-is').value || undefined, source_label: $('#pb-il').value, clip_url: $('#pb-iurl').value, half: num('#pb-ih'), minute_in_half: num('#pb-im'), offset_s: num('#pb-io'), clip_length_s: num('#pb-il2'), note: $('#pb-in').value }); PY.render(); } catch (e) { msg($('#pb-e3'), e); } };
  });
})();
