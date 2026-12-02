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
  const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
  // One line describing the exact moment: fixture and minute where the clip index knows them, unknown otherwise (never zero).
  const moment = (c) => `${esc(T('fixture', 'αγώνας'))} ${c.fixture ? esc(c.fixture) : unknown()} · ${esc(T('minute', 'λεπτό'))} ${c.minute == null ? unknown() : esc(c.minute)}${c.tag ? ' · ' + esc(c.tag) : ''}`;
  const link = (c) => { const u = safeUrl(c.url); return u ? ` <a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(T('open clip', 'άνοιγμα κλιπ'))}</a>` : ''; };

  PY.mountVerdict = async (el, pid) => {
    if (!el) return;
    let data, vs;
    try { [data, vs] = await Promise.all([api(`/players/${pid}/clips`), api(`/players/${pid}/verdicts`).catch(() => [])]); } catch (e) { return msg(el, e); }
    const clips = data.clips, reqs = data.film_requests || [], canAct = data.can_request !== false;
    const options = clips.map(c => `<option value="${esc(c.clip_ref)}">${esc(c.clip_ref)} (${esc(T('fixture', 'αγώνας'))} ${c.fixture ? esc(c.fixture) : unknown()}, ${esc(T('minute', 'λεπτό'))} ${c.minute == null ? unknown() : esc(c.minute)})</option>`).join('');
    const picker = clips.length
      ? `<div class="form"><label>${esc(T('Clip of this player', 'Κλιπ αυτού του παίκτη'))}<select id="vc">${options}</select></label><label>${esc(T('Verdict', 'Κρίση'))}<select id="vv">${['pass', 'watch', 'reject'].map(v => `<option value="${v}">${esc(VERDICT(v))}</option>`).join('')}</select></label><button class="btn ghost" id="vb" ${canAct ? '' : 'disabled'}>${esc(T('Save', 'Αποθήκευση'))}</button></div>
         <div class="sub" id="vm"></div>`
      : `<div class="banner">${esc(T('No clip is linked to this player, so no verdict can be saved. Request film instead.', 'Κανένα κλιπ δεν είναι συνδεδεμένο με αυτόν τον παίκτη, άρα δεν μπορεί να αποθηκευτεί κρίση. Ζητήστε βίντεο.'))}</div>`;
    const request = `<div style="margin-top:8px">${reqs.length ? '' : `<button class="btn ghost" id="vr" ${canAct ? '' : 'disabled'}>${esc(T('Request film', 'Αίτημα βίντεο'))}</button> <span class="sub">${esc(T('Creates a missing-film task in Assignments, owned by you, due date unknown.', 'Δημιουργεί εργασία ελλείποντος βίντεο στις Αναθέσεις, με υπεύθυνο εσάς και άγνωστη προθεσμία.'))}</span>`}
      ${reqs.map(r => `<p class="sub"><span class="pill p-gold">${esc(T('Film requested', 'Ζητήθηκε βίντεο'))}</span> ${esc(ST(r.status))} · ${esc(T('owner', 'υπεύθυνος'))}: ${who(r.owner, r.owner_name, r.owner_role)} · ${esc(T('due', 'προθεσμία'))}: ${r.due_known ? esc(r.due_date) : unknown()} · <a href="#/assignments">${esc(T('open in Assignments', 'άνοιγμα στις Αναθέσεις'))}</a></p>`).join('')}</div>`;
    const past = vs.map(v => `<p class="sub">${esc(v.clip_ref)}: <b>${esc(VERDICT(v.verdict))}</b> · ${who(v.scout_id, v.scout_name, v.scout_role)}${v.clip ? ` · ${moment(v.clip)}${link(v.clip)}` : ` · <span class="pill p-red">${esc(T('clip not tied to this player', 'το κλιπ δεν συνδέεται με αυτόν τον παίκτη'))}</span>`}${v.clip && v.clip.is_synthetic ? ' ' + syn : ''}</p>`).join('');
    el.innerHTML = `${picker}${request}<div id="e3"></div>${past}`;
    const sel = $('#vc'), show = () => { const c = clips.find(x => x.clip_ref === sel.value); $('#vm').innerHTML = c ? moment(c) + link(c) + (c.is_synthetic ? ' ' + syn : '') : ''; };
    if (sel) { sel.onchange = show; show(); }
    if ($('#vb')) $('#vb').onclick = async () => { try { await api(`/players/${pid}/verdicts`, { clip_ref: sel.value, verdict: $('#vv').value }); PY.render(); } catch (e) { msg($('#e3'), e); } };
    if ($('#vr')) $('#vr').onclick = async () => { try { await api(`/players/${pid}/film-request`, {}); PY.render(); } catch (e) { msg($('#e3'), e); } };
  };
})();
