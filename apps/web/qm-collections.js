/*
 * Six collections (smartphones, tablets, laptops, smartwatches, headphones & earbuds, gaming consoles).
 *
 *   customer trade-in   brand → collection → model (owner request 2026-12-06): a "collection" step after
 *                       the brand, listing only the collections that brand has models in, and skipped
 *                       (collection set automatically) when the brand has models in one collection only;
 *                       the condition questions that do not apply to the device type are left out
 *                       (the API records their neutral answer itself); the device step asks for an
 *                       IMEI, a serial number, or either, per the product's identifierType.
 *   technician          the identity check reads a serial number instead of an IMEI for serial devices.
 *
 * The API stays authoritative: it applies the same device-type rules, validates the identifier and
 * checks duplicates. Overlay only: the 3.1 screens are wrapped, not edited.
 */
(function (root) {
  'use strict';

  // Line icons (no colour emoji: the portal uses one quiet icon style, see qm-ui.js).
  var ICON = {
    SMARTPHONE: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2',
    TABLET: 'M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2',
    LAPTOP: 'M5 5h14v10H5zM2 19h20',
    WATCH: 'M8 6h8v12H8zM9 6l1-4h4l1 4M9 18l1 4h4l1-4',
    AUDIO: 'M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v6H4zM17 14h3v6h-3z',
    OTHER: 'M6 9h12a4 4 0 0 1 4 4v1a3 3 0 0 1-5 2l-2-2H9l-2 2a3 3 0 0 1-5-2v-1a4 4 0 0 1 4-4zM8 11v4M6 13h4M15 12h.01M18 14h.01'
  };
  function icon(type) {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('width', '34'); svg.setAttribute('height', '34'); svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(NS, 'path'); path.setAttribute('d', ICON[type] || ICON.SMARTPHONE);
    svg.appendChild(path);
    var g = el('div', 'glyph'); g.appendChild(svg); return g;
  }

  // Category tiles: icon and name centred in the tile, both ways (owner request 2026-12-06).
  if (root.document && document.head) {
    var st = document.createElement('style');
    st.textContent = '[data-qm=category-tiles] .cx-tile{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:.6rem}' +
      '[data-qm=category-tiles] .cx-tile .glyph{display:flex;align-items:center;justify-content:center;margin:0 auto}' +
      '[data-qm=category-tiles] .cx-tile .glyph svg{display:block}' +
      '[data-qm=category-tiles] .cx-tile .name{width:100%;text-align:center;margin:0}';
    document.head.appendChild(st);
  }

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
  function F_() { return root.F; }

  function product() {
    var F = F_();
    if (!F || !F.catalog || !F.productId) return null;
    var all = F._allProducts || F.catalog.products || [];
    return all.filter(function (p) { return p.productId === F.productId; })[0] || null;
  }
  function deviceType() { var p = product(); return (p && p.deviceType) || (F_() && F_()._categoryType) || 'SMARTPHONE'; }
  function identifierType() { var p = product(); return (p && p.identifierType) || 'IMEI'; }
  function applies(q, type) { return !q.deviceTypes || !q.deviceTypes.length || q.deviceTypes.indexOf(type) > -1; }

  /** Categories that have at least one model on sale (for one brand, when given), in catalogue order. */
  function liveCategories(brandId) {
    var F = F_();
    var all = F._allProducts || F.catalog.products || [];
    if (brandId) all = all.filter(function (p) { return p.brandId === brandId; });
    var has = {};
    all.forEach(function (p) { if (p.categoryId) has[p.categoryId] = (has[p.categoryId] || 0) + 1; });
    return (F.catalog.categories || []).filter(function (c) { return has[c.categoryId]; })
      .map(function (c) {
        var types = {};
        all.forEach(function (p) { if (p.categoryId === c.categoryId && p.deviceType) types[p.deviceType] = 1; });
        return { c: c, count: has[c.categoryId], type: Object.keys(types)[0] || 'SMARTPHONE' };
      });
  }

  function setCategory(cat) {
    var F = F_();
    if (!F._allProducts) F._allProducts = (F.catalog.products || []).slice();
    F.categoryId = cat ? cat.c.categoryId : null;
    F.categoryName = cat ? cat.c.name : '';
    F._categoryType = cat ? cat.type : null;
    F.catalog.products = cat ? F._allProducts.filter(function (p) { return p.categoryId === cat.c.categoryId; }) : F._allProducts.slice();
  }

  /** The brand changed since the collection was chosen: forget the collection. */
  function syncBrand() {
    var F = F_();
    if (F._qmCatBrand !== F.brandId) { F._qmCatBrand = F.brandId; if (F.categoryId) setCategory(null); }
  }
  function brandCategories() { syncBrand(); return liveCategories(F_().brandId); }
  function findCat(cats, id) { return cats.filter(function (c) { return c.c.categoryId === id; })[0] || null; }

  function stepCategory(body, host) {
    var F = F_();
    var cats = brandCategories();
    root.heading(body, 'Which ' + (F.brandName ? F.brandName + ' ' : '') + 'device?');
    var tiles = el('div', 'cx-tiles');
    tiles.setAttribute('data-qm', 'category-tiles');
    cats.forEach(function (cat) {
      var tile = el('button', 'cx-tile' + (F.categoryId === cat.c.categoryId ? ' on' : ''));
      tile.type = 'button';
      tile.setAttribute('data-qm', 'category-' + (cat.c.slug || cat.c.categoryId));
      var src = root.QM && QM.safeImageUrl ? QM.safeImageUrl(cat.c.imageUrl || cat.c.iconUrl) : '';
      if (src) { var img = document.createElement('img'); img.src = src; img.alt = ''; tile.appendChild(img); }
      else tile.appendChild(icon(cat.type));
      tile.appendChild(el('div', 'name', cat.c.name));
      tile.onclick = function () {
        if (F.categoryId !== cat.c.categoryId) {
          F.productId = null; F.variantId = null; F.colorId = null;
          F.estimate = null; F.answers = {}; F.imei = ''; F.serial = '';
        }
        setCategory(cat);
        root.flowAdvance(host);
      };
      tiles.appendChild(tile);
    });
    body.appendChild(tiles);
    var current = findCat(cats, F.categoryId);
    body.appendChild(root.flowFoot(host, current ? { next: function () { setCategory(current); root.flowAdvance(host); } } : {}));
  }

  /** A brand with models in one collection only: no choice to make, set it and walk past. */
  function skipCategory() {
    var F = F_();
    if (!F || !F.catalog || !F.brandId) return false;
    var cats = brandCategories();
    if (cats.length > 1) return false;
    if (cats.length === 1) setCategory(cats[0]);
    return true;
  }

  /* Back walks past screens that skip themselves (collection, colour), instead of landing on one
     and being pushed forward again to where the customer already was. */
  if (typeof root.flowBack === 'function' && typeof root.renderFlow === 'function') {
    root.flowBack = function (host) {
      var F = F_();
      var steps = root.flowSteps();
      F.step--;
      while (F.step > 0 && steps[F.step] && steps[F.step].skip && steps[F.step].skip()) F.step--;
      root.renderFlow(host);
    };
  }

  /* Brand first: the brand screen always lists every brand with models, whatever collection was picked before. */
  if (typeof root.stepBrand === 'function') {
    var legacyBrand = root.stepBrand;
    root.stepBrand = function () {
      var F = F_();
      if (F && F.catalog) {
        if (!F._allProducts) F._allProducts = (F.catalog.products || []).slice();
        F.catalog.products = F._allProducts.slice();
      }
      return legacyBrand.apply(this, arguments);
    };
  }

  /* ---------------------------------------------------------------- the step list */
  if (typeof root.flowSteps === 'function') {
    var legacySteps = root.flowSteps;
    root.flowSteps = function () {
      var F = F_();
      if (F && F.questions) {
        if (!F._allQuestions) F._allQuestions = F.questions.slice();
        var type = deviceType();
        F.questions = F._allQuestions.filter(function (q) { return applies(q, type); });
        Object.keys(F.answers || {}).forEach(function (k) {
          if (!F.questions.some(function (q) { return q.key === k; })) delete F.answers[k];
        });
      }
      var steps = legacySteps.apply(this, arguments);
      if (F && F.catalog && liveCategories().length > 1) {
        // Brand → collection → model: right after the brand (the step list stays the same length
        // whichever brand is picked, so Back and the review screen's Change controls keep their places).
        var at = steps.map(function (x) { return x.key; }).indexOf('brand');
        steps.splice(at < 0 ? 0 : at + 1, 0, { key: 'category', label: 'Collection', render: stepCategory, skip: skipCategory });
      }
      steps.forEach(function (st) {
        if (st.key !== 'review' || st._qmCollections) return;
        var render = st.render;
        st.render = function (body) { var r = render.apply(this, arguments); relabelReview(body); return r; };
        st._qmCollections = true;
      });
      return steps;
    };
  }

  /* ---------------------------------------------------------------- model tiles without a picture */
  if (typeof root.stepModel === 'function') {
    var legacyModel = root.stepModel;
    root.stepModel = function (body) {
      var out = legacyModel.apply(this, arguments);
      var F = F_();
      function fix() {
        if (!body) return;
        body.querySelectorAll('.cx-tile').forEach(function (tile) {
          var g = tile.querySelector('.glyph'); var name = tile.querySelector('.name');
          if (!g || !name || g.getAttribute('data-qm-icon')) return;
          var p = (F.catalog.products || []).filter(function (x) { return x.model === name.textContent; })[0];
          if (!p || !p.deviceType || p.deviceType === 'SMARTPHONE') return;
          var ic = icon(p.deviceType); ic.setAttribute('data-qm-icon', '1');
          tile.replaceChild(ic, g);
        });
      }
      fix();
      var search = body && body.querySelector('input[type=search]');
      if (search) search.addEventListener('input', function () { setTimeout(fix, 0); });
      return out;
    };
  }

  /* ---------------------------------------------------------------- the device step */
  function serialStep(body, host, either) {
    var F = F_();
    var noun = either ? 'IMEI or serial number' : 'serial number';
    root.heading(body, 'Your device details',
      'The ' + noun + ' identifies your exact device. We check it against the device when you bring it in.');

    var input = QM.input('text', F.imei, either ? '15-digit IMEI or serial number' : 'Serial number');
    input.className = 'serial-input';
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('autocapitalize', 'characters');
    input.setAttribute('data-qm', 'serial-input');
    input.maxLength = 34;
    var field = el('div', 'cx-field');
    field.appendChild(el('label', null, either ? 'IMEI or serial number' : 'Serial number'));
    field.appendChild(input);
    field.appendChild(el('div', 'hint', either
      ? 'Cellular models: dial *#06# or see Settings › About for the IMEI. Wi-Fi models: use the serial number in Settings › About or on the box.'
      : 'Printed on the device or its box, and shown in the device settings (About).'));
    body.appendChild(field);

    var feedback = el('div', 'cx-quiet');
    feedback.style.marginTop = '-.6rem'; feedback.style.marginBottom = '1rem';
    feedback.setAttribute('data-qm', 'serial-status');
    body.appendChild(feedback);

    var notes = el('textarea');
    notes.value = F.notes;
    notes.placeholder = 'A repair, a replaced part, anything unusual.';
    var nf = el('div', 'cx-field');
    nf.appendChild(el('label', null, 'Anything else we should know? (optional)'));
    nf.appendChild(notes);
    nf.appendChild(el('div', 'hint', 'Being upfront does not lower your value. Our technician will find it anyway, and it makes the visit quicker.'));
    body.appendChild(nf);

    function clean(v) { return String(v || '').toUpperCase().replace(/\s+/g, ''); }
    function valid(v) {
      if (either && /^[0-9]{15}$/.test(v)) return root.QMImei && QMImei.core && QMImei.core.luhn ? QMImei.core.luhn(v) : true;
      return /^[A-Z0-9][A-Z0-9-]{3,29}$/.test(v);
    }
    var foot = root.flowFoot(host, {
      label: 'Continue',
      disabled: !valid(clean(F.imei)),
      next: function () {
        var v = clean(input.value);
        if (!valid(v)) { QM.toast(either ? 'Enter the 15-digit IMEI or the serial number.' : 'Enter the serial number (4-30 letters and digits).', 'danger'); return; }
        F.imei = v; F.serial = /^[0-9]{15}$/.test(v) ? '' : v; F.notes = notes.value.trim();
        flowAdvance(host);
      }
    });
    body.appendChild(foot);
    var gate = foot.querySelector('.cx-cta:not(.back)');
    input.oninput = function () {
      var v = clean(input.value);
      F.imei = v;
      var ok = valid(v);
      if (gate) gate.disabled = !ok;
      feedback.textContent = !v ? '' : ok ? ('✓ ' + (/^[0-9]{15}$/.test(v) ? 'IMEI' : 'Serial number') + ' looks right')
        : (either && /^[0-9]+$/.test(v) ? v.length + ' of 15 digits' : '4-30 letters, digits or dashes');
      feedback.style.color = !v ? '' : ok ? 'var(--cx-ok)' : '';
    };
    input.oninput();
  }

  if (typeof root.stepDevice === 'function') {
    var imeiStep = root.stepDevice;   // already wrapped by qm-imei.js (scan / confirm)
    root.stepDevice = function (body, host) {
      var t = identifierType();
      if (t === 'SERIAL') return serialStep(body, host, false);
      if (t === 'IMEI_OR_SERIAL') return serialStep(body, host, true);
      return imeiStep.apply(this, arguments);
    };
  }

  /* ---------------------------------------------------------------- review: label the identifier */
  function relabelReview(body) {
      var F = F_();
      var isSerial = F && F.imei && !/^[0-9]{15}$/.test(F.imei);
      if (isSerial && body) {
        var walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        var n, imeiLabel = null, serialLabel = null;
        while ((n = walker.nextNode())) {
          if (n.nodeValue === 'IMEI' && !imeiLabel) imeiLabel = n;
          else if (n.nodeValue === 'Serial' && !serialLabel) serialLabel = n;
        }
        if (imeiLabel) imeiLabel.nodeValue = 'Serial number';
        if (serialLabel) { var r2 = serialLabel.parentNode && serialLabel.parentNode.parentNode; if (r2) r2.style.display = 'none'; }
      }
  }

  /* Serial numbers are masked as serials (first 3, stars, last 3), IMEIs exactly as before. */
  if (typeof root.cxMaskImei === 'function') {
    var legacyMask = root.cxMaskImei;
    root.cxMaskImei = function (v) {
      var raw = String(v || '').toUpperCase();
      if (!/[A-Z]/.test(raw)) return legacyMask.apply(this, arguments);
      var a = raw.replace(/[^A-Z0-9]/g, '');
      return a.length <= 6 ? a : a.slice(0, 3) + a.slice(3, -3).replace(/./g, '*') + a.slice(-3);
    };
  }

  /* ---------------------------------------------------------------- technician identity check */
  if (typeof root.imeiCard === 'function') {
    var imeiCardPrev = root.imeiCard;   // qm-imei.js scan/confirm wrapper
    root.imeiCard = function () {
      var insp = root.insp;
      var type = insp && insp.device && insp.device.identifierType;
      if (type !== 'SERIAL') return imeiCardPrev.apply(this, arguments);
      var body = el('div');
      if (insp.inspection.imeiConfirmed) {
        var okBox = el('div', 'notice ok');
        okBox.appendChild(el('strong', null, 'Serial number confirmed'));
        okBox.appendChild(document.createTextNode('This is the device the customer registered.'));
        body.appendChild(okBox);
        return QM.card('Identity', body);
      }
      body.appendChild(el('p', 'soft', 'Read the serial number off the device (label, box or Settings › About) and type it here. ' +
        'The number the customer gave us is deliberately not shown, so this check means something.'));
      var input = QM.input('text', '', 'Serial number');
      input.className = 'code-input serial-input';
      input.setAttribute('autocapitalize', 'characters');
      input.setAttribute('data-qm', 'tech-serial-input');
      input.maxLength = 34;
      input.style.letterSpacing = '.08em'; input.style.fontSize = '1.15rem';
      body.appendChild(QM.field(null, input));
      var result = el('div');
      body.appendChild(result);
      body.appendChild(QM.button('Check serial number', function () {
        var value = String(input.value || '').toUpperCase().replace(/\s+/g, '');
        if (!/^[A-Z0-9][A-Z0-9-]{3,29}$/.test(value)) { QM.toast('A serial number is 4-30 letters and digits.', 'danger'); return; }
        QM.call('tech.checkImei', { tradeInId: insp.tradeInId, scannedImei: value }).then(function (res) {
          QM.clear(result);
          if (!res.ok) { result.appendChild(el('div', 'notice danger', res.message)); return; }
          if (res.match) { QM.toast('Serial number confirmed.', 'ok'); root.openInspection(insp.tradeInId); return; }
          var n = el('div', 'notice danger');
          n.appendChild(el('strong', null, 'This is not the registered device'));
          n.appendChild(document.createTextNode('Do not proceed. Check you have the right device, and speak to the customer.'));
          result.appendChild(n);
        });
      }, 'block'));
      return QM.card('Identity', body);
    };
  }

  root.QMCollections = { liveCategories: function () { return F_() && F_().catalog ? liveCategories() : []; }, applies: applies };
})(typeof window !== 'undefined' ? window : globalThis);
