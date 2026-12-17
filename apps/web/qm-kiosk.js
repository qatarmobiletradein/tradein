/*
 * qm-kiosk.js — the kiosk workspace (Kiosk Management System, phase 1, owner approval 2026-12-17).
 *
 *   /kiosk            the kiosk sign-in page: staff sign-in only (username or work email + password), no website.
 *   portal "kiosk"    what a kiosk agent sees after signing in, wherever they signed in: one home screen with the
 *                     three kiosk services. Trade-in works now; Repair and Screen protection are the next phases.
 *
 * Trade-in at the kiosk: the staff member finds the customer by mobile number (or registers them), then fills
 * the SAME trade-in screens as the website (route c-new) for them. Two calls are pointed elsewhere while the kiosk
 * is open: customer.estimate → public.estimate (same figure), and "Confirm trade-in" → kiosk.completeTradeIn: the
 * customer agrees at the counter, the device is received and the receipt for the partner's counter prints. No owner
 * approval, no action by the customer (owner decision 2026-12-17). The kiosk admin may change the value, with a
 * reason, and manages the kiosk's own staff.
 *
 * A shared tablet: the session ends after 15 minutes without a touch or a key.
 */
(function () {
  'use strict';
  if (!window.QM || typeof QM.portal !== 'function') return;

  var KIOSK_PATH = /^\/kiosk\/?$/i;
  var IDLE_MS = 15 * 60 * 1000;

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; }
  function signedIn() { return !!(QM.state && QM.state.token); }

  var css = [
    '.kq{min-height:100vh;background:#fff;color:var(--ink)}',
    '.kq-top{display:flex;align-items:center;gap:14px;padding:12px 20px;border-bottom:1px solid var(--line);position:sticky;top:0;background:#fff;z-index:5}',
    '.kq-top .qm-logo{width:40px;height:40px}.kq-top .qm-wordmark{width:112px;height:32px}',
    '.kq-place{display:flex;flex-direction:column;line-height:1.25;margin-left:6px}.kq-place b{font-size:15px;color:var(--navy)}.kq-place span{font-size:13px;color:var(--ink-soft)}',
    '.kq-top .kq-sp{flex:1}.kq-agent{font-size:14px;color:var(--ink-soft)}.kq-top .btn{white-space:nowrap;flex:none}',
    '.kq-main{max-width:980px;margin:0 auto;padding:24px 20px 48px}',
    '.kq-h1{font-size:24px;font-weight:700;color:var(--navy);margin:4px 0 4px}.kq-sub{color:var(--ink-soft);margin:0 0 20px}',
    '.kq-tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-bottom:28px}',
    '@media (max-width:760px){.kq-tiles{grid-template-columns:1fr}}',
    '.kq-tile{display:flex;flex-direction:column;align-items:flex-start;gap:6px;text-align:left;border:1px solid var(--line);border-radius:var(--radius-lg,16px);background:#fff;padding:22px;min-height:150px;cursor:pointer;font:inherit;color:inherit}',
    '.kq-tile:hover{border-color:var(--accent,#17B3CF)}.kq-tile:focus-visible{outline:3px solid var(--accent,#17B3CF);outline-offset:2px}',
    '.kq-tile .kq-ic{width:44px;height:44px;border-radius:12px;background:#E8F7FB;color:var(--navy);display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:700}',
    '.kq-tile b{font-size:19px;color:var(--navy)}.kq-tile span{font-size:14px;color:var(--ink-soft)}',
    '.kq-tile[disabled]{cursor:default;opacity:.6}.kq-tile[disabled]:hover{border-color:var(--line)}',
    '.kq-soon{display:inline-block;font-size:12px;font-weight:600;color:var(--ink-soft);background:#F1F4F7;border-radius:999px;padding:2px 10px}',
    '.kq-card{border:1px solid var(--line);border-radius:var(--radius-lg,16px);padding:20px;background:#fff;margin-bottom:16px}',
    '.kq-row{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap}.kq-row .field{flex:1;min-width:220px;margin:0}.kq-row .btn{min-height:44px;flex:none}',
    '.kq-result:not(:empty){margin-top:20px;padding-top:20px;border-top:1px solid var(--line)}.kq-result h3{margin:0 0 6px;font-size:17px;color:var(--navy)}.kq-result .field{margin-bottom:14px}',
    '.kq-card h2.kq-h2{margin:0 0 14px;font-size:17px;color:var(--navy)}',
    '.kq-kv{display:grid;grid-template-columns:140px 1fr;gap:6px 12px;font-size:15px}.kq-kv dt{color:var(--ink-soft)}.kq-kv dd{margin:0;font-weight:600}',
    '.kq-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}',
    '.kq-back{background:none;border:0;color:var(--accent-ink,#0E7C93);font:inherit;cursor:pointer;padding:0;margin-bottom:12px}',
    '.kq-msg{margin-bottom:12px}',
    '.kq-done{text-align:center;padding:12px 0 4px}.kq-done .tick{width:56px;height:56px;border-radius:50%;background:var(--ok-bg);color:var(--ok);font-size:28px;display:flex;align-items:center;justify-content:center;margin:0 auto 10px}',
    '.kq-signin{min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fff;padding:24px}',
    '.kq-signin .kq-box{width:100%;max-width:420px;border:1px solid var(--line);border-radius:var(--radius-lg,16px);padding:28px}',
    '.kq-signin .kq-brand{display:flex;align-items:center;gap:10px;margin-bottom:18px}.kq-signin .qm-logo{width:44px;height:44px}.kq-signin .qm-wordmark{width:124px;height:35px}',
    '.kq-signin h1{font-size:22px;color:var(--navy);margin:0 0 4px}.kq-signin .kq-sub{margin-bottom:16px}',
    '.kq .qs-flow{background:transparent}',
    '.kq-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}',
    '@media (max-width:640px){.kq-row .btn,.kq-actions .btn{flex:1 1 auto}.kq-top{padding:10px 14px;gap:10px}.kq-top .qm-wordmark,.kq-agent{display:none}.kq-place b{font-size:14px}.kq-main{padding:18px 14px 40px}.kq-kv{grid-template-columns:110px 1fr}}'
  ].join('\n');
  var style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);

  /* ================================================================ /kiosk: staff sign-in only */
  function buildSignIn() {
    var root = document.getElementById('root');
    if (!root || !window.QMStaffSignIn) return;
    QM.clear(root);
    var page = el('div', 'kq-signin'); var box = el('div', 'kq-box');
    var brand = el('div', 'kq-brand'); brand.appendChild(el('span', 'qm-logo')); brand.appendChild(el('span', 'qm-wordmark'));
    box.appendChild(brand);
    box.appendChild(el('h1', null, 'Kiosk sign-in'));
    box.appendChild(el('p', 'kq-sub soft', 'For Qatar Mobile kiosk staff. Use the username and password your administrator gave you.'));
    var host = el('div'); host.setAttribute('data-qm', 'kiosk-signin'); box.appendChild(host);
    page.appendChild(box); root.appendChild(page);
    window.QMStaffSignIn.render(host, { kiosk: true });
  }
  if (KIOSK_PATH.test(location.pathname) && !signedIn()) buildSignIn();
  // After signing out on /kiosk the page reloads and 3.1 draws its sign-in card: draw the kiosk one instead.
  if (typeof window.buildAuthScreen === 'function') {
    var authScreen = window.buildAuthScreen;
    window.buildAuthScreen = function (mode) {
      if (KIOSK_PATH.test(location.pathname) && mode !== 'register') { buildSignIn(); return; }
      return authScreen.apply(this, arguments);
    };
  }

  /* ================================================================ the kiosk workspace */
  var K = { ctx: null, customer: null, main: null, active: false };

  function isKiosk() { return K.active && QM.state && QM.state.me && QM.state.me.portal === 'kiosk'; }
  function isAdmin() { return isKiosk() && QM.state.me.role === 'KIOSK_ADMIN'; }

  QM.portal('kiosk', function (me) {
    K.active = true;
    var root = document.getElementById('root');
    QM.clear(root);
    document.body.classList.add('kq-body');
    var app = el('div', 'kq');
    var top = el('header', 'kq-top');
    var home = el('a', null); home.href = '#'; home.style.display = 'flex'; home.style.alignItems = 'center'; home.style.gap = '8px';
    home.appendChild(el('span', 'qm-logo')); home.appendChild(el('span', 'qm-wordmark'));
    home.onclick = function (e) { e.preventDefault(); renderHome(); };
    top.appendChild(home);
    var place = el('div', 'kq-place'); var pb = el('b', null, 'Kiosk'); var ps = el('span', null, '');
    place.appendChild(pb); place.appendChild(ps); top.appendChild(place);
    top.appendChild(el('div', 'kq-sp'));
    top.appendChild(el('span', 'kq-agent', me.name || ''));
    var out = QM.button('Sign out', function () { QM.signOut(); }, 'secondary small');
    out.setAttribute('data-qm', 'kiosk-signout'); top.appendChild(out);
    app.appendChild(top);
    K.main = el('main', 'kq-main'); app.appendChild(K.main);
    root.appendChild(app);
    QM.call('kiosk.context', {}).then(function (c) {
      if (!c || !c.ok) return;
      K.ctx = c;
      pb.textContent = [c.vendorName, c.branchName].filter(Boolean).join(' – ') || 'Kiosk';
      ps.textContent = 'Qatar Mobile kiosk';
    });
    startIdleTimer();
    renderHome();
  });

  function screen(title, sub, back) {
    QM.clear(K.main);
    window.scrollTo(0, 0);
    if (back) { var b = el('button', 'kq-back', '‹ ' + back.label); b.type = 'button'; b.onclick = back.go; K.main.appendChild(b); }
    K.main.appendChild(el('h1', 'kq-h1', title));
    if (sub) K.main.appendChild(el('p', 'kq-sub', sub));
    return K.main;
  }

  function tile(icon, title, sub, onClick, soon) {
    var t = el('button', 'kq-tile'); t.type = 'button';
    var i = el('span', 'kq-ic', icon); t.appendChild(i);
    t.appendChild(el('b', null, title)); t.appendChild(el('span', null, sub));
    if (soon) { t.disabled = true; t.appendChild(el('span', 'kq-soon', soon)); } else t.onclick = onClick;
    return t;
  }

  function renderHome() {
    K.customer = null;
    var m = screen('Good to see you' + (QM.state.me && QM.state.me.name ? ', ' + String(QM.state.me.name).split(' ')[0] : ''), 'Choose a service for the customer at the counter.');
    var tiles = el('div', 'kq-tiles');
    var ti = tile('⇄', 'Trade-in', 'Value the device, receive it and print the receipt.', renderCustomerStep);
    ti.setAttribute('data-qm', 'kiosk-tradein'); tiles.appendChild(ti);
    tiles.appendChild(tile('⚙', 'Repair', 'Job cards, quotes and device collection.', null, 'Coming next'));
    tiles.appendChild(tile('▣', 'Screen protection', 'Products, fitting and sales.', null, 'Coming soon'));
    m.appendChild(tiles);
    if (isAdmin()) {
      var adm = el('div', 'kq-actions'); adm.style.margin = '0 0 24px';
      var sb = QM.button('Kiosk staff', renderStaff, 'secondary'); sb.setAttribute('data-qm', 'kiosk-staff');
      adm.appendChild(sb); m.appendChild(adm);
    }
    var card = el('div', 'kq-card');
    card.appendChild(el('h2', 'kq-h2', 'Trade-ins at this kiosk (last 30 days)'));
    var list = el('div'); list.appendChild(QM.loadingBlock ? QM.loadingBlock() : el('p', 'soft', 'Loading…'));
    card.appendChild(list); m.appendChild(card);
    QM.call('kiosk.tradeIns', {}).then(function (res) {
      QM.clear(list);
      if (!res || !res.ok) { list.appendChild(el('p', 'soft', (res && res.message) || 'The list could not be loaded.')); return; }
      if (!res.tradeIns.length) { list.appendChild(el('p', 'soft', 'No trade-ins from this kiosk yet.')); return; }
      var sc = el('div', 'kq-scroll'); list.appendChild(sc);
      sc.appendChild(QM.table([
        { key: 'tradeInId', label: 'Reference' },
        { key: 'createdAt', label: 'Date' },
        { key: 'customer', label: 'Customer' },
        { key: 'device', label: 'Device' },
        { key: 'statusLabel', label: 'Status' },
        { key: 'value', label: 'Value', render: function (r) { return QM.money(r.value) + ' ' + res.currency + (r.valueIsFinal ? '' : ' (est.)'); } }
      ], res.tradeIns));
    });
  }

  /* ---------------------------------------------------------------- trade-in: 1. the customer */
  function message(host, text, kind) { QM.clear(host); if (text) host.appendChild(el('div', 'notice ' + (kind || 'danger'), text)); }

  function renderCustomerStep() {
    K.customer = null;
    var m = screen('Trade-in · Customer', 'Ask for the customer’s mobile number.', { label: 'Home', go: renderHome });
    var card = el('div', 'kq-card');
    var msg = el('div', 'kq-msg'); card.appendChild(msg);
    var row = el('div', 'kq-row');
    var phone = QM.input('tel', '', '3312 3456'); phone.setAttribute('data-qm', 'kiosk-phone'); phone.setAttribute('inputmode', 'numeric');
    row.appendChild(QM.field('Customer mobile number', phone));
    var find = QM.button('Find customer', go); find.setAttribute('data-qm', 'kiosk-find');
    row.appendChild(find);
    card.appendChild(row);
    var result = el('div', 'kq-result'); card.appendChild(result);
    m.appendChild(card);
    phone.onkeydown = function (e) { if (e.key === 'Enter') go(); };
    phone.focus();

    function go() {
      message(msg, '');
      QM.clear(result);
      find.disabled = true;
      QM.call('kiosk.findCustomer', { phone: phone.value }).then(function (res) {
        find.disabled = false;
        if (!res || !res.ok) { message(msg, (res && res.message) || 'Could not search.'); return; }
        if (res.found) showFound(result, res.customer); else showRegister(result, res.phone, msg);
      });
    }
  }

  function kv(rows) {
    var d = el('dl', 'kq-kv');
    rows.forEach(function (r) { if (!r[1]) return; d.appendChild(el('dt', null, r[0])); d.appendChild(el('dd', null, r[1])); });
    return d;
  }

  function showFound(host, c) {
    host.appendChild(el('h3', null, 'Customer found'));
    host.appendChild(kv([['Name', c.name], ['Mobile', c.phone], ['Email', c.email]]));
    var a = el('div', 'kq-actions');
    var go = QM.button('Continue with ' + c.name, function () { startFlow(c); }); go.setAttribute('data-qm', 'kiosk-continue');
    a.appendChild(go);
    host.appendChild(a);
  }

  function showRegister(host, phoneText, msg) {
    host.appendChild(el('h3', null, 'New customer'));
    host.appendChild(el('p', 'soft', 'No account uses ' + phoneText + '. Register the customer to continue.'));
    var name = QM.input('text', '', 'Full name'); name.setAttribute('data-qm', 'kiosk-name');
    var email = QM.input('email', '', 'Optional'); email.setAttribute('data-qm', 'kiosk-email');
    host.appendChild(QM.field('Full name', name));
    host.appendChild(QM.field('Email (optional)', email));
    var a = el('div', 'kq-actions');
    var reg = QM.button('Register and continue', function () {
      reg.disabled = true;
      QM.call('kiosk.registerCustomer', { fullName: name.value, phone: phoneText, email: email.value, idempotencyKey: key() }).then(function (res) {
        reg.disabled = false;
        if (!res || !res.ok) { message(msg, (res && res.message) || 'Could not register the customer.'); return; }
        startFlow(res.customer);
      });
    });
    reg.setAttribute('data-qm', 'kiosk-register');
    a.appendChild(reg); host.appendChild(a);
    name.focus();
  }

  function key() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'k-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  }

  /* ---------------------------------------------------------------- trade-in: 2. the device (the website's screens) */
  function startFlow(c) {
    K.customer = c;
    var m = screen('Trade-in · ' + c.name, c.phone + ' · the customer answers, you enter.', { label: 'Change customer', go: renderCustomerStep });
    var cx = el('div', 'cx qs-flow'); var content = el('main', 'cx-main'); content.id = 'content';
    cx.appendChild(content); m.appendChild(cx);
    QM.go('c-new');
    placeAtKiosk(0);
  }

  // The kiosk is the shop and the branch: both steps are left out (the server places the trade-in there anyway).
  function placeAtKiosk(tries) {
    var F = window.F;
    var host = document.getElementById('flow');
    if (!F || !F.vendors || !host || !K.ctx) { if (tries < 60) setTimeout(function () { placeAtKiosk(tries + 1); }, 100); return; }
    F.vendorId = K.ctx.vendorId; F.vendorName = K.ctx.vendorName;
    F.branchId = K.ctx.branchId; F.branchName = K.ctx.branchName; F.branchAddress = K.ctx.address || '';
    F.qmLockedPlace = true;
    if (typeof window.flowGoToStep === 'function') window.flowGoToStep(host, 'brand');
  }

  function renderDone(res) {
    var c = K.customer || {};
    var m = screen('Trade-in complete', null, null);
    var card = el('div', 'kq-card kq-done');
    card.appendChild(el('div', 'tick', '✓'));
    card.appendChild(el('p', null, 'The device is received. Print the receipt and give it to the customer for the ' + ((K.ctx && K.ctx.vendorName) || 'partner') + ' counter.'));
    m.appendChild(card);
    var det = el('div', 'kq-card');
    det.appendChild(kv([
      ['Reference', res.tradeInId], ['Customer', c.name], ['Mobile', c.phone], ['Device', res.device],
      ['Value', QM.money(res.finalValue) + ' ' + (res.currency || '')], ['Grade', res.gradeName || res.grade]
    ]));
    var a = el('div', 'kq-actions');
    var pr = QM.button('Print receipt', function () { printReceipt(res.tradeInId); }); pr.setAttribute('data-qm', 'kiosk-print');
    a.appendChild(pr);
    var again = QM.button('New trade-in', renderCustomerStep, 'secondary'); again.setAttribute('data-qm', 'kiosk-again');
    a.appendChild(again);
    a.appendChild(QM.button('Home', renderHome, 'secondary'));
    det.appendChild(a);
    m.appendChild(det);
    printReceipt(res.tradeInId);
  }

  function printReceipt(id) {
    if (typeof QM.openDocument === 'function') return QM.openDocument('docs.get', { type: 'PAYOUT', id: id });
    return QM.call('docs.get', { type: 'PAYOUT', id: id }).then(function (r) { if (QM.report(r) && window.QMDocs) window.QMDocs.open([r.document]); });
  }

  // "Confirm trade-in": the customer agrees at the counter. The kiosk admin may change the value, with a reason.
  function confirmAtCounter(params) {
    return new Promise(function (resolve) {
      var F = window.F || {};
      var body = el('div');
      body.appendChild(el('p', null, (K.customer ? K.customer.name : 'The customer') + ' agrees to trade in the device for ' +
        QM.money(F.estimate || 0) + ' ' + ((K.ctx && K.ctx.currency) || 'QAR') + '. The device is received now and the receipt prints.'));
      var adj = null, why = null;
      if (isAdmin()) {
        adj = QM.input('number', '', 'e.g. -50 or 25'); adj.setAttribute('data-qm', 'kiosk-adjust');
        why = QM.input('text', '', 'Reason'); why.setAttribute('data-qm', 'kiosk-adjust-reason');
        body.appendChild(QM.field('Change the value (optional)', adj, 'Kiosk admin only. Added to or taken from the value above.'));
        body.appendChild(QM.field('Reason for the change', why));
      }
      QM.modal({ title: 'Complete the trade-in', body: body, confirmLabel: 'Customer agrees · receive device', collect: function () {
        var x = {};
        if (adj && adj.value.trim() && Number(adj.value) !== 0) {
          if (!why.value.trim()) { QM.toast('Give a reason for changing the value.', 'danger'); return false; }
          x.adjustment = adj.value.trim(); x.adjustmentReason = why.value.trim();
        }
        return x;
      } }).then(function (x) {
        if (!x) { resolve({ ok: false, cancelled: true, message: '' }); return; }
        var p = {}; Object.keys(params || {}).forEach(function (k) { p[k] = params[k]; });
        p.customerId = K.customer.customerId;
        if (x.adjustment) { p.adjustment = x.adjustment; p.adjustmentReason = x.adjustmentReason; }
        p.idempotencyKey = key();
        call.call(QM, 'kiosk.completeTradeIn', p).then(function (res) {
          if (!res || !res.ok) { resolve(res); return; }
          renderDone(res); // the kiosk draws its own confirmation; the website's must not follow
        });
      });
    });
  }

  /* ---------------------------------------------------------------- the kiosk admin's staff */
  function renderStaff() {
    var m = screen('Kiosk staff', 'Staff of this kiosk. They sign in at /kiosk with their username and password.', { label: 'Home', go: renderHome });
    var bar = el('div', 'kq-actions'); bar.style.marginTop = '0';
    var add = QM.button('Add kiosk agent', addAgent); add.setAttribute('data-qm', 'kiosk-staff-add');
    bar.appendChild(add); m.appendChild(bar);
    var card = el('div', 'kq-card'); var list = el('div'); card.appendChild(list); m.appendChild(card);
    QM.call('kiosk.staff', {}).then(function (res) {
      QM.clear(list);
      if (!QM.report(res)) return;
      var meId = QM.state.me.userId || QM.state.me.principalId || '';
      var sc = el('div', 'kq-scroll'); list.appendChild(sc);
      sc.appendChild(QM.table([
        { key: 'name', label: 'Name' },
        { key: 'roleLabel', label: 'Role' },
        { key: 'username', label: 'Sign-in', render: function (u) { return u.username || u.email || ''; } },
        { key: 'status', label: 'Status', render: function (u) { return u.status === 'ACTIVE' ? 'Active' : 'Deactivated'; } },
        { key: 'x', label: '', render: function (u) {
          var d = el('div', 'kq-actions'); d.style.margin = '0';
          if (u.role !== 'KIOSK_AGENT' || u.userId === meId) return d;
          var pw = QM.button('Set password', function () { setPassword(u); }, 'secondary small'); pw.setAttribute('data-qm', 'kiosk-staff-password');
          d.appendChild(pw);
          var on = u.status === 'ACTIVE';
          d.appendChild(QM.button(on ? 'Deactivate' : 'Reactivate', function () {
            QM.call('kiosk.saveStaff', { userId: u.userId, status: on ? 'DISABLED' : 'ACTIVE', idempotencyKey: key() }).then(function (r) { if (QM.report(r)) renderStaff(); });
          }, 'secondary small'));
          return d;
        } }
      ], res.staff || []));
    });
  }

  function addAgent() {
    var body = el('div');
    var name = QM.input('text', '', 'Full name'); name.setAttribute('data-qm', 'kiosk-staff-name');
    var phone = QM.input('tel', '', '3312 3456'); phone.setAttribute('data-qm', 'kiosk-staff-phone');
    var user = QM.input('text', '', 'e.g. rauf'); user.setAttribute('data-qm', 'kiosk-staff-username'); user.setAttribute('autocapitalize', 'none');
    body.appendChild(QM.field('Full name', name)); body.appendChild(QM.field('Mobile number', phone));
    body.appendChild(QM.field('Username', user, 'They sign in with it. 3 to 32 characters: lower-case letters, digits, dot, dash or underscore.'));
    QM.modal({ title: 'Add kiosk agent', body: body, confirmLabel: 'Add', collect: function () {
      if (name.value.trim().length < 3 || !user.value.trim()) { QM.toast('Enter the name and a username.', 'danger'); return false; }
      return { mode: 'CREATE', role: 'KIOSK_AGENT', fullName: name.value.trim(), phone: phone.value.trim(), username: user.value.trim().toLowerCase() };
    } }).then(function (x) {
      if (!x) return;
      x.idempotencyKey = key();
      QM.call('kiosk.saveStaff', x).then(function (r) { if (QM.report(r)) renderStaff(); });
    });
  }

  function setPassword(u) {
    var body = el('div');
    body.appendChild(el('p', null, 'New password for ' + u.name + ' (' + (u.username || u.email) + '). Tell them this password; every earlier sign-in of theirs ends.'));
    var pw = QM.input('password', '', 'At least 12 characters, letters and a number'); pw.setAttribute('data-qm', 'kiosk-staff-newpw');
    body.appendChild(QM.field('New password', pw));
    QM.modal({ title: 'Set password', body: body, confirmLabel: 'Set password', collect: function () {
      if (pw.value.length < 12) { QM.toast('At least 12 characters, with letters and a number.', 'danger'); return false; }
      return { password: pw.value };
    } }).then(function (x) {
      if (!x) return;
      QM.call('kiosk.setStaffPassword', { userId: u.userId, password: x.password }).then(function (r) { QM.report(r); });
    });
  }

  var call = QM.call;
  QM.call = function (action, params) {
    if (isKiosk()) {
      if (action === 'customer.estimate') return call.call(QM, 'public.estimate', params);
      if (action === 'customer.submitTradeIn') {
        if (!K.customer) return Promise.resolve({ ok: false, message: 'Find or register the customer first.' });
        return confirmAtCounter(params).then(function (res) {
          if (res && res.cancelled) return { ok: false, message: 'Not completed. Nothing was saved.' };
          return res;
        });
      }
    }
    return call.apply(QM, arguments);
  };

  /* ---------------------------------------------------------------- a shared tablet */
  var idleTimer = null;
  function startIdleTimer() {
    function reset() {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(function () { if (isKiosk()) QM.signOut(); }, IDLE_MS);
    }
    ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) { document.addEventListener(ev, reset, { passive: true }); });
    reset();
  }
})();
