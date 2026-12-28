/*
 * qm-payout.js — vendor payout methods, actionable customer notifications, orders management, reports,
 * payout issues, voucher redemption and user management (approved business update 2026-12-05).
 * Added to the unchanged 3.1 portals like qm-workflow.js; every rule is enforced by the API.
 *
 *   Customer     chooses an enabled payout method when accepting; confirms receipt / reports "not received"
 *                inside the notification itself; views, prints and downloads a Qatar Mobile voucher
 *   Vendor       Orders (search, filters, bulk print/export), issue the payout by method, Payout issues,
 *                Reports, Redeem voucher (vendors that issue QM vouchers)
 *   Admin        the same, plus Payout methods (Super Admin) and User management (Super Admin)
 *   Accountant   Orders and Reports (read-only)
 *   Technician   Awaiting customer (payout issued, not yet confirmed)
 *   Anyone       ?verify=<token> opens the public QR verification page (no sign-in, no customer data)
 */
(function () {
  'use strict';

  /* ================================================================ public QR verification (no sign-in) */

  var verifyToken = (function () { var m = /[?&]verify=([A-Za-z0-9_-]{20,64})/.exec(location.search); return m ? m[1] : ''; })();
  if (verifyToken) {
    var showVerify = function () {
      var api = (window.QM_TRANSPORT && window.QM_TRANSPORT.apiBase) || '';
      var root = document.createElement('div');
      root.id = 'qm-verify';
      root.innerHTML = '<div class="qmv-box"><div class="qmv-logo"></div><div class="qmv-body"><p>Checking…</p></div></div>';
      document.body.innerHTML = '';
      document.body.appendChild(root);
      var css = document.createElement('style');
      css.textContent = '#qm-verify{min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F5F7F9;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Tahoma,Arial,sans-serif;color:#1F2024;padding:1rem}' +
        '.qmv-box{background:#fff;border:1px solid #E2E8F0;border-radius:14px;max-width:420px;width:100%;padding:1.6rem;text-align:center}' +
        '.qmv-logo{height:56px;background:var(--qm-logo) center/contain no-repeat;margin:0 auto 1rem}' +
        '.qmv-state{display:inline-block;padding:.35rem .9rem;border-radius:99px;font-weight:700;margin:.6rem 0}' +
        '.qmv-state.ok{background:#E8F5EE;color:#1E7A47}.qmv-state.bad{background:#FCEAE9;color:#B3261E}.qmv-state.info{background:#E4F7FC;color:#0E7C93}' +
        '.qmv-num{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:1.15rem;font-weight:700;letter-spacing:.08em}' +
        '.qmv-amt{font-size:2rem;font-weight:800;margin:.2rem 0}.qmv-kv{display:flex;justify-content:space-between;border-top:1px solid #E2E8F0;padding:.45rem 0;font-size:.92rem}' +
        '.qmv-kv span:first-child{color:#4A5568}.qmv-note{color:#4A5568;font-size:.85rem;margin-top:.8rem}.qmv-btn{display:inline-block;margin-top:1rem;background:#16BCDC;color:#fff;border-radius:8px;padding:.6rem 1rem;text-decoration:none;font-weight:600}';
      document.head.appendChild(css);
      var body = root.querySelector('.qmv-body');
      fetch(api + '/v1/public/verify?t=' + encodeURIComponent(verifyToken), { credentials: 'omit' }).then(function (r) { return r.json(); }).then(function (res) {
        var esc = function (s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };
        if (!res || !res.ok) { body.innerHTML = '<p class="qmv-state bad">' + esc((res && res.message) || 'This code is not valid.') + '</p>'; return; }
        var kind = res.state === 'VALID' || (res.kind === 'ORDER' && res.valid) ? 'ok' : res.state === 'REDEEMED' ? 'info' : 'bad';
        var html = '<div style="color:#4A5568">' + (res.kind === 'VOUCHER' ? 'Qatar Mobile voucher' : 'Trade-in order') + '</div>' +
          '<div class="qmv-num">' + esc(res.number) + '</div><div class="qmv-state ' + kind + '">' + esc(res.stateLabel) + '</div>';
        if (res.kind === 'VOUCHER') {
          html += '<div class="qmv-amt">' + esc(res.currency) + ' ' + Number(res.amount).toLocaleString('en-US', { minimumFractionDigits: 2 }) + '</div>' +
            '<div class="qmv-kv"><span>Issued by</span><span>' + esc(res.vendor) + '</span></div><div class="qmv-kv"><span>Issued</span><span>' + esc(res.issuedDate) + '</span></div>' +
            '<div class="qmv-kv"><span>Valid until</span><span>' + esc(res.expiresDate || 'No expiry') + '</span></div>' + (res.redeemedDate ? '<div class="qmv-kv"><span>Redeemed</span><span>' + esc(res.redeemedDate) + '</span></div>' : '') +
            '<a class="qmv-btn" href="/?page=v-redeem&t=' + encodeURIComponent(verifyToken) + '">Staff: sign in to redeem</a>';
        } else {
          html += '<div class="qmv-kv"><span>Vendor</span><span>' + esc(res.vendor) + '</span></div><div class="qmv-kv"><span>Branch</span><span>' + esc(res.branch) + '</span></div>' +
            '<div class="qmv-kv"><span>Device</span><span>' + esc(res.device) + '</span></div><div class="qmv-kv"><span>Created</span><span>' + esc(res.createdDate) + '</span></div>' +
            '<a class="qmv-btn" href="/?page=v-orders&q=' + encodeURIComponent(res.number) + '">Staff: open the order</a>';
        }
        html += '<p class="qmv-note">' + esc(res.note || '') + '</p>';
        body.innerHTML = html;
      }).catch(function () { body.innerHTML = '<p class="qmv-state bad">Could not reach the server. Try again.</p>'; });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showVerify); else setTimeout(showVerify, 0);
    return;
  }

  if (!window.QM || typeof QM.route !== 'function' || typeof window.buildFrame !== 'function') return;

  /* ================================================================ helpers */

  var METHOD_LABEL = { QM_VOUCHER: 'Qatar Mobile digital voucher', CASH: 'Cash payment', CARREFOUR_CLUB_CREDIT: 'Carrefour MY CLUB credit', EXTERNAL_VOUCHER: 'Carrefour voucher', PARTNER_VOUCHER: 'Partner voucher' };
  var ACK_KIND = { PENDING: 'warn', CONFIRMED: 'ok', NOT_RECEIVED: 'danger', NOT_REQUIRED: 'info' };
  function key() { var b = new Uint8Array(16); (window.crypto || window.msCrypto).getRandomValues(b); var h = ''; for (var i = 0; i < b.length; i++) h += ('0' + b[i].toString(16)).slice(-2); return 'qmp-' + h; }
  function el(t, c, x) { return QM.el(t, c, x); }
  function txt(s) { return document.createTextNode(s == null ? '' : String(s)); }

  /* A compact menu button (Print, Export, More). The list opens in a fixed layer on <body>, so the
     scrolling table never clips it; Escape, a click elsewhere, scrolling or resizing closes it, and
     the arrow keys move between items. */
  var openMenu = null;
  function closeMenu() {
    if (!openMenu) return;
    var m = openMenu; openMenu = null;
    if (m.layer.parentNode) m.layer.parentNode.removeChild(m.layer);
    m.btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onMenuDoc, true);
    document.removeEventListener('keydown', onMenuKey, true);
    window.removeEventListener('resize', closeMenu);
    window.removeEventListener('scroll', closeMenu, true);
  }
  function onMenuDoc(e) { if (openMenu && !openMenu.layer.contains(e.target) && !openMenu.btn.contains(e.target)) closeMenu(); }
  function onMenuKey(e) {
    if (!openMenu) return;
    if (e.key === 'Escape') { var b = openMenu.btn; closeMenu(); b.focus(); e.preventDefault(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    var items = [].slice.call(openMenu.layer.querySelectorAll('button'));
    var i = items.indexOf(document.activeElement);
    i = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[i].focus(); e.preventDefault();
  }
  function menuButton(label, items, o) {
    o = o || {};
    var btn = QM.button(label, null, 'small secondary qmp-menubtn' + (o.cls ? ' ' + o.cls : ''));
    btn.type = 'button';
    btn.setAttribute('aria-haspopup', 'menu'); btn.setAttribute('aria-expanded', 'false');
    if (o.aria) btn.setAttribute('aria-label', o.aria);
    if (o.dq) btn.setAttribute('data-qm', o.dq);
    btn.onclick = function (e) {
      e.stopPropagation();
      var mine = openMenu && openMenu.btn === btn;
      closeMenu();
      if (mine) return;
      var layer = el('div', 'qmp-menu'); layer.setAttribute('role', 'menu');
      items.filter(Boolean).forEach(function (it) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'qmp-menuitem'; b.setAttribute('role', 'menuitem'); b.textContent = it.label;
        if (it.dq) b.setAttribute('data-qm', it.dq);
        b.onclick = function () { closeMenu(); it.run(); };
        layer.appendChild(b);
      });
      document.body.appendChild(layer);
      var r = btn.getBoundingClientRect(), w = layer.offsetWidth, h = layer.offsetHeight;
      var left = Math.min(Math.max(8, o.alignEnd ? r.right - w : r.left), window.innerWidth - w - 8);
      var top = (r.bottom + 6 + h > window.innerHeight - 8) ? Math.max(8, r.top - 6 - h) : r.bottom + 6;
      layer.style.left = Math.round(left) + 'px'; layer.style.top = Math.round(top) + 'px';
      openMenu = { btn: btn, layer: layer }; btn.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', onMenuDoc, true);
      document.addEventListener('keydown', onMenuKey, true);
      window.addEventListener('resize', closeMenu);
      window.addEventListener('scroll', closeMenu, true);
      var first = layer.querySelector('button'); if (first) first.focus();
    };
    return btn;
  }
  function pill(text, kind) { return el('span', 'pill ' + (kind || 'info'), text); }
  function small(label, fn, cls) { var b = QM.button(label, fn, 'small ' + (cls || 'secondary')); return b; }
  function row(children, cls) { var d = el('div', 'qmp-row' + (cls ? ' ' + cls : '')); children.forEach(function (c) { if (c) d.appendChild(c); }); return d; }
  function notice(text, kind) { var n = el('div', 'notice' + (kind ? ' ' + kind : '')); n.appendChild(txt(text)); return n; }
  function me() { return QM.state.me || {}; }
  function role() { return me().role || ''; }
  function isPlatform() { return !!me().isPlatform; }
  function money(n, c) { return QM.moneyCcy(n, c || 'QAR'); }
  function select(opts, value) { var s = QM.select(opts.map(function (o) { return typeof o === 'string' ? { value: o, label: o } : o; }), value); return s; }
  function download(res) {
    if (!res || !res.ok) return QM.report(res);
    var bin = atob(res.base64); var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var url = URL.createObjectURL(new Blob([bytes], { type: res.mimeType }));
    var a = document.createElement('a'); a.href = url; a.download = res.fileName; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 2000);
    QM.toast(res.fileName + ' downloaded (' + res.rows + ' rows).', 'ok');
  }
  function docTitle(d) {
    return d.type === 'QM_VOUCHER' ? 'Voucher ' + d.number : d.type === 'CASH_RECEIPT' ? 'Cash receipt ' + d.number : d.type === 'EXTERNAL_CONFIRMATION' ? 'Issuance confirmation ' + d.number :
      d.type === 'EVALUATION' ? 'Evaluation report ' + d.tradeInId : d.type === 'SETTLEMENT' ? (d.title || 'Settlement statement') + ' ' + d.reference : 'Trade-in order ' + d.tradeInId;
  }
  function openDoc(action, params, opts) {
    return QM.call(action, params).then(function (res) {
      if (!QM.report(res)) return;
      var d = res.document;
      var name = (docTitle(d).replace(/[^A-Za-z0-9-]+/g, '-') + '.pdf').replace(/-+/g, '-');
      return window.QMDocs.open([d], Object.assign({ title: docTitle(d), fileName: name }, opts || {}));
    });
  }
  QM.openDocument = openDoc;

  /* ================================================================ navigation */

  var baseFrame = window.buildFrame;
  window.buildFrame = function (config) {
    var m = me(); var r = m.role;
    var nav = (config && config.nav ? config.nav : []).slice();
    var at = function (page) { for (var i = 0; i < nav.length; i++) if (nav[i].page === page) return i; return -1; };
    var add = function (after, item) { if (at(item.page) > -1) return; var i = at(after); nav.splice(i > -1 ? i + 1 : nav.length, 0, item); };
    if (at('a-home') > -1) {
      add('a-tradeins', { page: 'a-orders', label: 'Orders', icon: '▤' });
      add('a-orders', { page: 'a-issues', label: 'Payout issues', icon: '!', badge: '0' });
      add('a-reports', { page: 'a-rpt', label: 'Reports & exports', icon: '▥' });
      add('a-rpt', { page: 'a-redeem', label: 'Redeem voucher', icon: '⌁' });
      if (r === 'SUPER_ADMIN' || r === 'QM_ADMIN') add('a-settings', { page: 'a-payouts', label: 'Payout methods', icon: '◈' });
      if (r === 'SUPER_ADMIN') add('a-staff', { page: 'a-users', label: 'User management', icon: '◉' });
    }
    if (at('v-home') > -1) {
      // One list for partners (owner request 2026-12-15): "Trade-ins" and "Orders" were two lists of the same
      // trade-ins. The menu keeps one item, "Trade-in orders", which opens the Orders list (issue, documents,
      // print, export); the old queue page now shows that list too.
      var qi = at('v-queue');
      if (qi > -1) nav[qi] = { page: 'v-queue', label: 'Trade-in orders', icon: '▤', badge: nav[qi].badge || '0' };
      add('v-queue', { page: 'v-issues', label: 'Payout issues', icon: '!', badge: '0' });
      if (m.redeemsVouchers) add('v-issues', { page: 'v-redeem', label: 'Redeem voucher', icon: '⌁' });
      if (r === 'VENDOR_ADMIN' || r === 'VENDOR_MANAGER') add('v-reports', { page: 'v-rpt', label: 'Reports & exports', icon: '▥' });
    }
    if (at('f-pending') > -1) {
      nav.push({ page: 'f-orders', label: 'Orders', icon: '▤' });
      nav.push({ page: 'f-rpt', label: 'Reports & exports', icon: '▥' });
    }
    if (at('t-queue') > -1) add('t-owner', { page: 't-ack', label: 'Awaiting customer', icon: '◷' });
    var cfg = {}; for (var k in config) if (Object.prototype.hasOwnProperty.call(config, k)) cfg[k] = config[k];
    cfg.nav = nav;
    var out = baseFrame.call(this, cfg);
    if (at('a-issues') > -1 || at('v-issues') > -1) refreshIssueBadge();
    return out;
  };
  function refreshIssueBadge() {
    QM.call('payout.issues', { status: 'OPEN' }).then(function (res) {
      if (!res || !res.ok || typeof window.setBadge !== 'function') return;
      window.setBadge('a-issues', res.open); window.setBadge('v-issues', res.open);
    });
  }

  /* ================================================================ customer: choose the payout method */

  var baseCall = QM.call;
  function pickMethod(tradeInId) {
    return baseCall('customer.payoutMethods', { tradeInId: tradeInId }).then(function (res) {
      if (!res || !res.ok) return { error: res };
      if (res.methods.length <= 1) return { method: res.methods[0] ? res.methods[0].method : '' };
      var chosen = res.selected || '';
      var body = el('div', 'qmp-pick');
      body.appendChild(el('p', null, 'How would you like to receive your trade-in value?'));
      res.methods.forEach(function (m) {
        var lab = el('label', 'qmp-choice');
        var r = document.createElement('input'); r.type = 'radio'; r.name = 'qmp-method'; r.value = m.method; r.checked = m.method === chosen;
        r.setAttribute('data-qm', 'payout-' + m.method);
        r.onchange = function () { chosen = m.method; };
        var t = el('span', 'qmp-choice-t');
        t.appendChild(el('strong', null, m.label));
        t.appendChild(el('small', null, m.hint + (m.method === 'CARREFOUR_CLUB_CREDIT' || m.method === 'EXTERNAL_VOUCHER' ? ' (' + res.mobile + ')' : '')));
        lab.appendChild(r); lab.appendChild(t); body.appendChild(lab);
      });
      return QM.modal({
        title: 'Choose your payout', body: body, confirmLabel: 'Continue',
        collect: function () { if (!chosen) { QM.toast('Choose an option.', 'danger'); return false; } return { method: chosen }; }
      }).then(function (data) { return data ? { method: data.method } : { cancelled: true }; });
    });
  }
  QM.call = function (action, params) {
    if (action === 'customer.acceptOffer' && params && params.tradeInId && !params.payoutMethod && me().principalType === 'CUSTOMER') {
      return pickMethod(params.tradeInId).then(function (r) {
        if (r.error) return r.error;
        if (r.cancelled) return { ok: false, message: 'Choose how you would like to receive the value to accept the offer.' };
        return baseCall(action, Object.assign({}, params, r.method ? { payoutMethod: r.method } : {}));
      });
    }
    return baseCall.apply(this, arguments);
  };

  /* ================================================================ customer: actionable notifications */

  function payoutCard(n, refresh) {
    var a = n.action || {};
    var card = el('div', 'qmp-ncard qmp-' + String(n.actionState || '').toLowerCase());
    card.setAttribute('data-qm', 'payout-notification');
    var head = el('div', 'qmp-nhead');
    var ttl = el('div', 'qmp-ntitle');
    ttl.appendChild(el('strong', null, n.actionState === 'CONFIRMED' ? 'Trade-In Completed' : n.title));
    if (a.titleAr && n.actionState !== 'CONFIRMED') { var ar = el('div', 'qmp-ntitle-ar', a.titleAr); ar.setAttribute('dir', 'rtl'); ar.setAttribute('lang', 'ar'); ttl.appendChild(ar); }
    head.appendChild(ttl);
    head.appendChild(el('span', 'qmp-muted qmp-ndate', n.date));
    card.appendChild(head);
    var tbl = el('div', 'qmp-nkv');
    var kv = function (k, v) { if (v === '' || v == null) return; var r = el('div'); r.appendChild(el('span', null, k)); var s = el('span', null, String(v)); s.setAttribute('dir', 'auto'); r.appendChild(s); tbl.appendChild(r); };
    var partner = a.partnerPaid || a.method === 'CARREFOUR_CLUB_CREDIT' || a.method === 'EXTERNAL_VOUCHER';
    if (partner) {
      // Paid by Carrefour in its own systems: who paid, how much, to which number, Carrefour's reference.
      kv('Paid by', [a.vendor || 'Carrefour', a.branch].filter(Boolean).join(', '));
      kv('Amount', money(a.amount, a.currency));
      kv('Method', a.methodLabel);
      kv('Registered mobile', a.mobile);
      kv('Carrefour reference', a.externalReference);
      kv('Date', a.issuedDate);
      kv('Trade-in reference', a.tradeInId);
    } else {
      kv('Trade-in reference', a.tradeInId);
      kv('Approved amount', money(a.amount, a.currency));
      kv('Payout method', a.methodLabel);
      kv('Registered mobile', a.mobile);
      kv('Issued', a.issuedDate);
      if (a.method === 'QM_VOUCHER') { kv('Voucher number', a.voucherNumber); kv('Valid until', a.expiresDate || 'No expiry'); }
      else if (a.method === 'CASH') kv('Receipt number', a.receiptNumber);
      else { kv('Reference', a.reference); kv('Carrefour reference', a.externalReference); }
    }
    card.appendChild(tbl);
    if (a.instructions) {
      var ins = el('div', 'qmp-ins'); ins.appendChild(el('div', null, a.instructions));
      if (a.instructionsAr) { var insAr = el('div', 'qmp-ar-line', a.instructionsAr); insAr.setAttribute('dir', 'rtl'); insAr.setAttribute('lang', 'ar'); ins.appendChild(insAr); }
      card.appendChild(ins);
    }
    if (a.note) {
      var nt = el('div', 'qmp-nnote'); nt.appendChild(el('div', null, a.note));
      if (a.noteAr) { var ntAr = el('div', null, a.noteAr); ntAr.setAttribute('dir', 'rtl'); ntAr.setAttribute('lang', 'ar'); nt.appendChild(ntAr); }
      card.appendChild(nt);
    }
    var actions = el('div', 'qmp-nact');
    if (a.method === 'QM_VOUCHER') {
      actions.appendChild(small('View Voucher', function () { openDoc('customer.document', { tradeInId: a.tradeInId }); }));
      actions.appendChild(small('Download PDF', function () { openDoc('customer.document', { tradeInId: a.tradeInId }, { autoPdf: true }); }));
      actions.appendChild(small('Print Voucher', function () { openDoc('customer.document', { tradeInId: a.tradeInId }, { autoPrint: true }); }));
    } else {
      // Every other payout (Carrefour MY CLUB credit, a Carrefour voucher, cash): the customer's receipt as a PDF
      // (owner request 2026-12-14), from the same customer-safe document the staff print.
      var rPdf = small('Download receipt (PDF)', function () { openDoc('customer.document', { tradeInId: a.tradeInId }, { autoPdf: true }); });
      rPdf.setAttribute('data-qm', 'receipt-pdf'); actions.appendChild(rPdf);
      var rView = small('View receipt', function () { openDoc('customer.document', { tradeInId: a.tradeInId }); });
      rView.setAttribute('data-qm', 'receipt-view'); actions.appendChild(rView);
    }
    if (n.actionState === 'PENDING') {
      var confirmBox = el('div', 'qmp-confirm hidden');
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.id = 'qmp-ack-' + n.notificationId; cb.setAttribute('data-qm', 'ack-check');
      var lab = el('label'); lab.setAttribute('for', cb.id); lab.appendChild(txt(a.ackText || ('I confirm that I have received the full trade-in value of ' + money(a.amount, a.currency) + '.')));
      confirmBox.appendChild(row([cb, lab], 'qmp-check'));
      var go = QM.button('Confirm', function () {
        if (!cb.checked) { QM.toast('Tick the confirmation first.', 'danger'); return; }
        go.disabled = true;
        baseCall('customer.confirmReceipt', { tradeInId: a.tradeInId, notificationId: n.notificationId, confirm: true, idempotencyKey: key() }).then(function (res) {
          go.disabled = false;
          if (!QM.report(res)) return;
          n.actionState = 'CONFIRMED';
          card.replaceWith(payoutCard(n, refresh));
          if (refresh) refresh();
        });
      }, 'gold small');
      go.setAttribute('data-qm', 'ack-confirm');
      confirmBox.appendChild(row([go, small('Cancel', function () { confirmBox.classList.add('hidden'); })]));
      var nrBox = el('div', 'qmp-confirm hidden');
      var nrText = el('textarea'); nrText.rows = 2; nrText.placeholder = 'What is missing? (optional)'; nrText.setAttribute('data-qm', 'ack-nr-text');
      nrBox.appendChild(nrText);
      var nrGo = QM.button('Report not received', function () {
        nrGo.disabled = true;
        baseCall('customer.reportNotReceived', { tradeInId: a.tradeInId, notificationId: n.notificationId, details: nrText.value.trim(), idempotencyKey: key() }).then(function (res) {
          nrGo.disabled = false;
          if (!QM.report(res)) return;
          n.actionState = 'NOT_RECEIVED';
          card.replaceWith(payoutCard(n, refresh));
          if (refresh) refresh();
        });
      }, 'danger small');
      nrGo.setAttribute('data-qm', 'ack-nr-send');
      nrBox.appendChild(row([nrGo, small('Cancel', function () { nrBox.classList.add('hidden'); })]));
      // The step that opens is brought into view: on a phone it would otherwise sit below the fold.
      var reveal = function (box) { try { box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { box.scrollIntoView(false); } };
      var bOk = QM.button('Confirm Receipt', function () { nrBox.classList.add('hidden'); confirmBox.classList.remove('hidden'); reveal(confirmBox); }, 'gold small');
      bOk.setAttribute('data-qm', 'ack-open');
      var bNo = QM.button('Not Received', function () { confirmBox.classList.add('hidden'); nrBox.classList.remove('hidden'); reveal(nrBox); }, 'secondary small');
      bNo.setAttribute('data-qm', 'ack-nr-open');
      actions.insertBefore(bNo, actions.firstChild); actions.insertBefore(bOk, actions.firstChild);
      card.appendChild(actions); card.appendChild(confirmBox); card.appendChild(nrBox);
    } else {
      var st = n.actionState === 'CONFIRMED' ? notice('Trade-In Completed — thank you for confirming. ' + (n.actionUpdated ? '(' + n.actionUpdated + ')' : ''), 'ok')
        : n.actionState === 'NOT_RECEIVED' ? notice('You reported this as not received. The shop and Qatar Mobile are looking into it; you will be asked to confirm again.', 'warn')
          : notice('This request was replaced by a newer one.', '');
      card.appendChild(st);
      if (actions.childNodes.length) card.appendChild(actions);
    }
    return card;
  }

  // Customer home: a trade-in paid by Carrefour shows "Carrefour MY CLUB credit, paid by Carrefour" (never a
  // Qatar Mobile voucher), and while the customer has not confirmed, the card's one action is to confirm.
  if (typeof window.cxPrimaryAction === 'function') {
    var basePrimary = window.cxPrimaryAction;
    window.cxPrimaryAction = function (t) {
      if (t && t.partnerPayout && t.customerAckStatus === 'PENDING') return { label: 'Confirm receipt', ghost: false, run: function () { window.cxNotifications(); } };
      return basePrimary(t);
    };
  }
  if (typeof window.cxTradeInCard === 'function') {
    var baseTiCard = window.cxTradeInCard;
    window.cxTradeInCard = function (t) {
      var card = baseTiCard(t);
      var pp = t && t.partnerPayout;
      if (!pp) return card;
      var box = el('div', 'cx-note ok qmp-paidby');
      box.appendChild(el('strong', null, pp.label));
      box.appendChild(el('div', null, money(pp.value, t.currency) + ', paid by ' + pp.paidBy + (pp.date ? ' on ' + pp.date : '') + '.'));
      if (pp.reference) box.appendChild(el('div', 'small', 'Carrefour reference ' + pp.reference));
      var btn = card.querySelector('.cx-cta');
      if (btn && btn.parentNode === card) card.insertBefore(box, btn); else card.appendChild(box);
      return card;
    };
  }

  var baseCx = window.cxNotifications;
  window.cxNotifications = function () {
    baseCall('notify.list', {}).then(function (res) {
      var body = el('div', 'qmp-nlist');
      if (!res.ok || !res.notifications.length) body.appendChild(el('p', 'cx-quiet', 'Nothing yet.'));
      else {
        var refresh = function () { if (typeof window.cxRefreshUnread === 'function') window.cxRefreshUnread(); };
        // Waiting confirmations first, then everything else newest first.
        var list = res.notifications.slice().sort(function (x, y) { return (y.actionState === 'PENDING' ? 1 : 0) - (x.actionState === 'PENDING' ? 1 : 0); });
        list.forEach(function (n) {
          if (n.actionType === 'PAYOUT_ACK') { body.appendChild(payoutCard(n, refresh)); return; }
          var r = el('div', 'cx-kv');
          r.appendChild(el('div', 'k', n.date));
          var v = el('div', 'v'); v.appendChild(el('div', null, n.title)); v.appendChild(el('div', 'cx-quiet', n.message));
          r.appendChild(v); if (!n.read) r.style.background = 'var(--cx-accent-soft)';
          body.appendChild(r);
        });
      }
      QM.modal({ title: 'Notifications', body: body, confirmLabel: 'Mark all as read', cancelLabel: 'Close' }).then(function (all) {
        if (!all) return;
        baseCall('notify.markAllRead', {}).then(function () { if (typeof window.cxRefreshUnread === 'function') window.cxRefreshUnread(); });
      });
    });
  };
  window.cxNotifications.base = baseCx;

  // A waiting confirmation is shown as a banner on every customer page until answered.
  function customerBanner() {
    if (me().principalType !== 'CUSTOMER') return;
    baseCall('notify.list', { limit: 1 }).then(function (res) {
      var old = document.getElementById('qmp-banner'); if (old) old.remove();
      if (!res || !res.ok || !res.pendingActions) return;
      var b = el('div', 'qmp-banner'); b.id = 'qmp-banner';
      b.appendChild(el('span', null, res.pendingActions === 1 ? 'Your trade-in value was sent to you. Please confirm that you received it.' : res.pendingActions + ' payouts are waiting for your confirmation.'));
      var btn = QM.button('Open', function () { window.cxNotifications(); }, 'gold small'); btn.setAttribute('data-qm', 'ack-banner');
      b.appendChild(btn);
      var host = document.querySelector('.cx-main, .cx-content, main') || document.body;
      host.insertBefore(b, host.firstChild);
    });
  }
  var baseGo = QM.go;
  QM.go = function (name) {
    var r = baseGo.apply(this, arguments);
    if (/^c-/.test(name)) setTimeout(customerBanner, 400);
    return r;
  };

  /* ================================================================ vendor: issue the payout by method */

  var baseIssue = window.issueVoucher;
  window.issueVoucher = function (t) {
    QM.call('vendor.payoutMethods', { tradeInId: t.tradeInId }).then(function (res) {
      if (!QM.report(res)) return;
      var methods = res.methods.filter(function (m) { return m.enabled || m.method === res.selected; });
      var chosen = res.selected && methods.some(function (m) { return m.method === res.selected; }) ? res.selected : (methods[0] ? methods[0].method : '');
      var body = el('div', 'qmp-issue');
      var info = el('div', 'qmp-nkv');
      [['Trade-in', t.tradeInId], ['Customer', res.customerName], ['Registered mobile', res.customerPhone], ['Approved amount', money(res.amount, t.currency)], ['Customer chose', METHOD_LABEL[res.selected] || '—']]
        .forEach(function (x) { var r = el('div'); r.appendChild(el('span', null, x[0])); r.appendChild(el('span', null, x[1])); info.appendChild(r); });
      body.appendChild(info);
      var sel = select(methods.map(function (m) { return { value: m.method, label: m.label }; }), chosen);
      sel.setAttribute('data-qm', 'issue-method');
      body.appendChild(QM.field('Payout method', sel));
      var area = el('div'); body.appendChild(area);
      var ext = QM.input('text', '', 'Carrefour transaction / voucher reference (optional)'); ext.setAttribute('data-qm', 'issue-extref');
      var rem = el('textarea'); rem.rows = 2; rem.setAttribute('data-qm', 'issue-remarks');
      var chk = document.createElement('input'); chk.type = 'checkbox'; chk.setAttribute('data-qm', 'issue-confirm');
      var draw = function () {
        QM.clear(area); chk.checked = false;
        var m = sel.value;
        var amount = money(res.amount, t.currency);
        if (m === 'QM_VOUCHER') area.appendChild(notice('A unique Qatar Mobile voucher with its own QR code will be generated for ' + amount + '. Printing it later never creates a second voucher.'));
        if (m === 'CASH') {
          area.appendChild(notice('Hand ' + amount + ' to the customer in cash, then confirm here. A cash receipt is generated and the customer is asked to confirm receipt.', 'warn'));
          area.appendChild(row([chk, el('label', null, 'I confirm that ' + amount + ' has been physically handed to the customer.')], 'qmp-check'));
        }
        if (m === 'CARREFOUR_CLUB_CREDIT' || m === 'EXTERNAL_VOUCHER') {
          area.appendChild(notice((m === 'CARREFOUR_CLUB_CREDIT' ? 'First add the credit in the Carrefour system to the MY CLUB account of mobile ' : 'First issue the Carrefour voucher against mobile ') + res.customerPhone + '. Then confirm here. Printing or exporting the order does not confirm anything.'));
          area.appendChild(QM.field('External reference', ext));
          area.appendChild(QM.field('Remarks (optional)', rem));
          area.appendChild(row([chk, el('label', null, 'I have issued ' + amount + ' to the customer (' + res.customerPhone + ').')], 'qmp-check'));
        }
        if (m === 'PARTNER_VOUCHER') area.appendChild(notice('The partner voucher for ' + amount + ' is issued now.'));
      };
      sel.onchange = draw; draw();
      var labelFor = function (m) { return m === 'QM_VOUCHER' ? 'Generate voucher' : m === 'CASH' ? 'Confirm cash paid' : m === 'PARTNER_VOUCHER' ? 'Issue voucher' : 'Confirm Credit / Voucher Issued'; };
      var idem = key();
      QM.modal({
        title: 'Issue the payout — ' + t.tradeInId, body: body, confirmLabel: labelFor(chosen),
        collect: function () {
          var m = sel.value;
          if ((m === 'CASH' || m === 'CARREFOUR_CLUB_CREDIT' || m === 'EXTERNAL_VOUCHER') && !chk.checked) { QM.toast('Tick the confirmation first.', 'danger'); return false; }
          return { payoutMethod: m, externalReference: ext.value.trim(), remarks: rem.value.trim(), cashHandedOver: m === 'CASH' ? true : undefined };
        }
      }).then(function (data) {
        if (!data) return;
        QM.call('vendor.issueVoucher', Object.assign({ tradeInId: t.tradeInId, idempotencyKey: idem }, data)).then(function (r) {
          if (!QM.report(r)) return;
          var done = el('div');
          done.appendChild(notice(r.message, 'ok'));
          done.appendChild(el('p', 'small muted', r.verificationLabel || ''));
          QM.modal({ title: r.payoutMethodLabel + ' — ' + r.voucherNumber, body: done, confirmLabel: 'Print document', cancelLabel: 'Close' }).then(function (p) {
            if (p) openDoc('docs.get', { type: 'PAYOUT', id: t.tradeInId });
            if (QM.state.page) QM.go(QM.state.page);
          });
        });
      });
    });
  };
  window.issueVoucher.base = baseIssue;
  var baseShow = window.showVoucher;
  window.showVoucher = function (v) {
    if (v && v.tradeInId) return openDoc('docs.get', { type: 'PAYOUT', id: v.tradeInId });
    return baseShow ? baseShow.apply(this, arguments) : undefined;
  };

  /* ================================================================ orders management */

  var ISSUANCE = [['', 'Any issuance'], ['READY_TO_ISSUE', 'Ready to issue'], ['AWAITING_HANDOVER', 'Awaiting handover'], ['AWAITING_CUSTOMER', 'Awaiting customer acceptance'], ['ISSUED', 'Issued'], ['NOT_READY', 'Not approved yet'], ['NOT_APPLICABLE', 'Not applicable']];
  var ACKS = [['', 'Any acknowledgment'], ['PENDING', 'Awaiting customer'], ['CONFIRMED', 'Confirmed by customer'], ['NOT_RECEIVED', 'Reported not received'], ['NOT_REQUIRED', 'Not required']];
  var SETTLE = [['', 'Any settlement'], ['ELIGIBLE', 'Eligible — awaiting payment'], ['AWAITING_CUSTOMER', 'Awaiting customer confirmation'], ['PAID', 'Paid — awaiting vendor'], ['COMPLETED', 'Completed'], ['INTERNAL', 'Internal'], ['NOT_ELIGIBLE', 'Not eligible']];
  var STATUSES = ['', 'PENDING_TECHNICIAN', 'INSPECTION_IN_PROGRESS', 'AWAITING_OWNER_APPROVAL', 'FINAL_OFFER_READY', 'CUSTOMER_ACCEPTED', 'AWAITING_VOUCHER', 'READY_FOR_COLLECTION', 'PAYMENT_SENT', 'CLOSED', 'CANCELLED'];
  function opt(list) { return list.map(function (x) { return { value: x[0], label: x[1] }; }); }
  function statusOpts() { return STATUSES.map(function (s) { return { value: s, label: s ? s.replace(/_/g, ' ').toLowerCase().replace(/^./, function (c) { return c.toUpperCase(); }) : 'Any status' }; }); }

  var orderState = { filters: {}, page: 1, pageSize: 25, selected: {} };

  function ordersPage() {
    var initialQ = (function () { var m = /[?&]q=([^&#]*)/.exec(location.search); return m ? decodeURIComponent(m[1]) : ''; })();
    if (initialQ && !orderState.filters.search) orderState.filters.search = initialQ;
    var wrap = el('div', 'qmp-orders'); wrap.setAttribute('data-qm', 'orders-page');
    var f = orderState.filters;
    var bar = el('div', 'qmp-filters');
    var q = QM.input('search', f.search || '', 'Order ref, customer, mobile, IMEI / serial, model'); q.setAttribute('data-qm', 'orders-search');
    var vend = select([{ value: '', label: 'All vendors' }], f.vendorId || ''); var br = select([{ value: '', label: 'All branches' }], f.branchId || '');
    var from = QM.input('date', f.from || ''); var to = QM.input('date', f.to || '');
    var st = select(statusOpts(), f.status || ''); var pm = select([{ value: '', label: 'Any payout method' }].concat(Object.keys(METHOD_LABEL).map(function (k) { return { value: k, label: METHOD_LABEL[k] }; })), f.payoutMethod || '');
    var iss = select(opt(ISSUANCE), f.issuanceStatus || ''); var ack = select(opt(ACKS), f.ackStatus || ''); var stl = select(opt(SETTLE), f.settlementStatus || '');
    iss.setAttribute('data-qm', 'orders-issuance');
    [['Search', q], ['Vendor', vend], ['Branch', br], ['From', from], ['To', to], ['Order status', st], ['Payout method', pm], ['Issuance', iss], ['Acknowledgment', ack], ['Settlement', stl]].forEach(function (x) {
      if (x[1] === vend && !isPlatform()) return; bar.appendChild(QM.field(x[0], x[1]));
    });
    var read = function () {
      orderState.filters = { search: q.value.trim(), vendorId: vend.value, branchId: br.value, from: from.value, to: to.value, status: st.value, payoutMethod: pm.value, issuanceStatus: iss.value, ackStatus: ack.value, settlementStatus: stl.value };
      orderState.page = 1; load();
    };
    q.onkeydown = function (e) { if (e.key === 'Enter') read(); };
    var bApply = QM.button('Apply', read, 'gold small'); bApply.setAttribute('data-qm', 'orders-apply');
    var bReset = small('Reset', function () { orderState.filters = {}; orderState.selected = {}; QM.go(QM.state.page); });
    bar.appendChild(row([bApply, bReset], 'qmp-filter-actions'));
    wrap.appendChild(QM.card('Find orders', bar));

    var tools = el('div', 'qmp-toolbar');
    var selInfo = el('span', 'qmp-selinfo', '');
    var list = el('div');
    var pager = el('div', 'qmp-pager');
    var sel = function () { return Object.keys(orderState.selected); };
    var updateSel = function (total, allIds) {
      QM.clear(selInfo);
      var n = sel().length;
      selInfo.appendChild(txt(n + ' selected'));
      if (allIds && allIds.length > n) {
        var a = el('a', 'qmp-link', ' · Select all ' + allIds.length + ' matching'); a.href = 'javascript:void 0';
        a.setAttribute('data-qm', 'orders-select-all');
        a.onclick = function () { allIds.forEach(function (id) { orderState.selected[id] = true; }); load(); };
        selInfo.appendChild(a);
      }
      if (n) { var c = el('a', 'qmp-link', ' · Clear'); c.href = 'javascript:void 0'; c.onclick = function () { orderState.selected = {}; load(); }; selInfo.appendChild(c); }
    };
    var need = function () { var ids = sel(); if (!ids.length) { QM.toast('Select at least one order.', 'danger'); return null; } return ids; };
    var printEach = function () {
      var ids = need(); if (!ids) return;
      if (ids.length > 100) { QM.toast('Print up to 100 orders at a time.', 'danger'); return; }
      QM.call('docs.orders', { ids: ids }).then(function (res) { if (QM.report(res)) window.QMDocs.open(res.documents, { title: 'Trade-in orders', fileName: 'trade-in-orders.pdf' }); });
    };
    // One column set for every printed order list (selected or all filtered): what fits a landscape page.
    // "Vendor" only when the list mixes partners; a partner's own list is all theirs.
    var PRINT_COLS = [
      { key: 'tradeInId', label: 'Order' }, { key: 'createdDate', label: 'Created' }, { key: 'vendorName', label: 'Vendor' },
      { key: 'branchName', label: 'Branch' }, { key: 'customerName', label: 'Customer' }, { key: 'customerPhone', label: 'Mobile' },
      { key: 'device', label: 'Device' }, { key: 'imei', label: 'IMEI / Serial' }, { key: 'approvedValue', label: 'Approved (QAR)', type: 'money', total: true },
      { key: 'statusLabel', label: 'Status' }, { key: 'payoutMethodLabel', label: 'Payout' }, { key: 'externalReference', label: 'Partner ref.' },
      { key: 'ackLabel', label: 'Confirmation' }
    ];
    function printColumns(available, rows) {
      var have = available ? available.map(function (c) { return c.key; }) : null;
      var vendors = {}; (rows || []).forEach(function (r) { if (r.vendorName) vendors[r.vendorName] = 1; });
      var anyRef = (rows || []).some(function (r) { return r.externalReference; });
      return PRINT_COLS.filter(function (c) {
        if (have && have.indexOf(c.key) < 0) return false;
        if (c.key === 'vendorName') return Object.keys(vendors).length > 1;
        if (c.key === 'externalReference') return anyRef;
        return true;
      });
    }
    var consolidated = function (all) {
      var p = all ? Object.assign({}, orderState.filters, { report: 'ALL_ORDERS', period: 'custom' }) : null;
      if (all) return QM.call('reports.run', p).then(function (res) {
        if (!QM.report(res)) return;
        // The printed list carries the columns a person reads on paper; the Excel export keeps all of them.
        var cols = printColumns(res.columns || [], res.rows || []);
        window.QMDocs.open([Object.assign({ type: 'REPORT' }, res, { title: 'Consolidated order list', columns: cols })], { title: 'Consolidated order list', fileName: 'consolidated-orders.pdf' });
      });
      var ids = need(); if (!ids) return;
      QM.call('docs.orders', { ids: ids.slice(0, 100) }).then(function (res) {
        if (!QM.report(res)) return;
        var cols = printColumns(null, res.documents);
        var total = 0; res.documents.forEach(function (d) { total += Math.round((Number(d.approvedValue) || 0) * 100); });
        window.QMDocs.open([{ type: 'REPORT', title: 'Consolidated order list', subtitle: res.documents.length + ' selected order(s)', filters: [{ label: 'Selection', value: res.documents.length + ' order(s)' }], columns: cols, rows: res.documents, totals: { approvedValue: total / 100 } }], { title: 'Consolidated order list', fileName: 'consolidated-orders.pdf' });
      });
    };
    var exp = function (fmt, all) {
      var p = Object.assign({}, orderState.filters, { format: fmt });
      if (!all) { var ids = need(); if (!ids) return; p.ids = ids; }
      QM.call('orders.export', p).then(download);
    };
    // Two menus instead of seven equal buttons: what to print, what to export.
    var summary = el('div', 'qmp-summary');
    var info = el('div', 'qmp-toolinfo'); info.appendChild(summary); info.appendChild(selInfo);
    tools.appendChild(info);
    tools.appendChild(row([
      menuButton('Print', [
        { label: 'Selected orders, one per page', run: printEach, dq: 'orders-print-each' },
        { label: 'Selected orders as one list', run: function () { consolidated(false); }, dq: 'orders-consolidated' },
        { label: 'All filtered orders as one list', run: function () { consolidated(true); }, dq: 'orders-print-all' }
      ], { dq: 'orders-print-menu', alignEnd: true }),
      menuButton('Export', [
        { label: 'Selected orders (Excel)', run: function () { exp('xlsx', false); }, dq: 'orders-export-sel-xlsx' },
        { label: 'Selected orders (CSV)', run: function () { exp('csv', false); }, dq: 'orders-export-sel-csv' },
        { label: 'All filtered orders (Excel)', run: function () { exp('xlsx', true); }, dq: 'orders-export-all-xlsx' },
        { label: 'All filtered orders (CSV)', run: function () { exp('csv', true); }, dq: 'orders-export-all-csv' }
      ], { dq: 'orders-export-menu', alignEnd: true })
    ], 'qmp-actions'));
    // Inside the card body (not after it) so the toolbar and the list keep the card's padding on phones.
    var listBody = el('div'); listBody.appendChild(tools); listBody.appendChild(list); listBody.appendChild(pager);
    var listCard = QM.card('Orders', listBody);
    wrap.appendChild(listCard);

    var canIssue = function (r) {
      var rl = role();
      return r.issuanceStatus === 'READY_TO_ISSUE' && ['VENDOR_ADMIN', 'VENDOR_MANAGER', 'VENDOR_STAFF', 'SUPER_ADMIN', 'QM_ADMIN'].indexOf(rl) > -1;
    };
    var load = function () {
      QM.clear(list); list.appendChild(QM.loadingBlock());
      QM.call('orders.list', Object.assign({}, orderState.filters, { page: orderState.page, pageSize: orderState.pageSize })).then(function (res) {
        QM.clear(list);
        if (!res.ok) { list.appendChild(QM.errorBlock(res.message)); return; }
        var fo = res.filterOptions || {};
        if (vend.options.length <= 1 && fo.vendors) fo.vendors.forEach(function (v) { var o = document.createElement('option'); o.value = v.id; o.textContent = v.name; vend.appendChild(o); });
        if (br.options.length <= 1 && fo.branches) fo.branches.forEach(function (v) { var o = document.createElement('option'); o.value = v.id; o.textContent = v.name; br.appendChild(o); });
        vend.value = orderState.filters.vendorId || ''; br.value = orderState.filters.branchId || '';
        if (!res.orders.length) { list.appendChild(QM.emptyBlock('No orders', 'Nothing matches these filters.')); updateSel(0, []); QM.clear(pager); return; }
        var all = document.createElement('input'); all.type = 'checkbox'; all.title = 'Select this page'; all.setAttribute('data-qm', 'orders-select-page');
        all.checked = res.orders.every(function (o) { return orderState.selected[o.tradeInId]; });
        all.onchange = function () { res.orders.forEach(function (o) { if (all.checked) orderState.selected[o.tradeInId] = true; else delete orderState.selected[o.tradeInId]; }); load(); };
        var cols = [
          { key: 'x', label: '', render: function (r) { var c = document.createElement('input'); c.type = 'checkbox'; c.checked = !!orderState.selected[r.tradeInId]; c.setAttribute('data-qm', 'order-check'); c.onclick = function (e) { e.stopPropagation(); }; c.onchange = function () { if (c.checked) orderState.selected[r.tradeInId] = true; else delete orderState.selected[r.tradeInId]; updateSel(res.total, res.allIds); }; return c; } },
          { key: 'tradeInId', label: 'Order', render: function (r) { var d = el('div'); d.appendChild(el('div', 'strong mono qmp-nowrap', r.tradeInId)); d.appendChild(el('div', 'small muted qmp-nowrap', r.createdDate)); return d; } },
          { key: 'customerName', label: 'Customer', render: function (r) { var d = el('div'); var n = el('div', null, r.customerName); n.setAttribute('dir', 'auto'); d.appendChild(n); d.appendChild(el('div', 'small muted qmp-nowrap', r.customerPhone)); return d; } },
          { key: 'device', label: 'Device', render: function (r) { var d = el('div'); d.appendChild(el('div', null, r.device)); d.appendChild(el('div', 'small muted mono qmp-nowrap', r.imei)); return d; } }
        ];
        if (isPlatform()) cols.push({ key: 'vendorName', label: 'Vendor / branch', render: function (r) { return r.vendorName + ' · ' + r.branchName; } });
        else cols.push({ key: 'branchName', label: 'Branch' });
        cols.push(
          // Nothing is approved before the owner decides: a dash, not "0.00".
          { key: 'approvedValue', label: 'Approved', numeric: true, render: function (r) { return r.issuanceStatus === 'NOT_READY' && !Number(r.approvedValue) ? '—' : QM.money(r.approvedValue); } },
          { key: 'statusLabel', label: 'Status', render: function (r) { var d = el('div'); d.appendChild(el('div', null, r.statusLabel)); d.appendChild(el('div', 'small muted', r.approvalStatus)); return d; } },
          // Payout, customer acknowledgment and settlement in one column (they were three), so the whole row fits
          // a laptop screen next to the pinned document buttons.
          { key: 'payoutMethodLabel', label: 'Payout', render: function (r) {
            if (r.issuanceStatus === 'NOT_READY' && !r.payoutMethodLabel) return el('span', 'muted', '—'); // Status already says "Not approved yet"
            var d = el('div');
            d.appendChild(el('div', null, r.payoutMethodLabel || '—'));
            d.appendChild(pill(r.issuanceLabel, r.issuanceStatus === 'ISSUED' ? 'ok' : r.issuanceStatus === 'READY_TO_ISSUE' ? 'warn' : 'info'));
            if (r.issuanceStatus === 'ISSUED') {
              var ack = el('div', 'small qmp-sub'); ack.appendChild(txt('Customer: ')); ack.appendChild(pill(r.ackLabel, ACK_KIND[r.ackStatus])); d.appendChild(ack);
            }
            if (r.openIssue) d.appendChild(el('div', 'small', 'Issue ' + r.openIssue));
            if (r.settlementLabel) d.appendChild(el('div', 'small muted', r.settlementLabel));
            return d;
          } },
          { key: 'a', label: '', render: function (r) {
            var d = el('div', 'qmp-rowact');
            if (canIssue(r)) { var bi = QM.button(r.payoutMethod === 'CARREFOUR_CLUB_CREDIT' || r.payoutMethod === 'EXTERNAL_VOUCHER' ? 'Confirm issued' : 'Issue payout', function () { window.issueVoucher({ tradeInId: r.tradeInId, currency: r.currency }); }, 'gold small'); bi.setAttribute('data-qm', 'order-issue'); d.appendChild(bi); }
            var bo = small('Order', function () { openDoc('docs.get', { type: 'ORDER', id: r.tradeInId }); }); bo.setAttribute('data-qm', 'order-doc'); d.appendChild(bo);
            // The other documents sit behind one "More" button, so every row keeps the same height.
            var more = [];
            if (r.grade) more.push({ label: 'Technical evaluation', run: function () { openDoc('docs.get', { type: 'EVALUATION', id: r.tradeInId }); }, dq: 'order-eval-doc' });
            if (r.issuanceStatus === 'ISSUED' && role() !== 'TECHNICIAN') more.push({ label: r.payoutMethod === 'QM_VOUCHER' ? 'Voucher' : r.payoutMethod === 'CASH' ? 'Cash receipt' : 'Payout confirmation', run: function () { openDoc('docs.get', { type: 'PAYOUT', id: r.tradeInId }); }, dq: 'order-payout-doc' });
            if (more.length) d.appendChild(menuButton('More', more, { aria: 'More documents for ' + r.tradeInId, alignEnd: true, cls: 'qmp-more' }));
            return d;
          } });
        QM.clear(summary);
        summary.appendChild(el('strong', null, res.total + (res.total === 1 ? ' order' : ' orders')));
        summary.appendChild(txt(', ' + money(res.totals.approvedValue) + ' approved'));
        // Phones (stacked rows, no table header): a labelled "Select this page" line above the rows.
        var head = el('label', 'qmp-pagehead'); head.appendChild(all); head.appendChild(txt('Select this page'));
        list.appendChild(head);
        var tbl = QM.table(cols, res.orders);
        // Desktop: the same control as a checkbox in the header of the checkbox column.
        var th0 = tbl.querySelector('thead th');
        if (th0) {
          var allTh = document.createElement('input'); allTh.type = 'checkbox'; allTh.checked = all.checked; allTh.setAttribute('aria-label', 'Select this page');
          allTh.onchange = function () { all.checked = allTh.checked; all.onchange(); };
          th0.appendChild(allTh); th0.className = 'qmp-checkcol';
        }
        list.appendChild(tbl);
        updateSel(res.total, res.allIds);
        QM.clear(pager);
        var prev = small('‹ Previous', function () { orderState.page = Math.max(1, res.page - 1); load(); }); prev.disabled = res.page <= 1;
        var next = small('Next ›', function () { orderState.page = Math.min(res.pages, res.page + 1); load(); }); next.disabled = res.page >= res.pages;
        var size = select([{ value: '25', label: '25 per page' }, { value: '50', label: '50 per page' }, { value: '100', label: '100 per page' }], String(orderState.pageSize));
        size.onchange = function () { orderState.pageSize = Number(size.value); orderState.page = 1; load(); };
        pager.appendChild(row([prev, el('span', null, 'Page ' + res.page + ' of ' + res.pages), next, size]));
      });
    };
    load();
    return wrap;
  }
  ['a-orders', 'f-orders', 'v-queue'].forEach(function (p) { QM.route(p, function () { return ordersPage(); }); });
  // Partners have one list now ("Trade-in orders", page v-queue): old links to v-orders land there, with its title.
  QM.route('v-orders', function (params) { setTimeout(function () { QM.go('v-queue', params); }, 0); return null; });

  /* ================================================================ reports */

  var REPORT_LIST = [['ALL_ORDERS', 'All Trade-In Orders'], ['APPROVED', 'Approved Orders'], ['PENDING_ISSUANCE', 'Pending Credit or Voucher Issuance'], ['ISSUED', 'Issued Credits and Vouchers'],
    ['CASH', 'Cash Payments'], ['PENDING_ACK', 'Pending Customer Acknowledgment'], ['CONFIRMED', 'Customer Confirmed Orders'], ['ISSUES', 'Reported Payout Issues'], ['REDEMPTIONS', 'Voucher Redemption Report'],
    ['OUTSTANDING', 'Outstanding Financial Settlements'], ['MONTHLY_SETTLEMENT', 'Monthly Settlement Report'], ['COMPLETED_SETTLEMENTS', 'Completed Settlements'], ['BRANCH_PERFORMANCE', 'Branch Performance'], ['DEVICE_PERFORMANCE', 'Device and Model Performance']];
  var reportState = { report: 'ALL_ORDERS', period: 'monthly' };
  function reportsPage() {
    var wrap = el('div', 'qmp-reports'); wrap.setAttribute('data-qm', 'reports-page');
    var rs = select(opt(REPORT_LIST), reportState.report); rs.setAttribute('data-qm', 'report-type');
    var per = select([{ value: 'daily', label: 'Daily (today)' }, { value: 'weekly', label: 'Weekly (last 7 days)' }, { value: 'monthly', label: 'Monthly (this month)' }, { value: 'yearly', label: 'Yearly (this year)' }, { value: 'custom', label: 'Custom range' }], reportState.period);
    per.setAttribute('data-qm', 'report-period');
    var from = QM.input('date', reportState.from || ''); var to = QM.input('date', reportState.to || '');
    var vend = select([{ value: '', label: 'All vendors' }], reportState.vendorId || ''); var br = select([{ value: '', label: 'All branches' }], reportState.branchId || '');
    var bar = el('div', 'qmp-filters');
    var fFrom = QM.field('From', from); var fTo = QM.field('To', to);
    var toggleDates = function () { var c = per.value === 'custom'; fFrom.style.display = c ? '' : 'none'; fTo.style.display = c ? '' : 'none'; };
    per.addEventListener('change', toggleDates);
    bar.appendChild(QM.field('Report', rs)); bar.appendChild(QM.field('Period', per)); bar.appendChild(fFrom); bar.appendChild(fTo); toggleDates();
    if (isPlatform()) bar.appendChild(QM.field('Vendor', vend));
    bar.appendChild(QM.field('Branch', br));
    var out = el('div');
    var params = function () {
      reportState = { report: rs.value, period: per.value, from: from.value, to: to.value, vendorId: vend.value, branchId: br.value };
      return Object.assign({}, reportState);
    };
    var last = null;
    var run = function () {
      QM.clear(out); out.appendChild(QM.loadingBlock());
      QM.call('reports.run', params()).then(function (res) {
        QM.clear(out);
        if (!res.ok) { out.appendChild(QM.errorBlock(res.message)); return; }
        last = res;
        var meta = el('div', 'qmp-filtersum');
        (res.filters || []).forEach(function (f) { var s = el('span'); s.appendChild(el('b', null, f.label + ': ')); s.appendChild(txt(f.value)); meta.appendChild(s); });
        out.appendChild(meta);
        var cols = res.columns.map(function (c) {
          return { key: c.key, label: c.label, numeric: c.type === 'money' || c.type === 'number' || c.type === 'percent', render: function (r) { var v = r[c.key]; return c.type === 'money' ? QM.money(v) : c.type === 'percent' ? v + '%' : v; } };
        });
        var shown = res.rows.slice(0, 500);
        if (!shown.length) out.appendChild(QM.emptyBlock('No rows', 'Nothing for this period and these filters.'));
        else {
          out.appendChild(QM.table(cols, shown));
          if (res.rows.length > 500) out.appendChild(el('p', 'small muted', 'Showing the first 500 of ' + res.rows.length + ' rows. Exports and the printed report include every row.'));
          var tot = el('div', 'qmp-totals');
          res.columns.forEach(function (c) { if (c.key in (res.totals || {})) { var s = el('span'); s.appendChild(el('b', null, c.label + ': ')); s.appendChild(txt(c.type === 'money' ? money(res.totals[c.key]) : res.totals[c.key])); tot.appendChild(s); } });
          out.appendChild(tot);
        }
      });
    };
    var bRun = QM.button('Run report', run, 'gold small'); bRun.setAttribute('data-qm', 'report-run');
    var bPrint = small('Print / preview', function () { if (!last) return run(); window.QMDocs.open([Object.assign({ type: 'REPORT' }, last)], { title: last.title, fileName: last.report.toLowerCase().replace(/_/g, '-') + '.pdf' }); });
    bPrint.setAttribute('data-qm', 'report-print');
    var bPdf = small('Download PDF', function () { if (!last) return QM.toast('Run the report first.', 'danger'); window.QMDocs.open([Object.assign({ type: 'REPORT' }, last)], { title: last.title, fileName: last.report.toLowerCase().replace(/_/g, '-') + '.pdf', autoPdf: true }); });
    var bX = small('Excel (XLSX)', function () { QM.call('reports.export', Object.assign(params(), { format: 'xlsx' })).then(download); }); bX.setAttribute('data-qm', 'report-xlsx');
    var bC = small('CSV', function () { QM.call('reports.export', Object.assign(params(), { format: 'csv' })).then(download); }); bC.setAttribute('data-qm', 'report-csv');
    bar.appendChild(row([bRun, bPrint, bPdf, bX, bC], 'qmp-filter-actions'));
    wrap.appendChild(QM.card('Reports & exports', bar));
    // Settlement statement (one document per vendor and month)
    if (['SUPER_ADMIN', 'QM_ADMIN', 'ACCOUNTANT', 'VENDOR_ADMIN', 'VENDOR_MANAGER'].indexOf(role()) > -1 && !(me().branch)) {
      var sv = select([{ value: '', label: isPlatform() ? 'Choose vendor' : 'My vendor' }], '');
      var months = []; var d0 = new Date(Date.now() + 3 * 3600 * 1000);
      for (var i = 0; i < 18; i++) { var dm = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() - i, 1)); months.push({ value: dm.toISOString().slice(0, 7), label: dm.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) }); }
      var month = select(months, months[0].value); month.setAttribute('data-qm', 'settlement-month');
      var sb = el('div', 'qmp-filters');
      if (isPlatform()) sb.appendChild(QM.field('Vendor', sv));
      sb.appendChild(QM.field('Month', month));
      var bS = QM.button('Monthly settlement statement', function () {
        if (isPlatform() && !sv.value) return QM.toast('Choose the vendor.', 'danger');
        openDoc('docs.get', { type: 'SETTLEMENT', vendorId: sv.value, month: month.value });
      }, 'secondary small');
      bS.setAttribute('data-qm', 'settlement-statement');
      sb.appendChild(row([bS], 'qmp-filter-actions'));
      wrap.appendChild(QM.card('Settlement statement', sb));
      if (isPlatform()) QM.call('orders.list', { pageSize: 5 }).then(function (r) { if (r && r.ok) (r.filterOptions.vendors || []).forEach(function (v) { var o = document.createElement('option'); o.value = v.id; o.textContent = v.name; sv.appendChild(o); }); });
    }
    wrap.appendChild(QM.card('Result', out));
    QM.call('orders.list', { pageSize: 5 }).then(function (r) {
      if (!r || !r.ok) return;
      (r.filterOptions.vendors || []).forEach(function (v) { var o = document.createElement('option'); o.value = v.id; o.textContent = v.name; vend.appendChild(o); });
      (r.filterOptions.branches || []).forEach(function (v) { var o = document.createElement('option'); o.value = v.id; o.textContent = v.name; br.appendChild(o); });
      vend.value = reportState.vendorId || ''; br.value = reportState.branchId || '';
    });
    run();
    return wrap;
  }
  ['a-rpt', 'v-rpt', 'f-rpt'].forEach(function (p) { QM.route(p, function () { return reportsPage(); }); });

  /* ================================================================ payout issues */

  function issuesPage() {
    return QM.call('payout.issues', {}).then(function (res) {
      if (!res.ok) return QM.errorBlock(res.message);
      if (typeof window.setBadge === 'function') { window.setBadge('a-issues', res.open); window.setBadge('v-issues', res.open); }
      var wrap = el('div'); wrap.setAttribute('data-qm', 'issues-page');
      wrap.appendChild(notice('A customer reported that a credit, voucher or cash payment was not received. Investigate, then resolve: the customer is asked to confirm again. ' +
        'If the payout itself was wrong, void and reissue it from Vouchers (one live payout per trade-in) — that resolves the issue automatically.'));
      if (!res.issues.length) { wrap.appendChild(QM.emptyBlock('No payout issues', 'Nothing has been reported.')); return wrap; }
      var canResolve = ['SUPER_ADMIN', 'QM_ADMIN', 'VENDOR_ADMIN', 'VENDOR_MANAGER'].indexOf(role()) > -1;
      wrap.appendChild(QM.card('Payout issues', QM.table([
        { key: 'issueId', label: 'Issue', render: function (r) { var d = el('div'); d.appendChild(el('div', 'strong mono', r.issueId)); d.appendChild(el('div', 'small muted', r.reportedDate)); return d; } },
        { key: 'tradeInId', label: 'Order', render: function (r) { var d = el('div'); d.appendChild(el('div', 'mono', r.tradeInId)); d.appendChild(el('div', 'small muted', r.vendorName + ' · ' + r.branchName)); return d; } },
        { key: 'customerName', label: 'Customer', render: function (r) { var d = el('div'); d.appendChild(el('div', null, r.customerName)); d.appendChild(el('div', 'small muted', r.customerPhone)); return d; } },
        { key: 'methodLabel', label: 'Payout', render: function (r) { var d = el('div'); d.appendChild(el('div', null, r.methodLabel + ' · ' + r.reference)); if (r.externalReference) d.appendChild(el('div', 'small muted', 'Ext. ' + r.externalReference)); return d; } },
        { key: 'amount', label: 'Amount', numeric: true, render: function (r) { return QM.money(r.amount); } },
        { key: 'reportedText', label: 'Customer says' },
        { key: 'status', label: 'Status', render: function (r) { var d = el('div'); d.appendChild(pill(r.status === 'OPEN' ? 'Open' : 'Resolved', r.status === 'OPEN' ? 'danger' : 'ok')); if (r.resolutionNote) d.appendChild(el('div', 'small muted', r.resolutionNote + ' — ' + r.resolvedBy)); return d; } },
        { key: 'x', label: '', render: function (r) {
          if (r.status !== 'OPEN' || !canResolve) return '';
          var bt = QM.button('Resolve', function () {
            var body = el('div'); var note = el('textarea'); note.rows = 3; note.setAttribute('data-qm', 'issue-note');
            body.appendChild(el('p', null, 'What did you check and find? The customer will be asked to confirm receipt again.'));
            body.appendChild(QM.field('Investigation note (recorded)', note));
            var idem = key();
            QM.modal({ title: 'Resolve ' + r.issueId, body: body, confirmLabel: 'Resolve', collect: function () { if (!note.value.trim()) { QM.toast('Write what was found.', 'danger'); return false; } return { note: note.value.trim() }; } })
              .then(function (d) { if (!d) return; QM.call('payout.resolveIssue', { issueId: r.issueId, note: d.note, resolution: 'PAYOUT_CONFIRMED', idempotencyKey: idem }).then(function (x) { if (QM.report(x)) QM.go(QM.state.page); }); });
          }, 'gold small');
          bt.setAttribute('data-qm', 'issue-resolve');
          return bt;
        } }
      ], res.issues)));
      return wrap;
    });
  }
  ['a-issues', 'v-issues'].forEach(function (p) { QM.route(p, issuesPage); });

  /* ================================================================ voucher redemption */

  function scanQr(video) {
    var stopAll = function (stream) { if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); };
    if ('BarcodeDetector' in window) {
      return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(function (stream) {
        video.srcObject = stream; video.setAttribute('playsinline', ''); video.play();
        var det = new window.BarcodeDetector({ formats: ['qr_code'] });
        return new Promise(function (resolve, reject) {
          var tries = 0;
          var tick = function () {
            det.detect(video).then(function (codes) {
              if (codes && codes.length) { stopAll(stream); resolve(codes[0].rawValue); return; }
              if (++tries > 600) { stopAll(stream); reject(new Error('timeout')); return; }
              setTimeout(tick, 120);
            }).catch(function (e) { stopAll(stream); reject(e); });
          };
          tick();
        });
      });
    }
    var load = window.ZXing ? Promise.resolve() : new Promise(function (res, rej) { var s = document.createElement('script'); s.src = '/vendor/zxing-library-0.21.3.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    return load.then(function () { var r = new window.ZXing.BrowserQRCodeReader(); return r.decodeOnceFromVideoDevice(undefined, video).then(function (x) { r.reset(); return x.getText(); }); });
  }
  function tokenFrom(s) { var m = /verify=([A-Za-z0-9_-]{20,64})/.exec(s || ''); if (m) return { token: m[1] }; var t = String(s || '').trim(); if (/^[A-Za-z0-9_-]{20,64}$/.test(t) && !/^QMV-/i.test(t)) return { token: t }; return { voucherNumber: t.toUpperCase() }; }

  function redeemPage() {
    var wrap = el('div', 'qmp-redeem'); wrap.setAttribute('data-qm', 'redeem-page');
    var input = QM.input('text', '', 'Scan the QR code or type the voucher number (QMV-…)'); input.setAttribute('data-qm', 'redeem-input');
    var video = document.createElement('video'); video.className = 'qmp-video hidden';
    var result = el('div');
    var verify = function (q) {
      QM.clear(result); result.appendChild(QM.loadingBlock());
      QM.call('voucher.verify', q).then(function (res) {
        QM.clear(result);
        if (!res.ok) { result.appendChild(QM.errorBlock(res.message)); return; }
        var v = res.voucher;
        var c = el('div', 'qmp-vcard qmp-' + v.state.toLowerCase());
        c.appendChild(el('div', 'qmp-vnum mono', v.voucherNumber));
        c.appendChild(pill(v.stateLabel, v.state === 'VALID' ? 'ok' : v.state === 'REDEEMED' ? 'info' : 'danger'));
        c.appendChild(el('div', 'qmp-vamt', money(v.amount, v.currency)));
        var kv = el('div', 'qmp-nkv');
        [['Customer', v.customerName], ['Registered mobile', v.customerPhone], ['Trade-in', v.tradeInId], ['Issued', v.issuedDate + ' · ' + v.vendor + ' · ' + v.branch], ['Valid until', v.expiresDate || 'No expiry'],
          ['Customer acknowledgment', v.customerAck], ['Redeemed', v.redeemedDate ? v.redeemedDate + ' · ' + v.redeemedBranch + ' · ' + v.redeemedBy + ' · ' + v.redemptionReference : '']].forEach(function (x) {
          if (!x[1]) return; var r = el('div'); r.appendChild(el('span', null, x[0])); r.appendChild(el('span', null, x[1])); kv.appendChild(r);
        });
        c.appendChild(kv);
        if (v.redeemable) {
          var ref = QM.input('text', '', 'Sales invoice / POS transaction number'); ref.setAttribute('data-qm', 'redeem-ref');
          c.appendChild(QM.field('Transaction reference', ref));
          var brSel = null;
          if (!me().branch) {
            brSel = select([{ value: '', label: 'Choose branch' }], ''); brSel.setAttribute('data-qm', 'redeem-branch');
            c.appendChild(QM.field('Redeemed at branch', brSel));
            var loadBr = isPlatform() ? QM.call('admin.branches', { vendorId: v.vendorId }) : QM.call('vendor.branches', {});
            loadBr.then(function (r) { if (r && r.ok) (r.branches || []).forEach(function (b) { if (b.active === false) return; var o = document.createElement('option'); o.value = b.branchId || b.id; o.textContent = b.name; brSel.appendChild(o); }); });
          }
          var idem = key();
          var go = QM.button('Redeem ' + money(v.amount, v.currency), function () {
            if (!ref.value.trim()) return QM.toast('Enter the transaction reference.', 'danger');
            if (brSel && !brSel.value) return QM.toast('Choose the branch.', 'danger');
            QM.modal({ title: 'Redeem voucher ' + v.voucherNumber + '?', body: 'The full value of ' + money(v.amount, v.currency) + ' is used now. This cannot be undone.', confirmLabel: 'Redeem' }).then(function (yes) {
              if (!yes) return;
              go.disabled = true;
              QM.call('voucher.redeem', Object.assign({}, q, { transactionReference: ref.value.trim(), branchId: brSel ? brSel.value : '', idempotencyKey: idem })).then(function (x) {
                go.disabled = false;
                if (!QM.report(x)) return;
                verify(q);
              });
            });
          }, 'gold');
          go.setAttribute('data-qm', 'redeem-go');
          c.appendChild(go);
        }
        result.appendChild(c);
      });
    };
    var bVerify = QM.button('Verify', function () { if (input.value.trim()) verify(tokenFrom(input.value)); }, 'gold small'); bVerify.setAttribute('data-qm', 'redeem-verify');
    var bScan = small('Scan QR', function () {
      video.classList.remove('hidden');
      scanQr(video).then(function (text) { video.classList.add('hidden'); input.value = text; verify(tokenFrom(text)); })
        .catch(function () { video.classList.add('hidden'); QM.toast('Could not read a QR code. Type the voucher number instead.', 'danger'); });
    });
    input.onkeydown = function (e) { if (e.key === 'Enter') bVerify.click(); };
    var box = el('div');
    box.appendChild(notice('Verification only reads the voucher. Redemption is recorded with your name, the branch, the transaction reference and the time, and can happen only once. ' +
      'Customer acknowledgment of receipt is separate and is not needed to redeem.'));
    box.appendChild(QM.field('Voucher', input)); box.appendChild(row([bVerify, bScan])); box.appendChild(video);
    wrap.appendChild(QM.card('Redeem a Qatar Mobile voucher', box));
    wrap.appendChild(result);
    var pre = /[?&]t=([A-Za-z0-9_-]{20,64})/.exec(location.search);
    if (pre) { input.value = pre[1]; setTimeout(function () { verify({ token: pre[1] }); }, 0); }
    return wrap;
  }
  ['v-redeem', 'a-redeem'].forEach(function (p) { QM.route(p, function () { return redeemPage(); }); });

  /* ================================================================ payout methods (Super Admin) */

  QM.route('a-payouts', function () {
    return QM.call('admin.payoutConfig', {}).then(function (res) {
      if (!res.ok) return QM.errorBlock(res.message);
      var wrap = el('div'); wrap.setAttribute('data-qm', 'payout-config');
      wrap.appendChild(notice('Enable or disable payout methods per vendor. A disabled method is hidden from customers and refused by the server for new selections; existing transactions and history are unchanged. Every change is audited.' +
        (res.canEdit ? '' : ' Only the Super Admin can change these settings.')));
      res.vendors.forEach(function (v) {
        var body = el('div', 'qmp-methods');
        var shownMethods = v.methods.filter(function (mth) { return mth.configured || v.usesDefault; });
        var others = v.methods.filter(function (mth) { return !mth.configured && !v.usesDefault; });
        shownMethods.forEach(function (mth) {
          var line = el('div', 'qmp-method');
          var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = mth.enabled; cb.disabled = !res.canEdit;
          cb.setAttribute('data-qm', 'method-' + v.vendorId + '-' + mth.method);
          var t = el('div', 'qmp-method-t');
          t.appendChild(el('strong', null, mth.label));
          t.appendChild(el('div', 'small muted', mth.verificationLabel + (mth.requiresAck ? ' · customer confirmation required' : '') + (mth.updatedBy ? ' · changed ' + mth.updatedDate + ' by ' + mth.updatedBy : '')));
          line.appendChild(cb); line.appendChild(t);
          var validity = null;
          if (mth.method === 'QM_VOUCHER') {
            validity = QM.input('number', mth.validityDays == null ? '' : String(mth.validityDays), 'No expiry'); validity.min = '1'; validity.max = '3650'; validity.disabled = !res.canEdit; validity.style.maxWidth = '120px';
            line.appendChild(QM.field('Valid for (days)', validity));
          }
          var save = function () {
            var reason = window.prompt ? '' : '';
            var idem = key();
            QM.call('admin.savePayoutMethod', { vendorId: v.vendorId, method: mth.method, enabled: cb.checked, validityDays: validity ? validity.value : undefined, reason: reason, idempotencyKey: idem }).then(function (x) {
              if (!QM.report(x)) cb.checked = !cb.checked;
            });
          };
          cb.onchange = function () {
            var body2 = el('p', null, (cb.checked ? 'Enable ' : 'Disable ') + mth.label + ' for ' + v.name + '?' + (cb.checked ? '' : ' Customers will no longer see it; existing transactions are not affected.'));
            QM.modal({ title: 'Change payout method', body: body2, confirmLabel: cb.checked ? 'Enable' : 'Disable' }).then(function (yes) { if (yes) save(); else cb.checked = !cb.checked; });
          };
          if (validity) validity.onchange = save;
          body.appendChild(line);
        });
        if (others.length && res.canEdit) {
          var addSel = select([{ value: '', label: 'Add another payout method…' }].concat(others.map(function (o) { return { value: o.method, label: o.label }; })), '');
          addSel.setAttribute('data-qm', 'add-method-' + v.vendorId);
          addSel.onchange = function () {
            if (!addSel.value) return;
            var mlabel = addSel.options[addSel.selectedIndex].textContent;
            QM.modal({ title: 'Add payout method', body: 'Add and enable ' + mlabel + ' for ' + v.name + '? Customers will see it for new trade-ins.', confirmLabel: 'Add and enable' }).then(function (yes) {
              if (!yes) { addSel.value = ''; return; }
              QM.call('admin.savePayoutMethod', { vendorId: v.vendorId, method: addSel.value, enabled: true, idempotencyKey: key() }).then(function (x) { if (QM.report(x)) QM.go('a-payouts'); });
            });
          };
          body.appendChild(QM.field('', addSel));
        }
        var mode = select([{ value: 'VENDOR_PAYMENT', label: 'Partner payment by the accountant (monthly settlement)' }, { value: 'INTERNAL', label: 'Internal (Qatar Mobile accounting, no partner payment)' }], v.settlementMode);
        mode.disabled = !res.canEdit; mode.setAttribute('data-qm', 'mode-' + v.vendorId);
        mode.onchange = function () { QM.call('admin.saveSettlementMode', { vendorId: v.vendorId, settlementMode: mode.value, idempotencyKey: key() }).then(function (x) { QM.report(x); }); };
        body.appendChild(QM.field('Settlement', mode));
        wrap.appendChild(QM.card(v.name + ' (' + v.code + ')', body));
      });
      return wrap;
    });
  });

  /* ================================================================ user management (Super Admin) */

  // A member of staff with a username (and an email when they have one of their own), owner request 2026-12-16.
  /**
   * Partner + branch pickers. allMode() true (a technician): blank = "All partners" / "All branches"
   * (owner request 2026-12-28); otherwise blank asks for a choice.
   */
  function scopePickers(vendorId, branchId, allMode) {
    var vendor = select([{ value: '', label: '' }], '');
    var branch = select([{ value: '', label: '' }], '');
    var byId = {};
    function fillBranches(keep) {
      while (branch.options.length) branch.remove(0);
      var o0 = document.createElement('option'); o0.value = ''; branch.appendChild(o0);
      ((byId[vendor.value] || {}).branches || []).forEach(function (b) { var o = document.createElement('option'); o.value = b.branchId; o.textContent = b.name; branch.appendChild(o); });
      branch.value = keep || '';
      relabel();
    }
    function relabel() {
      var all = allMode();
      vendor.options[0].textContent = all ? 'All partners' : 'Not a partner role';
      branch.options[0].textContent = all ? (vendor.value ? 'All branches' : 'All branches of all partners') : (vendor.value ? 'Choose the branch' : 'Choose the store first');
      branch.disabled = all && !vendor.value;
    }
    QM.call('public.vendorContext', {}).then(function (v) {
      ((v && v.vendors) || []).forEach(function (x) { byId[x.vendorId] = x; var o = document.createElement('option'); o.value = x.vendorId; o.textContent = x.name; vendor.appendChild(o); });
      vendor.value = vendorId || '';
      fillBranches(branchId);
    });
    vendor.addEventListener('change', function () { fillBranches(''); });
    relabel();
    return { vendor: vendor, branch: branch, relabel: relabel };
  }

  function addStaffMember() {
    var body = el('div');
    var name = QM.input('text', '', 'Full name'); name.setAttribute('data-qm', 'add-name');
    var phone = QM.input('tel', '', '3312 3456'); phone.setAttribute('data-qm', 'add-phone');
    var roles = [['TECHNICIAN', 'Technician'], ['KIOSK_ADMIN', 'Branch admin'], ['KIOSK_AGENT', 'Staff'], ['VENDOR_STAFF', 'Partner staff'], ['VENDOR_MANAGER', 'Partner manager'], ['VENDOR_ADMIN', 'Partner admin'], ['ACCOUNTANT', 'Accountant'], ['QM_ADMIN', 'Qatar Mobile admin']];
    var role = select(roles.map(function (r) { return { value: r[0], label: r[1] }; }), 'TECHNICIAN'); role.setAttribute('data-qm', 'add-role');
    // A kiosk agent works at one kiosk: the store and the branch that host it (2026-12-17).
    // A technician: one partner and one branch, or all partners / all branches (owner 2026-12-28).
    function isKioskRole() { return role.value === 'KIOSK_AGENT' || role.value === 'KIOSK_ADMIN'; }
    function isTech() { return role.value === 'TECHNICIAN'; }
    var sp = scopePickers('', '', function () { return isTech(); });
    var vendor = sp.vendor, branch = sp.branch; vendor.setAttribute('data-qm', 'add-vendor'); branch.setAttribute('data-qm', 'add-branch');
    var vendorField = QM.field('Partner', vendor);
    var branchField = QM.field('Branch', branch);
    function showBranch() {
      var noPartner = role.value === 'ACCOUNTANT' || role.value === 'QM_ADMIN';
      vendorField.style.display = noPartner ? 'none' : '';
      branchField.style.display = isKioskRole() || isTech() ? '' : 'none';
      sp.relabel();
    }
    role.addEventListener('change', showBranch);
    var username = QM.input('text', '', 'e.g. rauf'); username.setAttribute('data-qm', 'add-username'); username.setAttribute('autocapitalize', 'none');
    var email = QM.input('email', '', 'Only if they have their own'); email.setAttribute('data-qm', 'add-email');
    body.appendChild(QM.field('Full name', name)); body.appendChild(QM.field('Mobile number', phone));
    body.appendChild(QM.field('Role', role)); body.appendChild(vendorField);
    body.appendChild(branchField); showBranch();
    body.appendChild(QM.field('Username', username, 'They sign in with it. 3 to 32 characters: lower-case letters, digits, dot, dash or underscore.'));
    body.appendChild(QM.field('Work email (optional)', email));
    body.appendChild(notice('After saving, use "Set password" on their row and tell them the username and password.'));
    QM.modal({ title: 'Add staff member', body: body, confirmLabel: 'Add', collect: function () {
      if (name.value.trim().length < 3) { QM.toast('Enter their full name.', 'danger'); return false; }
      if (!username.value.trim() && !email.value.trim()) { QM.toast('Give a username or a work email.', 'danger'); return false; }
      if (isKioskRole() && (!vendor.value || !branch.value)) { QM.toast('Choose the store and the branch.', 'danger'); return false; }
      var noPartner = role.value === 'ACCOUNTANT' || role.value === 'QM_ADMIN';
      return { mode: 'CREATE', fullName: name.value.trim(), phone: phone.value.trim(), role: role.value, vendorId: noPartner ? '' : vendor.value,
        branchId: isKioskRole() || isTech() ? branch.value : '', username: username.value.trim().toLowerCase(), email: email.value.trim() };
    } }).then(function (x) {
      if (!x) return;
      x.idempotencyKey = key();
      QM.call('admin.updateStaff', x).then(function (r) { if (QM.report(r)) QM.go('a-users'); });
    });
  }

  QM.route('a-users', function () {
    return QM.call('admin.staff', {}).then(function (res) {
      if (!res.ok) return QM.errorBlock(res.message);
      var wrap = el('div'); wrap.setAttribute('data-qm', 'users-page');
      wrap.appendChild(notice('Deactivate ends a person’s sessions at once and keeps every record. Delete is allowed only for accounts with no business history and never for yourself or the last active Super Admin; it removes the Supabase sign-in account too. The audit trail always keeps the history.'));
      var staff = res.staff || res.users || [];
      var meId = me().userId || me().principalId || '';
      var addBtn = QM.button('Add staff member', function () { addStaffMember(); }, 'small');
      addBtn.setAttribute('data-qm', 'user-add'); wrap.appendChild(row([addBtn], 'qmp-actions'));
      wrap.appendChild(QM.card('User accounts (' + staff.length + ')', QM.table([
        { key: 'name', label: 'Name', render: function (u) { var d = el('div'); d.appendChild(el('div', 'strong', u.name)); d.appendChild(el('div', 'small muted mono', u.userId)); return d; } },
        { key: 'roleLabel', label: 'Role', render: function (u) {
          var d = el('div'); d.appendChild(el('div', null, u.roleLabel));
          var where = [u.vendorName, u.branchName].filter(Boolean).join(' · ');
          if (u.role === 'TECHNICIAN') where = !u.vendorName ? 'All partners' : u.vendorName + ' · ' + (u.branchName || 'All branches');
          var w = el('div', 'small muted', where); if (u.role === 'TECHNICIAN') w.setAttribute('data-qm', 'user-tech-where'); d.appendChild(w); return d; } },
        { key: 'contact', label: 'Sign-in · contact', render: function (u) { var d = el('div'); d.appendChild(el('div', null, u.email || '')); if (u.username) d.appendChild(el('div', 'small mono', 'Username: ' + u.username)); d.appendChild(el('div', 'small muted', u.phone)); return d; } },
        { key: 'status', label: 'Status', render: function (u) { return pill(u.status === 'ACTIVE' ? 'Active' : u.status === 'DISABLED' ? 'Deactivated' : u.status, u.status === 'ACTIVE' ? 'ok' : u.status === 'DISABLED' ? 'danger' : 'warn'); } },
        { key: 'x', label: '', render: function (u) {
          var d = el('div', 'qmp-rowact');
          var life = function (op, reasonNeeded) {
            var body = el('div'); var reason = el('textarea'); reason.rows = 2;
            body.appendChild(el('p', null, op === 'DEACTIVATE' ? 'Deactivate ' + u.name + '? Their sessions end immediately; history is kept.' : 'Reactivate ' + u.name + '?'));
            body.appendChild(QM.field('Reason (recorded)', reason));
            var idem = key();
            QM.modal({ title: op === 'DEACTIVATE' ? 'Deactivate account' : 'Reactivate account', body: body, confirmLabel: op === 'DEACTIVATE' ? 'Deactivate' : 'Reactivate', collect: function () { if (reasonNeeded && !reason.value.trim()) { QM.toast('Give a reason.', 'danger'); return false; } return { reason: reason.value.trim() }; } })
              .then(function (x) { if (!x) return; QM.call('admin.userLifecycle', { userId: u.userId, op: op, reason: x.reason, idempotencyKey: idem }).then(function (r) { if (QM.report(r)) QM.go('a-users'); }); });
          };
          if (u.status === 'ACTIVE' && u.userId !== meId) { var b1 = small('Deactivate', function () { life('DEACTIVATE', true); }, 'danger'); b1.setAttribute('data-qm', 'user-deactivate'); d.appendChild(b1); }
          if (u.status === 'DISABLED') d.appendChild(small('Reactivate', function () { life('REACTIVATE', false); }));
          if (u.status === 'ACTIVE' && u.userId !== meId) {
            var bp = small('Set password', function () {
              if (!u.email && !u.username) { QM.toast('Give this person a work email or a username first — staff sign in with it and a password.', 'danger'); return; }
              var body = el('div');
              body.appendChild(el('p', null, 'New password for ' + u.name + ' (' + (u.email || 'username ' + u.username) + '). Tell them this password; every earlier sign-in of theirs ends.'));
              var pw = QM.input('password', '', 'At least 6 characters');
              pw.setAttribute('autocomplete', 'new-password'); pw.setAttribute('data-qm', 'staff-new-password');
              var pw2 = QM.input('password', '', 'Repeat the password');
              pw2.setAttribute('autocomplete', 'new-password');
              var show = el('label', 'small'); var cb = document.createElement('input'); cb.type = 'checkbox';
              cb.onchange = function () { pw.type = pw2.type = cb.checked ? 'text' : 'password'; };
              show.appendChild(cb); show.appendChild(document.createTextNode(' Show password'));
              body.appendChild(QM.field('New password', pw)); body.appendChild(QM.field('Repeat', pw2)); body.appendChild(show);
              QM.modal({ title: 'Set password', body: body, confirmLabel: 'Set password', collect: function () {
                var v = pw.value;
                if (v.length < 6) { QM.toast('At least 6 characters.', 'danger'); return false; }
                if (v !== pw2.value) { QM.toast('The two passwords are not the same.', 'danger'); return false; }
                return v;
              } }).then(function (v) {
                if (!v) return;
                QM.call('admin.setStaffPassword', { userId: u.userId, password: v }).then(function (r) { QM.report(r); });
              });
            });
            bp.setAttribute('data-qm', 'user-set-password'); d.appendChild(bp);
            // Username for staff without an email of their own (owner request 2026-12-16).
            var bu = small(u.username ? 'Username' : 'Add username', function () {
              var body = el('div');
              body.appendChild(el('p', null, u.name + ' can sign in with this username and a password' + (u.email ? ' (as well as with ' + u.email + ').' : '.') + (u.username && !u.email ? ' Changing it ends their sign-in; set a new password afterwards.' : '')));
              var inp = QM.input('text', u.username || '', 'e.g. rauf'); inp.setAttribute('data-qm', 'user-username'); inp.setAttribute('autocapitalize', 'none');
              body.appendChild(QM.field('Username', inp, '3 to 32 characters: lower-case letters, digits, dot, dash or underscore.'));
              QM.modal({ title: 'Username for ' + u.name, body: body, confirmLabel: 'Save', collect: function () { return { username: inp.value.trim().toLowerCase() }; } })
                .then(function (x) { if (!x) return; QM.call('admin.updateStaff', { userId: u.userId, username: x.username, idempotencyKey: key() }).then(function (r) { if (QM.report(r)) QM.go('a-users'); }); });
            });
            bu.setAttribute('data-qm', 'user-edit-username'); d.appendChild(bu);
            // Where a technician works: one partner / branch, or all (owner request 2026-12-28).
            if (u.role === 'TECHNICIAN' && u.userId !== meId) {
              var bt = small('Partner & branch', function () {
                var body = el('div');
                body.appendChild(el('p', null, u.name + ' inspects and receives the trade-ins of this partner and branch only. Choose "All partners" or "All branches" for everything. Saving ends their sign-in; they sign in again.'));
                var p2 = scopePickers(u.vendorId, u.branchId, function () { return true; });
                p2.vendor.setAttribute('data-qm', 'tech-scope-vendor'); p2.branch.setAttribute('data-qm', 'tech-scope-branch');
                body.appendChild(QM.field('Partner', p2.vendor)); body.appendChild(QM.field('Branch', p2.branch));
                QM.modal({ title: 'Partner & branch for ' + u.name, body: body, confirmLabel: 'Save', collect: function () { return { vendorId: p2.vendor.value, branchId: p2.vendor.value ? p2.branch.value : '' }; } })
                  .then(function (x) { if (!x) return; QM.call('admin.updateStaff', { userId: u.userId, vendorId: x.vendorId, branchId: x.branchId, idempotencyKey: key() }).then(function (r) { if (QM.report(r)) QM.go('a-users'); }); });
              });
              bt.setAttribute('data-qm', 'user-tech-scope'); d.appendChild(bt);
            }
          }
          if (u.userId !== meId) {
            var bd = small('Delete', function () {
              QM.call('admin.userDeletionCheck', { userId: u.userId }).then(function (chk) {
                if (!QM.report(chk)) return;
                var body = el('div');
                if (!chk.canDelete) {
                  chk.reasons.forEach(function (r) { body.appendChild(notice(r, 'warn')); });
                  if (chk.canDeactivate) body.appendChild(el('p', null, 'Deactivate the account instead.'));
                  return QM.modal({ title: 'Cannot delete ' + u.name, body: body, confirmLabel: chk.canDeactivate ? 'Deactivate instead' : 'OK' }).then(function (y) { if (y && chk.canDeactivate) life('DEACTIVATE', true); });
                }
                var conf = QM.input('text', '', u.userId); conf.setAttribute('data-qm', 'user-delete-confirm');
                var reason = el('textarea'); reason.rows = 2;
                body.appendChild(notice('This permanently deletes ' + u.name + ' and their sign-in account. The audit history is kept.', 'danger'));
                body.appendChild(QM.field('Type ' + u.userId + ' to confirm', conf)); body.appendChild(QM.field('Reason (recorded)', reason));
                var idem = key();
                QM.modal({ title: 'Delete ' + u.name + '?', body: body, confirmLabel: 'Delete permanently', collect: function () { if (conf.value.trim() !== u.userId) { QM.toast('Type the user id exactly.', 'danger'); return false; } return { reason: reason.value.trim() }; } })
                  .then(function (x) { if (!x) return; QM.call('admin.userLifecycle', { userId: u.userId, op: 'DELETE', confirm: u.userId, reason: x.reason, idempotencyKey: idem }).then(function (r) { if (QM.report(r)) QM.go('a-users'); }); });
              });
            });
            bd.setAttribute('data-qm', 'user-delete'); d.appendChild(bd);
          }
          return d;
        } }
      ], staff)));
      return wrap;
    });
  });

  /* ================================================================ technician: awaiting customer */

  QM.route('t-ack', function () {
    return QM.call('tech.queues', {}).then(function (res) {
      if (!res.ok) return QM.errorBlock(res.message);
      var rows = res.awaitingCustomerAck || [];
      var wrap = el('div');
      wrap.appendChild(notice('The payout has been issued; the trade-in is completed for you only after the customer confirms receipt.'));
      if (!rows.length) { wrap.appendChild(QM.emptyBlock('Nothing waiting', 'Every issued payout has been confirmed.')); return wrap; }
      wrap.appendChild(QM.card('Awaiting customer confirmation (' + rows.length + ')', QM.table([
        { key: 'tradeInId', label: 'Trade-in' }, { key: 'vendorName', label: 'Vendor' }, { key: 'device', label: 'Device' },
        { key: 'customerValue', label: 'Value', numeric: true, render: function (r) { return QM.money(r.customerValue); } },
        { key: 'statusLabel', label: 'Status', render: function (r) { return pill(r.statusLabel, /not received/i.test(r.statusLabel) ? 'danger' : 'warn'); } },
        { key: 'x', label: '', render: function (r) { return small('Order', function () { openDoc('docs.get', { type: 'ORDER', id: r.tradeInId }); }); } }
      ], rows)));
      return wrap;
    });
  });

  /* ================================================================ styles */

  var css = document.createElement('style');
  css.textContent = [
    '.qmp-row{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap}.qmp-row.qmp-check{align-items:flex-start;flex-wrap:nowrap;margin:.6rem 0}.qmp-row.qmp-check input{margin-top:.25rem;flex:0 0 auto}',
    '.qmp-filters{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:.6rem .9rem;align-items:end}.qmp-filters .field{margin:0}.qmp-filter-actions{grid-column:1/-1}',
    '.qmp-toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.75rem 1rem;margin:0 0 1rem}.qmp-actions{gap:.5rem;flex-wrap:nowrap}.qmp-toolinfo{display:flex;flex-direction:column;gap:.15rem;min-width:0}.qmp-summary{font-size:.95rem;color:var(--ink)}.qmp-selinfo{font-size:.85rem;color:var(--ink-soft)}.qmp-link{color:var(--accent-ink);cursor:pointer}',
    '.qmp-pagehead{display:none;align-items:center;gap:.5rem;font-size:.9rem;color:var(--ink-soft);margin:0 0 .75rem;cursor:pointer}@media (max-width:720px){.qmp-pagehead{display:flex}}' +
    '.qmp-pager{margin-top:1rem;padding-top:.9rem;border-top:1px solid var(--line)}.qmp-pager .qmp-row{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap}.qmp-pager select{min-height:36px;padding:.25rem .6rem;font-size:.84rem}',
    '.qmp-rowact{display:flex;gap:.3rem;flex-wrap:wrap;justify-content:flex-end}.qmp-filtersum,.qmp-totals{display:flex;flex-wrap:wrap;gap:.3rem 1.2rem;font-size:.88rem;color:var(--ink-soft);margin:.2rem 0 .7rem}.qmp-totals{color:var(--ink);margin-top:.7rem}',
    '.qmp-pick p{margin:.2rem 0}.qmp-choice{display:flex;gap:.7rem;align-items:flex-start;border:1px solid var(--line);border-radius:10px;padding:.7rem .8rem;margin:.5rem 0;cursor:pointer}',
    '.qmp-choice:has(input:checked){border-color:var(--accent);background:var(--accent-soft)}.qmp-choice input{margin-top:.3rem}.qmp-choice-t{display:flex;flex-direction:column;gap:.1rem}.qmp-choice-t small{color:var(--ink-soft)}',
    '.qmp-ar{color:var(--accent-ink);font-size:.92em;margin-inline-start:.45em}.qmp-pager select{width:auto;min-width:140px}.qmp-filters select,.qmp-filters input{width:100%}',
    '.qmp-nlist{display:flex;flex-direction:column;gap:.6rem}.qmp-ncard{border:1px solid var(--line);border-radius:12px;padding:.8rem .9rem;background:#fff}',
    '.qmp-ncard.qmp-pending{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}.qmp-ncard.qmp-confirmed{border-color:#BFE3CE}.qmp-ncard.qmp-not_received{border-color:#F2C1BE}.qmp-ncard.qmp-superseded{opacity:.65}',
    '.qmp-nhead{display:flex;justify-content:space-between;gap:.6rem;align-items:flex-start;margin-bottom:.55rem}.qmp-ntitle{display:flex;flex-direction:column;gap:.15rem;min-width:0}.qmp-ntitle strong{line-height:1.35}.qmp-ntitle-ar{color:var(--ink-soft);font-size:.92rem;line-height:1.5}.qmp-ndate{white-space:nowrap;font-size:.8rem}.qmp-ar-line{margin-top:.3rem;color:var(--ink-soft)}.qmp-nnote{font-size:.84rem;color:var(--ink-soft);margin:.2rem 0 .6rem;display:flex;flex-direction:column;gap:.2rem}.qmp-paidby{margin-top:.8rem;margin-bottom:0}.qmp-paidby strong{display:block}.qmp-muted{color:var(--ink-faint);font-size:.82rem}',
    '.qmp-nkv>div{display:flex;justify-content:space-between;gap:.8rem;padding:.25rem 0;border-bottom:1px dotted var(--line);font-size:.9rem}.qmp-nkv>div span:first-child{color:var(--ink-soft)}.qmp-nkv>div span:last-child{text-align:end;font-weight:500}',
    '.qmp-ins{background:var(--accent-soft);border-radius:8px;padding:.55rem .7rem;margin:.55rem 0;font-size:.9rem}.qmp-nact{display:flex;gap:.4rem;flex-wrap:wrap;margin-top:.6rem}',
    '.qmp-confirm{border-top:1px solid var(--line);margin-top:.6rem;padding-top:.6rem}.qmp-confirm textarea{width:100%;margin-bottom:.4rem}.hidden{display:none!important}',
    '.qmp-banner{display:flex;align-items:center;justify-content:space-between;gap:.8rem;background:var(--accent-soft);border:1px solid var(--accent-line);border-radius:12px;padding:.7rem .9rem;margin:.6rem 0;font-weight:600}.qmp-banner .btn{flex-shrink:0;white-space:nowrap}',
    '.qmp-issue .qmp-nkv{margin-bottom:.7rem}',
    '.qmp-methods{display:flex;flex-direction:column;gap:.5rem}.qmp-method{display:flex;gap:.7rem;align-items:flex-start;border-bottom:1px solid var(--line);padding:.5rem 0;flex-wrap:wrap}.qmp-method input[type=checkbox]{margin-top:.3rem;transform:scale(1.15)}.qmp-method-t{flex:1;min-width:220px}',
    '.qmp-vcard{border:1px solid var(--line);border-radius:14px;padding:1rem;background:#fff;margin-top:.8rem;max-width:560px}.qmp-vcard.qmp-valid{border-color:#BFE3CE}.qmp-vnum{font-size:1.2rem;font-weight:700;letter-spacing:.08em}.qmp-vamt{font-size:2rem;font-weight:800;margin:.3rem 0 .6rem}',
    '.qmp-video{width:100%;max-width:420px;border-radius:10px;margin-top:.6rem;background:#000}',
    '@media (max-width:720px){.qmp-filters{grid-template-columns:repeat(2,minmax(0,1fr))}.qmp-rowact{justify-content:flex-start}}' +
    // Phones: a plain 1fr column cannot shrink below its widest control (a select or date field), so the
    // right-hand filters were cut off at the card edge. minmax(0,1fr) and full-width controls keep them inside.
    '.qmp-filters input,.qmp-filters select{width:100%;min-width:0;max-width:100%;box-sizing:border-box}' +
    // Orders table: references, dates, phones and IMEIs stay on one line; the row's buttons sit in one
    // line in a column pinned to the right edge (same header colour as the other columns).
    '.qmp-nowrap{white-space:nowrap}.qmp-rowact{flex-wrap:nowrap;align-items:center;justify-content:flex-start}.qmp-rowact .btn{white-space:nowrap}' +
    '.qmp-sub{display:flex;align-items:center;gap:.35rem;flex-wrap:wrap;margin-top:.3rem}' +
    'th.qmp-checkcol{width:1%;padding-right:0}th.qmp-checkcol input{vertical-align:middle}' +
    '@media (min-width:721px){.table-wrap td:has(> .qmp-rowact),.table-wrap tr > th:last-child{position:sticky;right:0;z-index:1}' +
      '.table-wrap td:has(> .qmp-rowact){background:var(--surface);box-shadow:-10px 0 10px -10px rgba(15,23,42,.22)}' +
      '.table-wrap tbody tr:hover td:has(> .qmp-rowact){background:var(--canvas-warm)}' +
      '.table-wrap tr > th:last-child{background:var(--canvas-warm)}}' +
    // Menu button and its list (Print, Export, More).
    '.qmp-menubtn{display:inline-flex;align-items:center;gap:.4rem}.qmp-menubtn::after{content:"";width:.42rem;height:.42rem;border-right:1.6px solid currentColor;border-bottom:1.6px solid currentColor;transform:translateY(-2px) rotate(45deg);opacity:.7}' +
    '.qmp-menubtn[aria-expanded="true"]{border-color:var(--ink-soft)}' +
    '.qmp-menu{position:fixed;z-index:1000;min-width:220px;padding:.3rem;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:0 10px 30px rgba(15,23,42,.14)}' +
    '.qmp-menuitem{display:block;width:100%;text-align:start;padding:.55rem .75rem;border:0;background:none;border-radius:7px;font:inherit;font-size:.88rem;color:var(--ink);cursor:pointer;white-space:nowrap}' +
    '.qmp-menuitem:hover,.qmp-menuitem:focus-visible{background:var(--canvas-warm);outline:none}' +
    '@media (max-width:720px){.qmp-toolbar{align-items:stretch}.qmp-actions{width:100%}.qmp-actions .qmp-menubtn{flex:1;justify-content:center}.qmp-rowact{justify-content:flex-start}}'
  ].join('\n');
  document.head.appendChild(css);
})();
