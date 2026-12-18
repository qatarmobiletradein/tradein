/*
 * qm-flow.js — customer trade-in flow: choose the PARTNER first, then a BRANCH of that partner.
 * (Owner decision 2026-10-10.) The hash-checked 3.1 screens stay byte-for-byte; this file replaces
 * a few of their global functions after they load:
 *
 *   flowSteps()  brand → model → storage → colour → questions → estimate → device → shop (partner) →
 *                branch → review   (owner request 2026-12-17: the device first, the place at the end; 2026-10-10 had
 *                the shop first). A partner chosen on the website's home page skips the partner step; at a kiosk
 *                both are skipped (the kiosk is the place).
 *   CX_PHASES / phaseOf()   the "Shop" phase just before the review in the progress rail
 *   stepShop()   the partner list only (no branches)
 *   stepBranch() the branches of the chosen partner, loaded from public.vendorBranches —
 *                filtered on the SERVER; creating the trade-in checks the pair again.
 *
 * The estimate is unchanged (master price; no partner-specific pricing is introduced here).
 */
(function () {
  'use strict';
  if (typeof window.flowSteps !== 'function' || typeof window.stepShop !== 'function') return;

  var legacyReview = window.stepReview;

  var ONLINE_PHASES = [
    { key: 'device',    label: 'Device' },
    { key: 'condition', label: 'Condition' },
    { key: 'estimate',  label: 'Estimate' },
    { key: 'details',   label: 'Details' },
    { key: 'shop',      label: 'Shop' },
    { key: 'review',    label: 'Review' }
  ];
  // At a kiosk the staff member enters the device, then inspects it on the technician's screen (owner decision
  // 2026-12-18): no customer questions, no estimate, no shop or branch.
  var KIOSK_PHASES = [
    { key: 'device',  label: 'Device' },
    { key: 'details', label: 'IMEI' },
    { key: 'inspect', label: 'Inspection' }
  ];
  window.CX_PHASES = ONLINE_PHASES;

  window.phaseOf = function (step) {
    if (step.key === 'kstart') return 'inspect';
    if (step.key === 'shop' || step.key === 'branch') return 'shop';
    if (step.key.indexOf('q:') === 0) return 'condition';
    if (step.key === 'estimate') return 'estimate';
    if (step.key === 'review') return 'review';
    if (step.key === 'device') return 'details';
    return 'device';
  };

  window.flowSteps = function () {
    var steps = [
      { key: 'brand',   label: 'Brand',   render: window.stepBrand },
      { key: 'model',   label: 'Model',   render: window.stepModel },
      { key: 'storage', label: 'Storage', render: window.stepStorage },
      { key: 'colour',  label: 'Colour',  render: stepColour,
        skip: function () { return !window.currentProduct() || !window.currentProduct().colors.length; } }
    ];
    window.CX_PHASES = F.qmLockedPlace ? KIOSK_PHASES : ONLINE_PHASES;
    if (F.qmLockedPlace) {
      steps.push({ key: 'device', label: 'IMEI', render: window.stepDevice });
      steps.push({ key: 'kstart', label: 'Inspection', render: function (b, h) { return window.QMKioskStart ? window.QMKioskStart(b, h) : null; } });
      return steps;
    }
    (F.questions || []).forEach(function (q) {
      steps.push({ key: 'q:' + q.key, label: q.group, question: q,
        render: function (body) { return window.stepQuestion(body, q); } });
    });
    steps.push({ key: 'estimate', label: 'Your value', render: window.stepEstimate });
    steps.push({ key: 'device',   label: 'Device',     render: window.stepDevice });
    if (!F.qmLockedPlace) {
      if (!F.qmPartnerPicked) steps.push({ key: 'shop', label: 'Shop', render: window.stepShop });
      steps.push({ key: 'branch', label: 'Branch', render: stepBranch });
    }
    steps.push({ key: 'review',   label: 'Review',     render: function (b, h) { F.qmSeenReview = true; return legacyReview(b, h); } });
    return steps;
  };

  /* A step that is not in this flow (the partner when it was picked on the home page; both at a kiosk):
     the nearest step that is, so "Change" on the review screen still lands somewhere sensible. */
  var goTo = window.flowGoToStep;
  window.flowGoToStep = function (host, key) {
    var keys = window.flowSteps().map(function (x) { return x.key; });
    if (keys.indexOf(key) < 0 && key === 'shop') key = keys.indexOf('branch') >= 0 ? 'branch' : 'review';
    return goTo(host, key);
  };

  /* Colour: the 3.1 screen, with each colour's own photo shown large (3:2, the catalogue image frame). */
  var legacyColour = window.stepColour;
  function stepColour(body, host) {
    var r = legacyColour(body, host);
    var imgs = body.querySelectorAll('.cx-choice img');
    for (var i = 0; i < imgs.length; i++) imgs[i].className = 'qm-colour-img';
    return r;
  }

  /* After a choice: straight back to the review screen when the person came from there. */
  function next(host) {
    if (F.qmSeenReview && F.branchId) window.flowGoToStep(host, 'review');
    else window.flowAdvance(host);
  }

  function choice(label, sub, logoUrl, selected, onPick) {
    var b = QM.el('button', 'cx-choice' + (selected ? ' on' : ''));
    b.type = 'button';
    if (QM.safeImageUrl(logoUrl)) {
      var img = document.createElement('img');
      img.src = QM.safeImageUrl(logoUrl); img.alt = '';
      b.appendChild(img);
    }
    var inner = QM.el('div', 'body');
    inner.appendChild(QM.el('div', 'label', label));
    if (sub) inner.appendChild(QM.el('div', 'sub', sub));
    b.appendChild(inner);
    b.appendChild(QM.el('div', 'tick', '✓'));
    b.onclick = onPick;
    return b;
  }

  /* ---- 1. the partner ---------------------------------------------------- */
  window.stepShop = function (body, host) {
    window.heading(body, 'Where will you bring your device?',
      'Choose the shop, then the branch you can get to. We check the device there and you receive the value.');
    var vendors = F.vendors || [];
    if (!vendors.length) {
      body.appendChild(QM.el('div', 'cx-note warn', 'No shops are accepting trade-ins right now.'));
      body.appendChild(window.flowFoot(host, {}));
      return;
    }
    vendors.forEach(function (v) {
      var n = (v.branches || []).length;
      body.appendChild(choice(v.name, n === 1 ? '1 branch' : n + ' branches', v.logoUrl, F.vendorId === v.vendorId, function () {
        if (F.vendorId !== v.vendorId) { F.branchId = null; F.branchName = ''; F.branchAddress = ''; }
        F.vendorId = v.vendorId; F.vendorName = v.name;
        window.flowAdvance(host); // always on to the branch step
      }));
    });
    body.appendChild(window.flowFoot(host, {}));
  };

  /* ---- 2. a branch of that partner (server-filtered) ---------------------- */
  function stepBranch(body, host) {
    if (!F.vendorId) { window.flowGoToStep(host, 'shop'); return; }
    window.heading(body, 'Which ' + F.vendorName + ' branch?', 'Only ' + F.vendorName + ' branches are listed.');
    var list = QM.el('div');
    list.appendChild(QM.el('div', 'cx-note', 'Loading branches…'));
    body.appendChild(list);
    body.appendChild(window.flowFoot(host, {}));
    var forVendor = F.vendorId;
    QM.call('public.vendorBranches', { vendorId: forVendor }).then(function (res) {
      if (F.vendorId !== forVendor || !list.isConnected) return; // the person moved on
      QM.clear(list);
      if (!res.ok) { list.appendChild(QM.el('div', 'cx-note warn', res.message || 'The branches could not be loaded.')); return; }
      if (!res.branches.length) { list.appendChild(QM.el('div', 'cx-note warn', 'This shop has no branch accepting trade-ins right now.')); return; }
      res.branches.forEach(function (b) {
        list.appendChild(choice(b.name, b.address || '', null, F.branchId === b.branchId, function () {
          F.branchId = b.branchId; F.branchName = b.name; F.branchAddress = b.address || '';
          next(host);
        }));
      });
    });
  }

  /* Customer words name the partner and branch, never "the shop" (owner request 2026-12-09). */
  function placeOf(t) { return [t && t.vendor, t && t.branch].filter(Boolean).join(' \u2013 '); }

  // After sending the request: the server's sentence ("Our inspection team will contact you. You can bring
  // your device to Carrefour – Villaggio. …") replaces the generic one.
  if (typeof window.renderSubmitted === 'function') {
    var baseSubmitted = window.renderSubmitted;
    window.renderSubmitted = function (host, res) {
      baseSubmitted(host, res);
      var p = host.querySelector('.cx-success .cx-soft');
      if (p && res && res.message) p.textContent = res.message;
    };
  }
  // The trade-in whose offer the customer just accepted together with the terms: the accept call says so.
  var termsAcceptedFor = null;
  if (window.QM && typeof QM.call === 'function') {
    var callBeforeTerms = QM.call;
    QM.call = function (action, params) {
      if (action === 'customer.acceptOffer' && params && termsAcceptedFor && params.tradeInId === termsAcceptedFor) {
        params = Object.assign({}, params, { termsAccepted: true, termsVersion: window.QM_TERMS ? QM_TERMS.version : '' });
        return callBeforeTerms.call(this, action, params);
      }
      return callBeforeTerms.apply(this, arguments);
    };
  }
  // "Accept this offer?": where to hand the device over, and "trade-in value" (not every partner pays a voucher).
  if (typeof window.cxAccept === 'function') {
    var baseAccept = window.cxAccept;
    window.cxAccept = function (t) {
      var place = placeOf(t), realModal = QM.modal;
      QM.modal = function (o) {
        QM.modal = realModal;
        if (o && typeof o.body === 'string') o.body = o.body.replace('Hand the device over at the shop to receive your voucher.',
          'Hand the device over at ' + (place || 'the branch you chose') + ' to receive your trade-in value.');
        // The customer accepts the terms and conditions with the offer (owner request 2026-12-14).
        if (o && typeof o.body === 'string' && window.QM_TERMS) {
          var box = document.createElement('div');
          var para = document.createElement('p'); para.textContent = o.body; box.appendChild(para);
          var terms = QM_TERMS.checkbox();
          box.appendChild(terms.el);
          o.body = box;
          o.collect = function () {
            if (!terms.input.checked) { QM.toast('Please read and accept the terms and conditions.', 'danger'); return false; }
            termsAcceptedFor = t && t.tradeInId;
            return true;
          };
        }
        return realModal.apply(QM, arguments);
      };
      try { return baseAccept(t); } finally { QM.modal = realModal; }
    };
  }

  // Profile: the email field shows the saved email (it used to open empty, so a saved email looked lost),
  // and a save keeps the session's copy current.
  if (QM && typeof QM.call === 'function') {
    var callBefore = QM.call;
    QM.call = function (action, params) {
      var pr = callBefore.apply(QM, arguments);
      if (action === 'customer.updateProfile' && pr && typeof pr.then === 'function') {
        pr.then(function (res) { if (res && res.ok && res.customer && QM.state.me) QM.state.me.email = res.customer.email || ''; });
      }
      return pr;
    };
  }
  function fillProfileEmail(root) {
    var me = QM.state && QM.state.me; if (!me || !me.email) return;
    [].forEach.call((root || document).querySelectorAll('.cx-field input[type="email"]'), function (inp) {
      if (inp.getAttribute('data-qm-filled') || inp.value) return;
      var lab = inp.parentNode && inp.parentNode.querySelector('label');
      if (lab && /^Email/i.test(lab.textContent || '')) { inp.value = me.email; inp.setAttribute('data-qm-filled', '1'); }
    });
  }
  if (window.MutationObserver) new MutationObserver(function () { fillProfileEmail(); }).observe(document.body, { childList: true, subtree: true });

  /* Admin › Customers: "Set password" (owner decision 2026-12-14 — no codes for customers: a customer who forgot
     the password, or registered before passwords existed, asks Qatar Mobile, which sets a new one here). */
  if (typeof QM.route === 'function' && typeof QM.go === 'function') {
    QM.route('a-customers', function (params) {
      var filters = params.filters || {};
      var wrap = QM.el('div');
      if (typeof window.filterBar === 'function') {
        wrap.appendChild(window.filterBar([{ key: 'search', type: 'search', label: 'Search', placeholder: 'Name, phone or email', value: filters.search }],
          function (f) { QM.go('a-customers', { filters: f }); }));
      }
      var list = QM.el('div');
      wrap.appendChild(list);
      list.appendChild(QM.loadingBlock());
      QM.call('admin.customers', filters).then(function (res) {
        QM.clear(list);
        if (!res.ok) { list.appendChild(QM.errorBlock(res.message)); return; }
        list.appendChild(QM.el('div', 'hint mb', 'Customers sign in with their mobile number (or email) and a password — no code is sent. ' +
          'A customer who forgot the password, or registered before passwords existed, gets a new one here.'));
        list.appendChild(QM.table([
          { key: 'name', label: 'Name' },
          { key: 'phone', label: 'Phone' },
          { key: 'email', label: 'Email' },
          { key: 'tradeInCount', label: 'Trade-ins', numeric: true },
          { key: 'totalPaid', label: 'Paid out', numeric: true, render: function (r) { return QM.money(r.totalPaid); } },
          { key: 'lastLogin', label: 'Last seen' },
          { key: 'status', label: 'Status', render: function (r) { return QM.el('span', 'pill ' + (r.active ? 'ok' : ''), r.status); } },
          { key: 'pw', label: '', render: function (r) {
            var b = QM.button('Set password', function () { setCustomerPassword(r); }, 'small secondary');
            b.setAttribute('data-qm', 'cust-set-password');
            return b;
          } }
        ], res.customers));
      });
      return wrap;
    });
  }
  function setCustomerPassword(r) {
    var box = document.createElement('div');
    box.appendChild(QM.el('p', null, 'New password for ' + r.name + ' (' + r.phone + '). Tell the customer this password; every earlier sign-in of this customer ends.'));
    var pw = QM.input('text', '', 'At least 8 characters, letters and a number');
    pw.setAttribute('autocomplete', 'off');
    pw.setAttribute('data-qm', 'cust-new-password');
    box.appendChild(QM.field('New password', pw));
    QM.modal({ title: 'Set customer password', body: box, confirmLabel: 'Set password',
      collect: function () { var v = pw.value; if (v.length < 8 || !/[A-Za-z]/.test(v) || !/\d/.test(v)) { QM.toast('At least 8 characters, with letters and at least one number.', 'danger'); return false; } return v; }
    }).then(function (v) {
      if (!v) return;
      QM.call('admin.setCustomerPassword', { customerId: r.customerId, password: v }).then(function (res) { QM.report(res); });
    });
  }
})();

/* Partner logos on the shop and branch choices look the same size (owner request 2026-12-15): a square logo
   (the round Qatar Mobile mark) is drawn smaller inside its tile than a wide one (the Carrefour wordmark),
   so both carry the same visual weight. */
(function () {
  'use strict';
  if (!window.document) return;
  function balance(img) {
    if (!img.naturalWidth || !img.naturalHeight) return;
    img.classList.toggle('qm-logo-square', img.naturalWidth / img.naturalHeight < 1.6);
  }
  document.addEventListener('load', function (e) {
    var t = e.target;
    if (t && t.tagName === 'IMG' && t.closest && t.closest('.cx-choice')) balance(t);
  }, true);
})();
