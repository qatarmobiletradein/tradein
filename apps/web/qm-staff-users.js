/**
 * qm-staff-users.js — Users (owner decision 2026-12-28).
 *
 * Staff are created in one place, by the platform owner, a Qatar Mobile admin, a store manager or the stock manager;
 * there is no admin account per branch. One form gives the name, role, branch, username and password together.
 * Everything here is convenience: the API decides who may create whom, and where (packages/auth/src/authz.ts).
 *
 * Also: the signed-in person's name with their branch, at the top of every workspace.
 */
(function () {
  'use strict';
  if (!window.QM || !QM.route) return;

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; }
  function key() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'k-' + Date.now() + '-' + Math.random().toString(36).slice(2); }
  function me() { return (QM.state && QM.state.me) || {}; }
  function tag(n, name) { n.setAttribute('data-qm', name); return n; }

  var css = [
    '.qu-head{display:flex;gap:12px;margin:0 0 12px}.qu-head input{flex:1;min-width:0}.qu-head .btn{flex:none;white-space:nowrap}',
    '.qu-hint{color:var(--ink-soft);margin:0 0 14px}.qu-count{color:var(--ink-soft);margin:0 0 12px}',
    '.qu-act{display:flex;gap:6px;justify-content:flex-end}.qu-none{color:#92400E}',
    '.qu-show{display:flex;gap:8px;align-items:center;font-size:.9rem;margin:-6px 0 12px;cursor:pointer}.qu-show input{width:auto;margin:0}',
    '.qu-who{display:flex;flex-direction:column;line-height:1.25;text-align:end;min-width:0;max-width:220px}',
    '.qu-who b,.qu-who span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.qu-who b{font-size:.92rem}.qu-who span{font-size:.82rem;color:var(--ink-soft)}',
    '@media (max-width:640px){.qu-who{max-width:120px}}'
  ].join('\n');
  var style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);

  /* ---------------------------------------------------------------- name and branch at the top */

  var ALL = { SUPER_ADMIN: 1, QM_ADMIN: 1, ACCOUNTANT: 1, STOCK_MANAGER: 1, SUPERVISOR: 1, TECHNICIAN: 1 };
  function placeOf(m) { return m.branch ? m.branch.name : m.vendor ? m.vendor.name : ALL[m.role] ? 'All branches' : ''; }
  function who(m) {
    var d = tag(el('div', 'qu-who'), 'who'); var place = placeOf(m);
    d.appendChild(el('b', null, m.name || '')); if (place) d.appendChild(tag(el('span', null, place), 'who-branch'));
    d.title = [m.name, place].filter(Boolean).join(' · ');
    return d;
  }
  QM.whoAmI = who;

  var frame = window.buildFrame;
  if (typeof frame === 'function') {
    window.buildFrame = function (config) {
      var m = me(); var c = {}; for (var k in config) if (Object.prototype.hasOwnProperty.call(config, k)) c[k] = config[k];
      var nav = (c.nav || []).slice();
      // One Users page, in the place of the older Staff page (the badge still counts access requests).
      if (m.role === 'SUPER_ADMIN' || m.role === 'QM_ADMIN') {
        nav = nav.map(function (n) { return n.page === 'a-staff' ? { page: 'a-staff', label: 'Users', icon: n.icon, badge: n.badge } : n; });
      }
      if (m.role === 'STOCK_MANAGER') nav.push({ page: 'a-users', label: 'Users', icon: '☺' });
      c.nav = nav;
      var out = frame.call(this, c);
      var bar = document.querySelector('.topbar');
      if (bar && m.principalType === 'STAFF') bar.appendChild(who(m));
      return out;
    };
  }

  /* ---------------------------------------------------------------- the list */

  function branchText(u) {
    if (u.branchName) return u.branchName;
    if (u.vendorName) return u.vendorName + ' (all branches)';
    if (u.role === 'TECHNICIAN') return 'All branches (not assigned)';
    return u.role ? 'All branches' : '—';
  }
  function statusText(u) { return u.status === 'ACTIVE' ? 'Active' : u.status === 'DISABLED' ? 'Deactivated' : u.pending ? 'Waiting for approval' : u.status; }

  function usersPage() {
    return QM.call('admin.staff', {}).then(function (res) {
      if (!res.ok) return QM.errorBlock(res.message);
      if (typeof window.setBadge === 'function') window.setBadge('a-staff', res.pending);
      var wrap = tag(el('div'), 'users-page');
      var count = el('p', 'qu-count');
      wrap.appendChild(count);
      var head = el('div', 'qu-head');
      var q = tag(QM.input('search', '', 'Search name, username, role, branch…'), 'user-search'); q.setAttribute('aria-label', 'Search users');
      head.appendChild(q);
      head.appendChild(tag(QM.button('+ Add User', function () { edit(null, res); }), 'user-add'));
      wrap.appendChild(head);
      wrap.appendChild(el('p', 'qu-hint', 'To change a branch or reset a password, press Edit.'));
      var box = el('div'); wrap.appendChild(box);
      function draw() {
        var t = q.value.trim().toLowerCase();
        var rows = res.staff.filter(function (u) {
          return !t || [u.name, u.username, u.email, u.phone, u.roleLabel, branchText(u), u.vendorName].join(' ').toLowerCase().indexOf(t) > -1;
        });
        count.textContent = rows.length + (rows.length === 1 ? ' user' : ' users');
        QM.clear(box);
        box.appendChild(QM.card('', QM.table([
          { key: 'name', label: 'Name' },
          { key: 'username', label: 'Username', render: function (u) { return u.username || u.email || '—'; } },
          { key: 'roleLabel', label: 'Role' },
          { key: 'branchName', label: 'Branch', render: function (u) { return el('span', u.role === 'TECHNICIAN' && !u.vendorId ? 'qu-none' : '', branchText(u)); } },
          { key: 'status', label: 'Status', render: function (u) { return el('span', 'pill ' + (u.active ? 'ok' : u.pending ? 'warn' : ''), statusText(u)); } },
          { key: 'x', label: '', render: function (u) {
            var d = el('div', 'qu-act');
            // Only the platform owner changes a platform owner; a rejected request has nothing to edit.
            if ((u.role !== 'SUPER_ADMIN' || me().role === 'SUPER_ADMIN') && u.status !== 'REJECTED') {
              d.appendChild(tag(QM.button(u.pending ? 'Approve' : 'Edit', function () { edit(u, res); }, 'secondary small'), 'user-edit'));
            }
            if (u.pending) d.appendChild(QM.button('Reject', function () { reject(u); }, 'secondary small'));
            if (me().role === 'SUPER_ADMIN' && u.userId !== myId()) d.appendChild(tag(QM.button('Delete', function () { remove(u); }, 'secondary small'), 'user-delete'));
            return d;
          } }
        ], rows)));
      }
      q.addEventListener('input', draw); draw();
      return wrap;
    });
  }
  QM.route('a-users', usersPage);
  QM.route('a-staff', usersPage);
  function myId() { return me().principalId || ''; }
  function reload() { QM.go('a-users'); }

  /* ---------------------------------------------------------------- add, edit, approve */

  var VENDOR = { VENDOR_ADMIN: 1, VENDOR_MANAGER: 1, VENDOR_STAFF: 1 };

  function edit(u, res, draft) {
    var v = draft || {};
    var isNew = !u; var self = !!u && u.userId === myId();
    var roles = res.grantableRoles || [];
    var needsBranch = {}; roles.forEach(function (r) { if (r.needsBranch) needsBranch[r.role] = 1; });
    var canRole = !self && (!u || !u.role || roles.some(function (r) { return r.role === u.role; }));
    // The same rule as the API: somebody below you, never an equal (the platform owner may set anyone else's).
    var canPassword = !self && (isNew || me().role === 'SUPER_ADMIN' || (canRole && u.role !== me().role));

    var body = el('div');
    var name = tag(QM.input('text', v.fullName !== undefined ? v.fullName : u ? u.name : '', 'Full name'), 'user-name');
    var phone = tag(QM.input('tel', v.phone || '', '3312 3456'), 'user-phone');
    body.appendChild(QM.field('Full name', name));
    if (isNew) body.appendChild(QM.field('Mobile number', phone));

    var opts = roles.map(function (r) { return { value: r.role, label: r.label }; });
    if (!canRole && u) opts = [{ value: u.role, label: u.roleLabel }];
    else if (opts.length > 1) opts.unshift({ value: '', label: 'Choose a role' });
    var role = tag(QM.select(opts, v.role !== undefined ? v.role : u ? u.role : opts[0].value), 'user-role');
    role.disabled = !canRole;
    body.appendChild(QM.field('Role', role));

    var branch = tag(document.createElement('select'), 'user-branch');
    var branchField = QM.field('Branch', branch); body.appendChild(branchField);
    var wanted = v.place !== undefined ? v.place : u ? (u.branchId || (u.vendorId ? 'V:' + u.vendorId : '')) : '';
    function fillBranches() {
      var r = role.value; var keep = branch.value || wanted;
      while (branch.options.length) branch.remove(0);
      function add(value, label) { var o = document.createElement('option'); o.value = value; o.textContent = label; if (value === keep) o.selected = true; branch.appendChild(o); }
      if (!needsBranch[r] && !VENDOR[r]) { add('', 'All branches'); branch.disabled = true; return; }
      branch.disabled = !canRole;
      add('', 'Choose the branch');
      if (r === 'TECHNICIAN' && u && u.role === r && u.vendorId && !u.branchId) add('V:' + u.vendorId, u.vendorName + ' – all branches');
      (res.vendors || []).forEach(function (x) {
        if (VENDOR[r]) add('V:' + x.vendorId, x.name + ' – all branches');
        (res.branches || []).forEach(function (b) { if (b.vendorId === x.vendorId) add(b.branchId, x.name + ' – ' + b.name); });
      });
      // A closed branch is no longer in the list: say where the person is rather than "not chosen".
      if (u && u.branchId && !(res.branches || []).some(function (b) { return b.branchId === u.branchId; })) add(u.branchId, u.branchName + ' (closed)');
    }
    role.addEventListener('change', fillBranches); fillBranches();

    var username = tag(QM.input('text', v.username !== undefined ? v.username : u ? u.username : '', 'e.g. rauf'), 'user-username');
    username.setAttribute('autocapitalize', 'none'); username.setAttribute('autocomplete', 'off');
    var email = tag(QM.input('email', v.email !== undefined ? v.email : u ? u.email : '', 'Only if they have their own'), 'user-email');
    body.appendChild(QM.field('Username', username, 'They sign in with it. 3 to 32 characters: lower-case letters, digits, dot, dash or underscore.'));
    body.appendChild(QM.field('Work email (optional)', email));

    var pw = null;
    if (canPassword) {
      pw = tag(QM.input('password', v.password || '', isNew ? 'At least 8 characters' : 'Leave empty to keep the current one'), 'user-password');
      pw.setAttribute('autocomplete', 'new-password');
      body.appendChild(QM.field(isNew ? 'Password' : 'New password', pw, 'At least 8 characters, with letters and a number.' + (isNew ? '' : ' Setting one signs them out everywhere.')));
      var show = el('label', 'qu-show'); var cb = document.createElement('input'); cb.type = 'checkbox';
      cb.onchange = function () { pw.type = cb.checked ? 'text' : 'password'; };
      show.appendChild(cb); show.appendChild(document.createTextNode('Show password')); body.appendChild(show);
    }
    var status = null;
    if (u && !u.pending && !self) {
      status = tag(QM.select([{ value: 'ACTIVE', label: 'Active' }, { value: 'DISABLED', label: 'Deactivated' }], v.status || u.status), 'user-status');
      body.appendChild(QM.field('Status', status, 'Deactivating signs them out at once. Their records are kept.'));
    }

    QM.modal({
      title: isNew ? 'Add user' : u.pending ? 'Approve ' + u.name : 'Edit ' + u.name, body: body, confirmLabel: isNew ? 'Add user' : u.pending ? 'Approve' : 'Save',
      collect: function () {
        function no(t) { QM.toast(t, 'danger'); return false; }
        var d = { fullName: name.value.trim(), phone: phone.value.trim(), role: role.value, place: branch.value,
          username: username.value.trim().toLowerCase(), email: email.value.trim(), password: pw ? pw.value : '', status: status ? status.value : '' };
        if (d.fullName.length < 3) return no('Enter their full name.');
        if (isNew && !d.phone) return no('Enter their mobile number.');
        if (canRole && !d.role) return no('Choose a role.');
        // A technician from before branches keeps working until a branch is chosen; everyone else must have one.
        var legacy = u && !u.pending && u.role === 'TECHNICIAN' && d.role === 'TECHNICIAN' && !u.branchId;
        if (canRole && (needsBranch[d.role] || VENDOR[d.role]) && !d.place && !legacy) return no('Choose the branch where they work.');
        if (!d.username && !d.email) return no('Give a username or a work email.');
        if (isNew && !d.password) return no('Type a password for them.');
        if (d.password && (d.password.length < 8 || !/[A-Za-z]/.test(d.password) || !/\d/.test(d.password))) return no('The password needs at least 8 characters, with letters and a number.');
        return d;
      }
    }).then(function (d) { if (d) save(u, res, d, { role: canRole, self: self }); });
  }

  function save(u, res, d, may) {
    var isNew = !u;
    var p = { fullName: d.fullName, username: d.username, email: d.email, idempotencyKey: key() };
    var b = (res.branches || []).filter(function (x) { return x.branchId === d.place; })[0];
    var place = d.place.indexOf('V:') === 0 ? { vendorId: d.place.slice(2), branchId: '' } : { vendorId: b ? b.vendorId : '', branchId: b ? b.branchId : '' };
    var before = u ? (u.branchId || (u.vendorId ? 'V:' + u.vendorId : '')) : '';
    if (isNew) { p.mode = 'CREATE'; p.phone = d.phone; }
    else { p.userId = u.userId; if (d.status && d.status !== u.status) p.status = d.status; }
    if (may.role && (isNew || u.pending || d.role !== u.role || d.place !== before)) { p.role = d.role; p.vendorId = place.vendorId; p.branchId = place.branchId; }
    var first;
    if (u && u.pending) {
      // Approving gives the role and the branch; the name and username are saved on the active account.
      first = QM.call('admin.approveStaff', { userId: u.userId, decision: 'APPROVE', role: p.role, vendorId: p.vendorId, branchId: p.branchId, email: d.email, idempotencyKey: key() }).then(function (r) {
        if (!r || !r.ok) return r;
        return QM.call('admin.updateStaff', { userId: u.userId, fullName: d.fullName, username: d.username, idempotencyKey: key() }).then(function (r2) { return r2 && r2.ok ? r : r2; });
      });
    } else first = QM.call('admin.updateStaff', p);
    first.then(function (r) {
      if (!r || !r.ok) { QM.report(r); edit(u, res, d); return; }
      var id = u ? u.userId : r.userId;
      if (!d.password || d.status === 'DISABLED') { QM.report(r); reload(); return; }
      QM.call('admin.setStaffPassword', { userId: id, password: d.password }).then(function (r2) {
        if (r2 && r2.ok) QM.toast(d.fullName + (isNew ? ' can sign in now with ' : ' saved. They sign in with ') + (d.email || d.username) + ' and the password you typed.', 'ok');
        else QM.toast(d.fullName + (isNew ? ' was added' : ' was saved') + ', but the password was not set: ' + ((r2 && r2.message) || 'please try again') + ' Press Edit to set it.', 'danger');
        reload();
      });
    });
  }

  function reject(u) {
    var body = el('div'); var why = el('textarea'); why.rows = 2; body.appendChild(QM.field('Reason (recorded)', why));
    QM.modal({ title: 'Reject the request of ' + u.name + '?', body: body, confirmLabel: 'Reject', collect: function () { return { reason: why.value.trim() }; } })
      .then(function (x) { if (x) QM.call('admin.approveStaff', { userId: u.userId, decision: 'REJECT', reason: x.reason, idempotencyKey: key() }).then(function (r) { if (QM.report(r)) reload(); }); });
  }

  // The platform owner only; refused by the API for anyone with business history.
  function remove(u) {
    QM.call('admin.userDeletionCheck', { userId: u.userId }).then(function (chk) {
      if (!QM.report(chk)) return;
      var body = el('div');
      if (!chk.canDelete) {
        chk.reasons.forEach(function (r) { body.appendChild(el('div', 'notice warn', r)); });
        if (chk.canDeactivate) body.appendChild(el('p', null, 'To stop this account, press Edit and set the status to Deactivated.'));
        QM.modal({ title: 'Cannot delete ' + u.name, body: body, confirmLabel: 'OK' });
        return;
      }
      var conf = tag(QM.input('text', '', u.userId), 'user-delete-confirm'); var reason = el('textarea'); reason.rows = 2;
      body.appendChild(el('div', 'notice danger', 'This permanently deletes ' + u.name + ' and their sign-in account. The audit history is kept.'));
      body.appendChild(QM.field('Type ' + u.userId + ' to confirm', conf)); body.appendChild(QM.field('Reason (recorded)', reason));
      var idem = key();
      QM.modal({ title: 'Delete ' + u.name + '?', body: body, confirmLabel: 'Delete permanently', collect: function () {
        if (conf.value.trim() !== u.userId) { QM.toast('Type the user id exactly.', 'danger'); return false; } return { reason: reason.value.trim() };
      } }).then(function (x) { if (x) QM.call('admin.userLifecycle', { userId: u.userId, op: 'DELETE', confirm: u.userId, reason: x.reason, idempotencyKey: idem }).then(function (r) { if (QM.report(r)) reload(); }); });
    });
  }
})();
