/*
 * qm-kiosk-services.js — the kiosk's other services (Kiosk Management System; owner requests 2026-12-18/19).
 *
 *   Repair             a job card: the customer's problem → the technician's diagnosis and the items chosen from the
 *                      list ("Service", parts of the store, the price list) with their amounts → the customer agrees (the parts leave the store) →
 *                      ready → the payment slip: the customer pays at the Carrefour POS, the slip comes back stamped,
 *                      the staff record the POS receipt number and hand the device over.
 *   Screen protection  1. the product (from this kiosk's store) 2. the customer's device from the trade-in catalogue,
 *                      or written by hand 3. the IMEI: a plan of 3 replacements within a year at 20 QAR for that IMEI
 *                      → the payment slip → paid at the Carrefour POS → fitted, the service receipt prints.
 *   Store              this kiosk's store, read only: received devices, spare parts, protection. Stock is bought,
 *                      moved, counted and handed over only by the stock manager (qm-stock.js).
 *   Services & prices  configurable repair templates and extras.
 *
 *   Every print is English only, A4, two-sided: the slip or receipt on the front, the terms and policy on the back.
 *   Slips are not payment receipts: all payment is made at the Carrefour POS.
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
    '.ks-combo{position:relative}.ks-pop{position:absolute;left:0;right:0;top:100%;z-index:50;margin-top:4px;background:#fff;border:1px solid #CBD5E1;border-radius:10px;box-shadow:0 10px 30px rgba(15,23,42,.18);max-height:320px;overflow:auto}',
    '.ks-opt{padding:9px 12px;cursor:pointer;border-bottom:1px solid #F1F5F9}.ks-opt:hover,.ks-opt.on{background:#E7F4F8}.ks-man{color:#0E5C7A;font-weight:600;position:sticky;bottom:0;background:#F8FAFC}.ks-chosen{margin:-4px 0 10px;color:#166534}',
    '.ks-total{font-size:20px;font-weight:700;color:var(--navy);margin:12px 0}',
    '.ks-pill{display:inline-block;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700;background:#EEF2F5;color:#4A5568}',
    '.ks-pill.RECEIVED,.ks-pill.DIAGNOSED{background:#FDF4E3;color:#8A5A00}.ks-pill.IN_PROGRESS{background:#E7F1F7;color:#0E5C7A}',
    '.ks-pill.READY{background:#E8F5EE;color:#1E7A47}.ks-pill.DELIVERED,.ks-pill.COMPLETED{background:#E8F5EE;color:#1E7A47}.ks-pill.CANCELLED{background:#FCEAE9;color:#B3261E}',
    '.ks-low{color:#B3261E;font-weight:700}',
    
    '.ks-print{position:fixed;inset:0;z-index:4000;background:rgba(15,19,22,.6);display:flex;flex-direction:column;align-items:center;padding:16px;overflow:auto}',
    '.ks-print .ks-pbar{display:flex;gap:8px;margin-bottom:12px}.ks-print iframe{width:min(820px,100%);height:calc(100vh - 90px);border:0;border-radius:12px;background:#525659}',
    '.kq-card h3{margin:22px 0 10px}.kq-card h3:first-child{margin-top:0}',
    'textarea.ks-ta{width:100%;min-height:90px;box-sizing:border-box;font:inherit;padding:10px;border:1px solid var(--line);border-radius:10px}'
  ].join('\n');
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  var CUR = 'QAR';
  function money(v) { return QM.money(v || 0) + ' ' + CUR; }
  function ta(value, placeholder) { var t = document.createElement('textarea'); t.className = 'ks-ta'; t.value = value || ''; if (placeholder) t.placeholder = placeholder; return t; }
  function pill(status, label) { return el('span', 'ks-pill ' + status, label || status); }
  // All payment is made at the Carrefour POS counter (owner decision 2026-12-19); Qatar Mobile staff take no money.
  // The staff record the POS receipt number from the stamped slip.
  function payLabel(o) {
    if (o.paymentMethod === 'PARTNER_POS') return 'Paid at the Carrefour POS' + (o.paymentReference ? ' · receipt ' + o.paymentReference : '');
    return o.paymentMethod === 'CARD' ? 'Card' : o.paymentMethod === 'CASH' ? 'Cash' : '';
  }
  function payFields(host, tag) {
    var ref = QM.input('text', '', 'From the stamped slip'); ref.setAttribute('data-qm', tag + '-ref'); ref.setAttribute('autocomplete', 'off');
    host.appendChild(QM.field('Carrefour POS receipt number', ref));
    host.appendChild(el('p', 'soft', 'Check the Carrefour stamp on the slip, then enter the POS receipt number. Qatar Mobile staff do not take any money.'));
    return {
      check: function () { if (!ref.value.trim()) { QM.toast('Enter the Carrefour POS receipt number.', 'danger'); ref.focus(); return false; } return true; },
      params: function () { return { paymentMethod: 'PARTNER_POS', paymentReference: ref.value.trim() }; }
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
  var PROTECTION_POLICY = {
    title: 'SCREEN PROTECTION PLAN',
    paragraphs: [
      'The plan starts on the day the protection is paid for at the Carrefour POS and lasts 12 months.',
      'It covers 3 replacements of the screen protector at 20 QAR each, for the same device (the IMEI or serial number on this receipt) and the same customer.',
      'A replacement is fitted at any Qatar Mobile counter on showing this receipt or the registered mobile number; the IMEI is checked against the plan.',
      'The plan is not transferable and has no cash value. It does not cover the device itself, its screen, or damage to the device.',
      'Unused replacements end when the plan expires. A protection that has been fitted cannot be refunded.'
    ],
    title_ar: 'خطة حماية الشاشة',
    paragraphs_ar: [
      'تبدأ الخطة من يوم دفع قيمة الحماية عند كاشير كارفور وتستمر 12 شهراً.',
      'تشمل 3 تبديلات لحماية الشاشة بسعر 20 ريالاً لكل تبديل، لنفس الجهاز (رقم IMEI أو الرقم التسلسلي المذكور في هذا الإيصال) ولنفس العميل.',
      'يتم التبديل في أي فرع لقطر موبايل عند إبراز هذا الإيصال أو رقم الجوال المسجل، ويتم التحقق من رقم IMEI مقابل الخطة.',
      'الخطة غير قابلة للتحويل وليس لها قيمة نقدية، ولا تشمل الجهاز نفسه أو شاشته أو أي ضرر في الجهاز.',
      'تنتهي التبديلات غير المستخدمة بانتهاء الخطة. لا يمكن استرداد قيمة الحماية بعد تركيبها.'
    ]
  };
  // The plan's replacement price is the product's (owner's price list 2026-12-26); a product without one (tempered glass,
  // camera lens) has no plan and no warranty.
  function repPriceOf(o) { return o.plan && o.plan.price != null ? o.plan.price : o.itemReplacementPrice; }
  function policyFor(o) {
    var price = repPriceOf(o);
    var noWarranty = { title: 'NO WARRANTY ON TEMPERED GLASS', title_ar: '\u0644\u0627 \u064a\u0648\u062c\u062f \u0636\u0645\u0627\u0646 \u0644\u0644\u0632\u062c\u0627\u062c',
      paragraphs: ['Tempered glass and camera lens protectors have no warranty and no replacement plan. A protector that has been fitted cannot be refunded.'],
      paragraphs_ar: ['\u0648\u0627\u0642\u064a \u0627\u0644\u0634\u0627\u0634\u0629 \u0627\u0644\u0632\u062c\u0627\u062c\u064a \u0648\u0648\u0627\u0642\u064a \u0639\u062f\u0633\u0629 \u0627\u0644\u0643\u0627\u0645\u064a\u0631\u0627 \u0628\u062f\u0648\u0646 \u0636\u0645\u0627\u0646 \u0648\u0628\u062f\u0648\u0646 \u062e\u0637\u0629 \u0627\u0633\u062a\u0628\u062f\u0627\u0644. \u0644\u0627 \u064a\u0645\u0643\u0646 \u0627\u0633\u062a\u0631\u062f\u0627\u062f \u0627\u0644\u0642\u064a\u0645\u0629 \u0628\u0639\u062f \u0627\u0644\u062a\u0631\u0643\u064a\u0628.'] };
    if (price == null && !o.replacement) return noWarranty;
    var n = String(Math.round(Number(price == null ? 20 : price)));
    return { title: PROTECTION_POLICY.title, title_ar: PROTECTION_POLICY.title_ar,
      paragraphs: PROTECTION_POLICY.paragraphs.map(function (t) { return t.replace('20 QAR', n + ' QAR'); }).concat([noWarranty.paragraphs[0].replace(' A protector that has been fitted cannot be refunded.', '')]),
      paragraphs_ar: PROTECTION_POLICY.paragraphs_ar.map(function (t) { return t.replace('20 \u0631\u064a\u0627\u0644\u0627\u064b', n + ' \u0631\u064a\u0627\u0644\u0627\u064b'); }) };
  }
  var NOT_PAID_STEPS = ['Take this slip to any Carrefour checkout.', 'Pay the amount shown and have this slip stamped by the cashier.',
    'Bring the stamped slip back to the Qatar Mobile counter to receive the service.'];

  // One A4 sheet, two-sided: the slip / receipt on the front, the terms and policy on the back (owner request 2026-12-19).
  function slipTitle(o) {
    var paid = !!o.paymentReference;
    if (o.service === 'REPAIR') {
      if (o.status === 'DELIVERED') return 'Repair Service Receipt';
      if (o.status === 'READY') return 'Repair Payment Slip';
      return 'Repair Job Card';
    }
    return paid ? 'Screen Protection Service Receipt' : 'Screen Protection Payment Slip';
  }
  // The screen-protection plan on the receipt: which replacement this is, how many are left, until when, and the saving.
  function planLines(o) {
    var p = o.plan; var out = [];
    if (o.replacement) {
      out.push('Replacement under the screen protection plan' + (p ? ' \u00b7 ' + p.used + ' of ' + p.allowed + ' used' : ''));
      if (o.regularPrice) out.push('Regular price ' + QM.money(o.regularPrice) + ' QAR \u00b7 plan price ' + QM.money(o.total) + ' QAR \u00b7 you save ' + QM.money(Math.max(0, o.regularPrice - o.total)) + ' QAR');
    } else if (repPriceOf(o) == null) out.push('No warranty: tempered glass and camera lens protectors have no replacement plan');
    else out.push('Includes the screen protection plan: 3 replacements within 12 months at ' + QM.money(repPriceOf(o)) + ' QAR each');
    out.push('IMEI ' + (o.imei || '\u2014') + (o.planId ? ' \u00b7 plan ' + o.planId : '') + (p ? ' \u00b7 ' + p.left + ' replacement' + (p.left === 1 ? '' : 's') + ' left \u00b7 valid until ' + p.expires : '') + '. See the policy overleaf.');
    return out;
  }
  // Carrefour POS items (owner request 2026-12-20): the cashier scans this barcode to charge the customer.
  var POS_ITEM = {
    SCREEN_PROTECTION: { code: '2000011095659', name: 'QM Screen protection' },
    REPAIR: { code: '2000011095666', name: 'QM Electronic repair service' }
  };
  // EAN-13 linear barcode as SVG (owner request 2026-12-21: the Carrefour item as a QR code and a linear barcode). Other codes: Code 128 is not
  // needed — the Carrefour item codes are valid EAN-13.
  function ean13(code) {
    code = String(code || '');
    if (!/^\d{13}$/.test(code)) return '';
    var L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
    var G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
    var R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
    var PAR = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
    var d = code.split('').map(Number), par = PAR[d[0]], bits = '101';
    for (var i = 1; i <= 6; i++) bits += (par[i - 1] === 'L' ? L : G)[d[i]];
    bits += '01010';
    for (var j = 7; j <= 12; j++) bits += R[d[j]];
    bits += '101';
    var q = 9, w = bits.length + q * 2, h = 60, rects = '';
    for (var k = 0; k < bits.length; k++) {
      if (bits[k] !== '1') continue;
      var guard = k < 3 || (k >= 45 && k < 50) || k >= 92;
      rects += '<rect x="' + (q + k) + '" y="0" width="1" height="' + (guard ? h + 8 : h) + '"/>';
    }
    // The digits under the bars, like a retail barcode: the first one outside on the left, then two groups of six.
    return '<span class="eanw"><svg class="ean" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + (h + 8) + '" preserveAspectRatio="none" role="img" aria-label="Barcode ' + code + '">' +
      '<rect width="100%" height="100%" fill="#fff"/><g fill="#000">' + rects + '</g></svg>' +
      '<span class="eant"><span>' + code[0] + '</span><span>' + code.slice(1, 7) + '</span><span></span><span>' + code.slice(7) + '</span><span></span></span></span>';
  }
  function posItemBlock(o, cls) {
    var it = o.posCode ? { code: o.posCode, name: o.posName || '' } : POS_ITEM[o.service]; if (!it) return '';
    // The Carrefour item code as a linear EAN-13 barcode only (owner decision 2026-12-21: no QR code for the same number).
    return '<div class="' + cls + '" data-qm="pos-barcode"><div class="pt"><div class="pl">Carrefour POS item \u00b7 scan at the checkout</div>' +
      '<div class="pc">' + it.code + '</div><div class="pn">' + esc(it.name) + '</div></div><div class="pe" data-qm="pos-ean">' + ean13(it.code) + '</div></div>';
  }
  // What the Carrefour stamp confirms (owner request 2026-12-19).
  function stampNote(o) {
    return o.service === 'REPAIR' ? 'Carrefour POS stamp \u2014 confirms the repair amount has been received from the customer'
      : 'Carrefour POS stamp \u2014 confirms the amount of this slip has been received from the customer';
  }
  // A part included in the service (amount 0) is for the store only; whatever has an amount is printed.
  function printed(l) { return l.kind !== 'PART' || l.lineTotal > 0; }
  function printOrderNow(o) {
    var ctx = Q.ctx() || {};
    var qr = orderQr(o.orderId);
    var repair = o.service === 'REPAIR';
    var paid = !!o.paymentReference;
    var payable = !paid && o.status !== 'CANCELLED' && (!repair || o.status === 'READY');
    var place = [ctx.vendorName, ctx.branchName].filter(Boolean).join(' · ');
    var rows = (o.lines || []).filter(printed).map(function (l) {
      return '<tr><td>' + esc(l.name) +
        (l.warrantyDays ? '<div class="sub">Warranty ' + esc(l.warrantyDays) + ' days</div>' : '') +
        '</td><td class="n">' + esc(l.quantity) + '</td><td class="n">' + esc(QM.money(l.unitPrice)) + '</td><td class="n">' + esc(QM.money(l.lineTotal)) + '</td></tr>';
    }).join('');
    var kv = function (k, v) { return v ? '<div class="kv"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>' : ''; };
    var notice = o.status === 'CANCELLED' ? '<div class="note void"><b>CANCELLED</b> ' + esc(o.statusNote || '') + '</div>'
      : paid ? '<div class="note ok"><b>Paid at the Carrefour POS</b> · POS receipt no. <b>' + esc(o.paymentReference) + '</b>' + (o.paidAt ? ' · ' + esc(o.paidAt) : '') +
        '<div class="sub">This is a service record, not a payment receipt. The payment receipt is issued by Carrefour.</div></div>'
      : payable ? '<div class="note pay"><div class="nt">NOT A PAYMENT RECEIPT</div><ol>' + NOT_PAID_STEPS.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol></div>'
      : '<div class="note"><b>Not a payment receipt.</b> The price is confirmed when the customer agrees to the diagnosis. Keep this card to collect the device; payment is made at the Carrefour POS when the repair is ready.</div>';
    var plan = !repair ? '<div class="plan" data-qm="order-plan">' + planLines(o).map(function (x, i) { return i ? '<div class="sub">' + esc(x) + '</div>' : '<b>' + esc(x) + '</b>'; }).join('') + '</div>' : '';
    var stamp = payable || paid ? '<div class="stamp" data-qm="order-stamp"><span>' + esc(stampNote(o)) + '</span></div>' : '';
    var css = '@page{size:A4;margin:12mm}*{box-sizing:border-box}html,body{margin:0}' +
      'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1F2024;font-size:12.5px;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.sheet{max-width:186mm;margin:0 auto}' +
      '.top{display:flex;justify-content:space-between;align-items:flex-end;padding-bottom:10px;border-bottom:3px solid #16BCDC}' +
      '.brand{font-size:22px;font-weight:800;letter-spacing:-.01em;color:#0B1F2A}.brand i{font-style:normal;color:#16BCDC}.brand .qd-brand{display:inline-flex;align-items:center;gap:2.5mm}.brand img{display:block;max-width:none}.where{margin-top:4px}.where{color:#56606B;font-size:12px;margin-top:2px}' +
      '.doc{text-align:right}.doc h1{margin:0;font-size:19px;font-weight:800;color:#1F2024}.doc .ref{font:600 14px ui-monospace,Menlo,Consolas,monospace;margin-top:3px}.doc .d{color:#56606B;font-size:11.5px}' +
      '.note{margin:14px 0;border-radius:10px;padding:10px 14px;background:#F4F7F9;border:1px solid #DCE3E8}.note .sub{color:#56606B;font-size:11.5px;margin-top:2px}' +
      '.note.pay{background:#FFF8E6;border:1.5px solid #E0A100}.note.pay .nt{font-weight:800;letter-spacing:.08em;color:#8A5A00;font-size:13px}.note.pay ol{margin:6px 0 0;padding-left:20px}' +
      '.note.ok{background:#EAF7F0;border-color:#9AD3B2}.note.void{background:#FCEAE9;border-color:#F0B4AF;color:#8C1D18}' +
      '.grid{display:grid;grid-template-columns:1fr 1fr;gap:6px 24px;margin:12px 0}.kv{display:flex;justify-content:space-between;gap:12px;border-bottom:1px dotted #CBD5E1;padding:4px 0}.kv span{color:#56606B}.kv b{font-weight:600;text-align:right}' +
      'h3{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#56606B;margin:14px 0 4px}.box{border:1px solid #DCE3E8;border-radius:8px;padding:8px 10px;white-space:pre-wrap}' +
      'table{width:100%;border-collapse:collapse;margin:10px 0 0}th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;text-align:left;color:#fff;background:#16BCDC;padding:7px 8px}' +
      'td{padding:8px;border-bottom:1px solid #E2E8F0;vertical-align:top}.n{text-align:right;white-space:nowrap}.sub{color:#56606B;font-size:11px}.tag{font-size:10px;color:#0E5C7A;background:#E7F4F8;border-radius:4px;padding:0 4px}' +
      '.tot{display:flex;justify-content:space-between;align-items:baseline;margin-top:8px;padding:10px 12px;background:#16BCDC;color:#fff;border-radius:8px}.tot b{font-size:20px}' +
      '.plan{margin-top:12px;border-left:4px solid #16BCDC;background:#F1FAFC;padding:8px 12px;border-radius:0 8px 8px 0}' +
      '.foot{display:grid;grid-template-columns:' + (stamp ? '1fr 1fr 1.1fr' : '1fr 1fr') + ';gap:18px;margin-top:28px;align-items:end}.sig{border-top:1px solid #9AA5B1;padding-top:5px;color:#56606B;font-size:11px}' +
      '.stamp{border:1.5px dashed #9AA5B1;border-radius:10px;height:34mm;display:flex;align-items:flex-end;justify-content:center;padding:6px 8px;color:#6B7785;font-size:10px;line-height:1.35;text-align:center}' +
      '.front{position:relative;height:268mm;overflow:hidden}.front .qr{position:absolute;left:0;bottom:0;margin:0}.qr{display:flex;align-items:center;gap:12px;margin-top:20px;color:#56606B;font-size:11px}.qr svg{width:24mm;height:24mm}.qr b{display:block;font:600 13px ui-monospace,Menlo,Consolas,monospace;color:#1F2024}' +
      '.back{break-before:page;page-break-before:always}' +
      '.eanw{display:inline-block;line-height:1}.eanw svg.ean{display:block}.eant{display:grid;grid-template-columns:12fr 42fr 5fr 42fr 12fr;font:600 9pt ui-monospace,Menlo,Consolas,monospace;margin-top:1px}.eant span{text-align:center;letter-spacing:.18em}.eant span:first-child{text-align:left}' +
      '.posb{display:flex;align-items:center;gap:14px;margin-top:14px;padding:8px 14px 8px 8px;border:1px solid #DCE3E8;border-radius:8px}.posb svg{width:24mm;height:24mm;display:block}.posb .pe{margin-left:auto}.posb svg.ean{width:58mm;height:20mm}' +
      '.posb .pl{font-size:10px;color:#56606B;letter-spacing:.05em;text-transform:uppercase;margin-bottom:3px}.posb .pc{font:600 13px ui-monospace,Menlo,Consolas,monospace;letter-spacing:.12em}.posb .pn{font-size:11.5px;font-weight:600}';
    var html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + esc(o.orderId) + '</title><style>' + css + '</style></head><body><div class="sheet front">' +
      '<div class="top"><div>' + (window.QMDocs && QMDocs.brand ? '<div class="brand">' + QMDocs.brand(15) + '</div>' : '<div class="brand">Qatar <i>Mobile</i></div>') + '<div class="where">' + esc(place || 'Qatar Mobile') + '</div></div>' +
      '<div class="doc"><h1>' + esc(slipTitle(o)) + '</h1><div class="ref">' + esc(o.orderId) + '</div><div class="d">' + esc(o.createdAt) + '</div></div></div>' +
      // The Carrefour POS item at the top of the slip, where the cashier scans first (owner request 2026-12-20).
      posItemBlock(o, 'posb') +
      notice +
      '<div class="grid">' + kv('Customer', o.customerName) + kv('Mobile', o.customerPhone) + kv('Device', o.device) + kv('IMEI / serial', o.imei) +
      kv('Status', o.statusLabel) + kv('Staff', o.staffName) + (repair ? kv('Diagnosed by', o.diagnosedBy) : '') + (paid ? kv('Paid', o.paidAt) : '') + '</div>' +
      (o.complaint ? '<h3>Customer\u2019s problem</h3><div class="box">' + esc(o.complaint) + '</div>' : '') +
      (o.diagnosis ? '<h3>Diagnosis</h3><div class="box">' + esc(o.diagnosis) + '</div>' : '') +
      (rows ? '<table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Amount</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<div class="tot"><span>' + (payable ? 'Amount to pay at the Carrefour POS' : paid ? 'Total paid at the Carrefour POS' : 'Estimated total') + '</span><b>' +
        esc(QM.money(o.total)) + ' ' + esc(o.currency || CUR) + '</b></div>' : '') +
      plan +
      '<div class="foot"><div class="sig">Customer signature<br>' + esc(o.customerName || '') + '</div><div class="sig">Qatar Mobile staff<br>' + esc(o.staffName || '') + '</div>' + stamp + '</div>' +
      (qr ? '<div class="qr" data-qm="order-qr">' + qr + '<div>Reference<b>' + esc(o.orderId) + '</b>Scan at the counter to open this ' + (repair ? 'job' : 'order') + '.</div></div>' : '') +
      '</div>' +
      // The back: terms, conditions and policy on one page of small print.
      (window.QM_ACK ? '<div class="back sheet" data-qm="order-terms">' + QM_ACK.compact({ title: 'Qatar Mobile · Terms, Conditions & Policy',
        reference: o.orderId, date: String(o.createdAt || '').slice(0, 10), name: o.customerName, phone: o.customerPhone, device: o.device, imei: o.imei,
        tradeIn: false, staff: o.staffName || '', extra: repair ? [] : [policyFor(o)] }) + '</div>' : '') + '</body></html>';
    showPrint(html, 'kiosk-print-order', null, { label: 'Thermal 80 mm', html: thermalOrder(o) });
  }
  function showPrint(html, tag, extra, alt) {
    var o2 = el('div', 'ks-print'); o2.setAttribute('data-qm', tag);
    var bar = el('div', 'ks-pbar');
    if (extra) { var eb = QM.button(extra.label, function () { o2.remove(); extra.run(); }, 'secondary'); eb.setAttribute('data-qm', extra.tag); bar.appendChild(eb); }
    var f = document.createElement('iframe'); f.setAttribute('title', 'Print preview');
    bar.appendChild(QM.button('Print', function () { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { /* the browser refused */ } }));
    // The same document on the 80 mm thermal printer (owner request 2026-12-19).
    if (alt) {
      var on = false;
      var tb = QM.button(alt.label, function () { on = !on; f.srcdoc = on ? alt.html : html; tb.textContent = on ? 'A4' : alt.label; f.style.width = on ? '340px' : ''; }, 'secondary');
      tb.setAttribute('data-qm', 'print-thermal'); bar.appendChild(tb);
    }
    bar.appendChild(QM.button('Close', function () { o2.remove(); }, 'secondary'));
    o2.appendChild(bar); o2.appendChild(f); document.body.appendChild(o2);
    // On screen the preview reads like a PDF: each A4 page a white sheet on grey, scaled to fit (print is unchanged).
    f.onload = function () { previewPages(f); };
    f.srcdoc = html;
  }
  function previewPages(f) {
    try {
      var d = f.contentDocument; if (!d || !d.head) return;
      var a4 = !!d.querySelector('.sheet');
      var pageW = a4 ? 793.7 : 302.4; // 210 mm / 80 mm at 96 dpi
      var z = Math.min(1, Math.max(0.3, (f.clientWidth - 36) / pageW));
      var st = d.createElement('style'); st.setAttribute('data-preview', '1');
      st.textContent = '@media screen{html{background:#525659;padding:16px 0;zoom:' + z.toFixed(3) + '}' + (a4
        ? 'body{margin:0}.sheet{width:210mm;max-width:none;background:#fff;margin:0 auto 16px;padding:12mm;box-shadow:0 2px 12px rgba(0,0,0,.4)}' +
          '.sheet.front{height:297mm}.front .qr{left:12mm;bottom:12mm}.sheet.back{min-height:297mm}'
        : 'body{background:#fff;margin:0 auto;box-shadow:0 2px 12px rgba(0,0,0,.4)}') + '}';
      d.head.appendChild(st);
    } catch (e) { /* preview only */ }
  }

  // 80 mm thermal: black on white, English only; the slip, the QR code bottom left, then the terms and policy.
  function thermalOrder(o) {
    var ctx = Q.ctx() || {};
    var repair = o.service === 'REPAIR';
    var paid = !!o.paymentReference;
    var payable = !paid && o.status !== 'CANCELLED' && (!repair || o.status === 'READY');
    var kv = function (k, v) { return v ? '<div class="kv"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>' : ''; };
    var lines = (o.lines || []).filter(printed).map(function (l) {
      return '<div class="kv"><span>' + esc(l.quantity + ' x ' + l.name) + '</span><b>' + esc(QM.money(l.lineTotal)) + '</b></div>';
    }).join('');
    var A = window.QM_ACK && QM_ACK.data;
    var terms = '<div class="terms"><b>Terms, conditions &amp; policy</b>' +
      (repair ? '' : '<div><b>' + esc(policyFor(o).title) + '</b> ' + policyFor(o).paragraphs.map(esc).join(' ') + '</div>') +
      (A ? A.sections.map(function (x) { return '<div><b>' + esc(x.n + ' ' + x.en_t) + '</b> ' + x.en.map(esc).join(' ') + '</div>'; }).join('') : '') + '</div>' +
      // The same terms in Arabic under the English (owner request 2026-12-21).
      '<div class="terms ar" dir="rtl" lang="ar"><b>\u0627\u0644\u0634\u0631\u0648\u0637 \u0648\u0627\u0644\u0623\u062d\u0643\u0627\u0645 \u0648\u0627\u0644\u0633\u064a\u0627\u0633\u0627\u062a</b>' +
      (repair ? '' : '<div><b>' + esc(policyFor(o).title_ar) + '</b> ' + policyFor(o).paragraphs_ar.map(esc).join(' ') + '</div>') +
      (A ? A.sections.map(function (x) { return '<div><b>' + esc(x.n + ' ' + x.ar_t) + '</b> ' + (x.ar || []).map(esc).join(' ') + '</div>'; }).join('') : '') + '</div>';
    var logo = window.QMDocs && QMDocs.brand ? QMDocs.brand(11) : '<b>Qatar Mobile</b>';
    var css = '@page{size:80mm auto;margin:0}*{box-sizing:border-box}html,body{margin:0}body{width:80mm;padding:4mm;font-family:"Segoe UI",Tahoma,Arial,sans-serif;color:#000;font-size:8.5pt;line-height:1.4}' +
      '.lg{display:flex;justify-content:center;margin-bottom:2mm}.lg img{filter:brightness(0);display:block;max-width:none}.lg .qd-brand{display:inline-flex;align-items:center;gap:2mm}' +
      'h1{font-size:11pt;text-align:center;margin:1mm 0 .5mm}.c{text-align:center}.ref{text-align:center;font:700 10pt monospace}hr{border:0;border-top:1px dashed #000;margin:2.5mm 0}' +
      '.kv{display:flex;justify-content:space-between;gap:2mm}.kv span{flex:1}.kv b{text-align:right;word-break:break-word}' +
      '.box{border:1.5px solid #000;padding:1.5mm;margin:2mm 0;font-weight:700}.box ol{margin:1mm 0 0;padding-left:4mm;font-weight:400}' +
      '.amt{text-align:center;font-size:17pt;font-weight:900;margin:1mm 0}.stamp{border:1px dashed #000;height:22mm;margin-top:3mm;display:flex;align-items:flex-end;justify-content:center;font-size:7pt;padding:1mm;text-align:center}' +
      '.sig{display:grid;grid-template-columns:1fr 1fr;gap:4mm;margin-top:6mm;font-size:7.5pt}.sig div{border-top:1px solid #000;padding-top:1mm}' +
      '.qr{display:flex;align-items:center;gap:3mm}.qr svg{width:24mm;height:24mm}.qr b{display:block;font-family:monospace}' +
      '.terms{font-size:6.6pt;line-height:1.35}.terms div{margin-top:.8mm}.terms.ar{margin-top:3mm;padding-top:2mm;border-top:1px dashed #000;font-family:Tahoma,"Segoe UI",Arial,sans-serif;font-size:7pt;text-align:right}' +
      '.eanw{display:inline-block;line-height:1}.eanw svg.ean{display:block}.eant{display:grid;grid-template-columns:12fr 42fr 5fr 42fr 12fr;font:600 9pt ui-monospace,Menlo,Consolas,monospace;margin-top:1px}.eant span{text-align:center;letter-spacing:.18em}.eant span:first-child{text-align:left}' +
      '.posb{display:flex;flex-wrap:wrap;align-items:center;gap:3mm;margin:2mm 0}.posb svg{width:24mm;height:24mm}.posb .pt{flex-basis:100%;text-align:center}.posb .pe{flex-basis:100%;display:flex;justify-content:center}.posb svg.ean{width:60mm;height:16mm}.eant{font-size:8pt}.posb .pl{font-size:7pt}.posb .pc{font:700 9pt monospace;letter-spacing:.08em}.posb .pn{font-size:7.5pt;font-weight:700}';
    var qr = orderQr(o.orderId);
    var html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + esc(o.orderId) + '</title><style>' + css + '</style></head><body>' +
      '<div class="lg">' + logo + '</div><h1>' + esc(slipTitle(o)) + '</h1><div class="ref">' + esc(o.orderId) + '</div><div class="c">' + esc(o.createdAt) + '</div>' +
      '<div class="c">' + esc([ctx.vendorName, ctx.branchName].filter(Boolean).join(' · ')) + '</div>' +
      posItemBlock(o, 'posb') +
      (payable ? '<div class="box">NOT A PAYMENT RECEIPT<ol>' + NOT_PAID_STEPS.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol></div>'
        : paid ? '<div class="box">Paid at the Carrefour POS · receipt ' + esc(o.paymentReference) + '<div style="font-weight:400">Service record, not a payment receipt.</div></div>'
        : o.status === 'CANCELLED' ? '<div class="box">CANCELLED</div>' : '<div class="box">Not a payment receipt. Payment is made at the Carrefour POS when the repair is ready.</div>') +
      '<hr>' + kv('Customer', o.customerName) + kv('Mobile', o.customerPhone) + kv('Device', o.device) + kv('IMEI / serial', o.imei) + kv('Status', o.statusLabel) + kv('Staff', o.staffName) +
      (o.complaint ? '<hr><b>Problem</b><div>' + esc(o.complaint) + '</div>' : '') + (o.diagnosis ? '<b>Diagnosis</b><div>' + esc(o.diagnosis) + '</div>' : '') +
      (lines ? '<hr>' + lines + '<hr><div class="c">' + (payable ? 'Amount to pay at the Carrefour POS' : paid ? 'Total paid at the Carrefour POS' : 'Estimated total') + '</div>' +
        '<div class="amt">' + esc(QM.money(o.total)) + ' ' + esc(o.currency || CUR) + '</div>' : '') +
      (!repair ? '<div class="box" style="font-weight:400">' + planLines(o).map(function (x, i) { return i ? '<div>' + esc(x) + '</div>' : '<b>' + esc(x) + '</b>'; }).join('') + '</div>' : '') +
      (payable || paid ? '<div class="stamp">' + esc(stampNote(o)) + '</div>' : '') +
      '<div class="sig"><div>Customer<br>' + esc(o.customerName || '') + '</div><div>Qatar Mobile staff<br>' + esc(o.staffName || '') + '</div></div>' +
      (qr ? '<hr><div class="qr" data-qm="order-qr">' + qr + '<div>Reference<b>' + esc(o.orderId) + '</b></div></div>' : '') +
      '<hr>' + terms + '</body></html>';
    return html;
  }

  /* ================================================================ Repair */
  function repairs() {
    var m = Q.screen('Repair', 'Job cards of this branch. Open a new one when a customer brings a device.', back('Home', Q.home));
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
    if (window.QMImei && QMImei.attach) QMImei.attach(imei);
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
      r.appendChild(el('td', null, l.name + (printed(l) ? '' : ' (included \u00b7 not printed)')));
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
      ['Received by', o.staffName], ['Opened', o.createdAt], ['Diagnosed by', o.diagnosedBy], ['Paid', o.paymentMethod ? payLabel(o) + ' · ' + o.paidAt : ''],
      ['Protection plan', !repair && o.status === 'COMPLETED' ? (o.replacement ? 'Replacement · plan ' : 'Plan ') + (o.planId || '') : '']]));
    if (o.status === 'AWAITING_PAYMENT' || (repair && o.status === 'READY'))
      card.appendChild(el('div', 'notice warn', 'Waiting for payment: the customer pays ' + money(o.total) + ' at the Carrefour POS and brings the stamped slip back.'));
    if (o.complaint) { card.appendChild(el('h3', null, 'The customer\u2019s problem')); card.appendChild(el('p', null, o.complaint)); }
    if (o.diagnosis) { card.appendChild(el('h3', null, 'Diagnosis')); card.appendChild(el('p', null, o.diagnosis)); }
    if (o.lines && o.lines.length) card.appendChild(linesTable(o));
    if (o.remark) { var rk = el('p', 'soft', 'Remark (internal, not printed): ' + o.remark); rk.setAttribute('data-qm', 'order-remark'); card.appendChild(rk); }
    if (o.statusNote) card.appendChild(el('p', 'soft', 'Note: ' + o.statusNote));
    var msg = el('div', 'kq-msg'); card.appendChild(msg);
    var a = el('div', 'kq-actions');
    var prLabel = o.paymentReference ? 'Print receipt' : (o.status === 'READY' || o.status === 'AWAITING_PAYMENT') ? 'Print payment slip' : 'Print job card';
    var pr = QM.button(prLabel, function () { printOrder(o); }, 'secondary'); pr.setAttribute('data-qm', 'order-print');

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
      var dl = QM.button('Paid at Carrefour · hand over', function () { deliver(o, step); }); dl.setAttribute('data-qm', 'repair-deliver'); a.appendChild(dl);
    }
    if (o.status === 'AWAITING_PAYMENT') {
      var pd = QM.button('Paid at Carrefour · fit the protection', function () {
        var body = el('div'); body.appendChild(el('p', null, 'Amount: ' + money(o.total) + '.'));
        var pay = payFields(body, 'protection-pay');
        QM.modal({ title: 'Confirm the payment · ' + o.orderId, body: body, confirmLabel: 'Confirm', collect: function () { return pay.check() ? pay.params() : false; } })
          .then(function (x) { if (x) step('COMPLETED', x).then(function (n) { if (n) printOrder(n); }); });
      });
      pd.setAttribute('data-qm', 'protection-paid'); a.appendChild(pd);
    }
    a.appendChild(pr);
    var cancellable = (o.next || []).indexOf('CANCELLED') > -1 && (repair || o.status === 'AWAITING_PAYMENT' || Q.isAdmin());
    if (cancellable) {
      a.appendChild(QM.button(repair ? (o.status === 'DIAGNOSED' ? 'Customer declines' : 'Cancel') : o.status === 'AWAITING_PAYMENT' ? 'Cancel (not paid)' : 'Refund (cancel sale)', function () {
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
    body.appendChild(el('p', null, 'Amount on the slip: ' + money(o.total) + '.'));
    var pay = payFields(body, 'repair-pay');
    QM.modal({ title: 'Hand over ' + o.orderId, body: body, confirmLabel: 'Paid · hand over the device', collect: function () {
      return pay.check() ? pay.params() : false;
    } }).then(function (x) { if (x) step('DELIVERED', x).then(function (n) { if (n) printOrder(n); }); });
  }

  // Every line of a repair is an item chosen from the list, never free text (owner request 2026-12-29): "Service" for a service
  // or a diagnosis only (no quantity, no stock), a part of the store, or a repair of the price list. The staff enter the amount.
  // The remark under the lines is internal: it is never printed.
  function diagnose(o) {
    var m = Q.screen('Diagnose ' + o.orderId, (o.device || '') + ' · ' + (o.complaint || ''), back('Job card', function () { openOrder(o.orderId); }));
    var card = el('div', 'kq-card'); m.appendChild(card);
    var dx = ta(o.diagnosis, 'What you found'); dx.setAttribute('data-qm', 'repair-diagnosis');
    card.appendChild(QM.field('Diagnosis', dx));
    card.appendChild(el('h3', null, 'Items and amount'));
    card.appendChild(el('p', 'soft', 'Choose every item from the list. For a service or a diagnosis only, choose "Service". A part with amount 0 is included in the service: it leaves the store and is not printed.'));
    var box = el('div'); card.appendChild(box);
    var add = QM.button('+ Add another item', function () { addLine().focus(); }, 'secondary small'); add.setAttribute('data-qm', 'repair-add-item'); card.appendChild(add);
    var total = el('div', 'ks-total'); total.setAttribute('data-qm', 'repair-total'); card.appendChild(total);
    var rm = remarkField(card, o.remark, 'repair-remark');
    var items = []; var lines = [];

    function recalc() {
      var t = 0; lines.forEach(function (l) { if (l.item) t += (Number(l.amount.value) || 0) * (l.item.type === 'PART' ? Number(l.qty.value) || 0 : 1); });
      total.textContent = 'Price to the customer: ' + money(t);
      lines.forEach(function (l) { if (l.label) l.label.textContent = (l.item && l.item.type === 'PART' && Number(l.qty.value) > 1 ? 'Amount each (' : 'Amount (') + CUR + ')'; l.remove.style.visibility = lines.length > 1 ? '' : 'hidden'; });
    }
    function addLine(v) {
      var l = { item: null, row: el('div', 'ks-line') };
      l.name = QM.input('search', '', 'Choose or type to search'); l.name.setAttribute('data-qm', 'repair-item'); l.name.setAttribute('aria-label', 'Item');
      l.name.setAttribute('autocomplete', 'off'); l.name.setAttribute('role', 'combobox'); l.name.setAttribute('aria-expanded', 'false');
      var combo = el('div', 'ks-combo'); combo.appendChild(l.name);
      var pop = el('div', 'ks-pop'); pop.setAttribute('role', 'listbox'); pop.setAttribute('data-qm', 'repair-item-list'); pop.hidden = true; combo.appendChild(pop);
      l.qty = QM.input('number', String((v && v.quantity) || 1)); l.qty.min = 1; l.qty.step = 1; l.qty.setAttribute('data-qm', 'repair-qty');
      l.amount = QM.input('number', v ? String(v.unitPrice) : '', '0.00'); l.amount.min = 0; l.amount.step = '0.01'; l.amount.setAttribute('data-qm', 'repair-amount');
      l.remove = QM.button('\u2715', function () { lines.splice(lines.indexOf(l), 1); l.row.remove(); recalc(); }, 'secondary small'); l.remove.setAttribute('aria-label', 'Remove this item');
      var qf = QM.field('Qty', l.qty); var af = QM.field('Amount (' + CUR + ')', l.amount); af.classList.add('ks-price'); l.label = af.querySelector('label');
      l.row.appendChild(QM.field('Item', combo)); l.row.appendChild(qf); l.row.appendChild(af); l.row.appendChild(l.remove);
      function show() {
        // A service has no quantity.
        qf.style.visibility = l.item && l.item.type !== 'PART' ? 'hidden' : '';
        l.amount.readOnly = !!(l.item && l.item.fixed); l.amount.title = l.amount.readOnly ? 'The price is set by the price list' : '';
        recalc();
      }
      l.pick = function (it, amount) {
        l.item = it; l.name.value = it.name; close(); QM.clear(msg);
        l.amount.value = it.fixed ? String(it.price) : amount !== undefined ? String(amount) : it.price ? String(it.price) : '';
        show();
      };
      var shown = [], at = -1;
      function close() { pop.hidden = true; at = -1; l.name.setAttribute('aria-expanded', 'false'); }
      function mark() { Array.prototype.forEach.call(pop.children, function (c, n) { c.classList.toggle('on', n === at); }); var c = pop.children[at]; if (c && c.scrollIntoView) c.scrollIntoView({ block: 'nearest' }); }
      function open() {
        var words = l.item ? [] : l.name.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        shown = items.filter(function (i) { var hay = (i.name + ' ' + i.sku + ' ' + i.group).toLowerCase(); return words.every(function (w) { return hay.indexOf(w) > -1; }); }).slice(0, 80);
        QM.clear(pop); at = -1;
        shown.forEach(function (i) {
          var d = el('div', 'ks-opt'); d.setAttribute('role', 'option'); d.setAttribute('data-qm', 'repair-item-option');
          d.appendChild(el('b', null, i.name)); if (i.sku) d.appendChild(document.createTextNode(' \u00b7 ' + i.sku));
          d.appendChild(el('div', 'soft', i.type === 'SERVICE' ? 'Service \u00b7 no quantity \u00b7 enter the amount' : i.type === 'REPAIR' ? i.group + ' \u00b7 ' + money(i.price) : i.group + ' \u00b7 ' + money(i.price) + ' \u00b7 ' + i.quantity + ' in store'));
          d.onmousedown = function (e) { e.preventDefault(); l.pick(i); (l.amount.readOnly ? dx : l.amount).focus(); };
          pop.appendChild(d);
        });
        if (!shown.length) pop.appendChild(el('div', 'ks-opt soft', 'Not in the item list. Choose "Service", or ask the stock manager to add the item.'));
        pop.hidden = false; l.name.setAttribute('aria-expanded', 'true');
      }
      // Typing over a chosen item lets go of it: only an item of the list can be saved.
      l.name.oninput = function () { l.item = null; show(); open(); };
      l.name.onfocus = open; l.name.onclick = function () { if (pop.hidden) open(); };
      l.name.onblur = function () { setTimeout(close, 150); };
      l.name.onkeydown = function (e) {
        if (e.key === 'Escape') { close(); return; }
        if (pop.hidden) { if (e.key === 'ArrowDown') open(); return; }
        if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(shown.length - 1, at + 1); mark(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); mark(); }
        else if (e.key === 'Enter') { e.preventDefault(); var it = shown[at >= 0 ? at : shown.length === 1 ? 0 : -1]; if (it) { l.pick(it); l.amount.focus(); } }
      };
      l.qty.oninput = recalc; l.amount.oninput = recalc;
      lines.push(l); box.appendChild(l.row); recalc();
      return l.name;
    }

    var msg = el('div', 'kq-msg'); card.appendChild(msg);
    var a = el('div', 'kq-actions');
    var save = QM.button('Save diagnosis and price', function () {
      if (dx.value.trim().length < 3) { Q.message(msg, 'Write the diagnosis.'); dx.focus(); return; }
      var bad = lines.filter(function (l) { return !l.item; })[0];
      if (bad) { Q.message(msg, 'Choose the item from the list. For a service or a diagnosis only, choose "Service".'); bad.name.focus(); return; }
      bad = lines.filter(function (l) { return l.amount.value.trim() === '' || !(Number(l.amount.value) >= 0); })[0];
      if (bad) { Q.message(msg, 'Enter the amount for "' + bad.item.name + '".'); bad.amount.focus(); return; }
      save.disabled = true;
      QM.call('kiosk.diagnoseOrder', { orderId: o.orderId, diagnosis: dx.value, remark: rm.value.trim(), lines: lines.map(function (l) {
        var x = l.item.stockItemId ? { stockItemId: l.item.stockItemId } : { itemId: l.item.itemId };
        x.amount = l.amount.value; if (l.item.type === 'PART') x.quantity = l.qty.value; return x;
      }) }).then(function (res) {
        save.disabled = false;
        if (!res || !res.ok) { Q.message(msg, (res && res.message) || 'Not saved.'); return; }
        QM.toast(res.message, 'ok'); renderOrder(res.order); printOrder(res.order);
      });
    });
    save.setAttribute('data-qm', 'repair-save-diagnosis'); a.appendChild(save); card.appendChild(a);
    save.disabled = true; add.disabled = true; total.textContent = 'Loading the items\u2026';
    QM.call('kiosk.repairItems', {}).then(function (res) {
      if (!res || !res.ok) { QM.report(res); total.textContent = ''; return; }
      items = res.items || []; save.disabled = false; add.disabled = false;
      (o.lines || []).forEach(function (v) {
        addLine(v); var l = lines[lines.length - 1];
        var it = items.filter(function (i) { return v.itemId ? i.itemId === v.itemId : v.stockItemId && i.stockItemId === v.stockItemId; })[0];
        if (it) l.pick(it, v.unitPrice);
      });
      if (!lines.length) addLine();
    });
  }

  // Under the item and the amount: a note for Qatar Mobile only. No print reads it.
  function remarkField(card, value, tag) {
    var t = ta(value, 'For staff only'); t.style.minHeight = '60px'; t.maxLength = 1000; t.setAttribute('data-qm', tag);
    card.appendChild(QM.field('Remark (internal, not printed)', t)); return t;
  }

  /* ================================================================ Screen protection */
  function protection() {
    var m = Q.screen('Screen protection', 'Products from this branch\u2019s store. The customer pays at the Carrefour POS.', back('Home', Q.home));
    var bar = el('div', 'kq-actions'); bar.style.marginTop = '0';
    var nb = QM.button('New sale', function () { Q.customerStep(newSale, 'Screen protection'); }); nb.setAttribute('data-qm', 'protection-new');
    bar.appendChild(nb); m.appendChild(bar);
    var card = el('div', 'kq-card'); m.appendChild(card);
    listOrders(card, 'SCREEN_PROTECTION');
  }

  var catalog = null;
  function loadCatalog() {
    if (catalog) return Promise.resolve(catalog);
    return QM.call('public.catalogTree', {}).then(function (r) { if (r && r.ok) catalog = r; return catalog || { brands: [], products: [] }; });
  }

  // 1. the product  2. the customer's device (catalogue, or typed)  3. the IMEI → the plan  → the payment slip.
  function newSale(c) {
    var m = Q.screen('Screen protection · ' + c.name, c.phone, back('Screen protection', protection));
    var card = el('div', 'kq-card'); m.appendChild(card);
    var st = { stockItemId: '', productId: '', plan: null, replacement: false, items: [] };

    card.appendChild(el('h3', null, '1 · The product'));
    // A drop-down: the protection products of the store can be many (owner request 2026-12-19).
    var prodSel = QM.select([{ value: '', label: 'Loading the products…' }], ''); prodSel.setAttribute('data-qm', 'protection-product');
    var prodBox = el('div'); prodBox.appendChild(QM.field('Protection product', prodSel)); card.appendChild(prodBox);

    card.appendChild(el('h3', null, '2 · The customer\u2019s device'));
    var devBox = el('div'); card.appendChild(devBox);
    // The model field pops up the matching models of the catalogue while typing (Shabeer's request 2026-12-22). A new model is
    // simply typed: under its brand, or under "Other" with the brand's name when the brand is not in the list (owner request 2027-01-02).
    var OTHER = '__other';
    var brandSel = QM.select([{ value: '', label: 'Loading the catalogue…' }], ''); brandSel.setAttribute('data-qm', 'protection-brand');
    var search = QM.input('search', '', 'Type the model, e.g. S24 Ultra'); search.setAttribute('data-qm', 'protection-model-search'); search.maxLength = 100;
    search.setAttribute('autocomplete', 'off'); search.setAttribute('role', 'combobox'); search.setAttribute('aria-expanded', 'false');
    var combo = el('div', 'ks-combo'); combo.appendChild(search);
    var pop = el('div', 'ks-pop'); pop.setAttribute('role', 'listbox'); pop.setAttribute('data-qm', 'protection-model-list'); pop.hidden = true; combo.appendChild(pop);
    var row = el('div', 'kq-row'); row.appendChild(QM.field('Brand', brandSel)); row.appendChild(QM.field('Model', combo)); devBox.appendChild(row);
    var otherIn = QM.input('text', '', 'e.g. Nothing, Tecno, Infinix'); otherIn.setAttribute('data-qm', 'protection-other-brand'); otherIn.maxLength = 50;
    var otherField = QM.field('Brand name', otherIn); otherField.style.display = 'none'; row.insertBefore(otherField, row.lastChild);
    var chosen = el('div', 'ks-chosen'); chosen.hidden = true; chosen.style.marginTop = '8px'; chosen.setAttribute('data-qm', 'protection-chosen'); devBox.appendChild(chosen);
    var brandNames = {};
    /** What the staff typed, with its brand in front once: "Samsung" + "Galaxy S27". Empty until both are known. */
    function typedDevice() {
      var b = (brandSel.value === OTHER ? otherIn.value : brandNames[brandSel.value] || '').trim(); var t = search.value.trim();
      if (b.length < 2 || !t) return '';
      return (t + ' ').toLowerCase().indexOf(b.toLowerCase() + ' ') === 0 ? t : b + ' ' + t;
    }
    function showDevice(listed) {
      var d = listed || typedDevice(); QM.clear(chosen); if (d) QM.clear(msg); chosen.hidden = !d;
      if (d) chosen.appendChild(el('b', null, '\u2713 ' + d + (listed ? '' : ' (typed by hand)')));
    }

    card.appendChild(el('h3', null, '3 · IMEI'));
    var imei = QM.input('text', '', '15 digits (dial *#06#) or the serial number'); imei.setAttribute('data-qm', 'protection-imei'); imei.setAttribute('inputmode', 'numeric');
    var imeiField = QM.field('IMEI or serial number', imei, 'Choose the product to see its replacement plan.'); card.appendChild(imeiField);
    var imeiHint = imeiField.querySelector('.hint, small, .field-hint');
    // Scan the IMEI with the camera, or with a USB / Bluetooth scanner that types it (owner request 2026-12-19).
    if (window.QMImei && QMImei.attach) QMImei.attach(imei);
    var planBox = el('div'); card.appendChild(planBox);
    var total = el('div', 'ks-total'); card.appendChild(total);
    var rm = remarkField(card, '', 'protection-remark');
    var msg = el('div', 'kq-msg'); card.appendChild(msg);

    function item() { return st.items.filter(function (i) { return i.stockItemId === st.stockItemId; })[0]; }
    function recalc() {
      var it = item();
      if (!it) { total.textContent = ''; return; }
      var price = st.replacement && st.plan ? st.plan.price : it.sellPrice;
      total.textContent = 'To pay at the Carrefour POS: ' + money(price) + (st.replacement ? ' (replacement under the plan)' : '');
    }
    function drawPlan() {
      QM.clear(planBox);
      if (!st.plan) { st.replacement = false; recalc(); return; }
      var p = st.plan;
      var box = el('div', 'notice ok'); box.setAttribute('data-qm', 'protection-plan');
      box.appendChild(el('b', null, 'Protection plan found for this IMEI'));
      box.appendChild(el('div', null, p.left + ' of ' + p.allowed + ' replacements left (' + p.used + ' used) · valid until ' + p.expires + (p.device ? ' · ' + p.device : '')));
      var lab = el('label'); lab.style.display = 'flex'; lab.style.gap = '8px'; lab.style.marginTop = '8px'; lab.style.alignItems = 'center';
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = st.replacement; cb.setAttribute('data-qm', 'protection-replacement');
      cb.onchange = function () { st.replacement = cb.checked; recalc(); };
      lab.appendChild(cb); lab.appendChild(el('span', null, 'Apply the plan: replacement at ' + money(p.price) + ' instead of the full price'));
      box.appendChild(lab); planBox.appendChild(box); recalc();
    }
    // The discount appears only when the IMEI matches the customer's plan.
    var timer = null;
    imei.oninput = function () {
      clearTimeout(timer); st.plan = null; drawPlan();
      var v = imei.value.trim(); if (v.length < 6) return;
      timer = setTimeout(function () {
        QM.call('kiosk.protectionQuote', { customerId: c.customerId, imei: v }).then(function (r) {
          if (r && r.ok && imei.value.trim() === v) { st.plan = r.plan; drawPlan(); }
        });
      }, 350);
    };

    QM.call('kiosk.protectionQuote', { customerId: c.customerId }).then(function (res) {
      if (!QM.report(res)) return;
      st.items = res.items || [];
      if (!st.items.length) { prodBox.appendChild(el('p', 'soft', 'No protection products in this branch\u2019s store. The stock manager adds them.')); return; }
      QM.clear(prodSel);
      prodSel.appendChild(new Option('Choose the product', ''));
      st.items.forEach(function (i) {
        var o = new Option(i.name + ' \u2014 ' + money(i.sellPrice) + (i.replacementPrice == null ? ' \u00b7 no warranty' : ' \u00b7 replacement ' + money(i.replacementPrice)) + (i.quantity > 0 ? ' \u00b7 ' + i.quantity + ' in store' : ' \u00b7 out of stock'), i.stockItemId);
        if (i.quantity < 1) o.disabled = true;
        prodSel.appendChild(o);
      });
      prodSel.onchange = function () {
        st.stockItemId = prodSel.value; var it = item();
        if (imeiHint) imeiHint.textContent = !it ? 'Choose the product to see its replacement plan.' : it.replacementPrice == null
          ? 'No warranty: this product has no replacement plan.' : 'The plan gives this device 3 replacements within 12 months at ' + money(it.replacementPrice) + ' each.';
        if (it && it.replacementPrice == null && st.replacement) { st.replacement = false; drawPlan(); }
        recalc();
      };
    });
    loadCatalog().then(function (cat) {
      var brands = (cat.brands || []).filter(function (b) { return (cat.products || []).some(function (p) { return p.brandId === b.brandId; }); });
      var bn = {}; (cat.brands || []).forEach(function (b) { bn[b.brandId] = b.name; });
      brandNames = bn;
      QM.clear(brandSel);
      brandSel.appendChild(new Option('All brands', ''));
      brands.forEach(function (b) { brandSel.appendChild(new Option(b.name, b.brandId)); });
      brandSel.appendChild(new Option('Other (not in the list)', OTHER));
      var active = -1, shown = [];
      function label(p) { return bn[p.brandId] + ' ' + p.model; }
      function pick(p) {
        st.productId = p.productId; search.value = label(p); close();
        showDevice(label(p));
      }
      function close() { pop.hidden = true; search.setAttribute('aria-expanded', 'false'); active = -1; }
      function open() {
        if (brandSel.value === OTHER) { close(); return; }  // nothing to choose from: the model is typed
        var q = search.value.trim().toLowerCase();
        var words = q.split(/\s+/).filter(Boolean);
        shown = (cat.products || []).filter(function (p) {
          if (brandSel.value && p.brandId !== brandSel.value) return false;
          var hay = (label(p) + ' ' + (p.keywords || '')).toLowerCase();
          return words.every(function (w) { return hay.indexOf(w) > -1; });
        }).slice(0, brandSel.value || q ? 60 : 0);
        QM.clear(pop);
        shown.forEach(function (p, i) {
          var o = el('div', 'ks-opt'); o.setAttribute('role', 'option'); o.setAttribute('data-qm', 'protection-model-option');
          o.appendChild(el('span', 'soft', bn[p.brandId] + ' ')); o.appendChild(document.createTextNode(p.model));
          o.onmousedown = function (e) { e.preventDefault(); pick(p); };
          pop.appendChild(o);
        });
        if (!shown.length && (q || brandSel.value)) pop.appendChild(el('div', 'ks-opt soft', 'No model found.'));
        var typed = search.value.trim();
        var man = el('div', 'ks-opt ks-man'); man.setAttribute('role', 'option'); man.setAttribute('data-qm', 'protection-manual-option');
        man.textContent = typed ? '+ Not in the list \u2014 use \u201c' + typed + '\u201d' : brandSel.value ? '+ Not in the list \u2014 type the new model above' : '+ Not in the list \u2014 choose Other';
        man.onmousedown = function (e) {
          e.preventDefault(); close();
          if (!brandSel.value) { brandSel.value = OTHER; brandChanged(typed); } else if (typed) showDevice(); else search.focus();
        };
        pop.appendChild(man);
        pop.hidden = false; search.setAttribute('aria-expanded', 'true');
      }
      function mark() { Array.prototype.forEach.call(pop.children, function (c, i) { c.classList.toggle('on', i === active); }); var c = pop.children[active]; if (c && c.scrollIntoView) c.scrollIntoView({ block: 'nearest' }); }
      search.oninput = function () { st.productId = ''; showDevice(); open(); };
      otherIn.oninput = function () { showDevice(); };
      search.onfocus = open;
      search.onblur = function () { setTimeout(close, 150); };
      search.onkeydown = function (e) {
        if (pop.hidden && (e.key === 'ArrowDown' || e.key === 'Enter')) { open(); }
        var n = pop.children.length;
        if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(n - 1, active + 1); mark(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); mark(); }
        else if (e.key === 'Enter') { e.preventDefault(); var t = pop.children[active >= 0 ? active : (shown.length === 1 ? 0 : shown.length ? -1 : n - 1)]; if (t && t.onmousedown) t.onmousedown({ preventDefault: function () {} }); }
        else if (e.key === 'Escape') close();
      };
      function brandChanged(model) {
        var other = brandSel.value === OTHER;
        st.productId = ''; search.value = model || ''; otherField.style.display = other ? '' : 'none'; if (!other) otherIn.value = '';
        search.placeholder = other ? 'Type the model, e.g. Phone 3' : 'Type the model, e.g. S24 Ultra';
        showDevice(); (other ? otherIn : search).focus();
      }
      brandSel.onchange = function () { brandChanged(''); };
    });

    var a = el('div', 'kq-actions');
    var go = QM.button('Print the payment slip', function () {
      if (!st.stockItemId) { Q.message(msg, 'Choose the protection product.'); return; }
      var device = '';
      if (!st.productId) {
        var typed = search.value.trim();
        if (!brandSel.value) { Q.message(msg, typed ? 'Choose the model from the list. If it is not there, choose its brand, or Other.' : 'Choose the brand and the model of the customer\u2019s device.'); (typed ? brandSel : search).focus(); return; }
        if (brandSel.value === OTHER && otherIn.value.trim().length < 2) { Q.message(msg, 'Enter the brand name.'); otherIn.focus(); return; }
        if (!typed) { Q.message(msg, 'Enter the model of the customer\u2019s device.'); search.focus(); return; }
        device = typedDevice();
      }
      if (!imei.value.trim()) { Q.message(msg, 'Enter the IMEI of the customer\u2019s device (dial *#06#).'); imei.focus(); return; }
      go.disabled = true;
      QM.call('kiosk.createOrder', { service: 'SCREEN_PROTECTION', customerId: c.customerId, stockItemId: st.stockItemId,
        productId: st.productId, device: device, imei: imei.value.trim(), replacement: !!(st.replacement && st.plan), remark: rm.value.trim(),
        idempotencyKey: Q.key() }).then(function (res) {
        go.disabled = false;
        if (!res || !res.ok) { Q.message(msg, (res && res.message) || 'The order could not be opened.'); return; }
        QM.toast(res.message, 'ok'); renderOrder(res.order); printOrder(res.order);
      });
    });
    go.setAttribute('data-qm', 'protection-complete'); a.appendChild(go); card.appendChild(a);
  }

  /* ================================================================ Store (read only) */
  // The kiosk sees its store; only the stock manager buys, moves, counts and hands over (owner decision 2026-12-19).
  function store(section) {
    section = section || 'RECEIVED_DEVICES';
    var m = Q.screen('Store', 'This branch\u2019s store. Stock is managed by the stock manager; the counter sells from it.', back('Home', Q.home));
    var tabs = el('div', 'ks-tabs'); m.appendChild(tabs);
    var card = el('div', 'kq-card'); m.appendChild(card);
    card.appendChild(QM.loadingBlock());
    QM.call('kiosk.stock', { section: section }).then(function (res) {
      QM.clear(card);
      if (!QM.report(res)) return;
      var secs = [['RECEIVED_DEVICES', 'Received devices']].concat((res.sections || []).map(function (x) { return [x.sectionId, x.name]; }));
      tabs.style.gridTemplateColumns = 'repeat(' + Math.min(secs.length, 4) + ',minmax(0,1fr))';
      secs.forEach(function (x) {
        var b = QM.button(x[1], function () { store(x[0]); }, 'secondary' + (x[0] === section ? ' on' : ''));
        b.setAttribute('data-qm', 'store-' + x[0].toLowerCase()); tabs.appendChild(b);
      });
      var sc = el('div', 'kq-scroll');
      if (section === 'RECEIVED_DEVICES') {
        if (!res.devices.length) { card.appendChild(el('p', 'soft', 'No devices in the store. Devices handed over to Qatar Mobile leave the store.')); return; }
        card.appendChild(sc);
        sc.appendChild(QM.table([
          { key: 'tradeInId', label: 'Trade-in' }, { key: 'receivedAt', label: 'Received' }, { key: 'device', label: 'Device' },
          { key: 'imei', label: 'IMEI' }, { key: 'statusLabel', label: 'Status' }, { key: 'value', label: 'Value', render: function (d) { return money(d.value); } }
        ], res.devices));
        return;
      }
      var bar = el('div', 'kq-actions'); bar.style.margin = '0 0 12px';
      var mv = QM.button('Movements', function () { moves(section); }, 'secondary'); mv.setAttribute('data-qm', 'store-moves'); bar.appendChild(mv);
      card.appendChild(bar);
      if (!res.items.length) { card.appendChild(el('p', 'soft', 'Nothing in this section yet.')); return; }
      card.appendChild(sc);
      sc.appendChild(QM.table([
        { key: 'name', label: 'Item' }, { key: 'brand', label: 'Brand', render: function (i) { return [i.brand, i.model].filter(Boolean).join(' · ') || '—'; } },
        { key: 'sku', label: 'Barcode' },
        { key: 'quantity', label: 'In store', render: function (i) { return el('span', i.low ? 'ks-low' : null, String(i.quantity) + (i.low ? ' · low' : '')); } },
        { key: 'sellPrice', label: 'Price', render: function (i) { return money(i.sellPrice); } }
      ], res.items));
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
        { key: 'quantityAfter', label: 'After' }, { key: 'reason', label: 'Why' }, { key: 'ref', label: 'Reference' }, { key: 'note', label: 'Note' }, { key: 'by', label: 'By' }
      ], res.moves));
    });
  }

  /* ================================================================ Services & prices (configurable) */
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
    body.appendChild(QM.field('Warranty', warranty)); body.appendChild(QM.field('Takes from the store', stockSel, 'Each one sold takes one of this item out of the branch\u2019s store.'));
    var scope = null;
    if (branches) {
      scope = QM.select([{ value: '', label: 'Every branch' }].concat(branches.map(function (b) { return { value: b.branchId, label: b.name }; })), i ? i.branchId : '');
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
      { key: 'stockName', label: 'Store item' }, { key: 'scope', label: 'Applies to', render: function (i) { return i.scope === 'ALL' ? 'Every branch' : (i.branchName || 'This branch'); } },
      { key: 'active', label: 'Status', render: function (i) { return i.active ? 'Offered' : 'Not offered'; } },
      { key: 'x', label: '', render: function (i) { return onEdit(i) || ''; } }
    ], items);
  }

  function catalogue() {
    var m = Q.screen('Services & prices', 'What this branch offers. Items set by Qatar Mobile for every branch are shown; you change this branch\u2019s own.', back('Home', Q.home));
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

  window.QMKioskServices = { openOrder: openOrder, repairs: repairs, protection: protection, store: store, catalogue: catalogue, printOrder: printOrder, showPrint: showPrint, qr: orderQr, esc: esc };

  /* ================================================================ platform admin: Admin › Kiosk services */
  if (typeof window.buildFrame === 'function') {
    var frame = window.buildFrame;
    window.buildFrame = function (config) {
      var r = QM.state && QM.state.me && QM.state.me.role;
      if (config && config.nav && (r === 'SUPER_ADMIN' || r === 'QM_ADMIN') && config.nav.some(function (n) { return n.page === 'a-home'; }) &&
          !config.nav.some(function (n) { return n.page === 'a-kiosk'; })) {
        var nav = config.nav.slice(); var at = -1;
        nav.forEach(function (n, i) { if (n.page === 'a-commission') at = i; });
        nav.splice(at > -1 ? at + 1 : nav.length, 0, { page: 'a-kiosk', label: 'Branch services', icon: '⚙' });
        var c = {}; for (var k in config) if (Object.prototype.hasOwnProperty.call(config, k)) c[k] = config[k];
        c.nav = nav; config = c;
      }
      return frame.call(this, config);
    };
  }
  QM.route('a-kiosk', function () {
    var wrap = el('div');
    wrap.appendChild(el('p', 'soft', 'The branches\u2019 repairs, screen-protection products and store items. An item for "Every branch" is offered at all branches; a store manager adds their branch\u2019s items.'));
    var bar = el('div', 'kq-actions'); wrap.appendChild(bar);
    var h1 = el('h3', null, 'Services & prices'); wrap.appendChild(h1);
    var t1 = el('div'); wrap.appendChild(t1);
    wrap.appendChild(el('p', 'soft', 'Store items, purchases, transfers, counts and handovers are in Stock.'));
    function load() {
      QM.clear(t1); QM.clear(bar);
      Promise.all([QM.call('admin.kioskServiceItems', {}), QM.call('admin.kioskStockItems', {})]).then(function (rs) {
        if (!QM.report(rs[0]) || !QM.report(rs[1])) return;
        var branches = rs[0].branches || []; var stockItems = rs[1].items || [];
        bar.appendChild(QM.button('New service item', function () { editItem(null, 'admin.saveKioskServiceItem', load, stockItems, branches); }));
        t1.appendChild(rs[0].items.length ? itemsTable(rs[0].items, function (i) {
          return QM.button('Edit', function () { editItem(i, 'admin.saveKioskServiceItem', load, stockItems, branches); }, 'secondary small');
        }) : el('p', 'soft', 'No items yet.'));
      });
    }
    load();
    return wrap;
  });
})();
