// Video verdict panel for the Scouting page (mounted through PY.mountVerdict). A verdict names a clip tied to the player, with fixture and
// timestamp where known. With no linked clip the panel offers "request film", which creates a missing-film task in the Assignments queue.
(function () {
  const { esc, api, msg, syn, $ } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const VERDICT = (v) => ({ pass: T('pass', 'ναι'), watch: T('watch', 'παρακολούθηση'), reject: T('reject', 'όχι') }[v] || v);
  const ST = (s) => ({ open: T('open', 'ανοιχτή'), in_progress: T('in progress', 'σε εξέλιξη'), handed_over: T('handed over', 'παραδόθηκε'), done: T('done', 'ολοκληρώθηκε') }[s] || s);
  const ROLE = (r) => ({ sporting_director: T('Sporting Director', 'Αθλητικός Διευθυντής'), analyst: T('Analyst', 'Αναλυτής'), scout: T('Scout', 'Σκάουτ'), head_coach: T('Head Coach', 'Προπονητής'), admin: T('Admin', 'Διαχειριστής') }[r] || null);
  const who = (id, name, role) => { const n = PY.userName(id); return esc(n && n !== id ? n : (name || ROLE(role) || id)); };
  const unknown = () => esc(T('unknown', 'άγνωστο'));
  // ONE film status (lib/filmstatus.js), the same words as the Decision Pack and Tagged Playback. A stored link is never shown here: only a playable_authorized clip
  // offers a button, and the open route of Tagged Playback re-decides at that moment and returns the link only when a current grant allows it.
  const FILM = { metadata_only: ['Metadata only', 'Μόνο μεταδεδομένα', 'p-gold'], demonstration_placeholder: ['Demonstration placeholder', 'Δείγμα επίδειξης', 'p-red'], unverified_link: ['Unverified link', 'Μη επαληθευμένος σύνδεσμος', 'p-gold'], playable_authorized: ['Playable, authorized', 'Αναπαραγώγιμο με άδεια', 'p-green'], unavailable: ['Unavailable', 'Μη διαθέσιμο', 'p-red'] };
  const FILM_HELP = { metadata_only: ['no link is stored', 'δεν υπάρχει αποθηκευμένος σύνδεσμος'], demonstration_placeholder: ['the stored address is reserved or synthetic and never resolves', 'η αποθηκευμένη διεύθυνση είναι δεσμευμένη ή συνθετική και δεν λειτουργεί ποτέ'], unverified_link: ['no current grant allows opening it', 'καμία ισχύουσα άδεια δεν επιτρέπει το άνοιγμα'], playable_authorized: ['a current grant allows it', 'ισχύουσα άδεια το επιτρέπει'], unavailable: ['no clip on record', 'δεν υπάρχει κλιπ'] };
  const filmName = (k) => (FILM[k] ? T(FILM[k][0], FILM[k][1]) : T('unknown status', 'άγνωστη κατάσταση'));
  const filmPill = (k) => { const f = FILM[k]; return f ? `<span class="pill ${f[2]}" title="${esc(T(...FILM_HELP[k]))}">${esc(T(f[0], f[1]))}</span>` : ''; };
  // One line describing the exact moment: fixture and minute where the clip index knows them, unknown otherwise (never zero).
  const moment = (c) => `${esc(T('fixture', 'αγώνας'))} ${c.fixture ? esc(c.fixture) : unknown()} · ${esc(T('minute', 'λεπτό'))} ${c.minute == null ? unknown() : esc(c.minute)}${c.tag ? ' · ' + esc(c.tag) : ''} ${filmPill(c.film_status)}`;
  const link = (c) => (c.film_status === 'playable_authorized' && c.playback_item_id ? ` <button class="btn ghost vopen" data-id="${esc(c.playback_item_id)}">${esc(T('Open at saved time', 'Άνοιγμα στη σημειωμένη στιγμή'))}</button>` : '');

  PY.mountVerdict = async (el, pid) => {
    if (!el) return;
    let data, vs;
    try { [data, vs] = await Promise.all([api(`/players/${pid}/clips`), api(`/players/${pid}/verdicts`).catch(() => [])]); } catch (e) { return msg(el, e); }
    const clips = data.clips, reqs = data.film_requests || [], canAct = data.can_request !== false;
    const options = clips.map(c => `<option value="${esc(c.clip_ref)}">${esc(c.clip_ref)} (${esc(T('fixture', 'αγώνας'))} ${c.fixture ? esc(c.fixture) : unknown()}, ${esc(T('minute', 'λεπτό'))} ${c.minute == null ? unknown() : esc(c.minute)}; ${esc(filmName(c.film_status))})</option>`).join('');
    const picker = clips.length
      ? `<div class="form"><label>${esc(T('Clip of this player', 'Κλιπ αυτού του παίκτη'))}<select id="vc">${options}</select></label><label>${esc(T('Verdict', 'Κρίση'))}<select id="vv">${['pass', 'watch', 'reject'].map(v => `<option value="${v}">${esc(VERDICT(v))}</option>`).join('')}</select></label><button class="btn ghost" id="vb" ${canAct ? '' : 'disabled'}>${esc(T('Save', 'Αποθήκευση'))}</button></div>
         <div class="sub" id="vm"></div>`
      : `<div class="banner">${esc(T('No clip is linked to this player, so no verdict can be saved. Request film instead.', 'Κανένα κλιπ δεν είναι συνδεδεμένο με αυτόν τον παίκτη, άρα δεν μπορεί να αποθηκευτεί κρίση. Ζητήστε βίντεο.'))}</div>`;
    const request = `<div style="margin-top:8px">${reqs.length ? '' : `<button class="btn ghost" id="vr" ${canAct ? '' : 'disabled'}>${esc(T('Request film', 'Αίτημα βίντεο'))}</button> <span class="sub">${esc(T('Creates a missing-film task in Assignments, owned by you, due date unknown.', 'Δημιουργεί εργασία ελλείποντος βίντεο στις Αναθέσεις, με υπεύθυνο εσάς και άγνωστη προθεσμία.'))}</span>`}
      ${reqs.map(r => `<p class="sub"><span class="pill p-gold">${esc(T('Film requested', 'Ζητήθηκε βίντεο'))}</span> ${esc(ST(r.status))}${r.status === 'done' ? ' (' + esc(r.completion_kind === 'film_supplied' ? T('film supplied', 'παραδόθηκε βίντεο') : r.completion_kind === 'ended_without_footage' ? T('search ended without footage', 'η αναζήτηση έληξε χωρίς υλικό') : T('completion type not recorded', 'ο τύπος ολοκλήρωσης δεν καταγράφηκε')) + (r.completion_reason ? ': ' + esc(r.completion_reason) : '') + ')' : ''} · ${esc(T('owner', 'υπεύθυνος'))}: ${who(r.owner, r.owner_name, r.owner_role)} · ${esc(T('due', 'προθεσμία'))}: ${r.due_known ? esc(r.due_date) : unknown()} · <a href="#/assignments/${encodeURIComponent(r.id)}">${esc(T('open in Assignments', 'άνοιγμα στις Αναθέσεις'))}</a>${r.status === 'done' && clips.filter(c => c.playable).length === 0 ? `<br><b data-film-result="none">${esc(T('Result: the request is done but there is no playable, authorized film for this player.', 'Αποτέλεσμα: το αίτημα έκλεισε αλλά δεν υπάρχει αναπαραγώγιμο βίντεο με άδεια για τον παίκτη.'))}</b> ${esc(T('Next: request film again, or ask for a grant in Tagged Playback.', 'Επόμενο: ζητήστε ξανά βίντεο ή ζητήστε άδεια στο Tagged Playback.'))}` : ''}</p>`).join('')}</div>`;
    const nPlay = clips.filter(c => c.playable).length;
    const summary = `<p class="sub">${esc(T('Film status', 'Κατάσταση βίντεο'))}: <b>${nPlay}</b> ${esc(T('playable and authorized of', 'αναπαραγώγιμα με άδεια από'))} <b>${clips.length}</b> ${esc(T('clips on record', 'κλιπ στα αρχεία'))}${nPlay === 0 ? ` · ${esc(T('none is playable footage the club may open: request film, or ask for a grant in Tagged Playback.', 'κανένα δεν είναι αναπαραγώγιμο υλικό που μπορεί να ανοίξει η ομάδα: ζητήστε βίντεο ή άδεια στο Tagged Playback.'))}` : ''}</p>`;
    const past = vs.map(v => `<p class="sub">${esc(v.clip_ref)}: <b>${esc(VERDICT(v.verdict))}</b> · ${who(v.scout_id, v.scout_name, v.scout_role)}${v.clip ? ` · ${moment(v.clip)}${link(v.clip)}` : ` · <span class="pill p-red">${esc(T('clip not tied to this player', 'το κλιπ δεν συνδέεται με αυτόν τον παίκτη'))}</span>`}${v.clip && v.clip.is_synthetic ? ' ' + syn : ''}</p>`).join('');
    el.innerHTML = `${summary}${picker}${request}<div id="e3"></div>${past}`;
    const openers = (root) => root.querySelectorAll('.vopen').forEach(b => { b.onclick = async () => { try { const r = await api('/playback/items/' + encodeURIComponent(b.dataset.id) + '/open', {}); if (!r.allow || !r.playable || !/^https?:\/\//i.test(r.link || '')) { msg($('#e3'), new Error(r.allow ? r.note : r.detail)); return; } window.open(r.link + (r.open_at && r.open_at.ok ? '#t=' + Math.floor(r.open_at.open_at_s) : ''), '_blank', 'noopener,noreferrer'); } catch (e) { msg($('#e3'), e); } }; });
    openers(el);
    const sel = $('#vc'), show = () => { const c = clips.find(x => x.clip_ref === sel.value); $('#vm').innerHTML = c ? moment(c) + link(c) + (c.is_synthetic ? ' ' + syn : '') : ''; };
    if (sel) { sel.onchange = () => { show(); openers(el); }; show(); openers(el); }
    if ($('#vb')) $('#vb').onclick = async () => { try { await api(`/players/${pid}/verdicts`, { clip_ref: sel.value, verdict: $('#vv').value }); PY.render(); } catch (e) { msg($('#e3'), e); } };
    if ($('#vr')) $('#vr').onclick = async () => { try { await api(`/players/${pid}/film-request`, {}); PY.render(); } catch (e) { msg($('#e3'), e); } };
  };
})();
