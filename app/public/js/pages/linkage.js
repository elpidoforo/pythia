(() => {
  const { $, esc } = PY;
  const COL = { match: 'p-teal', review: 'p-gold', 'non-match': 'p-grey', abstain: 'p-red' };
  const LBL = { match: 'proposed match', review: 'needs review', 'non-match': 'proposed non-match', abstain: 'abstained' };
  const f3 = (v) => (v == null ? 'unknown' : v.toFixed(3));
  const pct = (v) => (v == null ? 'n/a' : (v * 100).toFixed(1) + '%');
  const val = (v) => (v == null || v === '' ? '<span class="sub">missing</span>' : esc(v));
  PY.register('linkage', 'Identity Linker', 56, 'Data', async () => {
    const ui = { filter: 'queue', offset: 0 }, PAGE = 10;
    const ov = await PY.api('/linkage/overview');
    if (!ov.sources) { PY.shell('linkage', `${PY.head('Identity Linker', 'Decide whether records from different sources are the same player')}<div class="banner">${esc(ov.label)}</div>`); return; }
    const m = ov.model, ev = ov.synthetic_evaluation, d = ov.decisions;
    const kpi = (b, s) => `<div class="kpi"><b>${esc(b)}</b><span>${esc(s)}</span></div>`;
    const modelRows = m.fields.map(F => F.levels.map((l, i) => `<tr>${i === 0 ? `<td rowspan="${F.levels.length}"><b>${esc(F.field)}</b></td>` : ''}<td>${esc(l.level)}</td><td>${l.m.toFixed(4)}</td><td>${l.u.toFixed(4)}</td><td>${l.weight > 0 ? '+' : ''}${l.weight.toFixed(2)}</td></tr>`).join('')).join('');
    PY.shell('linkage', `${PY.head('Identity Linker', 'Probabilistic matching of player records across sources, with a human review queue. It proposes; people decide; nothing is merged.')}
    <div class="banner">${PY.syn} ${esc(ov.label)}</div>
    <div class="card"><div class="kpis">${kpi(ov.records, 'synthetic records in 3 sources')}${kpi(ov.blocking.candidate_pairs, 'candidate pairs after blocking (of ' + ov.blocking.possible_cross_source_pairs + ')')}${kpi(d.match, 'proposed matches')}${kpi(d.review, 'need review')}${kpi(d.abstain, 'abstained (too little evidence)')}${kpi(d['non-match'], 'proposed non-matches')}${kpi(ov.human.open_for_review, 'open in the queue')}${kpi(ov.merged_records, 'records merged')}</div></div>
    <div class="card"><h3>Review queue</h3><div class="sub">Most uncertain first. Every proposal, including a proposed match, waits for a person. Confirming or rejecting is written to the audit chain and changes no player record.</div>
      <div class="form" style="margin:10px 0"><label>Show <select id="lk-f"><option value="queue">Open queue (review, abstained, proposed matches)</option><option value="review">Needs review</option><option value="abstain">Abstained</option><option value="match">Proposed matches</option><option value="non-match">Proposed non-matches</option><option value="all">All pairs</option></select></label><span id="lk-n" class="sub"></span></div>
      <div id="lk-list"></div><div class="form" style="margin-top:10px"><button class="btn ghost" id="lk-prev">Previous</button><button class="btn ghost" id="lk-next">Next</button></div></div>
    <div class="grid2"><div class="card"><h3>How the score is built ${PY.syn}</h3><div class="sub">${esc(m.kind)}. Estimated on ${m.pairs_used} pairs in ${m.iterations} iterations (${m.converged ? 'converged' : 'did not converge'}); prior match rate among candidate pairs lambda = ${m.lambda.toFixed(3)}. Weight = log2(m / u): positive supports a match, negative supports a non-match. Match probability at least ${ov.thresholds.match_probability_at_least}, non-match at most ${ov.thresholds.non_match_probability_at_most}; at least ${ov.thresholds.min_fields} comparable fields, and the name must be one.</div>
      <table style="margin-top:8px"><thead><tr><th>Field</th><th>Level</th><th>m (same person)</th><th>u (different)</th><th>Weight</th></tr></thead><tbody>${modelRows}</tbody></table></div>
    <div class="card"><h3>Demo check against the synthetic truth ${PY.syn}</h3><div class="sub">${esc(ev.label)}</div>
      <table style="margin-top:8px"><tbody><tr><td>True pairs in the synthetic set</td><td>${ev.true_pairs}</td></tr><tr><td>Proposed matches that are true / false</td><td>${ev.tp} / ${ev.fp}</td></tr><tr><td>Precision of match proposals</td><td>${pct(ev.precision_of_match_proposals)}</td></tr><tr><td>Recall of match proposals</td><td>${pct(ev.recall_of_match_proposals)}</td></tr><tr><td>True pairs left for review or abstained</td><td>${ev.true_in_review} / ${ev.true_in_abstain}</td></tr><tr><td>True pairs called non-match</td><td>${ev.true_in_nonmatch}</td></tr><tr><td>True pairs never compared (blocking miss)</td><td>${ev.blocked_out_true}</td></tr></tbody></table></div></div>
    <div class="card"><h3>Greek transliteration tester</h3><div class="sub">ELOT 743 / ISO 843 style, accents removed, plus accepted Latin variants.</div>
      <div class="form" style="margin:10px 0"><label>Greek text <input id="lk-t" size="34" value="Χαράλαμπος Παπαδόπουλος"></label><button class="btn" id="lk-go">Transliterate</button></div><div id="lk-tr"></div></div>
    <div class="card"><h3>What this tool cannot do</h3><ul>${ov.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></div>`);

    const recCell = (r) => `<div><b>${esc(r.name)}</b></div><div class="sub">${esc(r.source)} &middot; ${esc(r.id)}</div>`;
    const pairHtml = (p, can) => `<div class="card" style="margin:10px 0" data-k="${esc(p.pair_key)}"><div class="row"><span class="pill ${COL[p.decision]}">${esc(LBL[p.decision])}</span> ${p.human ? `<span class="pill p-blue">human: ${esc(p.human.decision)}</span>` : ''} <span class="sub">score ${f3(p.score)} &middot; probability ${p.probability == null ? 'not claimed' : p.probability.toFixed(4)} &middot; ${p.fields_available} of 3 fields comparable</span></div>
      <div class="grid2" style="margin-top:6px"><div>${recCell(p.a)}</div><div>${recCell(p.b)}</div></div>
      <table style="margin-top:8px"><thead><tr><th>Field</th><th>Record A</th><th>Record B</th><th>Evidence</th><th>m</th><th>u</th><th>Weight</th></tr></thead><tbody>${p.breakdown.map(b => { const e = p.evidence[b.field]; return `<tr><td>${esc(b.field)}</td><td>${val(e.a)}${b.field === 'name' && e.a_norm ? `<div class="sub">${esc(e.a_norm)}</div>` : ''}</td><td>${val(e.b)}${b.field === 'name' && e.b_norm ? `<div class="sub">${esc(e.b_norm)}</div>` : ''}</td><td>${b.observed ? esc(b.level) : 'unknown'}<div class="sub">${esc(e.note)}</div></td><td>${b.observed ? b.m : '&ndash;'}</td><td>${b.observed ? b.u : '&ndash;'}</td><td>${b.observed ? (b.weight > 0 ? '+' : '') + b.weight : 'adds nothing'}</td></tr>`; }).join('')}</tbody></table>
      <div class="sub" style="margin-top:6px">${esc(p.reason)}</div>
      ${can ? `<div class="form" style="margin-top:8px"><input class="lk-r" size="40" placeholder="Reason (needed if you disagree with the proposal)"><button class="btn lk-d" data-d="confirm">Confirm same player</button><button class="btn ghost lk-d" data-d="reject">Reject: different players</button><button class="btn ghost lk-d" data-d="defer">Defer</button></div><div class="lk-m"></div>` : '<div class="sub">Your role can view the queue but not decide.</div>'}</div>`;
    async function load() {
      const r = await PY.api(`/linkage/pairs?decision=${encodeURIComponent(ui.filter)}&limit=${PAGE}&offset=${ui.offset}`);
      $('#lk-n').textContent = `${r.total} pair${r.total === 1 ? '' : 's'}, showing ${r.count ? ui.offset + 1 : 0} to ${ui.offset + r.count}`;
      $('#lk-list').innerHTML = r.pairs.length ? r.pairs.map(p => pairHtml(p, ov.can.decide)).join('') : '<p class="sub">Nothing in this view.</p>';
      $('#lk-prev').disabled = ui.offset === 0; $('#lk-next').disabled = ui.offset + PAGE >= r.total;
      document.querySelectorAll('.lk-d').forEach(btn => btn.onclick = async () => {
        const card = btn.closest('[data-k]'), out = card.querySelector('.lk-m');
        try { await PY.api('/linkage/decide', { pair_key: card.dataset.k, decision: btn.dataset.d, reason: card.querySelector('.lk-r').value }); await load(); } catch (e) { PY.msg(out, e); }
      });
    }
    $('#lk-f').onchange = (e) => { ui.filter = e.target.value; ui.offset = 0; load(); };
    $('#lk-prev').onclick = () => { ui.offset = Math.max(0, ui.offset - PAGE); load(); };
    $('#lk-next').onclick = () => { ui.offset += PAGE; load(); };
    $('#lk-go').onclick = async () => {
      const t = $('#lk-t').value; const el = $('#lk-tr');
      try { const r = await PY.api('/linkage/transliterate?text=' + encodeURIComponent(t)); el.innerHTML = `<table><tbody><tr><td>Latin (primary)</td><td><b>${esc(r.latin)}</b></td></tr><tr><td>Accepted variants</td><td>${r.variants.map(esc).join(', ')}</td></tr><tr><td>Folded comparison key</td><td>${esc(r.folded_key)}</td></tr></tbody></table><div class="sub">${esc(r.note)}</div>`; } catch (e) { PY.msg(el, e); }
    };
    $('#lk-go').click(); load();
  });
})();
