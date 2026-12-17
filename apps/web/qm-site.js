/*
 * qm-site.js — the public Qatar Mobile Trade-In website (owner request 2026-12-16).
 *
 * A visitor who is not signed in no longer lands on a sign-in card: they get the website — white page,
 * header with the Qatar Mobile logo and menu, the partners (Carrefour, Qatar Mobile), the four steps,
 * links to the store and the repair centre, a footer, and on a phone a bottom bar. "Start trade-in" runs
 * the SAME trade-in flow as the customer portal (PortalCustomerFlow.html, unchanged), on live data:
 *   - catalogue, partners and questions: the public endpoints the flow already used;
 *   - the estimate: public.estimate (same figure as customer.estimate, no account, nothing stored);
 *   - "Confirm trade-in": a sign-in / create-account pop-up opens; once the customer is in, the trade-in
 *     is submitted with their account and the customer portal opens on it. Closing the pop-up leaves
 *     everything they entered in place.
 * Staff sign in from the same pop-up ("Staff sign-in"). Signed-in sessions, ?verify= and ?page= links
 * are untouched: the website only replaces the sign-in screen a visitor would otherwise see on arrival.
 */
(function () {
  'use strict';
  if (!window.QM || !window.document || typeof window.buildAuthScreen !== 'function') return;
  var cfg = window.QM_TRANSPORT || {};
  if (cfg.mode !== 'railway') return;
  if (/[?&](verify|page)=|[?&]signin\b/.test(location.search)) return;   // ?signin opens the sign-in screen directly (staff bookmarks, tests)

  var STORE = 'https://qatarmobile.qa/';
  var REPAIR = 'https://service.qatarmobile.qa';
  var CONTACT = 'https://qatarmobile.qa/contact-us';

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; }
  function signedIn() { return !!(QM.state && QM.state.token); }

  /* ================================================================ icons (static markup only) */
  var I = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    swap: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
    store: '<path d="M6 7h12l-1 13H7z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
    repair: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
    phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
    cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 12h.01M18 12h.01"/><circle cx="12" cy="12" r="2.5"/>',
    chev: '<path d="m9 6 6 6-6 6"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>'
  };
  function icon(name, size) {
    var s = size || 22;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + I[name] + '</svg>';
  }
  function iconEl(cls, name, size) { var s = el('span', cls); s.innerHTML = icon(name, size); return s; }

  /* ================================================================ styles */
  var css = [
    '.qs{min-height:100vh;background:#fff;color:#1F2024;display:flex;flex-direction:column}',
    '.qs a{color:inherit;text-decoration:none}',
    '.qs-wrap{width:100%;max-width:1160px;margin:0 auto;padding:0 20px;box-sizing:border-box}',
    /* top strip */
    '.qs-strip{border-bottom:1px solid #EEF2F5;font-size:13px;color:#4A5568}',
    '.qs-strip .qs-wrap{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:38px}',
    '.qs-strip nav{display:flex;gap:18px}.qs-strip nav a{color:#0E7C93;font-weight:600}',
    /* header */
    '.qs-head{position:sticky;top:0;z-index:40;background:#fff;border-bottom:1px solid #EEF2F5}',
    '.qs-head .qs-wrap{display:flex;align-items:center;gap:16px;min-height:68px}',
    '.qs-logo{display:flex;align-items:center;gap:9px;cursor:pointer;flex:0 0 auto}',
    '.qs-logo .qm-logo{width:40px;height:40px}.qs-logo .qm-wordmark{width:112px;height:32px}',
    '.qs-menu{display:flex;gap:4px;margin-inline-start:auto}',
    '.qs-menu button{font:inherit;font-weight:600;font-size:15px;color:#1F2024;background:none;border:0;border-radius:10px;padding:.55rem .9rem;cursor:pointer}',
    '.qs-menu button:hover{background:#F2FBFD;color:#0E7C93}.qs-menu button.on{background:#E4F7FC;color:#0E7C93}',
    '.qs-head .qs-signin{margin-inline-start:8px}',
    /* sections */
    '.qs-main{flex:1}',
    '.qs-sec{padding:36px 0}',
    '.qs h1{font-size:clamp(30px,4.2vw,50px);line-height:1.15;margin:0 0 14px;letter-spacing:-.01em}',
    '.qs h2{font-size:clamp(22px,2.6vw,30px);margin:0 0 6px}',
    '.qs .qs-lead{font-size:17px;line-height:1.65;color:#4A5568;margin:0 0 22px;max-width:560px}',
    '.qs .qs-sub{color:#6B7685;margin:0 0 20px}',
    '.qs-pill{display:inline-block;background:#E4F7FC;color:#0E7C93;font-weight:700;font-size:13px;border-radius:999px;padding:5px 12px;margin-bottom:14px}',
    /* hero */
    '.qs-hero{display:grid;grid-template-columns:1.05fr .95fr;gap:40px;align-items:center;padding:44px 0 28px}',
    '.qs-cta{display:flex;gap:10px;flex-wrap:wrap}',
    '.qs-art{position:relative;border-radius:28px;min-height:340px;overflow:hidden;background:linear-gradient(135deg,#16BCDC 0%,#0089CF 100%);display:flex;align-items:flex-end;justify-content:center;padding:28px 20px 0}',
    '.qs-art .qs-phones{display:flex;align-items:flex-end;justify-content:center;gap:2%;width:100%}',
    '.qs-art .qs-phones img{width:23%;max-width:130px;height:auto;filter:drop-shadow(0 18px 24px rgba(0,0,0,.25));border-radius:6px}',
    '.qs-art .qs-mark{width:140px;height:140px;align-self:center;margin-bottom:28px;filter:brightness(0) invert(1);opacity:.95}',
    '.qs-chip{position:absolute;background:#fff;border-radius:14px;box-shadow:0 10px 30px rgba(16,24,40,.16);padding:10px 14px;display:flex;align-items:center;gap:10px;font-size:13px}',
    '.qs-chip b{display:block;font-size:14px}.qs-chip small{color:#6B7685}',
    '.qs-chip .ic{width:34px;height:34px;border-radius:10px;background:#E4F7FC;color:#0E7C93;display:flex;align-items:center;justify-content:center}',
    /* partners */
    '.qs-partners{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:16px}',
    '.qs-partner{font:inherit;text-align:start;background:#fff;border:1px solid #E2E8F0;border-radius:20px;padding:14px;cursor:pointer;display:grid;gap:12px;color:inherit}',
    '.qs-partner:hover{border-color:#B7E9F5;background:#FBFEFF}',
    '.qs-partner .qs-plogo{height:116px;border:1px solid #EEF2F5;border-radius:14px;background:#fff;display:flex;align-items:center;justify-content:center;padding:14px}',
    '.qs-partner .qs-plogo img{max-width:72%;max-height:64px;object-fit:contain}',
    '.qs-partner .qs-plogo .qs-combo{display:flex;align-items:center;gap:10px;width:min(64%,250px)}',
    '.qs-partner .qs-plogo .qs-combo .qm-logo{width:26%;aspect-ratio:1;height:auto}.qs-partner .qs-plogo .qs-combo .qm-wordmark{width:70%;aspect-ratio:3.55;height:auto}',
    '.qs-partner .qs-prow{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:0 4px 2px}',
    '.qs-partner b{font-size:18px}.qs-partner .qs-psub{color:#6B7685;font-size:14px}',
    '.qs-go{width:40px;height:40px;border-radius:12px;background:#16BCDC;color:#fff;display:flex;align-items:center;justify-content:center;flex:0 0 auto}',
    /* how it works */
    '.qs-how{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}',
    '.qs-how .qs-step{border:1px solid #E2E8F0;border-radius:20px;padding:20px;display:grid;gap:8px;align-content:start}',
    '.qs-how .ic{width:46px;height:46px;border-radius:14px;background:#E4F7FC;color:#0E7C93;display:flex;align-items:center;justify-content:center}',
    '.qs-how b{font-size:16px}.qs-how .num{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:#16BCDC;color:#fff;font-size:12px;font-weight:700;margin-inline-end:8px;vertical-align:1px}',
    '.qs-how p{margin:0;color:#6B7685;font-size:14px;line-height:1.55}',
    /* links */
    '.qs-links{display:grid;grid-template-columns:1fr 1fr;gap:16px}',
    '.qs-link{display:flex;align-items:center;gap:16px;border-radius:20px;padding:22px;border:1px solid #E2E8F0;background:#fff}',
    '.qs-link.dark{background:#1F2024;color:#fff;border-color:#1F2024}.qs-link.dark small{color:#C9D1D9}',
    '.qs-link .ic{width:52px;height:52px;border-radius:14px;background:#E4F7FC;color:#0E7C93;display:flex;align-items:center;justify-content:center;flex:0 0 auto}',
    '.qs-link.dark .ic{background:#16BCDC;color:#fff}',
    '.qs-link b{display:block;font-size:18px}.qs-link small{color:#6B7685;font-size:14px}',
    '.qs-link:hover{border-color:#B7E9F5}.qs-link.dark:hover{background:#2A2C31}',
    /* the trade-in flow inside the website */
    '.qs-flow.cx{min-height:0;background:#fff}.qs-flow .cx-main{padding-bottom:2rem}',
    /* footer */
    '.qs-foot{background:#14161A;color:#C9D1D9;margin-top:40px;padding:36px 0 24px;font-size:14px}',
    '.qs-foot .qs-cols{display:grid;grid-template-columns:1.3fr 1fr 1fr 1fr;gap:24px}',
    '.qs-foot h4{color:#fff;margin:0 0 10px;font-size:15px}.qs-foot a,.qs-foot button.qs-fl{display:block;color:#C9D1D9;margin:6px 0;background:none;border:0;padding:0;font:inherit;cursor:pointer;text-align:start}',
    '.qs-foot a:hover,.qs-foot button.qs-fl:hover{color:#fff}',
    '.qs-foot .qs-flogo{display:flex;align-items:center;gap:8px;margin-bottom:10px}.qs-foot .qs-flogo .qm-logo{width:34px;height:34px}.qs-foot .qs-flogo .qm-wordmark{width:96px;height:27px;filter:brightness(0) invert(1)}',
    '.qs-foot .qs-copy{border-top:1px solid #2A2E35;margin-top:24px;padding-top:16px;color:#8A96A3;font-size:13px}',
    /* bottom bar (phones) */
    '.qs-bar{display:none}',
    /* sign-in pop-up */
    '.qs-pop{position:fixed;inset:0;z-index:3000;background:rgba(15,19,22,.55);display:flex;align-items:center;justify-content:center;padding:16px;overflow-y:auto}',
    '.qs-pop .qs-pbox{position:relative;width:100%;max-width:460px;max-height:calc(100vh - 32px);overflow-y:auto;border-radius:20px;background:#fff}',
    '.qs-pop .qs-pnote{margin:0;padding:14px 52px 0 20px;font-size:14px;color:#0E7C93;font-weight:600}',
    '.qs-pop .qs-px{position:absolute;top:10px;inset-inline-end:10px;z-index:2;width:38px;height:38px;border-radius:10px;border:0;background:#F2F5F8;color:#1F2024;cursor:pointer;display:flex;align-items:center;justify-content:center}',
    '.qs-pop .auth-wrap{min-height:0!important;padding:0!important;background:#fff!important;display:block}',
    '.qs-pop .auth-card{box-shadow:none!important;border:0!important;max-width:none;margin:0}',
    /* responsive */
    '@media(max-width:960px){.qs-hero{grid-template-columns:1fr;gap:24px;padding-top:24px}.qs-art{min-height:260px}.qs-foot .qs-cols{grid-template-columns:1fr 1fr}}',
    '@media(max-width:820px){.qs-menu{display:none}.qs-strip .qs-tag{display:none}.qs-strip .qs-wrap{justify-content:flex-end}',
    '.qs-how{position:relative;gap:6px;padding-top:4px}',
    ".qs-how::before{content:'';position:absolute;top:30px;inset-inline:12.5%;height:2px;background:#B7E9F5;border-radius:2px}",
    '.qs-how .qs-step{position:relative;z-index:1;border:0;padding:0;text-align:center;justify-items:center;gap:10px}',
    '.qs-how .ic{width:52px;height:52px;border-radius:50%;box-shadow:0 0 0 6px #fff}',
    '.qs-how .num{position:absolute;top:-2px;inset-inline-start:calc(50% + 14px);width:20px;height:20px;margin:0;font-size:11px;box-shadow:0 0 0 2px #fff}',
    '.qs-how b{font-size:12.5px;line-height:1.4;text-wrap:balance}.qs-how p{display:none}',
    '.qs-links{grid-template-columns:1fr}',
    '.qs-bar{display:flex;position:fixed;left:0;right:0;bottom:0;z-index:45;background:#fff;border-top:1px solid #E2E8F0;padding:6px 4px calc(6px + env(safe-area-inset-bottom))}',
    '.qs-bar button,.qs-bar a{flex:1;display:flex;flex-direction:column;align-items:center;gap:3px;font:inherit;font-size:11px;color:#4A5568;background:none;border:0;padding:6px 2px;cursor:pointer}',
    '.qs-bar .on{color:#0E7C93;font-weight:700}',
    '.qs-foot{padding-bottom:84px}.qs-head .qs-signin{padding:.4rem .8rem}}',
    '@media(max-width:520px){.qs-foot .qs-cols{grid-template-columns:1fr}.qs-logo .qm-wordmark{width:96px;height:27px}.qs-sec{padding:26px 0}}',
    '@media(max-width:380px){.qs-how{gap:2px}.qs-how b{font-size:11.5px}}'
  ].join('');

  /* ================================================================ the page */
  var state = { view: 'home', pending: null };
  var refs = {};

  function setActive(view) {
    state.view = view;
    document.querySelectorAll('[data-qs]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-qs') === view); });
  }

  function navButton(label, view, iconName) {
    var b = el('button');
    b.type = 'button';
    b.setAttribute('data-qs', view);
    if (iconName) b.innerHTML = icon(iconName, 22);
    b.appendChild(document.createTextNode(label));
    b.onclick = function () { go(view); };
    return b;
  }

  function logo() {
    var a = el('div', 'qs-logo');
    a.setAttribute('role', 'link'); a.setAttribute('aria-label', 'Qatar Mobile — home'); a.tabIndex = 0;
    a.appendChild(el('span', 'qm-logo'));
    a.appendChild(el('span', 'qm-wordmark'));
    a.onclick = function () { go('home'); };
    a.onkeydown = function (e) { if (e.key === 'Enter') go('home'); };
    return a;
  }

  function build() {
    var root = document.getElementById('root');
    QM.clear(root);
    var site = el('div', 'qs'); site.setAttribute('data-qm', 'website');

    var strip = el('div', 'qs-strip'); var sw = el('div', 'qs-wrap');
    sw.appendChild(el('span', 'qs-tag', 'Trade in your old device for its best value — checked in the branch in minutes'));
    var sl = el('nav');
    var a1 = el('a', null, 'Qatar Mobile store'); a1.href = STORE; a1.target = '_blank'; a1.rel = 'noopener';
    var a2 = el('a', null, 'Repair centre'); a2.href = REPAIR; a2.target = '_blank'; a2.rel = 'noopener';
    sl.appendChild(a1); sl.appendChild(a2); sw.appendChild(sl); strip.appendChild(sw); site.appendChild(strip);

    var head = el('header', 'qs-head'); var hw = el('div', 'qs-wrap');
    hw.appendChild(logo());
    var menu = el('nav', 'qs-menu');
    menu.appendChild(navButton('Home', 'home'));
    menu.appendChild(navButton('Start trade-in', 'flow'));
    menu.appendChild(navButton('How it works', 'how'));
    hw.appendChild(menu);
    var si = QM.button('Sign in', function () { openSignIn(null); }, 'secondary small qs-signin');
    si.setAttribute('data-qm', 'site-signin');
    if (!window.matchMedia || !window.matchMedia('(max-width:820px)').matches) si.style.marginInlineStart = '8px';
    else si.style.marginInlineStart = 'auto';
    hw.appendChild(si);
    head.appendChild(hw); site.appendChild(head);

    var main = el('main', 'qs-main'); refs.main = main; site.appendChild(main);

    site.appendChild(footer());

    var bar = el('nav', 'qs-bar');
    bar.appendChild(navButton('Home', 'home', 'home'));
    bar.appendChild(navButton('Trade in', 'flow', 'swap'));
    var bs = el('a'); bs.href = STORE; bs.target = '_blank'; bs.rel = 'noopener'; bs.innerHTML = icon('store', 22); bs.appendChild(document.createTextNode('Store'));
    var br = el('a'); br.href = REPAIR; br.target = '_blank'; br.rel = 'noopener'; br.innerHTML = icon('repair', 22); br.appendChild(document.createTextNode('Repair'));
    bar.appendChild(bs); bar.appendChild(br);
    var bu = el('button'); bu.type = 'button'; bu.innerHTML = icon('user', 22); bu.appendChild(document.createTextNode('Sign in'));
    bu.onclick = function () { openSignIn(null); };
    bar.appendChild(bu);
    site.appendChild(bar);

    root.appendChild(site);
    go('home');
  }

  function footer() {
    var f = el('footer', 'qs-foot'); var w = el('div', 'qs-wrap'); var cols = el('div', 'qs-cols');
    var c1 = el('div'); var fl = el('div', 'qs-flogo'); fl.appendChild(el('span', 'qm-logo')); fl.appendChild(el('span', 'qm-wordmark')); c1.appendChild(fl);
    c1.appendChild(el('p', null, 'The trade-in programme of Qatar Mobile and its partners.'));
    var c2 = el('div'); c2.appendChild(el('h4', null, 'Trade-in'));
    [['Start trade-in', 'flow'], ['How it works', 'how']].forEach(function (x) { var b = el('button', 'qs-fl', x[0]); b.type = 'button'; b.onclick = function () { go(x[1]); }; c2.appendChild(b); });
    var sb = el('button', 'qs-fl', 'Sign in'); sb.type = 'button'; sb.onclick = function () { openSignIn(null); }; c2.appendChild(sb);
    var c3 = el('div'); c3.appendChild(el('h4', null, 'Qatar Mobile'));
    [['Store', STORE], ['Repair centre', REPAIR], ['Contact us', CONTACT]].forEach(function (x) { var a = el('a', null, x[0]); a.href = x[1]; a.target = '_blank'; a.rel = 'noopener'; c3.appendChild(a); });
    var c4 = el('div'); c4.appendChild(el('h4', null, 'Staff'));
    var st = el('button', 'qs-fl', 'Staff sign-in'); st.type = 'button'; st.onclick = function () { openSignIn(null); }; c4.appendChild(st);
    cols.appendChild(c1); cols.appendChild(c2); cols.appendChild(c3); cols.appendChild(c4); w.appendChild(cols);
    w.appendChild(el('div', 'qs-copy', '© ' + new Date().getFullYear() + ' Qatar Mobile. All rights reserved.'));
    f.appendChild(w);
    return f;
  }

  function go(view) {
    if (view === 'how') {
      if (state.view !== 'home') renderHome();
      setActive('how');
      setTimeout(function () { var h = document.getElementById('qs-how'); if (h) h.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 30);
      return;
    }
    if (view === 'flow') { renderFlowView(); return; }
    renderHome();
  }

  /* ---------------------------------------------------------------- home */
  function renderHome() {
    setActive('home');
    var main = refs.main; QM.clear(main);
    window.scrollTo(0, 0);
    var w = el('div', 'qs-wrap');

    var hero = el('section', 'qs-hero');
    var txt = el('div');
    txt.appendChild(el('span', 'qs-pill', 'Trade-in programme'));
    txt.appendChild(el('h1', null, 'Trade in your old device for an instant value'));
    txt.appendChild(el('p', 'qs-lead', 'Choose the partner nearest to you, then your device and its condition, and get an estimate. A technician checks the device in the branch and you receive the value: Carrefour MY CLUB credit at Carrefour, or cash at Qatar Mobile.'));
    var cta = el('div', 'qs-cta');
    var start = QM.button('Start trade-in', function () { go('flow'); }); start.setAttribute('data-qm', 'site-start');
    cta.appendChild(start);
    cta.appendChild(QM.button('How it works', function () { go('how'); }, 'secondary'));
    txt.appendChild(cta);
    hero.appendChild(txt);

    var art = el('div', 'qs-art'); refs.art = art;
    art.appendChild(el('span', 'qm-logo qs-mark'));
    var c1 = el('div', 'qs-chip'); c1.style.top = '18px'; c1.style.insetInlineEnd = '18px';
    c1.appendChild(iconEl('ic', 'shield', 18)); var t1 = el('span'); t1.appendChild(el('b', null, 'Checked in the branch')); t1.appendChild(el('small', null, 'In a few minutes')); c1.appendChild(t1);
    var c2 = el('div', 'qs-chip'); c2.style.bottom = '18px'; c2.style.insetInlineStart = '18px';
    c2.appendChild(iconEl('ic', 'cash', 18)); var t2 = el('span'); t2.appendChild(el('b', null, 'Instant value')); t2.appendChild(el('small', null, 'MY CLUB credit · cash')); c2.appendChild(t2);
    art.appendChild(c1); art.appendChild(c2);
    hero.appendChild(art);
    w.appendChild(hero);

    var ps = el('section', 'qs-sec');
    ps.appendChild(el('h2', null, 'Where will you trade in?'));
    ps.appendChild(el('p', 'qs-sub', 'Choose the partner, then your device.'));
    var grid = el('div', 'qs-partners'); grid.appendChild(QM.loadingBlock());
    ps.appendChild(grid);
    w.appendChild(ps);

    var how = el('section', 'qs-sec'); how.id = 'qs-how';
    how.appendChild(el('h2', null, 'How it works'));
    how.appendChild(el('p', 'qs-sub', 'Four steps, from your phone to the value in your hand.'));
    var hg = el('div', 'qs-how');
    [['home', 'Choose a partner', 'Carrefour or Qatar Mobile, and the branch you can get to.'],
     ['phone', 'Your device', 'Brand, model, storage and colour, then a few questions about its condition.'],
     ['shield', 'Check in the branch', 'A technician checks the device and the final offer is confirmed.'],
     ['cash', 'Receive the value', 'MY CLUB credit at Carrefour, or cash at Qatar Mobile.']].forEach(function (s, i) {
      var st = el('div', 'qs-step');
      st.appendChild(iconEl('ic', s[0], 24));
      var b = el('b'); b.appendChild(el('span', 'num', String(i + 1))); b.appendChild(document.createTextNode(s[1])); st.appendChild(b);
      st.appendChild(el('p', null, s[2]));
      hg.appendChild(st);
    });
    how.appendChild(hg);
    w.appendChild(how);

    var ls = el('section', 'qs-sec'); var lg = el('div', 'qs-links');
    lg.appendChild(linkCard(STORE, 'store', 'Shop your new device', 'Use your trade-in value at the Qatar Mobile store', true));
    lg.appendChild(linkCard(REPAIR, 'repair', 'Repair centre', 'Does your device need a repair instead?', false));
    ls.appendChild(lg); w.appendChild(ls);

    main.appendChild(w);

    QM.call('public.vendorContext', {}).then(function (res) {
      QM.clear(grid);
      var vendors = (res && res.ok && res.vendors) || [];
      if (!vendors.length) { grid.appendChild(QM.el('div', 'notice', 'No partner is taking trade-ins at the moment. Please check back soon.')); return; }
      vendors.forEach(function (v) { grid.appendChild(partnerCard(v)); });
    });
    QM.call('public.catalogTree', {}).then(function (res) { if (res && res.ok) heroPhones(res); });
  }

  function isQatarMobile(v) { return /qatar\s*mobile/i.test(v.name || '') || v.code === 'QM'; }

  function partnerCard(v) {
    var b = el('button', 'qs-partner'); b.type = 'button'; b.setAttribute('data-qm', 'site-partner');
    var box = el('span', 'qs-plogo');
    if (isQatarMobile(v)) {
      var combo = el('span', 'qs-combo'); combo.appendChild(el('span', 'qm-logo')); combo.appendChild(el('span', 'qm-wordmark')); box.appendChild(combo);
    } else if (QM.safeImageUrl(v.logoUrl)) {
      var img = document.createElement('img'); img.src = QM.safeImageUrl(v.logoUrl); img.alt = v.name; box.appendChild(img);
    } else {
      box.appendChild(el('b', null, v.name));
    }
    b.appendChild(box);
    var row = el('span', 'qs-prow');
    var t = el('span'); t.appendChild(el('b', null, v.name)); t.appendChild(el('br'));
    var n = (v.branches || []).length;
    var pay = isQatarMobile(v) ? 'Cash' : (/carrefour/i.test(v.name || '') ? 'MY CLUB credit' : '');
    t.appendChild(el('span', 'qs-psub', (n === 1 ? '1 branch' : n + ' branches') + (pay ? ' · ' + pay : '')));
    row.appendChild(t);
    var gob = el('span', 'qs-go'); gob.innerHTML = icon('chev', 20); row.appendChild(gob);
    b.appendChild(row);
    b.onclick = function () { renderFlowView(v.vendorId || v.id); };
    return b;
  }

  function heroPhones(tree) {
    var art = refs.art; if (!art || !art.isConnected) return;
    var want = [/iphone 17 pro max/i, /galaxy s26 ultra/i, /iphone 17 pro\b/i, /galaxy z fold/i, /iphone 17\b/i, /galaxy s26\b/i];
    var products = tree.products || [];
    function imageOf(p) {
      var direct = QM.safeImageUrl(p.imageUrl || '');
      if (direct) return direct;
      var c = (p.colors || []).filter(function (x) { return QM.safeImageUrl(x.imageUrl || ''); })[0];
      return c ? QM.safeImageUrl(c.imageUrl) : '';
    }
    var picks = [];
    want.forEach(function (re) {
      if (picks.length >= 4) return;
      var p = products.filter(function (x) { return re.test(x.model || '') && imageOf(x) && picks.indexOf(x) < 0; })[0];
      if (p) picks.push(p);
    });
    if (picks.length < 3) return;
    var row = el('div', 'qs-phones');
    picks.forEach(function (p) { var i = document.createElement('img'); i.src = imageOf(p); i.alt = p.model; i.loading = 'lazy'; row.appendChild(i); });
    var mark = art.querySelector('.qs-mark'); if (mark) mark.remove();
    art.insertBefore(row, art.firstChild);
  }

  function linkCard(href, iconName, title, sub, dark) {
    var a = el('a', 'qs-link' + (dark ? ' dark' : '')); a.href = href; a.target = '_blank'; a.rel = 'noopener';
    a.appendChild(iconEl('ic', iconName, 26));
    var t = el('span'); t.appendChild(el('b', null, title)); t.appendChild(el('small', null, sub)); a.appendChild(t);
    return a;
  }

  /* ---------------------------------------------------------------- the flow */
  function renderFlowView(vendorId) {
    setActive('flow');
    var main = refs.main; QM.clear(main);
    window.scrollTo(0, 0);
    // The flow draws into #content, inside .cx: the same structure the customer portal gives it.
    var cx = el('div', 'cx qs-flow'); var content = el('main', 'cx-main'); content.id = 'content';
    cx.appendChild(content); main.appendChild(cx);
    QM.setNavLabel && QM.setNavLabel('c-new', 'Trade in');
    QM.go('c-new');
    if (vendorId) preselectVendor(vendorId, 0);
  }
  // A partner picked on the home page: choose it on the flow's first step once that step is drawn.
  function preselectVendor(vendorId, tries) {
    if (tries > 40) return;
    var F = window.F;
    var ready = F && F.vendors && document.querySelector('#content .cx-choice');
    if (!ready) { setTimeout(function () { preselectVendor(vendorId, tries + 1); }, 100); return; }
    var name = ''; F.vendors.forEach(function (v) { if ((v.vendorId || v.id) === vendorId) name = v.name; });
    if (!name) return;
    var btns = document.querySelectorAll('#content .cx-choice');
    for (var i = 0; i < btns.length; i++) {
      var l = btns[i].querySelector('.label');
      if (l && l.textContent === name) { btns[i].click(); return; }
    }
  }

  /* ================================================================ sign in, as a pop-up */
  // The sign-in screens draw into #root. While the pop-up is open, the website's root is renamed and the
  // pop-up holds the #root they draw into; closing it puts everything back exactly as it was.
  var pop = null;
  function openSignIn(note) {
    if (pop) return;
    var siteRoot = document.getElementById('root');
    siteRoot.id = 'qs-root';
    pop = el('div', 'qs-pop'); pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-modal', 'true'); pop.setAttribute('aria-label', 'Sign in');
    var box = el('div', 'qs-pbox');
    var x = el('button', 'qs-px'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.innerHTML = icon('close', 20);
    x.onclick = function () { closeSignIn(true); };
    box.appendChild(x);
    if (note) box.appendChild(el('p', 'qs-pnote', note));
    var inner = el('div'); inner.id = 'root'; box.appendChild(inner);
    pop.appendChild(box);
    pop.addEventListener('click', function (e) { if (e.target === pop) closeSignIn(true); });
    document.addEventListener('keydown', escClose);
    document.body.appendChild(pop);
    document.body.style.overflow = 'hidden';
    window.buildAuthScreen();
  }
  function escClose(e) { if (e.key === 'Escape') closeSignIn(true); }
  function closeSignIn(cancelled) {
    if (!pop) return;
    document.removeEventListener('keydown', escClose);
    pop.remove(); pop = null;
    document.body.style.overflow = '';
    var siteRoot = document.getElementById('qs-root');
    if (siteRoot) siteRoot.id = 'root';
    if (cancelled && state.pending) {
      var p = state.pending; state.pending = null;
      p.resolve({ ok: false, message: 'Sign in or create an account to submit your trade-in. Everything you entered is still here.' });
    }
  }

  /* ================================================================ live data without an account */
  var call = QM.call;
  QM.call = function (action, params) {
    if (!signedIn() && action === 'customer.estimate') return call.call(QM, 'public.estimate', params);
    if (!signedIn() && action === 'customer.submitTradeIn') {
      return new Promise(function (resolve) {
        state.pending = { params: params, resolve: resolve };
        openSignIn('Sign in or create your account to submit your trade-in. It takes a minute.');
      });
    }
    return call.apply(QM, arguments);
  };

  // Signed in (or account created) from the pop-up: close it, then either submit the waiting trade-in or
  // open the portal.
  var renderPortal = QM.renderPortal;
  QM.renderPortal = function (portalName) {
    var args = arguments;
    if (pop) closeSignIn(false);
    var p = state.pending; state.pending = null;
    if (!p || portalName !== 'customer') {
      if (p) p.resolve({ ok: false, message: 'Only a customer account can submit a trade-in.' });
      return renderPortal.apply(QM, args);
    }
    return call.call(QM, 'customer.submitTradeIn', p.params).then(function (res) {
      if (!res || !res.ok) { p.resolve(res || { ok: false, message: 'The trade-in could not be submitted.' }); return; }
      renderPortal.apply(QM, args);
      var body = el('div');
      body.appendChild(el('p', null, 'Bring your device to ' + ((res.branch && res.branch.name) || 'the branch you chose') + '. A technician checks it and confirms your final value.'));
      var kv = el('div', 'cx-card'); kv.style.padding = '12px 14px';
      [['Reference', res.tradeInId], ['Estimated value', QM.money(res.estimate) + ' ' + (res.currency || '')], ['Address', res.branch && res.branch.address]].forEach(function (r) {
        if (!r[1]) return; var line = el('div'); line.appendChild(el('strong', null, r[0] + ': ')); line.appendChild(document.createTextNode(String(r[1]))); kv.appendChild(line);
      });
      body.appendChild(kv);
      QM.modal({ title: 'Trade-in submitted', body: body, confirmLabel: 'Done', cancelLabel: '' });
    });
  };

  /* ================================================================ start */
  var style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
  // Only a visitor with no session, on the plain address, gets the website instead of the sign-in card.
  // The kiosk sign-in page (/kiosk) is for staff only: no website there.
  if (!signedIn() && !/^\/kiosk\/?$/i.test(location.pathname)) build();
  window.QMSite = { open: build, signIn: openSignIn };
})();
