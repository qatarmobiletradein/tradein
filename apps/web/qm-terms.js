/*
 * qm-terms.js — the trade-in terms and conditions (owner request 2026-12-14).
 *
 * One text for the whole front end: the sign-up step and the "Accept this offer?" step show it and ask the
 * customer to accept it (the API records the acceptance with TERMS_VERSION), and the trade-in order, the
 * technical evaluation report and every receipt (A4 and 80 mm thermal) print it.
 *
 * VERSION must equal TERMS_VERSION in packages/domain/src/constants.ts. Change both together.
 * DRAFT for the owner's legal review.
 */
(function () {
  'use strict';
  var EN = [
    'The customer confirms that they are the legal owner of the device, or are authorised by the owner, and that the device is not stolen, lost, under finance or subject to any claim.',
    'The online estimate is indicative only. The final trade-in value is set after the technical inspection and Qatar Mobile’s approval, and may differ from the estimate.',
    'Before handover the customer must sign out of iCloud / Google, turn off Find My and remove every password and activation lock. A locked device cannot be accepted.',
    'The customer is responsible for backing up and erasing their personal data. Qatar Mobile and its partners erase devices they receive but are not responsible for data left on them.',
    'Once the offer is accepted and the device is handed over, ownership passes to Qatar Mobile. The trade-in cannot then be cancelled and the device cannot be returned.',
    'The trade-in value is paid only by the method the customer chose (Qatar Mobile voucher, Carrefour MY CLUB credit, partner voucher or cash). It cannot be changed to another method, and vouchers and credits cannot be exchanged for cash.',
    'Value paid by a partner (for example Carrefour MY CLUB credit) is issued by that partner in its own systems and is subject to the partner’s own terms.',
    'The customer confirms receipt of the value in the Qatar Mobile Trade-In app. A value not received must be reported within 7 days of issue.',
    'A valid Qatar ID or passport and the registered mobile number may be required at handover. Personal information is used to process the trade-in and to meet legal obligations.',
    'Qatar Mobile may refuse any trade-in and may report a device suspected to be stolen to the authorities. These terms are governed by the laws of the State of Qatar.'
  ];
  var AR = [
    'يقرّ العميل بأنه المالك القانوني للجهاز أو مفوَّض من مالكه، وأن الجهاز ليس مسروقًا أو مفقودًا أو مرهونًا بتمويل أو محل أي مطالبة.',
    'التقدير الإلكتروني استرشادي فقط، وتُحدَّد قيمة الاستبدال النهائية بعد الفحص الفني واعتماد قطر موبايل، وقد تختلف عن التقدير.',
    'يجب على العميل قبل التسليم تسجيل الخروج من iCloud / Google وإيقاف خاصية "تحديد الموقع" وإزالة كل كلمات المرور وأقفال التفعيل، ولا يُقبل الجهاز المقفل.',
    'العميل مسؤول عن نسخ بياناته الشخصية احتياطيًا ومسحها، وتقوم قطر موبايل وشركاؤها بمسح الأجهزة المستلمة دون تحمّل المسؤولية عن أي بيانات متبقية عليها.',
    'بعد قبول العرض وتسليم الجهاز تنتقل ملكيته إلى قطر موبايل، ولا يمكن بعدها إلغاء عملية الاستبدال أو استرجاع الجهاز.',
    'تُصرف قيمة الاستبدال فقط بالطريقة التي اختارها العميل (قسيمة قطر موبايل، أو رصيد كارفور ماي كلوب، أو قسيمة الشريك، أو نقدًا)، ولا يمكن تغييرها إلى طريقة أخرى، ولا تُستبدل القسائم أو الأرصدة نقدًا.',
    'القيمة التي يصرفها الشريك (مثل رصيد كارفور ماي كلوب) يُصدرها الشريك في أنظمته وتخضع لشروطه الخاصة.',
    'يؤكد العميل استلام القيمة من خلال تطبيق قطر موبايل للاستبدال، ويجب الإبلاغ عن عدم الاستلام خلال 7 أيام من الإصدار.',
    'قد يُطلب عند التسليم إبراز البطاقة الشخصية القطرية أو جواز السفر ورقم الجوال المسجل، وتُستخدم البيانات الشخصية لتنفيذ عملية الاستبدال والوفاء بالالتزامات القانونية.',
    'يحق لقطر موبايل رفض أي عملية استبدال وإبلاغ الجهات المختصة عن أي جهاز يُشتبه في أنه مسروق، وتخضع هذه الشروط لقوانين دولة قطر.'
  ];

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  /** The terms as an HTML block (documents): English list, then the Arabic list. */
  function html(opts) {
    opts = opts || {};
    var cls = opts.cls || 'qm-terms';
    return '<div class="' + cls + '">' +
      '<div class="' + cls + '-t">' + esc(opts.title || 'Terms and conditions') + ' <span dir="rtl" lang="ar">· الشروط والأحكام</span></div>' +
      '<ol>' + EN.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ol>' +
      '<ol dir="rtl" lang="ar">' + AR.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ol>' +
      (opts.accepted ? '<div class="' + cls + '-a">' + esc(opts.accepted) + '</div>' : '') +
      '</div>';
  }

  var css = document.createElement('style');
  css.textContent =
    '.qm-terms-box{max-height:46vh;overflow:auto;border:1px solid var(--line,#E2E8F0);border-radius:10px;padding:.6rem .8rem;font-size:.86rem;line-height:1.5;background:var(--surface,#fff)}' +
    '.qm-terms-box ol{margin:.2rem 0 .6rem;padding-inline-start:1.2rem}.qm-terms-box li{margin-bottom:.3rem}.qm-terms-box .qm-terms-t{font-weight:700;margin-bottom:.3rem}' +
    '.qm-terms-check{display:flex;gap:.55rem;align-items:flex-start;margin:.7rem 0;font-size:.92rem;line-height:1.4;cursor:pointer}' +
    '.qm-terms-check input{margin-top:.2rem;width:18px;height:18px;flex:0 0 auto}.qm-terms-check a{text-decoration:underline}';
  (document.head || document.documentElement).appendChild(css);

  /** Read-only view of the terms in the 3.1 modal. */
  function show() {
    var box = document.createElement('div');
    box.className = 'qm-terms-box';
    box.innerHTML = html({ cls: 'qm-terms' });
    if (window.QM && typeof QM.modal === 'function') return QM.modal({ title: 'Terms and conditions', body: box, confirmLabel: 'Close', hideCancel: true });
    return Promise.resolve(null);
  }

  /** "I have read and accept the terms and conditions" with a link that opens them. Returns { el, input }. */
  function checkbox(label) {
    var wrap = document.createElement('label');
    wrap.className = 'qm-terms-check';
    var input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('data-qm', 'terms-accept');
    var text = document.createElement('span');
    text.appendChild(document.createTextNode(label || 'I have read and accept the '));
    var a = document.createElement('a');
    a.href = '#'; a.textContent = 'terms and conditions';
    a.setAttribute('data-qm', 'terms-view');
    a.onclick = function (e) { e.preventDefault(); e.stopPropagation(); show(); };
    text.appendChild(a);
    text.appendChild(document.createTextNode('. '));
    var ar = document.createElement('span');
    ar.setAttribute('dir', 'rtl'); ar.setAttribute('lang', 'ar');
    ar.textContent = 'أوافق على الشروط والأحكام.';
    text.appendChild(ar);
    wrap.appendChild(input); wrap.appendChild(text);
    return { el: wrap, input: input };
  }

  window.QM_TERMS = { version: '2026-12-14', en: EN, ar: AR, html: html, show: show, checkbox: checkbox };
})();
