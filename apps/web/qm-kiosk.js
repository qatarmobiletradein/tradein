/*
 * qm-kiosk.js — the kiosk workspace (Kiosk Management System, phase 1, owner approval 2026-12-17).
 *
 *   /kiosk            the kiosk sign-in page: staff sign-in only (username or work email + password), no website.
 *   portal "kiosk"    what a kiosk agent sees after signing in, wherever they signed in: one home screen with the
 *                     three kiosk services. Trade-in works now; Repair and Screen protection are the next phases.
 *
 * Trade-in at the kiosk (owner decisions 2026-12-17 and 2026-12-18): the staff member finds the customer by mobile
 * number (or registers them) and enters the device on the website's device screens (brand, model, storage, colour,
 * IMEI; no customer questions). The customer hands the device over and waits. The staff member is the technician AND
 * the receiver: the technician's own inspection screen (questions, battery, photographs — required), then the
 * customer's approval at the counter (kiosk.finishTradeIn: no owner approval, device received, receipt issued) and
 * the technical report and the receipt print. The kiosk admin may change the value, with a reason, and manages the
 * kiosk's own staff.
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
    '.kq-homehead{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin-bottom:8px}.kq-homehead .kq-hist-top{flex:0 1 440px;margin:4px 0 16px}.kq-hist-top input{font-size:14px;padding:10px 12px}',
    '@media (max-width:900px){.kq-homehead{flex-direction:column;gap:0}.kq-homehead .kq-hist-top{flex-basis:auto;width:100%}}',
    '.kq-hist{display:flex;gap:8px;margin:0 0 20px}.kq-hist input{flex:1;min-width:0;font-size:16px;padding:12px 14px}.kq-hist .btn{white-space:nowrap}',
    '@media (max-width:560px){.kq-hist{flex-wrap:wrap}.kq-hist input{flex-basis:100%}}',
    '.kq-hist-sum{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:4px 0 14px}.kq-chip{background:#E7F4F8;color:#0E5C7A;border-radius:999px;padding:3px 10px;font-size:13px}',
    '.kq-hlist{display:grid;gap:10px}.kq-hrow{border:1px solid #DCE3E8;border-radius:12px;padding:12px 14px;background:#fff;position:relative}.kq-htop{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:4px}.kq-href{font-family:ui-monospace,Menlo,Consolas,monospace}.kq-hamt{margin-left:auto}.kq-hdev{font-weight:600}.kq-hst{margin-top:4px}.kq-hact{margin-top:8px}',
    '.kq-kind{display:inline-block;border-radius:6px;padding:2px 8px;font-size:12px;font-weight:600;white-space:nowrap}.kq-TRADE_IN{background:#EAF7F0;color:#166534}.kq-REPAIR{background:#FFF4E0;color:#8A5A00}.kq-SCREEN_PROTECTION{background:#E7F4F8;color:#0E5C7A}',
    '.kq-tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-bottom:28px}',
    '@media (max-width:1000px){.kq-tiles{grid-template-columns:repeat(2,1fr)}}',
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
    box.appendChild(el('h1', null, 'Staff sign-in'));
    box.appendChild(el('p', 'kq-sub soft', 'For Qatar Mobile counter staff. Use the username and password your administrator gave you.'));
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
    var place = el('div', 'kq-place'); var pb = el('b', null, 'Qatar Mobile'); var ps = el('span', null, '');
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
      pb.textContent = [c.vendorName, c.branchName].filter(Boolean).join(' – ') || 'Qatar Mobile';
      ps.textContent = 'Qatar Mobile counter';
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

  /* History search (Shabeer's request 2026-12-22): the customer's mobile number or the device's IMEI / serial number shows
     every trade-in, screen protection and repair on it, at every counter of the partner. */
  function historyBar(value) {
    var f = el('form', 'kq-hist'); f.setAttribute('data-qm', 'history-form');
    var inp = QM.input('search', value || '', 'Mobile number or IMEI'); inp.setAttribute('data-qm', 'history-query');
    inp.setAttribute('autocomplete', 'off'); inp.setAttribute('aria-label', 'Customer mobile number or IMEI / serial number');
    var go = el('button', 'btn', 'Search'); go.type = 'submit'; go.setAttribute('data-qm', 'history-search');
    var cam = el('button', 'btn secondary', 'Scan IMEI'); cam.type = 'button'; cam.setAttribute('data-qm', 'history-scan');
    cam.onclick = function () {
      if (!window.QMImei || !QMImei.scan) { QM.toast('The camera is not available here. Type the IMEI.', 'danger'); return; }
      QMImei.scan().then(function (v) { var c = v && v[0]; c = c && (c.imei || c); if (c) renderHistory(String(c)); }, function (e) { if (e && e.code !== 'CANCELLED') QM.toast(e.message, 'danger'); });
    };
    f.onsubmit = function (e) { e.preventDefault(); var q = inp.value.trim(); if (q) renderHistory(q); else inp.focus(); };
    f.appendChild(inp); f.appendChild(go); f.appendChild(cam);
    return f;
  }

  function renderHistory(q) {
    var m = screen('Customer & device history', 'Trade-ins, screen protection and repairs at every counter, newest first.', { label: 'Home', go: renderHome });
    m.appendChild(historyBar(q));
    var box = el('div'); box.appendChild(QM.loadingBlock ? QM.loadingBlock() : el('p', 'soft', 'Searching…')); m.appendChild(box);
    QM.call('kiosk.history', { query: q }).then(function (res) {
      QM.clear(box);
      if (!res || !res.ok) { box.appendChild(el('p', 'kq-msg', (res && res.message) || 'The search failed.')); return; }
      var head = el('div', 'kq-hist-sum'); head.setAttribute('data-qm', 'history-summary');
      head.appendChild(el('b', null, (res.by === 'phone' ? 'Mobile ' : 'IMEI / serial ') + res.query));
      [['TRADE_IN', 'Trade-ins'], ['SCREEN_PROTECTION', 'Screen protection'], ['REPAIR', 'Repairs']].forEach(function (k) {
        head.appendChild(el('span', 'kq-chip', k[1] + ': ' + res.counts[k[0]]));
      });
      box.appendChild(head);
      if (!res.rows.length) { box.appendChild(el('p', 'soft', 'Nothing found for this ' + (res.by === 'phone' ? 'mobile number.' : 'IMEI / serial number.'))); return; }
      var S = window.QMKioskServices;
      var list = el('div', 'kq-hlist'); box.appendChild(list);
      res.rows.forEach(function (r) {
        var c = el('div', 'kq-hrow'); c.setAttribute('data-qm', 'history-row');
        var top = el('div', 'kq-htop');
        top.appendChild(el('span', 'kq-kind kq-' + r.kind, r.kindLabel));
        top.appendChild(el('b', 'kq-href', r.ref));
        top.appendChild(el('span', 'soft', r.date + ' \u00b7 ' + r.branchName));
        if (r.amount !== null) top.appendChild(el('b', 'kq-hamt', QM.money(r.amount) + ' ' + res.currency));
        c.appendChild(top);
        c.appendChild(el('div', 'kq-hdev', r.device + (r.imei ? ' \u00b7 ' + r.imei : '')));
        c.appendChild(el('div', 'soft', r.customerName + (r.customerPhone ? ' \u00b7 ' + r.customerPhone : '')));
        var st = el('div', 'kq-hst'); st.appendChild(el('b', null, r.statusLabel)); if (r.detail) st.appendChild(el('span', 'soft', ' \u00b7 ' + r.detail)); c.appendChild(st);
        var act = null;
        if (r.kind === 'TRADE_IN' && r.resumable && r.online) {
          act = QM.button('Start inspection', function () { inspectOnline(r.ref); }, 'small');
          act.setAttribute('data-qm', 'history-inspect-online');
        } else if (r.kind === 'TRADE_IN' && r.resumable) {
          act = QM.button('Continue', function () { K.customer = { name: r.customerName, phone: r.customerPhone }; startInspection(r.ref, null, r.device); }, 'small');
          act.setAttribute('data-qm', 'history-continue');
        } else if (r.kind !== 'TRADE_IN' && r.ownBranch && S && S.openOrder) {
          act = QM.button('Open', function () { S.openOrder(r.ref); }, 'secondary small'); act.setAttribute('data-qm', 'history-open');
        }
        if (act) { var ab = el('div', 'kq-hact'); ab.appendChild(act); c.appendChild(ab); }
        list.appendChild(c);
      });
    });
  }

  function renderHome() {
    K.customer = null;
    var m = screen('Good to see you' + (QM.state.me && QM.state.me.name ? ', ' + String(QM.state.me.name).split(' ')[0] : ''), 'Choose a service for the customer at the counter.');
    // The history search sits at the top right, beside the greeting (Shabeer's request 2026-12-22).
    var hh = el('div', 'kq-homehead'); var hl = el('div');
    Array.prototype.slice.call(m.querySelectorAll(':scope > .kq-h1, :scope > .kq-sub')).forEach(function (n) { hl.appendChild(n); });
    var hb = historyBar(''); hb.classList.add('kq-hist-top');
    hh.appendChild(hl); hh.appendChild(hb); m.appendChild(hh);
    var tiles = el('div', 'kq-tiles');
    var ti = tile('⇄', 'Trade-in', 'Inspect the device, receive it and print the receipt.', function () { renderCustomerStep(); });
    ti.setAttribute('data-qm', 'kiosk-tradein'); tiles.appendChild(ti);
    var S = window.QMKioskServices;
    var tr = tile('⚙', 'Repair', 'Job cards: the problem, the diagnosis, parts and price.', function () { S && S.repairs(); });
    tr.setAttribute('data-qm', 'kiosk-repair'); tiles.appendChild(tr);
    var tp = tile('▣', 'Screen protection', 'Protection products, fitting and sale.', function () { S && S.protection(); });
    tp.setAttribute('data-qm', 'kiosk-protection'); tiles.appendChild(tp);
    var ts = tile('▤', 'Store', 'Received devices, spare parts, protection and packaging.', function () { S && S.store(); });
    ts.setAttribute('data-qm', 'kiosk-store'); tiles.appendChild(ts);
    m.appendChild(tiles);
    if (isAdmin()) {
      var adm = el('div', 'kq-actions'); adm.style.margin = '0 0 24px';
      var sb = QM.button('Staff', renderStaff, 'secondary'); sb.setAttribute('data-qm', 'kiosk-staff');
      adm.appendChild(sb);
      var sp = QM.button('Services & prices', function () { S && S.catalogue(); }, 'secondary'); sp.setAttribute('data-qm', 'kiosk-catalogue');
      adm.appendChild(sp);
      m.appendChild(adm);
    }
    // Open trade-ins first, whatever their age (owner request 2026-12-19): the staff carry on where they stopped.
    var openCard = el('div', 'kq-card'); openCard.setAttribute('data-qm', 'kiosk-open-tradeins'); openCard.hidden = true;
    m.appendChild(openCard);
    var onlineCard = el('div', 'kq-card'); onlineCard.setAttribute('data-qm', 'kiosk-online-tradeins'); onlineCard.hidden = true;
    m.appendChild(onlineCard);
    var card = el('div', 'kq-card');
    card.appendChild(el('h2', 'kq-h2', 'Trade-ins at this branch (last 30 days)'));
    var list = el('div'); list.appendChild(QM.loadingBlock ? QM.loadingBlock() : el('p', 'soft', 'Loading…'));
    card.appendChild(list); m.appendChild(card);
    QM.call('kiosk.tradeIns', {}).then(function (res) {
      QM.clear(list);
      if (!res || !res.ok) { list.appendChild(el('p', 'soft', (res && res.message) || 'The list could not be loaded.')); return; }
      if (res.online && res.online.length) {
        onlineCard.hidden = false;
        onlineCard.appendChild(el('h2', 'kq-h2', 'Online orders for this branch \u00b7 ' + res.online.length + ' waiting for inspection'));
        onlineCard.appendChild(el('p', 'soft', 'The customer ordered on the website. When they bring the device, press Start inspection.'));
        onlineCard.appendChild(onlineTable(res.online, 'kiosk-online-inspect'));
      }
      var open = res.tradeIns.filter(function (r) { return /^(PENDING_TECHNICIAN|INSPECTION_IN_PROGRESS|INSPECTION_COMPLETED)$/.test(r.status); });
      if (open.length) {
        openCard.hidden = false;
        openCard.appendChild(el('h2', 'kq-h2', 'Not finished · ' + open.length + ' trade-in' + (open.length === 1 ? '' : 's') + ' to continue'));
        var osc = el('div', 'kq-scroll'); openCard.appendChild(osc);
        osc.appendChild(QM.table([
          { key: 'tradeInId', label: 'Reference' }, { key: 'createdAt', label: 'Opened' }, { key: 'customer', label: 'Customer' },
          { key: 'device', label: 'Device' }, { key: 'statusLabel', label: 'Where it stopped', render: function (r) {
            return r.status === 'INSPECTION_COMPLETED' ? 'Customer approval' : r.status === 'INSPECTION_IN_PROGRESS' ? 'Inspection started' : 'Inspection not started'; } },
          { key: 'x', label: '', render: function (r) {
            var b = QM.button('Continue', function () { K.customer = { name: r.customer, phone: r.phone }; startInspection(r.tradeInId, null, r.device); }, 'small');
            b.setAttribute('data-qm', 'kiosk-resume-open'); return b; } }
        ], open));
      }
      if (!res.tradeIns.length) { list.appendChild(el('p', 'soft', 'No trade-ins from this branch yet.')); return; }
      var sc = el('div', 'kq-scroll'); list.appendChild(sc);
      sc.appendChild(QM.table([
        { key: 'tradeInId', label: 'Reference' },
        { key: 'createdAt', label: 'Date' },
        { key: 'customer', label: 'Customer' },
        { key: 'device', label: 'Device' },
        { key: 'statusLabel', label: 'Status' },
        { key: 'value', label: 'Value', render: function (r) { return r.valueIsFinal ? QM.money(r.value) + ' ' + res.currency : '—'; } },
        { key: 'x', label: '', render: function (r) {
          if (!/^(PENDING_TECHNICIAN|INSPECTION_IN_PROGRESS|INSPECTION_COMPLETED)$/.test(r.status)) return '';
          var b = QM.button('Continue', function () { K.customer = { name: r.customer, phone: r.phone }; startInspection(r.tradeInId, null, r.device); }, 'secondary small');
          b.setAttribute('data-qm', 'kiosk-resume'); return b;
        } }
      ], res.tradeIns));
    });
  }

  /* ---------------------------------------------------------------- trade-in: 1. the customer */
  function message(host, text, kind) { QM.clear(host); if (text) host.appendChild(el('div', 'notice ' + (kind || 'danger'), text)); }
  // QID / passport and the customer's consent to the personal-data terms (Repair Acknowledgement, clause 08).
  function idConsent(host) {
    var id = QM.input('text', '', 'QID or passport number'); id.setAttribute('data-qm', 'kiosk-id-document'); id.setAttribute('autocomplete', 'off');
    host.appendChild(QM.field('Customer QID / Passport No.', id));
    var wrap = el('label', 'qm-terms-check'); wrap.setAttribute('data-qm', 'kiosk-consent');
    var box = document.createElement('input'); box.type = 'checkbox'; box.setAttribute('data-qm', 'kiosk-consent-box');
    var txt = el('span', null, (window.QM_ACK && QM_ACK.consentEn) || 'The customer consents to the personal-data terms.');
    if (window.QM_ACK) { var a = el('a', null, ' Read the terms'); a.href = '#'; a.onclick = function (e) { e.preventDefault(); QM_ACK.show(); }; txt.appendChild(a); }
    wrap.appendChild(box); wrap.appendChild(txt); host.appendChild(wrap);
    return {
      ok: function (msg) {
        if (id.value.trim().length < 5) { message(msg, 'Enter the customer\u2019s QID or passport number.'); id.focus(); return false; }
        if (!box.checked) { message(msg, 'The customer must consent to the personal-data terms.'); return false; }
        return true;
      },
      params: function () { return { idDocument: id.value.trim(), dataConsent: box.checked }; }
    };
  }

  // A device that already has an open trade-in at this kiosk (owner request 2026-12-19): carry on with it.
  function refused(host, res, fallback, imei) {
    message(host, (res && res.message) || fallback);
    if (res && res.canTakeOnline && res.openTradeInId) {
      var bo = QM.button('Start inspection of online order ' + res.openTradeInId, function () { inspectOnline(res.openTradeInId); });
      bo.setAttribute('data-qm', 'kiosk-take-online'); bo.style.marginTop = '10px'; host.appendChild(bo); return;
    }
    if (!res || !res.canContinue || !res.openTradeInId) return;
    var b = QM.button('Continue trade-in ' + res.openTradeInId, function () {
      K.customer = { name: res.customer, phone: res.phone }; startInspection(res.openTradeInId, imei || null, res.device);
    });
    b.setAttribute('data-qm', 'kiosk-continue-open'); b.style.marginTop = '10px'; host.appendChild(b);
  }

  // An online trade-in of this branch (owner request 2026-12-28): the counter takes it over and inspects it now.
  function inspectOnline(tradeInId) {
    QM.call('kiosk.takeOnline', { tradeInId: tradeInId }).then(function (res) {
      if (!res || !res.ok) { QM.toast((res && res.message) || 'The online order could not be opened.', 'danger'); return; }
      K.customer = { name: res.customer, phone: res.phone }; startInspection(res.tradeInId, null, res.device);
    });
  }
  function onlineTable(rows, tag) {
    var sc = el('div', 'kq-scroll');
    sc.appendChild(QM.table([
      { key: 'tradeInId', label: 'Reference' }, { key: 'createdAt', label: 'Ordered' }, { key: 'customer', label: 'Customer', render: function (r) { return r.customer + (r.phone ? ' \u00b7 ' + r.phone : ''); } },
      { key: 'device', label: 'Device', render: function (r) { return r.device + (r.imei ? ' \u00b7 ' + r.imei : ''); } },
      { key: 'estimate', label: 'Online estimate', render: function (r) { return r.estimate == null ? '\u2014' : QM.money(r.estimate) + ' QAR'; } },
      { key: 'branchName', label: 'Ordered for', render: function (r) { return r.here === false ? r.branchName + ' (moves to this counter)' : 'This branch'; } },
      { key: 'x', label: '', render: function (r) { var b = QM.button('Start inspection', function () { inspectOnline(r.tradeInId); }, 'small'); b.setAttribute('data-qm', tag); return b; } }
    ], rows));
    return sc;
  }

  function renderCustomerStep(next, title) {
    K.customer = null;
    K.next = typeof next === 'function' ? next : startFlow;
    var m = screen((typeof title === 'string' ? title : 'Trade-in') + ' · Customer', 'Ask for the customer’s mobile number.', { label: 'Home', go: renderHome });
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
        if (res.found) showFound(result, res.customer, res.onlineTradeIns); else showRegister(result, res.phone, msg);
      });
    }
  }

  function kv(rows) {
    var d = el('dl', 'kq-kv');
    rows.forEach(function (r) { if (!r[1]) return; d.appendChild(el('dt', null, r[0])); d.appendChild(el('dd', null, r[1])); });
    return d;
  }

  function showFound(host, c, online) {
    host.appendChild(el('h3', null, 'Customer found'));
    host.appendChild(kv([['Name', c.name], ['Mobile', c.phone], ['Email', c.email]]));
    if (online && online.length) {
      var box = el('div', 'notice warn'); box.setAttribute('data-qm', 'kiosk-customer-online');
      box.appendChild(el('strong', null, c.name + ' has ' + online.length + ' online trade-in' + (online.length === 1 ? '' : 's') + ' waiting for inspection. Press Start inspection when the customer hands the device over.'));
      box.appendChild(onlineTable(online, 'kiosk-customer-online-inspect'));
      host.appendChild(box);
    }
    var a = el('div', 'kq-actions');
    var go = QM.button('Continue with ' + c.name, function () { K.customer = c; K.next(c); }); go.setAttribute('data-qm', 'kiosk-continue');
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
        K.customer = res.customer; K.next(res.customer);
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
    var m = screen('Trade-in · ' + c.name, c.phone + ' · enter the device the customer hands over.', { label: 'Change customer', go: function () { renderCustomerStep(); } });
    // A device that is not in the list (owner decisions 2026-12-17/18): the kiosk admin writes it and its base price.
    if (isAdmin()) {
      var mb = el('div', 'kq-actions'); mb.style.margin = '0 0 8px';
      var manual = QM.button('Device not in the list? Enter it by hand', function () { manualDevice(c); }, 'secondary small');
      manual.setAttribute('data-qm', 'kiosk-manual-device'); mb.appendChild(manual); m.appendChild(mb);
    }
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

  // The model list of the trade-in: its search also offers the device by hand when it is not in the list
  // (Shabeer's request 2026-12-22). Only the branch admin writes a device and its price; the agent is told to ask.
  function hookModelStep(tries) {
    if (typeof window.stepModel !== 'function') { if ((tries || 0) < 60) setTimeout(function () { hookModelStep((tries || 0) + 1); }, 100); return; }
    if (window.stepModel._qmKiosk) return;
    var base = window.stepModel;
    window.stepModel = function (body) {
      var out = base.apply(this, arguments);
      if (!K.customer || !body) return out;
      var F = window.F || {};
      var search = body.querySelector('input[type=search]'); var tiles = body.querySelector('.cx-tiles');
      if (!search || !tiles) return out;
      var row = el('div', 'kq-actions'); row.style.margin = '4px 0 12px';
      var b = QM.button('', function () {
        if (!isAdmin()) { QM.toast('Only the branch admin can enter a device that is not in the list. Ask the admin.', 'danger'); return; }
        manualDevice(K.customer, { brand: F.brandName || '', model: search.value.trim() });
      }, 'secondary small');
      b.setAttribute('data-qm', 'kiosk-model-manual');
      function label() { var t = search.value.trim(); b.textContent = t ? '+ Not in the list \u2014 enter \u201c' + (F.brandName ? F.brandName + ' ' : '') + t + '\u201d by hand' : '+ Not in the list? Enter the device by hand'; }
      label(); row.appendChild(b);
      tiles.parentNode.insertBefore(row, tiles.nextSibling);
      search.addEventListener('input', label);
      return out;
    };
    window.stepModel._qmKiosk = true;
  }
  hookModelStep(0);

  /* ---------------------------------------------------------------- trade-in: 3. start the inspection */
  // The last step of the kiosk's device screens: the trade-in is created and the inspection opens.
  window.QMKioskStart = function (body, host) {
    var F = window.F || {};
    window.heading(body, 'Ready to inspect', 'The customer hands the device over. You check it now, on the technician\u2019s screen.');
    var card = el('div', 'cx-card'); card.style.padding = '14px 16px';
    card.appendChild(kv([['Customer', K.customer && K.customer.name], ['Device', [F.productName || '', F.storage || '', F.colorName || ''].join(' ').replace(/\s+/g, ' ').trim() || null],
      ['IMEI', F.imei], ['Inspected by', QM.state.me && QM.state.me.name]]));
    body.appendChild(card);
    var idc = idConsent(body);
    var msg = el('div', 'kq-msg'); body.appendChild(msg);
    var foot = window.flowFoot(host, { label: 'Start inspection', next: function () {
      if (!K.customer || !K.customer.customerId) { message(msg, 'Find or register the customer first.'); return; }
      if (!idc.ok(msg)) return;
      var btn = foot.querySelector('.cx-cta:not(.back), .btn:not(.back)'); if (btn) btn.disabled = true;
      QM.call('kiosk.submitTradeIn', Object.assign({ customerId: K.customer.customerId, variantId: F.variantId, colorId: F.colorId, imei: F.imei,
        serialNumber: F.serial, notes: F.notes, idempotencyKey: key() }, idc.params())).then(function (res) {
        if (btn) btn.disabled = false;
        if (!res || !res.ok) { refused(msg, res, 'The trade-in could not be created.', F.imei); return; }
        startInspection(res.tradeInId, F.imei, null);
      });
    } });
    foot.setAttribute('data-qm', 'kiosk-start'); body.appendChild(foot);
  };

  // The technician's inspection screen, inside the kiosk. The IMEI was just typed from the device, so it is confirmed
  // straight away; a resumed one is confirmed on the screen as a technician would.
  function startInspection(tradeInId, imei, device) {
    K.tradeInId = tradeInId;
    var who = (QM.state.me && QM.state.me.name) || '';
    var m = screen('Inspection · ' + tradeInId, 'Inspected by ' + who + '. Answer every check, take the photographs, then finish.', { label: 'Home', go: renderHome });
    m.setAttribute('data-qm', 'kiosk-inspection');
    var content = el('div'); content.id = 'content'; m.appendChild(content);
    content.appendChild(QM.loadingBlock());
    QM.call('tech.openInspection', { tradeInId: tradeInId }).then(function (r) {
      if (!r || !r.ok) { QM.clear(content); content.appendChild(QM.errorBlock((r && r.message) || 'The inspection could not open.')); return null; }
      if (r.status === 'INSPECTION_COMPLETED') { QM.clear(content); return showApprovalFor(tradeInId); }
      var first = imei && !r.inspection.imeiConfirmed ? QM.call('tech.checkImei', { tradeInId: tradeInId, scannedImei: imei }) : Promise.resolve(null);
      return first.then(function () { if (typeof window.openInspection === 'function') window.openInspection(tradeInId); });
    });
  }

  function showApprovalFor(tradeInId) {
    return QM.call('tech.summary', { tradeInId: tradeInId }).then(function (s) {
      if (!QM.report(s)) return;
      renderApproval({ tradeInId: tradeInId, result: s.result, inspectedBy: s.technician, device: s.device, photos: s.photoCount, currency: s.currency });
    });
  }

  /* ---------------------------------------------------------------- trade-in: 4. the customer's approval */
  function renderApproval(r) {
    var res = r.result || {};
    var m = screen('Customer approval', 'Show the customer the result and the value. The device is received only when they agree.', null);
    m.setAttribute('data-qm', 'kiosk-approval');
    var card = el('div', 'kq-card');
    var hero = el('div', 'notice ' + (res.blocked ? 'danger' : 'ok'));
    hero.appendChild(el('strong', null, res.blocked ? 'This device cannot be accepted: ' + (res.blockedReason || '') :
      'Grade ' + res.gradeCode + (res.gradeName ? ' (' + res.gradeName + ')' : '') + ' — ' + QM.money(res.customerValue) + ' ' + (r.currency || 'QAR')));
    card.appendChild(hero);
    card.appendChild(kv([['Reference', r.tradeInId], ['Customer', K.customer && K.customer.name], ['Device', r.device],
      ['Condition score', res.score !== undefined && res.score !== null ? res.score + ' / 100' : null], ['Inspected by', r.inspectedBy],
      ['Photographs', r.photos !== undefined ? String(r.photos) : null]]));
    if (res.faults && res.faults.length) {
      card.appendChild(el('h3', null, 'Found in the inspection'));
      var ul = el('ul'); ul.style.margin = '.3rem 0 0'; ul.style.paddingLeft = '1.2rem';
      res.faults.forEach(function (f) { ul.appendChild(el('li', null, f.question + (f.detail ? ' — ' + f.detail : ''))); });
      card.appendChild(ul);
    }
    var adj = null, why = null;
    if (isAdmin() && !res.blocked) {
      adj = QM.input('number', '', 'e.g. -50 or 25'); adj.setAttribute('data-qm', 'kiosk-adjust');
      why = QM.input('text', '', 'Reason'); why.setAttribute('data-qm', 'kiosk-adjust-reason');
      var g = el('div', 'kq-result');
      g.appendChild(QM.field('Change the value (optional)', adj, 'Branch admin only. Added to or taken from the value above.'));
      g.appendChild(QM.field('Reason for the change', why));
      card.appendChild(g);
    }
    var msg = el('div', 'kq-msg'); card.appendChild(msg);
    var a = el('div', 'kq-actions');
    if (!res.blocked) {
      var yes = QM.button('Customer agrees · receive device', function () {
        var p = { tradeInId: r.tradeInId, customerAgreed: true, idempotencyKey: key() };
        if (adj && adj.value.trim() && Number(adj.value) !== 0) {
          if (!why.value.trim()) { message(msg, 'Give a reason for changing the value.'); return; }
          p.adjustment = adj.value.trim(); p.adjustmentReason = why.value.trim();
        }
        yes.disabled = true;
        call.call(QM, 'kiosk.finishTradeIn', p).then(function (out) {
          yes.disabled = false;
          if (!out || !out.ok) { message(msg, (out && out.message) || 'The trade-in could not be completed.'); return; }
          renderDone(out);
        });
      });
      yes.setAttribute('data-qm', 'kiosk-agree'); a.appendChild(yes);
    }
    var no = QM.button(res.blocked ? 'Hand the device back' : 'Customer declines · hand back', function () {
      QM.modal({ title: 'Hand the device back?', body: el('p', null, 'The trade-in is cancelled and the device goes back to the customer.'), confirmLabel: 'Cancel the trade-in' }).then(function (ok) {
        if (!ok) return;
        call.call(QM, 'kiosk.cancelTradeIn', { tradeInId: r.tradeInId, idempotencyKey: key() }).then(function (out) { if (QM.report(out)) renderHome(); });
      });
    }, 'secondary');
    no.setAttribute('data-qm', 'kiosk-decline'); a.appendChild(no);
    var back = QM.button('Back to the inspection', function () { startInspection(r.tradeInId, null, null); }, 'secondary');
    a.appendChild(back);
    card.appendChild(a);
    m.appendChild(card);
  }

  /* ---------------------------------------------------------------- trade-in: 5. done, print */
  function manualDevice(c, pre) {
    K.customer = c; pre = pre || {};
    var m = screen('Device not in the list · ' + c.name, 'Write the device and its base price (its value in perfect condition). The inspection grades it as usual.',
      { label: 'Back to the list', go: function () { startFlow(c); } });
    var card = el('div', 'kq-card');
    var f = {};
    [['brand', 'Brand', 'e.g. Nothing'], ['model', 'Model', 'e.g. Phone (3)'], ['storage', 'Storage', 'e.g. 256GB'], ['color', 'Colour', 'Optional'],
     ['imei', 'IMEI or serial number', '15 digits (dial *#06#) or the serial'], ['basePrice', 'Base price (QAR)', 'Value in perfect condition']].forEach(function (x) {
      var i = QM.input(x[0] === 'basePrice' ? 'number' : 'text', pre[x[0]] || '', x[2]); i.setAttribute('data-qm', 'manual-' + x[0]); f[x[0]] = i;
      card.appendChild(QM.field(x[1], i));
    });
    var idc = idConsent(card);
    var msg = el('div', 'kq-msg'); card.appendChild(msg);
    var a = el('div', 'kq-actions');
    var go = QM.button('Start inspection', function () {
      if (!idc.ok(msg)) return;
      go.disabled = true;
      QM.call('kiosk.submitTradeIn', Object.assign({ customerId: c.customerId, imei: f.imei.value, idempotencyKey: key(),
        manual: { brand: f.brand.value, model: f.model.value, storage: f.storage.value, color: f.color.value, basePrice: f.basePrice.value } }, idc.params())).then(function (res) {
        go.disabled = false;
        if (!res || !res.ok) { refused(msg, res, 'The trade-in could not be opened.', f.imei.value); return; }
        startInspection(res.tradeInId, f.imei.value, null);
      });
    });
    go.setAttribute('data-qm', 'manual-start'); a.appendChild(go); card.appendChild(a);
    m.appendChild(card);
    (pre.brand ? (pre.model ? f.storage : f.model) : f.brand).focus();
  }

  function renderDone(res) {
    var c = K.customer || {};
    var m = screen('Trade-in complete', null, null);
    var card = el('div', 'kq-card kq-done');
    card.appendChild(el('div', 'tick', '✓'));
    card.appendChild(el('p', null, 'The device is received. Print the technical report and the receipt for the customer (' +
      ((K.ctx && K.ctx.vendorName) || 'partner') + ' counter).'));
    m.appendChild(card);
    var det = el('div', 'kq-card');
    det.appendChild(kv([
      ['Reference', res.tradeInId], ['Customer', c.name], ['Mobile', c.phone], ['Device', res.device],
      ['Value', QM.money(res.finalValue) + ' ' + (res.currency || '')], ['Grade', res.gradeName || res.grade], ['Inspected by', res.inspectedBy]
    ]));
    var a = el('div', 'kq-actions');
    // The technical report and the receipt print separately (owner request 2026-12-19), each with its terms page.
    var rep = QM.button('Print technical report', function () { printDocs(res.tradeInId, ['EVALUATION']); }); rep.setAttribute('data-qm', 'kiosk-print-report');
    a.appendChild(rep);
    var rc = QM.button('Print receipt', function () { printDocs(res.tradeInId, ['PAYOUT']); }); rc.setAttribute('data-qm', 'kiosk-print-receipt');
    a.appendChild(rc);
    var again = QM.button('New trade-in', function () { renderCustomerStep(); }, 'secondary'); again.setAttribute('data-qm', 'kiosk-again');
    a.appendChild(again);
    a.appendChild(QM.button('Home', renderHome, 'secondary'));
    det.appendChild(a);
    m.appendChild(det);
  }


  // One document per print preview; each carries its terms page (qm-docs).
  function printDocs(id, types) {
    return Promise.all(types.map(function (t) { return QM.call('docs.get', { type: t, id: id }); })).then(function (rs) {
      var bad = rs.filter(function (r) { return !r || !r.ok; })[0];
      if (bad) { QM.report(bad); return; }
      if (window.QMDocs) window.QMDocs.open(rs.map(function (r) { return r.document; }), { title: 'Trade-in ' + id });
    });
  }

  /* ---------------------------------------------------------------- the kiosk admin's staff */
  function renderStaff() {
    var m = screen('Staff', 'Staff of this branch. They sign in at /kiosk with their username and password.', { label: 'Home', go: renderHome });
    var bar = el('div', 'kq-actions'); bar.style.marginTop = '0';
    var add = QM.button('Add staff member', addAgent); add.setAttribute('data-qm', 'kiosk-staff-add');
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
    QM.modal({ title: 'Add staff member', body: body, confirmLabel: 'Add', collect: function () {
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

  // For the other services (qm-kiosk-services.js): the same screens, customer step and helpers.
  window.QMKiosk = {
    screen: function (t, s, b) { return screen(t, s, b); }, home: function () { renderHome(); }, customerStep: renderCustomerStep,
    key: key, kv: kv, el: el, message: message, isAdmin: isAdmin, isKiosk: isKiosk, ctx: function () { return K.ctx; },
    customer: function () { return K.customer; }
  };

  var call = QM.call;
  QM.call = function (action, params) {
    if (isKiosk()) {
      if (action === 'customer.estimate') return call.call(QM, 'public.estimate', params);
      // The technician's "Send this offer": at a kiosk the inspection is finished and the customer approves at the
      // counter (owner decision 2026-12-18); nothing goes to an owner.
      if (action === 'tech.submitOffer') {
        return call.call(QM, 'kiosk.inspectionDone', { tradeInId: params.tradeInId, idempotencyKey: key() }).then(function (res) {
          if (!res || !res.ok) return res;
          renderApproval({ tradeInId: params.tradeInId, result: res.result, inspectedBy: res.inspectedBy, device: res.device, photos: res.photos, currency: res.currency });
          return new Promise(function () { /* the kiosk drew the next screen; the technician's must not follow */ });
        });
      }
    }
    return call.apply(QM, arguments);
  };
  // The technician's screen goes back to its queue; at a kiosk that is the home screen.
  var go = QM.go;
  QM.go = function (name) {
    if (isKiosk() && /^t-/.test(String(name))) { renderHome(); return; }
    return go.apply(this, arguments);
  };
  // Words on the technician's screens that read differently at a counter.
  var button = QM.button;
  QM.button = function (label) {
    if (isKiosk() && label === 'Back to queue') arguments[0] = 'Back to home';
    return button.apply(this, arguments);
  };
  var modal = QM.modal;
  QM.modal = function (o) {
    if (isKiosk() && o && o.title === 'Complete inspection') o.confirmLabel = 'Finish inspection';
    return modal.apply(this, arguments);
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
