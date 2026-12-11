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
    if (Math.abs(n) >= 1e6) return d3.format('.3~s')(n).replace('G', 'B');
    if (Math.abs(n) >= 1e4) return d3.format('.3~s')(n);
    return fmtJod(n);
  };
  const isTrue = (v) => String(v).toLowerCase() === 'true';
  const utc = (s) => new Date(String(s).slice(0, 10) + 'T00:00:00Z');
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const setText = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };

  const sel = document.getElementById('am-select');
  const getAm = () => sel.value || '';
  const byAm = (rows) => { const a = getAm(); return a ? rows.filter((r) => r.account_manager === a) : rows; };
  const now = Date.now();
  const inRenewalWindow = (r) => { const d = utc(r.expected_tender).getTime(); return d >= now - 60 * DAY && d <= now + 365 * DAY; };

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

  // ---------- sections ----------
  let D = null;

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
      sort: { key: 'expected_tender', dir: 1 },
      search: (r) => [r.entity, r.title, r.brand, r.incumbent, r.tender_no, r.area].join(' '),
      filters: [{ id: 'brand', label: 'Brand', options: [['', 'All brands'], ['p', 'Partner brands'], ['o', 'Other brands']],
        test: (r, v) => !v || (v === 'p') === isTrue(r.partner_brand) }],
      empty: 'No renewals expected in the next 12 months for this selection.',
      columns: [
        { key: 'expected_tender', label: 'Expected tender', date: true, sortVal: (r) => r.expected_tender, render: (r) => {
          const d = utc(r.expected_tender);
          return d.getTime() < now ? pill(monthYear(d) + ' · due', 'warn') : monthYear(d);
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

  function drawSeniors() {
    const rows = D.seniors_it;
    const c = (res) => rows.filter((r) => r.result === res).length;
    const cheap = rows.filter((r) => r.result === 'lost' && isTrue(r.lost_while_cheapest)).length;
    const host = document.getElementById('sit_summary');
    host.replaceChildren();
    const tiles = [
      ['', 'Bids seen on JONEPS', rows.length, 'tenders from 2023 to 2026'],
      ['ok', 'Won', c('won'), 'final award to Seniors IT'],
      ['bad', 'Lost', c('lost'), `${cheap} of them while cheapest`],
      ['warn', 'Pending', c('pending'), 'no final award yet'],
    ];
    for (const [cls, k, v, n] of tiles) {
      const d = el('div', 'card tile ' + cls);
      d.append(el('div', 'k', k), el('div', 'v', fmtInt(v)), el('div', 'n', n));
      host.appendChild(d);
    }
    const order = { lost: 0, pending: 1, won: 2 };
    table('sit_table', {
      rows, pageSize: 10, placeholder: 'Search tender, entity or winner',
      sort: { key: 'result', dir: 1 },
      search: (r) => [r.title, r.entity, r.winners, r.tender_no, r.area].join(' '),
      filters: [{ id: 'res', label: 'Result', options: [['', 'All results'], ['won', 'Won'], ['lost', 'Lost'], ['pending', 'Pending']],
        test: (r, v) => !v || r.result === v }],
      columns: [
        { key: 'title', label: 'Tender', cls: 'ar wrap' },
        { key: 'entity', label: 'Entity', cls: 'ar', sortVal: (r) => r.entity },
        { key: 'result', label: 'Result', sortVal: (r) => order[r.result] ?? 3, render: (r) => {
          const cheapLost = r.result === 'lost' && isTrue(r.lost_while_cheapest);
          return pill(cheapLost ? 'lost while cheapest' : r.result, r.result === 'won' ? 'ok' : r.result === 'lost' ? 'bad' : 'warn');
        } },
        { key: 'our_price_rank', label: 'Price rank', num: true, sortVal: (r) => num(r.our_price_rank), render: (r) => r.our_price_rank ? `${r.our_price_rank} of ${r.bidders || '?'}` : '' },
        { key: 'gap_to_winner_pct', label: 'vs winner', num: true, sortVal: (r) => num(r.gap_to_winner_pct), render: (r) => {
          const g = num(r.gap_to_winner_pct); return g == null ? '' : (g > 0 ? '+' : '') + g + '%';
        } },
        { key: 'winners', label: 'Winner', cls: 'ar wrap' },
        { key: 'tender_no', label: 'Tender no.', sortVal: (r) => r.tender_no, render: tenderNo },
      ],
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

  function drawCharts() { drawMarket(); drawRenewals(); drawEntities(); drawCompetitors(); }
  function drawAll() {
    drawKpis(); drawRenewals(); drawMarket(); drawSeniors(); drawEntities();
    drawCompetitors(); drawInstalledBase(); drawTenders();
  }

  // ---------- navigation: highlight the section in view ----------
  const links = [...document.querySelectorAll('#navlinks a')];
  function setActive(id) {
    for (const a of links) {
      const on = a.getAttribute('href') === '#' + id;
      a.classList.toggle('active', on);
      if (on) { a.setAttribute('aria-current', 'true'); if (a.scrollIntoView && a.parentElement.scrollWidth > a.parentElement.clientWidth) a.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
      else a.removeAttribute('aria-current');
    }
  }
  if ('IntersectionObserver' in window) {
    const vis = new Map();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) vis.set(e.target.id, e.isIntersecting);
      const first = links.map((a) => a.getAttribute('href').slice(1)).find((id) => vis.get(id));
      if (first) setActive(first);
    }, { rootMargin: '-90px 0px -60% 0px' });
    document.querySelectorAll('main .sect').forEach((s) => io.observe(s));
  }
  setActive('overview');

  // ---------- account manager filter, kept in the address ----------
  const params = new URLSearchParams(location.search);
  if (params.get('am')) sel.value = params.get('am');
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

  const files = ['tenders', 'renewals', 'seniors_it', 'coverage', 'competitors', 'installed_base'];
  Promise.all(files.map((f) => d3.csv(`data/${f}.csv`)))
    .then((sets) => { D = Object.fromEntries(files.map((f, i) => [f, sets[i]])); drawAll(); })
    .catch((err) => {
      console.error(err);
      document.querySelectorAll('.chart, [id$="_table"]').forEach((h) => { h.replaceChildren(el('div', 'empty', 'The data could not load.')); });
    });
})();
