/*
 * qm-docs.js — dedicated printable documents (approved business update 2026-12-05).
 *
 *   A Trade-In Order             B Qatar Mobile Digital Voucher     C Carrefour Credit / Voucher Confirmation
 *   D Cash Payment Receipt       E Technical Evaluation Report      F Monthly Settlement Statement
 *   G Reports and consolidated order lists
 *
 * Every document is its own A4 page (or pages) rendered in a print preview over the app. Printing shows
 * ONLY the document pages (never the dashboard). "Download PDF" renders the same pages to a PDF in the
 * browser (vendored html2pdf, loaded on demand). QR codes are generated in the browser (vendored
 * qrcode-generator) from the document's verification URL. The Qatar Mobile logo is the original SVG
 * from BrandAssets.html (read from --qm-logo / --qm-wordmark), never redrawn; sized by height only.
 *
 * Opening or printing a document never changes anything: it only reads data the API returned.
 */
(function () {
  'use strict';

  var VENDOR = { qr: '/vendor/qrcode-generator-1.4.4.min.js', pdf: '/vendor/html2pdf-0.10.3.bundle.min.js' };
  var loaded = {};
  function loadScript(src) {
    if (loaded[src]) return loaded[src];
    loaded[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { delete loaded[src]; reject(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
    return loaded[src];
  }

  /* ------------------------------------------------------------- helpers */

  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    var x = Number(n) || 0;
    return x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function qar(n, c) { return (c || 'QAR') + ' ' + money(n); }
  function cssUrl(name) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(name) || '';
    var m = /url\(\s*['"]?(data:image\/svg\+xml[^'")]+)['"]?\s*\)/.exec(v);
    return m ? m[1] : '';
  }
  // The original artwork, sized by height so the aspect ratio can never change.
  function logoMark(h) { var u = cssUrl('--qm-logo'); return u ? '<img class="qd-mark" alt="Qatar Mobile" src="' + u + '" style="height:' + h + 'mm;width:auto">' : ''; }
  function wordmark(h) { var u = cssUrl('--qm-wordmark'); return u ? '<img class="qd-word" alt="Qatar Mobile" src="' + u + '" style="height:' + h + 'mm;width:auto">' : '<strong>Qatar Mobile</strong>'; }
  function brand(h) { return '<span class="qd-brand">' + logoMark(h) + wordmark(h * 0.62) + '</span>'; }
  function verifyUrl(path) { return path ? ((window.QM_DOC_ORIGIN || location.origin) + path) : ''; }
  function qrSvg(text, mm) {
    if (!text || typeof window.qrcode !== 'function') return '';
    var q = window.qrcode(0, 'M'); q.addData(text); q.make();
    return '<span class="qd-qr" data-text="' + esc(text) + '" style="width:' + mm + 'mm;height:' + mm + 'mm">' + q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) + '</span>';
  }
  // English only (owner decision 2026-12-05): the Arabic argument is ignored.
  function bi(en) { return esc(en); }
  function kv(label, ar, value, cls) {
    var empty = value === '' || value === null || value === undefined;
    // Short values (mobile numbers, dates, references) never break across lines.
    var plain = empty ? '' : String(value).replace(/<[^>]*>/g, '');
    var nw = !empty && plain.length <= 22 ? ' nw' : '';
    return '<div class="qd-kv' + (cls ? ' ' + cls : '') + '"><div class="k">' + bi(label, ar) + '</div><div class="v' + nw + '" dir="auto">' + (empty ? '—' : value) + '</div></div>';
  }
  function section(title, ar, inner, breakable) { return '<section class="qd-sec' + (breakable ? ' breakable' : '') + '"><h3>' + bi(title, ar) + '</h3>' + inner + '</section>'; }
  function stamp(text, kind) { return '<span class="qd-stamp ' + (kind || '') + '">' + esc(text) + '</span>'; }
  function now() {
    var d = new Date(Date.now() + 3 * 3600 * 1000);
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
  function header(title, titleAr, ref, extra) {
    return '<header class="qd-head"><div class="qd-head-l">' + brand(17) + '</div>' +
      '<div class="qd-head-r"><div class="qd-title">' + esc(title) + '</div>' + 
      (ref ? '<div class="qd-ref">' + esc(ref) + '</div>' : '') + (extra || '') + '</div></header>';
  }
  function footer(note) {
    return '<footer class="qd-foot"><span>' + esc(note || 'Qatar Mobile Trade-In') + '</span><span>Generated ' + esc(now()) + ' (Qatar time)</span></footer>';
  }
  function page(inner, opts) {
    opts = opts || {};
    return '<div class="qmdoc-page' + (opts.landscape ? ' landscape' : '') + (opts.flow ? ' flow' : '') + '"><div class="qd-inner">' + inner + '</div></div>';
  }
  function ackKind(s) { return s === 'CONFIRMED' ? 'ok' : s === 'NOT_RECEIVED' ? 'bad' : s === 'PENDING' ? 'warn' : ''; }

  /* ------------------------------------------------------------- terms and conditions (owner request 2026-12-14) */

  // Its own A4 page right after every document the customer receives (order, evaluation, voucher, receipts), so
  // printed double-sided the terms are on the BACK of each sheet (owner request 2026-12-14); the front keeps its layout.
  // A Carrefour document carries the Repair & Trade-in Acknowledgement – Carrefour, filled in, on one page of small
  // print (owner request 2026-12-19); every other document carries the trade-in terms.
  function isCarrefour(d) { return /carrefour/i.test((d && (d.vendorName || d.vendor)) || ''); }
  function ackPage(d, ref) {
    return page(QM_ACK.compact({ reference: ref, date: new Date().toISOString().slice(0, 10), name: d.customerName, phone: d.customerPhone || d.customerMobile,
      device: d.device, imei: d.imei, idDocument: d.idDocument, consent: d.dataConsent, tradeIn: true,
      staff: (d.evaluation && d.evaluation.technician) || d.issuedBy || d.employeeName || '' }));
  }
  function termsPage(ref, note, d) {
    if (d && isCarrefour(d) && window.QM_ACK) return ackPage(d, ref);
    if (!window.QM_TERMS) return '';
    var body = header('Terms and Conditions', 'الشروط والأحكام', ref) +
      QM_TERMS.html({ cls: 'qd-terms', title: 'Trade-in terms and conditions',
        accepted: note || ('The customer accepted these terms (version ' + QM_TERMS.version + ') in the Qatar Mobile Trade-In app when creating the account and when accepting the offer.') }) +
      footer('Terms and conditions · version ' + QM_TERMS.version);
    return page(body);
  }

  /* ------------------------------------------------------------- A. trade-in order */

  function orderDoc(d) {
    var ev = d.evaluation || {};
    var dates = d.dates || {};
    var timeline = [['Submitted', 'تقديم الطلب', dates.submitted], ['Evaluated', 'الفحص الفني', dates.evaluated], ['Approved by Qatar Mobile', 'اعتماد قطر موبايل', dates.approved],
      ['Accepted by customer', 'قبول العميل', dates.accepted], ['Device received', 'استلام الجهاز', dates.received], ['Payout issued', 'إصدار القيمة', dates.issued],
      ['Customer acknowledgment', 'تأكيد العميل', dates.acknowledged], ['Partner paid', 'الدفع للشريك', dates.paid], ['Closed', 'الإغلاق', dates.closed]]
      .filter(function (r) { return r[2]; });
    var qr = qrSvg(verifyUrl(d.verifyPath), 26);
    var body = header('Trade-In Order', 'طلب استبدال', d.tradeInId,
      '<div class="qd-sub">' + esc(d.vendorName) + ' · ' + esc(d.branchName) + '</div>') +
      '<div class="qd-hero"><div><div class="qd-hero-label">' + bi('Approved trade-in value', 'القيمة المعتمدة') + '</div><div class="qd-hero-value">' + esc(qar(d.approvedValue, d.currency)) + '</div>' +
      '<div class="qd-hero-meta">' + esc(d.approvalStatus) + (d.approvedDate ? ' · ' + esc(d.approvedDate) : '') + ' · ' + esc(d.statusLabel) + '</div></div>' +
      (qr ? '<div class="qd-qrbox qd-qrfix">' + qr + '<div class="qd-qrcap">' + bi('Order verification', 'التحقق من الطلب') + '<br><small>Not a voucher · no cash value</small></div></div>' : '') + '</div>' +
      '<div class="qd-grid2">' +
      section('Customer', 'العميل', kv('Name', 'الاسم', esc(d.customerName)) + kv('Registered mobile', 'رقم الجوال المسجل', esc(d.customerPhone))) +
      section('Vendor and branch', 'الشريك والفرع', kv('Vendor', 'الشريك', esc(d.vendorName)) + kv('Branch', 'الفرع', esc(d.branchName))) +
      section('Device', 'الجهاز', kv('Device', 'الجهاز', esc(d.device)) + kv('Colour', 'اللون', esc(d.color)) + kv(d.identifierLabel || 'IMEI', 'الرقم التسلسلي', '<span class="qd-mono">' + esc(d.imei) + '</span>')) +
      section('Technical evaluation', 'الفحص الفني', kv('Grade', 'التصنيف', esc((ev.grade || d.grade || '') + (ev.gradeName ? ' — ' + ev.gradeName : ''))) +
        kv('Condition score', 'درجة الحالة', ev.conditionScore === null || ev.conditionScore === undefined ? '' : esc(ev.conditionScore)) +
        kv('Battery health', 'صحة البطارية', ev.batteryHealth ? esc(ev.batteryHealth + '%') : '') + kv('Technician', 'الفني', esc(ev.technician)) + kv('Evaluated', 'تاريخ الفحص', esc(ev.evaluationDate))) +
      section('Payout', 'طريقة الاستلام', kv('Method', 'الطريقة', esc(d.payoutMethodLabel)) + kv('Issuance', 'الإصدار', esc(d.issuanceLabel)) +
        kv('Payout reference', 'مرجع الإصدار', '<span class="qd-mono">' + esc(d.payoutReference) + '</span>') + (d.externalReference ? kv('External reference', 'المرجع الخارجي', esc(d.externalReference)) : '') +
        kv('Issued', 'تاريخ الإصدار', esc(d.issuedDate))) +
      section('Customer acknowledgment', 'تأكيد العميل', kv('Status', 'الحالة', stamp(d.ackLabel, ackKind(d.ackStatus))) + kv('Acknowledged', 'تاريخ التأكيد', esc(d.ackDate)) +
        (d.estimatedValue ? kv('Customer estimate', 'التقدير الأولي', esc(qar(d.estimatedValue, d.currency))) : '')) +
      '</div>' +
      (timeline.length ? section('Transaction dates', 'تواريخ المعاملة', '<table class="qd-table compact"><tbody>' + timeline.map(function (r) {
        return '<tr><td>' + bi(r[0], r[1]) + '</td><td class="num">' + esc(r[2]) + '</td></tr>';
      }).join('') + '</tbody></table>') : '') +
      footer('Trade-in order ' + d.tradeInId + ' · scan the QR code to verify this order');
    return page(body) + termsPage(d.tradeInId, null, d);
  }

  /* ------------------------------------------------------------- B. Qatar Mobile digital voucher */

  function voucherDoc(d) {
    var url = verifyUrl(d.verifyPath);
    var qr = qrSvg(url, 34);
    var state = d.validity || 'Valid';
    var stampKind = state === 'Valid' ? 'ok' : state === 'Redeemed' ? 'info' : 'bad';
    var terms = (d.terms || []).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('');
    var card =
      '<div class="qv-card">' +
        '<div class="qv-band">' +
          '<div class="qv-logo">' + logoMark(14) + '</div>' +
          '<div class="qv-band-text"><div class="qv-kicker">TRADE-IN VOUCHER</div></div>' +
          '<div class="qv-state">' + stamp(state.toUpperCase(), stampKind) + '</div>' +
        '</div>' +
        '<div class="qv-body">' +
          '<div class="qv-main">' +
            '<div class="qv-word">' + wordmark(9) + '</div>' +
            '<div class="qv-value-label">' + bi('Voucher value', 'قيمة القسيمة') + '</div>' +
            '<div class="qv-value"><span class="qv-ccy">' + esc(d.currency || 'QAR') + '</span>' + esc(money(d.amount)) + '</div>' +
            '<div class="qv-number-label">' + bi('Voucher number', 'رقم القسيمة') + '</div>' +
            '<div class="qv-number">' + esc(d.number) + '</div>' +
          '</div>' +
          '<div class="qv-side">' + (qr || '') + '<div class="qv-scan">' + bi('Scan to verify', 'امسح للتحقق') + '</div></div>' +
        '</div>' +
        '<div class="qv-details">' +
          kv('Customer', 'العميل', esc(d.customerName)) + kv('Registered mobile', 'الجوال المسجل', esc(d.customerMobile)) +
          kv('Trade-in reference', 'مرجع الاستبدال', '<span class="qd-mono">' + esc(d.tradeInId) + '</span>') +
          kv('Vendor / branch', 'الشريك / الفرع', esc(d.vendor + (d.branch ? ' · ' + d.branch : ''))) +
          kv('Issue date', 'تاريخ الإصدار', esc(d.issuedDay || d.issuedDate)) + kv('Valid until', 'صالحة حتى', esc(d.expiresDate || 'No expiry')) +
        '</div>' +
        (d.redemptionStatus === 'REDEEMED' ? '<div class="qv-redeemed">Redeemed ' + esc(d.redeemedDate) + (d.redeemedBranch ? ' at ' + esc(d.redeemedBranch) : '') + '</div>' : '') +
      '</div>';
    var body =
      '<div class="qv-top">' + brand(12) + '<div class="qv-top-r">' + bi('Digital voucher', 'قسيمة رقمية') + '<br><span class="qd-mono">' + esc(d.number) + '</span></div></div>' +
      card +
      '<div class="qv-terms"><div><h4>Redemption terms</h4><ol>' + terms + '</ol></div></div>' +
      '<div class="qv-fine">This voucher is unique to trade-in ' + esc(d.tradeInId) + '. Reprints carry the same number, value and QR code; a copy does not create a second voucher. ' +
      'Verify at ' + esc((window.QM_DOC_ORIGIN || location.origin).replace(/^https?:\/\//, '')) + ' by scanning the QR code.</div>' +
      footer('Qatar Mobile digital voucher ' + d.number);
    return page(body, { voucher: true }) + termsPage(d.number, null, d);
  }

  /* ------------------------------------------------------------- C. Carrefour credit / voucher confirmation */

  function receiptQr(d) {
    var qr = qrSvg(verifyUrl(d.verifyPath), 24);
    return qr ? '<div class="qd-qrbox qd-qrfix">' + qr + '<div class="qd-qrcap">Scan to verify this receipt<br><small>' + esc(d.tradeInId) + '</small></div></div>' : '';
  }

  function externalDoc(d) {
    // Carrefour MY CLUB credit is a credit, never a "voucher" (owner request 2026-12-14): its own title and banner.
    var club = d.method === 'CARREFOUR_CLUB_CREDIT';
    // Carrefour MY CLUB (owner request 2026-12-15): Qatar Mobile's receipt for the device, not a Carrefour
    // receipt. It says the device was received and that Carrefour Customer Service adds the points; it
    // never says the points were added, and carries no MY CLUB account details.
    var body = (club
      ? header('Trade-In Device Receipt', 'إيصال استلام جهاز للاستبدال', d.tradeInId, '<div class="qd-sub">Qatar Mobile · ' + esc([d.vendor, d.branch].filter(Boolean).join(' – ')) + '</div>') +
        '<div class="qd-banner"><b>' + bi('Device received by Qatar Mobile.') + '</b><br>' + bi('Take this slip to Carrefour Customer Service to receive your MY CLUB points.') + '</div>'
      : header('Credit / Voucher Issuance Confirmation', 'تأكيد إصدار الرصيد / القسيمة', d.number, '<div class="qd-sub">' + esc(d.vendor) + '</div>') +
        '<div class="qd-banner">' + bi('Proof of credit or voucher issued externally by ' + d.vendor + '. This is NOT a Qatar Mobile redeemable voucher.',
          'إثبات رصيد أو قسيمة صادرة خارجيًا من ' + d.vendor + '. هذه ليست قسيمة قطر موبايل قابلة للاستبدال.') + '</div>') +
      '<div class="qd-hero"><div><div class="qd-hero-label">' + (club ? bi('Agreed trade-in value', 'قيمة الاستبدال المتفق عليها') : bi('Confirmed amount', 'المبلغ المؤكد')) + '</div><div class="qd-hero-value">' + esc(qar(d.amount, d.currency)) + '</div>' +
      '<div class="qd-hero-meta">' + (club ? 'Not cash · MY CLUB points are added by Carrefour only' : esc(d.methodLabel)) + ' · ' + esc(d.issuedDate) + '</div></div>' + receiptQr(d) + '</div>' +
      (club ? clubA4(d) : '<div class="qd-grid2">' +
      section('Account', 'الحساب', kv('Customer registered mobile (account identifier)', 'رقم الجوال المسجل (معرّف الحساب)', '<strong>' + esc(d.customerMobile) + '</strong>') + kv('Customer', 'العميل', esc(d.customerName))) +
      section('Issuance', 'الإصدار', kv('Issuance method', 'طريقة الإصدار', esc(d.methodLabel)) + kv('External reference', 'المرجع الخارجي', esc(d.externalReference) || 'Not provided') +
        kv('Issued on', 'تاريخ الإصدار', esc(d.issuedDate)) + kv('Confirmed by employee', 'أكده الموظف', esc(d.issuedBy + (d.employeeId ? ' (' + d.employeeId + ')' : '')))) +
      section('Trade-in', 'الاستبدال', kv('Trade-in reference', 'مرجع الاستبدال', '<span class="qd-mono">' + esc(d.tradeInId) + '</span>') + kv('Branch', 'الفرع', esc(d.branch)) + kv('Device', 'الجهاز', esc(d.device))) +
      section('Verification and acknowledgment', 'التحقق والتأكيد', kv('Verification', 'التحقق', esc(d.verificationLabel)) +
        kv('Customer acknowledgment', 'تأكيد العميل', stamp(d.ackLabel, ackKind(d.ackStatus))) + kv('Acknowledged', 'تاريخ التأكيد', esc(d.ackDate))) +
      '</div>') + (d.remarks ? section('Remarks', 'ملاحظات', '<p dir="auto">' + esc(d.remarks) + '</p>') : '') +
      '<p class="qd-note">' + esc(d.disclaimer || '') + '</p>' + footer((club ? 'Qatar Mobile device receipt ' + d.tradeInId : 'Issuance confirmation ' + d.number) + ' · recorded through the Qatar Mobile Trade-In platform');
    return page(body) + termsPage(club ? d.tradeInId : d.number, null, d);
  }
  function clubA4(d) {
    return '<div class="qd-grid2">' +
      section('Trade-in', 'الاستبدال', kv('Trade-in reference', 'مرجع الاستبدال', '<span class="qd-mono">' + esc(d.tradeInId) + '</span>') + kv('Date', 'التاريخ', esc(d.issuedDate)) +
        kv('Location', 'الموقع', esc([d.vendor, d.branch].filter(Boolean).join(' – '))) + kv('Received by', 'استلمه', 'Qatar Mobile · قطر موبايل')) +
      section('Customer and device', 'العميل والجهاز', kv('Customer', 'العميل', esc(d.customerName)) + kv('Mobile (MY CLUB)', 'الجوال', '<strong>' + esc(d.customerMobile) + '</strong>') +
        kv('Device', 'الجهاز', esc(d.device)) + kv(d.identifierLabel || 'IMEI', 'الرقم التسلسلي', esc(d.imei))) +
      '</div>' + clubStamp();
  }
  // Carrefour stamps the slip when the value is in the customer's MY CLUB account (owner request 2026-12-19).
  var CLUB_STAMP = 'Carrefour stamp \u2014 confirms the trade-in value has been transferred to the customer\u2019s account in the MY CLUB app';
  function clubStamp() {
    return '<div class="qd-cstamp" data-qm="club-stamp"><span>' + esc(CLUB_STAMP) + '</span></div>';
  }
  function maskImei(v) { var s = String(v || ''); return s.length > 8 ? s.slice(0, 4) + '••••••••'.slice(0, Math.max(0, s.length - 7)) + s.slice(-3) : s; }

  /* ------------------------------------------------------------- D. cash payment receipt */

  function cashDoc(d) {
    var body = header('Cash Payment Receipt', 'إيصال دفع نقدي', d.number, '<div class="qd-sub">' + esc(d.vendor) + ' · ' + esc(d.branch) + '</div>') +
      '<div class="qd-hero"><div><div class="qd-hero-label">' + bi('Cash paid to the customer', 'المبلغ المدفوع نقدًا للعميل') + '</div><div class="qd-hero-value">' + esc(qar(d.amount, d.currency)) + '</div>' +
      '<div class="qd-hero-meta">' + esc(d.issuedDate) + '</div></div><div>' + stamp(d.ackLabel, ackKind(d.ackStatus)) + '</div>' + receiptQr(d) + '</div>' +
      '<div class="qd-grid2">' +
      section('Customer', 'العميل', kv('Name', 'الاسم', esc(d.customerName)) + kv('Registered mobile', 'الجوال المسجل', esc(d.customerMobile))) +
      section('Payment', 'الدفع', kv('Receipt number', 'رقم الإيصال', '<span class="qd-mono">' + esc(d.number) + '</span>') + kv('Payment date', 'تاريخ الدفع', esc(d.issuedDate)) +
        kv('Paid by (employee)', 'دفعه الموظف', esc(d.issuedBy + (d.employeeId ? ' (' + d.employeeId + ')' : ''))) + kv('Branch', 'الفرع', esc(d.branch))) +
      section('Trade-in', 'الاستبدال', kv('Trade-in reference', 'مرجع الاستبدال', '<span class="qd-mono">' + esc(d.tradeInId) + '</span>') + kv('Device', 'الجهاز', esc(d.device)) + kv(d.identifierLabel || 'IMEI', 'الرقم التسلسلي', esc(d.imei))) +
      section('Customer acknowledgment', 'تأكيد العميل', kv('Status', 'الحالة', stamp(d.ackLabel, ackKind(d.ackStatus))) + kv('Acknowledged', 'تاريخ التأكيد', esc(d.ackDate))) +
      '</div>' +
      '<div class="qd-sign"><div><span></span>' + bi('Customer signature', 'توقيع العميل') + '</div><div><span></span>' + bi('Employee signature', 'توقيع الموظف') + '</div></div>' +
      footer('Cash payment receipt ' + d.number);
    return page(body) + termsPage(d.number, null, d);
  }

  /* ------------------------------------------------------------- E. technical evaluation report */

  function evaluationDoc(d) {
    var ev = d.evaluation || {}; var val = ev.valuation || {};
    var groups = {};
    (ev.checks || []).forEach(function (c) { (groups[c.group || 'Other'] = groups[c.group || 'Other'] || []).push(c); });
    // Every check on one line, in two or three columns, so the report is one page and the terms the back (owner request 2026-12-19).
    var rows = Object.keys(groups).map(function (g) {
      return '<div class="qd-ck-g">' + esc(g) + '</div>' + groups[g].map(function (c) {
        return '<div class="qd-ck"><span>' + esc(c.question) + '</span><b>' + esc(c.result) + '</b>' + (c.pass ? '<i class="qd-pass">\u2713</i>' : '<i class="qd-fail">\u2717</i>') + '</div>';
      }).join('');
    }).join('');
    var nChecks = (ev.checks || []).length + Object.keys(groups).length;
    var eqr = qrSvg(verifyUrl(d.verifyPath), 22);
    var body = header('Technical Evaluation Report', 'تقرير الفحص الفني', d.tradeInId, '<div class="qd-sub">' + esc(ev.inspectionId) + '</div>') +
      (eqr ? '<div class="qd-qrbox qd-qrfix">' + eqr + '<div class="qd-qrcap">Scan to verify<br><small>' + esc(d.tradeInId) + '</small></div></div>' : '') +
      '<div class="qd-grid3">' +
      '<div class="qd-tile"><div class="k">' + bi('Grade', 'التصنيف') + '</div><div class="v big">' + esc(ev.grade) + '</div><div class="s">' + esc(ev.gradeName) + '</div></div>' +
      '<div class="qd-tile"><div class="k">' + bi('Condition score', 'درجة الحالة') + '</div><div class="v big">' + esc(ev.conditionScore === null || ev.conditionScore === undefined ? '—' : ev.conditionScore) + '</div><div class="s">of 100</div></div>' +
      '<div class="qd-tile"><div class="k">' + bi('Final valuation', 'التقييم النهائي') + '</div><div class="v big">' + esc(qar(val.finalValue, val.currency)) + '</div><div class="s">' + esc(d.approvalStatus) + '</div></div>' +
      '</div>' +
      '<div class="qd-grid2">' +
      section('Device', 'الجهاز', kv('Device', 'الجهاز', esc(d.device)) + kv('Colour', 'اللون', esc(d.color)) + kv(d.identifierLabel || 'IMEI', 'الرقم التسلسلي', '<span class="qd-mono">' + esc(d.imei) + '</span>') +
        kv((d.identifierLabel || 'IMEI') + ' matches registration', 'مطابقة الرقم', ev.imeiMatch ? 'Yes' : 'No')) +
      section('Inspection', 'الفحص', kv('Technician', 'الفني', esc(ev.technician)) + kv('Started', 'بدء الفحص', esc(ev.startedDate)) + kv('Evaluation date', 'تاريخ الفحص', esc(ev.evaluationDate)) +
        kv('Battery health', 'صحة البطارية', ev.batteryHealth ? esc(ev.batteryHealth + '%') : '') + kv('Activation lock', 'قفل التفعيل', ev.activationLock ? 'On' : 'Off') + kv('Photos on file', 'الصور', esc(ev.photos))) +
      '</div>' +
      section('Inspection results', 'نتائج الفحص', rows ? '<div class="qd-checks' + (nChecks > 36 ? ' c3' : '') + '">' + rows + '</div>' : '<p>No checks recorded.</p>') +
      section('Valuation', 'التقييم', '<table class="qd-table compact"><tbody>' +
        '<tr><td>Base price</td><td class="num">' + esc(qar(val.basePrice, val.currency)) + '</td></tr>' +
        '<tr><td>Grade percentage</td><td class="num">' + (val.gradePercentage === null || val.gradePercentage === undefined ? '—' : esc(Math.round(val.gradePercentage * 10000) / 100 + '%')) + '</td></tr>' +
        '<tr><td>Calculated value</td><td class="num">' + esc(qar(val.calculatedValue, val.currency)) + '</td></tr>' +
        (val.manualAdjustment ? '<tr><td>Manual adjustment' + (val.adjustmentReason ? ' — ' + esc(val.adjustmentReason) : '') + '</td><td class="num">' + esc(qar(val.manualAdjustment, val.currency)) + '</td></tr>' : '') +
        '<tr class="total"><td>Final valuation</td><td class="num">' + esc(qar(val.finalValue, val.currency)) + '</td></tr>' +
        '<tr><td>Customer estimate (for reference)</td><td class="num">' + esc(qar(val.estimatedValue, val.currency)) + '</td></tr>' +
        '</tbody></table>') +
      (ev.blockedReason ? '<div class="qd-banner bad">' + esc(ev.blockedReason) + '</div>' : '') +
      (ev.notes ? section('Technician notes', 'ملاحظات الفني', '<p dir="auto">' + esc(ev.notes) + '</p>') : '') +
      footer('Technical evaluation of ' + d.tradeInId);
    return page(body) + termsPage(d.tradeInId, null, d);
  }

  /* ------------------------------------------------------------- F. monthly settlement statement */

  function settlementDoc(d) {
    var t = d.totals || {};
    var lines = (d.lines || []).map(function (l) {
      return '<tr><td class="qd-mono">' + esc(l.tradeInId) + '</td><td>' + esc(l.branch) + '</td><td>' + esc(l.payoutReference) + '</td><td>' + esc(l.externalReference) + '</td><td>' + esc(l.issuedDate) +
        '</td><td>' + esc(l.ackDate) + '</td><td class="num">' + money(l.settlementAmount) + '</td><td>' + esc(l.paymentReference) + '</td><td>' + esc(l.paymentDate) + '</td><td class="num">' + money(l.outstanding) + '</td><td>' + esc(l.status) + '</td></tr>';
    }).join('');
    var pays = (d.payments || []).map(function (p) {
      return '<tr><td class="qd-mono">' + esc(p.id) + '</td><td>' + esc(p.reference) + '</td><td>' + esc(p.paidDate) + '</td><td class="num">' + money(p.amount) + '</td><td>' + esc(p.status) + '</td><td>' + esc(p.confirmedBy) + '</td><td>' + esc(p.confirmedDate) + '</td></tr>';
    }).join('');
    var body = header(d.title || 'Monthly Settlement Statement', 'كشف التسوية الشهرية', d.reference, '<div class="qd-sub">' + esc(d.vendor) + ' · ' + esc(d.period) + '</div>') +
      '<div class="qd-grid4">' +
      '<div class="qd-tile"><div class="k">' + bi('Eligible transactions', 'المعاملات المؤهلة') + '</div><div class="v big">' + esc(t.transactions) + '</div></div>' +
      '<div class="qd-tile"><div class="k">' + bi('Settlement amount', 'مبلغ التسوية') + '</div><div class="v">' + esc(qar(t.eligible, d.currency)) + '</div></div>' +
      '<div class="qd-tile"><div class="k">' + bi('Paid', 'المدفوع') + '</div><div class="v">' + esc(qar(t.paid, d.currency)) + '</div></div>' +
      '<div class="qd-tile ' + (t.outstanding > 0 ? 'warn' : 'ok') + '"><div class="k">' + bi('Outstanding balance', 'الرصيد المستحق') + '</div><div class="v">' + esc(qar(t.outstanding, d.currency)) + '</div></div>' +
      '</div>' +
      (d.settlementMode === 'INTERNAL' ? '<div class="qd-banner">Internal vendor: these transactions follow Qatar Mobile internal accounting; no partner payment is made.</div>' : '') +
      section('Eligible transactions (customer-confirmed)', 'المعاملات المؤهلة', '<table class="qd-table small"><thead><tr><th>Trade-in</th><th>Branch</th><th>Payout ref.</th><th>External ref.</th><th>Issued</th><th>Customer confirmed</th><th class="num">Settlement (QAR)</th><th>Payment ref.</th><th>Paid</th><th class="num">Outstanding</th><th>Status</th></tr></thead><tbody>' +
        (lines || '<tr><td colspan="11">No eligible transactions in this period.</td></tr>') + '</tbody><tfoot><tr class="total"><td colspan="6">Total</td><td class="num">' + money(t.eligible) + '</td><td></td><td></td><td class="num">' + money(t.outstanding) + '</td><td></td></tr></tfoot></table>') +
      section('Payments', 'المدفوعات', '<table class="qd-table small"><thead><tr><th>Settlement</th><th>Payment reference</th><th>Paid</th><th class="num">Amount (QAR)</th><th>Vendor confirmation</th><th>Confirmed by</th><th>Confirmed</th></tr></thead><tbody>' +
        (pays || '<tr><td colspan="7">No payments in this period.</td></tr>') + '</tbody></table>') +
      '<div class="qd-sign"><div><span></span>' + bi('Qatar Mobile Finance', 'مالية قطر موبايل') + '</div><div><span></span>' + bi(d.vendor + ' — receipt of settlement funds confirmed', 'تأكيد استلام مبالغ التسوية') + '</div></div>' +
      footer((d.title || 'Settlement statement') + ' ' + d.reference);
    return page(body, { landscape: true, flow: (d.lines || []).length > 8 });
  }

  /* ------------------------------------------------------------- G. reports and consolidated lists */

  // Columns whose text should get room to read (names, devices) rather than break word by word.
  var WIDE = { device: 1, branchName: 1, customerName: 1, vendorName: 1, statusLabel: 1 };
  function cell(c, v, row) {
    // An order not approved yet has no approved value: a dash, not "0.00".
    if (c.key === 'approvedValue' && row && row.approvalStatus && row.approvalStatus !== 'Approved' && !Number(v)) return '<td class="num">—</td>';
    if (WIDE[c.key]) return '<td dir="auto" class="wide">' + esc(v) + '</td>';
    if (c.type === 'money') return '<td class="num">' + money(v) + '</td>';
    if (c.type === 'number') return '<td class="num">' + esc(v) + '</td>';
    if (c.type === 'percent') return '<td class="num">' + esc(v) + '%</td>';
    return '<td dir="auto"' + (String(v == null ? '' : v).length <= 18 ? ' class="nw"' : '') + '>' + esc(v) + '</td>';
  }
  function reportDoc(r) {
    var cols = r.columns || [];
    var head = '<tr>' + cols.map(function (c) { return '<th' + (c.type === 'money' || c.type === 'number' || c.type === 'percent' ? ' class="num"' : '') + '>' + esc(c.label) + '</th>'; }).join('') + '</tr>';
    var rows = (r.rows || []).map(function (row) { return '<tr>' + cols.map(function (c) { return cell(c, row[c.key], row); }).join('') + '</tr>'; }).join('');
    var totals = r.totals && Object.keys(r.totals).length ? '<tfoot><tr class="total">' + cols.map(function (c, i) {
      return i === 0 ? '<td>Total</td>' : (c.key in r.totals ? (c.type === 'money' ? '<td class="num">' + money(r.totals[c.key]) + '</td>' : '<td class="num">' + esc(r.totals[c.key]) + '</td>') : '<td></td>');
    }).join('') + '</tr></tfoot>' : '';
    var filters = (r.filters || []).map(function (f) { return '<span><b>' + esc(f.label) + ':</b> ' + esc(f.value) + '</span>'; }).join('');
    var body = header(r.title, r.titleAr || '', r.subtitle || '', '') +
      '<div class="qd-filters">' + filters + '</div>' +
      '<table class="qd-table report' + (cols.length > 12 ? ' dense' : '') + '"><thead>' + head + '</thead><tbody>' + (rows || '<tr><td colspan="' + cols.length + '">No rows.</td></tr>') + '</tbody>' + totals + '</table>' +
      footer(r.title);
    return page(body, { landscape: cols.length > 7, flow: true });
  }

  /* ------------------------------------------------------------- H. 80 mm thermal receipts (owner request 2026-12-14) */

  var THERMAL_TYPES = { QM_VOUCHER: 1, CASH_RECEIPT: 1, EXTERNAL_CONFIRMATION: 1, ORDER: 1, EVALUATION: 1 };
  function tkv(en, ar, v) {
    if (v === '' || v === null || v === undefined) return '';
    // English only (owner request 2026-12-19): the Arabic label is ignored.
    return '<div class="tr-kv"><span>' + esc(en) + '</span><span dir="auto">' + esc(v) + '</span></div>';
  }
  function thermalDoc(d) {
    var club = d.method === 'CARREFOUR_CLUB_CREDIT';
    var place = [d.vendor || d.vendorName, d.branch || d.branchName].filter(Boolean).join(' – ');
    var title, titleAr, rows, amountLabel, amountLabelAr, amount, method, note = '', noteAr = '', sign = false, box = '';
    if (d.type === 'QM_VOUCHER') {
      title = 'Qatar Mobile Trade-In Voucher'; titleAr = 'قسيمة استبدال قطر موبايل';
      rows = tkv('Voucher no.', 'رقم القسيمة', d.number) + tkv('Issued', 'تاريخ الإصدار', d.issuedDay || d.issuedDate) + tkv('Valid until', 'صالحة حتى', d.expiresDate || 'No expiry') +
        tkv('Trade-in', 'رقم الاستبدال', d.tradeInId) + tkv('Branch', 'الفرع', place) + '<hr>' +
        tkv('Customer', 'العميل', d.customerName) + tkv('Mobile', 'الجوال', d.customerMobile) + tkv('Device', 'الجهاز', d.device);
      amountLabel = 'Voucher value'; amountLabelAr = 'قيمة القسيمة'; amount = d.amount; method = 'Qatar Mobile voucher · قسيمة قطر موبايل';
      note = 'Redeemable at Qatar Mobile branches only. One use; no change given; not exchangeable for cash.';
      noteAr = 'تُستبدل لدى فروع قطر موبايل فقط، لمرة واحدة، ولا يُرد الباقي، ولا تُستبدل نقدًا.';
    } else if (d.type === 'CASH_RECEIPT') {
      title = 'Cash Payment Receipt'; titleAr = 'إيصال دفع نقدي';
      rows = tkv('Receipt no.', 'رقم الإيصال', d.number) + tkv('Date', 'التاريخ', d.issuedDate) + tkv('Trade-in', 'رقم الاستبدال', d.tradeInId) + tkv('Branch', 'الفرع', place) + '<hr>' +
        tkv('Customer', 'العميل', d.customerName) + tkv('Mobile', 'الجوال', d.customerMobile) + tkv('Device', 'الجهاز', d.device) + tkv(d.identifierLabel || 'IMEI', '', d.imei);
      amountLabel = 'Cash paid'; amountLabelAr = 'المبلغ المدفوع نقدًا'; amount = d.amount; method = 'Cash · نقدًا'; sign = true;
    } else if (d.type === 'EXTERNAL_CONFIRMATION' && club) {
      // Qatar Mobile's device receipt for a Carrefour MY CLUB trade-in (owner request 2026-12-15).
      title = 'Trade-In Device Receipt'; titleAr = 'إيصال استلام جهاز للاستبدال';
      rows = tkv('Trade-in ref.', 'المرجع', d.tradeInId) + tkv('Date', 'التاريخ', d.issuedDate) + tkv('Location', 'الموقع', place) + '<hr>' +
        tkv('Customer', 'العميل', d.customerName) + tkv('Mobile (MY CLUB)', 'الجوال', d.customerMobile) + tkv('Device', 'الجهاز', d.device) + tkv(d.identifierLabel || 'IMEI', 'الرقم التسلسلي', d.imei);
      amountLabel = 'Agreed trade-in value'; amountLabelAr = 'قيمة الاستبدال'; amount = d.amount;
      method = '';
      box = '<div class="tr-box"><b>Device received by Qatar Mobile.</b><br>Take this slip to Carrefour Customer Service to receive your MY CLUB points.' +
        '</div><div class="tr-note" style="text-align:center">Not cash · MY CLUB points are added by Carrefour only</div>' +
        '<div class="tr-stamp">' + esc(CLUB_STAMP) + '</div>';
    } else if (d.type === 'EXTERNAL_CONFIRMATION') {
      var payer = d.vendor || 'the partner';
      title = club ? 'Carrefour MY CLUB Credit Receipt' : 'Voucher Confirmation';
      titleAr = club ? 'إيصال رصيد كارفور ماي كلوب' : 'تأكيد إصدار القسيمة';
      rows = tkv(club ? 'Carrefour ref.' : 'Partner ref.', club ? 'مرجع كارفور' : 'مرجع الشريك', d.externalReference || d.number) + tkv('Date', 'التاريخ', d.issuedDate) + tkv('Trade-in', 'رقم الاستبدال', d.tradeInId) +
        tkv('Paid by', 'الجهة الدافعة', place) + '<hr>' +
        tkv('Customer', 'العميل', d.customerName) + tkv('Mobile', 'الجوال', d.customerMobile) + tkv('Device', 'الجهاز', d.device) + tkv(d.identifierLabel || 'IMEI', '', d.imei);
      amountLabel = club ? 'Amount credited' : 'Voucher value'; amountLabelAr = club ? 'المبلغ المضاف' : 'قيمة القسيمة'; amount = d.amount;
      method = club ? 'Carrefour MY CLUB credit · رصيد كارفور ماي كلوب' : (d.methodLabel || 'Partner voucher') + (d.methodLabelAr ? ' · ' + d.methodLabelAr : '');
      note = club ? 'Carrefour added this credit to the Carrefour MY CLUB account of the registered mobile number. For any question about the credit, please contact Carrefour.'
        : payer + ' issued this voucher in its own systems. It is not a Qatar Mobile voucher. For any question about it, please contact ' + payer + '.';
      noteAr = club ? 'أضافت كارفور هذا الرصيد إلى حساب كارفور ماي كلوب المرتبط برقم الجوال المسجل. لأي استفسار عن الرصيد يرجى التواصل مع كارفور.'
        : 'أصدر ' + payer + ' هذه القسيمة في أنظمته، وهي ليست قسيمة قطر موبايل. لأي استفسار يرجى التواصل مع ' + payer + '.';
    } else if (d.type === 'EVALUATION') {
      var ev = d.evaluation || {}; var val = ev.valuation || {};
      title = 'Technical Evaluation Report'; titleAr = '';
      rows = tkv('Trade-in', '', d.tradeInId) + tkv('Inspection', '', ev.inspectionId) + tkv('Date', '', ev.evaluationDate) + tkv('Technician', '', ev.technician) + '<hr>' +
        tkv('Device', '', d.device) + tkv('Colour', '', d.color) + tkv(d.identifierLabel || 'IMEI', '', d.imei) + tkv('IMEI matches', '', ev.imeiMatch ? 'Yes' : 'No') +
        tkv('Battery health', '', ev.batteryHealth ? ev.batteryHealth + '%' : '') + tkv('Activation lock', '', ev.activationLock ? 'On' : 'Off') + '<hr>' +
        tkv('Grade', '', [ev.grade, ev.gradeName].filter(Boolean).join(' · ')) + tkv('Condition score', '', ev.conditionScore === null || ev.conditionScore === undefined ? '' : ev.conditionScore + ' / 100') + '<hr>' +
        '<div class="tr-checks">' + (ev.checks || []).map(function (c) { return '<div class="tr-kv"><span>' + esc(c.question) + '</span><span>' + esc(c.result) + (c.pass ? ' \u2713' : ' \u2717') + '</span></div>'; }).join('') + '</div><hr>' +
        tkv('Base price', '', qar(val.basePrice, val.currency)) + tkv('Calculated value', '', qar(val.calculatedValue, val.currency)) +
        (val.manualAdjustment ? tkv('Adjustment' + (val.adjustmentReason ? ' (' + val.adjustmentReason + ')' : ''), '', qar(val.manualAdjustment, val.currency)) : '');
      amountLabel = 'Final valuation'; amountLabelAr = ''; amount = val.finalValue; method = d.approvalStatus || '';
    } else {
      title = 'Trade-In Order'; titleAr = 'طلب استبدال';
      rows = tkv('Order', 'رقم الطلب', d.tradeInId) + tkv('Status', 'الحالة', d.statusLabel) + tkv('Branch', 'الفرع', place) + '<hr>' +
        tkv('Customer', 'العميل', d.customerName) + tkv('Mobile', 'الجوال', d.customerPhone) + tkv('Device', 'الجهاز', d.device) + tkv(d.identifierLabel || 'IMEI', '', d.imei) +
        tkv('Grade', 'التصنيف', (d.evaluation && d.evaluation.grade) || d.grade) + tkv('Payout', 'طريقة الاستلام', d.payoutMethodLabel);
      amountLabel = 'Approved trade-in value'; amountLabelAr = 'القيمة المعتمدة'; amount = d.approvedValue;
      method = d.approvalStatus || '';
    }
    var url = verifyUrl(d.verifyPath);
    var qr = qrSvg(url, 30);
    var A = window.QM_ACK && isCarrefour(d) ? QM_ACK.data : null;
    // English, then the same terms in Arabic (owner request 2026-12-21).
    var terms = A ? '<div class="tr-terms"><b>Terms, conditions &amp; policy</b>' + A.sections.map(function (x) {
      return '<div><b>' + esc(x.n + ' ' + x.en_t) + '</b> ' + x.en.map(esc).join(' ') + '</div>';
    }).join('') + '</div><div class="tr-terms ar" dir="rtl" lang="ar"><b>\u0627\u0644\u0634\u0631\u0648\u0637 \u0648\u0627\u0644\u0623\u062d\u0643\u0627\u0645 \u0648\u0627\u0644\u0633\u064a\u0627\u0633\u0627\u062a</b>' + A.sections.map(function (x) {
      return '<div><b>' + esc(x.n + ' ' + x.ar_t) + '</b> ' + (x.ar || []).map(esc).join(' ') + '</div>';
    }).join('') + '</div>' : window.QM_TERMS ? '<div class="tr-terms"><b>Terms and conditions</b><ol>' + QM_TERMS.en.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ol>' +
      '<b dir="rtl" style="display:block;text-align:right">\u0627\u0644\u0634\u0631\u0648\u0637 \u0648\u0627\u0644\u0623\u062d\u0643\u0627\u0645</b><ol class="ar" dir="rtl">' + (QM_TERMS.ar || []).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ol>' +
      '<div>Accepted by the customer in the app (v' + esc(QM_TERMS.version) + ').</div></div>' : '';
    var body = '<div class="tr-brand">' + logoMark(13) + wordmark(8) + '</div>' +
      '<div class="tr-title">' + esc(title) + '</div>' +
      (d.status === 'VOIDED' ? '<div class="tr-box">CANCELLED</div>' : '') +
      rows + '<hr>' +
      '<div class="tr-sub">' + esc(amountLabel) + '</div>' +
      '<div class="tr-amt">' + esc(qar(amount, d.currency)) + '</div>' + (method ? '<div class="tr-sub">' + esc(String(method).split(' · ').filter(function (x) { return !/[\u0600-\u06FF]/.test(x); }).join(' · ')) + '</div>' : '') + box +
      (note ? '<hr><div class="tr-note">' + esc(note) + '</div>' : '') +
      (sign ? '<div class="tr-sign"><div><span></span>Customer</div><div><span></span>Employee</div></div>' : '') +
      (qr ? '<hr><div class="tr-qr">' + qr + '<div><div class="tr-cap">Scan to verify</div><div class="tr-url">' + esc(d.tradeInId || d.number || '') + '</div></div></div>' : '') +
      (terms ? '<hr>' + terms : '') +
      '<hr><div class="tr-foot">Recorded through the Qatar Mobile Trade-In platform<br>Printed ' + esc(now()) + ' (Qatar time)</div>';
    return '<div class="qmdoc-page thermal"><div class="qd-inner">' + body + '</div></div>';
  }
  function thermalHtml(docs) {
    return docs.filter(function (d) { return THERMAL_TYPES[d.type]; }).map(thermalDoc).join('');
  }

  /* ------------------------------------------------------------- styles */

  var CSS = [
    '#qmdoc-overlay{position:fixed;inset:0;z-index:2147483000;background:#E9EDF2;display:flex;flex-direction:column}',
    '#qmdoc-overlay .qmdoc-bar{display:flex;gap:.5rem;align-items:center;padding:.6rem 1rem;background:#fff;border-bottom:1px solid #E2E8F0;flex-wrap:wrap}',
    '#qmdoc-overlay .qmdoc-bar .ttl{font-weight:600;margin-inline-end:auto;color:#1F2024}',
    '#qmdoc-overlay .qmdoc-bar button{font:inherit;border-radius:8px;padding:.45rem .9rem;border:1px solid #CBD5E1;background:#fff;cursor:pointer;color:#1F2024}',
    '#qmdoc-overlay .qmdoc-bar button.pri{background:#16BCDC;border-color:#16BCDC;color:#fff;font-weight:600}',
    '#qmdoc-overlay .qmdoc-scroll{overflow:auto;flex:1;padding:1.2rem 0}',
    '.qmdoc-root{display:flex;flex-direction:column;align-items:center;gap:1rem}',
    '.qmdoc-page{width:210mm;min-height:297mm;background:#fff;box-shadow:0 2px 10px rgba(16,24,40,.12);color:#1F2024;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:9.5pt;line-height:1.4;box-sizing:border-box;position:relative}',
    '.qmdoc-page.landscape{width:297mm;min-height:210mm}.qmdoc-page [lang=ar]{font-family:Arial,"Noto Naskh Arabic",Tahoma,sans-serif}',
    '.qd-checks{column-count:2;column-gap:7mm;font-size:8pt;line-height:1.3}.qd-checks.c3{column-count:3;font-size:7.4pt}' +
    '.qd-ck-g{break-after:avoid;font-weight:700;color:#0E5C7A;text-transform:uppercase;letter-spacing:.04em;font-size:7pt;margin:5px 0 1px;border-bottom:1px solid #DCE3E8}' +
    '.qd-ck{display:flex;gap:6px;break-inside:avoid;padding:1.5px 0;border-bottom:1px dotted #E2E8F0}.qd-ck span{flex:1;color:#3F4752}.qd-ck b{font-weight:600}.qd-ck i{font-style:normal;width:10px;text-align:center}',
    '.qmdoc-page .qd-inner{padding:14mm 14mm 18mm}',
    '.qd-brand{display:inline-flex;align-items:center;gap:2.5mm}.qd-mark,.qd-word{display:block;max-width:none}',
    '.qd-head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #16BCDC;padding-bottom:4mm;margin-bottom:5mm;gap:6mm}',
    '.qd-head-r{text-align:end}.qd-title{font-size:16pt;font-weight:700;letter-spacing:.2px}.qd-title-ar{font-size:11pt;color:#0E7C93}',
    '.qd-ref{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11pt;font-weight:600;margin-top:1mm}.qd-sub{color:#4A5568;font-size:9pt;margin-top:.5mm}',
    '.qd-ar{color:#0E7C93;font-weight:400;font-size:.92em;margin-inline-start:1.5mm;letter-spacing:0!important;text-transform:none!important;word-spacing:normal}',
    '.qd-mono{font-family:ui-monospace,Menlo,Consolas,monospace;letter-spacing:.3px}',
    '.qd-hero{display:flex;justify-content:space-between;align-items:center;background:#F5F7F9;border:1px solid #E2E8F0;border-radius:3mm;padding:5mm 6mm;margin-bottom:5mm;gap:6mm}',
    '.qd-hero-label{color:#4A5568;font-size:9pt}.qd-hero-value{font-size:22pt;font-weight:700;color:#1F2024;letter-spacing:.3px}.qd-hero-meta{color:#4A5568;font-size:9pt}',
    '.qd-qrbox{display:flex;align-items:center;gap:3mm;text-align:start}.qd-qrcap{font-size:8pt;color:#4A5568}',
    '.qd-cstamp{margin:6mm 0 0 auto;width:78mm;height:34mm;border:1.5px dashed #9AA5B1;border-radius:3mm;display:flex;align-items:flex-end;justify-content:center;padding:2mm 3mm;color:#6B7785;font-size:7.5pt;line-height:1.35;text-align:center}' +
    '.tr-stamp{border:1px dashed #000;height:24mm;margin-top:3mm;display:flex;align-items:flex-end;justify-content:center;text-align:center;font-size:7pt;padding:1mm}',
    // The QR code sits in the same place on every receipt and report: bottom left, above the footer (owner request 2026-12-19).
    '.qmdoc-page:not(.flow):not(.thermal) .qd-qrfix{position:absolute;left:14mm;bottom:15mm}.qmdoc-page.flow .qd-qrfix{margin-top:6mm}' +
    '.qmdoc-page:not(.flow):not(.thermal):has(.qd-qrfix) .qd-inner{padding-bottom:46mm}',
    '.qd-qr{display:inline-block;background:#fff;padding:1.2mm;border:1px solid #E2E8F0;border-radius:1.5mm;box-sizing:content-box}.qd-qr svg{width:100%;height:100%;display:block}',
    '.qd-grid2{display:grid;grid-template-columns:1fr 1fr;gap:4mm 6mm}.qd-grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm;margin-bottom:5mm}.qd-grid4{display:grid;grid-template-columns:repeat(4,1fr);gap:4mm;margin-bottom:5mm}',
    '.qd-sec{break-inside:avoid;margin-bottom:4mm}.qd-sec h3{font-size:9pt;text-transform:uppercase;letter-spacing:.6px;color:#0E7C93;margin:0 0 1.8mm;border-bottom:1px solid #E2E8F0;padding-bottom:1mm}',
    '.qd-kv{display:flex;justify-content:space-between;gap:4mm;padding:1mm 0;border-bottom:1px dotted #E2E8F0}.qd-kv .k{color:#4A5568}.qd-kv .v{text-align:end;font-weight:500;max-width:60%;word-break:break-word}',
    '.qd-tile{border:1px solid #E2E8F0;border-radius:2.5mm;padding:3mm 4mm;background:#fff}.qd-tile .k{color:#4A5568;font-size:8.5pt}.qd-tile .v{font-weight:700;font-size:12pt}.qd-tile .v.big{font-size:18pt}.qd-tile .s{color:#8A94A6;font-size:8pt}',
    '.qd-tile.warn{border-color:#F3D29A;background:#FDF4E3}.qd-tile.ok{border-color:#BFE3CE;background:#E8F5EE}',
    '.qd-table{width:100%;border-collapse:collapse;font-size:9pt}.qd-table th{background:#16BCDC;color:#fff;text-align:start;font-weight:600;padding:1.6mm 2mm}.qd-table td{padding:1.4mm 2mm;border-bottom:1px solid #E2E8F0;vertical-align:top}',
    '.qd-table.report td.wide{min-width:26mm}.qd-kv .v.nw,.qd-table td.nw{white-space:nowrap}.qd-table.report.dense{font-size:6.6pt}.qd-table.report.dense td,.qd-table.report.dense th{padding:1mm 1.2mm}',
    '.qmdoc-page.flow .qd-foot{position:static;margin-top:8mm}.qmdoc-page.flow .qd-inner{padding-bottom:10mm}.qd-sec.breakable{break-inside:auto}',
    '@media print{body.qmdoc-printing .qmdoc-root[data-flow="1"] .qmdoc-page.flow .qd-inner{padding-top:0;padding-bottom:0}}',
    '.qd-table .num{text-align:end;white-space:nowrap}.qd-table tr.grp td{background:#E4F7FC;color:#0E7C93;font-weight:600}.qd-table tr.total td{font-weight:700;border-top:1.5px solid #16BCDC;background:#E4F7FC}',
    '.qd-table.compact td{padding:1.1mm 2mm}.qd-table.small{font-size:8pt}.qd-table.report{font-size:8pt}.qd-table thead{display:table-header-group}.qd-table tfoot{display:table-footer-group}.qd-table tr{break-inside:avoid}',
    '.qd-stamp{display:inline-block;padding:.6mm 2.4mm;border-radius:10mm;font-size:8pt;font-weight:700;letter-spacing:.4px;border:1px solid #CBD5E1;color:#4A5568;background:#F5F7F9}',
    '.qd-stamp.ok{color:#1E7A47;border-color:#BFE3CE;background:#E8F5EE}.qd-stamp.warn{color:#B5730B;border-color:#F3D29A;background:#FDF4E3}.qd-stamp.bad{color:#B3261E;border-color:#F2C1BE;background:#FCEAE9}.qd-stamp.info{color:#0E7C93;border-color:#B7E9F5;background:#E4F7FC}',
    '.qd-banner{border:1px solid #B7E9F5;background:#E4F7FC;color:#0E5566;border-radius:2.5mm;padding:3mm 4mm;margin-bottom:5mm;font-weight:600}.qd-banner.bad{border-color:#F2C1BE;background:#FCEAE9;color:#B3261E}',
    '.qd-note{color:#4A5568;font-size:8.5pt}.qd-filters{display:flex;flex-wrap:wrap;gap:1.5mm 5mm;font-size:8.5pt;color:#4A5568;margin-bottom:4mm}',
    '.qd-pass{color:#1E7A47;font-weight:700}.qd-fail{color:#B3261E;font-weight:700}',
    '.qd-sign{display:grid;grid-template-columns:1fr 1fr;gap:14mm;margin-top:12mm}.qd-sign div{font-size:8.5pt;color:#4A5568}.qd-sign span{display:block;border-bottom:1px solid #1F2024;height:12mm;margin-bottom:1.5mm}',
    '.qd-foot{position:absolute;inset-inline:14mm;bottom:7mm;display:flex;justify-content:space-between;font-size:7.5pt;color:#8A94A6;border-top:1px solid #E2E8F0;padding-top:1.5mm}',
    /* voucher */
    '.qv-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:7mm}.qv-top-r{text-align:end;color:#4A5568;font-size:9pt}',
    '.qv-card{border-radius:5mm;overflow:hidden;border:1px solid #CFE9F2;box-shadow:0 1.5mm 5mm rgba(14,124,147,.12);background:#fff;position:relative}',
    '.qv-band{display:flex;align-items:center;gap:4mm;padding:4.5mm 7mm;background:linear-gradient(115deg,#1F2024 0%,#141519 62%,#0E7C93 100%);color:#fff}',
    '.qv-logo{background:#fff;border-radius:50%;width:19mm;height:19mm;display:flex;align-items:center;justify-content:center;flex:0 0 auto}',
    '.qv-band-text{flex:1}.qv-kicker{font-size:13pt;font-weight:700;letter-spacing:3.5px}.qv-kicker-ar{font-size:11pt;color:#B7E9F5;letter-spacing:0}',
    '.qv-body{display:flex;justify-content:space-between;align-items:center;gap:8mm;padding:6mm 8mm 4mm;background:radial-gradient(120mm 60mm at 0% 0%,#E4F7FC 0%,#fff 70%)}',
    '.qv-word{margin-bottom:3mm}.qv-value-label,.qv-number-label{font-size:8.5pt;color:#4A5568;text-transform:uppercase;letter-spacing:.6px}',
    '.qv-value{font-size:34pt;font-weight:800;color:#1F2024;letter-spacing:.5px;line-height:1.05;margin:1mm 0 4mm}.qv-ccy{font-size:15pt;font-weight:700;color:#0E7C93;margin-inline-end:2mm;vertical-align:.35em}',
    '.qv-number{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:15pt;font-weight:700;letter-spacing:2.2px;color:#0E7C93;border:1.5px dashed #16BCDC;border-radius:2mm;display:inline-block;padding:1.2mm 3.5mm;margin-top:1mm}',
    '.qv-side{text-align:center}.qv-scan{font-size:8pt;color:#4A5568;margin-top:1.5mm}',
    '.qv-details{display:grid;grid-template-columns:repeat(3,1fr);gap:2.5mm 6mm;padding:4mm 8mm 5mm;border-top:1px dashed #B7E9F5}',
    '.qv-details .qd-kv{flex-direction:column;gap:.4mm;border-bottom:0;padding:0}.qv-details .qd-kv .v{text-align:start;max-width:none;font-weight:600;white-space:nowrap}.qv-details .qd-kv .k{font-size:8pt}',
    '.qd-table.small td{white-space:nowrap}.qd-table.small td.wrap{white-space:normal}.qd-kv .v .qd-mono{white-space:nowrap}',
    '.qv-redeemed{background:#E4F7FC;color:#0E7C93;font-weight:700;text-align:center;padding:2mm}',
    '[dir=rtl],[lang=ar],[dir=rtl] *,[lang=ar] *{letter-spacing:0!important;text-transform:none!important}.qv-terms{display:grid;grid-template-columns:1fr;gap:8mm;margin-top:7mm;font-size:8.5pt}.qv-terms h4{margin:0 0 2mm;color:#0E7C93;font-size:9pt;text-transform:uppercase;letter-spacing:.6px}.qv-terms ol{margin:0;padding-inline-start:5mm}.qv-terms li{margin-bottom:1mm}',
    '.qv-fine{margin-top:6mm;font-size:7.8pt;color:#8A94A6}',
    /* terms page */
    '.qd-terms{font-size:8.6pt;line-height:1.5}.qd-terms-t{font-size:11pt;font-weight:700;color:#0E7C93;margin:2mm 0 3mm}.qd-terms ol{margin:0 0 5mm;padding-inline-start:6mm}.qd-terms li{margin-bottom:1.6mm}' +
    '.qd-terms-a{border:1px solid #B7E9F5;background:#E4F7FC;color:#0E5566;border-radius:2.5mm;padding:3mm 4mm;font-weight:600}',
    /* 80 mm thermal */
    '.qmdoc-page.thermal{width:80mm;min-height:0;font-family:"Segoe UI",Tahoma,Arial,sans-serif;color:#000;font-size:8.5pt;line-height:1.45}' +
    '.qmdoc-page.thermal .qd-inner{padding:4mm 4mm 6mm}.qmdoc-page.thermal hr{border:0;border-top:1px dashed #000;margin:2.5mm 0}' +
    '.tr-brand{display:flex;align-items:center;justify-content:center;gap:2mm;margin-bottom:2mm}.tr-brand img{filter:brightness(0)}' +
    '.tr-title{text-align:center;font-weight:800;font-size:11pt;line-height:1.25}.tr-box{border:1.5px solid #000;text-align:center;font-weight:800;margin:2mm 0;padding:1mm}' +
    '.tr-kv{display:flex;justify-content:space-between;gap:2mm}.tr-kv span:first-child{white-space:nowrap}.tr-kv span:first-child small{display:block;font-size:7.5pt;text-align:left}.tr-kv span:last-child{text-align:end;font-weight:700;word-break:break-word}' +
    '.tr-sub{text-align:center}.tr-amt{text-align:center;font-size:19pt;font-weight:900;margin:1.5mm 0 .5mm}.tr-note{font-size:8pt;margin:1mm 0}' +
    '.tr-qr{display:flex;align-items:center;gap:3mm}.tr-qr .qd-qr{border:0;padding:0;width:24mm!important;height:24mm!important}.tr-cap{font-weight:700}.tr-url{font-size:7.5pt;word-break:break-all;font-family:monospace}.tr-checks{font-size:7.6pt}' +
    '.tr-terms{font-size:6.6pt;line-height:1.35}.tr-terms.ar{margin-top:3mm;padding-top:2mm;border-top:1px dashed #000;font-family:Tahoma,"Segoe UI",Arial,sans-serif;font-size:7pt;text-align:right}.tr-terms ol.ar{text-align:right;font-family:Tahoma,Arial,sans-serif;font-size:7pt}' +
    '.tr-terms ol{margin:.8mm 0 1.5mm;padding-inline-start:4mm}.tr-terms li{margin-bottom:.4mm}' +
    '.tr-sign{display:grid;grid-template-columns:1fr 1fr;gap:5mm;margin-top:6mm;font-size:7.5pt}.tr-sign span{display:block;border-bottom:1px solid #000;height:9mm;margin-bottom:1mm}' +
    '.tr-foot{text-align:center;font-size:7pt}',
    /* print: only the document pages, never the app behind them */
    '@page{size:A4;margin:0}',
    '@media print{html,body.qmdoc-printing{margin:0!important;padding:0!important;background:#fff!important;height:auto!important;min-height:0!important;overflow:visible!important}' +
      'body.qmdoc-printing>*:not(#qmdoc-overlay){display:none!important}body.qmdoc-printing #qmdoc-overlay{position:static;inset:auto;background:#fff;display:block;height:auto;margin:0;padding:0}' +
      'body.qmdoc-printing #qmdoc-overlay .qmdoc-bar{display:none!important}body.qmdoc-printing #qmdoc-overlay .qmdoc-scroll{overflow:visible!important;padding:0!important;flex:none}body.qmdoc-printing #qmdoc-overlay .qmdoc-root{display:block!important;gap:0}' +
      'body.qmdoc-printing .qmdoc-page{box-shadow:none;margin:0;break-after:page;min-height:0;height:296.5mm;overflow:hidden}body.qmdoc-printing .qmdoc-page.landscape{height:209.5mm}' +
      'body.qmdoc-printing .qmdoc-page.flow{height:auto;overflow:visible}' +
      'body.qmdoc-printing .qmdoc-root[data-flow="1"] .qmdoc-page:not(.flow):not(.thermal){height:270mm;min-height:0}' +
      'body.qmdoc-printing .qmdoc-page.thermal{width:80mm;height:auto;overflow:visible}' +
      'body.qmdoc-printing .qmdoc-page:last-child{break-after:auto}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}',
    '@media print and (orientation:landscape){}'
  ].join('\n');
  function ensureCss() {
    if (document.getElementById('qmdoc-css')) return;
    var s = document.createElement('style'); s.id = 'qmdoc-css'; s.textContent = CSS; document.head.appendChild(s);
  }

  /* ------------------------------------------------------------- preview, print, PDF */

  var RENDER = { ORDER: orderDoc, QM_VOUCHER: voucherDoc, EXTERNAL_CONFIRMATION: externalDoc, CASH_RECEIPT: cashDoc, EVALUATION: evaluationDoc, SETTLEMENT: settlementDoc, REPORT: reportDoc };

  function html(docs) {
    return docs.map(function (d) { var f = RENDER[d.type]; return f ? f(d) : ''; }).join('');
  }

  function close() {
    var o = document.getElementById('qmdoc-overlay'); if (o) o.remove();
    document.body.classList.remove('qmdoc-printing');
  }

  function landscapeOnly(docs) { return docs.length && docs.every(function (d) { return d.type === 'SETTLEMENT' || (d.type === 'REPORT' && (d.columns || []).length > 7); }); }

  function print() {
    var root = document.querySelector('#qmdoc-overlay .qmdoc-root'); if (!root) return;
    var land = root.getAttribute('data-landscape') === '1';
    var pg = document.getElementById('qmdoc-pagecss');
    if (!pg) { pg = document.createElement('style'); pg.id = 'qmdoc-pagecss'; document.head.appendChild(pg); }
    // A document that runs over several pages gets page margins, so every continued page has its own white border.
    var flow = root.getAttribute('data-flow') === '1';
    pg.textContent = root.getAttribute('data-thermal') === '1' ? '@page{size:80mm auto;margin:0}'
      : '@page{size:A4 ' + (land ? 'landscape' : 'portrait') + ';margin:' + (flow ? '12mm 0 14mm' : '0') + '}';
    document.body.classList.add('qmdoc-printing');
    var done = function () { document.body.classList.remove('qmdoc-printing'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(function () { window.print(); setTimeout(done, 1500); }, 50);
  }

  function pdf(fileName) {
    var root = document.querySelector('#qmdoc-overlay .qmdoc-root'); if (!root) return Promise.resolve();
    var land = root.getAttribute('data-landscape') === '1';
    if (window.QM && QM.toast) QM.toast('Preparing the PDF…');
    // html2canvas draws SVG poorly (viewBox offsets, inline <svg>): every SVG — the original logo files and the
    // QR codes — is first rasterised by the browser itself at 4x its printed size, so the PDF matches the preview.
    var rasterise = function (src, w, h) {
      return new Promise(function (resolve) {
        var im = new Image();
        im.onload = function () {
          var k = 4, c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
          var g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(im, 0, 0, c.width, c.height);
          try { resolve(c.toDataURL('image/png')); } catch (e) { resolve(src); }
        };
        im.onerror = function () { resolve(src); };
        im.src = src;
      });
    };
    return loadScript(VENDOR.pdf).then(function () {
      var pages = root.querySelectorAll('.qmdoc-page');
      var wrap = document.createElement('div');
      var jobs = []; var qrs = []; var pageIndex = 0;
      Array.prototype.forEach.call(pages, function (p) {
        var c = p.cloneNode(true); c.style.boxShadow = 'none'; c.style.margin = '0';
        if (!p.classList.contains('flow')) { c.style.height = (p.classList.contains('landscape') ? 209 : 296) + 'mm'; c.style.minHeight = '0'; c.style.overflow = 'hidden'; }
        var origImgs = p.querySelectorAll('img'), cloneImgs = c.querySelectorAll('img');
        Array.prototype.forEach.call(cloneImgs, function (ci, i) {
          var oi = origImgs[i]; if (!oi || !/^data:image\/svg/.test(ci.src)) return;
          var r = oi.getBoundingClientRect();
          jobs.push(rasterise(ci.src, r.width, r.height).then(function (png) { ci.src = png; ci.style.width = r.width + 'px'; ci.style.height = r.height + 'px'; }));
        });
        // QR codes: the same text drawn as a bitmap by the QR library itself (crisp modules, no SVG).
        // QR codes are painted afterwards straight onto the page bitmap (html2pdf clones the DOM, which loses
        // canvas pixels and, inside the card, images): remember where each one sits on its page.
        var pr = p.getBoundingClientRect();
        Array.prototype.forEach.call(p.querySelectorAll('.qd-qr[data-text]'), function (box) {
          var sv = box.querySelector('svg') || box; var r = sv.getBoundingClientRect();
          qrs.push({ page: pageIndex, text: box.getAttribute('data-text'), x: r.left - pr.left, y: r.top - pr.top, size: Math.min(r.width, r.height), pageW: pr.width });
        });
        Array.prototype.forEach.call(c.querySelectorAll('.qd-qr svg'), function (svg) { svg.style.visibility = 'hidden'; });
        pageIndex++;
        wrap.appendChild(c);
      });
      return Promise.all(jobs).then(function () { return { wrap: wrap, qrs: qrs }; });
    }).then(function (job) {
      var wrap = job.wrap;
      var stamp = function (doc) {
        var n = doc.internal.getNumberOfPages();
        if (n > 1) {
          var w = doc.internal.pageSize.getWidth(); var h = doc.internal.pageSize.getHeight();
          for (var i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(7); doc.setTextColor(138, 148, 166); doc.text('Page ' + i + ' of ' + n, w - 14, h - 3.5, { align: 'right' }); }
        }
      };
      if (job.qrs.length && typeof window.qrcode === 'function') {
        // Fixed one-page documents with QR codes: one bitmap per page, QR modules painted on it, then one PDF page each.
        var pagesEl = Array.prototype.slice.call(wrap.children);
        var canvases = [];
        var chain = Promise.resolve();
        pagesEl.forEach(function (pg, idx) {
          chain = chain.then(function () {
            return window.html2pdf().set({ html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', letterRendering: false } })
              .from(pg).toCanvas().get('canvas').then(function (cv) {
                var k = cv.width / (job.qrs[0].pageW || cv.width);
                var g = cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); // html2canvas leaves its scale on the context
                job.qrs.filter(function (qq) { return qq.page === idx; }).forEach(function (qq) {
                  var q = window.qrcode(0, 'M'); q.addData(qq.text); q.make();
                  var n = q.getModuleCount(); var size = qq.size * k; var cell = size / n;
                  g.fillStyle = '#fff'; g.fillRect(qq.x * k, qq.y * k, size, size); g.fillStyle = '#000';
                  for (var yy = 0; yy < n; yy++) for (var xx = 0; xx < n; xx++) {
                    if (q.isDark(yy, xx)) g.fillRect(Math.floor(qq.x * k + xx * cell), Math.floor(qq.y * k + yy * cell), Math.ceil(cell), Math.ceil(cell));
                  }
                });
                canvases.push(cv);
              });
          });
        });
        return chain.then(function () {
          var first = canvases[0];
          return window.html2pdf().set({ margin: 0, filename: fileName || 'document.pdf', image: { type: 'png' }, jsPDF: { unit: 'mm', format: 'a4', orientation: land ? 'landscape' : 'portrait', compress: true } })
            .from(first, 'canvas').toPdf().get('pdf').then(function (doc) {
              var w = doc.internal.pageSize.getWidth(); var h = doc.internal.pageSize.getHeight();
              // html2pdf places the first canvas itself; the others are added as their own pages.
              for (var i = 1; i < canvases.length; i++) { doc.addPage(); doc.addImage(canvases[i].toDataURL('image/png'), 'PNG', 0, 0, w, h); }
              stamp(doc);
            }).save();
        });
      }
      return window.html2pdf().set({
        margin: 0, filename: fileName || 'document.pdf', image: { type: 'png' },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', letterRendering: false },
        jsPDF: { unit: 'mm', format: 'a4', orientation: land ? 'landscape' : 'portrait', compress: true },
        pagebreak: { mode: ['css', 'legacy'], before: '.qmdoc-page:not(:first-child)', avoid: ['tr', '.qd-sec', '.qv-card'] }
      }).from(wrap).toPdf().get('pdf').then(stamp).save();
    }).catch(function (e) {
      if (window.QM && QM.toast) QM.toast('The PDF could not be created here. Use Print and choose "Save as PDF".', 'danger');
      if (window.console) console.error(e);
    });
  }

  /**
   * Open the print preview for one or more documents. Each document is its own page(s).
   * opts: { title, fileName, autoPrint, autoPdf }
   */
  // A report table never runs past the page: when it is still wider than the page's printable area
  // (many columns, long values) it is scaled down to fit — on screen, in print and in the PDF.
  function fitTables(root) {
    [].forEach.call(root.querySelectorAll('.qmdoc-page .qd-table'), function (tb) {
      tb.style.zoom = '';
      var box = tb.parentNode, cs = window.getComputedStyle(box);
      var avail = box.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0);
      var need = tb.scrollWidth;
      if (avail > 0 && need > avail + 1) tb.style.zoom = String(Math.max(0.5, Math.floor((avail / need) * 1000) / 1000));
    });
  }

  function open(docs, opts) {
    docs = Array.isArray(docs) ? docs : [docs];
    opts = opts || {};
    ensureCss();
    close();
    var needsQr = docs.some(function (d) { return d.verifyPath; });
    return (needsQr ? loadScript(VENDOR.qr).catch(function () { return null; }) : Promise.resolve()).then(function () {
      var o = document.createElement('div');
      o.id = 'qmdoc-overlay';
      o.setAttribute('role', 'dialog'); o.setAttribute('aria-label', opts.title || 'Print preview');
      var bar = document.createElement('div'); bar.className = 'qmdoc-bar';
      var ttl = document.createElement('span'); ttl.className = 'ttl'; ttl.textContent = (opts.title || 'Print preview') + (docs.length > 1 ? ' — ' + docs.length + ' documents' : '');
      var bPrint = document.createElement('button'); bPrint.className = 'pri'; bPrint.textContent = 'Print'; bPrint.onclick = print; bPrint.setAttribute('data-qm', 'doc-print');
      var bPdf = document.createElement('button'); bPdf.textContent = 'Download PDF'; bPdf.onclick = function () { pdf(opts.fileName); }; bPdf.setAttribute('data-qm', 'doc-pdf');
      var bClose = document.createElement('button'); bClose.textContent = 'Close'; bClose.onclick = close; bClose.setAttribute('data-qm', 'doc-close');
      // Receipts print on the 80 mm thermal printer too (owner request 2026-12-14): one toggle, the same Print button.
      var canThermal = docs.some(function (d) { return THERMAL_TYPES[d.type]; });
      var bThermal = null;
      if (canThermal) {
        bThermal = document.createElement('button'); bThermal.textContent = 'Thermal 80 mm'; bThermal.setAttribute('data-qm', 'doc-thermal');
        bThermal.onclick = function () {
          var on = root.getAttribute('data-thermal') !== '1';
          root.setAttribute('data-thermal', on ? '1' : '0');
          root.innerHTML = on ? thermalHtml(docs) : html(docs);
          bThermal.textContent = on ? 'A4 layout' : 'Thermal 80 mm';
          bPdf.style.display = on ? 'none' : '';
          if (!on) fitTables(root);
        };
      }
      bar.appendChild(ttl); if (bThermal) bar.appendChild(bThermal); bar.appendChild(bPrint); bar.appendChild(bPdf); bar.appendChild(bClose);
      var sc = document.createElement('div'); sc.className = 'qmdoc-scroll';
      var root = document.createElement('div'); root.className = 'qmdoc-root';
      root.setAttribute('data-landscape', landscapeOnly(docs) ? '1' : '0');
      root.setAttribute('data-flow', docs.length === 1 && /class="qmdoc-page[^"]*flow/.test(html(docs)) ? '1' : '0');
      root.innerHTML = html(docs);
      sc.appendChild(root); o.appendChild(bar); o.appendChild(sc);
      document.body.appendChild(o);
      fitTables(root);
      document.addEventListener('keydown', function onKey(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); } });
      if (opts.thermal && bThermal) bThermal.onclick();
      if (opts.autoPrint) print();
      if (opts.autoPdf && !opts.thermal) pdf(opts.fileName);
      return o;
    });
  }

  window.QMDocs = { brand: brand, open: open, close: close, print: print, pdf: pdf, html: html, thermalHtml: thermalHtml, ensureCss: ensureCss, loadQr: function () { return loadScript(VENDOR.qr); } };
})();
