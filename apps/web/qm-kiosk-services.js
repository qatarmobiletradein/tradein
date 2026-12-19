/*
 * qm-kiosk-services.js — the kiosk's other services (Kiosk Management System, phase 2, owner request 2026-12-18).
 *
 *   Repair             a manual job card: the customer's problem → the technician's diagnosis, the labour price and
 *                      the spare parts from the kiosk's store at their prices → the customer agrees (the parts leave
 *                      the store) → ready → delivered and paid. Every step prints.
 *   Screen protection  the products of the catalogue, a quantity each, paid now (they leave the store).
 *   Store              one store per kiosk, in three sections: received devices (the trade-ins received here),
 *                      spare parts, protection and packaging. Receive stock; the kiosk admin corrects the count.
 *   Services & prices  configurable: the kiosk admin manages the items of their kiosk; a platform admin manages the
 *                      items for every kiosk or one kiosk (Admin › Kiosk services).
 */
(function () {
  'use strict';
  if (!window.QM || !window.QMKiosk) return;
  var Q = window.QMKiosk;
  var el = Q.el;

  var css = [
    '.ks-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:12px}',
    // The three store tabs side by side at every width (owner request 2026-12-18).
    '.ks-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:16px}' +
    '.ks-tabs .btn{width:100%;min-width:0;white-space:normal;line-height:1.2;padding:10px 6px;font-size:14px;text-align:center}' +
    '@media (max-width:520px){.ks-tabs{gap:6px}.ks-tabs .btn{font-size:12.5px;padding:9px 4px}}' +
    '.ks-tabs .btn.on{background:#0E7C93 !important;color:#fff !important;border-color:#0E7C93 !important;opacity:1 !important;box-shadow:none}',
    '.ks-lines{width:100%;border-collapse:collapse;font-size:15px}.ks-lines th,.ks-lines td{padding:8px 6px;border-bottom:1px solid var(--line);text-align:start}',
    '.ks-lines td.num,.ks-lines th.num{text-align:end;white-space:nowrap}.ks-lines tfoot td{font-weight:700;border-bottom:0}',
    '.ks-line{display:grid;grid-template-columns:1fr 90px 120px 40px;gap:8px;align-items:end;margin-bottom:8px}',
    '.ks-line .field{margin:0}.ks-line .btn{min-height:42px}',
    '@media (max-width:640px){.ks-line{grid-template-columns:1fr 70px 40px}.ks-line .ks-price{grid-column:1/3}}',
    '.ks-total{font-size:20px;font-weight:700;color:var(--navy);margin:12px 0}',
    '.ks-pill{display:inline-block;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700;background:#EEF2F5;color:#4A5568}',
    '.ks-pill.RECEIVED,.ks-pill.DIAGNOSED{background:#FDF4E3;color:#8A5A00}.ks-pill.IN_PROGRESS{background:#E7F1F7;color:#0E5C7A}',
    '.ks-pill.READY{background:#E8F5EE;color:#1E7A47}.ks-pill.DELIVERED,.ks-pill.COMPLETED{background:#E8F5EE;color:#1E7A47}.ks-pill.CANCELLED{background:#FCEAE9;color:#B3261E}',
    '.ks-low{color:#B3261E;font-weight:700}',
    '.ks-print{position:fixed;inset:0;z-index:4000;background:rgba(15,19,22,.6);display:flex;flex-direction:column;align-items:center;padding:16px;overflow:auto}',
    '.ks-print .ks-pbar{display:flex;gap:8px;margin-bottom:12px}.ks-print iframe{width:min(820px,100%);height:calc(100vh - 90px);border:0;border-radius:12px;background:#fff}',
    '.kq-card h3{margin:18px 0 8px}',
    'textarea.ks-ta{width:100%;min-height:90px;box-sizing:border-box;font:inherit;padding:10px;border:1px solid var(--line);border-radius:10px}'
  ].join('\n');
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  var CUR = 'QAR';
  function money(v) { return QM.money(v || 0) + ' ' + CUR; }
  function ta(value, placeholder) { var t = document.createElement('textarea'); t.className = 'ks-ta'; t.value = value || ''; if (placeholder) t.placeholder = placeholder; return t; }
  function pill(status, label) { return el('span', 'ks-pill ' + status, label || status); }
  // At a Carrefour kiosk the customer pays at the Carrefour (MAF) POS counter; Qatar Mobile staff take no money
  // (Repair Acknowledgement, clause 04). The staff record the POS receipt number.
  function atPartnerPos() { return /carrefour/i.test((Q.ctx() || {}).vendorName || ''); }
  function payLabel(o) {
    if (o.paymentMethod === 'PARTNER_POS') return 'Paid at the Carrefour POS' + (o.paymentReference ? ' · receipt ' + o.paymentReference : '');
    return o.paymentMethod === 'CARD' ? 'Card' : o.paymentMethod === 'CASH' ? 'Cash' : '';
  }
  function payLabelAr(o) { return o.paymentMethod === 'PARTNER_POS' ? 'مدفوع عند كاشير كارفور' : o.paymentMethod === 'CARD' ? 'بطاقة' : 'نقداً'; }
  function payFields(host, tag) {
    var pos = atPartnerPos();
    var pay = pos ? QM.select([{ value: 'PARTNER_POS', label: 'Paid at the Carrefour POS counter' }], 'PARTNER_POS')
      : QM.select([{ value: '', label: 'How did the customer pay?' }, { value: 'CASH', label: 'Cash' }, { value: 'CARD', label: 'Card' }], '');
    pay.setAttribute('data-qm', tag); host.appendChild(QM.field('Payment', pay));
    var ref = null;
    if (pos) {
      ref = QM.input('text', '', 'Carrefour POS receipt number'); ref.setAttribute('data-qm', tag + '-ref');
      host.appendChild(QM.field('POS receipt number', ref));
      host.appendChild(el('p', 'soft', 'The customer pays at the Carrefour POS counter. Qatar Mobile staff do not take any money.'));
    }
    return {
      check: function () {
        if (!pay.value) { QM.toast('Choose how the customer paid.', 'danger'); return false; }
        if (ref && !ref.value.trim()) { QM.toast('Enter the Carrefour POS receipt number.', 'danger'); ref.focus(); return false; }
        return true;
      },
      params: function () { return { paymentMethod: pay.value, paymentReference: ref ? ref.value.trim() : '' }; }
    };
  }
  function back(label, go) { return { label: label, go: go }; }

  /* ================================================================ printing */
  function esc(v) { return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  // Every receipt carries a reference QR code (owner request 2026-12-18): the order reference, scannable at the counter.
  function printOrder(o) {
    if (typeof window.qrcode !== 'function' && !printOrder.loading) {
      printOrder.loading = true;
      var sc = document.createElement('script'); sc.src = '/vendor/qrcode-generator-1.4.4.min.js';
      sc.onload = sc.onerror = function () { printOrder.loading = false; printOrderNow(o); };
      document.head.appendChild(sc); return;
    }
    printOrderNow(o);
  }
  function orderQr(text) {
    if (!text || typeof window.qrcode !== 'function') return '';
    try { var q = window.qrcode(0, 'M'); q.addData(String(text)); q.make(); return q.createSvgTag({ cellSize: 3, margin: 0, scalable: true }); } catch (e) { return ''; }
  }
  function printOrderNow(o) {
    var ctx = Q.ctx() || {};
    var qr = orderQr(o.orderId);
    var repair = o.service === 'REPAIR';
    var title = repair ? (o.status === 'DELIVERED' ? 'Repair invoice · فاتورة صيانة' : 'Repair job card · بطاقة صيانة') : 'Sales receipt · إيصال بيع';
    var rows = (o.lines || []).map(function (l) {
      return '<tr><td>' + esc(l.name) + (l.kind === 'PART' ? ' <small>(part)</small>' : '') + (l.warrantyDays ? '<br><small>Warranty ' + esc(l.warrantyDays) + ' days</small>' : '') +
        '</td><td class="n">' + esc(l.quantity) + '</td><td class="n">' + esc(QM.money(l.unitPrice)) + '</td><td class="n">' + esc(QM.money(l.lineTotal)) + '</td></tr>';
    }).join('');
    var kv = function (k, v) { return v ? '<tr><th>' + esc(k) + '</th><td>' + esc(v) + '</td></tr>' : ''; };
    var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(o.orderId) + '</title><style>' +
      'body{font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1F2024;margin:28px;font-size:14px}h1{font-size:20px;margin:0 0 4px;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif}' +
      '.top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #16BCDC;padding-bottom:12px;margin-bottom:16px}' +
      '.brand{font-weight:800;font-size:18px;color:#0E7C93}.ref{font-family:monospace;font-size:15px;text-align:end}' +
      'table{width:100%;border-collapse:collapse;margin:8px 0 14px}th,td{padding:6px 4px;border-bottom:1px solid #E2E8F0;text-align:start;vertical-align:top}' +
      '.kv th{width:32%;color:#56606B;font-weight:600}.lines th{background:#1F2024;color:#fff}.n{text-align:end;white-space:nowrap}' +
      '.tot td{font-weight:800;font-size:16px;border-bottom:0}.box{border:1px solid #E2E8F0;border-radius:8px;padding:10px;margin:8px 0;white-space:pre-wrap}' +
      '.qr{display:flex;align-items:center;gap:12px;margin-top:18px}.qr svg{width:28mm;height:28mm}.qr small{font-family:monospace}' +
      '.sig{display:flex;gap:40px;margin-top:40px}.sig div{flex:1;border-top:1px solid #999;padding-top:6px;color:#56606B}small{color:#56606B}' +
      '</style></head><body><div class="top"><div><div class="brand">Qatar Mobile · قطر موبايل</div><div>' + esc([ctx.vendorName, ctx.branchName].filter(Boolean).join(' – ')) +
      '</div></div><div class="ref"><h1>' + esc(title) + '</h1>' + esc(o.orderId) + '<br>' + esc(o.createdAt) + '</div></div>' +
      '<table class="kv">' + kv('Customer · العميل', o.customerName) + kv('Mobile · الجوال', o.customerPhone) + kv('Device · الجهاز', o.device) + kv('IMEI / Serial', o.imei) +
      kv('Status · الحالة', o.statusLabel) + kv('Received by · استلمه', o.staffName) + kv('Diagnosed by · شخّصه', o.diagnosedBy) + '</table>' +
      (o.complaint ? '<b>Customer\u2019s problem · مشكلة العميل</b><div class="box">' + esc(o.complaint) + '</div>' : '') +
      (o.diagnosis ? '<b>Diagnosis · التشخيص</b><div class="box">' + esc(o.diagnosis) + '</div>' : '') +
      (rows ? '<table class="lines"><thead><tr><th>Item · البند</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Total</th></tr></thead><tbody>' + rows +
        '</tbody><tfoot><tr class="tot"><td colspan="3">Total · الإجمالي</td><td class="n">' + esc(QM.money(o.total)) + ' ' + esc(o.currency || CUR) + '</td></tr></tfoot></table>' : '') +
      (o.paymentMethod ? '<p>Paid · مدفوع: <b>' + esc(payLabel(o) + ' · ' + payLabelAr(o)) + '</b> ' + esc(o.paidAt) + '</p>' : '') +
      (repair && !o.paymentMethod ? '<p><small>The final price is confirmed when the customer agrees to the diagnosis. Keep this card to collect the device.</small></p>' : '') +
      '<div class="sig"><div>Customer signature · توقيع العميل</div><div>Staff · الموظف</div></div>' +
      (qr ? '<div class="qr" data-qm="order-qr">' + qr + '<div>Reference · المرجع<br><small>' + esc(o.orderId) + '</small></div></div>' : '') +
      // The Repair & Trade-in Acknowledgement – Carrefour on one page of small print after every job card, invoice and receipt (owner request 2026-12-19).
      (atPartnerPos() && window.QM_ACK ? '<div data-qm="order-terms" style="break-before:page;page-break-before:always;padding-top:4px">' +
        QM_ACK.compact({ reference: o.orderId, date: String(o.createdAt || '').slice(0, 10), name: o.customerName, phone: o.customerPhone, device: o.device, imei: o.imei,
          tradeIn: false, staff: o.staffName || '' }) + '</div>' : '') + '<style>@page{size:A4;margin:12mm}</style></body></html>';
    showPrint(html, 'kiosk-print-order');
  }
  function showPrint(html, tag, extra) {
    var o2 = el('div', 'ks-print'); o2.setAttribute('data-qm', tag);
    var bar = el('div', 'ks-pbar');
    if (extra) { var eb = QM.button(extra.label, function () { o2.remove(); extra.run(); }, 'secondary'); eb.setAttribute('data-qm', extra.tag); bar.appendChild(eb); }
    var f = document.createElement('iframe'); f.setAttribute('title', 'Print preview');
    bar.appendChild(QM.button('Print', function () { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { /* the browser refused */ } }));
    bar.appendChild(QM.button('Close', function () { o2.remove(); }, 'secondary'));
    o2.appendChild(bar); o2.appendChild(f); document.body.appendChild(o2);
    f.srcdoc = html;
  }

  /* ================================================================ Repair */
  function repairs() {
    var m = Q.screen('Repair', 'Job cards of this kiosk. Open a new one when a customer brings a device.', back('Home', Q.home));
    var bar = el('div', 'kq-actions'); bar.style.marginTop = '0';
    var nb = QM.button('New job card', function () { Q.customerStep(newJob, 'Repair'); }); nb.setAttribute('data-qm', 'repair-new');
    bar.appendChild(nb); m.appendChild(bar);
    var card = el('div', 'kq-card'); m.appendChild(card);
    listOrders(card, 'REPAIR');
  }

  function listOrders(host, service) {
    host.appendChild(QM.loadingBlock());
    QM.call('kiosk.orders', { service: service }).then(function (res) {
      QM.clear(host);
      if (!QM.report(res)) return;
      if (!res.orders.length) { host.appendChild(el('p', 'soft', service === 'REPAIR' ? 'No job cards yet.' : 'No sales yet.')); return; }
      var sc = el('div', 'kq-scroll'); host.appendChild(sc);
      sc.appendChild(QM.table([
        { key: 'orderId', label: 'Reference' }, { key: 'createdAt', label: 'Date' }, { key: 'customerName', label: 'Customer' },
        { key: 'device', label: service === 'REPAIR' ? 'Device' : 'Note', render: function (o) { return o.device || o.notes || ''; } },
        { key: 'status', label: 'Status', render: function (o) { return pill(o.status, o.statusLabel); } },
        { key: 'total', label: 'Total', render: function (o) { return o.total ? money(o.total) : '—'; } },
        { key: 'x', label: '', render: function (o) {
          var b = QM.button('Open', function () { openOrder(o.orderId); }, 'secondary small'); b.setAttribute('data-qm', 'order-open'); return b;
        } }
      ], res.orders));
    });
  }

  function newJob(c) {
    var m = Q.screen('New job card · ' + c.name, c.phone + ' · write the problem as the customer describes it.', back('Repair', repairs));
    var card = el('div', 'kq-card');
    var device = QM.input('text', '', 'e.g. iPhone 13, Galaxy S23'); device.setAttribute('data-qm', 'repair-device');
    var imei = QM.input('text', '', '15 digits (dial *#06#) or the serial number'); imei.setAttribute('data-qm', 'repair-imei');
    var complaint = ta('', 'What is wrong, in the customer\u2019s words'); complaint.setAttribute('data-qm', 'repair-complaint');
    var notes = ta('', 'Accessories handed over, visible damage, passcode given…'); notes.style.minHeight = '60px';
    card.appendChild(QM.field('Device', device)); card.appendChild(QM.field('IMEI or serial number', imei));
    card.appendChild(QM.field('The customer\u2019s problem', complaint)); card.appendChild(QM.field('Notes (optional)', notes));
    var msg = el('div', 'kq-msg'); card.appendChild(msg);
    var a = el('div', 'kq-actions');
    var go = QM.button('Open job card', function () {
      go.disabled = true;
      QM.call('kiosk.createOrder', { service: 'REPAIR', customerId: c.customerId, device: device.value, imei: imei.value, complaint: complaint.value,
        notes: notes.value, idempotencyKey: Q.key() }).then(function (res) {
        go.disabled = false;
        if (!res || !res.ok) { Q.message(msg, (res && res.message) || 'The job card could not be opened.'); return; }
        QM.toast(res.message, 'ok');
        renderOrder(res.order);
        printOrder(res.order);
      });
    });
    go.setAttribute('data-qm', 'repair-open'); a.appendChild(go); card.appendChild(a);
    m.appendChild(card);
    device.focus();
  }

  function openOrder(id) {
    QM.call('kiosk.order', { orderId: id }).then(function (res) { if (QM.report(res)) renderOrder(res.order); });
  }

  function linesTable(o) {
    var t = el('table', 'ks-lines');
    var h = el('thead'); var hr = el('tr');
    ['Item', 'Qty', 'Price', 'Total'].forEach(function (x, i) { hr.appendChild(el('th', i ? 'num' : null, x)); });
    h.appendChild(hr); t.appendChild(h);
    var b = el('tbody');
    (o.lines || []).forEach(function (l) {
      var r = el('tr');
      r.appendChild(el('td', null, l.name + (l.kind === 'PART' ? ' (part)' : '')));
      r.appendChild(el('td', 'num', String(l.quantity))); r.appendChild(el('td', 'num', QM.money(l.unitPrice))); r.appendChild(el('td', 'num', QM.money(l.lineTotal)));
      b.appendChild(r);
    });
    t.appendChild(b);
    var f = el('tfoot'); var fr = el('tr'); var td = el('td', null, 'Total'); td.colSpan = 3; fr.appendChild(td); fr.appendChild(el('td', 'num', money(o.total))); f.appendChild(fr); t.appendChild(f);
    return t;
  }

  function renderOrder(o) {
    var repair = o.service === 'REPAIR';
    var m = Q.screen((repair ? 'Job card ' : 'Sale ') + o.orderId, null, back(repair ? 'Repair' : 'Screen protection', repair ? repairs : protection));
    m.setAttribute('data-qm', 'order-view');
    var card = el('div', 'kq-card');
    var head = el('div'); head.appendChild(pill(o.status, o.statusLabel)); head.style.marginBottom = '10px'; card.appendChild(head);
    card.appendChild(Q.kv([['Customer', o.customerName], ['Mobile', o.customerPhone], ['Device', o.device], ['IMEI / serial', o.imei],
      ['Received by', o.staffName], ['Opened', o.createdAt], ['Diagnosed by', o.diagnosedBy], ['Paid', o.paymentMethod ? payLabel(o) + ' · ' + o.paidAt : '']]));
    if (o.complaint) { card.appendChild(el('h3', null, 'The customer\u2019s problem')); card.appendChild(el('p', null, o.complaint)); }
    if (o.diagnosis) { card.appendChild(el('h3', null, 'Diagnosis')); card.appendChild(el('p', null, o.diagnosis)); }
    if (o.lines && o.lines.length) card.appendChild(linesTable(o));
    if (o.statusNote) card.appendChild(el('p', 'soft', 'Note: ' + o.statusNote));
    var msg = el('div', 'kq-msg'); card.appendChild(msg);
    var a = el('div', 'kq-actions');
    var pr = QM.button(repair ? 'Print job card' : 'Print receipt', function () { printOrder(o); }, 'secondary'); pr.setAttribute('data-qm', 'order-print');

    function step(status, extra) {
      var p = { orderId: o.orderId, status: status, idempotencyKey: Q.key() };
      Object.keys(extra || {}).forEach(function (k) { p[k] = extra[k]; });
      return QM.call('kiosk.updateOrder', p).then(function (res) {
        if (!res || !res.ok) { Q.message(msg, (res && res.message) || 'Not saved.'); return null; }
        QM.toast(res.message, 'ok'); renderOrder(res.order); return res.order;
      });
    }
    if (repair && (o.status === 'RECEIVED' || o.status === 'DIAGNOSED')) {
      var dx = QM.button(o.status === 'RECEIVED' ? 'Diagnose and price' : 'Change the diagnosis', function () { diagnose(o); });
      dx.setAttribute('data-qm', 'repair-diagnose'); a.appendChild(dx);
    }
    if (o.status === 'DIAGNOSED') {
      var yes = QM.button('Customer agrees · start repair', function () { step('IN_PROGRESS'); }); yes.setAttribute('data-qm', 'repair-agree'); a.appendChild(yes);
    }
    if (o.status === 'IN_PROGRESS') {
      var rd = QM.button('Repair done · ready for collection', function () { step('READY'); }); rd.setAttribute('data-qm', 'repair-ready'); a.appendChild(rd);
    }
    if (o.status === 'READY') {
      var dl = QM.button('Hand over · take payment', function () { deliver(o, step); }); dl.setAttribute('data-qm', 'repair-deliver'); a.appendChild(dl);
    }
    a.appendChild(pr);
    if ((o.next || []).indexOf('CANCELLED') > -1 && (repair || Q.isAdmin())) {
      a.appendChild(QM.button(repair ? (o.status === 'DIAGNOSED' ? 'Customer declines' : 'Cancel') : 'Refund (cancel sale)', function () {
        var why = QM.input('text', '', 'Reason');
        QM.modal({ title: 'Cancel ' + o.orderId + '?', body: QM.field('Reason', why), confirmLabel: 'Cancel order', collect: function () {
          if (!why.value.trim()) { QM.toast('Give the reason.', 'danger'); return false; } return { note: why.value.trim() };
        } }).then(function (x) { if (x) step('CANCELLED', x); });
      }, 'secondary'));
    }
    card.appendChild(a);
    m.appendChild(card);
  }

  function deliver(o, step) {
    var body = el('div');
    body.appendChild(el('p', null, 'Total to pay: ' + money(o.total) + '.'));
    var pay = payFields(body, 'repair-pay');
    var price = QM.input('number', '', 'Only if the final price is different'); var why = QM.input('text', '', 'Reason');
    body.appendChild(QM.field('Final price (optional)', price)); body.appendChild(QM.field('Reason for a different price', why));
    QM.modal({ title: 'Hand over ' + o.orderId, body: body, confirmLabel: 'Delivered and paid', collect: function () {
      if (!pay.check()) return false;
      var x = pay.params();
      if (price.value.trim()) { x.finalPrice = price.value.trim(); x.note = why.value.trim(); }
      return x;
    } }).then(function (x) { if (x) step('DELIVERED', x).then(function (n) { if (n) printOrder(n); }); });
  }

  function diagnose(o) {
    var m = Q.screen('Diagnose ' + o.orderId, (o.device || '') + ' · ' + (o.complaint || ''), back('Job card', function () { openOrder(o.orderId); }));
    var card = el('div', 'kq-card'); m.appendChild(card);
    var dx = ta(o.diagnosis, 'What you found'); dx.setAttribute('data-qm', 'repair-diagnosis');
    card.appendChild(QM.field('Diagnosis', dx));
    var lab0 = (o.lines || []).filter(function (l) { return l.kind === 'LABOUR'; })[0];
    var ld = QM.input('text', o.labourDescription || (lab0 && lab0.name) || '', 'e.g. Screen replacement');
    var lp = QM.input('number', lab0 ? String(lab0.unitPrice) : '', 'Labour price'); lp.setAttribute('data-qm', 'repair-labour');
    var row = el('div', 'kq-row'); row.appendChild(QM.field('Labour', ld)); row.appendChild(QM.field('Labour price (' + CUR + ')', lp)); card.appendChild(row);
    card.appendChild(el('h3', null, 'Spare parts from the store'));
    var partsBox = el('div'); card.appendChild(partsBox);
    var total = el('div', 'ks-total'); card.appendChild(total);
    var stock = [];
    var picked = (o.lines || []).filter(function (l) { return l.kind === 'PART'; }).map(function (l) { return { stockItemId: l.stockItemId, quantity: l.quantity }; });
    function priceOf(id) { var s = stock.filter(function (x) { return x.stockItemId === id; })[0]; return s ? s.sellPrice : 0; }
    function recalc() {
      var t = Number(lp.value || 0);
      picked.forEach(function (p) { t += priceOf(p.stockItemId) * (Number(p.quantity) || 0); });
      total.textContent = 'Price to the customer: ' + money(t);
    }
    function drawParts() {
      QM.clear(partsBox);
      picked.forEach(function (p, i) {
        var r = el('div', 'ks-line');
        var sel = QM.select([{ value: '', label: 'Choose a part' }].concat(stock.map(function (s) {
          return { value: s.stockItemId, label: s.name + ' — ' + QM.money(s.sellPrice) + ' (' + s.quantity + ' in store)' };
        })), p.stockItemId || '');
        sel.setAttribute('data-qm', 'repair-part'); sel.onchange = function () { p.stockItemId = sel.value; recalc(); };
        var q = QM.input('number', String(p.quantity || 1)); q.min = 1; q.oninput = function () { p.quantity = q.value; recalc(); };
        var pr = el('div', 'ks-price field'); pr.appendChild(el('div', 'soft', p.stockItemId ? QM.money(priceOf(p.stockItemId)) + ' each' : ''));
        var rm = QM.button('✕', function () { picked.splice(i, 1); drawParts(); }, 'secondary small');
        r.appendChild(QM.field('Part', sel)); r.appendChild(QM.field('Qty', q)); r.appendChild(pr); r.appendChild(rm);
        partsBox.appendChild(r);
      });
      var add = QM.button('+ Add a part', function () { picked.push({ stockItemId: '', quantity: 1 }); drawParts(); }, 'secondary small');
      add.setAttribute('data-qm', 'repair-add-part'); partsBox.appendChild(add);
      if (!stock.length) partsBox.appendChild(el('p', 'soft', 'No spare parts in this kiosk\u2019s store yet.'));
      recalc();
    }
    lp.oninput = recalc;
    QM.call('kiosk.stock', { section: 'SPARE_PARTS' }).then(function (res) { stock = (res && res.ok && res.items) || []; drawParts(); });
    var msg = el('div', 'kq-msg'); card.appendChild(msg);
    var a = el('div', 'kq-actions');
    var save = QM.button('Save diagnosis and price', function () {
      save.disabled = true;
      QM.call('kiosk.diagnoseOrder', { orderId: o.orderId, diagnosis: dx.value, labourDescription: ld.value, labourPrice: lp.value,
        parts: picked.filter(function (p) { return p.stockItemId; }) }).then(function (res) {
        save.disabled = false;
        if (!res || !res.ok) { Q.message(msg, (res && res.message) || 'Not saved.'); return; }
        QM.toast(res.message, 'ok'); renderOrder(res.order); printOrder(res.order);
      });
    });
    save.setAttribute('data-qm', 'repair-save-diagnosis'); a.appendChild(save); card.appendChild(a);
  }

  /* ================================================================ Screen protection */
  function protection() {
    var m = Q.screen('Screen protection', 'Sell and fit protection products. Paid at the counter.', back('Home', Q.home));
    var bar = el('div', 'kq-actions'); bar.style.marginTop = '0';
    var nb = QM.button('New sale', function () { Q.customerStep(newSale, 'Screen protection'); }); nb.setAttribute('data-qm', 'protection-new');
    bar.appendChild(nb); m.appendChild(bar);
    var card = el('div', 'kq-card'); m.appendChild(card);
    listOrders(card, 'SCREEN_PROTECTION');
  }

  function newSale(c) {
    var m = Q.screen('New sale · ' + c.name, c.phone, back('Screen protection', protection));
    var card = el('div', 'kq-card'); m.appendChild(card);
    var list = el('div', 'ks-grid'); card.appendChild(list);
    var device = QM.input('text', '', 'The customer\u2019s device (optional)');
    card.appendChild(QM.field('Device', device));
    var total = el('div', 'ks-total'); card.appendChild(total);
    var pay = payFields(card, 'protection-pay');
    var msg = el('div', 'kq-msg'); card.appendChild(msg);
    var qty = {}; var items = [];
    function recalc() {
      var t = 0; items.forEach(function (i) { t += i.price * (Number(qty[i.itemId]) || 0); });
      total.textContent = 'Total: ' + money(t);
    }
    QM.call('kiosk.serviceItems', { service: 'SCREEN_PROTECTION' }).then(function (res) {
      items = (res && res.ok && res.items) || [];
      if (!items.length) list.appendChild(el('p', 'soft', 'No protection products are set up yet. The kiosk admin adds them in Services & prices.'));
      items.forEach(function (i) {
        var b = el('div', 'kq-card'); b.style.margin = '0';
        b.appendChild(el('b', null, i.name)); if (i.nameAr) b.appendChild(el('div', 'soft', i.nameAr));
        b.appendChild(el('div', null, money(i.price) + (i.warrantyDays ? ' · warranty ' + i.warrantyDays + ' days' : '')));
        var q = QM.input('number', '0'); q.min = 0; q.setAttribute('data-qm', 'protection-qty');
        q.oninput = function () { qty[i.itemId] = q.value; recalc(); };
        b.appendChild(QM.field('Quantity', q));
        list.appendChild(b);
      });
      recalc();
    });
    var a = el('div', 'kq-actions');
    var go = QM.button('Complete sale', function () {
      var lines = items.filter(function (i) { return Number(qty[i.itemId]) > 0; }).map(function (i) { return { itemId: i.itemId, quantity: Number(qty[i.itemId]) }; });
      if (!pay.check()) return;
      go.disabled = true;
      QM.call('kiosk.createOrder', Object.assign({ service: 'SCREEN_PROTECTION', customerId: c.customerId, device: device.value, lines: lines,
        idempotencyKey: Q.key() }, pay.params())).then(function (res) {
        go.disabled = false;
        if (!res || !res.ok) { Q.message(msg, (res && res.message) || 'The sale could not be completed.'); return; }
        QM.toast(res.message, 'ok'); renderOrder(res.order); printOrder(res.order);
      });
    });
    go.setAttribute('data-qm', 'protection-complete'); a.appendChild(go); card.appendChild(a);
  }

  /* ================================================================ Store */
  var SECTIONS = [['RECEIVED_DEVICES', 'Received devices'], ['SPARE_PARTS', 'Spare parts'], ['PROTECTION', 'Protection and packaging']];
  function store(section) {
    section = section || 'RECEIVED_DEVICES';
    var m = Q.screen('Store', 'This kiosk\u2019s store.', back('Home', Q.home));
    var tabs = el('div', 'ks-tabs');
    SECTIONS.forEach(function (s) {
      var b = QM.button(s[1], function () { store(s[0]); }, 'secondary' + (s[0] === section ? ' on' : ''));
      b.setAttribute('data-qm', 'store-' + s[0].toLowerCase()); tabs.appendChild(b);
    });
    m.appendChild(tabs);
    var card = el('div', 'kq-card'); m.appendChild(card);
    card.appendChild(QM.loadingBlock());
    QM.call('kiosk.stock', { section: section }).then(function (res) {
      QM.clear(card);
      if (!QM.report(res)) return;
      var sc = el('div', 'kq-scroll');
      if (section === 'RECEIVED_DEVICES') {
        if (!res.devices.length) {
          card.appendChild(el('p', 'soft', 'No devices in the store. Devices handed over to Qatar Mobile are listed under Handovers.'));
          var eb = QM.button('Handovers', handoverList, 'secondary'); eb.setAttribute('data-qm', 'store-handovers'); card.appendChild(eb);
          return;
        }
        var dbar = el('div', 'kq-actions'); dbar.style.margin = '0 0 12px';
        var ho = QM.button('Hand over to Qatar Mobile', handover); ho.setAttribute('data-qm', 'store-handover'); dbar.appendChild(ho);
        var dc = QM.button('Stock count (barcode)', function () { deviceCount(res.devices); }, 'secondary'); dc.setAttribute('data-qm', 'store-count');
        dbar.appendChild(dc);
        var hl = QM.button('Handovers', handoverList, 'secondary'); hl.setAttribute('data-qm', 'store-handovers'); dbar.appendChild(hl);
        card.appendChild(dbar);
        card.appendChild(sc);
        sc.appendChild(QM.table([
          { key: 'tradeInId', label: 'Trade-in' }, { key: 'receivedAt', label: 'Received' }, { key: 'device', label: 'Device' },
          { key: 'imei', label: 'IMEI' }, { key: 'statusLabel', label: 'Status' }, { key: 'value', label: 'Value', render: function (d) { return money(d.value); } }
        ], res.devices));
        return;
      }
      var bar = el('div', 'kq-actions'); bar.style.margin = '0 0 12px';
      if (res.canManage) {
        var add = QM.button('New item', function () { editStock(null, section, 'kiosk.saveStockItem', function () { store(section); }); }, 'secondary');
        add.setAttribute('data-qm', 'store-new'); bar.appendChild(add);
      }
      bar.appendChild(QM.button('Movements', function () { moves(section); }, 'secondary'));
      var cnt = QM.button('Stock count (barcode)', function () { stockCount(section, res.items, res.canManage); }, 'secondary'); cnt.setAttribute('data-qm', 'store-count');
      bar.appendChild(cnt);
      card.appendChild(bar);
      if (!res.items.length) { card.appendChild(el('p', 'soft', 'Nothing in this section yet.' + (res.canManage ? ' Add the first item.' : ''))); return; }
      card.appendChild(sc);
      sc.appendChild(QM.table([
        { key: 'name', label: 'Item' }, { key: 'sku', label: 'SKU' },
        { key: 'quantity', label: 'In store', render: function (i) { return el('span', i.low ? 'ks-low' : null, String(i.quantity) + (i.low ? ' · low' : '')); } },
        { key: 'sellPrice', label: 'Price', render: function (i) { return money(i.sellPrice); } },
        { key: 'x', label: '', render: function (i) {
          var d = el('div', 'kq-actions'); d.style.margin = '0';
          var rc = QM.button('Receive', function () { move(i, 'RECEIVED', section); }, 'secondary small'); rc.setAttribute('data-qm', 'store-receive'); d.appendChild(rc);
          if (res.canManage) {
            d.appendChild(QM.button('Correct', function () { move(i, 'ADJUSTMENT', section); }, 'secondary small'));
            if (i.scope === 'KIOSK') d.appendChild(QM.button('Edit', function () { editStock(i, section, 'kiosk.saveStockItem', function () { store(section); }); }, 'secondary small'));
          }
          return d;
        } }
      ], res.items));
    });
  }

  /* ---------- handover to Qatar Mobile (owner request 2026-12-18) ----------
     The staff choose the devices, enter the name of Qatar Mobile's storekeeper and confirm: the devices
     leave the kiosk store and the handover receipt prints for the storekeeper to sign. */
  function handover() {
    var m = Q.screen('Hand over to Qatar Mobile', 'Devices that leave this kiosk with Qatar Mobile\u2019s storekeeper.', back('Store', function () { store('RECEIVED_DEVICES'); }));
    var card = el('div', 'kq-card'); m.appendChild(card);
    card.appendChild(QM.loadingBlock());
    QM.call('kiosk.handovers', {}).then(function (res) {
      QM.clear(card);
      if (!QM.report(res)) return;
      if (!res.devices.length) { card.appendChild(el('p', 'soft', 'No device is ready to hand over. A device is ready once its trade-in is completed and paid out.')); return; }
      var picked = {}; res.devices.forEach(function (d) { picked[d.tradeInId] = true; });
      var status = el('p', 'soft');
      var sc = el('div', 'kq-scroll');
      function total() {
        var n = 0, v = 0; res.devices.forEach(function (d) { if (picked[d.tradeInId]) { n++; v += d.value; } });
        status.textContent = n + ' of ' + res.devices.length + ' devices · ' + money(v); return n;
      }
      sc.appendChild(QM.table([
        { key: 'x', label: '', render: function (d) {
          var c = document.createElement('input'); c.type = 'checkbox'; c.checked = true; c.setAttribute('data-qm', 'handover-pick');
          c.onchange = function () { picked[d.tradeInId] = c.checked; total(); }; return c; } },
        { key: 'tradeInId', label: 'Trade-in' }, { key: 'device', label: 'Device' }, { key: 'imei', label: 'IMEI' },
        { key: 'value', label: 'Value', render: function (d) { return money(d.value); } }
      ], res.devices));
      card.appendChild(sc); card.appendChild(status); total();
      var who = QM.input('text', '', 'Full name'); who.setAttribute('data-qm', 'handover-storekeeper');
      var note = QM.input('text', '', 'Optional'); note.setAttribute('data-qm', 'handover-note');
      card.appendChild(QM.field('Qatar Mobile storekeeper', who)); card.appendChild(QM.field('Note', note));
      var a = el('div', 'kq-actions');
      var go = QM.button('Confirm the handover', function () {
        var ids = res.devices.filter(function (d) { return picked[d.tradeInId]; }).map(function (d) { return d.tradeInId; });
        if (!ids.length) { QM.toast('Choose the devices to hand over.', 'danger'); return; }
        if (who.value.trim().length < 2) { QM.toast('Enter the storekeeper\u2019s name.', 'danger'); who.focus(); return; }
        QM.modal({ title: 'Confirm the handover', body: el('p', null, ids.length + ' device' + (ids.length === 1 ? '' : 's') + ' leave this kiosk with ' + who.value.trim() +
          ' (Qatar Mobile). They are removed from the kiosk store.'), confirmLabel: 'Confirm' }).then(function (ok) {
          if (!ok) return;
          QM.call('kiosk.handover', { tradeInIds: ids, storekeeper: who.value.trim(), note: note.value.trim() }).then(function (r) {
            if (!QM.report(r)) return;
            store('RECEIVED_DEVICES'); printHandover(r.handover);
          });
        });
      });
      go.setAttribute('data-qm', 'handover-confirm'); a.appendChild(go); card.appendChild(a);
    });
  }

  function handoverList() {
    var m = Q.screen('Handovers to Qatar Mobile', null, back('Store', function () { store('RECEIVED_DEVICES'); }));
    var card = el('div', 'kq-card'); m.appendChild(card);
    QM.call('kiosk.handovers', {}).then(function (res) {
      if (!QM.report(res)) return;
      if (!res.handovers.length) { card.appendChild(el('p', 'soft', 'No handovers yet.')); return; }
      var sc = el('div', 'kq-scroll'); card.appendChild(sc);
      sc.appendChild(QM.table([
        { key: 'handoverId', label: 'Reference' }, { key: 'at', label: 'Date' }, { key: 'devices', label: 'Devices' },
        { key: 'storekeeper', label: 'Storekeeper' }, { key: 'value', label: 'Value', render: function (h) { return money(h.value); } },
        { key: 'x', label: '', render: function (h) {
          var b = QM.button('Receipt', function () { QM.call('kiosk.handoverDoc', { handoverId: h.handoverId }).then(function (r) { if (QM.report(r)) printHandover(r.handover); }); }, 'secondary small');
          b.setAttribute('data-qm', 'handover-reprint'); return b; } }
      ], res.handovers));
    });
  }

  function printHandover(h) {
    if (typeof window.qrcode !== 'function' && !printHandover.loading) {
      printHandover.loading = true;
      var sc = document.createElement('script'); sc.src = '/vendor/qrcode-generator-1.4.4.min.js';
      sc.onload = sc.onerror = function () { printHandover.loading = false; printHandover(h); };
      document.head.appendChild(sc); return;
    }
    var qr = orderQr(h.handoverId);
    var rows = (h.lines || []).map(function (l, i) {
      return '<tr><td class="n">' + (i + 1) + '</td><td>' + esc(l.tradeInId) + '</td><td>' + esc(l.device) + '</td><td class="mono">' + esc(l.imei) + '</td><td>' + esc(l.grade) +
        '</td><td class="n">' + esc(QM.money(l.value)) + '</td></tr>';
    }).join('');
    var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(h.handoverId) + '</title><style>' +
      'body{font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1F2024;margin:28px;font-size:13px}h1{font-size:19px;margin:0 0 4px;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif}' +
      '.top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #16BCDC;padding-bottom:12px;margin-bottom:14px}' +
      '.brand{font-weight:800;font-size:18px;color:#0E7C93}.ref{text-align:end;font-family:monospace;font-size:14px}' +
      'table{width:100%;border-collapse:collapse;margin:8px 0 14px}th,td{padding:6px 4px;border-bottom:1px solid #E2E8F0;text-align:start;vertical-align:top}' +
      '.kv th{width:34%;color:#56606B;font-weight:600}.lines th{background:#1F2024;color:#fff}.n{text-align:end;white-space:nowrap}.mono{font-family:monospace}' +
      '.tot td{font-weight:800;font-size:15px;border-bottom:0}.box{border:1px solid #E2E8F0;border-radius:8px;padding:10px;margin:10px 0}' +
      '.sig{display:flex;gap:40px;margin-top:46px}.sig div{flex:1;border-top:1px solid #999;padding-top:6px;color:#56606B}' +
      '.qr{display:flex;align-items:center;gap:12px;margin-top:20px}.qr svg{width:28mm;height:28mm}.qr small{font-family:monospace}' +
      '</style></head><body><div class="top"><div><div class="brand">Qatar Mobile · قطر موبايل</div><div>' + esc([h.vendorName, h.branchName].filter(Boolean).join(' – ')) +
      '</div></div><div class="ref"><h1>Stock handover receipt · إيصال تسليم مخزون</h1>' + esc(h.handoverId) + '<br>' + esc(h.at) + '</div></div>' +
      '<table class="kv"><tr><th>From · من</th><td>' + esc([h.vendorName, h.branchName].filter(Boolean).join(' – ')) + ' kiosk</td></tr>' +
      '<tr><th>Handed over by · سلّمه</th><td>' + esc(h.handedOverBy) + '</td></tr><tr><th>Received by · استلمه</th><td>' + esc(h.storekeeper) + ' (Qatar Mobile storekeeper · أمين مخزن قطر موبايل)</td></tr>' +
      '<tr><th>Devices · عدد الأجهزة</th><td>' + esc((h.lines || []).length) + '</td></tr></table>' +
      '<table class="lines"><thead><tr><th class="n">#</th><th>Trade-in</th><th>Device · الجهاز</th><th>IMEI</th><th>Grade</th><th class="n">Value</th></tr></thead><tbody>' + rows +
      '</tbody><tfoot><tr class="tot"><td colspan="5">Total · الإجمالي</td><td class="n">' + esc(QM.money(h.total)) + ' ' + esc(h.currency || CUR) + '</td></tr></tfoot></table>' +
      '<div class="box">Qatar Mobile\u2019s storekeeper has received the devices listed above in the condition recorded at inspection.<div dir="rtl" lang="ar">استلم أمين مخزن قطر موبايل الأجهزة المذكورة أعلاه بالحالة المسجلة عند الفحص.</div></div>' +
      '<div class="sig"><div>Kiosk staff · موظف الكشك<br>' + esc(h.handedOverBy) + '</div><div>Qatar Mobile storekeeper · أمين المخزن<br>' + esc(h.storekeeper) + '</div></div>' +
      (qr ? '<div class="qr" data-qm="handover-qr">' + qr + '<div>Reference · المرجع<br><small>' + esc(h.handoverId) + '</small></div></div>' : '') + '</body></html>';
    showPrint(html, 'kiosk-print-handover');
  }

  /* ---------- barcode stock count (owner request 2026-12-18) ----------
     A USB / Bluetooth scanner types the code and Enter into the scan box; on a phone or tablet the camera
     button reads it. Each scan adds one to that item. */
  function scanBox(onCode) {
    var row = el('div', 'kq-actions'); row.style.margin = '0 0 12px';
    var inp = QM.input('text', '', 'Scan or type the barcode, then Enter'); inp.setAttribute('data-qm', 'count-scan'); inp.setAttribute('autocomplete', 'off');
    inp.style.flex = '1'; inp.style.minWidth = '220px';
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); var v = inp.value.trim(); inp.value = ''; if (v) onCode(v); } });
    row.appendChild(inp);
    var add = QM.button('Add', function () { var v = inp.value.trim(); inp.value = ''; if (v) onCode(v); inp.focus(); }, 'secondary'); add.setAttribute('data-qm', 'count-add'); row.appendChild(add);
    if (window.QMImei && window.QMImei.scan) {
      // The camera stays open scan after scan until Cancel (owner request 2026-12-18).
      var cam = function () {
        window.QMImei.scan({ raw: true }).then(function (v) { if (v && v[0]) onCode(v[0]); setTimeout(cam, 700); },
          function (e) { if (e && e.code !== 'CANCELLED') QM.toast(e.message, 'danger'); });
      };
      var cb = QM.button('Scan with camera', cam); cb.setAttribute('data-qm', 'count-camera'); row.insertBefore(cb, row.firstChild);
    }
    setTimeout(function () { try { inp.focus(); } catch (e) { /* not on screen */ } }, 50);
    return row;
  }
  function beep(ok) {
    try { var a = new (window.AudioContext || window.webkitAudioContext)(); var o = a.createOscillator(); o.frequency.value = ok ? 880 : 220; o.connect(a.destination); o.start(); o.stop(a.currentTime + 0.12); } catch (e) { /* no sound */ }
  }

  function stockCount(section, items, canManage) {
    var m = Q.screen('Stock count', 'Scan every item in this section. Items not scanned count as 0.', back('Store', function () { store(section); }));
    var counted = {}; var unknown = [];
    var card = el('div', 'kq-card'); m.appendChild(card);
    var status = el('p', 'soft');
    card.appendChild(scanBox(function (code) {
      var c = code.toLowerCase();
      var it = items.filter(function (i) { return i.sku && i.sku.toLowerCase() === c; })[0];
      if (!it) { unknown.push(code); beep(false); QM.toast('Unknown barcode: ' + code, 'danger'); draw(); return; }
      counted[it.stockItemId] = (counted[it.stockItemId] || 0) + 1; beep(true); draw();
    }));
    card.appendChild(status);
    var sc = el('div', 'kq-scroll'); card.appendChild(sc);
    var acts = el('div', 'kq-actions'); card.appendChild(acts);
    function setQty(i) {
      var q = QM.input('number', String(counted[i.stockItemId] || 0)); q.setAttribute('data-qm', 'count-qty');
      QM.modal({ title: i.name, body: QM.field('Counted', q), confirmLabel: 'Save', collect: function () { var n = Number(q.value); if (!Number.isInteger(n) || n < 0) { QM.toast('A whole number, 0 or more.', 'danger'); return false; } return n; } })
        .then(function (n) { if (n === false || n === null || n === undefined) return; counted[i.stockItemId] = n; draw(); });
    }
    function draw() {
      QM.clear(sc);
      var rows = items.map(function (i) { var n = counted[i.stockItemId] || 0; return { i: i, n: n, d: n - i.quantity }; });
      var diff = rows.filter(function (r) { return r.d !== 0; }).length;
      status.textContent = Object.keys(counted).length + ' of ' + items.length + ' items scanned · ' + diff + ' difference' + (diff === 1 ? '' : 's') +
        (unknown.length ? ' · ' + unknown.length + ' unknown barcode' + (unknown.length === 1 ? '' : 's') : '');
      sc.appendChild(QM.table([
        { key: 'name', label: 'Item', render: function (r) { return r.i.name; } }, { key: 'sku', label: 'Barcode', render: function (r) { return r.i.sku || '—'; } },
        { key: 'q', label: 'In store', render: function (r) { return String(r.i.quantity); } },
        { key: 'n', label: 'Counted', render: function (r) { var b = QM.button(String(r.n), function () { setQty(r.i); }, 'secondary small'); b.setAttribute('data-qm', 'count-edit'); return b; } },
        { key: 'd', label: 'Difference', render: function (r) { return el('span', r.d ? 'ks-low' : null, r.d > 0 ? '+' + r.d : String(r.d)); } }
      ], rows));
    }
    draw();
    if (canManage) {
      var ap = QM.button('Apply the count', function () {
        var counts = items.map(function (i) { return { stockItemId: i.stockItemId, counted: counted[i.stockItemId] || 0 }; });
        QM.call('kiosk.stockCount', { section: section, counts: counts, apply: false }).then(function (pre) {
          if (!QM.report(pre)) return;
          if (!pre.differences) { QM.toast('The count matches the store. Nothing to correct.', 'ok'); return; }
          var note = QM.input('text', '', 'Note (optional)');
          var body = el('div'); body.appendChild(el('p', null, pre.differences + ' item' + (pre.differences === 1 ? '' : 's') + ' will be corrected to the counted quantity.')); body.appendChild(QM.field('Note', note));
          QM.modal({ title: 'Apply the stock count', body: body, confirmLabel: 'Apply', collect: function () { return { note: note.value.trim() }; } }).then(function (x) {
            if (!x) return;
            QM.call('kiosk.stockCount', { section: section, counts: counts, apply: true, note: x.note }).then(function (r) { if (QM.report(r)) store(section); });
          });
        });
      });
      ap.setAttribute('data-qm', 'count-apply'); acts.appendChild(ap);
    } else acts.appendChild(el('p', 'soft', 'The kiosk admin applies the count.'));
  }

  // Received devices: scan each device's IMEI (or the trade-in reference) to confirm it is on the shelf.
  function deviceCount(devices) {
    var m = Q.screen('Stock count · received devices', 'Scan the IMEI of every device on the shelf.', back('Store', function () { store('RECEIVED_DEVICES'); }));
    var seen = {}; var unknown = [];
    var card = el('div', 'kq-card'); m.appendChild(card);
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
      sc.appendChild(QM.table([
        { key: 'tradeInId', label: 'Trade-in' }, { key: 'device', label: 'Device' }, { key: 'imei', label: 'IMEI' },
        { key: 's', label: 'Count', render: function (d) { return el('span', seen[d.tradeInId] ? null : 'ks-low', seen[d.tradeInId] ? '✓ Found' : 'Missing'); } }
      ], devices));
    }
    draw();
  }

  function move(i, reason, section) {
    var body = el('div');
    var q = QM.input('number', '', reason === 'RECEIVED' ? 'How many arrived' : 'e.g. -2 or 3'); q.setAttribute('data-qm', 'store-qty');
    var note = QM.input('text', '', reason === 'RECEIVED' ? 'Supplier / delivery note (optional)' : 'Reason');
    body.appendChild(el('p', null, i.name + ': ' + i.quantity + ' in the store.'));
    body.appendChild(QM.field(reason === 'RECEIVED' ? 'Quantity received' : 'Change (+ or −)', q)); body.appendChild(QM.field('Note', note));
    QM.modal({ title: reason === 'RECEIVED' ? 'Receive stock' : 'Correct the count', body: body, confirmLabel: 'Save', collect: function () {
      if (!q.value.trim()) { QM.toast('Enter the quantity.', 'danger'); return false; } return { quantity: Number(q.value), note: note.value.trim() };
    } }).then(function (x) {
      if (!x) return;
      QM.call('kiosk.moveStock', { stockItemId: i.stockItemId, quantity: x.quantity, reason: reason, note: x.note }).then(function (r) { if (QM.report(r)) store(section); });
    });
  }

  function moves(section) {
    var m = Q.screen('Store movements', null, back('Store', function () { store(section); }));
    var card = el('div', 'kq-card'); m.appendChild(card);
    QM.call('kiosk.stockMoves', {}).then(function (res) {
      if (!QM.report(res)) return;
      if (!res.moves.length) { card.appendChild(el('p', 'soft', 'No movements yet.')); return; }
      var sc = el('div', 'kq-scroll'); card.appendChild(sc);
      sc.appendChild(QM.table([
        { key: 'at', label: 'When' }, { key: 'name', label: 'Item' }, { key: 'change', label: 'Change', render: function (x) { return (x.change > 0 ? '+' : '') + x.change; } },
        { key: 'quantityAfter', label: 'After' }, { key: 'reason', label: 'Why' }, { key: 'orderId', label: 'Order' }, { key: 'note', label: 'Note' }, { key: 'by', label: 'By' }
      ], res.moves));
    });
  }

  /* ================================================================ Services & prices (configurable) */
  function editStock(i, section, action, done, branches) {
    var body = el('div');
    var name = QM.input('text', i ? i.name : '', 'Name'); name.setAttribute('data-qm', 'stock-name');
    var sku = QM.input('text', i ? i.sku : '', 'Optional');
    var sell = QM.input('number', i ? String(i.sellPrice) : '', 'Selling price'); sell.setAttribute('data-qm', 'stock-price');
    var cost = QM.input('number', i && i.unitCost !== null ? String(i.unitCost) : '', 'Optional');
    var low = QM.input('number', i ? String(i.lowStockLevel) : '0');
    var sec = QM.select([{ value: 'SPARE_PARTS', label: 'Spare parts' }, { value: 'PROTECTION', label: 'Protection and packaging' }], i ? i.section : section || 'SPARE_PARTS');
    if (!i) body.appendChild(QM.field('Section', sec));
    body.appendChild(QM.field('Name', name)); body.appendChild(QM.field('Barcode / SKU', sku));
    body.appendChild(QM.field('Selling price (' + CUR + ')', sell)); body.appendChild(QM.field('Cost (' + CUR + ')', cost));
    body.appendChild(QM.field('Warn when stock is at or below', low));
    var scope = null;
    if (branches) {
      scope = QM.select([{ value: '', label: 'Every kiosk' }].concat(branches.map(function (b) { return { value: b.branchId, label: b.name }; })), i ? i.branchId : '');
      body.appendChild(QM.field('Applies to', scope));
    }
    var active = QM.select([{ value: 'true', label: 'Active' }, { value: 'false', label: 'Not used any more' }], i && !i.active ? 'false' : 'true');
    if (i) body.appendChild(QM.field('Status', active));
    QM.modal({ title: i ? 'Edit store item' : 'New store item', body: body, confirmLabel: 'Save', collect: function () {
      if (name.value.trim().length < 2) { QM.toast('Give the item a name.', 'danger'); return false; }
      var x = { name: name.value.trim(), sku: sku.value.trim(), sellPrice: sell.value.trim() || '0', unitCost: cost.value.trim(), lowStockLevel: low.value.trim() || '0', active: active.value === 'true' };
      if (i) x.stockItemId = i.stockItemId; else x.section = sec.value;
      if (scope) x.branchId = scope.value;
      return x;
    } }).then(function (x) { if (x) QM.call(action, x).then(function (r) { if (QM.report(r)) done(); }); });
  }

  function editItem(i, action, done, stockItems, branches) {
    var body = el('div');
    var svc = QM.select([{ value: 'SCREEN_PROTECTION', label: 'Screen protection product' }, { value: 'REPAIR', label: 'Repair (labour template)' }], i ? i.service : 'SCREEN_PROTECTION');
    var name = QM.input('text', i ? i.name : '', 'Name'); name.setAttribute('data-qm', 'item-name');
    var nameAr = QM.input('text', i ? i.nameAr : '', 'الاسم بالعربي (اختياري)');
    var price = QM.input('number', i ? String(i.price) : '', 'Price'); price.setAttribute('data-qm', 'item-price');
    var editable = QM.select([{ value: 'false', label: 'Fixed price' }, { value: 'true', label: 'Staff set the price at the counter' }], i && i.priceEditable ? 'true' : 'false');
    var warranty = QM.input('number', i && i.warrantyDays !== null && i.warrantyDays !== undefined ? String(i.warrantyDays) : '', 'Days (optional)');
    var stockSel = QM.select([{ value: '', label: 'Does not use the store' }].concat((stockItems || []).map(function (s) { return { value: s.stockItemId, label: s.name + ' (' + (s.section === 'SPARE_PARTS' ? 'spare part' : 'protection') + ')' }; })), i ? i.stockItemId : '');
    stockSel.setAttribute('data-qm', 'item-stock');
    if (!i) body.appendChild(QM.field('Service', svc));
    body.appendChild(QM.field('Name', name)); body.appendChild(QM.field('Arabic name', nameAr));
    body.appendChild(QM.field('Price (' + CUR + ')', price)); body.appendChild(QM.field('Pricing', editable));
    body.appendChild(QM.field('Warranty', warranty)); body.appendChild(QM.field('Takes from the store', stockSel, 'Each one sold takes one of this item out of the kiosk\u2019s store.'));
    var scope = null;
    if (branches) {
      scope = QM.select([{ value: '', label: 'Every kiosk' }].concat(branches.map(function (b) { return { value: b.branchId, label: b.name }; })), i ? i.branchId : '');
      body.appendChild(QM.field('Applies to', scope));
    }
    var active = QM.select([{ value: 'true', label: 'Offered' }, { value: 'false', label: 'Not offered' }], i && !i.active ? 'false' : 'true');
    if (i) body.appendChild(QM.field('Status', active));
    QM.modal({ title: i ? 'Edit item' : 'New item', body: body, confirmLabel: 'Save', collect: function () {
      if (name.value.trim().length < 2) { QM.toast('Give the item a name.', 'danger'); return false; }
      var x = { name: name.value.trim(), nameAr: nameAr.value.trim(), price: price.value.trim() || '0', priceEditable: editable.value === 'true',
        warrantyDays: warranty.value.trim(), stockItemId: stockSel.value, active: active.value === 'true' };
      if (i) x.itemId = i.itemId; else x.service = svc.value;
      if (scope) x.branchId = scope.value;
      return x;
    } }).then(function (x) { if (x) QM.call(action, x).then(function (r) { if (QM.report(r)) done(); }); });
  }

  function itemsTable(items, onEdit) {
    return QM.table([
      { key: 'service', label: 'Service', render: function (i) { return i.service === 'REPAIR' ? 'Repair' : 'Screen protection'; } },
      { key: 'name', label: 'Item' }, { key: 'price', label: 'Price', render: function (i) { return money(i.price) + (i.priceEditable ? ' (set at counter)' : ''); } },
      { key: 'stockName', label: 'Store item' }, { key: 'scope', label: 'Applies to', render: function (i) { return i.scope === 'ALL' ? 'Every kiosk' : (i.branchName || 'This kiosk'); } },
      { key: 'active', label: 'Status', render: function (i) { return i.active ? 'Offered' : 'Not offered'; } },
      { key: 'x', label: '', render: function (i) { return onEdit(i) || ''; } }
    ], items);
  }

  function catalogue() {
    var m = Q.screen('Services & prices', 'What this kiosk offers. Items set by Qatar Mobile for every kiosk are shown; you change this kiosk\u2019s own.', back('Home', Q.home));
    var bar = el('div', 'kq-actions'); bar.style.marginTop = '0'; m.appendChild(bar);
    var card = el('div', 'kq-card'); m.appendChild(card);
    Promise.all([QM.call('kiosk.serviceItems', { includeInactive: true }), QM.call('kiosk.stock', { section: 'SPARE_PARTS' }), QM.call('kiosk.stock', { section: 'PROTECTION' })]).then(function (rs) {
      if (!QM.report(rs[0])) return;
      var stockItems = [].concat((rs[1] && rs[1].items) || [], (rs[2] && rs[2].items) || []);
      var add = QM.button('New item', function () { editItem(null, 'kiosk.saveServiceItem', catalogue, stockItems); }); add.setAttribute('data-qm', 'catalogue-new');
      bar.appendChild(add);
      if (!rs[0].items.length) { card.appendChild(el('p', 'soft', 'No items yet.')); return; }
      var sc = el('div', 'kq-scroll'); card.appendChild(sc);
      sc.appendChild(itemsTable(rs[0].items, function (i) {
        if (i.scope !== 'KIOSK') return el('span', 'soft', 'Set by Qatar Mobile');
        return QM.button('Edit', function () { editItem(i, 'kiosk.saveServiceItem', catalogue, stockItems); }, 'secondary small');
      }));
    });
  }

  window.QMKioskServices = { repairs: repairs, protection: protection, store: store, catalogue: catalogue, printOrder: printOrder, showPrint: showPrint };

  /* ================================================================ platform admin: Admin › Kiosk services */
  if (typeof window.buildFrame === 'function') {
    var frame = window.buildFrame;
    window.buildFrame = function (config) {
      var r = QM.state && QM.state.me && QM.state.me.role;
      if (config && config.nav && (r === 'SUPER_ADMIN' || r === 'QM_ADMIN') && config.nav.some(function (n) { return n.page === 'a-home'; }) &&
          !config.nav.some(function (n) { return n.page === 'a-kiosk'; })) {
        var nav = config.nav.slice(); var at = -1;
        nav.forEach(function (n, i) { if (n.page === 'a-commission') at = i; });
        nav.splice(at > -1 ? at + 1 : nav.length, 0, { page: 'a-kiosk', label: 'Kiosk services', icon: '⚙' });
        var c = {}; for (var k in config) if (Object.prototype.hasOwnProperty.call(config, k)) c[k] = config[k];
        c.nav = nav; config = c;
      }
      return frame.call(this, config);
    };
  }
  QM.route('a-kiosk', function () {
    var wrap = el('div');
    wrap.appendChild(el('p', 'soft', 'The kiosks\u2019 repairs, screen-protection products and store items. An item for "Every kiosk" is offered at all kiosks; a kiosk admin adds their own kiosk\u2019s items.'));
    var bar = el('div', 'kq-actions'); wrap.appendChild(bar);
    var h1 = el('h3', null, 'Services & prices'); wrap.appendChild(h1);
    var t1 = el('div'); wrap.appendChild(t1);
    var h2 = el('h3', null, 'Store items'); wrap.appendChild(h2);
    var t2 = el('div'); wrap.appendChild(t2);
    function load() {
      QM.clear(t1); QM.clear(t2); QM.clear(bar);
      Promise.all([QM.call('admin.kioskServiceItems', {}), QM.call('admin.kioskStockItems', {})]).then(function (rs) {
        if (!QM.report(rs[0]) || !QM.report(rs[1])) return;
        var branches = rs[0].branches || []; var stockItems = rs[1].items || [];
        bar.appendChild(QM.button('New service item', function () { editItem(null, 'admin.saveKioskServiceItem', load, stockItems, branches); }));
        bar.appendChild(QM.button('New store item', function () { editStock(null, 'SPARE_PARTS', 'admin.saveKioskStockItem', load, branches); }, 'secondary'));
        t1.appendChild(rs[0].items.length ? itemsTable(rs[0].items, function (i) {
          return QM.button('Edit', function () { editItem(i, 'admin.saveKioskServiceItem', load, stockItems, branches); }, 'secondary small');
        }) : el('p', 'soft', 'No items yet.'));
        t2.appendChild(stockItems.length ? QM.table([
          { key: 'section', label: 'Section', render: function (i) { return i.sectionLabel; } }, { key: 'name', label: 'Item' }, { key: 'sku', label: 'SKU' },
          { key: 'sellPrice', label: 'Price', render: function (i) { return money(i.sellPrice); } },
          { key: 'quantity', label: 'In all stores' }, { key: 'scope', label: 'Applies to', render: function (i) { return i.scope === 'ALL' ? 'Every kiosk' : i.branchName; } },
          { key: 'x', label: '', render: function (i) { return QM.button('Edit', function () { editStock(i, i.section, 'admin.saveKioskStockItem', load, branches); }, 'secondary small'); } }
        ], stockItems) : el('p', 'soft', 'No store items yet.'));
      });
    }
    load();
    return wrap;
  });
})();
