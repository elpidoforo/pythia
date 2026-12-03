(() => {
  const { esc } = PY;
  const L = (en, el) => (PY.lang() === 'el' ? el : en);
  const KEYS = { summary: ['Summary', 'Περίληψη'], sessions: ['Sessions', 'Συνεδρίες'], items: ['Feedback', 'Σχόλια'], feedback: ['Feedback', 'Σχόλια'], stuck: ['Stuck points', 'Σημεία που κόλλησαν'], confusing: ['Confusing', 'Μπερδεμένα'], missing: ['Missing', 'Λείπουν'], changes: ['Suggested changes', 'Προτεινόμενες αλλαγές'] };
  const cell = (v) => (v == null ? '' : typeof v === 'object' ? esc(JSON.stringify(v)) : esc(v));
  const block = (k, v) => {
    const h = KEYS[k] ? L(KEYS[k][0], KEYS[k][1]) : k.replace(/_/g, ' ');
    if (v == null || v === '') return '';
    if (Array.isArray(v)) {
      if (!v.length) return `<div class="card"><h3>${esc(h)}</h3><p class="sub">${esc(L('None recorded.', 'Δεν υπάρχουν καταγραφές.'))}</p></div>`;
      if (typeof v[0] === 'object' && v[0]) { const cols = Object.keys(v[0]).slice(0, 7); return `<div class="card"><h3>${esc(h)}</h3><table><thead><tr>${cols.map(c => `<th>${esc(c.replace(/_/g, ' '))}</th>`).join('')}</tr></thead><tbody>${v.slice(0, 200).map(r => `<tr>${cols.map(c => `<td>${cell(r[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; }
      return `<div class="card"><h3>${esc(h)}</h3><ul>${v.map(x => `<li>${cell(x)}</li>`).join('')}</ul></div>`;
    }
    if (typeof v === 'object') return `<div class="card"><h3>${esc(h)}</h3><table><tbody>${Object.entries(v).map(([a, b]) => `<tr><td>${esc(a.replace(/_/g, ' '))}</td><td>${cell(b)}</td></tr>`).join('')}</tbody></table></div>`;
    return `<div class="card"><h3>${esc(h)}</h3><p>${esc(v)}</p></div>`;
  };
  const ss = { get(k) { try { return sessionStorage.getItem(k) || ''; } catch { return ''; } }, set(k, v) { try { v ? sessionStorage.setItem(k, v) : sessionStorage.removeItem(k); } catch { /* blocked */ } } };
  // Own session by default (the secret id the guide kept for this visit). The all-sessions view needs the owner key; it is kept for this tab only and sent as a header.
  async function load(path) {
    const key = ss.get('pyg_owner_key'), headers = { 'x-pythia-user': (PY.me && PY.me()) || '' }; if (key && !/session=/.test(path)) headers['x-guide-owner-key'] = key;
    const r = await fetch('/api/guide' + path, { headers }); let j = null; try { j = await r.json(); } catch { /* not json */ }
    return { ok: r.ok, status: r.status, j };
  }
  PY.register('guidereport', 'Guide report', 99, 'Other', async () => {
    const sid = ss.get('pyg_sid'), key = ss.get('pyg_owner_key'); let r = null, msg = '';
    const res = await load(key ? '/report' : (sid ? '/report?session=' + encodeURIComponent(sid) : '/report?session=none')).catch(() => null);
    if (res && res.ok) r = res.j; else if (res && res.j && res.j.error) msg = res.status === 403 ? String(res.j.error) : (String(res.j.error) || '');
    const note = `<div class="banner">${esc(L('Written by the guide from what visitors typed, chose and rated. Free text is shown as typed. The guide is scripted, not a live model.', 'Γράφεται από τον οδηγό από όσα έγραψαν, επέλεξαν και βαθμολόγησαν οι επισκέπτες. Το ελεύθερο κείμενο εμφανίζεται όπως γράφτηκε. Ο οδηγός είναι προγραμματισμένος, όχι ζωντανό μοντέλο.'))}</div>`;
    const who = `<div class="card"><p class="sub">${esc(key ? L('Showing every session (owner key set for this tab). Session ids appear only as short hashes.', 'Εμφάνιση όλων των συνεδριών (το κλειδί ιδιοκτήτη ισχύει για αυτή την καρτέλα). Τα αναγνωριστικά εμφανίζονται μόνο ως σύντομα hash.') : L('Showing only your own visit. The owner can enter the owner key to see every session.', 'Εμφανίζεται μόνο η δική σας επίσκεψη. Ο ιδιοκτήτης μπορεί να βάλει το κλειδί ιδιοκτήτη για να δει όλες τις συνεδρίες.'))}</p>
      <form id="pgk" autocomplete="off" style="display:flex;gap:8px;flex-wrap:wrap"><input type="password" id="pgkv" maxlength="200" placeholder="${esc(L('Owner key', 'Κλειδί ιδιοκτήτη'))}" aria-label="${esc(L('Owner key', 'Κλειδί ιδιοκτήτη'))}"><button class="btn" type="submit">${esc(L('Show all sessions', 'Εμφάνιση όλων'))}</button>${key ? `<button class="btn ghost" type="button" id="pgkx">${esc(L('Forget key', 'Διαγραφή κλειδιού'))}</button>` : ''}</form>${msg ? `<p class="err">${esc(msg)}</p>` : ''}</div>`;
    const dl = (key || sid) ? `<p><button class="btn ghost" type="button" id="pgmd">${esc(L('Show as text (Markdown)', 'Εμφάνιση ως κείμενο (Markdown)'))}</button><pre id="pgmdo" class="card" style="white-space:pre-wrap;display:none"></pre></p>` : '';
    const none = msg ? '' : `<div class="card"><p>${esc(L('No report to show yet. Give feedback through the guide first; the report for your visit then appears here.', 'Δεν υπάρχει ακόμη αναφορά. Δώστε πρώτα σχόλια μέσω του οδηγού και η αναφορά της επίσκεψής σας θα εμφανιστεί εδώ.'))}</p></div>`;
    const inner = !r ? none : Object.entries(r).filter(([k]) => !['markdown', 'is_simulated', 'note'].includes(k)).map(([k, v]) => block(k, v)).join('');
    PY.shell('guidereport', `${PY.head(L('Guide report', 'Αναφορά οδηγού'), L('What visitors found confusing or missing, and where they got stuck', 'Τι βρήκαν μπερδεμένο ή ελλιπές οι επισκέπτες και πού κόλλησαν'))}${note}${who}${dl}${inner}`);
    const again = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
    const f = document.getElementById('pgk'); if (f) f.onsubmit = (e) => { e.preventDefault(); const v = document.getElementById('pgkv').value.trim(); if (v) { ss.set('pyg_owner_key', v); again(); } };
    const x = document.getElementById('pgkx'); if (x) x.onclick = () => { ss.set('pyg_owner_key', ''); again(); };
    const md = document.getElementById('pgmd'); if (md) md.onclick = async () => { const o = await load(key ? '/report.md' : '/report.md?session=' + encodeURIComponent(sid)).catch(() => null); const el = document.getElementById('pgmdo'); el.textContent = o && o.ok && o.j ? String(o.j.markdown || '') : L('Not available.', 'Μη διαθέσιμο.'); el.style.display = 'block'; };
  });
})();
