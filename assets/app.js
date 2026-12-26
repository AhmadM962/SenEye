// SenEye static dashboard: loads the CSV snapshots in data/ and draws every section.
(function () {
  'use strict';
  const DAY = 864e5;
  const fmtInt = d3.format(',');
  const fmtJod = d3.format(',.0f');
  const monthYear = d3.utcFormat('%b %Y');
  const dayMonthYear = d3.utcFormat('%d %b %Y');

  const num = (v) => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return isNaN(n) ? null : n; };
  const jod = (v) => { const n = num(v); return n == null ? '' : fmtJod(n); };
  const short = (v) => {
    const n = num(v);
    if (n == null) return '—';
    if (Math.abs(n) >= 1e6) return d3.format('.4~s')(n).replace('G', 'B');
    if (Math.abs(n) >= 1e4) return d3.format('.3~s')(n);
    return fmtJod(n);
  };
  const isTrue = (v) => String(v).toLowerCase() === 'true';
  const utc = (s) => new Date(String(s).slice(0, 10) + 'T00:00:00Z');
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const setText = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };

  const sel = document.getElementById('am-select');
  const getAm = () => sel.value || '';
  const clientsOnly = document.getElementById('client-only');
  // account manager filter + "current Seniors IT clients only" switch; rows without a client column pass the switch
  const byAm = (rows) => {
    const a = getAm(), c = clientsOnly && clientsOnly.checked;
    return rows.filter((r) => (!a || r.account_manager === a) && (!c || !('client' in r) || r.client === 'yes'));
  };
  const now = Date.now();
  // A renewal whose replacement tender is already closed or awarded is no longer "due"; one that is out to tender now is.
  const inRenewalWindow = (r) => { if (r.stage === 're-tendered') return false; if (r.stage === 'open now') return true; const d = utc(r.expected_tender).getTime(); return d >= now - 60 * DAY && d <= now + 365 * DAY; };
  const STAGE = { 'open now': ['Out to tender now', 'ok'], 'due': ['Due - tender expected any day', 'warn'], 'next 90 days': ['Next 90 days', ''], 'later': ['Later', ''] };
  const stageRank = (r) => ({ 'open now': 0, 'due': 1, 'next 90 days': 2, 'later': 3 }[r.stage] ?? 3);

  // ---------- small cell helpers ----------
  function pill(text, cls) { return el('span', 'pill ' + (cls || ''), text); }
  const toast = document.getElementById('toast');
  let toastTimer;
  function showToast(msg) {
    toast.textContent = msg; toast.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 1600);
  }
  // A tender number: a real link when the data carries a JONEPS address, otherwise a copy button.
  function tenderNo(r) {
    const url = String(r.joneps_url || '').trim();
    if (/^https:\/\/www\.joneps\.gov\.jo\//.test(url)) {
      const a = el('a', 'tno', r.tender_no); a.href = url; a.target = '_blank'; a.rel = 'noopener'; return a;
    }
    const b = el('button', 'tno', r.tender_no);
    b.type = 'button'; b.title = 'Copy tender number';
    b.addEventListener('click', () => {
      const done = () => showToast('Copied ' + r.tender_no);
      if (navigator.clipboard) navigator.clipboard.writeText(r.tender_no).then(done, () => showToast(r.tender_no));
      else showToast(r.tender_no);
    });
    return b;
  }
  function brandCell(r) { return isTrue(r.partner_brand) && r.brand ? pill(r.brand + ' · partner', 'ok') : (r.brand || '—'); }

  // ---------- table component: search, sort, filters, show more ----------
  const TS = new Map();
  function table(mountId, cfg) {
    const mount = document.getElementById(mountId);
    document.querySelectorAll(`[data-count="${mountId}"]`).forEach((c) => { c.textContent = fmtInt(cfg.rows.length); });
    const pageSize = cfg.pageSize || 10;
    const st = TS.get(mountId) || { q: '', sortKey: cfg.sort ? cfg.sort.key : null, dir: cfg.sort ? cfg.sort.dir : 1, shown: pageSize, f: {} };
    TS.set(mountId, st);
    mount.replaceChildren();

    const bar = el('div', 'tbar');
    const q = el('input'); q.type = 'search'; q.placeholder = cfg.placeholder || 'Search'; q.value = st.q; q.setAttribute('aria-label', cfg.placeholder || 'Search');
    q.addEventListener('input', () => { st.q = q.value; st.shown = pageSize; update(); });
    bar.appendChild(q);
    for (const f of cfg.filters || []) {
      const s = el('select'); s.setAttribute('aria-label', f.label);
      for (const [v, lab] of f.options) { const o = el('option', null, lab); o.value = v; s.appendChild(o); }
      if (!f.options.some(([v]) => v === st.f[f.id])) st.f[f.id] = f.options[0][0];
      s.value = st.f[f.id];
      s.addEventListener('change', () => { st.f[f.id] = s.value; st.shown = pageSize; update(); });
      bar.appendChild(s);
    }
    const count = el('span', 'count'); bar.appendChild(count);
    mount.appendChild(bar);

    const tw = el('div', 'tw'); const t = el('table'); const thead = el('thead'); const htr = el('tr');
    const ths = cfg.columns.map((c) => {
      const th = el('th', (c.num ? 'num ' : '') + (c.sortVal ? 'sortable' : ''), c.label);
      if (c.sortVal) {
        th.appendChild(el('span', 'arr', '↕'));
        th.tabIndex = 0;
        const go = () => {
          if (st.sortKey === c.key) st.dir = -st.dir; else { st.sortKey = c.key; st.dir = c.num || c.date ? -1 : 1; }
          update();
        };
        th.addEventListener('click', go);
        th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
      }
      htr.appendChild(th); return th;
    });
    thead.appendChild(htr); t.appendChild(thead);
    const tbody = el('tbody'); t.appendChild(tbody); tw.appendChild(t); mount.appendChild(tw);
    const more = el('div', 'more'); mount.appendChild(more);

    function update() {
      const needle = st.q.trim().toLowerCase();
      let rows = cfg.rows.filter((r) => (cfg.filters || []).every((f) => f.test(r, st.f[f.id])));
      if (needle) rows = rows.filter((r) => cfg.search(r).toLowerCase().includes(needle));
      const col = cfg.columns.find((c) => c.key === st.sortKey);
      if (col && col.sortVal) {
        rows = rows.map((r, i) => [r, col.sortVal(r), i]).sort((a, b) => {
          const x = a[1], y = b[1];
          const xn = x == null || x === '', yn = y == null || y === '';
          if (xn && yn) return a[2] - b[2];
          if (xn) return 1; if (yn) return -1;
          const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
          return c * st.dir || a[2] - b[2];
        }).map((a) => a[0]);
      }
      cfg.columns.forEach((c, i) => {
        const on = c.key === st.sortKey;
        ths[i].classList.toggle('sorted', on);
        const arr = ths[i].querySelector('.arr');
        if (arr) arr.textContent = on ? (st.dir > 0 ? '↑' : '↓') : '↕';
        ths[i].setAttribute('aria-sort', on ? (st.dir > 0 ? 'ascending' : 'descending') : 'none');
      });
      tbody.replaceChildren();
      const show = rows.slice(0, st.shown);
      if (!show.length) {
        const tr = el('tr'); const td = el('td', 'muted', cfg.empty || 'Nothing matches.'); td.colSpan = cfg.columns.length; tr.appendChild(td); tbody.appendChild(tr);
      }
      for (const r of show) {
        const tr = el('tr');
        for (const c of cfg.columns) {
          const td = el('td', [c.num ? 'num' : '', c.cls || ''].join(' ').trim() || null);
          td.dir = 'auto';
          const v = c.render ? c.render(r) : r[c.key];
          if (v instanceof Node) td.appendChild(v); else td.textContent = v ?? '';
          if (c.key === 'entity' && r.client === 'yes') { td.appendChild(document.createTextNode(' ')); const b = pill('client', 'client'); b.title = 'Existing Seniors IT client (seniorsit.me)'; td.appendChild(b); }
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      count.textContent = rows.length === cfg.rows.length
        ? `${fmtInt(Math.min(st.shown, rows.length))} of ${fmtInt(rows.length)}`
        : `${fmtInt(Math.min(st.shown, rows.length))} of ${fmtInt(rows.length)} matching (${fmtInt(cfg.rows.length)} in all)`;
      more.replaceChildren();
      if (rows.length > st.shown) {
        const b1 = el('button', null, `Show ${Math.min(pageSize, rows.length - st.shown)} more`); b1.type = 'button';
        b1.addEventListener('click', () => { st.shown += pageSize; update(); });
        const b2 = el('button', null, `Show all ${fmtInt(rows.length)}`); b2.type = 'button';
        b2.addEventListener('click', () => { st.shown = rows.length; update(); });
        more.append(b1, b2);
      } else if (st.shown > pageSize && rows.length > pageSize) {
        const b = el('button', null, 'Show fewer'); b.type = 'button';
        b.addEventListener('click', () => { st.shown = pageSize; update(); mount.scrollIntoView({ block: 'nearest' }); });
        more.append(b);
      }
    }
    update();
  }

  // ---------- charts ----------
  function tipFor(host) {
    const tip = el('div', 'tip'); host.appendChild(tip);
    return {
      show(ev, lines) {
        tip.replaceChildren();
        lines.forEach((l, i) => { if (i) tip.appendChild(document.createElement('br')); tip.appendChild(i ? document.createTextNode(l) : el('b', null, l)); });
        const b = host.getBoundingClientRect();
        const W = host.clientWidth || 400;
        tip.style.left = Math.max(0, Math.min(ev.clientX - b.left + 12, W - 240)) + 'px';
        tip.style.top = (ev.clientY - b.top + 14) + 'px';
        tip.style.opacity = 1;
      },
      hide() { tip.style.opacity = 0; },
    };
  }

  // Horizontal bars, largest first, with the value at the end of each bar.
  function hbar(id, rows, o) {
    const host = document.getElementById(id);
    host.replaceChildren();
    if (!rows.length) { host.appendChild(el('div', 'empty', o.empty || 'Nothing to show for this selection.')); return; }
    const W = host.clientWidth || 500, rowH = 28, H = rows.length * rowH;
    const svg = d3.select(host).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', o.aria);
    const labels = svg.append('g');
    labels.selectAll('text').data(rows).join('text')
      .attr('x', 0).attr('y', (r, i) => i * rowH + rowH / 2).attr('dy', '0.35em').text(o.label);
    let lw = 0;
    labels.selectAll('text').each(function () { lw = Math.max(lw, this.getComputedTextLength()); });
    lw = Math.min(lw + 10, W * (o.labelShare || 0.42));
    labels.selectAll('text').each(function (r) {
      let s = o.label(r); this.textContent = s;
      while (this.getComputedTextLength() > lw - 10 && s.length > 4) { s = s.slice(0, -2); this.textContent = s + '…'; }
      d3.select(this).append('title').text(o.label(r));
    });
    const valW = 56;
    const x = d3.scaleLinear().domain([0, d3.max(rows, o.value) || 1]).range([0, Math.max(40, W - lw - valW)]);
    const g = svg.append('g').attr('transform', `translate(${lw},0)`);
    const tip = tipFor(host);
    const row = g.selectAll('g.r').data(rows).join('g').attr('class', 'r').attr('transform', (r, i) => `translate(0,${i * rowH})`);
    row.append('rect').attr('class', 's1').attr('x', 0).attr('y', 6).attr('height', rowH - 12).attr('rx', 3)
      .attr('width', (r) => Math.max(2, x(o.value(r))));
    row.append('text').attr('class', 'val').attr('x', (r) => x(o.value(r)) + 6).attr('y', rowH / 2).attr('dy', '0.35em').text((r) => o.fmt(o.value(r)));
    row.append('rect').attr('class', 'hit').attr('x', -lw).attr('y', 0).attr('width', W).attr('height', rowH)
      .on('pointermove', (ev, r) => tip.show(ev, o.tip(r))).on('pointerleave', () => tip.hide());
  }

  // Monthly columns, two stacked series.
  function columns(id, months, series, o) {
    const host = document.getElementById(id);
    host.replaceChildren();
    const total = (m) => series.reduce((s, k) => s + m[k.key], 0);
    if (!months.length || !d3.max(months, total)) { host.appendChild(el('div', 'empty', o.empty || 'Nothing to show for this selection.')); return; }
    const W = host.clientWidth || 600, H = o.height || 220, m = { t: 10, r: 4, b: 34, l: 30 };
    const svg = d3.select(host).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', o.aria);
    const x = d3.scaleBand().domain(months.map((d) => d.key)).range([m.l, W - m.r]).paddingInner(0.18).paddingOuter(0.05);
    const y = d3.scaleLinear().domain([0, d3.max(months, total)]).nice(4).range([H - m.b, m.t]);
    const gy = svg.append('g').attr('class', 'grid');
    for (const tv of y.ticks(4)) {
      gy.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(tv)).attr('y2', y(tv));
      svg.append('text').attr('x', m.l - 6).attr('y', y(tv)).attr('dy', '0.35em').attr('text-anchor', 'end').text(fmtInt(tv));
    }
    const bw = x.bandwidth();
    const every = bw >= 30 ? 1 : bw >= 14 ? 2 : 3;
    months.forEach((d, i) => {
      const isJan = d.key.getUTCMonth() === 0;
      if (i % every === 0 || isJan) {
        svg.append('text').attr('x', x(d.key) + bw / 2).attr('y', H - m.b + 15).attr('text-anchor', 'middle').text(d3.utcFormat('%b')(d.key));
      }
      if (isJan || i === 0) svg.append('text').attr('x', x(d.key) + bw / 2).attr('y', H - m.b + 29).attr('text-anchor', 'middle').text(d3.utcFormat('%Y')(d.key));
    });
    const tip = tipFor(host);
    const col = svg.selectAll('g.col').data(months).join('g').attr('class', 'col');
    col.each(function (d) {
      const g = d3.select(this);
      let base = 0;
      series.forEach((s) => {
        const v = d[s.key];
        if (v > 0) {
          const y0 = y(base), y1 = y(base + v);
          const gap = base > 0 ? 2 : 0;
          g.append('rect').attr('class', s.cls).attr('x', x(d.key)).attr('width', bw)
            .attr('y', y1).attr('height', Math.max(1, y0 - y1 - gap)).attr('rx', Math.min(3, bw / 4));
        }
        base += v;
      });
      if (o.labelTotals && bw >= 18 && base > 0) {
        g.append('text').attr('class', 'val').attr('x', x(d.key) + bw / 2).attr('y', y(base) - 5).attr('text-anchor', 'middle').text(fmtInt(base));
      }
      g.append('rect').attr('class', 'hit').attr('x', x(d.key) - 2).attr('width', bw + 4).attr('y', m.t).attr('height', H - m.b - m.t)
        .on('pointermove', (ev) => tip.show(ev, o.tip(d))).on('pointerleave', () => tip.hide());
    });
  }

  function legend(id, items) {
    const host = document.getElementById(id);
    host.replaceChildren();
    for (const [cls, label] of items) { const s = el('span'); s.append(el('i', cls), document.createTextNode(label)); host.appendChild(s); }
  }

  // ---------- more chart types for the sales insights ----------
  const signPct = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Math.round(v)) + '%';
  const pctOf = (a, b) => (b ? Math.round((a / b) * 100) : 0) + '%';

  // Write a takeaway sentence; names in other scripts go in <bdi> so the sentence reads in order.
  function say(id, parts) {
    const host = document.getElementById(id);
    if (!host) return;
    host.replaceChildren();
    for (const p of parts) {
      if (p && typeof p === 'object') { const b = el('bdi', null, p.name); host.appendChild(b); }
      else host.appendChild(document.createTextNode(p));
    }
  }
  function fit(svgText, text, width) {
    let s = text; svgText.textContent = s;
    while (svgText.getComputedTextLength() > width && s.length > 4) { s = s.slice(0, -2); svgText.textContent = s + '…'; }
    d3.select(svgText).append('title').text(text);
  }
  function emptyMsg(host, msg) { host.appendChild(el('div', 'empty', msg || 'Nothing to show for this selection.')); }

  // Vertical bars over categories; a label may be two lines ([top, bottom]).
  function vbars(id, bars, o) {
    const host = document.getElementById(id);
    host.replaceChildren();
    if (!bars.length || !d3.max(bars, (b) => b.value)) { emptyMsg(host, o.empty); return; }
    const W = host.clientWidth || 500, H = o.height || 210, m = { t: 18, r: 4, b: 36, l: 30 };
    const svg = d3.select(host).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', o.aria);
    const x = d3.scaleBand().domain(bars.map((b, i) => i)).range([m.l, W - m.r]).paddingInner(0.18).paddingOuter(0.05);
    const y = d3.scaleLinear().domain([0, d3.max(bars, (b) => b.value)]).nice(4).range([H - m.b, m.t]);
    const gy = svg.append('g').attr('class', 'grid');
    for (const tv of y.ticks(4)) {
      gy.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(tv)).attr('y2', y(tv));
      svg.append('text').attr('x', m.l - 6).attr('y', y(tv)).attr('dy', '0.35em').attr('text-anchor', 'end').text(fmtInt(tv));
    }
    const bw = x.bandwidth();
    const tip = tipFor(host);
    bars.forEach((b, i) => {
      const g = svg.append('g').attr('class', 'col');
      if (b.value > 0) g.append('rect').attr('class', b.cls || 's1').attr('x', x(i)).attr('width', bw).attr('y', y(b.value)).attr('height', y(0) - y(b.value)).attr('rx', Math.min(3, bw / 4));
      if (bw >= 16) g.append('text').attr('class', 'val').attr('x', x(i) + bw / 2).attr('y', y(b.value) - 5).attr('text-anchor', 'middle').text(fmtInt(b.value));
      const lab = Array.isArray(b.label) ? b.label : [b.label];
      lab.forEach((l, j) => svg.append('text').attr('x', x(i) + bw / 2).attr('y', H - m.b + 15 + j * 13).attr('text-anchor', 'middle').text(l));
      g.append('rect').attr('class', 'hit').attr('x', x(i) - 2).attr('width', bw + 4).attr('y', m.t).attr('height', H - m.b - m.t)
        .on('pointermove', (ev) => tip.show(ev, b.tip)).on('pointerleave', () => tip.hide());
    });
  }

  // Horizontal bars either side of zero: below zero = cheaper (series 1), above = dearer (series 2).
  function dbar(id, rows, o) {
    const host = document.getElementById(id);
    host.replaceChildren();
    if (!rows.length) { emptyMsg(host, o.empty); return; }
    const W = host.clientWidth || 500, rowH = 28, top = 22, H = rows.length * rowH + top;
    const svg = d3.select(host).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', o.aria);
    const lw = Math.min(160, W * 0.34);
    const vals = rows.map(o.value);
    const lo = Math.min(0, d3.min(vals)), hi = Math.max(0, d3.max(vals));
    const x = d3.scaleLinear().domain([lo, hi]).nice(4).range([lw + 36, W - 40]);
    const gy = svg.append('g').attr('class', 'grid');
    for (const tv of x.ticks(5)) {
      gy.append('line').attr('x1', x(tv)).attr('x2', x(tv)).attr('y1', top - 4).attr('y2', H);
      svg.append('text').attr('x', x(tv)).attr('y', 10).attr('text-anchor', 'middle').text(signPct(tv));
    }
    svg.append('line').attr('class', 'zero').attr('x1', x(0)).attr('x2', x(0)).attr('y1', top - 4).attr('y2', H);
    const tip = tipFor(host);
    rows.forEach((r, i) => {
      const v = o.value(r), y0 = top + i * rowH;
      const t = svg.append('text').attr('x', 0).attr('y', y0 + rowH / 2).attr('dy', '0.35em');
      fit(t.node(), o.label(r), lw - 6);
      svg.append('rect').attr('class', v < 0 ? 's1' : 's2').attr('x', Math.min(x(0), x(v))).attr('width', Math.max(2, Math.abs(x(v) - x(0))))
        .attr('y', y0 + 6).attr('height', rowH - 12).attr('rx', 3);
      svg.append('text').attr('class', 'val').attr('x', v < 0 ? x(v) - 5 : x(v) + 5).attr('y', y0 + rowH / 2).attr('dy', '0.35em')
        .attr('text-anchor', v < 0 ? 'end' : 'start').text(signPct(v));
      svg.append('rect').attr('class', 'hit').attr('x', 0).attr('y', y0).attr('width', W).attr('height', rowH)
        .on('pointermove', (ev) => tip.show(ev, o.tip(r))).on('pointerleave', () => tip.hide());
    });
  }

  // One dot per row on a shared scale from 0, with a thin stem; values past o.max sit at the edge.
  function dots(id, rows, o) {
    const host = document.getElementById(id);
    host.replaceChildren();
    if (!rows.length) { emptyMsg(host, o.empty); return; }
    const W = host.clientWidth || 500, rowH = 26, top = 22, H = rows.length * rowH + top;
    const svg = d3.select(host).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', o.aria);
    const lw = Math.min(260, W * 0.42);
    const x = d3.scaleLinear().domain([0, o.max]).range([lw + 8, W - 50]).clamp(true);
    const gy = svg.append('g').attr('class', 'grid');
    for (const tv of x.ticks(4)) {
      gy.append('line').attr('x1', x(tv)).attr('x2', x(tv)).attr('y1', top - 4).attr('y2', H);
      svg.append('text').attr('x', x(tv)).attr('y', 10).attr('text-anchor', 'middle').text(tv === 0 ? o.zeroLabel || '0' : (tv === o.max ? tv + '%+' : tv + '%'));
    }
    const tip = tipFor(host);
    rows.forEach((r, i) => {
      const v = o.value(r), y0 = top + i * rowH + rowH / 2;
      const t = svg.append('text').attr('x', 0).attr('y', y0).attr('dy', '0.35em');
      fit(t.node(), o.label(r), lw - 6);
      if (v == null) return;
      svg.append('line').attr('class', 'stem').attr('x1', x(0)).attr('x2', x(v)).attr('y1', y0).attr('y2', y0);
      svg.append('circle').attr('class', 'dot ' + o.cls(r)).attr('cx', x(v)).attr('cy', y0).attr('r', 6);
      svg.append('text').attr('class', 'val').attr('x', x(v) + 10).attr('y', y0).attr('dy', '0.35em').text(v > o.max ? Math.round(v) + '%' : v === 0 ? 'cheapest' : Math.round(v) + '%');
      svg.append('rect').attr('class', 'hit').attr('x', 0).attr('y', y0 - rowH / 2).attr('width', W).attr('height', rowH)
        .on('pointermove', (ev) => tip.show(ev, o.tip(r))).on('pointerleave', () => tip.hide());
    });
  }

  // Two-sided bars from a centre line: left and right counts per row.
  function butterfly(id, rows, o) {
    const host = document.getElementById(id);
    host.replaceChildren();
    if (!rows.length) { emptyMsg(host, o.empty); return; }
    const W = host.clientWidth || 500, rowH = 28, top = 24, H = rows.length * rowH + top;
    const svg = d3.select(host).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', o.aria);
    const lw = Math.min(250, W * 0.4);
    const half = (W - lw - 8) / 2, cx = lw + 8 + half;
    const max = d3.max(rows, (r) => Math.max(o.left(r), o.right(r))) || 1;
    const s = d3.scaleLinear().domain([0, max]).range([0, half - 26]);
    svg.append('text').attr('x', cx - 6).attr('y', 11).attr('text-anchor', 'end').text(o.leftLabel);
    svg.append('text').attr('x', cx + 6).attr('y', 11).text(o.rightLabel);
    svg.append('line').attr('class', 'zero').attr('x1', cx).attr('x2', cx).attr('y1', top - 4).attr('y2', H);
    const tip = tipFor(host);
    rows.forEach((r, i) => {
      const y0 = top + i * rowH, L = o.left(r), R = o.right(r);
      const t = svg.append('text').attr('x', 0).attr('y', y0 + rowH / 2).attr('dy', '0.35em');
      fit(t.node(), o.label(r), lw - 6);
      if (L) svg.append('rect').attr('class', 's2').attr('x', cx - 1 - s(L)).attr('width', s(L)).attr('y', y0 + 6).attr('height', rowH - 12).attr('rx', 3);
      if (R) svg.append('rect').attr('class', 's1').attr('x', cx + 1).attr('width', s(R)).attr('y', y0 + 6).attr('height', rowH - 12).attr('rx', 3);
      svg.append('text').attr('class', 'val').attr('x', cx - 6 - s(L)).attr('y', y0 + rowH / 2).attr('dy', '0.35em').attr('text-anchor', 'end').text(L);
      svg.append('text').attr('class', 'val').attr('x', cx + 6 + s(R)).attr('y', y0 + rowH / 2).attr('dy', '0.35em').text(R);
      svg.append('rect').attr('class', 'hit').attr('x', 0).attr('y', y0).attr('width', W).attr('height', rowH)
        .on('pointermove', (ev) => tip.show(ev, o.tip(r))).on('pointerleave', () => tip.hide());
    });
  }

  // Grid of counts: rows × columns, shade by count, outline where o.mark(cell) is true.
  function heat(id, rowKeys, colKeys, cell, o) {
    const host = document.getElementById(id);
    host.replaceChildren();
    if (!rowKeys.length || !colKeys.length) { emptyMsg(host, o.empty); return; }
    const W = host.clientWidth || 600;
    const lw = Math.min(240, W * 0.36);
    const cw = Math.max(22, Math.min(54, (W - lw - 48) / colKeys.length));
    const top = 74, ch = 28, H = top + rowKeys.length * ch;
    const svg = d3.select(host).append('svg').attr('width', Math.min(W, lw + cw * colKeys.length + 48)).attr('height', H).attr('role', 'img').attr('aria-label', o.aria);
    let max = 1;
    for (const r of rowKeys) for (const c of colKeys) max = Math.max(max, cell(r, c).n);
    colKeys.forEach((c, j) => {
      const t = svg.append('text').attr('class', o.colClass ? o.colClass(c) : null)
        .attr('transform', `translate(${lw + j * cw + cw / 2 + 4},${top - 8}) rotate(-45)`).text(o.colLabel ? o.colLabel(c) : c);
      t.append('title').text(o.colLabel ? o.colLabel(c) : c);
    });
    const tip = tipFor(host);
    rowKeys.forEach((r, i) => {
      const y0 = top + i * ch;
      const t = svg.append('text').attr('x', 0).attr('y', y0 + ch / 2).attr('dy', '0.35em');
      fit(t.node(), o.rowLabel ? o.rowLabel(r) : r, lw - 8);
      colKeys.forEach((c, j) => {
        const v = cell(r, c), x0 = lw + j * cw;
        const rect = svg.append('rect').attr('x', x0 + 1.5).attr('y', y0 + 1.5).attr('width', cw - 3).attr('height', ch - 3).attr('rx', 4);
        if (v.n) {
          rect.attr('class', 'heat').attr('fill-opacity', 0.18 + 0.82 * (v.n / max));
          svg.append('text').attr('class', v.n / max > 0.55 ? 'heat-lab on' : 'heat-lab').attr('x', x0 + cw / 2).attr('y', y0 + ch / 2).attr('dy', '0.35em').attr('text-anchor', 'middle').text(v.n);
        } else rect.attr('class', 'heat-0');
        if (o.mark && o.mark(v)) svg.append('rect').attr('class', 'heat-mark').attr('x', x0 + 2.5).attr('y', y0 + 2.5).attr('width', cw - 5).attr('height', ch - 5).attr('rx', 3);
        svg.append('rect').attr('class', 'hit').attr('x', x0).attr('y', y0).attr('width', cw).attr('height', ch)
          .on('pointermove', (ev) => tip.show(ev, o.tip(r, c, v))).on('pointerleave', () => tip.hide());
      });
    });
  }

  // Scatter with sized circles and a few named points.
  function scatter(id, rows, o) {
    const host = document.getElementById(id);
    host.replaceChildren();
    if (rows.length < 2) { emptyMsg(host, o.empty); return; }
    const W = host.clientWidth || 600, H = o.height || 320, m = { t: 16, r: 16, b: 40, l: 44 };
    const svg = d3.select(host).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', o.aria);
    const x = d3.scaleLinear().domain([0, d3.max(rows, o.x)]).nice(5).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([0, d3.max(rows, o.y)]).nice(4).range([H - m.b, m.t]);
    const r = d3.scaleSqrt().domain([0, d3.max(rows, o.r)]).range([3, 16]);
    const g = svg.append('g').attr('class', 'grid');
    for (const tv of x.ticks(5)) { g.append('line').attr('x1', x(tv)).attr('x2', x(tv)).attr('y1', m.t).attr('y2', H - m.b); svg.append('text').attr('x', x(tv)).attr('y', H - m.b + 15).attr('text-anchor', 'middle').text(o.xfmt(tv)); }
    for (const tv of y.ticks(4)) { g.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(tv)).attr('y2', y(tv)); svg.append('text').attr('x', m.l - 6).attr('y', y(tv)).attr('dy', '0.35em').attr('text-anchor', 'end').text(o.yfmt(tv)); }
    svg.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', H - 6).attr('text-anchor', 'middle').text(o.xLabel);
    svg.append('text').attr('transform', `translate(11,${(m.t + H - m.b) / 2}) rotate(-90)`).attr('text-anchor', 'middle').text(o.yLabel);
    const tip = tipFor(host);
    const sorted = [...rows].sort((a, b) => o.r(b) - o.r(a));
    for (const d of sorted) {
      svg.append('circle').attr('class', 'pt').attr('cx', x(o.x(d))).attr('cy', y(o.y(d))).attr('r', r(o.r(d)))
        .on('pointermove', (ev) => tip.show(ev, o.tip(d))).on('pointerleave', () => tip.hide());
    }
    const placed = [];
    for (const d of o.named(rows).sort((a, b) => y(o.y(a)) - y(o.y(b)))) {
      const cx = x(o.x(d)), right = cx > W * 0.6;
      const lx = cx + (right ? -1 : 1) * (r(o.r(d)) + 4);
      const wEst = o.label(d).length * 6.5;
      const x1 = right ? lx - wEst : lx, x2 = right ? lx : lx + wEst;
      let ly = y(o.y(d));
      while (placed.some((p) => p.x1 < x2 && x1 < p.x2 && Math.abs(p.y - ly) < 14)) ly += 14;
      placed.push({ x1, x2, y: ly });
      const t = svg.append('text').attr('class', 'val ptlab').attr('x', lx).attr('y', ly).attr('dy', '0.35em')
        .attr('text-anchor', right ? 'end' : 'start');
      const bd = t.append('tspan'); bd.text(o.label(d));
      t.append('title').text(o.label(d));
    }
  }

  // ---------- sections ----------
  let D = null;
  const TAKE = {};   // the takeaway sentence for each section
  const STAT = {};   // the headline figure for each sales-insight card: [figure, what it counts]

  function drawKpis() {
    const t = byAm(D.tenders);
    const due = byAm(D.renewals).filter(inRenewalWindow);
    const bids = t.filter((r) => r.seniors_it === 'bid' || r.seniors_it === 'won').length;
    const opened = t.filter((r) => String(r.bidders ?? '').trim() !== '').length;
    const value = Math.round(t.reduce((s, r) => s + (parseFloat(r.awarded_value) || 0), 0));
    const entities = new Set(t.map((r) => r.entity)).size;
    setText('k_tenders', fmtInt(t.length));
    setText('k_entities', fmtInt(entities));
    setText('k_value', fmtJod(value));
    setText('k_ren', fmtInt(due.length));
    setText('t_tenders', fmtInt(t.length));
    setText('t_core', fmtInt(t.filter((r) => r.fit === 'core').length));
    setText('t_adj', fmtInt(t.filter((r) => r.fit === 'adjacent').length));
    setText('t_value', short(value));
    setText('t_entities', fmtInt(entities));
    setText('t_bids', fmtInt(bids));
    setText('t_open', fmtInt(opened));
    setText('t_ren', fmtInt(due.length));
    setText('t_renp', fmtInt(due.filter((r) => isTrue(r.partner_brand)).length));
  }

  // ---------- This week: every live opportunity, scored (seneye/build_brief.py) ----------
  const KINDS = { tender: 'Open tender', outside: 'Open tender · outside JONEPS', donor: 'Donor-funded tender', renewal: 'Renewal', plan: 'Planned purchase' };
  const isOpenKind = (r) => r.kind === 'tender' || r.kind === 'outside' || r.kind === 'donor';
  function drawTop() {
    if (!D.top || !document.getElementById('top_table')) return;
    const rows = byAm(D.top);
    const nOpen = rows.filter(isOpenKind).length, nRen = rows.filter((r) => r.kind === 'renewal').length, nPlan = rows.filter((r) => r.kind === 'plan').length;
    say('take_top', rows.length
      ? [`${fmtInt(rows.length)} live opportunities: ${fmtInt(nOpen)} open tenders, ${fmtInt(nRen)} renewals due and ${fmtInt(nPlan)} planned purchases near their request date. The first ten are the ones to look at this week.`]
      : ['Nothing live for this selection.']);
    table('top_table', {
      rows, pageSize: 10, placeholder: 'Search opportunity, entity or reason',
      sort: { key: 'score', dir: -1 },
      search: (r) => [r.title, r.entity, r.why, r.partner_brand, r.area].join(' '),
      filters: [{ id: 'kind', label: 'Type', options: [['', 'All types'], ['open', 'Open tenders'], ['renewal', 'Renewals'], ['plan', 'Planned purchases']],
        test: (r, v) => !v || (v === 'open' ? isOpenKind(r) : r.kind === v) }],
      empty: 'Nothing live for this selection.',
      columns: [
        { key: 'score', label: 'Score', num: true, sortVal: (r) => num(r.score) * 1000 - num(r.rank) },
        { key: 'title', label: 'Opportunity', cls: 'ar wrap', render: (r) => {
          const box = el('span');
          box.appendChild(pill(KINDS[r.kind] || r.kind, isOpenKind(r) ? 'ok' : (r.kind === 'renewal' ? 'warn' : '')));
          box.appendChild(el('br'));
          if (/^https?:\/\//.test(String(r.url || ''))) { const a = el('a', null, r.title); a.href = r.url; a.target = '_blank'; a.rel = 'noopener'; box.appendChild(a); }
          else box.appendChild(document.createTextNode(r.title));
          const pg = ((D.tender_pages || {}).pages || []).find((p) => String(r.url || '').includes('tendNo=' + p.tender_no.split('-')[0] + '&'));
          if (r.kind === 'tender' && pg) {
            const go = el('a', 'tp-link', 'What it asks for'); go.href = '#tender-' + pg.tender_no;
            go.addEventListener('click', () => { const c = document.getElementById('tender-' + pg.tender_no); if (c) c.open = true; });
            box.appendChild(el('br')); box.appendChild(go);
          }
          return box;
        } },
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'when', label: 'When', sortVal: (r) => r.when, render: (r) => (r.when ? (isOpenKind(r) ? 'closes ' + r.when : monthYear(utc(r.when))) : '') },
        { key: 'why', label: 'Why', cls: 'wrap muted' },
      ],
    });
  }

  // ---------- Who to contact (private/leads/build_site_leads.py) ----------
  // contact_points.csv is public. leads_internal.json exists only on the company PC (git ignores it), so the
  // named people below never reach the public site.
  function drawContacts() {
    const mount = document.getElementById('contacts_list');
    if (!mount) return;
    const pts = byAm(D.contact_points || []);
    const inner = D.leads_internal && Array.isArray(D.leads_internal.people) ? D.leads_internal : null;
    const people = inner ? byAm(inner.people) : [];
    const by = new Map();
    const slot = (name) => { if (!by.has(name)) by.set(name, { entity: name, pt: null, people: [] }); return by.get(name); };
    pts.forEach((p) => { slot(p.entity).pt = p; });
    people.forEach((p) => { slot(p.entity).people.push(p); });
    const rows = [...by.values()].sort((a, b) => (b.people.length - a.people.length) || ((b.pt && b.pt.it_unit ? 1 : 0) - (a.pt && a.pt.it_unit ? 1 : 0)) || a.entity.localeCompare(b.entity, 'ar'));
    const withUnit = pts.filter((p) => p.it_unit).length;
    say('take_contacts', rows.length
      ? [`${fmtInt(pts.length)} ${pts.length === 1 ? 'entity has' : 'entities have'} a published contact point; for ${fmtInt(withUnit)} we know the official name of the IT unit to ask for.`,
        inner ? ` Internal file on this computer: ${fmtInt(people.length)} named ${people.length === 1 ? 'person' : 'people'} at ${fmtInt(new Set(people.map((p) => p.entity)).size)} entities, read on ${inner.built}.` : ' Named people are kept in an internal file and are not shown on this site.']
      : ['No contact points for this selection.']);
    mount.replaceChildren();
    const tone = { 'CONFIRMED AT SOURCE': ['confirmed at source', 'ok'], 'FROM A TENDER DOCUMENT': ['from a tender document', 'warn'], 'NOT CONFIRMED': ['not confirmed', 'bad'] };
    rows.forEach((r) => {
      const card = el('details', 'details card tp');
      const sum = el('summary'); const head = el('span', 'tp-head'); const t = el('b', null, r.entity); t.dir = 'auto'; head.appendChild(t);
      const bits = [];
      if (r.pt && r.pt.it_unit) bits.push('IT unit named');
      if (r.pt && r.pt.switchboard) bits.push('switchboard');
      const boxes = r.pt && r.pt.mailboxes ? r.pt.mailboxes.split(';').map((s) => s.trim()).filter(Boolean) : [];
      if (boxes.length) bits.push(`${boxes.length} ${boxes.length === 1 ? 'mailbox' : 'mailboxes'}`);
      head.appendChild(el('span', 'muted', bits.join(' · '))); sum.appendChild(head);
      if (r.people.length) sum.appendChild(pill(`${r.people.length} named, internal`, 'ok'));
      card.appendChild(sum);
      const body = el('div', 'tp-body'); const dl = el('dl', 'tp-facts');
      const put = (k, v) => { if (!v) return; const c = el('div'); c.appendChild(el('dt', 'muted', k)); const dd = el('dd', null, v); dd.dir = 'auto'; c.appendChild(dd); dl.appendChild(c); };
      if (r.pt) { put('Ask for', r.pt.it_unit); put('Switchboard', r.pt.switchboard); put('Published mailboxes', boxes.join(', ')); put('Source', r.pt.source); }
      body.appendChild(dl);
      if (r.people.length) {
        body.appendChild(el('h4', null, 'Named contacts (internal file, not published)'));
        const ul = el('ul', 'tp-riv');
        r.people.forEach((p) => {
          const li = el('li'); const b = el('b', null, p.name); b.dir = 'auto'; li.appendChild(b);
          li.appendChild(el('span', null, ` ${p.role}. `));
          const tn = tone[p.label] || [String(p.label || '').toLowerCase(), 'warn']; li.appendChild(pill(tn[0], tn[1]));
          const how = [p.email, p.phone].filter(Boolean).join(', ');
          if (how) { const c = el('div', null, how); c.dir = 'auto'; li.appendChild(c); }
          const note = el('div', 'muted', `${p.status} Source: ${p.source}, ${p.source_date}.`); note.dir = 'auto'; li.appendChild(note);
          if (/^https?:\/\//.test(p.link || '')) { const a = el('a', null, 'Open the source'); a.href = p.link; a.target = '_blank'; a.rel = 'noopener'; li.appendChild(a); }
          ul.appendChild(li);
        });
        body.appendChild(ul);
      }
      card.appendChild(body); mount.appendChild(card);
    });
  }

  // ---------- Open tender pages (seneye/build_tender_pages.py) ----------
  function drawPages() {
    const mount = document.getElementById('pages_list');
    if (!mount) return;
    const today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 16).replace('T', ' ');   // Amman time
    const src = D.tender_pages || {};
    const rows = byAm(src.pages || []).filter((p) => (p.closes.length > 10 ? p.closes >= today : p.closes >= today.slice(0, 10)));
    const day = (s) => { const d = new Date(s.slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? s : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) + (s.length > 10 ? ', ' + s.slice(11) : ''); };
    const left = (s) => Math.round((Date.parse(s.slice(0, 10)) - Date.parse(today.slice(0, 10))) / 864e5);
    say('take_pages', rows.length
      ? [`${fmtInt(rows.length)} ${rows.length === 1 ? 'tender is' : 'tenders are'} open in our solution areas. The next one closes ${day(rows[0].closes)}.`, src.built ? ` Read on ${day(src.built)}.` : '']
      : [src.built ? `No open tenders for this selection. Read on ${day(src.built)}.` : 'No tender pages yet.']);
    mount.replaceChildren();
    const list = (title, items, cls) => {
      if (!items || !items.length) return null;
      const b = el('div', 'tp-col ' + (cls || '')); b.appendChild(el('h4', null, title));
      const u = el('ul'); items.forEach((t) => u.appendChild(el('li', null, t))); b.appendChild(u); return b;
    };
    rows.forEach((p, i) => {
      const card = el('details', 'details card tp'); card.id = 'tender-' + p.tender_no; if (i === 0 && rows.length < 3) card.open = true;
      const n = left(p.closes);
      const sum = el('summary');
      const head = el('span', 'tp-head'); const t = el('b', null, p.title); t.dir = 'auto'; head.appendChild(t);
      const e = el('span', 'muted', p.entity); e.dir = 'auto'; head.appendChild(e); sum.appendChild(head);
      sum.appendChild(pill(n <= 0 ? 'closes today' : n === 1 ? '1 day left' : `${n} days left`, n <= 7 ? 'warn' : 'ok'));
      card.appendChild(sum);
      const body = el('div', 'tp-body');
      if (p.title_en) body.appendChild(el('p', 'muted', p.title_en));
      const dl = el('dl', 'tp-facts');
      const put = (k, v, where) => {
        if (!v) return; const cell = el('div'); cell.appendChild(el('dt', 'muted', k)); const dd = el('dd', null, v);
        if (where) { const w = el('span', 'muted', ` page ${where.page}`); w.title = `${where.doc}: ${where.quote}`; dd.appendChild(w); }
        cell.appendChild(dd); dl.appendChild(cell);
      };
      put('Offers close', day(p.closes)); put('Questions until', p.questions_until ? day(p.questions_until) : ''); put('Offers from', p.offers_from ? day(p.offers_from) : '');
      put('Bid bond', p.bid_bond || 'not found'); put('Tender copy', p.copy_price); put('Offer stays valid', p.offer_valid);
      (p.facts || []).forEach((f) => put(f.label, f.value, f));
      put('Joint bids', p.joint_bids === 'yes' ? 'allowed' : p.joint_bids === 'no' ? 'not listed as allowed' : '');
      put('Solution area', p.area); put('Brands named', (p.brands || []).join(', '));
      body.appendChild(dl);
      if ((p.demands || []).length) {
        body.appendChild(el('h4', null, 'What bidders must show'));
        const ul = el('ul', 'tp-dem');
        p.demands.forEach((d) => {
          const li = el('li'); li.appendChild(el('b', null, d.label));
          li.appendChild(el('span', 'muted', ` ${d.doc}, page ${d.page}`));
          const q = el('blockquote', null, d.quote); q.dir = 'auto'; li.appendChild(q); ul.appendChild(li);
        });
        body.appendChild(ul);
      }
      const cols = el('div', 'tp-cols');
      [list('Speaks for bidding', p.for, 'ok'), list('Speaks against', p.against, 'bad'), list('Check first', p.unknown, 'warn')].forEach((c) => c && cols.appendChild(c));
      body.appendChild(cols);
      if ((p.rivals || []).length) {
        body.appendChild(el('h4', null, 'Who usually bids for this kind of work'));
        const ul = el('ul', 'tp-riv');
        p.rivals.forEach((r) => {
          const li = el('li'); const b = el('b', null, r.name); b.dir = 'auto'; li.appendChild(b);
          const bits = [`${r.bids} similar ${r.bids === 1 ? 'bid' : 'bids'}, ${r.won} won`];
          if (r.brand) bits.push(`${r.brand} on the same brand`);
          if (r.here) bits.push(`${r.here} at this buyer`);
          li.appendChild(el('span', 'muted', ' ' + bits.join(' · '))); ul.appendChild(li);
        });
        body.appendChild(ul);
      }
      if ((p.previous || []).length) {
        body.appendChild(el('h4', null, 'Earlier contracts like this at the same buyer'));
        const ul = el('ul', 'tp-riv');
        p.previous.forEach((r) => {
          const li = el('li'); const b = el('b', null, r.title); b.dir = 'auto'; li.appendChild(b);
          li.appendChild(el('span', 'muted', ` ${r.date} · ${fmtInt(r.value)} JOD · ${r.winner}`)); ul.appendChild(li);
        });
        body.appendChild(ul);
      }
      const foot = el('p', 'muted'); foot.appendChild(document.createTextNode('JONEPS ')); foot.appendChild(tenderNo({ tender_no: p.tender_no, joneps_url: p.url }));
      body.appendChild(foot); card.appendChild(body); mount.appendChild(card);
    });
    if (!rows.length) mount.appendChild(el('div', 'card empty', 'No open tenders for this selection.'));
    const want = decodeURIComponent(location.hash.slice(1));
    if (want.startsWith('tender-')) { const c = document.getElementById(want); if (c) { c.open = true; c.scrollIntoView(); } }
  }

  function drawRenewals() {
    const rows = byAm(D.renewals).filter(inRenewalWindow);
    const start = d3.utcMonth.floor(new Date(now - 60 * DAY));
    const end = d3.utcMonth.offset(d3.utcMonth.floor(new Date(now + 365 * DAY)), 1);
    const months = d3.utcMonth.range(start, end).map((k) => ({ key: k, partner: 0, other: 0, list: [] }));
    const idx = new Map(months.map((mm, i) => [+mm.key, i]));
    for (const r of rows) {
      const i = idx.get(+d3.utcMonth.floor(utc(r.expected_tender)));
      if (i == null) continue;
      months[i][isTrue(r.partner_brand) ? 'partner' : 'other'] += 1; months[i].list.push(r);
    }
    {
      const partner = rows.filter((r) => isTrue(r.partner_brand)).length;
      const busiest = [...months].sort((a, b) => (b.partner + b.other) - (a.partner + a.other))[0];
      const overdue = rows.filter((r) => utc(r.expected_tender).getTime() < now).length;
      const openNow = rows.filter((r) => r.stage === 'open now').length;
      const assumed = rows.filter((r) => isTrue(r.term_assumed)).length;
      say('take_renewals', rows.length
        ? [`${fmtInt(rows.length)} contracts should come up for renewal in the next 12 months, ${fmtInt(partner)} of them on Seniors IT partner brands.`,
          busiest && busiest.partner + busiest.other > 0 ? ` The busiest month is ${monthYear(busiest.key)}, with ${busiest.partner + busiest.other}.` : '',
          openNow ? ` ${openNow} ${openNow === 1 ? 'is' : 'are'} out to tender right now.` : '',
          overdue ? ` ${overdue} look already due, so the buyer may be preparing the tender now.` : '',
          assumed ? ` ${assumed} of the dates assume a one-year term because none was found.` : '']
        : ['No renewals expected in the next 12 months for this selection.']);
    }
    legend('ren_legend', [['s1', 'Seniors IT partner brand'], ['s2', 'Other brand']]);
    columns('ren_chart', months, [{ key: 'partner', cls: 's1' }, { key: 'other', cls: 's2' }], {
      aria: 'Renewals expected per month over the next 12 months, split by partner brand',
      labelTotals: true, height: 210, empty: 'No renewals expected in the next 12 months for this selection.',
      tip: (d) => {
        const lines = [monthYear(d.key), `${d.partner + d.other} renewals: ${d.partner} partner brand, ${d.other} other`];
        const val = d.list.reduce((s, r) => s + (num(r.last_value) || 0), 0);
        if (val) lines.push(`Last value together: ${fmtJod(val)} JOD`);
        return lines;
      },
    });
    table('ren_table', {
      rows, pageSize: 10, placeholder: 'Search entity, contract, brand or incumbent',
      sort: { key: 'stage', dir: 1 },
      search: (r) => [r.entity, r.title, r.brand, r.incumbent, r.tender_no, r.area, r.stage].join(' '),
      filters: [{ id: 'brand', label: 'Brand', options: [['', 'All brands'], ['p', 'Partner brands'], ['o', 'Other brands']],
        test: (r, v) => !v || (v === 'p') === isTrue(r.partner_brand) },
        { id: 'stage', label: 'Stage', options: [['', 'Any stage'], ['open now', 'Out to tender now'], ['due', 'Due'], ['next 90 days', 'Next 90 days'], ['later', 'Later']],
          test: (r, v) => !v || r.stage === v }],
      empty: 'No renewals expected in the next 12 months for this selection.',
      columns: [
        { key: 'stage', label: 'Stage', sortVal: (r) => stageRank(r) * 1e13 + utc(r.expected_tender).getTime(), render: (r) => {
          const s = STAGE[r.stage] || STAGE.later;
          if (r.stage === 'open now' && /^https:\/\/www\.joneps\.gov\.jo\//.test(String(r.successor_url || ''))) {
            const a = el('a', 'pill ok', s[0] + (r.successor_deadline ? ' · closes ' + r.successor_deadline : '')); a.href = r.successor_url; a.target = '_blank'; a.rel = 'noopener'; return a;
          }
          return pill(s[0], s[1]);
        } },
        { key: 'expected_tender', label: 'Expected tender', date: true, sortVal: (r) => r.expected_tender, render: (r) => {
          const d = utc(r.expected_tender);
          const txt = monthYear(d) + (isTrue(r.term_assumed) ? ' *' : '');
          return d.getTime() < now ? pill(txt + ' · due', 'warn') : txt;
        } },
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'title', label: 'Contract', cls: 'ar wrap' },
        { key: 'brand', label: 'Brand', sortVal: (r) => r.brand, render: brandCell },
        { key: 'last_value', label: 'Last value (JOD)', num: true, sortVal: (r) => num(r.last_value), render: (r) => jod(r.last_value) },
        { key: 'incumbent', label: 'Incumbent', cls: 'ar wrap' },
        { key: 'term_source', label: 'Term from', cls: 'muted' },
        { key: 'tender_no', label: 'Last tender', render: tenderNo },
      ],
    });
  }

  function drawMarket() {
    const t = byAm(D.tenders);
    const months = d3.utcMonth.range(new Date(Date.UTC(2025, 0, 1)), d3.utcMonth.offset(d3.utcMonth.floor(new Date(now)), 1))
      .map((k) => ({ key: k, core: 0, adjacent: 0 }));
    const idx = new Map(months.map((mm, i) => [+mm.key, i]));
    for (const r of t) {
      const i = idx.get(+d3.utcMonth.floor(utc(r.published)));
      if (i != null && (r.fit === 'core' || r.fit === 'adjacent')) months[i][r.fit] += 1;
    }
    legend('month_legend', [['s1', 'Core fit'], ['s2', 'Adjacent fit']]);
    columns('month_chart', months, [{ key: 'core', cls: 's1' }, { key: 'adjacent', cls: 's2' }], {
      aria: 'In-scope tenders published per month, core and adjacent', height: 230,
      tip: (d) => [monthYear(d.key), `${d.core + d.adjacent} tenders: ${d.core} core, ${d.adjacent} adjacent`],
    });

    const m = new Map();
    for (const r of t) {
      const k = r.area || 'Other';
      const o = m.get(k) || { area: k, value: 0, tenders: 0, core: 0 };
      o.value += parseFloat(r.awarded_value) || 0; o.tenders += 1; if (r.fit === 'core') o.core += 1; m.set(k, o);
    }
    const areas = [...m.values()].map((o) => ({ ...o, value: Math.round(o.value) }));
    {
      const topV = [...areas].sort((a, b) => b.value - a.value)[0];
      const topN = [...areas].sort((a, b) => b.tenders - a.tenders)[0];
      const busy = [...months].sort((a, b) => (b.core + b.adjacent) - (a.core + a.adjacent))[0];
      say('take_market', topV && topV.value > 0
        ? [`${topV.area} took the most money, ${short(topV.value)} JOD`, topN && topN.area !== topV.area ? `, while ${topN.area} had the most tenders (${topN.tenders})` : '', '.',
          busy ? ` The busiest month was ${monthYear(busy.key)}, with ${busy.core + busy.adjacent} tenders.` : '']
        : ['No in-scope tenders for this selection.']);
    }
    hbar('area_chart', areas.filter((r) => r.value > 0).sort((a, b) => b.value - a.value).slice(0, 12), {
      aria: 'Awarded value by solution area, largest first', label: (r) => r.area, value: (r) => r.value, fmt: short,
      tip: (r) => [r.area, `${fmtJod(r.value)} JOD awarded`, `${r.tenders} tenders`],
      empty: 'No awarded value for this selection.',
    });
    hbar('area_count_chart', areas.sort((a, b) => b.tenders - a.tenders).slice(0, 12), {
      aria: 'Number of in-scope tenders by solution area, largest first', label: (r) => r.area, value: (r) => r.tenders, fmt: fmtInt,
      tip: (r) => [r.area, `${r.tenders} tenders (${r.core} core)`, `${fmtJod(r.value)} JOD awarded`],
    });
  }

  function drawEntities() {
    const rows = byAm(D.coverage);
    const top = [...rows].filter((r) => (num(r.awarded_value) || 0) > 0).sort((a, b) => num(b.awarded_value) - num(a.awarded_value)).slice(0, 12);
    hbar('ent_chart', top, {
      aria: 'Top entities by awarded value, largest first', label: (r) => r.entity, value: (r) => num(r.awarded_value), fmt: short, labelShare: 0.5,
      tip: (r) => [r.entity, `${fmtJod(num(r.awarded_value))} JOD across ${r.it_tenders} tenders (${r.core_tenders} core)`,
        `Seniors IT bids: ${r.seniors_it_bids || 0}, wins: ${r.seniors_it_wins || 0}`, r.main_winner ? `Won most: ${r.main_winner}` : ''].filter(Boolean),
      empty: 'No awarded value for this selection.',
    });
    {
      const gap = rows.filter((r) => (num(r.core_tenders) || 0) > 0 && !(num(r.seniors_it_bids) > 0));
      const bid = rows.filter((r) => num(r.seniors_it_bids) > 0).length;
      say('take_entities', top.length
        ? [{ name: top[0].entity }, ` spent the most, ${short(num(top[0].awarded_value))} JOD. Seniors IT has bid at ${bid} of ${rows.length} buying entities; ${gap.length} others published core tenders with no Seniors IT bid on record.`]
        : ['No awarded value for this selection.']);
    }
    const maxV = d3.max(rows, (r) => num(r.awarded_value)) || 1;
    table('ent_table', {
      rows, pageSize: 15, placeholder: 'Search entity or winner',
      sort: { key: 'awarded_value', dir: -1 },
      search: (r) => [r.entity, r.main_winner, r.account_manager, r.category].join(' '),
      filters: [{ id: 'cov', label: 'Coverage', options: [['', 'All entities'], ['gap', 'Core tenders, no Seniors IT bid'], ['bid', 'Seniors IT has bid']],
        test: (r, v) => !v || (v === 'gap' ? (num(r.core_tenders) || 0) > 0 && !(num(r.seniors_it_bids) > 0) : num(r.seniors_it_bids) > 0) }],
      columns: [
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'account_manager', label: 'Account manager', cls: 'muted', sortVal: (r) => r.account_manager },
        { key: 'it_tenders', label: 'Tenders', num: true, sortVal: (r) => num(r.it_tenders) },
        { key: 'core_tenders', label: 'Core', num: true, sortVal: (r) => num(r.core_tenders) },
        { key: 'awarded_value', label: 'Awarded (JOD)', num: true, sortVal: (r) => num(r.awarded_value), render: (r) => {
          const d = el('div', 'bar-cell'); const i = el('i'); i.style.width = Math.round(60 * (num(r.awarded_value) || 0) / maxV) + 'px';
          d.append(i, document.createTextNode(jod(r.awarded_value) || '0')); return d;
        } },
        { key: 'seniors_it_bids', label: 'SIT bids', num: true, sortVal: (r) => num(r.seniors_it_bids), render: (r) => {
          const n = num(r.seniors_it_bids) || 0;
          return n === 0 && (num(r.core_tenders) || 0) > 0 ? pill('none', 'warn') : String(n);
        } },
        { key: 'seniors_it_wins', label: 'SIT wins', num: true, sortVal: (r) => num(r.seniors_it_wins) },
        { key: 'main_winner', label: 'Won most', cls: 'ar wrap' },
      ],
    });
  }

  function drawCompetitors() {
    const rows = D.competitors;
    const top = rows.filter((r) => (num(r.won_value_2025_26) || 0) > 0).sort((a, b) => num(b.won_value_2025_26) - num(a.won_value_2025_26)).slice(0, 10);
    {
      const beat = rows.filter((r) => num(r.beat_seniors_it) > 0).length;
      say('take_competitors', top.length
        ? [{ name: top[0].name }, ` won the most in 2025–26, ${short(num(top[0].won_value_2025_26))} JOD`,
          top[1] ? ['; next was ', { name: top[1].name }, ` with ${short(num(top[1].won_value_2025_26))} JOD`] : [], `. ${beat} companies have beaten Seniors IT in a tender.`].flat()
        : ['No competitor won value in 2025–26.']);
    }
    hbar('comp_chart', top, {
      aria: 'Companies by value won in 2025–26, top 10', label: (r) => r.name, value: (r) => num(r.won_value_2025_26), fmt: short, labelShare: 0.5,
      tip: (r) => {
        const w = num(r.win_rate);
        return [r.name, `${fmtJod(num(r.won_value_2025_26))} JOD won in 2025–26`, `${fmtInt(num(r.won_tenders) || 0)} wins from ${fmtInt(num(r.bid_tenders) || 0)} bids${w == null ? '' : ` (${Math.round(w * 100)}%)`}`,
          num(r.beat_seniors_it) > 0 ? `Beat Seniors IT ${r.beat_seniors_it} times` : ''].filter(Boolean);
      },
      empty: 'No competitor won value in 2025–26.',
    });
    table('comp_table', {
      rows, pageSize: 15, placeholder: 'Search company, brand or client',
      search: (r) => [r.name, r.top_brands, r.top_entities, r.top_areas, r.company_no].join(' '),
      filters: [{ id: 'beat', label: 'Head to head', options: [['', 'All companies'], ['beat', 'Have beaten Seniors IT']], test: (r, v) => !v || num(r.beat_seniors_it) > 0 }],
      columns: [
        { key: 'name', label: 'Company', cls: 'ar', sortVal: (r) => r.name, render: (r) => isTrue(r.is_seniors_it) ? pill(r.name + ' · Seniors IT', 'ok') : r.name },
        { key: 'bid_tenders', label: 'Bids', num: true, sortVal: (r) => num(r.bid_tenders), render: (r) => jod(r.bid_tenders) },
        { key: 'won_tenders', label: 'Wins', num: true, sortVal: (r) => num(r.won_tenders), render: (r) => jod(r.won_tenders) },
        { key: 'win_rate', label: 'Win rate', num: true, sortVal: (r) => num(r.win_rate), render: (r) => { const w = num(r.win_rate); return w == null ? '' : Math.round(w * 100) + '%'; } },
        { key: 'won_value', label: 'Won since 2018 (JOD)', num: true, sortVal: (r) => num(r.won_value), render: (r) => jod(r.won_value) },
        { key: 'won_value_2025_26', label: 'Won 2025–26 (JOD)', num: true, sortVal: (r) => num(r.won_value_2025_26), render: (r) => jod(r.won_value_2025_26) },
        { key: 'beat_seniors_it', label: 'Beat SIT', num: true, sortVal: (r) => num(r.beat_seniors_it), render: (r) => num(r.beat_seniors_it) > 0 ? pill(r.beat_seniors_it, 'bad') : (r.beat_seniors_it || '0') },
        { key: 'top_brands', label: 'Brands', cls: 'wrap' },
        { key: 'top_entities', label: 'Main clients', cls: 'ar wrap' },
      ],
    });
  }

  function drawInstalledBase() {
    const rows = byAm(D.installed_base);
    const areas = [...new Set(rows.map((r) => r.area).filter(Boolean))].sort();
    {
      const partner = rows.filter((r) => isTrue(r.partner_brand)).length;
      const ents = new Set(rows.map((r) => r.entity)).size;
      say('take_installed', rows.length
        ? [`${fmtInt(ents)} entities run ${fmtInt(rows.length)} brand and solution-area pairs seen in award decisions. ${fmtInt(partner)} are on Seniors IT partner brands; the other ${fmtInt(rows.length - partner)} are targets to displace or sell alongside.`]
        : ['No brands seen in award decisions for this selection.']);
    }
    table('ib_table', {
      rows, pageSize: 15, placeholder: 'Search entity, brand, product or seller',
      sort: { key: 'last_purchase', dir: -1 },
      search: (r) => [r.entity, r.area, r.brand, r.last_product, r.incumbent].join(' '),
      filters: [
        { id: 'brand', label: 'Brand', options: [['', 'All brands'], ['p', 'Partner brands'], ['o', 'Other brands']], test: (r, v) => !v || (v === 'p') === isTrue(r.partner_brand) },
        { id: 'area', label: 'Solution area', options: [['', 'All areas'], ...areas.map((a) => [a, a])], test: (r, v) => !v || r.area === v },
      ],
      empty: 'No brands seen in award decisions for this selection.',
      columns: [
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'area', label: 'Area', sortVal: (r) => r.area },
        { key: 'brand', label: 'Brand', sortVal: (r) => r.brand, render: brandCell },
        { key: 'last_purchase', label: 'Last purchase', date: true, sortVal: (r) => r.last_purchase, render: (r) => r.last_purchase ? monthYear(utc(r.last_purchase)) : '' },
        { key: 'total_value', label: 'Value (JOD)', num: true, sortVal: (r) => num(r.total_value), render: (r) => jod(r.total_value) },
        { key: 'last_product', label: 'Last product', cls: 'ar wrap' },
        { key: 'incumbent', label: 'Sold by', cls: 'ar wrap' },
      ],
    });
  }

  function drawTenders() {
    const rows = byAm(D.tenders);
    const areas = [...new Set(rows.map((r) => r.area).filter(Boolean))].sort();
    table('tenders_table', {
      rows, pageSize: 15, placeholder: 'Search title, entity, winner or tender number',
      sort: { key: 'published', dir: -1 },
      search: (r) => [r.title, r.entity, r.winners, r.tender_no, r.area, r.partner_brands, r.other_brands].join(' '),
      filters: [
        { id: 'fit', label: 'Fit', options: [['', 'Core and adjacent'], ['core', 'Core only'], ['adjacent', 'Adjacent only']], test: (r, v) => !v || r.fit === v },
        { id: 'area', label: 'Solution area', options: [['', 'All areas'], ...areas.map((a) => [a, a])], test: (r, v) => !v || r.area === v },
        { id: 'sit', label: 'Seniors IT', options: [['', 'Any bidder'], ['bid', 'Seniors IT bid'], ['open', 'No bid opening published']],
          test: (r, v) => !v || (v === 'bid' ? (r.seniors_it === 'bid' || r.seniors_it === 'won') : String(r.bidders ?? '').trim() === '') },
      ],
      empty: 'No in-scope tenders match.',
      columns: [
        { key: 'published', label: 'Published', date: true, sortVal: (r) => r.published, render: (r) => r.published ? dayMonthYear(utc(r.published)) : '' },
        { key: 'title', label: 'Tender', cls: 'ar wrap', render: (r) => {
          if (r.seniors_it !== 'bid' && r.seniors_it !== 'won') return r.title;
          const s = el('span'); s.append(document.createTextNode(r.title + ' '), pill('Seniors IT bid', 'ok')); return s;
        } },
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'fit', label: 'Fit', sortVal: (r) => r.fit, render: (r) => pill(r.fit, r.fit === 'core' ? 'ok' : '') },
        { key: 'area', label: 'Area', sortVal: (r) => r.area },
        { key: 'partner_work', label: 'Partner needed', cls: 'muted' },
        { key: 'bidders', label: 'Bidders', num: true, sortVal: (r) => num(r.bidders), render: (r) => num(r.bidders) == null ? '' : fmtInt(num(r.bidders)) },
        { key: 'awarded_value', label: 'Awarded (JOD)', num: true, sortVal: (r) => num(r.awarded_value), render: (r) => jod(r.awarded_value) },
        { key: 'winners', label: 'Winner', cls: 'ar wrap' },
        { key: 'tender_no', label: 'Tender no.', sortVal: (r) => r.tender_no, render: tenderNo },
      ],
    });
  }


  // ---------- tenders outside JONEPS (entity websites) ----------
  function drawOutside() {
    if (!D.outside) return;
    const rows = byAm(D.outside);
    const today = new Date().toISOString().slice(0, 10);
    const open = rows.filter((r) => r.deadline && r.deadline >= today);
    const core = rows.filter((r) => r.fit === 'core');
    const ents = d3.rollups(rows, (v) => ({ n: v.length, core: v.filter((r) => r.fit === 'core').length }), (r) => r.entity)
      .map(([entity, o]) => ({ entity, ...o })).sort((a, b) => b.n - a.n);
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    set('ox_n', fmtInt(rows.length)); set('ox_core', fmtInt(core.length)); set('ox_ent', fmtInt(ents.length)); set('ox_open', fmtInt(open.length));
    const yrs = d3.extent(rows.map((r) => r.year).filter(Boolean));
    set('ox_n_n', yrs[0] ? `published ${yrs[0]}–${yrs[1]}` : '');
    say('take_outside', rows.length
      ? [`${fmtInt(rows.length)} in-scope tenders since 2023 were published only on the entities' own websites, never on JONEPS. ${fmtInt(core.length)} are core, and ${fmtInt(open.length)} are still open. `,
        ents[0] ? { name: ents[0].entity } : '', ents[0] ? ` published the most (${fmtInt(ents[0].n)}).` : '']
      : ['No in-scope tenders outside JONEPS for this selection.']);
    hbar('ox_chart', ents.slice(0, 12), {
      aria: 'Entities by in-scope tenders published outside JONEPS', label: (r) => r.entity, value: (r) => r.n, fmt: fmtInt, labelShare: 0.5,
      tip: (r) => [r.entity, `${fmtInt(r.n)} tenders outside JONEPS`, `${fmtInt(r.core)} core · ${fmtInt(r.n - r.core)} adjacent`],
      empty: 'No in-scope tenders outside JONEPS for this selection.',
    });
    const areas = [...new Set(rows.map((r) => r.area).filter(Boolean))].sort();
    const years = [...new Set(rows.map((r) => r.year).filter(Boolean))].sort().reverse();
    table('ox_table', {
      rows, pageSize: 15, placeholder: 'Search title, entity or tender number',
      sort: { key: 'published', dir: -1 },
      search: (r) => [r.title, r.summary, r.entity, r.entity_en, r.tender_no, r.area].join(' '),
      filters: [
        { id: 'fit', label: 'Fit', options: [['', 'Core and adjacent'], ['core', 'Core only'], ['adjacent', 'Adjacent only']], test: (r, v) => !v || r.fit === v },
        { id: 'open', label: 'Status', options: [['', 'Open and closed'], ['open', 'Open now']], test: (r, v) => !v || (r.deadline && r.deadline >= today) },
        { id: 'year', label: 'Year', options: [['', 'All years'], ...years.map((y) => [y, y])], test: (r, v) => !v || r.year === v },
        { id: 'area', label: 'Solution area', options: [['', 'All areas'], ...areas.map((a) => [a, a])], test: (r, v) => !v || r.area === v },
      ],
      empty: 'No in-scope tenders outside JONEPS match.',
      columns: [
        { key: 'published', label: 'Published', date: true, sortVal: (r) => r.published, render: (r) => r.published ? dayMonthYear(utc(r.published)) : '' },
        { key: 'title', label: 'Tender', cls: 'ar wrap', render: (r) => {
          const s = el('span');
          const t = r.url ? el('a', null, r.title) : document.createTextNode(r.title);
          if (r.url) { t.href = r.url; t.target = '_blank'; t.rel = 'noopener'; }
          s.appendChild(t);
          if (r.summary && r.title.length < 40) { s.appendChild(el('br')); s.appendChild(el('span', 'muted', r.summary.slice(0, 160))); }
          if (r.deadline && r.deadline >= today) { s.appendChild(document.createTextNode(' ')); s.appendChild(pill('open', 'ok')); }
          return s;
        } },
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'fit', label: 'Fit', sortVal: (r) => r.fit, render: (r) => pill(r.fit, r.fit === 'core' ? 'ok' : '') },
        { key: 'area', label: 'Area', sortVal: (r) => r.area },
        { key: 'deadline', label: 'Closes', date: true, sortVal: (r) => r.deadline, render: (r) => r.deadline ? dayMonthYear(utc(r.deadline)) : '' },
        { key: 'documents', label: 'Document', render: (r) => { if (!r.documents) return ''; const a = el('a', null, 'Open'); a.href = r.documents; a.target = '_blank'; a.rel = 'noopener'; return a; } },
        { key: 'source', label: 'Found in', cls: 'muted' },
      ],
    });
  }

  // ---------- sales insights ----------

  function drawPricing() {
    const pt = byAm(D.price_tenders);
    const lines = byAm(D.prices);
    const meds = pt.map((r) => num(r.vs_median_pct)).filter((v) => v != null);
    const med = d3.median(meds);
    const low = pt.filter((r) => isTrue(r.lowest_won)).length;
    const lost = pt.filter((r) => !isTrue(r.lowest_won));
    const value = lost.filter((r) => r.reason === 'best value (not cheapest)').length;
    const nonComp = lost.filter((r) => r.reason === 'cheapest compliant bid' || r.reason === 'only compliant bid').length;
    TAKE.pricing = pt.length
      ? [`Winners typically bid ${Math.abs(Math.round(med))}% ${med < 0 ? 'below' : 'above'} the other bidders, and the cheapest bid won ${low} of ${pt.length} contested tenders (${pctOf(low, pt.length)}). When it lost, it was usually ruled non-compliant (${nonComp} of ${lost.length}).`]
      : ['No contested tenders with published bids for this selection.'];
    say('take_pricing', TAKE.pricing);
    STAT.pricing = med == null ? null : [signPct(med), 'typical winning bid against the other bids'];
    setText('pr_low', pt.length ? pctOf(low, pt.length) : '—');
    setText('pr_low_n', `${low} of ${pt.length} contested tenders`);
    setText('pr_med', med == null ? '—' : signPct(med));
    setText('pr_value', fmtInt(lost.length));
    setText('pr_value_n', `${nonComp} ruled non-compliant, ${value} awarded on best value`);
    setText('pr_lines', fmtInt(lines.length));

    const bins = [
      [-Infinity, -50, ['50%+', 'below'], 's1'], [-50, -30, ['30–50%', 'below'], 's1'], [-30, -20, ['20–30%', 'below'], 's1'],
      [-20, -10, ['10–20%', 'below'], 's1'], [-10, 0, ['0–10%', 'below'], 's1'], [0, 10, ['0–10%', 'above'], 's2'],
      [10, 30, ['10–30%', 'above'], 's2'], [30, Infinity, ['30%+', 'above'], 's2'],
    ].map(([a, b, label, cls]) => ({ label, cls, value: meds.filter((v) => v >= a && v < b).length }));
    bins.forEach((b) => { b.tip = [`Winner ${b.label.join(' ')} the median other bid`, `${b.value} tenders (${pctOf(b.value, meds.length)})`]; });
    legend('pr_hist_legend', [['s1', 'Winner bid below the others'], ['s2', 'Winner bid above the others']]);
    vbars('pr_hist', bins, { aria: 'Contested tenders by how far the winning bid sat from the median of the other bids', height: 220, empty: 'No contested tenders for this selection.' });

    const by = d3.groups(lines.filter((r) => num(r.vs_others_pct) != null && r.brand), (r) => r.brand)
      .map(([brand, rs]) => ({ brand, n: rs.length, med: d3.median(rs, (r) => num(r.vs_others_pct)), partner: isTrue(rs[0].partner_brand),
        ex: rs[0].product, tenders: new Set(rs.map((r) => r.tender_no)).size }))
      .filter((r) => r.n >= 5 && r.tenders >= 2).sort((a, b) => b.n - a.n).slice(0, 14).sort((a, b) => a.med - b.med);
    dbar('pr_brand', by, {
      aria: 'Winning unit price against the other bids on the same item, by brand', label: (r) => r.brand + (r.partner ? ' ★' : ''), value: (r) => r.med,
      tip: (r) => [r.brand + (r.partner ? ' · Seniors IT partner' : ''), `Winning price ${signPct(r.med)} against the median of the other bids`, `${r.n} awarded items in ${r.tenders} tenders`, r.ex ? `e.g. ${r.ex}` : ''].filter(Boolean),
      empty: 'Too few priced items for this selection.',
    });

    const brands = [...new Set(lines.map((r) => r.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    table('pr_table', {
      rows: lines, pageSize: 10, placeholder: 'Search product, brand, entity or winner',
      sort: { key: 'date', dir: -1 },
      search: (r) => [r.product, r.brand, r.spec, r.entity, r.winner, r.tender_no, r.area].join(' '),
      filters: [
        { id: 'brand', label: 'Brand', options: [['', 'All brands'], ['p', 'Partner brands'], ...brands.slice(0, 60).map((b) => [b, b])],
          test: (r, v) => !v || (v === 'p' ? isTrue(r.partner_brand) : r.brand === v) },
        { id: 'riv', label: 'Rival prices', options: [['', 'All awarded items'], ['y', 'With rival prices']], test: (r, v) => !v || num(r.vs_others_pct) != null },
      ],
      columns: [
        { key: 'date', label: 'Awarded', date: true, sortVal: (r) => r.date, render: (r) => r.date ? monthYear(utc(r.date)) : '' },
        { key: 'brand', label: 'Brand', sortVal: (r) => r.brand, render: (r) => isTrue(r.partner_brand) ? pill(r.brand + ' · partner', 'ok') : r.brand },
        { key: 'product', label: 'Product', cls: 'ar wrap', render: (r) => { const s = el('span', null, r.product || '—'); if (r.spec) s.title = r.spec; return s; } },
        { key: 'quantity', label: 'Qty', num: true, sortVal: (r) => num(r.quantity) },
        { key: 'unit_price', label: 'Unit price (JOD)', num: true, sortVal: (r) => num(r.unit_price), render: (r) => jod(r.unit_price) },
        { key: 'others_median', label: 'Other bids (median)', num: true, sortVal: (r) => num(r.others_median), render: (r) => r.others_median ? `${jod(r.others_median)} (${r.others_n})` : '' },
        { key: 'vs_others_pct', label: 'vs others', num: true, sortVal: (r) => num(r.vs_others_pct), render: (r) => { const v = num(r.vs_others_pct); return v == null ? '' : signPct(v); } },
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'winner', label: 'Winner', cls: 'ar wrap' },
        { key: 'tender_no', label: 'Tender no.', sortVal: (r) => r.tender_no, render: tenderNo },
      ],
    });
  }

  const KIND = { won: ['ok', 'Won'], price: ['bad', 'Lost on price'], technical: ['warn', 'Lost on technical score'], unknown: ['warn', 'Lost though cheaper than the winner'], pending: ['s0', 'Pending'] };
  function drawSeniors() {
    const rows = D.seniors_it;
    const c = (k) => rows.filter((r) => r.why_kind === k);
    const lost = rows.filter((r) => r.result === 'lost');
    const price = c('price'), tech = c('technical'), unk = c('unknown');
    const notPrice = tech.length + unk.length;
    const gapMed = d3.median(price, (r) => num(r.gap_to_winner_pct));
    TAKE.seniors = [`Seniors IT lost ${lost.length} bids: ${price.length} on price, typically ${Math.round(gapMed)}% above the winner, and ${notPrice} where it bid less than the winner${tech.length ? `, ${tech.length === 1 ? 'one' : tech.length} of them on a lower technical score` : ''}.`];
    say('take_seniors', TAKE.seniors);
    STAT.seniors = lost.length ? [`${price.length} of ${lost.length}`, 'lost bids were lost on price'] : null;
    const host = document.getElementById('sit_summary');
    host.replaceChildren();
    const pend = c('pending');
    const tiles = [
      ['ok', 'Won', c('won').length, `of ${rows.length} bids seen, 2023–2026`],
      ['bad', 'Lost on price', price.length, gapMed == null ? '' : `typically ${Math.round(gapMed)}% above the winner`],
      ['warn', 'Lost though cheaper than the winner', notPrice, tech.length ? `${tech.length} on technical score; no scores published for the rest` : 'no technical scores published'],
      ['', 'Pending', pend.length, `cheapest bid in ${pend.filter((r) => num(r.our_price_rank) === 1).length} of them`],
    ];
    for (const [cls, k, v, n] of tiles) {
      const d = el('div', 'card tile ' + cls);
      d.append(el('div', 'k', k), el('div', 'v', fmtInt(v)), el('div', 'n', n));
      host.appendChild(d);
    }
    const order = { price: 0, technical: 1, unknown: 2, pending: 3, won: 4 };
    const sorted = [...rows].sort((a, b) => (order[a.why_kind] - order[b.why_kind]) || (num(b.gap_to_lowest_pct) - num(a.gap_to_lowest_pct)));
    legend('sit_legend', Object.values(KIND).filter((k, i, a) => a.findIndex((x) => x[1] === k[1]) === i).map(([cls, l]) => ['dot-' + cls, l]));
    dots('sit_chart', sorted, {
      aria: "How far each Seniors IT bid was above the cheapest bid, coloured by result", max: 200, zeroLabel: 'Cheapest',
      label: (r) => `${r.year} · ${r.title}`, value: (r) => num(r.gap_to_lowest_pct), cls: (r) => 'dot-' + (KIND[r.why_kind] || KIND.pending)[0],
      tip: (r) => [r.title, r.entity, `Price ${r.our_price_rank} of ${r.bidders}, ${num(r.gap_to_lowest_pct) ? Math.round(num(r.gap_to_lowest_pct)) + '% above the cheapest bid' : 'the cheapest bid'}`, r.why],
    });
    table('sit_table', {
      rows, pageSize: 10, placeholder: 'Search tender, entity or winner',
      sort: { key: 'why_kind', dir: 1 },
      search: (r) => [r.title, r.entity, r.winners, r.tender_no, r.area, r.why].join(' '),
      filters: [{ id: 'res', label: 'Result', options: [['', 'All results'], ['won', 'Won'], ['lost', 'Lost'], ['pending', 'Pending']],
        test: (r, v) => !v || r.result === v }],
      columns: [
        { key: 'title', label: 'Tender', cls: 'ar wrap' },
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'why_kind', label: 'Result', sortVal: (r) => order[r.why_kind] ?? 5, render: (r) => { const k = KIND[r.why_kind] || KIND.pending; return pill(k[1], k[0] === 's0' ? '' : k[0]); } },
        { key: 'why', label: 'Why', cls: 'wrap' },
        { key: 'our_price_rank', label: 'Price rank', num: true, sortVal: (r) => num(r.our_price_rank), render: (r) => r.our_price_rank ? `${r.our_price_rank} of ${r.bidders || '?'}` : '' },
        { key: 'gap_to_winner_pct', label: 'vs winner', num: true, sortVal: (r) => num(r.gap_to_winner_pct), render: (r) => { const g = num(r.gap_to_winner_pct); return g == null ? '' : signPct(g); } },
        { key: 'our_tech_score', label: 'Tech score', num: true, sortVal: (r) => num(r.our_tech_score), render: (r) => r.our_tech_score ? `${r.our_tech_score}${r.winner_tech_score ? ' vs ' + r.winner_tech_score : ''}` : '' },
        { key: 'winners', label: 'Winner', cls: 'ar wrap' },
        { key: 'tender_no', label: 'Tender no.', sortVal: (r) => r.tender_no, render: tenderNo },
      ],
    });
  }

  function drawH2H() {
    const rows = D.head_to_head;
    const total = D.seniors_it.length;
    const top = rows[0];
    const always = rows.filter((r) => num(r.met) >= 2 && num(r.they_cheaper) === num(r.met)).sort((a, b) => num(b.met) - num(a.met) || num(b.they_won) - num(a.they_won))[0];
    TAKE.h2h = top ? [{ name: top.name }, ` met Seniors IT most, in ${top.met} of its ${total} bids, and was cheaper ${top.they_cheaper} times.`]
      .concat(always ? [' ', { name: always.name }, ` was cheaper every time they met (${always.met} of ${always.met}) and won ${always.they_won} of those tenders.`] : []) : ['No competitor bids seen against Seniors IT.'];
    say('take_h2h', TAKE.h2h);
    STAT.h2h = top ? [`${top.met} of ${total}`, 'Seniors IT bids met its most frequent rival'] : null;
    legend('h2h_legend', [['s2', 'They bid lower than Seniors IT'], ['s1', 'Seniors IT bid lower']]);
    butterfly('h2h_chart', rows.slice(0, 10), {
      aria: 'Competitors met most often: how many times each bid lower or higher than Seniors IT', label: (r) => r.name,
      left: (r) => num(r.they_cheaper) || 0, right: (r) => num(r.we_cheaper) || 0, leftLabel: 'They were cheaper', rightLabel: 'We were cheaper',
      tip: (r) => [r.name, `Met in ${r.met} tenders; cheaper ${r.they_cheaper}, dearer ${r.we_cheaper}`, `Won ${r.they_won} of the tenders where Seniors IT bid`,
        r.bids ? `Wins ${r.wins} of ${r.bids} in-scope bids (${Math.round(num(r.win_rate) * 100)}%)` : '', r.top_brands ? `Wins with ${r.top_brands}` : ''].filter(Boolean),
    });
    table('h2h_table', {
      rows, pageSize: 10, placeholder: 'Search company or brand',
      sort: { key: 'met', dir: -1 },
      search: (r) => [r.name, r.top_brands, r.top_areas, r.company_no].join(' '),
      filters: [{ id: 'f', label: 'Head to head', options: [['', 'All companies met'], ['c', 'Cheaper than Seniors IT more often'], ['w', 'Won against Seniors IT']],
        test: (r, v) => !v || (v === 'c' ? num(r.they_cheaper) > num(r.we_cheaper) : num(r.they_won) > 0) }],
      columns: [
        { key: 'name', label: 'Company', cls: 'ar', sortVal: (r) => r.name },
        { key: 'met', label: 'Met', num: true, sortVal: (r) => num(r.met) },
        { key: 'they_cheaper', label: 'They were cheaper', num: true, sortVal: (r) => num(r.they_cheaper) },
        { key: 'we_cheaper', label: 'We were cheaper', num: true, sortVal: (r) => num(r.we_cheaper) },
        { key: 'they_won', label: 'Won vs us', num: true, sortVal: (r) => num(r.they_won), render: (r) => num(r.they_won) > 0 ? pill(r.they_won, 'bad') : '0' },
        { key: 'win_rate', label: 'Win rate, all bids', num: true, sortVal: (r) => num(r.win_rate), render: (r) => { const w = num(r.win_rate); return w == null ? '' : `${Math.round(w * 100)}% of ${r.bids}`; } },
        { key: 'won_value', label: 'Won (JOD)', num: true, sortVal: (r) => num(r.won_value), render: (r) => jod(r.won_value) },
        { key: 'top_brands', label: 'Wins with', cls: 'wrap' },
        { key: 'top_areas', label: 'Main areas', cls: 'wrap muted' },
      ],
    });
  }

  function drawLocks() {
    const rows = byAm(D.brand_specs);
    const locked = rows.filter((r) => r.locked_brands);
    const noEq = rows.filter((r) => !isTrue(r.or_equivalent));
    const partnerLocked = locked.filter((r) => r.locked_brands.split(' | ').some((b) => r.partner_brands.split(' | ').includes(b))).length;
    const topEnt = d3.rollups(locked, (v) => v.length, (r) => r.entity).sort((a, b) => b[1] - a[1])[0];
    TAKE.locks = locked.length
      ? [`${locked.length} tenders locked their specs to one brand with no "or equivalent", ${partnerLocked} of them to a Seniors IT partner brand; `, { name: topEnt[0] }, ` did it most (${topEnt[1]}). Another ${noEq.length - locked.length} named a brand without saying "or equivalent".`]
      : [`No tender here locked its specs to one brand; ${noEq.length} named a brand without saying "or equivalent".`];
    say('take_locks', TAKE.locks);
    STAT.locks = [fmtInt(locked.length), 'tenders locked to one brand'];

    const partners = new Set(rows.flatMap((r) => r.partner_brands.split(' | ').filter(Boolean)));
    const bset = (r) => r.brands.split(' | ').filter(Boolean);
    const lset = (r) => r.locked_brands.split(' | ').filter(Boolean);
    const ents = d3.rollups(noEq, (v) => v.length, (r) => r.entity).sort((a, b) => b[1] - a[1]).slice(0, 12).map((d) => d[0]);
    const brandCount = d3.rollups(noEq.flatMap((r) => bset(r)), (v) => v.length, (b) => b).sort((a, b) => b[1] - a[1]);
    const cols = brandCount.slice(0, 12).map((d) => d[0]);
    for (const p of partners) if (!cols.includes(p) && brandCount.some((d) => d[0] === p && d[1] >= 2) && cols.length < 15) cols.push(p);
    const cellMap = new Map();
    for (const r of noEq) for (const b of bset(r)) {
      const k = r.entity + '|' + b; const o = cellMap.get(k) || { n: 0, locked: 0, list: [] };
      o.n += 1; if (lset(r).includes(b)) o.locked += 1; o.list.push(r); cellMap.set(k, o);
    }
    legend('lock_legend', [['heat', 'Tenders naming the brand, no "or equivalent"'], ['heat-mark', 'Includes a spec locked to that brand'], ['star', 'Seniors IT partner brand (★)']]);
    heat('lock_chart', ents, cols, (r, c) => cellMap.get(r + '|' + c) || { n: 0, locked: 0, list: [] }, {
      aria: 'Entities by brand: tenders whose documents name the brand without "or equivalent"',
      colLabel: (c) => c + (partners.has(c) ? ' ★' : ''), colClass: (c) => (partners.has(c) ? 'partner' : null), mark: (v) => v.locked > 0,
      tip: (r, c, v) => [r, `${c}${partners.has(c) ? ' (Seniors IT partner)' : ''}`, `${v.n} tenders name it with no "or equivalent"`, v.locked ? `${v.locked} locked to it outright` : ''].filter(Boolean),
      empty: 'No brand-specific tenders for this selection.',
    });

    table('lock_table', {
      rows, pageSize: 10, placeholder: 'Search entity, brand or tender',
      sort: { key: 'published', dir: -1 },
      search: (r) => [r.title, r.entity, r.brands, r.winners, r.tender_no].join(' '),
      filters: [
        { id: 'k', label: 'Spec type', options: [['locked', 'Locked to one brand'], ['noeq', 'Brand named, no "or equivalent"'], ['', 'Any brand named']],
          test: (r, v) => !v || (v === 'locked' ? !!r.locked_brands : !isTrue(r.or_equivalent)) },
        { id: 'p', label: 'Brand', options: [['', 'Any brand'], ['p', 'Names a partner brand']], test: (r, v) => !v || !!r.partner_brands },
      ],
      empty: 'No tenders of this kind for this selection.',
      columns: [
        { key: 'published', label: 'Published', date: true, sortVal: (r) => r.published, render: (r) => r.published ? dayMonthYear(utc(r.published)) : '' },
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'title', label: 'Tender', cls: 'ar wrap' },
        { key: 'brands', label: 'Brands named', cls: 'wrap', render: (r) => {
          const s = el('span');
          bset(r).forEach((b, i) => { if (i) s.append(' '); s.append(lset(r).includes(b) ? pill(b + ' · locked', 'bad') : partners.has(b) ? pill(b + ' · partner', 'ok') : pill(b)); });
          return s;
        } },
        { key: 'or_equivalent', label: '"Or equivalent"', render: (r) => (isTrue(r.or_equivalent) ? 'yes' : 'no') },
        { key: 'winners', label: 'Winner', cls: 'ar wrap' },
        { key: 'tender_no', label: 'Tender no.', sortVal: (r) => r.tender_no, render: tenderNo },
      ],
    });
  }

  function drawCompetition() {
    const t = byAm(D.tenders);
    const opened = t.filter((r) => num(r.bidders) > 0);
    const low = opened.filter((r) => num(r.bidders) <= 2);
    const single = opened.filter((r) => num(r.bidders) === 1);
    const days = t.map((r) => (r.award_date && r.published ? (utc(r.award_date) - utc(r.published)) / DAY : null)).filter((v) => v != null && v >= 0);
    const cancelled = t.filter((r) => String(r.status).includes('ملغي')).length;
    const buyers = byAm(D.buyers);
    const slow = buyers.filter((r) => num(r.awarded) >= 3 && num(r.tenders) >= 8).sort((a, b) => num(b.median_days_to_award) - num(a.median_days_to_award))[0];
    TAKE.competition = opened.length
      ? [`${low.length} of ${opened.length} tenders opened in 2025–26 drew two bidders or fewer (${pctOf(low.length, opened.length)}), and ${single.length} drew just one.`]
        .concat(slow ? [' ', { name: slow.entity }, ` is the slowest to award, at a typical ${Math.round(num(slow.median_days_to_award))} days.`] : [])
      : ['No bid openings published for this selection yet.'];
    say('take_competition', TAKE.competition);
    STAT.competition = opened.length ? [pctOf(low.length, opened.length), 'of opened tenders drew two bidders or fewer'] : null;
    setText('cp_low', opened.length ? pctOf(low.length, opened.length) : '—');
    setText('cp_low_n', `${low.length} of ${opened.length} opened tenders, 2025–26`);
    setText('cp_single', fmtInt(single.length));
    setText('cp_days', days.length ? fmtInt(Math.round(d3.median(days))) : '—');
    setText('cp_days_n', `from publishing to final award, ${days.length} tenders`);
    setText('cp_cancel', t.length ? pctOf(cancelled, t.length) : '—');
    setText('cp_cancel_n', `${cancelled} of ${t.length} tenders, 2025–26`);

    const bars = [1, 2, 3, 4, 5, 6].map((n) => {
      const v = opened.filter((r) => (n < 6 ? num(r.bidders) === n : num(r.bidders) >= 6)).length;
      const lab = n < 6 ? String(n) : '6+';
      return { label: [lab, n === 1 ? 'bidder' : 'bidders'], value: v, cls: n <= 2 ? 's1' : 's0', tip: [`${lab} ${n === 1 ? 'bidder' : 'bidders'}`, `${v} tenders (${pctOf(v, opened.length)})`] };
    });
    legend('cp_hist_legend', [['s1', 'Low competition: one or two bidders'], ['s0', 'Three or more']]);
    vbars('cp_hist', bars, { aria: 'Opened in-scope tenders in 2025–26 by number of bidders', height: 210, empty: 'No bid openings for this selection.' });

    const pts = buyers.filter((r) => num(r.tenders) >= 8 && num(r.awarded) >= 3 && num(r.median_days_to_award) != null)
      .map((r) => ({ ...r, d: num(r.median_days_to_award), c: num(r.cancel_rate) * 100, n: num(r.tenders) }));
    scatter('cp_scatter', pts, {
      aria: 'Buying entities by typical days to award and share of tenders cancelled', height: 330,
      x: (r) => r.d, y: (r) => r.c, r: (r) => r.n, xLabel: 'Typical days from publishing to award', yLabel: 'Cancelled (%)',
      xfmt: (v) => fmtInt(v), yfmt: (v) => v + '%', label: (r) => (r.entity.length > 26 ? r.entity.slice(0, 25) + '…' : r.entity),
      named: (rs) => { const a = [...rs].sort((p, q) => q.d - p.d).slice(0, 3); const b = [...rs].sort((p, q) => q.c - p.c).slice(0, 3); return [...new Set([...a, ...b])]; },
      tip: (r) => [r.entity, `Typical ${r.median_days_to_award} days to award (${r.awarded} awards)`, `${r.cancelled} of ${r.tenders} tenders cancelled (${Math.round(r.c)}%)`,
        r.low_comp_share !== '' ? `${Math.round(num(r.low_comp_share) * 100)}% drew two bidders or fewer` : ''].filter(Boolean),
      empty: 'Too few entities with awards for this selection.',
    });

    const areas = [...new Set(low.map((r) => r.area).filter(Boolean))].sort();
    table('cp_table', {
      rows: low, pageSize: 10, placeholder: 'Search title, entity or winner',
      sort: { key: 'published', dir: -1 },
      search: (r) => [r.title, r.entity, r.winners, r.tender_no, r.area].join(' '),
      filters: [
        { id: 'n', label: 'Bidders', options: [['', 'One or two bidders'], ['1', 'One bidder'], ['2', 'Two bidders']], test: (r, v) => !v || num(r.bidders) === +v },
        { id: 'fit', label: 'Fit', options: [['', 'Core and adjacent'], ['core', 'Core only'], ['adjacent', 'Adjacent only']], test: (r, v) => !v || r.fit === v },
        { id: 'area', label: 'Solution area', options: [['', 'All areas'], ...areas.map((a) => [a, a])], test: (r, v) => !v || r.area === v },
      ],
      empty: 'No low-competition tenders for this selection.',
      columns: [
        { key: 'published', label: 'Published', date: true, sortVal: (r) => r.published, render: (r) => r.published ? dayMonthYear(utc(r.published)) : '' },
        { key: 'title', label: 'Tender', cls: 'ar wrap' },
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'fit', label: 'Fit', sortVal: (r) => r.fit, render: (r) => pill(r.fit, r.fit === 'core' ? 'ok' : '') },
        { key: 'bidders', label: 'Bidders', num: true, sortVal: (r) => num(r.bidders) },
        { key: 'awarded_value', label: 'Awarded (JOD)', num: true, sortVal: (r) => num(r.awarded_value), render: (r) => jod(r.awarded_value) },
        { key: 'winners', label: 'Winner', cls: 'ar wrap' },
        { key: 'tender_no', label: 'Tender no.', sortVal: (r) => r.tender_no, render: tenderNo },
      ],
    });
    table('buyer_table', {
      rows: buyers, pageSize: 10, placeholder: 'Search entity',
      sort: { key: 'tenders', dir: -1 },
      search: (r) => [r.entity, r.account_manager].join(' '),
      columns: [
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'account_manager', label: 'Account manager', cls: 'muted', sortVal: (r) => r.account_manager },
        { key: 'tenders', label: 'Tenders', num: true, sortVal: (r) => num(r.tenders) },
        { key: 'low_comp_share', label: '≤2 bidders', num: true, sortVal: (r) => num(r.low_comp_share), render: (r) => r.low_comp_share === '' ? '' : `${Math.round(num(r.low_comp_share) * 100)}% of ${r.opened}` },
        { key: 'median_bidders', label: 'Typical bidders', num: true, sortVal: (r) => num(r.median_bidders) },
        { key: 'median_days_to_award', label: 'Days to award', num: true, sortVal: (r) => num(r.median_days_to_award), render: (r) => r.median_days_to_award ? `${r.median_days_to_award} (${r.awarded})` : '' },
        { key: 'cancel_rate', label: 'Cancelled', num: true, sortVal: (r) => num(r.cancel_rate), render: (r) => {
          const v = Math.round(num(r.cancel_rate) * 100); const s = `${v}% (${r.cancelled})`; return v >= 25 && num(r.tenders) >= 8 ? pill(s, 'warn') : s;
        } },
      ],
    });
  }

  function drawInsights() {
    const host = document.getElementById('insight_list');
    if (!host) return;
    host.replaceChildren();
    const items = [['competition', 'Competition'], ['pricing', 'Pricing'], ['locks', 'Brand locks'], ['seniors', 'Our bids'], ['h2h', 'Head to head']];
    items.forEach(([id, label], i) => {
      const parts = TAKE[id];
      if (!parts) return;
      const a = el('a', 'icard'); a.href = '#' + id;
      a.appendChild(el('div', 'ic-tag', `${i + 1} · ${label}`));
      if (STAT[id]) { a.appendChild(el('div', 'ic-stat', STAT[id][0])); a.appendChild(el('div', 'ic-lab', STAT[id][1])); }
      // The card keeps only the first sentence; the full takeaway sits at the top of the section.
      const p = el('div', 'ic-text');
      for (const x of parts) {
        if (x && typeof x === 'object') { p.appendChild(el('bdi', null, x.name)); continue; }
        const str = String(x); const cut = str.indexOf('. ');
        if (cut >= 0) { p.appendChild(document.createTextNode(str.slice(0, cut + 1))); break; }
        p.appendChild(document.createTextNode(str));
        if (str.trim().endsWith('.')) break;
      }
      a.appendChild(p);
      a.appendChild(el('div', 'ic-go', `See ${label.toLowerCase()} →`));
      host.appendChild(a);
    });
  }


  // ---------- Pipeline: annual procurement plans on JONEPS ----------
  const PL_STATUS = { 'tendered': ['tendered', 'ok'], 'possibly tendered': ['possibly tendered', ''],
    'not tendered (request date passed)': ['not tendered', 'warn'], 'upcoming': ['upcoming', ''], 'no date': ['no date', ''] };
  const plOpen = (r) => r.status !== 'tendered' && r.status !== 'possibly tendered';
  function drawPipeline() {
    if (!D.pipeline) return;
    const all = byAm(D.pipeline);
    const years = [...new Set(D.pipeline.map((r) => r.fiscal_year).filter(Boolean))].sort().reverse();
    const yNow = String(new Date().getFullYear());
    const focus = years.filter((y) => y >= yNow).sort();  // this year's and next year's plans
    const rows = all.filter((r) => focus.includes(r.fiscal_year));
    const open = rows.filter(plOpen);
    const core = rows.filter((r) => r.fit === 'core');
    const budgetBy = new Map((D.it_budget || []).filter((b) => b.entity_code).map((b) => [b.entity_code, b]));
    const ents = d3.rollups(open, (v) => ({ n: v.length, core: v.filter((r) => r.fit === 'core').length, code: v[0].entity_code }), (r) => r.entity)
      .map(([entity, o]) => ({ entity, ...o })).sort((a, b) => b.n - a.n);
    const planEnts = new Set(rows.map((r) => r.entity));
    const next = String(+yNow + 1);
    const nextEnts = new Set(all.filter((r) => r.fiscal_year === next).map((r) => r.entity));
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    set('pl_items', fmtInt(rows.length)); set('pl_core', fmtInt(core.length)); set('pl_open', fmtInt(open.length));
    set('pl_ent', fmtInt(planEnts.size));
    set('pl_items_n', focus.length ? `in ${focus.join(' and ')} plans` : '');
    const overdue = open.filter((r) => r.status.startsWith('not tendered')).length;
    set('pl_open_n', `${fmtInt(overdue)} past their planned request date`);
    set('pl_ent_n', nextEnts.size ? `${fmtInt(nextEnts.size)} already published a ${next} plan` : '');
    const topNext = d3.rollups(all.filter((r) => r.fiscal_year === next), (v) => v.length, (r) => r.entity).sort((a, b) => b[1] - a[1])[0];
    say('take_pipeline', rows.length
      ? [`Entities' ${focus.join(' and ')} procurement plans list ${fmtInt(rows.length)} in-scope purchases, ${fmtInt(core.length)} of them core. ${fmtInt(open.length)} have no matching tender yet. `,
        ents[0] ? { name: ents[0].entity } : '', ents[0] ? ` has the most still to tender (${fmtInt(ents[0].n)}).` : '',
        nextEnts.size ? ` ${fmtInt(nextEnts.size)} entities have already planned ${next}` : '',
        topNext ? [', led by ', { name: topNext[0] }, ` with ${fmtInt(topNext[1])} in-scope items.`] : (nextEnts.size ? '.' : '')].flat()
      : ['No in-scope planned purchases for this selection.']);
    hbar('pl_chart', ents.slice(0, 12), {
      aria: 'Entities by planned in-scope purchases not yet tendered', label: (r) => r.entity, value: (r) => r.n, fmt: fmtInt, labelShare: 0.5,
      tip: (r) => {
        const b = budgetBy.get(r.code);
        return [r.entity, `${fmtInt(r.n)} planned items not tendered yet`, `${fmtInt(r.core)} core · ${fmtInt(r.n - r.core)} adjacent`]
          .concat(b && num(b.it_2027) ? [`IT budget 2027: ${short(num(b.it_2027))} JOD`] : []);
      },
      empty: 'No planned purchases waiting to be tendered for this selection.',
    });
    const areas = [...new Set(all.map((r) => r.area).filter(Boolean))].sort();
    const statusOpts = [['open', 'Not tendered yet'], ['', 'Any status'], ['tendered', 'Tendered'], ['possibly tendered', 'Possibly tendered'],
      ['not tendered (request date passed)', 'Request date passed'], ['upcoming', 'Upcoming']];
    table('pl_table', {
      rows: all, pageSize: 15, placeholder: 'Search item, entity, brand or tender',
      sort: { key: 'request_date', dir: 1 },
      search: (r) => [r.item, r.entity, r.classification, r.partner_brands, r.other_brands, r.tender_title, r.tender_no, r.plan_no].join(' '),
      filters: [
        { id: 'fy', label: 'Plan year', options: [[focus.join(','), focus.join(' + ') || 'Current'], ['', 'All years'], ...years.map((y) => [y, y])],
          test: (r, v) => !v || v.split(',').includes(r.fiscal_year) },
        { id: 'st', label: 'Status', options: statusOpts, test: (r, v) => !v || (v === 'open' ? plOpen(r) : r.status === v) },
        { id: 'fit', label: 'Fit', options: [['', 'Core and adjacent'], ['core', 'Core only'], ['adjacent', 'Adjacent only']], test: (r, v) => !v || r.fit === v },
        { id: 'area', label: 'Solution area', options: [['', 'All areas'], ...areas.map((a) => [a, a])], test: (r, v) => !v || r.area === v },
      ],
      empty: 'No planned purchases match.',
      columns: [
        { key: 'request_date', label: 'Request', date: true, sortVal: (r) => r.request_date || '9999', render: (r) => r.request_date ? monthYear(utc(r.request_date)) : '—' },
        { key: 'item', label: 'Planned purchase', cls: 'ar wrap', render: (r) => {
          const s = el('span', null, r.item);
          if (r.partner_brands) for (const b of r.partner_brands.split(' | ')) { s.appendChild(document.createTextNode(' ')); s.appendChild(pill(b + ' · partner', 'ok')); }
          if (r.classification) { s.appendChild(el('br')); s.appendChild(el('span', 'muted', r.classification.replace(/^\[\d+\]\s*/, ''))); }
          return s;
        } },
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'fit', label: 'Fit', sortVal: (r) => r.fit, render: (r) => pill(r.fit, r.fit === 'core' ? 'ok' : '') },
        { key: 'est_cost', label: 'Est. cost (JOD)', num: true, sortVal: (r) => num(r.est_cost), render: (r) => num(r.est_cost) ? jod(r.est_cost) : '' },
        { key: 'status', label: 'Status', sortVal: (r) => r.status, render: (r) => {
          const [t, c] = PL_STATUS[r.status] || [r.status, ''];
          const s = el('span'); s.appendChild(pill(t, c));
          if (r.tender_title) {
            s.appendChild(el('br'));
            const label = (r.tender_no ? r.tender_no + ' · ' : '') + r.tender_title.slice(0, 70);
            if (r.tender_url) { const a = el('a', 'muted ar', label); a.href = r.tender_url; a.target = '_blank'; a.rel = 'noopener'; s.appendChild(a); }
            else s.appendChild(el('span', 'muted ar', label));
          }
          return s;
        } },
        { key: 'fiscal_year', label: 'Plan', sortVal: (r) => r.plan_no, render: (r) => {
          const s = el('span', null, r.fiscal_year); s.title = r.plan_no + (r.plan_published ? ' · published ' + r.plan_published : ' · not yet on the public list');
          if (!r.plan_published) { s.appendChild(document.createTextNode(' ')); s.appendChild(pill('draft', '')); }
          return s;
        } },
      ],
    });
  }

  // ---------- IT budget 2027: Draft General Budget Law ----------
  function drawBudget() {
    if (!D.it_budget || !D.it_budget.length) return;
    const rows = byAm(D.it_budget).filter((r) => num(r.it_2027) || num(r.it_2026_reest));
    const projects = byAm(D.budget_projects || []);
    const tot27 = d3.sum(rows, (r) => num(r.it_2027));
    const comparable = rows.filter((r) => !r.note.startsWith('no 2026'));
    const c27 = d3.sum(comparable, (r) => num(r.it_2027)), c26 = d3.sum(comparable, (r) => num(r.it_2026_reest));
    const up = comparable.filter((r) => num(r.it_2027) > num(r.it_2026_reest));
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    set('bg_total', short(tot27) + ' JOD'); set('bg_total_n', `${fmtInt(rows.length)} entities in the draft budget`);
    const pc = c26 ? Math.round(100 * (c27 - c26) / c26) : null;
    set('bg_change', pc == null ? '—' : (pc > 0 ? '+' : '') + pc + '%');
    set('bg_change_n', c26 ? `${short(c27)} vs ${short(c26)} JOD (2026 re-estimate)` : '');
    set('bg_up', fmtInt(up.length)); set('bg_up_n', `of ${fmtInt(comparable.length)} with 2026 figures`);
    const top = projects[0];
    set('bg_top', top ? top.project : '—');
    say('bg_top_n', top ? [`${short(num(top.it_2027))} JOD · `, { name: top.entity }] : []);
    const sorted = rows.slice().sort((a, b) => num(b.it_2027) - num(a.it_2027));
    const grow = comparable.filter((r) => num(r.it_2026_reest) >= 200000 && r !== sorted[0]).sort((a, b) => (num(b.it_2027) - num(b.it_2026_reest)) - (num(a.it_2027) - num(a.it_2026_reest)))[0];
    say('take_budget', rows.length
      ? [`The draft 2027 budget gives ${short(tot27)} JOD to IT across ${fmtInt(rows.length)} entities`,
        pc != null ? `, ${pc >= 0 ? 'up' : 'down'} ${Math.abs(pc)}% on 2026 where both years exist. ` : '. ',
        sorted[0] ? { name: sorted[0].entity } : '', sorted[0] ? ` has the largest IT budget (${short(num(sorted[0].it_2027))} JOD)` : '',
        grow ? ['; after it, ', { name: grow.entity }, ` adds the most, +${short(num(grow.it_2027) - num(grow.it_2026_reest))} JOD.`] : ['.']].flat()
      : ['No IT budget lines for this selection.']);
    hbar('bg_chart', sorted.slice(0, 12), {
      aria: 'Entities by 2027 IT budget', label: (r) => r.entity, value: (r) => num(r.it_2027), fmt: (v) => short(v), labelShare: 0.5,
      tip: (r) => [r.entity, `2027: ${fmtJod(num(r.it_2027))} JOD`,
        r.note.startsWith('no 2026') ? 'new chapter in 2027: no 2026 figures' : `2026 re-estimate: ${fmtJod(num(r.it_2026_reest))} JOD${r.change_pct !== '' ? ` (${num(r.change_pct) > 0 ? '+' : ''}${r.change_pct}%)` : ''}`]
        .concat(r.top_project ? [`Largest: ${r.top_project}`] : []),
      empty: 'No IT budget lines for this selection.',
    });
    const change = (r) => {
      if (r.note.startsWith('no 2026')) return pill('new chapter', '');
      if (!num(r.it_2026_reest)) return pill('new', 'ok');
      const p = num(r.change_pct); return pill((p > 0 ? '+' : '') + r.change_pct + '%', p > 0 ? 'ok' : (p < 0 ? 'bad' : ''));
    };
    table('bg_table', {
      rows, pageSize: 15, placeholder: 'Search entity or project',
      sort: { key: 'it_2027', dir: -1 },
      search: (r) => [r.entity, r.budget_entity, r.top_project, r.chapter].join(' '),
      filters: [{ id: 'dir', label: 'Change', options: [['', 'All entities'], ['up', 'Spending more'], ['down', 'Spending less']],
        test: (r, v) => !v || (v === 'up' ? num(r.it_2027) > num(r.it_2026_reest) && !r.note.startsWith('no 2026') : num(r.it_2027) < num(r.it_2026_reest)) }],
      empty: 'No entities match.',
      columns: [
        { key: 'entity', label: 'Entity', cls: 'ar wrap', sortVal: (r) => r.entity, render: (r) => {
          const s = el('span', null, r.entity);
          if (r.budget_entity && r.budget_entity !== r.entity) { s.appendChild(el('br')); s.appendChild(el('span', 'muted', `${r.chapter} · ${r.budget_entity}`)); }
          return s;
        } },
        { key: 'it_2027', label: '2027 (JOD)', num: true, sortVal: (r) => num(r.it_2027), render: (r) => jod(r.it_2027) },
        { key: 'it_2026_reest', label: '2026 re-est.', num: true, sortVal: (r) => num(r.it_2026_reest), render: (r) => jod(r.it_2026_reest) },
        { key: 'change_pct', label: 'Change', sortVal: (r) => r.note.startsWith('no 2026') ? -1e9 : num(r.it_2027) - num(r.it_2026_reest), render: change },
        { key: 'cat_software_2027', label: 'Software', num: true, sortVal: (r) => num(r.cat_software_2027), render: (r) => jod(r.cat_software_2027) },
        { key: 'cat_servers_network_2027', label: 'Servers & network', num: true, sortVal: (r) => num(r.cat_servers_network_2027), render: (r) => jod(r.cat_servers_network_2027) },
        { key: 'top_project', label: 'Largest IT project', cls: 'ar wrap', sortVal: (r) => num(r.top_project_2027), render: (r) => r.top_project ? `${r.top_project} · ${short(num(r.top_project_2027))}` : '' },
      ],
    });
    table('bgp_table', {
      rows: projects, pageSize: 15, placeholder: 'Search project or entity',
      sort: { key: 'it_2027', dir: -1 },
      search: (r) => [r.project, r.programme, r.entity, r.budget_entity].join(' '),
      empty: 'No IT projects match.',
      columns: [
        { key: 'project', label: 'Project', cls: 'ar wrap', sortVal: (r) => r.project, render: (r) => {
          const s = el('span', null, r.project); s.appendChild(el('br')); s.appendChild(el('span', 'muted', r.programme)); return s;
        } },
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'it_2027', label: '2027 (JOD)', num: true, sortVal: (r) => num(r.it_2027), render: (r) => jod(r.it_2027) },
        { key: 'it_2026', label: '2026 re-est.', num: true, sortVal: (r) => num(r.it_2026), render: (r) => jod(r.it_2026) },
        { key: 'it_2028', label: '2028 ind.', num: true, sortVal: (r) => num(r.it_2028), render: (r) => jod(r.it_2028) },
        { key: 'categories', label: 'IT lines', sortVal: (r) => r.categories, render: (r) => r.it_by_name === 'yes' && !r.categories ? 'whole project (IT by name)' : (r.categories || '').replace(/_/g, ' ').replace(/ \| /g, ', ') },
      ],
    });
  }


  // ---------- Donor-funded procurement (World Bank, TED) ----------
  function drawDonors() {
    if (!D.donors || !D.donors.length) return;
    const rows = byAm(D.donors);
    const open = rows.filter((r) => r.open === 'yes');
    const awards = rows.filter((r) => r.notice_type === 'Contract Award' && r.award);
    const RATE = { JOD: 1, USD: 0.709, EUR: 0.77 };
    const jodOf = (a) => { const m = /^([A-Z]{3})\s*([\d,.]+)/.exec(a || ''); return m ? num(m[2]) * (RATE[m[1]] || 0) : 0; };
    const val = d3.sum(awards, (r) => jodOf(r.award));
    const W = (D.donor_winners || []).filter((w) => num(w.won) > 0);
    const sit = (D.donor_winners || []).find((w) => w.seniors_it === 'yes');
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    set('dn_n', fmtInt(rows.length));
    const yrs = d3.extent(rows.map((r) => r.year).filter(Boolean));
    set('dn_n_n', yrs[0] ? `World Bank and EU, ${yrs[0]}–${yrs[1]}` : '');
    set('dn_open', fmtInt(open.length));
    set('dn_val', short(val) + ' JOD'); set('dn_val_n', `${fmtInt(awards.length)} awards with a value`);
    set('dn_sit', sit ? `${fmtInt(num(sit.won))} won` : '—');
    set('dn_sit_n', sit ? `of ${fmtInt(num(sit.bids))} bids · ${short(num(sit.won_value_jod))} JOD` : 'no donor-funded bids on record');
    const top = W[0];
    say('take_donors', rows.length
      ? [`${fmtInt(rows.length)} in-scope notices since ${yrs[0]} came through donor-funded projects, mostly outside JONEPS; ${fmtInt(open.length)} are open now. `,
        top ? { name: top.bidder } : '', top ? ` won the most donor-funded IT business (${short(num(top.won_value_jod))} JOD, ${fmtInt(num(top.won))} contracts).` : '',
        sit ? ` Seniors IT won ${fmtInt(num(sit.won))} of its ${fmtInt(num(sit.bids))} bids.` : ''].flat()
      : ['No in-scope donor-funded notices for this selection.']);
    hbar('dn_chart', W.slice(0, 12), {
      aria: 'Companies by value of donor-funded IT contracts won', label: (r) => r.bidder, value: (r) => num(r.won_value_jod), fmt: (v) => short(v), labelShare: 0.45,
      tip: (r) => [r.bidder, `${short(num(r.won_value_jod))} JOD won`, `${fmtInt(num(r.won))} wins from ${fmtInt(num(r.bids))} bids`],
      empty: 'No donor-funded awards with a winner.',
    });
    const areas = [...new Set(rows.map((r) => r.area).filter(Boolean))].sort();
    const types = [...new Set(rows.map((r) => r.notice_type).filter(Boolean))].sort();
    table('dn_table', {
      rows, pageSize: 15, placeholder: 'Search title, entity, project or winner',
      sort: { key: 'published', dir: -1 },
      search: (r) => [r.title, r.entity, r.implementing_agency, r.buyer, r.project, r.winners, r.notice_id].join(' '),
      filters: [
        { id: 'src', label: 'Source', options: [['', 'World Bank and EU'], ['World Bank', 'World Bank'], ['TED (EU)', 'EU (TED)']], test: (r, v) => !v || r.source === v },
        { id: 'type', label: 'Notice type', options: [['', 'All notice types'], ['open', 'Open now'], ...types.map((t) => [t, t])], test: (r, v) => !v || (v === 'open' ? r.open === 'yes' : r.notice_type === v) },
        { id: 'fit', label: 'Fit', options: [['', 'Core and adjacent'], ['core', 'Core only'], ['adjacent', 'Adjacent only']], test: (r, v) => !v || r.fit === v },
        { id: 'area', label: 'Solution area', options: [['', 'All areas'], ...areas.map((a) => [a, a])], test: (r, v) => !v || r.area === v },
      ],
      empty: 'No donor-funded notices match.',
      columns: [
        { key: 'published', label: 'Published', date: true, sortVal: (r) => r.published, render: (r) => r.published ? dayMonthYear(utc(r.published)) : '' },
        { key: 'title', label: 'Notice', cls: 'wrap', render: (r) => {
          const s = el('span');
          const a = el('a', null, r.title); a.href = r.url; a.target = '_blank'; a.rel = 'noopener'; s.appendChild(a);
          if (r.open === 'yes') { s.appendChild(document.createTextNode(' ')); s.appendChild(pill('open', 'ok')); }
          s.appendChild(el('br')); s.appendChild(el('span', 'muted', [r.source, r.notice_type, r.project].filter(Boolean).join(' · ')));
          return s;
        } },
        { key: 'entity', label: 'Entity', cls: 'ar wrap', sortVal: (r) => r.entity },
        { key: 'fit', label: 'Fit', sortVal: (r) => r.fit, render: (r) => pill(r.fit, r.fit === 'core' ? 'ok' : '') },
        { key: 'deadline', label: 'Deadline', date: true, sortVal: (r) => r.deadline, render: (r) => r.deadline ? dayMonthYear(utc(r.deadline)) : '' },
        { key: 'award', label: 'Award', sortVal: (r) => jodOf(r.award), render: (r) => {
          if (!r.winners) return r.award || '';
          const s = el('span', null, r.award || '');
          for (const w of r.winners.split(' | ')) { s.appendChild(el('br')); s.appendChild(/SENIORS IT/i.test(w) ? pill(w + ' · Seniors IT', 'ok') : el('span', 'muted', w)); }
          return s;
        } },
      ],
    });
  }

  function drawCharts() {
    drawMarket(); drawRenewals(); drawEntities(); drawCompetitors();
    drawPricing(); drawSeniors(); drawH2H(); drawLocks(); drawCompetition(); drawOutside(); drawPipeline(); drawBudget(); drawDonors();
  }
  function drawAll() {
    drawKpis(); drawTop(); drawPages(); drawContacts(); drawRenewals(); drawMarket(); drawSeniors(); drawH2H(); drawPricing(); drawLocks(); drawCompetition();
    drawInsights(); drawEntities(); drawCompetitors(); drawInstalledBase(); drawTenders(); drawOutside(); drawPipeline(); drawBudget(); drawDonors(); drawBadges();
  }

  // ---------- light / dark theme switch, remembered on this device ----------
  const root = document.documentElement;
  const themeBtn = document.getElementById('theme-btn');
  function labelTheme() {
    if (!themeBtn) return;
    const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    themeBtn.setAttribute('aria-label', `Switch to ${next} theme`);
    themeBtn.title = `Switch to ${next} theme`;
  }
  if (!root.getAttribute('data-theme')) root.setAttribute('data-theme', 'light');
  labelTheme();
  if (themeBtn) themeBtn.addEventListener('click', () => {
    const t = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', t);
    try { localStorage.setItem('seneye-theme', t); } catch (e) { /* private browsing: keep it for this visit only */ }
    labelTheme();
  });

  // ---------- (?) "how to read this chart" help on every chart title ----------
  const helps = [];
  function closeHelps(except) {
    for (const h of helps) if (h.wrap !== except) { h.wrap.classList.remove('open'); h.btn.setAttribute('aria-expanded', 'false'); }
  }
  document.querySelectorAll('h3[data-help]').forEach((h3, i) => {
    const wrap = el('span', 'helpwrap');
    const btn = el('button', 'help', '?');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'How to read this chart');
    btn.setAttribute('aria-expanded', 'false');
    const pop = el('span', 'help-pop');
    pop.id = 'help-' + i; pop.setAttribute('role', 'tooltip');
    pop.appendChild(el('b', null, 'How to read this chart'));
    pop.appendChild(document.createTextNode(h3.getAttribute('data-help')));
    btn.setAttribute('aria-describedby', pop.id);
    wrap.append(btn, pop);
    h3.appendChild(wrap);
    const open = () => {
      closeHelps(wrap);
      const r = wrap.getBoundingClientRect();
      wrap.classList.toggle('right', r.left + 330 > window.innerWidth);
      wrap.classList.add('open'); btn.setAttribute('aria-expanded', 'true');
    };
    const close = () => { wrap.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); };
    let pinned = false;
    wrap.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') open(); });
    wrap.addEventListener('pointerleave', () => { if (!pinned) close(); });
    btn.addEventListener('focus', open);
    btn.addEventListener('blur', () => { if (!pinned) close(); });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      pinned = !(pinned && wrap.classList.contains('open'));
      if (pinned) open(); else close();
    });
    helps.push({ wrap, btn, unpin: () => { pinned = false; } });
  });
  document.addEventListener('click', (e) => { if (!e.target.closest || !e.target.closest('.helpwrap')) { helps.forEach((h) => h.unpin()); closeHelps(null); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { helps.forEach((h) => h.unpin()); closeHelps(null); } });

  // ---------- navigation: highlight the section in view ----------
  const links = [...document.querySelectorAll('#navlinks a')];
  function setActive(id) {
    for (const a of links) {
      const on = a.getAttribute('href') === '#' + id;
      a.classList.toggle('active', on);
      if (on) {
        a.setAttribute('aria-current', 'true');
        const side = document.getElementById('sidenav');
        if (side && side.scrollHeight > side.clientHeight) {
          const r = a.getBoundingClientRect(), sr = side.getBoundingClientRect();
          if (r.top < sr.top + 8) side.scrollTop += r.top - sr.top - 8;  // scroll the sidebar only, never the page
          else if (r.bottom > sr.bottom - 8) side.scrollTop += r.bottom - sr.bottom + 8;
        }
        const cg = document.querySelector('#crumb .crumb-g'), cs = document.querySelector('#crumb .crumb-s');
        if (cg) cg.textContent = a.dataset.group || '';
        if (cs) cs.textContent = a.querySelector('span') ? a.querySelector('span').textContent : a.textContent;
      } else a.removeAttribute('aria-current');
    }
  }
  // the active section = the last one whose heading has passed under the top bar
  const sects = links.map((a) => document.getElementById(a.getAttribute('href').slice(1))).filter(Boolean);
  let spyQueued = false;
  function spy() {
    spyQueued = false;
    const navH = (document.querySelector('.topnav') || {}).offsetHeight || 64;
    let cur = sects[0];
    for (const sec of sects) { if (sec.getBoundingClientRect().top <= navH + 120) cur = sec; else break; }
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) cur = sects[sects.length - 1];
    if (cur) setActive(cur.id);
  }
  window.addEventListener('scroll', () => { if (!spyQueued) { spyQueued = true; requestAnimationFrame(spy); } }, { passive: true });
  setActive('overview');

  // ---------- sidebar as a drawer on small screens ----------
  const menuBtn = document.getElementById('menu-btn'), scrim = document.getElementById('scrim');
  function setNav(open) {
    document.body.classList.toggle('nav-open', open);
    if (menuBtn) { menuBtn.setAttribute('aria-expanded', String(open)); menuBtn.setAttribute('aria-label', open ? 'Close sections menu' : 'Open sections menu'); }
    if (scrim) scrim.hidden = !open;
  }
  if (menuBtn) menuBtn.addEventListener('click', () => setNav(!document.body.classList.contains('nav-open')));
  if (scrim) scrim.addEventListener('click', () => setNav(false));
  links.forEach((a) => a.addEventListener('click', () => setNav(false)));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('nav-open')) { setNav(false); menuBtn && menuBtn.focus(); } });

  // ---------- previous / next section at the end of each section ----------
  links.forEach((a, i) => {
    const sec = document.getElementById(a.getAttribute('href').slice(1));
    if (!sec) return;
    const pager = el('nav', 'sect-pager'); pager.setAttribute('aria-label', 'Previous and next section');
    const mk = (b, cls, word) => {
      const x = el('a', cls); x.href = b.getAttribute('href');
      x.appendChild(el('small', null, word)); x.appendChild(el('span', null, (cls === 'prev' ? '\u2190 ' : '') + b.querySelector('span').textContent + (cls === 'next' ? ' \u2192' : '')));
      return x;
    };
    if (links[i - 1]) pager.appendChild(mk(links[i - 1], 'prev', 'Previous'));
    if (links[i + 1]) pager.appendChild(mk(links[i + 1], 'next', 'Next'));
    if (pager.children.length) sec.appendChild(pager);
  });

  // ---------- live counts in the sidebar (follow the account manager filter) ----------
  function drawBadges() {
    if (!D) return;
    const today = new Date().toISOString().slice(0, 10);
    const counts = {
      renewals: [byAm(D.renewals || []).filter(inRenewalWindow).length, 'renewals due in the next 12 months'],
      top: [byAm(D.top || []).filter(isOpenKind).length, 'open tenders now', true],
      pages: [byAm((D.tender_pages || {}).pages || []).filter((r) => r.closes.slice(0, 10) >= today).length, 'open now', true],
      outside: [byAm(D.outside || []).filter((r) => r.deadline && r.deadline >= today).length, 'open now', true],
      donors: [byAm(D.donors || []).filter((r) => r.open === 'yes').length, 'open now', true],
      pipeline: [byAm(D.pipeline || []).filter((r) => r.fiscal_year >= today.slice(0, 4) && r.status !== 'tendered' && r.status !== 'possibly tendered').length, 'planned items not tendered yet'],
    };
    document.querySelectorAll('.navbadge').forEach((b) => {
      const c = counts[b.dataset.badge];
      if (!c || !c[0]) { b.hidden = true; return; }
      b.hidden = false; b.textContent = fmtInt(c[0]); b.title = `${fmtInt(c[0])} ${c[1]}`;
      b.classList.toggle('hot', !!c[2]);
    });
  }

  // ---------- account manager filter, kept in the address ----------
  const params = new URLSearchParams(location.search);
  if (params.get('am')) sel.value = params.get('am');
  if (clientsOnly) {
    if (params.get('clients') === '1') clientsOnly.checked = true;
    clientsOnly.addEventListener('change', () => {
      const p = new URLSearchParams(location.search);
      if (clientsOnly.checked) p.set('clients', '1'); else p.delete('clients');
      const q = p.toString();
      history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
      if (D) drawAll();
    });
  }
  sel.addEventListener('change', () => {
    const p = new URLSearchParams(location.search);
    if (sel.value) p.set('am', sel.value); else p.delete('am');
    const q = p.toString();
    history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
    if (D) drawAll();
  });

  let resizeTimer, lastW = window.innerWidth;
  window.addEventListener('resize', () => {
    if (window.innerWidth === lastW) return;
    lastW = window.innerWidth;
    clearTimeout(resizeTimer); resizeTimer = setTimeout(() => D && drawCharts(), 150);
  });

  // ---------- how fresh the data is ----------
  function drawAsOf() {
    const m = Object.fromEntries((D.meta || []).map((r) => [r.key, r.value]));
    const fmtDay = (s) => { const d = new Date(s + 'T00:00:00Z'); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
    const parts = [];
    if (m.joneps_published_to) parts.push(`JONEPS tenders published up to ${fmtDay(m.joneps_published_to)}`);
    if (m.joneps_status_checked) parts.push(`awards and statuses checked ${fmtDay(m.joneps_status_checked)}`);
    if (m.built) parts.push(`page built ${fmtDay(m.built)}`);
    const text = parts.join(' · ');
    document.querySelectorAll('[data-asof]').forEach((e) => { e.textContent = text; e.hidden = !text; });
    if (m.joneps_published_to && (Date.now() - new Date(m.joneps_published_to + 'T00:00:00Z')) > 14 * 864e5) {
      document.querySelectorAll('[data-asof]').forEach((e) => e.classList.add('stale'));
    }
    const run = (D.heartbeat || [])[0], line = document.getElementById('monitor_run');
    if (run && run.last_good_run && line) {
      const late = Date.now() - Date.parse(run.last_good_run) > 30 * 36e5;
      line.textContent = `Daily monitor last ran ${fmtDay(run.last_good_run.slice(0, 10))}, ${run.last_good_run.slice(11, 16)}` + (late ? '. It is late: new tenders may be missing' : '');
      line.hidden = false; line.classList.toggle('stale', late);
    }
  }

  const files = ['tenders', 'renewals', 'seniors_it', 'coverage', 'competitors', 'installed_base',
    'prices', 'price_tenders', 'head_to_head', 'brand_specs', 'buyers'];
  const optional = ['outside', 'pipeline', 'it_budget', 'budget_projects', 'donors', 'donor_winners', 'meta', 'top', 'heartbeat', 'contact_points'];  // missing file: the section shows empty instead of the page failing
  Promise.all([...files.map((f) => d3.csv(`data/${f}.csv`)), ...optional.map((f) => d3.csv(`data/${f}.csv`).catch(() => [])),
    d3.json('data/tender_pages.json').catch(() => null),
    d3.json('data/leads_internal.json').catch(() => null)])   // internal file: present only on the company PC
    .then((sets) => { D = Object.fromEntries([...files, ...optional, 'tender_pages', 'leads_internal'].map((f, i) => [f, sets[i]])); drawAsOf(); drawAll(); })
    .catch((err) => {
      console.error(err);
      document.querySelectorAll('.chart, [id$="_table"]').forEach((h) => { h.replaceChildren(el('div', 'empty', 'The data could not load.')); });
    });
})();
