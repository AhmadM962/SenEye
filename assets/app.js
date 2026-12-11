// SenEye static dashboard: loads the CSV snapshots in data/ and draws every section.
(function () {
  const DAY = 864e5;
  const fmtInt = d3.format(',');
  const fmtJod = d3.format(',.0f');
  const monthYear = d3.utcFormat('%b %Y');
  const dayMonthYear = d3.utcFormat('%d %b %Y');

  const num = (v) => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return isNaN(n) ? null : n; };
  const jod = (v) => { const n = num(v); return n == null ? '' : fmtJod(n); };
  const short = (v) => { const n = num(v); return n == null ? '—' : (n >= 1e6 ? d3.format('.3~s')(n).replace('G', 'B') : fmtJod(n)); };
  const isTrue = (v) => String(v).toLowerCase() === 'true';
  const utc = (s) => new Date(String(s).slice(0, 10) + 'T00:00:00Z');

  const sel = document.getElementById('am-select');
  const getAm = () => sel.value || '';
  const byAm = (rows) => { const a = getAm(); return a ? rows.filter((r) => r.account_manager === a) : rows; };

  function td(tr, text, cls) {
    const c = document.createElement('td');
    c.textContent = text ?? '';
    if (cls) c.className = cls;
    c.dir = 'auto';
    tr.appendChild(c);
    return c;
  }
  function pill(cell, text, cls) {
    cell.textContent = '';
    const s = document.createElement('span');
    s.className = 'pill ' + (cls || '');
    s.textContent = text;
    cell.appendChild(s);
  }
  function empty(tb, cols, msg) {
    const tr = document.createElement('tr');
    const c = document.createElement('td');
    c.colSpan = cols; c.className = 'muted'; c.textContent = msg;
    tr.appendChild(c); tb.appendChild(tr);
  }
  const setText = (id, v) => { document.getElementById(id).textContent = v; };

  let D = null;

  function drawKpis() {
    const t = byAm(D.tenders);
    const rn = byAm(D.renewals);
    const now = Date.now();
    const due = rn.filter((r) => { const d = utc(r.expected_tender).getTime(); return d >= now - 60 * DAY && d <= now + 365 * DAY; });
    const bids = t.filter((r) => r.seniors_it === 'bid' || r.seniors_it === 'won').length;
    const value = Math.round(t.reduce((s, r) => s + (parseFloat(r.awarded_value) || 0), 0));
    const entities = new Set(t.map((r) => r.entity)).size;
    const opened = t.filter((r) => String(r.bidders ?? '').trim() !== '').length;
    setText('k_tenders', fmtInt(t.length));
    setText('k_entities', fmtInt(entities));
    setText('k_value', fmtJod(value));
    setText('k_ren', fmtInt(due.length));
    setText('t_tenders', fmtInt(t.length));
    setText('t_value', short(value));
    setText('t_entities', fmtInt(entities));
    setText('t_bids', fmtInt(bids));
    setText('t_open', fmtInt(opened));
    setText('t_ren', fmtInt(due.length));
    setText('t_renp', fmtInt(due.filter((r) => isTrue(r.partner_brand)).length));
  }

  function drawRenewals() {
    const tb = document.getElementById('renewals_tbody');
    tb.replaceChildren();
    const now = Date.now();
    const list = byAm(D.renewals)
      .filter((r) => { const d = utc(r.expected_tender).getTime(); return d >= now - 60 * DAY && d <= now + 365 * DAY; })
      .sort((a, b) => a.expected_tender.localeCompare(b.expected_tender));
    if (!list.length) { empty(tb, 8, 'No renewals expected in the next 12 months for this selection.'); return; }
    for (const r of list) {
      const tr = document.createElement('tr');
      const d = utc(r.expected_tender);
      const due = td(tr, monthYear(d));
      if (d.getTime() < now) pill(due, monthYear(d) + ' · due', 'warn');
      td(tr, r.entity, 'ar'); td(tr, r.title, 'ar');
      const b = td(tr, r.brand || '—');
      if (isTrue(r.partner_brand)) pill(b, r.brand + ' · partner', 'ok');
      td(tr, jod(r.last_value), 'num'); td(tr, r.incumbent, 'ar'); td(tr, r.term_source, 'muted'); td(tr, r.tender_no, 'muted');
      tb.appendChild(tr);
    }
  }

  function drawSeniors() {
    const tb = document.getElementById('sit_tbody');
    tb.replaceChildren();
    const order = { lost: 0, pending: 1, won: 2 };
    for (const r of [...D.seniors_it].sort((a, b) => (order[a.result] ?? 3) - (order[b.result] ?? 3))) {
      const tr = document.createElement('tr');
      td(tr, r.title, 'ar'); td(tr, r.entity, 'ar');
      const res = td(tr, r.result);
      pill(res, isTrue(r.lost_while_cheapest) ? 'lost while cheapest' : r.result, r.result === 'won' ? 'ok' : r.result === 'lost' ? 'bad' : '');
      td(tr, r.our_price_rank, 'num'); td(tr, r.bidders, 'num');
      const g = num(r.gap_to_winner_pct);
      td(tr, g == null ? '' : (g > 0 ? '+' : '') + g + '%', 'num');
      td(tr, r.winners, 'ar'); td(tr, r.tender_no, 'muted');
      tb.appendChild(tr);
    }
  }

  function drawCoverage() {
    const tb = document.getElementById('coverage_tbody');
    tb.replaceChildren();
    const list = byAm(D.coverage).sort((a, b) => (num(b.awarded_value) || 0) - (num(a.awarded_value) || 0));
    if (!list.length) { empty(tb, 8, 'No in-scope tenders for this selection in 2025–26.'); return; }
    for (const r of list) {
      const tr = document.createElement('tr');
      td(tr, r.entity, 'ar'); td(tr, r.account_manager, 'muted');
      td(tr, r.it_tenders, 'num'); td(tr, r.core_tenders, 'num'); td(tr, jod(r.awarded_value), 'num');
      const b = td(tr, r.seniors_it_bids, 'num');
      if ((num(r.seniors_it_bids) || 0) === 0 && (num(r.core_tenders) || 0) > 0) b.classList.add('muted');
      td(tr, r.seniors_it_wins, 'num'); td(tr, r.main_winner, 'ar');
      tb.appendChild(tr);
    }
  }

  function drawCompetitors() {
    const tb = document.getElementById('comp_tbody');
    tb.replaceChildren();
    for (const r of D.competitors.slice(0, 25)) {
      const tr = document.createElement('tr');
      const n = td(tr, r.name, 'ar');
      if (isTrue(r.is_seniors_it)) pill(n, r.name + ' · Seniors IT', 'ok');
      td(tr, jod(r.bid_tenders), 'num'); td(tr, jod(r.won_tenders), 'num');
      const w = num(r.win_rate); td(tr, w == null ? '' : Math.round(w * 100) + '%', 'num');
      td(tr, jod(r.won_value), 'num'); td(tr, jod(r.won_value_2025_26), 'num');
      const bt = td(tr, r.beat_seniors_it, 'num');
      if ((num(r.beat_seniors_it) || 0) > 0) pill(bt, r.beat_seniors_it, 'bad');
      td(tr, r.top_brands); td(tr, r.top_entities, 'ar'); td(tr, r.company_no, 'muted');
      tb.appendChild(tr);
    }
  }

  function drawInstalledBase() {
    const tb = document.getElementById('ib_tbody');
    tb.replaceChildren();
    const list = byAm(D.installed_base).sort((a, b) => (b.last_purchase || '').localeCompare(a.last_purchase || ''));
    if (!list.length) { empty(tb, 7, 'No brands seen in award decisions for this selection.'); return; }
    for (const r of list) {
      const tr = document.createElement('tr');
      td(tr, r.entity, 'ar'); td(tr, r.area);
      const b = td(tr, r.brand);
      if (isTrue(r.partner_brand)) pill(b, r.brand + ' · partner', 'ok');
      td(tr, r.last_purchase ? monthYear(utc(r.last_purchase)) : '');
      td(tr, jod(r.total_value), 'num'); td(tr, r.last_product, 'ar'); td(tr, r.incumbent, 'ar');
      tb.appendChild(tr);
    }
  }

  function drawTenders() {
    const tb = document.getElementById('tenders_tbody');
    tb.replaceChildren();
    const list = byAm(D.tenders).sort((a, b) => (b.published || '').localeCompare(a.published || '')).slice(0, 40);
    if (!list.length) { empty(tb, 9, 'No in-scope tenders for this selection.'); return; }
    for (const r of list) {
      const tr = document.createElement('tr');
      td(tr, r.published ? dayMonthYear(utc(r.published)) : '');
      td(tr, r.title, 'ar'); td(tr, r.entity, 'ar');
      const f = td(tr, r.fit); pill(f, r.fit, r.fit === 'core' ? 'ok' : '');
      td(tr, r.area); td(tr, r.partner_work, 'muted');
      td(tr, jod(r.awarded_value), 'num'); td(tr, r.winners, 'ar'); td(tr, r.tender_no, 'muted');
      tb.appendChild(tr);
    }
  }

  function drawAreaChart() {
    const el = document.getElementById('area_chart');
    el.replaceChildren();
    const m = new Map();
    for (const r of byAm(D.tenders)) {
      const k = r.area || 'Other';
      const o = m.get(k) || { area: k, value: 0, tenders: 0 };
      o.value += parseFloat(r.awarded_value) || 0; o.tenders += 1; m.set(k, o);
    }
    const rows = [...m.values()].map((o) => ({ ...o, value: Math.round(o.value) }))
      .sort((a, b) => b.value - a.value).filter((r) => r.value > 0).slice(0, 12);
    if (!rows.length) { el.textContent = 'No awarded value for this selection.'; return; }
    const W = el.clientWidth || 400, rowH = 26, top = 4, H = top + rows.length * rowH + 4;
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img')
      .attr('aria-label', 'Awarded value by solution area, 2025–26, largest first');
    const labels = svg.append('g');
    labels.selectAll('text').data(rows).join('text')
      .attr('x', 0).attr('y', (r, i) => top + i * rowH + rowH / 2).attr('dy', '0.35em').text((r) => r.area);
    let lw = 0;
    labels.selectAll('text').each(function () { lw = Math.max(lw, this.getComputedTextLength()); });
    lw = Math.min(lw + 8, W * 0.45);
    labels.selectAll('text').each(function (r) {
      let s = r.area; this.textContent = s;
      while (this.getComputedTextLength() > lw - 8 && s.length > 4) { s = s.slice(0, -2); this.textContent = s + '…'; }
    });
    const valW = 64;
    const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.value)]).range([0, Math.max(40, W - lw - valW)]);
    const g = svg.append('g').attr('transform', `translate(${lw},0)`);
    const tip = document.createElement('div'); tip.className = 'tip'; el.appendChild(tip);
    g.selectAll('rect').data(rows).join('rect')
      .attr('x', 0).attr('y', (r, i) => top + i * rowH + 4).attr('height', rowH - 8)
      .attr('width', (r) => Math.max(1, x(r.value))).attr('rx', 2)
      .on('pointermove', (ev, r) => {
        tip.textContent = `${r.area}: ${fmtJod(r.value)} JOD across ${r.tenders} tenders`;
        const b = el.getBoundingClientRect();
        tip.style.left = Math.max(0, Math.min(ev.clientX - b.left + 12, W - 260)) + 'px';
        tip.style.top = (ev.clientY - b.top + 12) + 'px';
        tip.style.opacity = 1;
      })
      .on('pointerleave', () => { tip.style.opacity = 0; });
    g.selectAll('text.v').data(rows).join('text').attr('class', 'v')
      .attr('x', (r) => x(r.value) + 6).attr('y', (r, i) => top + i * rowH + rowH / 2).attr('dy', '0.35em')
      .text((r) => short(r.value));
  }

  function drawAll() {
    drawKpis(); drawRenewals(); drawSeniors(); drawCoverage();
    drawCompetitors(); drawInstalledBase(); drawTenders(); drawAreaChart();
  }

  // Keep the chosen account manager in the address, so a link opens on the same view.
  const params = new URLSearchParams(location.search);
  if (params.get('am')) sel.value = params.get('am');
  sel.addEventListener('change', () => {
    const p = new URLSearchParams(location.search);
    if (sel.value) p.set('am', sel.value); else p.delete('am');
    const q = p.toString();
    history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
    if (D) drawAll();
  });

  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => D && drawAreaChart(), 150); });

  const files = ['tenders', 'renewals', 'seniors_it', 'coverage', 'competitors', 'installed_base'];
  Promise.all(files.map((f) => d3.csv(`data/${f}.csv`)))
    .then((sets) => { D = Object.fromEntries(files.map((f, i) => [f, sets[i]])); drawAll(); })
    .catch((err) => {
      console.error(err);
      document.querySelectorAll('tbody').forEach((tb) => { tb.replaceChildren(); empty(tb, 10, 'The data could not load.'); });
    });
})();
