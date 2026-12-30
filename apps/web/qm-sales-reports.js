/**
 * qm-sales-reports.js — the sales report and the warehouse stock report (owner request 2026-12-29).
 * For the owner, the Qatar Mobile admin, the accountant and the stock manager in their menu, and at a counter behind the
 * "Reports" tile. Counter staff see their own branch only: the API decides that, here the choice is just not shown.
 */
(function () {
  'use strict';
  if (!window.QM || !QM.route) return;
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; }
  function tag(n, name) { n.setAttribute('data-qm', name); return n; }

  var style = document.createElement('style');
  style.textContent = [
    '.sr-f{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:0 12px;align-items:end}.sr-f .field{margin-bottom:12px}.sr-f .field[hidden]{display:none}',
    '.sr-k{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:10px;margin:4px 0 16px}.sr-k div{background:#F1F5F9;border-radius:10px;padding:10px 14px}',
    '.sr-k span{display:block;font-size:12.5px;color:#56606B}.sr-k b{display:block;font-size:19px;color:#0B1F2A;margin-top:2px;font-variant-numeric:tabular-nums}.sr-k small{color:#56606B;font-size:12.5px}',
    '.sr-h{display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between;align-items:center;margin:0 0 12px}.sr-h b{font-size:15px}.sr-t{overflow-x:auto;-webkit-overflow-scrolling:touch}',
    '.sr-t table{width:100%;border-collapse:collapse;font-size:13.5px}.sr-t th,.sr-t td{padding:9px 10px;text-align:start;border-bottom:1px solid var(--line,#E2E8F0);vertical-align:top}.sr-t th{font-size:12.5px;color:#56606B;white-space:nowrap}',
    '.sr-t .n{text-align:end;font-variant-numeric:tabular-nums;white-space:nowrap}.sr-t .w{white-space:nowrap}.sr-t tfoot td{font-weight:700;border-top:2px solid #0B1F2A;border-bottom:0}.sr-low{color:#92400E;font-weight:600}.sr-out{color:#B3261E;font-weight:600}',
    '@media (max-width:640px){.sr-k{grid-template-columns:1fr 1fr}.sr-t td.e{display:none}.sr-t td{white-space:normal}}',
    '.sr-tabs{display:flex;gap:8px;margin:0 0 14px}.sr-tabs .btn.on{outline:2px solid #0e7490}'
  ].join('\n');
  document.head.appendChild(style);

  function cell(c, v) {
    if (v === null || v === undefined || v === '') return c.type === 'money' || c.type === 'number' ? '—' : '';
    return c.type === 'money' ? QM.money(v) : String(v);
  }
  function table(r) {
    var box = el('div', 'sr-t'); var t = el('table', 'stacked'); var h = el('tr');
    // The currency is said once, above the table.
    r.columns.forEach(function (c) { var th = el('th', c.type ? 'n' : '', c.label.replace(' (' + r.currency + ')', '')); th.scope = 'col'; h.appendChild(th); });
    var hd = el('thead'); hd.appendChild(h); t.appendChild(hd); var b = el('tbody');
    r.rows.forEach(function (row) {
      var tr = el('tr');
      r.columns.forEach(function (c) {
        var cls = c.type ? 'n' : /^(id|paidAt|receivedAt|phone|day)$/.test(c.key) ? 'w' : '';
        if (c.key === 'status' && row.code) cls = row.code === 'OUT' ? 'sr-out' : row.code === 'LOW' ? 'sr-low' : '';
        var td = el('td', cls, cell(c, row[c.key])); td.setAttribute('data-label', c.label.replace(' (' + r.currency + ')', '')); if (!td.textContent) td.className += ' e'; tr.appendChild(td);
      });
      b.appendChild(tr);
    });
    t.appendChild(b);
    if (r.rows.length && Object.keys(r.totals || {}).length) {
      var f = el('tfoot'); var fr = el('tr');
      r.columns.forEach(function (c, i) { var td = el('td', c.type ? 'n' : '', i === 0 ? 'Total' : c.key in r.totals ? cell(c, r.totals[c.key]) : ''); if (i) td.setAttribute('data-label', c.label.replace(' (' + r.currency + ')', '')); if (!td.textContent) td.className += ' e'; fr.appendChild(td); });
      f.appendChild(fr); t.appendChild(f);
    }
    box.appendChild(t); return box;
  }
  function cards(list) {
    var k = tag(el('div', 'sr-k'), 'report-summary');
    list.forEach(function (x) { var d = el('div'); d.appendChild(el('span', null, x[0])); d.appendChild(el('b', null, String(x[1]))); if (x[2]) d.appendChild(el('small', null, x[2])); k.appendChild(d); });
    return k;
  }
  function download(action, q, b) {
    b.disabled = true;
    QM.call(action, Object.assign({}, q, { format: 'xlsx' })).then(function (r) {
      b.disabled = false;
      if (!r || !r.ok) { QM.report(r); return; }
      var bin = atob(r.base64); var bytes = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var url = URL.createObjectURL(new Blob([bytes], { type: r.mimeType })); var a = document.createElement('a'); a.href = url; a.download = r.fileName;
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 2000);
      QM.toast(r.fileName + ' downloaded (' + r.rows + (r.rows === 1 ? ' row).' : ' rows).'), 'ok');
    }, function () { b.disabled = false; });
  }
  /** Fills a drop-down once its choices are known, keeping what is chosen. */
  function options(sel, list) {
    var v = sel.value; QM.clear(sel);
    list.forEach(function (o) { var x = document.createElement('option'); x.value = o[0]; x.textContent = o[1]; sel.appendChild(x); });
    sel.value = v; if (sel.selectedIndex < 0) sel.selectedIndex = 0;
  }

  /** The common frame: filters, then the summary, the table and the Excel button, redrawn whenever a filter changes. */
  function report(o) {
    var w = tag(el('div'), o.tag); var f = el('div', 'sr-f'); w.appendChild(f); var out = el('div'); w.appendChild(out); var turn = 0;
    function load() {
      var q = o.query(); if (!q) return;
      var my = ++turn; out.style.opacity = '.55';
      QM.call(o.action, q).then(function (r) {
        if (my !== turn) return;  // a later choice is already loading
        out.style.opacity = ''; QM.clear(out);
        if (!r || !r.ok) { out.appendChild(QM.errorBlock((r && r.message) || 'The report could not be loaded.')); return; }
        o.ready(r);
        out.appendChild(cards(o.cards(r)));
        var h = el('div', 'sr-h'); h.appendChild(tag(el('b', null, o.heading(r)), 'report-heading'));
        var x = tag(QM.button('Download Excel', function () { download(o.exportAction, q, x); }), 'report-excel'); x.disabled = !r.rowCount; h.appendChild(x); out.appendChild(h);
        if (!r.rowCount) { out.appendChild(QM.emptyBlock(o.empty[0], o.empty[1])); return; }
        out.appendChild(table(r));
        if (r.rowCount > r.rows.length) out.appendChild(el('p', 'soft', 'Showing the first ' + r.rows.length + ' of ' + r.rowCount + ' rows. The total counts all of them, and so does the Excel file.'));
      }, function () { if (my === turn) { out.style.opacity = ''; QM.clear(out); out.appendChild(QM.errorBlock('The report could not be loaded. Check the connection and try again.')); } });
    }
    o.filters.forEach(function (x) { f.appendChild(x.field); x.input.addEventListener('change', load); });
    load(); return w;
  }
  function filter(label, input, name) { tag(input, name); return { input: input, field: QM.field(label, input) }; }

  function sales() {
    var period = filter('Period', QM.select([{ value: 'daily', label: 'Today' }, { value: 'weekly', label: 'Last 7 days' }, { value: 'monthly', label: 'This month' }, { value: 'yearly', label: 'This year' }, { value: 'custom', label: 'Choose dates' }], 'monthly'), 'sales-period');
    var from = filter('From', QM.input('date', ''), 'sales-from'); var to = filter('To', QM.input('date', ''), 'sales-to'); from.field.hidden = to.field.hidden = true;
    var branch = filter('Branch', QM.select([{ value: '', label: 'All branches' }], ''), 'sales-branch'); branch.field.hidden = true;
    var service = filter('Service', QM.select([{ value: '', label: 'All services' }, { value: 'SCREEN_PROTECTION', label: 'Screen protection' }, { value: 'REPAIR', label: 'Repairs' }], ''), 'sales-service');
    var view = filter('Show', QM.select([{ value: 'LIST', label: 'Every sale' }], 'LIST'), 'sales-view');
    period.input.addEventListener('change', function () { from.field.hidden = to.field.hidden = period.input.value !== 'custom'; });
    return report({
      tag: 'sales-report', action: 'sales.report', exportAction: 'sales.export', filters: [period, from, to, branch, service, view],
      query: function () {
        var q = { period: period.input.value, branchId: branch.input.value || undefined, service: service.input.value || undefined, view: view.input.value };
        if (q.period === 'custom') { if (!from.input.value || !to.input.value) return null; q.from = from.input.value; q.to = to.input.value; }
        return q;
      },
      ready: function (r) {
        options(view.input, r.views.map(function (v) { return [v.id, v.label]; }));
        branch.field.hidden = !r.branches.length; if (r.branches.length) options(branch.input, [['', 'All branches']].concat(r.branches.map(function (b) { return [b.branchId, b.name]; })));
      },
      heading: function (r) { return r.place + ' · ' + (r.period.from === r.period.to ? r.period.from : r.period.from + ' to ' + r.period.to) + ' · amounts in ' + r.currency; },
      cards: function (r) { var s = r.summary; return [['Total sales', QM.money(s.total), s.sales + (s.sales === 1 ? ' sale' : ' sales')], ['Screen protection', QM.money(s.protectionTotal), s.protection + ' sold'],
        ['Repairs', QM.money(s.repairTotal), s.repairs + ' delivered'], ['Waiting for payment now', QM.money(s.waitingTotal), s.waiting + ' open, not in the total']]; },
      empty: ['No sales in this period', 'Choose another period. A sale appears here once it is paid.']
    });
  }

  function stock() {
    var store = filter('Store', QM.select([{ value: '', label: 'All stores' }], ''), 'stockrep-store'); store.field.hidden = true;
    var section = filter('Section', QM.select([{ value: '', label: 'All sections' }], ''), 'stockrep-section');
    var status = filter('Items', QM.select([{ value: 'ALL', label: 'All items' }], 'ALL'), 'stockrep-status');
    function devices() { return section.input.value === 'RECEIVED_DEVICES'; }
    return report({
      tag: 'stock-report', action: 'stock.report', exportAction: 'stock.reportExport', filters: [store, section, status],
      query: function () { status.field.hidden = devices(); return { branchId: store.input.value || undefined, section: section.input.value || undefined, status: status.input.value }; },
      ready: function (r) {
        options(section.input, [['', 'All sections']].concat(r.sections.map(function (s) { return [s.sectionId, s.name]; }))); options(status.input, r.statuses.map(function (s) { return [s.id, s.label]; }));
        store.field.hidden = !r.stores.length; if (r.stores.length) options(store.input, [['', 'All stores']].concat(r.stores.map(function (s) { return [s.branchId, s.name]; })));
      },
      heading: function (r) { return r.place + ' · now · amounts in ' + r.currency; },
      cards: function (r) {
        var s = r.summary;
        if (devices()) return [['Devices in store', s.devices], ['Value', QM.money(s.deviceValue)]];
        return [['Items', s.items], ['Units', s.units], ['Low stock', s.low], ['Out of stock', s.out]].concat('costValue' in s ? [['Value at cost', QM.money(s.costValue)]] : [], [['Value at selling price', QM.money(s.sellValue)]]);
      },
      empty: ['Nothing to show', 'No item matches these choices.']
    });
  }

  QM.route('r-sales', function () { return QM.card('Sales report', sales()); });
  QM.route('r-stock', function () { return QM.card('Warehouse stock report', stock()); });
  window.QMReports = { sales: sales, stock: stock };

  var frame = window.buildFrame;
  if (typeof frame === 'function') {
    window.buildFrame = function (config) {
      var role = ((QM.state && QM.state.me) || {}).role;
      if (config && config.nav && /^(SUPER_ADMIN|QM_ADMIN|ACCOUNTANT|STOCK_MANAGER|SUPERVISOR)$/.test(role || '')) {
        var c = {}; for (var k in config) if (Object.prototype.hasOwnProperty.call(config, k)) c[k] = config[k];
        c.nav = config.nav.concat([{ page: 'r-sales', label: 'Sales report', icon: '▥' }, { page: 'r-stock', label: 'Warehouse stock report', icon: '▤' }]); config = c;
      }
      return frame.call(this, config);
    };
  }
})();
