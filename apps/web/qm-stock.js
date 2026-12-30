/*
 * qm-stock.js — the stock manager's workspace (owner decision 2026-12-19).
 *
 * Only the stock manager (and the platform owner) changes stock. One store per branch, in sections:
 *   Dashboard    every store at a glance: units, value at cost and at selling price, low stock, devices to hand over, sales.
 *   Stores       open a store at any branch, rename it, close it (empty) or reopen it.
 *   Sections     the store sections (spare parts, protection, and any other).
 *   Items        the stock catalogue: brand and collection for spare parts, the opening quantity per store, or many
 *                items at once (paste a sheet).
 *   Purchase     stock bought into a store (new quantities of existing items).
 *   Transfer     stock moved from one store to another.
 *   Stock count  a barcode count of one store's section; the differences are applied as recorded corrections.
 *   Handover     a store's received trade-in devices handed to Qatar Mobile's storekeeper, with the receipt to sign.
 *   Movements    every change, with its reason and reference.
 * The kiosks see their store and sell from it.
 */
(function () {
  'use strict';
  if (!window.QM || typeof QM.portal !== 'function') return;
  var el = QM.el || function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; };
  var CUR = 'QAR';
  function money(v) { return QM.money(v || 0) + ' ' + CUR; }
  function esc(v) { return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function key() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'k-' + Date.now() + '-' + Math.random().toString(36).slice(2); }
  function btn(label, fn, cls, tag) { var b = QM.button(label, fn, cls); if (tag) b.setAttribute('data-qm', tag); return b; }
  function bar() { var d = el('div', 'kq-actions st-bar'); return d; }
  function num(type, v, ph) { var i = QM.input(type || 'number', v === undefined || v === null ? '' : String(v), ph || ''); if ((type || 'number') === 'number') { i.min = '0'; i.step = 'any'; } return i; }

  var css = [
    '.st-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:12px;margin-bottom:16px}',
    '.st-kpi{background:#fff;border:1px solid var(--line,#E2E8F0);border-radius:14px;padding:14px 16px}.st-kpi span{display:block;color:#56606B;font-size:12.5px}',
    '.st-kpi b{display:block;font-size:22px;color:#0B1F2A;margin-top:4px;font-variant-numeric:tabular-nums}.st-kpi.warn b{color:#B3261E}',
    '.st-stores{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:12px;margin-bottom:16px}',
    '.st-store{background:#fff;border:1px solid var(--line,#E2E8F0);border-radius:14px;padding:14px 16px}.st-store h4{margin:0 0 2px;font-size:16px}',
    '.st-store .soft{font-size:12.5px}.st-store dl{display:grid;grid-template-columns:1fr auto;gap:4px 12px;margin:10px 0 0;font-size:13.5px}.st-store dt{color:#56606B}.st-store dd{margin:0;text-align:end;font-variant-numeric:tabular-nums}',
    '.st-bar{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}.st-pick{display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin-bottom:14px}.st-pick .field{margin:0;min-width:220px}',
    '.st-line{display:grid;grid-template-columns:minmax(0,1fr) 110px 120px 40px;gap:8px;align-items:end;margin-bottom:8px}.st-line .field{margin:0}',
    '.st-buy{display:grid;grid-template-columns:150px minmax(0,1fr) 80px 100px 100px 40px;gap:6px;align-items:center;margin-bottom:6px}.st-buy-h b{font-size:12px;color:#64748b}',
    '.st-buy .st-new{grid-column:1/-1;font-size:12px;color:#0e7490;margin-top:-4px}',
    '@media (max-width:760px){.st-buy{grid-template-columns:1fr 1fr}.st-buy-h{display:none}}',
    '.st-sug{position:fixed;z-index:70;background:#fff;border:1px solid var(--line,#E2E8F0);border-radius:10px;box-shadow:0 10px 30px rgba(15,23,42,.18);overflow:auto;padding:4px}',
    '.st-sug-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:9px 10px;border-radius:7px;cursor:pointer}.st-sug-row:hover,.st-sug-row.on{background:#E7F4F8}',
    '.st-sug-row b{display:block;font-size:14px;color:#0B1F2A}.st-sug-row div span{font-size:12.5px;color:#56606B;overflow-wrap:anywhere}.st-sug-q{flex:none;font-size:12.5px;color:#56606B;font-variant-numeric:tabular-nums}.st-sug-none{padding:9px 10px;font-size:13px;color:#56606B}',
    '.gr{max-width:860px}.gr-two{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}.gr-tools{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin:0 0 8px}.gr-hint{font-size:13px;color:#56606B;margin:0 0 16px}.gr-label{font-weight:600;font-size:14px;margin:0 0 8px}',
    '.gr-line{display:grid;grid-template-columns:28px minmax(0,1.1fr) minmax(0,1.6fr) minmax(0,1.3fr) 84px 44px;gap:8px;align-items:center;margin-bottom:8px}.gr-cost .gr-line{grid-template-columns:28px minmax(0,1.1fr) minmax(0,1.5fr) minmax(0,1.2fr) 76px 92px 44px}',
    '.gr:not(.gr-cost) [data-qm="buy-cost"]{display:none}.gr-line .btn{padding:0;min-height:44px}.gr-no{text-align:end;color:#56606B;font-size:14px}.gr-line input{min-width:0;width:100%}.gr-line input[readonly]{background:#F1F5F9}',
    '.gr-new{grid-column:2/-1;display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:13px;color:#075985;background:#E7F4F8;border-radius:8px;padding:6px 10px}.gr-new input{width:130px;flex:none}.gr-new[hidden],.gr .field[hidden]{display:none}',
    '.gr-sum{background:#F1F5F9;border-radius:8px;padding:10px 12px;font-size:14px;margin:4px 0 12px}.gr-check{display:flex;gap:8px;align-items:center;font-size:14px;cursor:pointer}.gr-check input{width:auto;margin:0}',
    '.gr-foot{display:flex;justify-content:flex-end;gap:10px;border-top:1px solid var(--line,#E2E8F0);padding-top:16px;margin-top:8px}.btn.gr-ok{background:#1E7A47;color:#fff}.btn.gr-ok:hover:not(:disabled){background:#17613A}',
    '@media (max-width:760px){.gr-two{grid-template-columns:1fr}.gr-line,.gr-cost .gr-line{grid-template-columns:24px minmax(0,1fr) 84px 44px;border-bottom:1px solid var(--line,#E2E8F0);padding-bottom:10px}.gr-line [data-qm="buy-sku"]{grid-column:2/4}.gr-line .btn{grid-column:4;grid-row:1}.gr-line [data-qm="buy-name"]{grid-column:2/-1}.gr-line [data-qm="buy-serial"]{grid-column:2}.gr-line [data-qm="line-qty"]{grid-column:3/-1}.gr-line [data-qm="buy-cost"]{grid-column:2/-1}.gr-foot .btn{flex:1}}',
    '.st-speed{display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;font-weight:600}.st-FAST{background:#dcfce7;color:#166534}.st-NORMAL{background:#e0f2fe;color:#075985}.st-SLOW{background:#fef3c7;color:#92400e}.st-NONE{background:#fee2e2;color:#991b1b}',
    '.st-chips{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.st-chips button.on{outline:2px solid #0e7490}',
    '@media (max-width:640px){.st-line{grid-template-columns:minmax(0,1fr) 90px 40px}.st-line .st-cost{grid-column:1/3}}',
    '.st-low{color:#B3261E;font-weight:700}.st-ok{color:#1E7A47;font-weight:700}.st-pos{color:#1E7A47}.st-neg{color:#B3261E}',
    'textarea.st-paste{width:100%;min-height:160px;box-sizing:border-box;font:13px ui-monospace,Menlo,Consolas,monospace;padding:10px;border:1px solid var(--line,#E2E8F0);border-radius:10px}',
    '.st-print{position:fixed;inset:0;z-index:4000;background:rgba(15,19,22,.6);display:flex;flex-direction:column;align-items:center;padding:16px;overflow:auto}',
    '.st-print .st-pbar{display:flex;gap:8px;margin-bottom:12px}.st-print iframe{width:min(820px,100%);height:calc(100vh - 90px);border:0;border-radius:12px;background:#fff}'
  ].join('\n');
  var styleEl = document.createElement('style'); styleEl.textContent = css; document.head.appendChild(styleEl);

  var NAV = [
    { page: 's-dash', label: 'Dashboard', icon: '◧' },
    { page: 's-items', label: 'Items', icon: '▤' },
    { page: 's-speed', label: 'Fast & slow sellers', icon: '⚡' },
    { page: 's-po', label: 'Purchase orders', icon: '✎' },
    { page: 's-purchase', label: 'Goods receipt (GRPO)', icon: '＋' },
    { page: 's-transfer', label: 'Transfer', icon: '⇄' },
    { page: 's-count', label: 'Stock count', icon: '▦' },
    { page: 's-handover', label: 'Handover to QM', icon: '➤' },
    { page: 's-moves', label: 'Movements', icon: '≡' },
    { page: 's-stores', label: 'Stores & branches', icon: '⌂' },
    { page: 's-sections', label: 'Sections', icon: '☰' }
  ];

  // The supervisor (owner request 2026-12-30) sees every store, transfers and counts; the rest is the stock manager's.
  var OVERSEE = ['s-dash', 's-speed', 's-transfer', 's-count', 's-moves'];
  function manages() { return ((QM.state && QM.state.me) || {}).role !== 'SUPERVISOR'; }

  QM.portal('stock', function (me) {
    window.buildFrame({ mark: 'QM', title: (me && me.platform) || 'Qatar Mobile', search: false,
      nav: manages() ? NAV : NAV.filter(function (n) { return OVERSEE.indexOf(n.page) > -1; }) });
  });

  // The platform owner reaches the same workspace from the admin menu.
  if (typeof window.buildFrame === 'function') {
    var frame = window.buildFrame;
    window.buildFrame = function (config) {
      var r = QM.state && QM.state.me && QM.state.me.role;
      if (config && config.nav && r === 'SUPER_ADMIN' && config.nav.some(function (n) { return n.page === 'a-home'; }) &&
          !config.nav.some(function (n) { return n.page === 's-dash'; })) {
        var c = {}; for (var k in config) if (Object.prototype.hasOwnProperty.call(config, k)) c[k] = config[k];
        c.nav = config.nav.concat([{ page: 's-dash', label: 'Stock', icon: '▤' }]); config = c;
      }
      return frame.call(this, config);
    };
  }

  /* ---------------------------------------------------------------- shared state */
  var S = { stores: null, branch: '', sections: null };
  function stores() {
    if (S.stores) return Promise.resolve(S.stores);
    return QM.call('stock.stores', {}).then(function (r) { if (r && r.ok) S.stores = r; return r; });
  }
  // Services are billed only: they are not received, ordered, transferred or counted (owner request 2026-12-29).
  function stockable() {
    return QM.call('stock.items', {}).then(function (r) {
      if (r && r.ok) { r.items = r.items.filter(function (i) { return !i.isService; }); r.sections = r.sections.filter(function (s) { return s.kind !== 'SERVICE'; }); }
      return r;
    });
  }
  function sections() {
    if (S.sections) return Promise.resolve(S.sections);
    return QM.call('stock.sections', {}).then(function (r) { if (r && r.ok) S.sections = r.sections; return S.sections || []; });
  }
  function storeSelect(list, value, tag, label) {
    var open = list.filter(function (s) { return s.active; });
    var sel = QM.select([{ value: '', label: 'Choose a store' }].concat(open.map(function (s) { return { value: s.branchId, label: s.name + ' · ' + s.vendor }; })), value || '');
    if (tag) sel.setAttribute('data-qm', tag);
    return QM.field(label || 'Store', sel);
  }
  function page(title, sub) {
    var w = el('div'); w.setAttribute('data-qm', 'stock-page');
    if (sub) w.appendChild(el('p', 'soft', sub));
    void title; return w;
  }
  function moreNav(w) {
    // Only the platform owner, who has one menu entry, needs the workspace's other screens here.
    if (!(QM.state && QM.state.me && QM.state.me.role === 'SUPER_ADMIN')) return;
    var b = bar();
    NAV.forEach(function (n) { if (n.page !== 's-dash') b.appendChild(btn(n.label, function () { QM.go(n.page); }, 'secondary small')); });
    w.appendChild(b);
  }

  /* ---------------------------------------------------------------- Dashboard */
  QM.route('s-dash', function () {
    return QM.call('stock.dashboard', {}).then(function (r) {
      if (!r || !r.ok) return QM.errorBlock((r && r.message) || 'Not available.');
      var w = page('Dashboard', 'Every store at a glance. Values are at cost and at selling price.');
      moreNav(w);
      var t = r.totals;
      var k = el('div', 'st-kpis'); k.setAttribute('data-qm', 'stock-kpis');
      [['Stores', t.stores], ['Units in stock', t.units], ['Value at cost', money(t.costValue)], ['Value at selling price', money(t.sellValue)],
        ['Low-stock items', t.low, t.low > 0], ['Devices in stores', t.devices], ['Ready to hand over', t.readyToHandOver], ['Sales, last 30 days', money(t.sales30)]]
        .forEach(function (x) { var d = el('div', 'st-kpi' + (x[2] ? ' warn' : '')); d.appendChild(el('span', null, x[0])); d.appendChild(el('b', null, String(x[1]))); k.appendChild(d); });
      w.appendChild(k);
      var g = el('div', 'st-stores');
      if (!r.stores.length) g.appendChild(QM.emptyBlock('No store yet', 'Open the first store under Stores & branches.'));
      r.stores.forEach(function (s) {
        var c = el('div', 'st-store'); c.setAttribute('data-qm', 'stock-store-card');
        c.appendChild(el('h4', null, s.name)); c.appendChild(el('div', 'soft', s.vendor + (s.active ? '' : ' · closed')));
        var dl = el('dl');
        [['Items in stock', s.items], ['Units', s.units], ['Value at cost', money(s.costValue)], ['Value at selling price', money(s.sellValue)],
          ['Low stock', s.low], ['Devices received', s.devices + (s.readyToHandOver ? ' (' + s.readyToHandOver + ' ready)' : '')],
          ['Protection sold (30 days)', s.protection.sold + ' · ' + money(s.protection.total)], ['Repairs delivered (30 days)', s.repair.delivered + ' · ' + money(s.repair.total)],
          ['Waiting for payment', s.protection.waiting + s.repair.waiting]]
          .forEach(function (x) { dl.appendChild(el('dt', null, x[0])); var dd = el('dd', x[0] === 'Low stock' && x[1] > 0 ? 'st-low' : null, String(x[1])); dl.appendChild(dd); });
        c.appendChild(dl);
        var b = bar(); b.style.margin = '12px 0 0';
        b.appendChild(btn('Count', function () { S.branch = s.branchId; QM.go('s-count'); }, 'secondary small'));
        if (manages()) b.appendChild(btn('Goods receipt', function () { S.branch = s.branchId; QM.go('s-purchase'); }, 'secondary small'));
        if (s.readyToHandOver && manages()) b.appendChild(btn('Hand over', function () { S.branch = s.branchId; QM.go('s-handover'); }, 'secondary small'));
        c.appendChild(b); g.appendChild(c);
      });
      w.appendChild(g);
      if (r.lowItems.length) w.appendChild(QM.card('Low stock', QM.table([
        { key: 'store', label: 'Store' }, { key: 'name', label: 'Item' },
        { key: 'quantity', label: 'In stock', render: function (x) { return el('span', 'st-low', String(x.quantity)); } }, { key: 'lowStockLevel', label: 'Warn at' }
      ], r.lowItems)));
      if ((r.purchaseOrders || []).length) w.appendChild(QM.card('Open purchase orders', QM.table([
        { key: 'poId', label: 'Order' }, { key: 'supplier', label: 'Supplier' }, { key: 'store', label: 'Store' },
        { key: 'status', label: 'Status', render: function (o) { return el('span', o.overdue ? 'st-low' : null, o.statusLabel + (o.overdue ? ' · overdue' : '')); } },
        { key: 'expectedDate', label: 'Expected' }, { key: 'received', label: 'Received', render: function (o) { return o.received + ' / ' + o.ordered; } },
        { key: 'total', label: 'Value', render: function (o) { return money(o.total); } },
        { key: 'x', label: '', render: function (o) { return !manages() ? '' : btn('Open', function () { poState.open = o.poId; QM.go('s-po'); }, 'secondary small'); } }
      ], r.purchaseOrders)));
      if (r.moves.length) w.appendChild(QM.card('Latest movements', movesTable(r.moves)));
      return w;
    });
  });

  function movesTable(moves) {
    return QM.table([
      { key: 'at', label: 'When' }, { key: 'store', label: 'Store' }, { key: 'name', label: 'Item' },
      { key: 'change', label: 'Change', render: function (x) { return el('span', x.change > 0 ? 'st-pos' : 'st-neg', (x.change > 0 ? '+' : '') + x.change); } },
      { key: 'quantityAfter', label: 'After' }, { key: 'reason', label: 'Why', render: function (x) { return REASON[x.reason] || x.reason; } },
      { key: 'ref', label: 'Reference' }, { key: 'note', label: 'Note' }, { key: 'by', label: 'By' }
    ], moves);
  }
  var REASON = { PURCHASE: 'Purchase', TRANSFER_OUT: 'Transfer out', TRANSFER_IN: 'Transfer in', COUNT: 'Stock count', SALE: 'Sale', REPAIR: 'Repair',
    REFUND: 'Refund', RECEIVED: 'Received', ADJUSTMENT: 'Correction' };

  /* ---------------------------------------------------------------- Stores & branches */
  QM.route('s-stores', function () {
    S.stores = null;
    return stores().then(function (r) {
      if (!r || !r.ok) return QM.errorBlock((r && r.message) || 'Not available.');
      var w = page('Stores', 'One store per branch. Open a store at any branch; close a store once it is empty.');
      w.appendChild(QM.card('Stores', r.stores.length ? QM.table([
        { key: 'name', label: 'Store' }, { key: 'branch', label: 'Branch' }, { key: 'vendor', label: 'Partner' },
        { key: 'active', label: 'Status', render: function (s) { return el('span', s.active ? 'st-ok' : 'soft', s.active ? 'Open' : 'Closed'); } },
        { key: 'opened', label: 'Opened' },
        { key: 'x', label: '', render: function (s) { return btn('Edit', function () { editStore(s); }, 'secondary small', 'store-edit'); } }
      ], r.stores) : QM.emptyBlock('No store yet', 'Open the first store below.')));
      var add = el('div');
      if (!r.branches.length) add.appendChild(el('p', 'soft', 'Every active branch has a store. Add branches under the partner\u2019s branches first.'));
      else {
        var b = QM.select([{ value: '', label: 'Choose the branch' }].concat(r.branches.map(function (x) { return { value: x.branchId, label: x.name + ' · ' + x.vendor }; })), '');
        b.setAttribute('data-qm', 'store-branch');
        var n = QM.input('text', '', 'e.g. Landmark store'); n.setAttribute('data-qm', 'store-name');
        add.appendChild(QM.field('Branch', b)); add.appendChild(QM.field('Store name (optional)', n));
        add.appendChild(btn('Open the store', function () {
          if (!b.value) { QM.toast('Choose the branch.', 'danger'); return; }
          QM.call('stock.saveStore', { branchId: b.value, name: n.value.trim() }).then(function (x) { if (QM.report(x)) { S.stores = null; QM.go('s-stores'); } });
        }, null, 'store-open'));
      }
      w.appendChild(QM.card('Open a store at a branch', add));
      return w;
    });
  });
  function editStore(s) {
    var body = el('div');
    var n = QM.input('text', s.name, 'Store name');
    var a = QM.select([{ value: 'true', label: 'Open' }, { value: 'false', label: 'Closed' }], s.active ? 'true' : 'false');
    body.appendChild(QM.field('Store name', n)); body.appendChild(QM.field('Status', a, 'A store can be closed only when it is empty.'));
    QM.modal({ title: s.name, body: body, confirmLabel: 'Save', collect: function () { return { name: n.value.trim(), active: a.value === 'true' }; } }).then(function (x) {
      if (!x) return;
      QM.call('stock.saveStore', { branchId: s.branchId, name: x.name, active: x.active }).then(function (r) { if (QM.report(r)) { S.stores = null; QM.go('s-stores'); } });
    });
  }

  /* ---------------------------------------------------------------- Sections */
  var KIND = { SPARE_PARTS: 'Spare parts', PROTECTION: 'Screen protection (sold at the counter)', OTHER: 'Other', SERVICE: 'Services (billed only, no quantity)' };
  QM.route('s-sections', function () {
    S.sections = null;
    return QM.call('stock.sections', {}).then(function (r) {
      if (!r || !r.ok) return QM.errorBlock((r && r.message) || 'Not available.');
      var w = page('Sections', 'The sections of every store. A protection section\u2019s items are the products sold at the counter.');
      var b = bar(); b.appendChild(btn('New section', function () { editSection(null); }, null, 'section-new')); w.appendChild(b);
      w.appendChild(QM.card('Sections', QM.table([
        { key: 'name', label: 'Section' }, { key: 'kind', label: 'Holds', render: function (s) { return KIND[s.kind] || s.kind; } },
        { key: 'posCode', label: 'Carrefour barcode', render: function (s) { return s.posCode ? s.posCode + (s.posName ? ' \u00b7 ' + s.posName : '') : '\u2014'; } },
        { key: 'displayOrder', label: 'Order' }, { key: 'active', label: 'Status', render: function (s) { return s.active ? 'In use' : 'Not used'; } },
        { key: 'x', label: '', render: function (s) { return btn('Edit', function () { editSection(s); }, 'secondary small'); } }
      ], r.sections)));
      return w;
    });
  });
  function editSection(s) {
    var body = el('div');
    var n = QM.input('text', s ? s.name : '', 'e.g. Accessories'); n.setAttribute('data-qm', 'section-name');
    var k = QM.select(Object.keys(KIND).filter(function (x) { return x !== 'SERVICE'; }).map(function (x) { return { value: x, label: KIND[x] }; }), s ? s.kind : 'OTHER');
    var o = num('number', s ? s.displayOrder : 10);
    var a = QM.select([{ value: 'true', label: 'In use' }, { value: 'false', label: 'Not used' }], s && !s.active ? 'false' : 'true');
    body.appendChild(QM.field('Name', n)); if (!s || ['SPARE_PARTS', 'PROTECTION', 'SERVICE'].indexOf(s.sectionId) < 0) body.appendChild(QM.field('Holds', k));
    var pc = QM.input('text', s ? s.posCode : '', 'e.g. 2000011095659'); pc.setAttribute('data-qm', 'section-pos-code'); pc.setAttribute('inputmode', 'numeric');
    var pn = QM.input('text', s ? s.posName : '', 'e.g. QM Screen protection');
    body.appendChild(QM.field('Carrefour barcode', pc, 'Every product of this section is sold at the Carrefour checkout under this barcode; it prints on the payment slip.'));
    body.appendChild(QM.field('Carrefour item name', pn));
    body.appendChild(QM.field('Order', o)); body.appendChild(QM.field('Status', a));
    QM.modal({ title: s ? 'Edit section' : 'New section', body: body, confirmLabel: 'Save', collect: function () {
      if (n.value.trim().length < 2) { QM.toast('Give the section a name.', 'danger'); return false; }
      if (pc.value.trim() && !/^\d{8,14}$/.test(pc.value.trim())) { QM.toast('The Carrefour barcode is 8 to 14 digits.', 'danger'); return false; }
      return { sectionId: s ? s.sectionId : '', name: n.value.trim(), kind: s && s.kind === 'SERVICE' ? 'SERVICE' : k.value, displayOrder: o.value, active: a.value === 'true', posCode: pc.value.trim(), posName: pn.value.trim() };
    } }).then(function (x) { if (x) QM.call('stock.saveSection', x).then(function (r) { if (QM.report(r)) { S.sections = null; QM.go('s-sections'); } }); });
  }

  /* ---------------------------------------------------------------- Items */
  var itemsState = { section: '' };
  QM.route('s-items', function () {
    return Promise.all([QM.call('stock.items', { section: itemsState.section || undefined }), stores()]).then(function (rs) {
      var r = rs[0]; var st = rs[1];
      if (!r || !r.ok) return QM.errorBlock((r && r.message) || 'Not available.');
      var w = page('Items', 'The stock catalogue. Spare parts carry their brand and collection. A new item can start with its quantity in each store.');
      var b = bar();
      b.appendChild(btn('New item', function () { editItem(null, r, st); }, null, 'item-new'));
      b.appendChild(btn('Add many (paste a sheet)', function () { bulk(r, st); }, 'secondary', 'item-bulk'));
      b.appendChild(btn('Export to Excel', function () { QM.call('stock.exportItems', { section: itemsState.section || undefined, format: 'xlsx' }).then(download); }, 'secondary', 'item-export'));
      b.appendChild(btn('Import from Excel', function () { importSheet(r, st); }, 'secondary', 'item-import'));
      w.appendChild(b);
      var pick = el('div', 'st-pick');
      var sec = QM.select([{ value: '', label: 'Every section' }].concat(r.sections.map(function (s) { return { value: s.sectionId, label: s.name }; })), itemsState.section);
      sec.onchange = function () { itemsState.section = sec.value; QM.go('s-items'); };
      var q = QM.input('search', '', 'Name, barcode, brand or model');
      pick.appendChild(QM.field('Section', sec)); pick.appendChild(QM.field('Find', q)); w.appendChild(pick);
      var open = (st && st.stores || []).filter(function (s) { return s.active; });
      var host = el('div'); w.appendChild(QM.card('Items (' + r.items.length + ')', host));
      function draw() {
        QM.clear(host);
        var t = q.value.trim().toLowerCase();
        var list = r.items.filter(function (i) { return !t || [i.name, i.sku, i.brand, i.model, i.collectionLabel].join(' ').toLowerCase().indexOf(t) > -1; });
        if (!list.length) { host.appendChild(QM.emptyBlock('No items', t ? 'Nothing matches.' : 'Add the first item.')); return; }
        var cols = [
          { key: 'name', label: 'Item' }, { key: 'sectionLabel', label: 'Section' },
          { key: 'brand', label: 'Brand · collection', render: function (i) { return [i.brand, i.collectionLabel, i.model].filter(Boolean).join(' · ') || '—'; } },
          { key: 'sku', label: 'Barcode' }, { key: 'posCode', label: 'Carrefour barcode', render: function (i) { return i.posCode || '\u2014'; } },
          { key: 'sellPrice', label: 'Price', render: function (i) { return money(i.sellPrice) + (i.section === 'PROTECTION' ? (i.replacementPrice == null ? ' \u00b7 no warranty' : ' \u00b7 repl. ' + QM.money(i.replacementPrice)) : ''); } },
          { key: 'unitCost', label: 'Cost', render: function (i) { return i.unitCost === null ? '—' : money(i.unitCost); } }
        ];
        open.forEach(function (s) { cols.push({ key: 'l' + s.branchId, label: s.name, render: function (i) { var n = (i.levels || {})[s.branchId] || 0; return i.isService ? '\u2014' : el('span', n ? null : 'soft', String(n)); } }); });
        cols.push({ key: 'quantity', label: 'Total', render: function (i) { return i.isService ? '\u2014' : el('b', null, String(i.quantity)); } });
        cols.push({ key: 'x', label: '', render: function (i) { return btn('Edit', function () { editItem(i, r, st); }, 'secondary small', 'item-edit'); } });
        var sc = el('div', 'kq-scroll'); sc.appendChild(QM.table(cols, list)); host.appendChild(sc);
      }
      q.oninput = draw; draw();
      return w;
    });
  });

  function editItem(i, r, st) {
    var body = el('div');
    var sec = QM.select(r.sections.filter(function (s) { return s.active; }).map(function (s) { return { value: s.sectionId, label: s.name }; }), i ? i.section : (itemsState.section || 'SPARE_PARTS'));
    sec.setAttribute('data-qm', 'item-section');
    var name = QM.input('text', i ? i.name : '', 'e.g. iPhone 13 screen (OLED)'); name.setAttribute('data-qm', 'item-name');
    var sku = QM.input('text', i ? i.sku : '', 'Scan or type the barcode'); sku.setAttribute('data-qm', 'item-sku');
    var brand = QM.select([{ value: '', label: 'No brand' }].concat(r.brands.map(function (b) { return { value: b.brandId, label: b.name }; })), i ? i.brandId : '');
    brand.setAttribute('data-qm', 'item-brand');
    var coll = QM.select([{ value: '', label: 'No collection' }].concat(r.collections.map(function (c) { return { value: c.code, label: c.label }; })), i ? i.collection : '');
    coll.setAttribute('data-qm', 'item-collection');
    var model = QM.input('text', i ? i.model : '', 'e.g. iPhone 13');
    var sell = num('number', i ? i.sellPrice : '', 'Selling price'); sell.setAttribute('data-qm', 'item-price');
    var cost = num('number', i && i.unitCost !== null ? i.unitCost : '', 'Optional');
    var low = num('number', i ? i.lowStockLevel : 2);
    var active = QM.select([{ value: 'true', label: 'In use' }, { value: 'false', label: 'Not used any more' }], i && !i.active ? 'false' : 'true');
    if (!i) body.appendChild(QM.field('Section', sec));
    body.appendChild(QM.field('Name', name)); body.appendChild(QM.field('Barcode / SKU', sku));
    var r1 = el('div', 'kq-row'); r1.appendChild(QM.field('Brand', brand)); r1.appendChild(QM.field('Collection', coll)); body.appendChild(r1);
    var mf = QM.field('Model (optional)', model); body.appendChild(mf);
    // Brand, collection and model are for spare parts; a screen-protection item instead shows its Carrefour POS code (owner request 2026-12-20).
    var posNote = el('div', 'notice'); posNote.setAttribute('data-qm', 'item-pos-code');
    body.insertBefore(posNote, r1);
    function secOf() { var sid = i ? i.section : sec.value; return r.sections.filter(function (z) { return z.sectionId === sid; })[0] || {}; }
    function kindOf() { return secOf().kind || ''; }
    function toggle() {
      var x = secOf(), prot = x.kind === 'PROTECTION';
      r1.style.display = prot ? 'none' : ''; mf.style.display = prot ? 'none' : '';
      posNote.textContent = x.posCode ? 'Carrefour barcode: ' + x.posCode + (x.posName ? ' \u00b7 ' + x.posName : '') + ' (from the section; printed on the payment slip for the cashier).' : '';
      posNote.style.display = x.posCode ? '' : 'none';
    }
    sec.addEventListener('change', toggle); toggle();
    var r2 = el('div', 'kq-row'); r2.appendChild(QM.field('Selling price (' + CUR + ')', sell)); r2.appendChild(QM.field('Cost (' + CUR + ')', cost)); body.appendChild(r2);
    // A protection product's replacement price (owner's price list 2026-12-26); empty = no plan, no warranty (tempered glass).
    var rep = num('number', i ? (i.replacementPrice == null ? '' : i.replacementPrice) : 20, 'Empty = no warranty'); rep.setAttribute('data-qm', 'item-replacement');
    var repF = QM.field('Replacement price (' + CUR + ')', rep, 'The plan: 3 replacements within 12 months at this price. Leave empty for tempered glass and lens protectors (no warranty).');
    body.appendChild(repF);
    function toggleRep() { repF.style.display = kindOf() === 'PROTECTION' ? '' : 'none'; }
    sec.addEventListener('change', toggleRep); toggleRep();
    var lowF = QM.field('Warn when stock is at or below', low); body.appendChild(lowF);
    var openBox = el('div');
    if (i) body.appendChild(QM.field('Status', active));
    var qty = {};
    if (!i) {
      var open = (st && st.stores || []).filter(function (s) { return s.active; });
      if (open.length) {
        body.appendChild(openBox); openBox.appendChild(el('h4', null, 'Opening quantity'));
        open.forEach(function (s) { var q = num('number', '', '0'); q.setAttribute('data-qm', 'item-qty'); qty[s.branchId] = q; openBox.appendChild(QM.field(s.name, q)); });
      }
    }
    // A service is only billed: no brand, cost, low-stock warning or quantity.
    function toggleService() {
      var svc = kindOf() === 'SERVICE'; if (svc) { r1.style.display = 'none'; mf.style.display = 'none'; }
      lowF.style.display = svc ? 'none' : ''; openBox.style.display = svc ? 'none' : ''; cost.closest('.field').style.display = svc ? 'none' : '';
    }
    sec.addEventListener('change', toggleService); toggleService();
    QM.modal({ title: i ? 'Edit ' + i.name : 'New item', body: body, confirmLabel: 'Save', collect: function () {
      if (name.value.trim().length < 2) { QM.toast('Give the item a name.', 'danger'); return false; }
      var prot = kindOf() === 'PROTECTION';
      var x = { name: name.value.trim(), sku: sku.value.trim(), brandId: prot ? '' : brand.value, collection: prot ? '' : coll.value, model: prot ? '' : model.value.trim(),
        sellPrice: sell.value.trim() || '0', unitCost: cost.value.trim(), lowStockLevel: low.value.trim() || '0', active: active.value === 'true' };
      if (prot) x.replacementPrice = rep.value.trim();
      if (i) x.stockItemId = i.stockItemId; else {
        x.section = sec.value;
        x.opening = Object.keys(qty).filter(function (b) { return Number(qty[b].value) > 0; }).map(function (b) { return { branchId: b, quantity: Number(qty[b].value) }; });
        if (kindOf() === 'SERVICE') x.opening = [];
      }
      return x;
    } }).then(function (x) { if (x) QM.call('stock.saveItem', x).then(function (res) { if (QM.report(res)) QM.go('s-items'); }); });
  }

  // Many items at once: one per line, columns separated by tabs (pasted from a sheet) or commas.
  var BULK_COLS = ['name', 'sku', 'brand', 'collection', 'model', 'sellPrice', 'unitCost', 'quantity'];
  function bulk(r, st) {
    var body = el('div');
    var sec = QM.select(r.sections.filter(function (s) { return s.active; }).map(function (s) { return { value: s.sectionId, label: s.name }; }), itemsState.section || 'SPARE_PARTS');
    body.appendChild(QM.field('Section', sec));
    body.appendChild(storeSelect((st && st.stores) || [], S.branch, 'bulk-store', 'Store the quantities go into'));
    var storeSel = body.querySelector('select[data-qm="bulk-store"]');
    body.appendChild(el('p', 'soft', 'One item per line, in this order (paste from a sheet, or separate with commas): Name · Barcode · Brand · Collection · Model · Price · Cost · Quantity. ' +
      'Collections: Smartphones, Tablets, Smartwatches, Laptops, Headphones & earbuds, Gaming & other. A barcode that already exists adds the quantity to that item.'));
    var t = document.createElement('textarea'); t.className = 'st-paste'; t.setAttribute('data-qm', 'bulk-text');
    t.placeholder = 'iPhone 13 screen (OLED)\tSP-IP13-SCR\tApple\tSmartphones\tiPhone 13\t450\t280\t5';
    body.appendChild(t);
    var prev = el('p', 'soft'); body.appendChild(prev);
    function parse() {
      return t.value.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean).filter(function (l) { return !/^name\b/i.test(l); }).map(function (l) {
        var c = l.indexOf('\t') > -1 ? l.split('\t') : l.split(',');
        var o = {}; BULK_COLS.forEach(function (k, n) { var v = (c[n] || '').trim(); if (v !== '') o[k] = v; }); return o;
      });
    }
    t.oninput = function () { var rows = parse(); prev.textContent = rows.length + ' line' + (rows.length === 1 ? '' : 's') + ' ready.'; };
    QM.modal({ title: 'Add many items', body: body, confirmLabel: 'Add', collect: function () {
      var rows = parse(); if (!rows.length) { QM.toast('Paste at least one line.', 'danger'); return false; }
      if (rows.some(function (x) { return x.quantity; }) && !storeSel.value) { QM.toast('Choose the store the quantities go into.', 'danger'); return false; }
      return { section: sec.value, branchId: storeSel.value, rows: rows };
    } }).then(function (x) { if (x) QM.call('stock.bulkItems', x).then(function (res) { if (QM.report(res)) QM.go('s-items'); }); });
  }

  function download(res) {
    if (!res || !res.ok) return QM.report(res);
    var bin = atob(res.base64); var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var url = URL.createObjectURL(new Blob([bytes], { type: res.mimeType }));
    var a = document.createElement('a'); a.href = url; a.download = res.fileName; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 2000);
    QM.toast(res.fileName + ' downloaded (' + res.rows + ' rows).', 'ok');
  }

  // Import products from Excel (owner request 2026-12-20): the exported file, edited, or any sheet with the same headings.
  function importSheet(r, st) {
    var body = el('div');
    body.appendChild(el('p', null, 'Headings: Barcode, Name, Section, Category, Brand, Model, Unit cost, Selling price, Low stock level, Active, Quantity. ' +
      'A barcode that exists is updated; a new barcode adds a product. Tip: export first, edit the file in Excel, then import it.'));
    var f = document.createElement('input'); f.type = 'file'; f.accept = '.xlsx,.csv'; f.setAttribute('data-qm', 'import-file');
    body.appendChild(QM.field('Excel file (.xlsx or .csv)', f));
    var sec = QM.select(r.sections.filter(function (s) { return s.active && s.sectionId !== 'RECEIVED_DEVICES'; }).map(function (s) { return { value: s.sectionId, label: s.name }; }), itemsState.section || 'SPARE_PARTS');
    body.appendChild(QM.field('Section for rows without one', sec));
    var open = (st && st.stores || []).filter(function (s) { return s.active; });
    var store = QM.select([{ value: '', label: 'No store (the Quantity column is not used)' }].concat(open.map(function (s) { return { value: s.branchId, label: s.name }; })), '');
    body.appendChild(QM.field('Store for the Quantity column (stock added)', store));
    QM.modal({ title: 'Import products from Excel', body: body, confirmLabel: 'Import', collect: function () {
      var file = f.files && f.files[0];
      if (!file) { QM.toast('Choose the file.', 'danger'); return false; }
      return { file: file, section: sec.value, branchId: store.value || undefined };
    } }).then(function (x) {
      if (!x) return;
      var rd = new FileReader();
      rd.onload = function () {
        QM.call('stock.importItems', { file: String(rd.result || '').replace(/^data:[^,]*,/, ''), fileName: x.file.name, section: x.section, branchId: x.branchId })
          .then(function (res) { if (QM.report(res)) QM.go('s-items'); });
      };
      rd.readAsDataURL(x.file);
    });
  }

  /* ---------------------------------------------------------------- Fast and slow sellers (owner request 2026-12-20) */
  var speedState = { days: 30, branchId: '', section: '', speed: '' };
  QM.route('s-speed', function () {
    var q = { days: speedState.days, branchId: speedState.branchId || undefined, section: speedState.section || undefined };
    return Promise.all([QM.call('stock.salesSpeed', q), stores(), sections()]).then(function (rs) {
      var r = rs[0], st = rs[1], secs = rs[2] || [];
      if (!r || !r.ok) return QM.errorBlock((r && r.message) || 'Not available.');
      var w = page('Fast & slow sellers', 'Units sold per product (sales and repairs, less cancellations). Products with sales are ranked: the top third are Fast, the bottom third Slow.');
      var f = el('div', 'st-pick');
      var per = QM.select([7, 14, 30, 60, 90, 180, 365].map(function (d) { return { value: String(d), label: 'Last ' + d + ' days' }; }), String(speedState.days));
      per.setAttribute('data-qm', 'speed-days');
      var stSel = QM.select([{ value: '', label: 'All stores' }].concat(((st && st.stores) || []).filter(function (s) { return s.active; }).map(function (s) { return { value: s.branchId, label: s.name }; })), speedState.branchId);
      stSel.setAttribute('data-qm', 'speed-store');
      var secSel = QM.select([{ value: '', label: 'All sections' }].concat(secs.filter(function (s) { return s.active && s.kind !== 'SERVICE' && s.sectionId !== 'RECEIVED_DEVICES'; }).map(function (s) { return { value: s.sectionId, label: s.name }; })), speedState.section);
      secSel.setAttribute('data-qm', 'speed-section');
      per.onchange = function () { speedState.days = Number(per.value); QM.go('s-speed'); };
      stSel.onchange = function () { speedState.branchId = stSel.value; QM.go('s-speed'); };
      secSel.onchange = function () { speedState.section = secSel.value; QM.go('s-speed'); };
      f.appendChild(QM.field('Period', per)); f.appendChild(QM.field('Store', stSel)); f.appendChild(QM.field('Section', secSel));
      var search = QM.input('search', '', 'Name or barcode'); f.appendChild(QM.field('Search', search));
      w.appendChild(f);
      var chips = el('div', 'st-chips');
      var total = r.items.length;
      [['', 'All', total], ['FAST', 'Fast', r.counts.FAST], ['NORMAL', 'Normal', r.counts.NORMAL], ['SLOW', 'Slow', r.counts.SLOW], ['NONE', 'No sales', r.counts.NONE]].forEach(function (c) {
        var b = btn(c[1] + ' (' + c[2] + ')', function () { speedState.speed = c[0]; draw(); }, 'secondary small', 'speed-' + (c[0] || 'ALL').toLowerCase());
        b.dataset.sp = c[0]; chips.appendChild(b);
      });
      w.appendChild(chips);
      var b2 = bar(); b2.appendChild(btn('Export to Excel', function () {
        QM.call('stock.salesSpeed', Object.assign({}, q, { speed: speedState.speed || undefined, format: 'xlsx' })).then(download);
      }, 'secondary', 'speed-export')); w.appendChild(b2);
      var host = el('div'); w.appendChild(host);
      function draw() {
        Array.prototype.forEach.call(chips.children, function (x) { x.classList.toggle('on', x.dataset.sp === speedState.speed); });
        var t = search.value.trim().toLowerCase();
        var list = r.items.filter(function (i) { return (!speedState.speed || i.speed === speedState.speed) && (!t || (i.name + ' ' + i.sku).toLowerCase().indexOf(t) > -1); });
        QM.clear(host);
        if (!list.length) { host.appendChild(el('p', 'soft', 'No products for this filter.')); return; }
        host.appendChild(QM.table([
          { key: 'speed', label: 'Speed', render: function (i) { return el('span', 'st-speed st-' + i.speed, i.speedLabel); } },
          { key: 'name', label: 'Product' }, { key: 'sku', label: 'Barcode' }, { key: 'sectionLabel', label: 'Section' },
          { key: 'sold', label: 'Sold', render: function (i) { return el('b', null, String(i.sold)); } },
          { key: 'perWeek', label: 'Per week' }, { key: 'stock', label: 'In stock' },
          { key: 'daysOfStock', label: 'Days of stock', render: function (i) { return i.daysOfStock === null ? '\u2014' : String(i.daysOfStock); } },
          { key: 'lastSale', label: 'Last sale', render: function (i) { return i.lastSale || 'Never'; } }
        ], list));
      }
      search.oninput = draw;
      draw();
      return w;
    });
  });

  /* ---------------------------------------------------------------- Purchase and transfer: lines of items */
  function lineEditor(items, withCost) {
    var host = el('div'); var lines = [{ stockItemId: '', quantity: 1, unitCost: '' }];
    var sum = el('div', 'ks-total');
    function draw() {
      QM.clear(host);
      lines.forEach(function (l, i) {
        var r = el('div', 'st-line');
        var sel = QM.select([{ value: '', label: 'Choose an item' }].concat(items.map(function (s) {
          return { value: s.stockItemId, label: s.name + (s.sku ? ' · ' + s.sku : '') + (s.brand ? ' · ' + s.brand : '') };
        })), l.stockItemId);
        sel.setAttribute('data-qm', 'line-item');
        sel.onchange = function () { l.stockItemId = sel.value; var it = items.filter(function (x) { return x.stockItemId === sel.value; })[0]; if (withCost && it && it.unitCost !== null && l.unitCost === '') { l.unitCost = String(it.unitCost); draw(); } total(); };
        var q = num('number', l.quantity); q.min = '1'; q.step = '1'; q.setAttribute('data-qm', 'line-qty'); q.oninput = function () { l.quantity = q.value; total(); };
        r.appendChild(QM.field('Item', sel)); r.appendChild(QM.field('Quantity', q));
        if (withCost) { var c = num('number', l.unitCost, 'Unit cost'); c.oninput = function () { l.unitCost = c.value; total(); }; var cf = QM.field('Unit cost', c); cf.className += ' st-cost'; r.appendChild(cf); }
        else r.appendChild(el('div'));
        r.appendChild(btn('✕', function () { lines.splice(i, 1); if (!lines.length) lines.push({ stockItemId: '', quantity: 1, unitCost: '' }); draw(); }, 'secondary small'));
        host.appendChild(r);
      });
      host.appendChild(btn('+ Add a line', function () { lines.push({ stockItemId: '', quantity: 1, unitCost: '' }); draw(); }, 'secondary small', 'line-add'));
      host.appendChild(sum); total();
    }
    // A scanned barcode adds one of that item.
    function scan(code) {
      var c = code.toLowerCase(); var it = items.filter(function (x) { return x.sku && x.sku.toLowerCase() === c; })[0];
      if (!it) { beep(false); QM.toast('Unknown barcode: ' + code, 'danger'); return; }
      beep(true);
      var l = lines.filter(function (x) { return x.stockItemId === it.stockItemId; })[0];
      if (l) l.quantity = Number(l.quantity || 0) + 1;
      else { var empty = lines.filter(function (x) { return !x.stockItemId; })[0]; if (empty) { empty.stockItemId = it.stockItemId; empty.quantity = 1; empty.unitCost = it.unitCost === null ? '' : String(it.unitCost); } else lines.push({ stockItemId: it.stockItemId, quantity: 1, unitCost: it.unitCost === null ? '' : String(it.unitCost) }); }
      draw();
    }
    function total() {
      var n = 0, v = 0; lines.forEach(function (l) { if (l.stockItemId) { n += Number(l.quantity) || 0; v += (Number(l.quantity) || 0) * (Number(l.unitCost) || 0); } });
      sum.textContent = n + ' unit' + (n === 1 ? '' : 's') + (withCost ? ' · ' + money(v) : '');
    }
    draw();
    return { el: host, scan: scan, set: function (ls) { lines = ls.length ? ls : [{ stockItemId: '', quantity: 1, unitCost: '' }]; draw(); }, lines: function () { return lines.filter(function (l) { return l.stockItemId && Number(l.quantity) > 0; }).map(function (l) {
      var o = { stockItemId: l.stockItemId, quantity: Number(l.quantity) }; if (withCost && l.unitCost !== '') o.unitCost = l.unitCost; return o; }); } };
  }

  /* Purchase and purchase order lines: barcode, name, quantity, cost (optional), selling price (owner request 2026-12-20).
     A barcode that is not in the catalogue is a new product, added under the chosen section when saved. */
  function buyEditor(items, sections) {
    var host = el('div'); var lines = [];
    var sum = el('div', 'ks-total');
    var secSel = QM.select((sections || []).filter(function (x) { return x.active && x.kind !== 'DEVICES' && x.sectionId !== 'RECEIVED_DEVICES'; })
      .map(function (x) { return { value: x.sectionId, label: x.name }; }), 'SPARE_PARTS');
    secSel.setAttribute('data-qm', 'buy-section');
    function blank() { return { stockItemId: '', sku: '', name: '', quantity: 1, unitCost: '', sellPrice: '' }; }
    function bySku(code) { var c = String(code || '').trim().toLowerCase(); return c ? items.filter(function (x) { return x.sku && x.sku.toLowerCase() === c; })[0] : null; }
    function fill(l, it) { l.stockItemId = it.stockItemId; l.sku = it.sku; l.name = it.name; if (l.unitCost === '' && it.unitCost !== null) l.unitCost = String(it.unitCost); if (l.sellPrice === '') l.sellPrice = String(it.sellPrice); }
    function draw() {
      QM.clear(host);
      var head = el('div', 'st-buy st-buy-h');
      ['Barcode', 'Name', 'Quantity', 'Cost (optional)', 'Selling price', ''].forEach(function (h) { head.appendChild(el('b', null, h)); });
      host.appendChild(head);
      lines.forEach(function (l, i) {
        var r = el('div', 'st-buy');
        var bc = QM.input('text', l.sku, 'Scan or type'); bc.setAttribute('data-qm', 'buy-sku');
        var nm = QM.input('text', l.name, 'Product name'); nm.setAttribute('data-qm', 'buy-name');
        var q = num('number', l.quantity); q.min = '1'; q.step = '1'; q.setAttribute('data-qm', 'line-qty');
        var c = num('number', l.unitCost, 'Cost'); c.setAttribute('data-qm', 'buy-cost');
        var p = num('number', l.sellPrice, 'Price'); p.setAttribute('data-qm', 'buy-price');
        bc.onchange = function () { l.sku = bc.value.trim(); var it = bySku(l.sku); if (it) { fill(l, it); draw(); } else { l.stockItemId = ''; draw(); } };
        nm.oninput = function () { l.name = nm.value; if (l.stockItemId && !l.sku) l.stockItemId = ''; }; q.oninput = function () { l.quantity = q.value; total(); };
        c.oninput = function () { l.unitCost = c.value; total(); }; p.oninput = function () { l.sellPrice = p.value; };
        [bc, nm].forEach(function (x) { suggest(x, { items: function () { return items; }, qty: function (it) { return it.quantity; }, fresh: true, pick: function (it) { l.unitCost = ''; l.sellPrice = ''; fill(l, it); draw(); } }); });
        [bc, nm, q, c, p].forEach(function (x) { r.appendChild(x); });
        r.appendChild(btn('\u2715', function () { lines.splice(i, 1); if (!lines.length) lines.push(blank()); draw(); }, 'secondary small'));
        if (l.sku && !l.stockItemId) { var t = el('span', 'st-new', 'New product'); r.appendChild(t); }
        host.appendChild(r);
      });
      host.appendChild(btn('+ Add a line', function () { lines.push(blank()); draw(); }, 'secondary small', 'line-add'));
      host.appendChild(QM.field('Section for new products', secSel));
      host.appendChild(sum); total();
    }
    function scan(code) {
      var it = bySku(code); beep(true);
      var l = lines.filter(function (x) { return x.sku && x.sku.toLowerCase() === String(code).toLowerCase(); })[0];
      if (l) l.quantity = Number(l.quantity || 0) + 1;
      else {
        l = lines.filter(function (x) { return !x.sku && !x.name; })[0];
        if (!l) { l = blank(); lines.push(l); }
        l.sku = code; l.quantity = 1; if (it) fill(l, it);
        if (!it) QM.toast('New barcode ' + code + ': write the product name and price.', 'info');
      }
      draw();
    }
    function total() {
      var n = 0, v = 0; lines.forEach(function (l) { if (l.sku || l.name || l.stockItemId) { n += Number(l.quantity) || 0; v += (Number(l.quantity) || 0) * (Number(l.unitCost) || 0); } });
      sum.textContent = n + ' unit' + (n === 1 ? '' : 's') + ' \u00b7 cost ' + money(v);
    }
    lines.push(blank()); draw();
    return { el: host, scan: scan, section: function () { return secSel.value; },
      set: function (ls) { lines = ls.length ? ls.map(function (x) { return Object.assign(blank(), x); }) : [blank()]; draw(); },
      lines: function () {
        return lines.filter(function (l) { return (l.stockItemId || l.sku || l.name.trim()) && Number(l.quantity) > 0; }).map(function (l) {
          var o = { quantity: Number(l.quantity) };
          if (l.stockItemId) o.stockItemId = l.stockItemId; if (l.sku) o.sku = l.sku; if (l.name.trim()) o.name = l.name.trim();
          if (l.unitCost !== '') o.unitCost = l.unitCost; if (l.sellPrice !== '') o.sellPrice = l.sellPrice; return o;
        });
      },
      missing: function () { var m = lines.filter(function (l) { return (l.sku || l.name.trim()) && !l.stockItemId && (l.name.trim().length < 2 || l.sellPrice === ''); })[0]; return m ? (m.sku || m.name) : ''; } };
  }

  /* ---------------------------------------------------------------- the item master popup (owner request 2026-12-28) */
  /**
   * While the store keeper types a part no. or a description, the items that match show under the box: every word typed must be
   * found in the part no., name, brand, model or section. Arrow keys and Enter, or a tap, choose one.
   *   o.items() the list, o.qty(item) the stock to show, o.pick(item) when one is chosen, o.fresh() whether "new item" makes sense
   */
  var sugN = 0;
  function suggest(input, o) {
    var box = null; var hits = []; var at = -1; var id = 'st-sug-' + (++sugN);
    input.setAttribute('autocomplete', 'off'); input.setAttribute('role', 'combobox'); input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-controls', id);
    function find(text) {
      var t = text.trim().toLowerCase(); if (!t) return [];
      var words = t.split(/\s+/);
      return o.items().map(function (it) {
        var sku = (it.sku || '').toLowerCase(); var name = it.name.toLowerCase();
        var all = [sku, name, it.brand, it.model, it.sectionLabel].join(' ').toLowerCase();
        if (!words.every(function (w) { return all.indexOf(w) > -1; })) return null;
        return { it: it, rank: sku === t ? 0 : sku.indexOf(t) === 0 ? 1 : name.indexOf(t) === 0 ? 2 : name.indexOf(t) > -1 || sku.indexOf(t) > -1 ? 3 : 4 };
      }).filter(Boolean).sort(function (a, b) { return a.rank - b.rank || a.it.name.localeCompare(b.it.name); }).map(function (x) { return x.it; });
    }
    function close() {
      if (!box) return;
      box.remove(); box = null; at = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant');
      window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place);
    }
    function place() {
      if (!box) return;
      if (!document.body.contains(input)) { close(); return; }
      var r = input.getBoundingClientRect(); var w = Math.min(Math.max(r.width, 340), window.innerWidth - 16);
      box.style.width = w + 'px'; box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
      var below = window.innerHeight - r.bottom; var up = below < 220 && r.top > below;
      box.style.maxHeight = Math.max(120, Math.min(320, (up ? r.top : below) - 12)) + 'px';
      box.style.top = up ? 'auto' : (r.bottom + 4) + 'px'; box.style.bottom = up ? (window.innerHeight - r.top + 4) + 'px' : 'auto';
    }
    function mark(i) {
      at = i; var rows = box ? box.querySelectorAll('[role=option]') : [];
      Array.prototype.forEach.call(rows, function (n, k) { n.classList.toggle('on', k === i); n.setAttribute('aria-selected', k === i ? 'true' : 'false'); });
      if (rows[i]) { input.setAttribute('aria-activedescendant', rows[i].id); rows[i].scrollIntoView({ block: 'nearest' }); }
    }
    function choose(it) { close(); o.pick(it); }
    function open() {
      var all = find(input.value); hits = all.slice(0, 30);
      if (!input.value.trim()) { close(); return; }
      if (!box) {
        box = el('div', 'st-sug'); box.id = id; box.setAttribute('role', 'listbox'); box.setAttribute('data-qm', 'item-suggest');
        // Keep the focus in the box, so a tap on a row is not lost to its blur.
        box.addEventListener('mousedown', function (e) { e.preventDefault(); });
        document.body.appendChild(box); input.setAttribute('aria-expanded', 'true');
        window.addEventListener('scroll', place, true); window.addEventListener('resize', place);
      }
      QM.clear(box);
      hits.forEach(function (it, i) {
        var d = el('div', 'st-sug-row'); d.id = id + '-' + i; d.setAttribute('role', 'option');
        var l = el('div'); l.appendChild(el('b', null, it.name)); l.appendChild(el('span', null, [it.sku || 'no part no.', it.brand, it.model].filter(Boolean).join(' · '))); d.appendChild(l);
        if (o.qty) d.appendChild(el('span', 'st-sug-q', 'Stock ' + o.qty(it)));
        d.onclick = function () { choose(it); };
        box.appendChild(d);
      });
      if (!hits.length) box.appendChild(el('div', 'st-sug-none', 'Not in the item list.' + (o.fresh ? ' Keep typing to add it as a new item.' : '')));
      else if (all.length > hits.length) box.appendChild(el('div', 'st-sug-none', (all.length - hits.length) + ' more. Type another word to narrow the list.'));
      mark(-1); place();
    }
    input.addEventListener('input', open);
    input.addEventListener('focus', function () { if (o.openOnFocus && o.openOnFocus()) open(); });
    input.addEventListener('blur', function () { setTimeout(close, 120); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && box) { e.stopPropagation(); e.preventDefault(); close(); return; }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && box && hits.length) { e.preventDefault(); mark((at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      // Enter takes the marked row, or the item whose part no. was typed or scanned in full.
      var t = input.value.trim().toLowerCase();
      var hit = box && at > -1 ? hits[at] : o.items().filter(function (x) { return t && (x.sku || '').toLowerCase() === t; })[0] || (box && hits.length === 1 ? hits[0] : null);
      if (hit) choose(hit); else close();
    });
  }

  /* ---------------------------------------------------------------- Goods receipt, GRPO (owner request 2026-12-28) */
  function serialList(v) { return String(v || '').split(/[\s,;]+/).filter(Boolean); }

  QM.route('s-purchase', function () {
    return Promise.all([stores(), stockable()]).then(function (rs) {
      var st = rs[0]; var r = rs[1];
      if (!r || !r.ok || !st || !st.ok) return QM.errorBlock('Not available.');
      var w = page('Goods receipt'); var f = el('div', 'gr'); f.setAttribute('data-qm', 'grpo');
      var sf = storeSelect(st.stores, S.branch, 'purchase-store', 'Receive into store'); var storeSel = sf.querySelector('select');
      var openStores = st.stores.filter(function (s) { return s.active; });
      if (!storeSel.value && openStores.length === 1) storeSel.value = openStores[0].branchId;
      var brand = QM.select([{ value: '', label: '– select brand –' }].concat(r.brands.map(function (b) { return { value: b.brandId, label: b.name }; })), ''); brand.setAttribute('data-qm', 'gr-brand');
      var sup = QM.input('text', '', 'Supplier name'); sup.setAttribute('data-qm', 'gr-supplier'); sup.maxLength = 120;
      var ref = QM.input('text', ''); ref.setAttribute('data-qm', 'gr-reference'); ref.maxLength = 60;
      var top = el('div', 'gr-two'); top.appendChild(sf); top.appendChild(QM.field('Brand', brand, 'Narrows the item popup. Items without a brand always show.')); f.appendChild(top);
      f.appendChild(QM.field('Supplier', sup)); f.appendChild(QM.field('Invoice / DO / PO no.', ref));

      var file = document.createElement('input'); file.type = 'file'; file.accept = '.xlsx,.csv'; file.hidden = true; file.setAttribute('data-qm', 'gr-file');
      var tools = el('div', 'gr-tools');
      var up = btn('Upload Excel', function () { file.value = ''; file.click(); }, 'secondary', 'gr-upload');
      tools.appendChild(up); tools.appendChild(btn('Excel sample', function () { QM.call('stock.receiptTemplate', {}).then(download); }, 'secondary', 'gr-sample'));
      tools.appendChild(file); f.appendChild(tools);
      f.appendChild(el('p', 'gr-hint', 'Serial no. is optional. For serial parts use one row per piece, or several serials in one row separated by spaces: the qty is counted from the serials. The same part no. on several rows is added together.'));

      f.appendChild(el('div', 'gr-label', 'Parts received'));
      f.appendChild(scanBox(scan));
      var host = el('div'); f.appendChild(host);
      var sum = el('div', 'gr-sum'); sum.setAttribute('data-qm', 'gr-sum'); f.appendChild(sum);
      var more = el('div', 'gr-tools'); f.appendChild(more);
      more.appendChild(btn('+ Add line', function () { add().part.focus(); }, 'secondary', 'line-add'));
      var costBox = document.createElement('input'); costBox.type = 'checkbox'; costBox.setAttribute('data-qm', 'gr-cost-on');
      var costLab = el('label', 'gr-check'); costLab.appendChild(costBox); costLab.appendChild(document.createTextNode('Enter cost prices')); more.appendChild(costLab);
      var secSel = QM.select(r.sections.filter(function (x) { return x.active && x.kind !== 'DEVICES' && x.sectionId !== 'RECEIVED_DEVICES'; })
        .map(function (x) { return { value: x.sectionId, label: x.name }; }), 'SPARE_PARTS'); secSel.setAttribute('data-qm', 'buy-section');
      var secField = QM.field('Section for the new items', secSel); f.appendChild(secField);
      var note = el('textarea'); note.rows = 3; note.maxLength = 300; note.setAttribute('data-qm', 'gr-remark'); f.appendChild(QM.field('Remark', note));
      var foot = el('div', 'gr-foot'); f.appendChild(foot);

      var lines = [];
      function candidates() {
        return r.items.filter(function (i) { return i.active && (!i.branchId || i.branchId === storeSel.value) && (!brand.value || !i.brandId || i.brandId === brand.value); });
      }
      function bySku(code) { var c = String(code || '').trim().toLowerCase(); return c ? r.items.filter(function (x) { return x.active && (x.sku || '').toLowerCase() === c; })[0] || null : null; }
      function stockOf(it) { return storeSel.value ? (it.levels[storeSel.value] || 0) : it.quantity; }
      function used(l) { return !!(l.itemId || l.part.value.trim() || l.name.value.trim() || l.serial.value.trim()); }
      function qtyOf(l) { return serialList(l.serial.value).length || Number(l.qty.value) || 0; }

      function add(v) {
        v = v || {};
        var l = { itemId: v.stockItemId || '', row: el('div', 'gr-line') };
        l.no = el('span', 'gr-no'); l.part = QM.input('text', v.sku || '', 'Part no.'); l.name = QM.input('text', v.name || '', 'Description');
        l.serial = QM.input('text', v.serials || '', 'Serial no. (optional)'); l.qty = num('number', v.quantity || '', 'Qty'); l.qty.min = '1'; l.qty.step = '1';
        l.cost = num('number', v.unitCost || '', 'Cost'); l.price = num('number', v.sellPrice || '', 'Selling price');
        l.part.maxLength = 60; l.name.maxLength = 120;
        [['part', 'buy-sku', 'Part number'], ['name', 'buy-name', 'Description'], ['serial', 'buy-serial', 'Serial number'], ['qty', 'line-qty', 'Quantity'], ['cost', 'buy-cost', 'Cost'], ['price', 'buy-price', 'Selling price']]
          .forEach(function (x) { l[x[0]].setAttribute('data-qm', x[1]); l[x[0]].setAttribute('aria-label', x[2]); });
        l.fresh = el('div', 'gr-new'); l.fresh.setAttribute('data-qm', 'gr-new'); l.fresh.appendChild(el('b', null, 'New item')); l.fresh.appendChild(el('span', null, 'Not in the item list: it will be added. Selling price')); l.fresh.appendChild(l.price);
        function pick(it) {
          l.itemId = it.stockItemId; l.part.value = it.sku; l.name.value = it.name; refresh();
          (l.qty.value ? l.serial : l.qty).focus();
        }
        // Typing over a chosen item lets go of it; a part no. typed in full is recognised on leaving the box.
        function typed() { l.itemId = ''; refresh(); }
        function settle() { var it = bySku(l.part.value); if (it && !l.itemId) { l.itemId = it.stockItemId; l.part.value = it.sku; l.name.value = it.name; } refresh(); }
        [l.part, l.name].forEach(function (x) { x.addEventListener('input', typed); x.addEventListener('blur', settle); suggest(x, { items: candidates, qty: stockOf, pick: pick, fresh: true }); });
        l.serial.addEventListener('input', refresh); l.qty.addEventListener('input', refresh); l.cost.addEventListener('input', refresh);
        var x = btn('✕', function () { lines.splice(lines.indexOf(l), 1); l.row.remove(); if (!lines.length) add(); refresh(); }, 'secondary', 'line-remove'); x.setAttribute('aria-label', 'Remove this line');
        [l.no, l.part, l.name, l.serial, l.qty, l.cost, x, l.fresh].forEach(function (n) { l.row.appendChild(n); });
        lines.push(l); host.appendChild(l.row); refresh(); return l;
      }
      function refresh() {
        var parts = {}; var n = 0; var total = 0; var fresh = 0; var value = 0;
        lines.forEach(function (l, i) {
          l.no.textContent = (i + 1) + '.';
          var sn = serialList(l.serial.value).length;
          if (sn) l.qty.value = String(sn);
          l.qty.readOnly = !!sn; l.qty.title = sn ? 'Counted from the serial numbers' : '';
          // "New" shows once the row holds both a part no. and a description, not while the first letters are typed.
          l.isNew = !l.itemId && !bySku(l.part.value) && !!l.part.value.trim() && l.name.value.trim().length > 1;
          l.fresh.hidden = !l.isNew;
          if (!used(l)) return;
          n++; total += qtyOf(l); if (l.isNew) fresh++; value += qtyOf(l) * (Number(l.cost.value) || 0);
          parts[l.itemId || l.part.value.trim().toLowerCase() || 'line' + i] = 1;
        });
        QM.clear(sum);
        [[n, ' line(s) • '], [Object.keys(parts).length, ' part no(s) • Total qty: '], [total, costBox.checked ? ' • Cost ' + money(value) : '']].forEach(function (x) { sum.appendChild(el('b', null, String(x[0]))); sum.appendChild(document.createTextNode(x[1])); });
        secField.hidden = !fresh; f.classList.toggle('gr-cost', costBox.checked);
      }
      function scan(code) {
        var it = bySku(code); var c = String(code).trim().toLowerCase(); beep(!!it);
        var l = lines.filter(function (x) { return x.part.value.trim().toLowerCase() === c && !x.serial.value.trim(); })[0];
        if (l) { l.qty.value = String((Number(l.qty.value) || 0) + 1); refresh(); return; }
        l = lines.filter(function (x) { return !used(x); })[0] || add();
        l.part.value = it ? it.sku : String(code).trim(); l.qty.value = '1';
        if (it) { l.itemId = it.stockItemId; l.name.value = it.name; } else { QM.toast('New part no. ' + code + ': write its description and selling price.', 'info'); l.name.focus(); }
        refresh();
      }
      costBox.onchange = refresh; storeSel.addEventListener('change', function () { S.branch = storeSel.value; });

      file.onchange = function () {
        var x = file.files && file.files[0]; if (!x) return;
        if (x.size > 2 * 1024 * 1024) { QM.toast('That file is larger than 2 MB.', 'danger'); return; }
        up.disabled = true; var rd = new FileReader();
        rd.onerror = function () { up.disabled = false; QM.toast('The file could not be read.', 'danger'); };
        rd.onload = function () {
          QM.call('stock.readReceipt', { file: String(rd.result || '').replace(/^data:[^,]*,/, ''), fileName: x.name }).then(function (res) {
            up.disabled = false;
            if (!QM.report(res)) return;
            // The rows of the file join what is already typed; empty lines make room.
            lines.filter(function (l) { return !used(l); }).forEach(function (l) { lines.splice(lines.indexOf(l), 1); l.row.remove(); });
            if (res.lines.some(function (y) { return y.unitCost !== ''; })) costBox.checked = true;
            res.lines.forEach(add); refresh();
          });
        };
        rd.readAsDataURL(x);
      };

      function stop(l, box, text) { QM.toast('Line ' + (lines.indexOf(l) + 1) + ': ' + text, 'danger'); box.focus(); }
      foot.appendChild(btn('Cancel', function () {
        if (!lines.some(used)) { QM.go('s-dash'); return; }
        QM.modal({ title: 'Leave this receipt?', body: el('p', null, 'The lines you entered are not saved.'), confirmLabel: 'Leave' }).then(function (y) { if (y) QM.go('s-dash'); });
      }, 'secondary', 'gr-cancel'));
      var save = btn('Goods Received', function () {
        if (!storeSel.value) { QM.toast('Choose the store.', 'danger'); storeSel.focus(); return; }
        var want = lines.filter(used); var fresh = [];
        if (!want.length) { QM.toast('Add at least one part.', 'danger'); lines[0].part.focus(); return; }
        for (var i = 0; i < want.length; i++) {
          var l = want[i]; if (!l.itemId) { var hit = bySku(l.part.value); if (hit) l.itemId = hit.stockItemId; }
          if (!l.itemId) {
            if (!l.part.value.trim()) { stop(l, l.part, 'choose the item from the popup, or write a part no. to add it as new.'); return; }
            if (l.name.value.trim().length < 2) { stop(l, l.name, 'write the description of the new item.'); return; }
            if (l.price.value === '') { l.fresh.hidden = false; stop(l, l.price, 'write the selling price of the new item.'); return; }
            fresh.push(l);
          }
          var q = qtyOf(l); if (!(q > 0) || q % 1) { stop(l, l.qty, 'enter the quantity as a whole number.'); return; }
        }
        var go = fresh.length ? QM.modal({ title: 'Add ' + fresh.length + ' new item' + (fresh.length === 1 ? '' : 's') + ' to the item list?', confirmLabel: 'Yes, add and receive', body: (function () {
          var b = el('div'); b.appendChild(el('p', null, 'These part numbers are not in the item list. Check that they are not a typing mistake.'));
          var ul = el('ul'); fresh.slice(0, 20).forEach(function (l) { ul.appendChild(el('li', null, l.part.value.trim() + ' – ' + l.name.value.trim())); }); if (fresh.length > 20) ul.appendChild(el('li', null, '… and ' + (fresh.length - 20) + ' more')); b.appendChild(ul); return b;
        })() }) : Promise.resolve(true);
        go.then(function (y) {
          if (!y) return;
          save.disabled = true; S.branch = storeSel.value;
          QM.call('stock.purchase', { branchId: storeSel.value, brandId: brand.value || undefined, supplier: sup.value.trim(), reference: ref.value.trim(), note: note.value.trim(), section: secSel.value, idempotencyKey: key(),
            lines: want.map(function (l) {
              var o = { sku: l.part.value.trim(), name: l.name.value.trim(), quantity: qtyOf(l) };
              if (l.itemId) o.stockItemId = l.itemId; if (l.serial.value.trim()) o.serials = l.serial.value.trim();
              if (costBox.checked && l.cost.value !== '') o.unitCost = l.cost.value; if (l.price.value !== '') o.sellPrice = l.price.value; return o;
            }) }).then(function (x) { save.disabled = false; if (QM.report(x)) QM.go('s-moves'); }, function () { save.disabled = false; });
        });
      }, 'gr-ok', 'purchase-save');
      foot.appendChild(save);
      add(); add(); add();
      w.appendChild(QM.card('GRPO – Goods Receipt', f));
      return w;
    });
  });

  QM.route('s-transfer', function () {
    return Promise.all([stores(), stockable()]).then(function (rs) {
      var st = rs[0]; var r = rs[1];
      if (!r || !r.ok || !st || !st.ok) return QM.errorBlock('Not available.');
      var w = page('Transfer', 'Stock moved from one store to another.');
      var c = el('div');
      var pick = el('div', 'st-pick');
      var from = storeSelect(st.stores, S.branch, 'transfer-from', 'From'); var to = storeSelect(st.stores, '', 'transfer-to', 'To');
      pick.appendChild(from); pick.appendChild(to); c.appendChild(pick);
      var ed = lineEditor(r.items.filter(function (i) { return i.quantity > 0; }), false);
      c.appendChild(scanBox(ed.scan)); c.appendChild(ed.el);
      var note = QM.input('text', '', 'Optional'); c.appendChild(QM.field('Note', note));
      var b = bar(); c.appendChild(b);
      b.appendChild(btn('Transfer', function () {
        var f = from.querySelector('select').value; var t = to.querySelector('select').value; var lines = ed.lines();
        if (!f || !t) { QM.toast('Choose both stores.', 'danger'); return; }
        if (f === t) { QM.toast('Choose two different stores.', 'danger'); return; }
        if (!lines.length) { QM.toast('Add at least one item.', 'danger'); return; }
        QM.call('stock.transfer', { fromBranchId: f, toBranchId: t, note: note.value.trim(), lines: lines, idempotencyKey: key() })
          .then(function (x) { if (QM.report(x)) QM.go('s-moves'); });
      }, null, 'transfer-save'));
      w.appendChild(QM.card('New transfer', c));
      return w;
    });
  });

  /* ---------------------------------------------------------------- Purchase orders (owner request 2026-12-20) */
  var PO_KIND = { DRAFT: '', SENT: 'st-pos', PARTIAL: 'st-low', RECEIVED: 'st-ok', CLOSED: 'soft', CANCELLED: 'soft' };
  var poState = { status: 'OPEN', open: '' };
  QM.route('s-po', function () {
    if (poState.open) { var id = poState.open; poState.open = ''; return poDetail(id); }
    return QM.call('stock.purchaseOrders', { status: poState.status === 'ALL' ? undefined : poState.status }).then(function (r) {
      if (!r || !r.ok) return QM.errorBlock((r && r.message) || 'Not available.');
      var w = page('Purchase orders', 'Order from a supplier, send the order, receive what arrives. Only received quantities enter the store.');
      var b = bar(); b.appendChild(btn('New purchase order', function () { poEdit(null); }, null, 'po-new')); w.appendChild(b);
      var pick = el('div', 'st-pick');
      var sel = QM.select([{ value: 'OPEN', label: 'Open (draft, sent, partly received)' }, { value: 'DRAFT', label: 'Draft' }, { value: 'SENT', label: 'Sent' },
        { value: 'PARTIAL', label: 'Partly received' }, { value: 'RECEIVED', label: 'Received' }, { value: 'CLOSED', label: 'Closed' }, { value: 'CANCELLED', label: 'Cancelled' }, { value: 'ALL', label: 'All' }], poState.status);
      sel.onchange = function () { poState.status = sel.value; QM.go('s-po'); };
      pick.appendChild(QM.field('Show', sel)); w.appendChild(pick);
      w.appendChild(QM.card('Purchase orders', r.orders.length ? (function () { var sc = el('div', 'kq-scroll'); sc.appendChild(QM.table([
        { key: 'poId', label: 'Order' }, { key: 'createdAt', label: 'Date' }, { key: 'supplier', label: 'Supplier' }, { key: 'store', label: 'Store' },
        { key: 'status', label: 'Status', render: function (o) { return el('span', PO_KIND[o.status] || null, o.statusLabel + (o.overdue ? ' · overdue' : '')); } },
        { key: 'expectedDate', label: 'Expected', render: function (o) { return el('span', o.overdue ? 'st-low' : null, o.expectedDate || '—'); } },
        { key: 'received', label: 'Received', render: function (o) { return o.received + ' / ' + o.ordered; } },
        { key: 'total', label: 'Value', render: function (o) { return money(o.total); } },
        { key: 'x', label: '', render: function (o) { return btn('Open', function () { poState.open = o.poId; QM.go('s-po'); }, 'secondary small', 'po-open'); } }
      ], r.orders)); return sc; })() : QM.emptyBlock('No purchase orders', 'Create the first one.')));
      return w;
    });
  });

  function poDetail(id) {
    return QM.call('stock.purchaseOrder', { poId: id }).then(function (r) {
      if (!r || !r.ok) return QM.errorBlock((r && r.message) || 'Not found.');
      var o = r.order;
      var w = page(o.poId); w.setAttribute('data-qm', 'po-view');
      var b = bar();
      b.appendChild(btn('‹ All purchase orders', function () { QM.go('s-po'); }, 'secondary small'));
      if (o.status === 'DRAFT') {
        b.appendChild(btn('Edit', function () { poEdit(o); }, 'secondary', 'po-edit'));
        b.appendChild(btn('Send to the supplier', function () {
          QM.modal({ title: 'Send ' + o.poId + '?', body: el('p', null, 'The order is final once sent. Print it for ' + o.supplier + '.'), confirmLabel: 'Send' }).then(function (ok) {
            if (ok) QM.call('stock.sendPurchaseOrder', { poId: o.poId, idempotencyKey: key() }).then(function (x) { if (QM.report(x)) { printPo(x.order); poState.open = o.poId; QM.go('s-po'); } });
          });
        }, null, 'po-send'));
      }
      if (o.status === 'SENT' || o.status === 'PARTIAL') b.appendChild(btn('Receive', function () { poReceive(o); }, null, 'po-receive'));
      b.appendChild(btn('Print', function () { printPo(o); }, 'secondary', 'po-print'));
      if (['DRAFT', 'SENT', 'PARTIAL'].indexOf(o.status) > -1) b.appendChild(btn(o.status === 'PARTIAL' ? 'Close (rest will not come)' : 'Cancel the order', function () {
        var why = QM.input('text', '', 'Reason');
        QM.modal({ title: (o.status === 'PARTIAL' ? 'Close ' : 'Cancel ') + o.poId, body: QM.field('Reason', why), confirmLabel: 'Confirm', collect: function () {
          if (why.value.trim().length < 2) { QM.toast('Give the reason.', 'danger'); return false; } return { reason: why.value.trim() };
        } }).then(function (x) { if (x) QM.call('stock.closePurchaseOrder', { poId: o.poId, reason: x.reason }).then(function (y) { if (QM.report(y)) { poState.open = o.poId; QM.go('s-po'); } }); });
      }, 'secondary', 'po-close'));
      w.appendChild(b);
      var info = el('div', 'st-kpis');
      [['Status', o.statusLabel + (o.overdue ? ' · overdue' : '')], ['Supplier', o.supplier], ['Store', o.store], ['Expected', o.expectedDate || '—'],
        ['Received', o.received + ' / ' + o.ordered], ['Value', money(o.total)]]
        .forEach(function (x) { var d = el('div', 'st-kpi'); d.appendChild(el('span', null, x[0])); var v = el('b', null, String(x[1])); v.style.fontSize = '17px'; d.appendChild(v); info.appendChild(d); });
      w.appendChild(info);
      w.appendChild(QM.card('Lines', QM.table([
        { key: 'name', label: 'Item' }, { key: 'sku', label: 'Barcode' }, { key: 'quantity', label: 'Ordered' },
        { key: 'received', label: 'Received', render: function (l) { return el('span', l.received >= l.quantity ? 'st-ok' : null, String(l.received)); } },
        { key: 'outstanding', label: 'Outstanding', render: function (l) { return el('span', l.outstanding ? 'st-low' : 'soft', String(l.outstanding)); } },
        { key: 'unitCost', label: 'Unit cost', render: function (l) { return l.unitCost === null ? '—' : money(l.unitCost); } },
        { key: 'lineTotal', label: 'Total', render: function (l) { return money(l.lineTotal); } }
      ], o.lines)));
      var meta = [o.note && 'Note: ' + o.note, 'Created ' + o.createdAt + ' by ' + o.createdBy, o.sentAt && 'Sent ' + o.sentAt + ' by ' + o.sentBy,
        o.closedAt && (o.status === 'RECEIVED' ? 'Completed ' : 'Closed ') + o.closedAt + (o.closeReason ? ' · ' + o.closeReason : '')].filter(Boolean);
      w.appendChild(el('p', 'soft', meta.join(' · ')));
      return w;
    });
  }

  function poEdit(o) {
    Promise.all([stores(), stockable()]).then(function (rs) {
      var st = rs[0], r = rs[1];
      if (!r || !r.ok) { QM.report(r); return; }
      var body = el('div');
      var sup = QM.input('text', o ? o.supplier : '', 'Supplier name'); sup.setAttribute('data-qm', 'po-supplier');
      var con = QM.input('text', o ? o.supplierContact : '', 'Phone or email (optional)');
      var sf = storeSelect((st && st.stores) || [], o ? o.branchId : S.branch, 'po-store', 'Deliver to store');
      var due = QM.input('date', o ? o.expectedDate : ''); due.setAttribute('data-qm', 'po-date');
      var note = QM.input('text', o ? o.note : '', 'Optional');
      var r1 = el('div', 'st-pick'); r1.appendChild(QM.field('Supplier', sup)); r1.appendChild(QM.field('Contact', con)); body.appendChild(r1);
      var r2 = el('div', 'st-pick'); r2.appendChild(sf); r2.appendChild(QM.field('Expected delivery', due)); body.appendChild(r2);
      var ed = buyEditor(r.items.filter(function (i) { return i.active; }), r.sections);
      body.appendChild(scanBox(ed.scan)); body.appendChild(ed.el);
      if (o) ed.set(o.lines.map(function (l) { return { stockItemId: l.stockItemId, sku: l.sku || '', name: l.name, quantity: l.quantity, unitCost: l.unitCost === null ? '' : String(l.unitCost),
        sellPrice: l.sellPrice === null || l.sellPrice === undefined ? '' : String(l.sellPrice) }; }));
      body.appendChild(QM.field('Note', note));
      QM.modal({ title: o ? 'Edit ' + o.poId : 'New purchase order', body: body, confirmLabel: 'Save draft', collect: function () {
        var lines = ed.lines(); var branch = sf.querySelector('select').value;
        if (sup.value.trim().length < 2) { QM.toast('Enter the supplier.', 'danger'); return false; }
        if (!branch) { QM.toast('Choose the store.', 'danger'); return false; }
        if (!lines.length) { QM.toast('Add at least one item.', 'danger'); return false; }
        if (ed.missing()) { QM.toast('New product ' + ed.missing() + ': write its name and selling price.', 'danger'); return false; }
        return { poId: o ? o.poId : undefined, supplier: sup.value.trim(), supplierContact: con.value.trim(), branchId: branch, expectedDate: due.value, note: note.value.trim(), section: ed.section(), lines: lines };
      } }).then(function (x) { if (x) QM.call('stock.savePurchaseOrder', x).then(function (y) { if (QM.report(y)) { poState.open = y.order.poId; QM.go('s-po'); } }); });
    });
  }

  function poReceive(o) {
    var body = el('div');
    body.appendChild(el('p', null, 'Scan each item that arrived, or type the quantities. Only what you enter goes into ' + o.store + '.'));
    var qty = {};
    var tbl = el('div');
    function draw() {
      QM.clear(tbl);
      tbl.appendChild(QM.table([
        { key: 'name', label: 'Item' }, { key: 'outstanding', label: 'Outstanding' },
        { key: 'x', label: 'Received now', render: function (l) {
          var q = num('number', qty[l.stockItemId] || '', '0'); q.setAttribute('data-qm', 'po-recv-qty'); q.style.maxWidth = '90px';
          q.oninput = function () { qty[l.stockItemId] = q.value; }; return q; } }
      ], o.lines.filter(function (l) { return l.outstanding > 0; })));
    }
    body.appendChild(scanBox(function (code) {
      var c = code.toLowerCase(); var l = o.lines.filter(function (x) { return x.sku && x.sku.toLowerCase() === c; })[0];
      if (!l) { beep(false); QM.toast('Not on this order: ' + code, 'danger'); return; }
      qty[l.stockItemId] = (Number(qty[l.stockItemId]) || 0) + 1; beep(true); draw();
    }));
    body.appendChild(tbl); draw();
    var ref = QM.input('text', '', 'Delivery note / invoice no.'); body.appendChild(QM.field('Reference', ref));
    QM.modal({ title: 'Receive ' + o.poId, body: body, confirmLabel: 'Receive into the store', collect: function () {
      var lines = Object.keys(qty).filter(function (k) { return Number(qty[k]) > 0; }).map(function (k) { return { stockItemId: k, quantity: Number(qty[k]) }; });
      if (!lines.length) { QM.toast('Enter the quantities received.', 'danger'); return false; }
      return { poId: o.poId, reference: ref.value.trim(), lines: lines };
    } }).then(function (x) { if (x) QM.call('stock.receivePurchaseOrder', Object.assign({ idempotencyKey: key() }, x)).then(function (y) { if (QM.report(y)) { poState.open = o.poId; QM.go('s-po'); } }); });
  }

  // The purchase order for the supplier: A4, the same design as the receipts.
  function printPo(o) {
    if (typeof window.qrcode !== 'function' && !printPo.loading) {
      printPo.loading = true;
      var sc = document.createElement('script'); sc.src = '/vendor/qrcode-generator-1.4.4.min.js';
      sc.onload = sc.onerror = function () { printPo.loading = false; printPo(o); };
      document.head.appendChild(sc); return;
    }
    var qr = '';
    try { if (typeof window.qrcode === 'function') { var q = window.qrcode(0, 'M'); q.addData(o.poId); q.make(); qr = q.createSvgTag({ cellSize: 3, margin: 0, scalable: true }); } } catch (e) { qr = ''; }
    var rows = o.lines.map(function (l, i) {
      return '<tr><td class="n">' + (i + 1) + '</td><td>' + esc(l.name) + '</td><td class="m">' + esc(l.sku) + '</td><td class="n">' + esc(l.quantity) + '</td><td class="n">' +
        esc(l.unitCost === null ? '—' : QM.money(l.unitCost)) + '</td><td class="n">' + esc(QM.money(l.lineTotal)) + '</td></tr>';
    }).join('');
    var kv = function (k, v) { return '<div class="kv"><span>' + esc(k) + '</span><b>' + esc(v || '—') + '</b></div>'; };
    var logo = window.QMDocs && QMDocs.brand ? '<div class="brand">' + QMDocs.brand(15) + '</div>' : '<div class="brand">Qatar <i>Mobile</i></div>';
    var html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + esc(o.poId) + '</title><style>' +
      '@page{size:A4;margin:12mm}*{box-sizing:border-box}html,body{margin:0}body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1F2024;font-size:12.5px;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.sheet{max-width:186mm;margin:0 auto}.front{position:relative;height:268mm;overflow:hidden}.top{display:flex;justify-content:space-between;align-items:flex-end;padding-bottom:10px;border-bottom:3px solid #16BCDC}' +
      '.brand .qd-brand{display:inline-flex;align-items:center;gap:2.5mm}.brand img{display:block;max-width:none}.where{color:#56606B;font-size:12px;margin-top:4px}' +
      '.doc{text-align:right}.doc h1{margin:0;font-size:19px;font-weight:800;color:#1F2024}.doc .ref{font:600 14px ui-monospace,Menlo,Consolas,monospace;margin-top:3px}.doc .d{color:#56606B;font-size:11.5px}' +
      '.to{margin:14px 0;padding:10px 14px;border-left:4px solid #16BCDC;background:#F1FAFC;border-radius:0 8px 8px 0}.to b{font-size:14px}' +
      '.grid{display:grid;grid-template-columns:1fr 1fr;gap:6px 24px;margin:12px 0}.kv{display:flex;justify-content:space-between;gap:12px;border-bottom:1px dotted #CBD5E1;padding:4px 0}.kv span{color:#56606B}' +
      'table{width:100%;border-collapse:collapse;margin-top:10px}th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;text-align:left;color:#fff;background:#16BCDC;padding:7px 8px}' +
      'td{padding:7px 8px;border-bottom:1px solid #E2E8F0;vertical-align:top}.n{text-align:right;white-space:nowrap}.m{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11.5px}' +
      '.tot{display:flex;justify-content:space-between;align-items:baseline;margin-top:8px;padding:10px 12px;background:#16BCDC;color:#fff;border-radius:8px}.tot b{font-size:18px}' +
      '.box{margin:16px 0;border:1px solid #DCE3E8;border-radius:8px;padding:10px 12px;font-size:11.5px}.box ol{margin:4px 0 0;padding-left:18px}' +
      '.foot{display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-top:36px}.sig{border-top:1px solid #9AA5B1;padding-top:5px;color:#56606B;font-size:11px}.sig b{display:block;color:#1F2024;font-size:12.5px}' +
      '.qr{position:absolute;left:0;bottom:0;display:flex;align-items:center;gap:12px;color:#56606B;font-size:11px}.qr svg{width:24mm;height:24mm}.qr b{display:block;font:600 13px ui-monospace,Menlo,Consolas,monospace;color:#1F2024}' +
      '</style></head><body><div class="sheet front"><div class="top"><div>' + logo + '<div class="where">Stock management</div></div>' +
      '<div class="doc"><h1>Purchase Order</h1><div class="ref">' + esc(o.poId) + '</div><div class="d">' + esc(o.sentAt || o.createdAt) + '</div></div></div>' +
      '<div class="to">To: <b>' + esc(o.supplier) + '</b>' + (o.supplierContact ? ' · ' + esc(o.supplierContact) : '') + '</div>' +
      '<div class="grid">' + kv('Deliver to', o.store + (o.vendor ? ' · ' + o.vendor : '')) + kv('Expected delivery', o.expectedDate) + kv('Ordered by', o.sentBy || o.createdBy) + kv('Status', o.statusLabel) + '</div>' +
      '<table><thead><tr><th class="n">#</th><th>Item</th><th>Barcode / SKU</th><th class="n">Qty</th><th class="n">Unit cost</th><th class="n">Total</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="tot"><span>Order total</span><b>' + esc(QM.money(o.total)) + ' ' + esc(o.currency || CUR) + '</b></div>' +
      (o.note ? '<div class="box"><b>Note</b><br>' + esc(o.note) + '</div>' : '') +
      '<div class="box"><b>Delivery instructions</b><ol><li>Quote the order number ' + esc(o.poId) + ' on the delivery note and the invoice.</li>' +
      '<li>Deliver the quantities on this order only; partial deliveries are recorded as received.</li><li>Every item carries its barcode as listed above.</li></ol></div>' +
      '<div class="foot"><div class="sig">Ordered by · Qatar Mobile<b>' + esc(o.sentBy || o.createdBy) + '</b>Signature and date</div><div class="sig">Accepted by · supplier<b>' + esc(o.supplier) + '</b>Signature and date</div></div>' +
      (qr ? '<div class="qr" data-qm="po-qr">' + qr + '<div>Reference<b>' + esc(o.poId) + '</b></div></div>' : '') + '</div></body></html>';
    var o2 = el('div', 'st-print'); o2.setAttribute('data-qm', 'stock-print-po');
    var pb = el('div', 'st-pbar'); var f = document.createElement('iframe'); f.setAttribute('title', 'Print preview');
    pb.appendChild(QM.button('Print', function () { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { /* refused */ } }));
    pb.appendChild(QM.button('Close', function () { o2.remove(); }, 'secondary'));
    o2.appendChild(pb); o2.appendChild(f); document.body.appendChild(o2); f.srcdoc = html;
  }

  /* ---------------------------------------------------------------- barcode helpers */
  function scanBox(onCode) {
    var row = el('div', 'kq-actions'); row.style.margin = '0 0 12px';
    var inp = QM.input('text', '', 'Scan or type the barcode, then Enter'); inp.setAttribute('data-qm', 'count-scan'); inp.setAttribute('autocomplete', 'off');
    inp.style.flex = '1'; inp.style.minWidth = '220px';
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); var v = inp.value.trim(); inp.value = ''; if (v) onCode(v); } });
    row.appendChild(inp);
    row.appendChild(btn('Add', function () { var v = inp.value.trim(); inp.value = ''; if (v) onCode(v); inp.focus(); }, 'secondary', 'count-add'));
    if (window.QMImei && window.QMImei.scan) {
      var cam = function () {
        window.QMImei.scan({ raw: true }).then(function (v) { if (v && v[0]) onCode(v[0]); setTimeout(cam, 700); },
          function (e) { if (e && e.code !== 'CANCELLED') QM.toast(e.message, 'danger'); });
      };
      row.insertBefore(btn('Scan with camera', cam, null, 'count-camera'), row.firstChild);
    }
    return row;
  }
  function beep(ok) {
    try { var a = new (window.AudioContext || window.webkitAudioContext)(); var o = a.createOscillator(); o.frequency.value = ok ? 880 : 220; o.connect(a.destination); o.start(); o.stop(a.currentTime + 0.12); } catch (e) { /* no sound */ }
  }

  /* ---------------------------------------------------------------- Stock count */
  var countState = { section: '' };
  QM.route('s-count', function () {
    return Promise.all([stores(), sections()]).then(function (rs) {
      var st = rs[0]; var secs = rs[1] || [];
      if (!st || !st.ok) return QM.errorBlock('Not available.');
      var w = page('Stock count', 'Choose the store and the section, then scan every item. Items not scanned count as 0.');
      var pick = el('div', 'st-pick');
      var sf = storeSelect(st.stores, S.branch, 'count-store');
      var sec = QM.select([{ value: 'RECEIVED_DEVICES', label: 'Received devices' }].concat(secs.filter(function (s) { return s.active && s.kind !== 'SERVICE'; }).map(function (s) { return { value: s.sectionId, label: s.name }; })),
        countState.section || (secs[0] && secs[0].sectionId) || 'SPARE_PARTS');
      sec.setAttribute('data-qm', 'count-section');
      pick.appendChild(sf); pick.appendChild(QM.field('Section', sec));
      w.appendChild(pick);
      var host = el('div'); w.appendChild(host);
      var turn = 0;
      function load() {
        var branch = sf.querySelector('select').value; QM.clear(host);
        S.branch = branch; countState.section = sec.value; turn++;
        if (!branch) { host.appendChild(el('p', 'soft', 'Choose the store.')); return; }
        host.appendChild(QM.loadingBlock());
        // Only the answer to the last choice is drawn: an earlier one arriving late would wipe what was already scanned.
        var my = ++turn;
        QM.call('stock.store', { branchId: branch, section: sec.value }).then(function (r) {
          if (my !== turn) return;
          QM.clear(host);
          if (!QM.report(r)) return;
          if (sec.value === 'RECEIVED_DEVICES') deviceCount(host, r.devices || []);
          else itemCount(host, branch, sec.value, r.items || []);
        });
      }
      sf.querySelector('select').onchange = load; sec.onchange = load; load();
      return w;
    });
  });

  function itemCount(host, branch, section, items) {
    var counted = {}; var unknown = [];
    var card = el('div', 'kq-card'); host.appendChild(card);
    var status = el('p', 'soft');
    card.appendChild(scanBox(function (code) {
      var c = code.toLowerCase();
      var it = items.filter(function (i) { return i.sku && i.sku.toLowerCase() === c; })[0];
      if (!it) { unknown.push(code); beep(false); QM.toast('Unknown barcode: ' + code, 'danger'); draw(); return; }
      counted[it.stockItemId] = (counted[it.stockItemId] || 0) + 1; beep(true); draw();
    }));
    card.appendChild(status);
    var sc = el('div', 'kq-scroll'); card.appendChild(sc);
    function setQty(i) {
      var q = num('number', counted[i.stockItemId] || 0); q.setAttribute('data-qm', 'count-qty');
      QM.modal({ title: i.name, body: QM.field('Counted', q), confirmLabel: 'Save', collect: function () { var n = Number(q.value); if (!Number.isInteger(n) || n < 0) { QM.toast('A whole number, 0 or more.', 'danger'); return false; } return { n: n }; } })
        .then(function (x) { if (x) { counted[i.stockItemId] = x.n; draw(); } });
    }
    function draw() {
      QM.clear(sc);
      var rows = items.map(function (i) { var n = counted[i.stockItemId] || 0; return { i: i, n: n, d: n - i.quantity }; });
      var diff = rows.filter(function (r) { return r.d !== 0; }).length;
      status.textContent = Object.keys(counted).length + ' of ' + items.length + ' items scanned · ' + diff + ' difference' + (diff === 1 ? '' : 's') +
        (unknown.length ? ' · ' + unknown.length + ' unknown barcode' + (unknown.length === 1 ? '' : 's') : '');
      if (!items.length) { sc.appendChild(el('p', 'soft', 'Nothing in this section of the store.')); return; }
      sc.appendChild(QM.table([
        { key: 'name', label: 'Item', render: function (r) { return r.i.name; } }, { key: 'sku', label: 'Barcode', render: function (r) { return r.i.sku || '—'; } },
        { key: 'q', label: 'In store', render: function (r) { return String(r.i.quantity); } },
        { key: 'n', label: 'Counted', render: function (r) { return btn(String(r.n), function () { setQty(r.i); }, 'secondary small', 'count-edit'); } },
        { key: 'd', label: 'Difference', render: function (r) { return el('span', r.d ? 'st-low' : null, r.d > 0 ? '+' + r.d : String(r.d)); } }
      ], rows));
    }
    draw();
    var acts = bar(); card.appendChild(acts);
    acts.appendChild(btn('Apply the count', function () {
      var counts = items.map(function (i) { return { stockItemId: i.stockItemId, counted: counted[i.stockItemId] || 0 }; });
      QM.call('stock.count', { branchId: branch, section: section, counts: counts, apply: false }).then(function (pre) {
        if (!QM.report(pre)) return;
        if (!pre.differences) { QM.toast('The count matches the store. Nothing to correct.', 'ok'); return; }
        var note = QM.input('text', '', 'Optional');
        var body = el('div'); body.appendChild(el('p', null, pre.differences + ' item' + (pre.differences === 1 ? '' : 's') + ' will be corrected to the counted quantity.')); body.appendChild(QM.field('Note', note));
        QM.modal({ title: 'Apply the stock count', body: body, confirmLabel: 'Apply', collect: function () { return { note: note.value.trim() }; } }).then(function (x) {
          if (!x) return;
          QM.call('stock.count', { branchId: branch, section: section, counts: counts, apply: true, note: x.note, idempotencyKey: key() }).then(function (r) { if (QM.report(r)) QM.go('s-count'); });
        });
      });
    }, null, 'count-apply'));
  }

  function deviceCount(host, devices) {
    var seen = {}; var unknown = [];
    var card = el('div', 'kq-card'); host.appendChild(card);
    var status = el('p', 'soft');
    card.appendChild(scanBox(function (code) {
      var c = code.replace(/\s/g, '').toLowerCase();
      var d = devices.filter(function (x) { return (x.imei && x.imei.toLowerCase() === c) || x.tradeInId.toLowerCase() === c; })[0];
      if (!d) { unknown.push(code); beep(false); QM.toast('Not a device of this store: ' + code, 'danger'); draw(); return; }
      seen[d.tradeInId] = true; beep(true); draw();
    }));
    card.appendChild(status);
    var sc = el('div', 'kq-scroll'); card.appendChild(sc);
    function draw() {
      QM.clear(sc);
      var found = devices.filter(function (d) { return seen[d.tradeInId]; }).length;
      status.textContent = found + ' of ' + devices.length + ' devices found · ' + (devices.length - found) + ' missing' + (unknown.length ? ' · ' + unknown.length + ' unknown' : '');
      if (!devices.length) { sc.appendChild(el('p', 'soft', 'No devices in this store.')); return; }
      sc.appendChild(QM.table([
        { key: 'tradeInId', label: 'Trade-in' }, { key: 'device', label: 'Device' }, { key: 'imei', label: 'IMEI' },
        { key: 's', label: 'Count', render: function (d) { return el('span', seen[d.tradeInId] ? 'st-ok' : 'st-low', seen[d.tradeInId] ? '✓ Found' : 'Missing'); } }
      ], devices));
    }
    draw();
  }

  /* ---------------------------------------------------------------- Handover to Qatar Mobile */
  QM.route('s-handover', function () {
    return stores().then(function (st) {
      if (!st || !st.ok) return QM.errorBlock('Not available.');
      var w = page('Handover to Qatar Mobile', 'A store\u2019s received trade-in devices handed to Qatar Mobile\u2019s storekeeper. The receipt prints for the storekeeper to sign.');
      var pick = el('div', 'st-pick'); var sf = storeSelect(st.stores, S.branch, 'handover-store'); pick.appendChild(sf); w.appendChild(pick);
      var host = el('div'); w.appendChild(host);
      var turn = 0;
      function load() {
        var branch = sf.querySelector('select').value; S.branch = branch; QM.clear(host); turn++;
        if (!branch) { host.appendChild(el('p', 'soft', 'Choose the store.')); return; }
        host.appendChild(QM.loadingBlock());
        var my = ++turn;
        QM.call('stock.handovers', { branchId: branch }).then(function (res) {
          if (my !== turn) return;  // the store was changed meanwhile
          QM.clear(host);
          if (!QM.report(res)) return;
          host.appendChild(QM.card('Ready to hand over', handoverForm(branch, res)));
          host.appendChild(QM.card('Past handovers', res.handovers.length ? QM.table([
            { key: 'handoverId', label: 'Reference' }, { key: 'at', label: 'Date' }, { key: 'devices', label: 'Devices' },
            { key: 'storekeeper', label: 'Storekeeper' }, { key: 'value', label: 'Value', render: function (h) { return money(h.value); } },
            { key: 'x', label: '', render: function (h) { return btn('Receipt', function () { QM.call('stock.handoverDoc', { handoverId: h.handoverId }).then(function (r) { if (QM.report(r)) printHandover(r.handover); }); }, 'secondary small', 'handover-reprint'); } }
          ], res.handovers) : el('p', 'soft', 'No handovers yet.')));
        });
      }
      sf.querySelector('select').onchange = load; load();
      return w;
    });
  });
  function handoverForm(branch, res) {
    var card = el('div');
    if (!res.devices.length) { card.appendChild(el('p', 'soft', 'No device is ready to hand over. A device is ready once its trade-in is completed and paid out.')); return card; }
    var picked = {}; res.devices.forEach(function (d) { picked[d.tradeInId] = true; });
    var status = el('p', 'soft');
    function total() { var n = 0, v = 0; res.devices.forEach(function (d) { if (picked[d.tradeInId]) { n++; v += d.value; } }); status.textContent = n + ' of ' + res.devices.length + ' devices · ' + money(v); }
    var sc = el('div', 'kq-scroll');
    sc.appendChild(QM.table([
      { key: 'x', label: '', render: function (d) { var c = document.createElement('input'); c.type = 'checkbox'; c.checked = true; c.setAttribute('data-qm', 'handover-pick'); c.onchange = function () { picked[d.tradeInId] = c.checked; total(); }; return c; } },
      { key: 'tradeInId', label: 'Trade-in' }, { key: 'device', label: 'Device' }, { key: 'imei', label: 'IMEI' }, { key: 'receivedAt', label: 'Received' },
      { key: 'value', label: 'Value', render: function (d) { return money(d.value); } }
    ], res.devices));
    card.appendChild(sc); card.appendChild(status); total();
    var who = QM.input('text', '', 'Full name'); who.setAttribute('data-qm', 'handover-storekeeper');
    var note = QM.input('text', '', 'Optional'); note.setAttribute('data-qm', 'handover-note');
    card.appendChild(QM.field('Qatar Mobile storekeeper', who)); card.appendChild(QM.field('Note', note));
    var a = bar(); card.appendChild(a);
    a.appendChild(btn('Confirm the handover', function () {
      var ids = res.devices.filter(function (d) { return picked[d.tradeInId]; }).map(function (d) { return d.tradeInId; });
      if (!ids.length) { QM.toast('Choose the devices to hand over.', 'danger'); return; }
      if (who.value.trim().length < 2) { QM.toast('Enter the storekeeper\u2019s name.', 'danger'); who.focus(); return; }
      QM.modal({ title: 'Confirm the handover', body: el('p', null, ids.length + ' device' + (ids.length === 1 ? '' : 's') + ' leave ' + res.store.name + ' with ' + who.value.trim() +
        ' (Qatar Mobile storekeeper). They are removed from the store.'), confirmLabel: 'Confirm' }).then(function (ok) {
        if (!ok) return;
        QM.call('stock.handover', { branchId: branch, tradeInIds: ids, storekeeper: who.value.trim(), note: note.value.trim(), idempotencyKey: key() }).then(function (r) {
          if (!QM.report(r)) return;
          QM.go('s-handover'); printHandover(r.handover);
        });
      });
    }, null, 'handover-confirm'));
    return card;
  }

  // The handover receipt, English only, addressed to Qatar Mobile's storekeeper (owner requests 2026-12-18/19).
  function printHandover(h) {
    if (typeof window.qrcode !== 'function' && !printHandover.loading) {
      printHandover.loading = true;
      var sc = document.createElement('script'); sc.src = '/vendor/qrcode-generator-1.4.4.min.js';
      sc.onload = sc.onerror = function () { printHandover.loading = false; printHandover(h); };
      document.head.appendChild(sc); return;
    }
    var qr = '';
    try { if (typeof window.qrcode === 'function') { var q = window.qrcode(0, 'M'); q.addData(h.handoverId); q.make(); qr = q.createSvgTag({ cellSize: 3, margin: 0, scalable: true }); } } catch (e) { qr = ''; }
    var rows = (h.lines || []).map(function (l, i) {
      return '<tr><td class="n">' + (i + 1) + '</td><td class="m">' + esc(l.tradeInId) + '</td><td>' + esc(l.device) + '</td><td class="m">' + esc(l.imei) + '</td><td>' + esc(l.grade || '—') +
        '</td><td class="n">' + esc(QM.money(l.value)) + '</td></tr>';
    }).join('');
    var from = h.storeName || [h.vendorName, h.branchName].filter(Boolean).join(' · ');
    var kv = function (k, v) { return '<div class="kv"><span>' + esc(k) + '</span><b>' + esc(v || '—') + '</b></div>'; };
    var html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + esc(h.handoverId) + '</title><style>' +
      '@page{size:A4;margin:12mm}*{box-sizing:border-box}html,body{margin:0}body{font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1F2024;font-size:12.5px;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.sheet{max-width:186mm;margin:0 auto}.top{display:flex;justify-content:space-between;align-items:flex-end;padding-bottom:10px;border-bottom:3px solid #16BCDC}' +
      '.brand{font-size:22px;font-weight:800;color:#0B1F2A}.brand i{font-style:normal;color:#16BCDC}.brand .qd-brand{display:inline-flex;align-items:center;gap:2.5mm}.brand img{display:block;max-width:none}.where{margin-top:4px}.where{color:#56606B;font-size:12px}' +
      '.doc{text-align:right}.doc h1{margin:0;font-size:19px;font-weight:800;color:#1F2024}.doc .ref{font:600 14px ui-monospace,Menlo,Consolas,monospace;margin-top:3px}.doc .d{color:#56606B;font-size:11.5px}' +
      '.to{margin:14px 0;padding:10px 14px;border-left:4px solid #16BCDC;background:#F1FAFC;border-radius:0 8px 8px 0}.to b{font-size:14px}' +
      '.grid{display:grid;grid-template-columns:1fr 1fr;gap:6px 24px;margin:12px 0}.kv{display:flex;justify-content:space-between;gap:12px;border-bottom:1px dotted #CBD5E1;padding:4px 0}.kv span{color:#56606B}' +
      'table{width:100%;border-collapse:collapse;margin-top:10px}th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;text-align:left;color:#fff;background:#16BCDC;padding:7px 8px}' +
      'td{padding:7px 8px;border-bottom:1px solid #E2E8F0;vertical-align:top}.n{text-align:right;white-space:nowrap}.m{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11.5px}' +
      '.tot{display:flex;justify-content:space-between;align-items:baseline;margin-top:8px;padding:10px 12px;background:#16BCDC;color:#fff;border-radius:8px}.tot b{font-size:18px}' +
      '.decl{margin:16px 0;border:1px solid #DCE3E8;border-radius:8px;padding:10px 12px}' +
      '.foot{display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-top:40px}.sig{border-top:1px solid #9AA5B1;padding-top:5px;color:#56606B;font-size:11px}.sig b{display:block;color:#1F2024;font-size:12.5px}' +
      '.front{position:relative;height:268mm;overflow:hidden}.front .qr{position:absolute;left:0;bottom:0;margin:0}.qr{display:flex;align-items:center;gap:12px;margin-top:22px;color:#56606B;font-size:11px}.qr svg{width:24mm;height:24mm}.qr b{display:block;font:600 13px ui-monospace,Menlo,Consolas,monospace;color:#1F2024}' +
      '</style></head><body><div class="sheet front"><div class="top"><div>' + (window.QMDocs && QMDocs.brand ? '<div class="brand">' + QMDocs.brand(15) + '</div>' : '<div class="brand">Qatar <i>Mobile</i></div>') + '<div class="where">Stock management</div></div>' +
      '<div class="doc"><h1>Stock Handover Receipt</h1><div class="ref">' + esc(h.handoverId) + '</div><div class="d">' + esc(h.at) + '</div></div></div>' +
      '<div class="to">To: <b>Qatar Mobile storekeeper · ' + esc(h.storekeeper) + '</b></div>' +
      '<div class="grid">' + kv('From store', from) + kv('Partner · branch', [h.vendorName, h.branchName].filter(Boolean).join(' · ')) + kv('Handed over by', h.handedOverBy) +
      kv('Devices', String((h.lines || []).length)) + '</div>' +
      '<table><thead><tr><th class="n">#</th><th>Trade-in</th><th>Device</th><th>IMEI</th><th>Grade</th><th class="n">Value</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="tot"><span>Total value</span><b>' + esc(QM.money(h.total)) + ' ' + esc(h.currency || CUR) + '</b></div>' +
      '<div class="decl">I, the Qatar Mobile storekeeper named above, have received the devices listed on this receipt in the condition recorded at inspection, and they now leave the store.</div>' +
      '<div class="foot"><div class="sig">Handed over by<b>' + esc(h.handedOverBy) + '</b>Signature and date</div><div class="sig">Received by · Qatar Mobile storekeeper<b>' + esc(h.storekeeper) + '</b>Signature and date</div></div>' +
      (qr ? '<div class="qr" data-qm="handover-qr">' + qr + '<div>Reference<b>' + esc(h.handoverId) + '</b></div></div>' : '') + '</div></body></html>';
    var o2 = el('div', 'st-print'); o2.setAttribute('data-qm', 'stock-print-handover');
    var pb = el('div', 'st-pbar'); var f = document.createElement('iframe'); f.setAttribute('title', 'Print preview');
    pb.appendChild(QM.button('Print', function () { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { /* refused */ } }));
    pb.appendChild(QM.button('Close', function () { o2.remove(); }, 'secondary'));
    o2.appendChild(pb); o2.appendChild(f); document.body.appendChild(o2); f.srcdoc = html;
  }

  /* ---------------------------------------------------------------- Movements */
  QM.route('s-moves', function () {
    return stores().then(function (st) {
      var w = page('Movements', 'Every change to the stores: purchases, transfers, counts, sales and repairs.');
      var pick = el('div', 'st-pick');
      var sel = QM.select([{ value: '', label: 'Every store' }].concat(((st && st.stores) || []).map(function (s) { return { value: s.branchId, label: s.name }; })), S.branch);
      pick.appendChild(QM.field('Store', sel)); w.appendChild(pick);
      var host = el('div'); w.appendChild(host);
      var turn = 0;
      function load() {
        QM.clear(host); host.appendChild(QM.loadingBlock()); var my = ++turn;
        QM.call('stock.moves', { branchId: sel.value || undefined }).then(function (r) {
          if (my !== turn) return;  // the store was changed meanwhile
          QM.clear(host);
          if (!QM.report(r)) return;
          var sc = el('div', 'kq-scroll'); sc.appendChild(r.moves.length ? movesTable(r.moves) : QM.emptyBlock('No movements', 'Nothing has moved yet.'));
          host.appendChild(QM.card('Movements', sc));
        });
      }
      sel.onchange = load; load();
      return w;
    });
  });
})();
