/*
 * qm-customer-signin.js — customers sign in with a password, and NO code is ever sent (owner decision 2026-12-14).
 *
 *   Sign in          mobile number + password, or (separate field) the optional email + password.
 *   Create account   name, mobile number (required), email (optional), password, terms → the account is
 *                    created at once and the customer is signed in. No SMS, no email code.
 *   Forgot password  Qatar Mobile sets a new one (Admin › Customers › Set password).
 *
 * The 3.1 Auth.html stays byte-for-byte unchanged (LEGACY_SOURCES.sha256): this file is injected after
 * qm-staff-signin.js and replaces Auth.html's renderPhoneStep and renderRegister.
 *
 * Active only when the build says customers sign in by password (QM_CUSTOMER_SIGN_IN, default password).
 */
(function () {
  'use strict';
  var cfg = window.QM_TRANSPORT || {};
  if (cfg.mode !== 'railway' || cfg.customerSignIn !== 'password') return;
  if (typeof window.renderPhoneStep !== 'function') return;

  var MIN = 8;
  var PASSWORD_HINT = 'At least ' + MIN + ' characters, with letters and at least one number.';

  var style = document.createElement('style');
  style.textContent = 'input[type=password]{width:100%;min-height:44px;padding:.55rem .7rem;border:1px solid var(--line);' +
    'border-radius:var(--radius);font-size:16px;font-family:inherit;color:var(--ink);background:var(--surface);}' +
    '.qm-pw{position:relative}.qm-pw input{padding-right:3.6rem}.qm-pw button{position:absolute;right:.35rem;top:50%;transform:translateY(-50%);' +
    'border:0;background:none;color:var(--accent-ink,#0E7C93);font:inherit;font-size:.82rem;cursor:pointer;padding:.3rem .4rem}';
  document.head.appendChild(style);

  function linkRow(label, onClick, dq) {
    var row = QM.el('div', 'center mt small');
    var a = QM.el('a', null, label);
    a.href = '#';
    if (dq) a.setAttribute('data-qm', dq);
    a.onclick = function (e) { e.preventDefault(); onClick(); };
    row.appendChild(a);
    return row;
  }
  function passwordField(autocomplete, dq) {
    var i = QM.input('password', '', '');
    i.setAttribute('autocomplete', autocomplete);
    i.maxLength = 128;
    if (dq) i.setAttribute('data-qm', dq);
    var wrap = QM.el('div', 'qm-pw');
    var eye = QM.el('button', null, 'Show');
    eye.type = 'button';
    eye.onclick = function () { var show = i.type === 'password'; i.type = show ? 'text' : 'password'; eye.textContent = show ? 'Hide' : 'Show'; };
    wrap.appendChild(i); wrap.appendChild(eye);
    return { input: i, el: wrap };
  }
  function busy(btn, on, idle, working) { btn.disabled = !!on; btn.textContent = on ? working : idle; }
  function staffFooter(show) {
    var f = document.querySelector('#root .auth-card .qm-staff-entry');
    if (f) f.style.display = show ? '' : 'none';
  }
  function enterPortal(res, msg) {
    QM.setToken(res.token);
    QM.call('me.context', {}).then(function (me) {
      if (!me.ok) { showMessage(msg, 'Could not load your account.', 'danger'); return; }
      QM.state.me = me;
      QM.renderPortal(me.portal);
    });
  }
  function passwordProblem(pw) {
    if (pw.length < MIN || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Choose a password of at least ' + MIN + ' characters, with letters and at least one number.';
    return '';
  }

  /* ---------------------------------------------------------- sign in */
  window.renderPhoneStep = function (host, preset) {
    QM.clear(host);
    staffFooter(true);
    var msg = QM.el('div');
    host.appendChild(msg);

    // Mobile number and email are two separate fields (owner request 2026-12-14): the mobile field keeps the
    // +974 prefix and digit-only entry of the sign-in screen; the email field is shown on request.
    var useEmail = !!(preset && /@/.test(preset));
    var phoneIn = QM.input('tel', useEmail ? '' : (preset || ''), '3312 3456');
    phoneIn.setAttribute('inputmode', 'numeric');
    phoneIn.setAttribute('autocomplete', 'tel');
    phoneIn.setAttribute('data-qm', 'cust-login-phone');
    var phoneField = QM.field('Mobile number', phoneIn, 'Qatar numbers only.');
    var emailIn = QM.input('email', useEmail ? preset : '', 'name@email.com');
    emailIn.setAttribute('autocomplete', 'email');
    emailIn.setAttribute('autocapitalize', 'none');
    emailIn.setAttribute('spellcheck', 'false');
    emailIn.setAttribute('data-qm', 'cust-login-email');
    var emailField = QM.field('Email', emailIn, 'The email saved on your account.');
    host.appendChild(phoneField);
    host.appendChild(emailField);
    var switchRow = QM.el('div', 'small');
    switchRow.style.margin = '-.35rem 0 1rem';
    var switchLink = QM.el('a', null, '');
    switchLink.href = '#';
    switchLink.setAttribute('data-qm', 'cust-login-switch');
    switchRow.appendChild(switchLink);
    host.appendChild(switchRow);
    function showMode() {
      phoneField.style.display = useEmail ? 'none' : '';
      emailField.style.display = useEmail ? '' : 'none';
      switchLink.textContent = useEmail ? 'Sign in with your mobile number instead' : 'Sign in with your email instead';
    }
    switchLink.onclick = function (e) { e.preventDefault(); useEmail = !useEmail; showMode(); (useEmail ? emailIn : phoneIn).focus(); };
    showMode();
    var who = { get value() { return useEmail ? emailIn.value : phoneIn.value; }, focus: function () { (useEmail ? emailIn : phoneIn).focus(); } };

    var pw = passwordField('current-password', 'cust-login-password');
    host.appendChild(QM.field('Password', pw.el));

    var submit = QM.el('button', 'btn block', 'Sign in');
    submit.setAttribute('data-qm', 'cust-login');
    host.appendChild(submit);

    var forgot = QM.el('div', 'center mt small muted', 'Forgot your password? Contact Qatar Mobile and we will set a new one for you.');
    forgot.setAttribute('data-qm', 'cust-forgot');
    host.appendChild(forgot);

    var alt = QM.el('div', 'center mt small');
    var link = QM.el('a', null, 'Create an account');
    link.href = '#';
    link.setAttribute('data-qm', 'cust-register-open');
    link.onclick = function (e) { e.preventDefault(); buildAuthScreen('register'); };
    alt.appendChild(QM.el('span', 'muted', 'New here? '));
    alt.appendChild(link);
    host.appendChild(alt);

    function go() {
      var id = who.value.trim();
      if (!id) { showMessage(msg, useEmail ? 'Enter your email.' : 'Enter your mobile number.', 'danger'); who.focus(); return; }
      if (!pw.input.value) { showMessage(msg, 'Enter your password.', 'danger'); pw.input.focus(); return; }
      busy(submit, true, 'Sign in', 'Signing in…');
      QM.call('auth.customerLogin', { identifier: id, password: pw.input.value }).then(function (res) {
        busy(submit, false, 'Sign in');
        if (!res.ok) {
          pw.input.value = '';
          if (res.needsRegistration) {
            showMessage(msg, 'We do not have an account for this number yet.', 'warn');
            setTimeout(function () { buildAuthScreen('register'); }, 900);
            return;
          }
          showMessage(msg, res.message, 'danger');
          pw.input.focus();
          return;
        }
        pw.input.value = '';
        enterPortal(res, msg);
      });
    }
    submit.onclick = go;
    pw.input.onkeydown = function (e) { if (e.key === 'Enter') go(); };
    phoneIn.onkeydown = emailIn.onkeydown = function (e) { if (e.key === 'Enter') pw.input.focus(); };
    (preset ? pw.input : who).focus();
  };

  /* ---------------------------------------------------------- registration */
  window.renderRegister = function (host) {
    QM.clear(host);
    var msg = QM.el('div');
    host.appendChild(msg);

    var name = QM.input('text', '', 'Your full name');
    name.setAttribute('autocomplete', 'name');
    name.setAttribute('data-qm', 'reg-name');
    host.appendChild(QM.field('Full name', name));

    var phone = QM.input('tel', '', '3312 3456');
    phone.setAttribute('inputmode', 'numeric');
    phone.setAttribute('autocomplete', 'tel');
    phone.setAttribute('data-qm', 'reg-phone');
    host.appendChild(QM.field('Mobile number', phone, 'Required. Qatar numbers only.'));

    var email = QM.input('email', '', 'you@example.com');
    email.setAttribute('autocomplete', 'email');
    email.setAttribute('data-qm', 'reg-email');
    var emailField = QM.field('Email (optional)', email, 'You can sign in with it instead of your mobile number.');
    host.appendChild(emailField);

    var accountType = 'CUSTOMER';
    var typeWrap = QM.el('div', 'choice-grid');
    [
      { value: 'CUSTOMER', label: 'I want to sell a device', sub: 'Customer account' },
      { value: 'EMPLOYEE', label: 'Staff account', sub: 'Qatar Mobile or partner employee · needs approval' }
    ].forEach(function (opt) {
      var choice = QM.el('button', 'choice' + (opt.value === accountType ? ' selected' : ''));
      choice.type = 'button';
      choice.appendChild(QM.el('div', null, opt.label));
      choice.appendChild(QM.el('div', 'sub', opt.sub));
      choice.onclick = function () {
        accountType = opt.value;
        typeWrap.querySelectorAll('.choice').forEach(function (c) { c.classList.remove('selected'); });
        choice.classList.add('selected');
        var staff = accountType === 'EMPLOYEE';
        staffNote.classList.toggle('hidden', !staff);
        customerOnly.classList.toggle('hidden', staff);
        emailField.querySelector('label') && (emailField.querySelector('label').textContent = staff ? 'Work email' : 'Email (optional)');
      };
      typeWrap.appendChild(choice);
    });
    host.appendChild(QM.field('Account type', typeWrap));

    var staffNote = QM.el('div', 'notice warn hidden');
    staffNote.appendChild(QM.el('strong', null, 'Employee accounts are approved by hand'));
    staffNote.appendChild(document.createTextNode('Your request is created with no permissions. An administrator decides your role and which shop you work at. Staff then sign in with their work email and password.'));
    host.appendChild(staffNote);

    var customerOnly = QM.el('div');
    var pw1 = passwordField('new-password', 'reg-password');
    customerOnly.appendChild(QM.field('Password', pw1.el, PASSWORD_HINT));
    var pw2 = passwordField('new-password', 'reg-password2');
    customerOnly.appendChild(QM.field('Repeat the password', pw2.el));
    var terms = window.QM_TERMS ? QM_TERMS.checkbox() : null;
    if (terms) customerOnly.appendChild(terms.el);
    host.appendChild(customerOnly);

    var submit = QM.el('button', 'btn block', 'Create account');
    submit.setAttribute('data-qm', 'reg-send');
    host.appendChild(submit);
    host.appendChild(linkRow('I already have an account', function () { buildAuthScreen(); }));

    submit.onclick = function () {
      var data = { fullName: name.value.trim(), phone: phone.value.trim(), email: email.value.trim(), accountType: accountType };
      if (data.fullName.length < 3) { showMessage(msg, 'Enter your full name.', 'danger'); return; }
      if (!data.phone) { showMessage(msg, 'Enter your mobile number.', 'danger'); return; }
      if (data.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email)) { showMessage(msg, 'Enter a valid email address, or leave it empty.', 'danger'); return; }
      if (accountType === 'CUSTOMER') {
        var problem = passwordProblem(pw1.input.value);
        if (problem) { showMessage(msg, problem, 'danger'); pw1.input.focus(); return; }
        if (pw1.input.value !== pw2.input.value) { showMessage(msg, 'The two passwords are not the same.', 'danger'); pw2.input.value = ''; pw2.input.focus(); return; }
        if (terms && !terms.input.checked) { showMessage(msg, 'Please read and accept the terms and conditions.', 'danger'); return; }
        data.password = pw1.input.value;
        data.acceptTerms = true;
        data.termsVersion = window.QM_TERMS ? QM_TERMS.version : '';
      }
      if (accountType === 'EMPLOYEE' && !data.email) { showMessage(msg, 'Enter your work email — staff sign in with email and password.', 'danger'); return; }
      busy(submit, true, 'Create account', 'Creating…');
      QM.call('auth.register', data).then(function (res) {
        busy(submit, false, 'Create account');
        if (!res.ok) {
          if (res.needsLogin) {
            showMessage(msg, 'That number already has an account. Sign in instead.', 'warn');
            setTimeout(function () { buildAuthScreen(); }, 1200);
            return;
          }
          showMessage(msg, res.message, 'danger');
          return;
        }
        // No code: the account exists now. An employee request waits for approval; a customer is signed in.
        if (res.pending) { renderPendingScreen(host, res.message); return; }
        enterPortal(res, msg);
      });
    };
    name.focus();
  };
})();
