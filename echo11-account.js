/* Optional account. The Supabase library loads only after a sign-in click,
   a return from the email or Google link, or when a session is already stored.
   If SUPABASE_URL or SUPABASE_ANON_KEY is missing, this file hides sign-in
   and the app stays in guest mode.

   Each sign-in button (welcome screen, post-session invite, Profile) shows only
   when BOTH are true:
   1. the server lists the method in ECHO_AUTH_METHODS (/api/supabase-config), and
   2. Supabase reports the provider switched on (/auth/v1/settings, public).
   Otherwise the welcome screen is the guest-only screen it was before.

   Design review on a preview (never on www.echo11.space): ?auth_demo=1 shows the
   buttons without signing anyone in; ?auth_demo=invite also opens the invite.
   ?preview=welcome | invite | guest | member runs the whole page on in-memory
   storage with sample data (set up in the <head> of index.html): no Supabase call,
   no email, no analytics, and the real history on the device is left alone.
   Previews show Google only, the planned first method; add &email=1 for email too.

   Analytics (GA4 through window.echoTrack): auth_start, sign_up, login,
   invite_shown, invite_dismissed, with method and placement only. Never an
   email address, user ID or token. */
(function (root) {
  var LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';

  function clientKey(row) {
    return String(row && row.ts != null ? row.ts : '') + '|' + String(row && row.name || '');
  }

  function parseJson(raw, fallback) {
    try { var v = JSON.parse(raw); return v == null ? fallback : v; } catch (e) { return fallback; }
  }

  function historyToRows(list, userId) {
    if (!Array.isArray(list)) return [];
    var seen = {};
    var rows = [];
    list.forEach(function (row) {
      if (!row || !row.name || row.ts == null) return;
      var key = clientKey(row);
      if (seen[key]) return;
      seen[key] = 1;
      var ts = new Date(row.ts);
      if (isNaN(ts.getTime())) return;
      rows.push({
        user_id: userId,
        client_key: key,
        name: String(row.name).slice(0, 80),
        hz: row.hz ? String(row.hz).slice(0, 40) : null,
        category: row.cat ? String(row.cat).slice(0, 40) : null,
        minutes: parseInt(row.min, 10) || 0,
        listened_at: ts.toISOString(),
        feel: row.feel ? String(row.feel).slice(0, 40) : null
      });
    });
    return rows;
  }

  function rowsToHistory(rows) {
    return (rows || []).map(function (row) {
      return {
        name: row.name,
        hz: row.hz || '',
        cat: row.category || 'binaural',
        min: row.minutes || 0,
        ts: new Date(row.listened_at).getTime(),
        feel: row.feel || null
      };
    }).filter(function (row) { return row.name && !isNaN(row.ts); })
      .sort(function (a, b) { return b.ts - a.ts; });
  }

  function unionNames(a, b) {
    var out = [];
    var seen = {};
    [a, b].forEach(function (list) {
      (list || []).forEach(function (name) {
        if (!name || seen[name]) return;
        seen[name] = 1;
        out.push(String(name));
      });
    });
    return out;
  }

  /* Methods to show: listed by the server AND switched on in Supabase. */
  function pickMethods(listed, settings) {
    var ext = settings && settings.external || {};
    var on = Array.isArray(listed) ? listed : [];
    return {
      google: on.indexOf('google') >= 0 && ext.google === true,
      email: on.indexOf('email') >= 0 && ext.email === true
    };
  }

  /* An account created in the last 10 minutes counts as a new registration. */
  function isNewUser(createdAt, now) {
    var t = Date.parse(createdAt || '');
    return !isNaN(t) && (now - t) >= -60000 && (now - t) < 600000;
  }

  function mergeBreath(local, remote) {
    var loc = local && local.last ? local : null;
    var rem = remote && remote.last_day ? { n: remote.days || 0, last: remote.last_day } : null;
    if (!loc) return rem;
    if (!rem) return loc;
    if (loc.last > rem.last) return loc;
    if (rem.last > loc.last) return rem;
    return { n: Math.max(loc.n || 0, rem.n || 0), last: loc.last };
  }

  if (typeof module !== 'undefined' && module.exports && typeof document === 'undefined') {
    module.exports = { clientKey: clientKey, historyToRows: historyToRows, rowsToHistory: rowsToHistory, unionNames: unionNames, mergeBreath: mergeBreath, pickMethods: pickMethods, isNewUser: isNewUser };
    return;
  }

  var state = {
    started: false,
    enabled: false,
    client: null,
    session: null,
    applying: false,
    signingOut: false,
    mergedFor: null,
    timers: {}
  };
  var slot = document.getElementById('account-slot');
  var NONE = { google: false, email: false };
  var INVITE_KEY = 'echo11_invite_shown';   /* no echo: prefix, so "Erase my data" keeps it: once per device */
  var INTENT_KEY = 'echo:authIntent';

  function track(name, params) {
    try { if (typeof root.echoTrack === 'function') root.echoTrack(name, params || {}); } catch (e) {}
  }

  function productionHost() {
    var h = location.hostname;
    return h === 'www.echo11.space' || h === 'echo11.space';
  }

  /* Preview links (sandboxed in index.html) and the older ?auth_demo design mode. Both ignored on the production domain. */
  var preview = productionHost() ? '' : (root.__echoPreview || '');
  var demo = (function () {
    if (productionHost()) return '';
    if (preview) return preview === 'invite' ? 'invite' : '1';
    try {
      var q = new URLSearchParams(location.search).get('auth_demo');
      if (q === '0') sessionStorage.removeItem('echo:authDemo');
      else if (q) sessionStorage.setItem('echo:authDemo', q === 'invite' ? 'invite' : '1');
      return sessionStorage.getItem('echo:authDemo') || '';
    } catch (e) { return ''; }
  })();

  function hasStoredSession() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('sb-') === 0 && k.indexOf('auth-token') > 0) return true;
      }
    } catch (e) {}
    return false;
  }

  function authReturn() {
    var h = location.hash || '';
    var q = location.search || '';
    return h.indexOf('access_token') >= 0 || q.indexOf('code=') >= 0;
  }

  function localHost() {
    if (root.__echoForceAccount) return false;
    var h = location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '';
  }

  function readLocal(key, fallback) {
    try { return parseJson(localStorage.getItem(key), fallback); } catch (e) { return fallback; }
  }

  function writeLocal(key, value) {
    if (state.signingOut) return;
    state.applying = true;
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch (e) {}
    state.applying = false;
  }

  function refreshUi() {
    try { if (typeof normalizeStats === 'function') normalizeStats(); } catch (e) {}
    try { if (typeof renderHome === 'function') renderHome(); } catch (e) {}
    try { if (typeof renderProfile === 'function') renderProfile(); } catch (e) {}
    try { if (typeof renderSaved === 'function') renderSaved(); } catch (e) {}
    renderSlot();
  }

  function uid() { return state.session && state.session.user && state.session.user.id; }

  function cleanReturnUrl() {
    try {
      var u = new URL(location.href);
      if (!u.searchParams.has('code') && !(u.hash || '').length) return;
      u.searchParams.delete('code');
      u.hash = '';
      history.replaceState(null, '', u.pathname + u.search);
    } catch (e) {}
  }

  function ensureClient() {
    if (state.clientPromise) return state.clientPromise;
    if (!state.enabled || !state.config) return Promise.reject(new Error('off'));
    state.clientPromise = import(LIB).then(function (mod) {
      if (state.client) return state.client;
      var create = mod.createClient || (mod.default && mod.default.createClient);
      state.client = create(state.config.url, state.config.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
      });
      state.client.auth.onAuthStateChange(function (event, session) {
        if (state.signingOut) return;
        state.session = session;
        if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && session) { noteSignedIn(session); mergeThenPull(); }
        if (event === 'SIGNED_OUT') { state.session = null; state.mergedFor = null; root.__echoAccountState = 'guest'; renderSlot(); }
      });
      return state.client.auth.getSession().then(function (res) {
        if (state.signingOut) return state.client;
        state.session = res.data && res.data.session;
        cleanReturnUrl();
        if (state.session) { noteSignedIn(state.session); mergeThenPull(); }
        else renderSlot();
        return state.client;
      });
    }).catch(function (err) {
      state.clientPromise = null;
      throw err;
    });
    return state.clientPromise;
  }

  function loadConfig() {
    if (state.configPromise) return state.configPromise;
    if (localHost() || preview) {
      state.enabled = false;
      state.configPromise = Promise.resolve(null);
      return state.configPromise;
    }
    state.configPromise = fetch('/api/supabase-config', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : { enabled: false }; })
      .catch(function () { return { enabled: false }; })
      .then(function (cfg) {
        if (!cfg || !cfg.enabled || !cfg.url || !cfg.anonKey) { state.enabled = false; return null; }
        state.enabled = true;
        state.config = { url: cfg.url, anonKey: cfg.anonKey, methods: Array.isArray(cfg.methods) ? cfg.methods : [] };
        return state.config;
      });
    return state.configPromise;
  }

  function availableMethods() {
    if (state.methodsPromise) return state.methodsPromise;
    if (demo) {
      var withEmail = !preview || /[?&]email=1(&|$)/.test(location.search);
      state.methodsPromise = Promise.resolve({ google: true, email: withEmail });
      return state.methodsPromise;
    }
    state.methodsPromise = loadConfig().then(function (cfg) {
      if (!cfg || !cfg.methods.length) return NONE;
      return fetch(cfg.url.replace(/\/+$/, '') + '/auth/v1/settings', { headers: { apikey: cfg.anonKey }, cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (settings) { return pickMethods(cfg.methods, settings); })
        .catch(function () { return NONE; });
    }).catch(function () { return NONE; });
    return state.methodsPromise;
  }

  function anyMethod(m) { return !!(m && (m.google || m.email)); }

  function pushHistory() {
    var id = uid();
    if (!id || !state.client || state.signingOut) return Promise.resolve();
    var rows = historyToRows(readLocal('echo:history', []), id);
    if (!rows.length) return Promise.resolve();
    return state.client.from('listening_history').upsert(rows, { onConflict: 'user_id,client_key' });
  }

  function pullHistory() {
    if (state.signingOut) return Promise.resolve();
    return state.client.from('listening_history')
      .select('name,hz,category,minutes,listened_at,feel,client_key')
      .order('listened_at', { ascending: false })
      .limit(50)
      .then(function (res) {
        if (res.error || state.signingOut) return;
        writeLocal('echo:history', rowsToHistory(res.data));
      });
  }

  function syncSaved(merge) {
    var id = uid();
    if (!id || state.signingOut) return Promise.resolve();
    var names = readLocal('echo:saved', []);
    if (!Array.isArray(names)) names = [];
    return state.client.from('bookmarks').select('name').then(function (res) {
      if (res.error || state.signingOut) return;
      var remote = (res.data || []).map(function (r) { return r.name; });
      var all = merge ? unionNames(names, remote) : names.slice();
      if (merge) writeLocal('echo:saved', all);
      var keep = {};
      all.forEach(function (n) { keep[n] = 1; });
      var remove = remote.filter(function (n) { return !keep[n]; });
      var jobs = [];
      if (all.length) {
        jobs.push(state.client.from('bookmarks').upsert(all.map(function (name) {
          return { user_id: id, name: name };
        }), { onConflict: 'user_id,name' }));
      }
      if (remove.length) jobs.push(state.client.from('bookmarks').delete().eq('user_id', id).in('name', remove));
      return Promise.all(jobs);
    });
  }

  function syncResume(merge) {
    var id = uid();
    if (!id || state.signingOut) return Promise.resolve();
    var open = readLocal('echo:open', null);
    if (open && open.name) {
      return state.client.from('resume_state').upsert({
        user_id: id,
        name: open.name,
        hz: open.hz || null,
        category: open.cat || null,
        elapsed: Number(open.elapsed) || 0,
        session_seconds: Number(open.session) || 0,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' });
    }
    if (!merge) return state.client.from('resume_state').delete().eq('user_id', id);
    return state.client.from('resume_state').select('name,hz,category,elapsed,session_seconds').maybeSingle().then(function (res) {
      if (state.signingOut || !res.data || !res.data.name) return;
      writeLocal('echo:open', {
        name: res.data.name,
        hz: res.data.hz,
        cat: res.data.category,
        elapsed: Number(res.data.elapsed) || 0,
        session: Number(res.data.session_seconds) || 0
      });
    });
  }

  function syncBreath(merge) {
    var id = uid();
    if (!id || state.signingOut) return Promise.resolve();
    var local = readLocal('echo:breathDays', null);
    if (!merge) {
      if (!local || !local.last) return state.client.from('breath_streak').delete().eq('user_id', id);
      return state.client.from('breath_streak').upsert({
        user_id: id, days: local.n || 0, last_day: local.last, updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' });
    }
    return state.client.from('breath_streak').select('days,last_day').maybeSingle().then(function (res) {
      if (state.signingOut) return;
      var merged = mergeBreath(local, res.data);
      if (!merged) return;
      writeLocal('echo:breathDays', merged);
      return state.client.from('breath_streak').upsert({
        user_id: id, days: merged.n || 0, last_day: merged.last || null, updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' });
    });
  }

  function mergeThenPull() {
    var id = uid();
    if (!id || state.signingOut) return Promise.resolve();
    if (state.mergedFor === id) { renderSlot(); return Promise.resolve(); }
    state.mergedFor = id;
    return Promise.all([pushHistory().then(pullHistory), syncSaved(true), syncResume(true), syncBreath(true)])
      .then(refreshUi)
      .catch(function () { renderSlot(); });
  }

  function schedule(key) {
    clearTimeout(state.timers[key]);
    state.timers[key] = setTimeout(function () {
      if (!state.session || !state.client || state.applying || state.signingOut) return;
      var job = key === 'echo:history' ? function () { return pushHistory().then(pullHistory); }
        : key === 'echo:saved' ? function () { return syncSaved(false); }
        : key === 'echo:open' ? function () { return syncResume(false); }
        : key === 'echo:breathDays' ? function () { return syncBreath(false); }
        : null;
      if (job) job().then(refreshUi).catch(function () {});
    }, 400);
  }

  root.__echoOnStore = function (key) {
    if (!state.session || state.applying || state.signingOut) return;
    if (key !== 'echo:history' && key !== 'echo:saved' && key !== 'echo:open' && key !== 'echo:breathDays') return;
    schedule(key);
  };

  function msg(text) {
    var el = slot && slot.querySelector('.acct-msg');
    if (el) el.textContent = text || '';
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function renderSlot() {
    if (!slot) return;
    if (state.session && state.session.user) {
      var email = state.session.user.email || 'your account';
      slot.hidden = false;
      slot.innerHTML = '<p class="acct-k">Your free account</p>'
        + '<p>Signed in as ' + escapeHtml(email) + (preview ? ' (sample account)' : '') + '. Your listening history and saved frequencies are kept with this account, so they follow you to your other devices.</p>'
        + '<p class="acct-msg" role="status"></p>'
        + '<button type="button" class="acct-quiet" id="acct-delete">Delete my account and history</button>';
      slot.querySelector('#acct-delete').addEventListener('click', function () { openSheet('acct-delsheet'); });
      renderAccountState();
      return;
    }
    renderAccountState();
    if (!state.enabled && !demo) { slot.hidden = true; slot.innerHTML = ''; return; }
    availableMethods().then(function (m) {
      if (state.session && state.session.user) return;
      if (!anyMethod(m)) { slot.hidden = true; slot.innerHTML = ''; return; }
      slot.hidden = false;
      slot.innerHTML = '<p class="acct-k">Free account · optional</p>'
        + '<ul class="acct-benefits">'
        + '<li>Your listening history on your phone, laptop and next phone</li>'
        + '<li>Saved frequencies follow you</li>'
        + '<li>Only you can see it. Delete it, and everything in it, any time</li>'
        + '</ul>'
        + '<div class="acct-row">'
        + (m.google ? '<button type="button" class="acct-go" id="acct-google">Continue with Google</button>' : '')
        + (m.email ? '<button type="button" class="acct-quiet" id="acct-email">Continue with email</button><div class="auth-email-flow" id="acct-email-flow" hidden></div>' : '')
        + '<p class="acct-msg" role="status" aria-live="polite"></p></div>'
        + '<p class="acct-fine">No account needed to listen. As a guest, your history stays on this device only.</p>';
      var g = slot.querySelector('#acct-google');
      var e = slot.querySelector('#acct-email');
      if (g) g.addEventListener('click', function () { google('profile'); });
      if (e) e.addEventListener('click', function () { e.hidden = true; emailFlow(slot.querySelector('#acct-email-flow'), 'profile'); });
    });
  }

  /* The profile says what kind of access this is, apart from the Founding Listener identity. */
  function renderAccountState() {
    var signed = signedInNow();
    root.__echoAccountState = signed ? 'signed_in' : (hasStoredSession() ? 'signed_in' : 'guest');
    var chip = document.getElementById('prof-state');
    var t = document.getElementById('prof-state-t');
    if (chip && t) {
      chip.setAttribute('data-state', signed ? 'signed_in' : 'guest');
      t.textContent = signed ? 'Signed in · history synced to your account' : 'Guest · history saved on this device only';
    }
    var out = document.querySelector('#signout .sname');
    var del = document.querySelector('#delete-account .sname');
    if (out) out.textContent = signed ? 'Sign out' : 'Leave guest mode';
    if (del) del.textContent = signed ? 'Delete my account' : 'Erase my data';
    var ot = document.getElementById('out-title');
    var oc = document.getElementById('out-confirm');
    if (ot && !signed) ot.textContent = 'Leave guest mode?';
    if (oc && !signed) oc.textContent = 'Leave';
  }

  function redirectTo() { return location.origin + '/'; }

  /* Where each placement writes its status line. */
  function say(placement, text) {
    var el = placement === 'welcome' ? document.getElementById('auth-msg')
      : placement === 'invite' ? document.getElementById('invite-msg')
      : slot && slot.querySelector('.acct-msg');
    if (el) el.textContent = text || '';
  }

  function failText(res) {
    var status = res && res.error && (res.error.status || res.error.code);
    if (status === 429 || status === 'over_email_send_rate_limit' || status === 'over_request_rate_limit') return 'Too many tries right now. Please wait a little and try again.';
    return 'That did not work. Try again in a moment.';
  }

  function setIntent(method, placement) {
    try { localStorage.setItem(INTENT_KEY, JSON.stringify({ m: method, p: placement, t: Date.now() })); } catch (e) {}
  }

  function google(placement) {
    if (demo) { say(placement, 'Preview only: Google sign-in is not switched on yet.'); return; }
    setIntent('google', placement);
    track('auth_start', { method: 'google', placement: placement });
    say(placement, 'Opening Google.');
    ensureClient().then(function (client) {
      return client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirectTo() } });
    }).then(function (res) {
      if (res && res.error) say(placement, failText(res));
    }).catch(function () { say(placement, 'Sign-in is not available right now.'); });
  }

  /* Email: a one-time code (works inside the home-screen app) or the link in the same email. */
  function emailFlow(box, placement) {
    if (!box) return;
    var id = 'ef-' + placement;
    box.hidden = false;
    box.innerHTML = '<form class="auth-form" data-step="addr" novalidate>'
      + '<label class="auth-label" for="' + id + '-addr">Email</label>'
      + '<input class="auth-input" id="' + id + '-addr" type="email" autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" placeholder="you@email.com" />'
      + '<button class="auth-submit quiet" type="submit">Send me a sign-in code</button>'
      + '</form>'
      + '<form class="auth-form" data-step="code" hidden novalidate>'
      + '<p class="auth-hint">We sent a code to <strong class="who"></strong>. Type it here, or open the link in that email on this device.</p>'
      + '<label class="auth-label" for="' + id + '-code">Code</label>'
      + '<input class="auth-input code" id="' + id + '-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="123456" />'
      + '<button class="auth-submit quiet" type="submit">Sign in</button>'
      + '<button class="auth-back" type="button">Use a different email</button>'
      + '</form>';
    var addrForm = box.querySelector('[data-step="addr"]');
    var codeForm = box.querySelector('[data-step="code"]');
    var addr = box.querySelector('#' + id + '-addr');
    var code = box.querySelector('#' + id + '-code');
    var email = '';
    try { addr.focus(); } catch (e) {}

    addrForm.addEventListener('submit', function (e) {
      e.preventDefault();
      email = String(addr.value || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { addr.classList.add('invalid'); say(placement, 'Add an email address.'); return; }
      addr.classList.remove('invalid');
      var btn = addrForm.querySelector('button');
      btn.disabled = true;
      say(placement, 'Sending.');
      var sent = demo ? Promise.resolve({}) : ensureClient().then(function (client) {
        setIntent('email', placement);
        track('auth_start', { method: 'email', placement: placement });
        return client.auth.signInWithOtp({ email: email, options: { emailRedirectTo: redirectTo(), shouldCreateUser: true } });
      });
      sent.then(function (res) {
        btn.disabled = false;
        if (res && res.error) { say(placement, failText(res)); return; }
        say(placement, demo ? 'Preview only: no email was sent.' : '');
        box.querySelector('.who').textContent = email;
        addrForm.hidden = true;
        codeForm.hidden = false;
        try { code.focus(); } catch (err) {}
      }).catch(function () { btn.disabled = false; say(placement, 'Sign-in is not available right now.'); });
    });

    codeForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var token = String(code.value || '').replace(/\D/g, '');
      if (token.length < 6) { code.classList.add('invalid'); say(placement, 'Type the code from the email.'); return; }
      code.classList.remove('invalid');
      if (demo) { say(placement, 'Preview only: sign-in is not switched on yet.'); return; }
      var btn = codeForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      say(placement, 'Signing in.');
      ensureClient().then(function (client) {
        return client.auth.verifyOtp({ email: email, token: token, type: 'email' });
      }).then(function (res) {
        btn.disabled = false;
        if (res && res.error) { say(placement, 'That code did not work. Check it, or send a new one.'); return; }
        say(placement, '');
        if (placement === 'invite') closeInvite(false);
      }).catch(function () { btn.disabled = false; say(placement, 'Sign-in is not available right now.'); });
    });

    box.querySelector('.auth-back').addEventListener('click', function () {
      codeForm.hidden = true;
      addrForm.hidden = false;
      code.value = '';
      say(placement, '');
      try { addr.focus(); } catch (e) {}
    });
  }

  /* Called once a session exists: GA4 sign_up or login (only after a click here),
     and leave the welcome screen if it is still up. */
  function noteSignedIn(session) {
    root.__echoAccountState = 'signed_in';
    var intent = readLocal(INTENT_KEY, null);
    if (intent && intent.t && Date.now() - intent.t < 3600000) {
      try { localStorage.removeItem(INTENT_KEY); } catch (e) {}
      track(isNewUser(session && session.user && session.user.created_at, Date.now()) ? 'sign_up' : 'login',
        { method: intent.m === 'email' ? 'email' : 'google', placement: String(intent.p || 'welcome') });
    }
    try {
      if (typeof isSignedIn === 'function' && !isSignedIn() && typeof completeAuth === 'function') {
        completeAuth(intent && intent.m === 'email' ? 'email' : 'google');
      }
    } catch (e) {}
    closeInvite(false);
    renderAccountState();
  }

  /* Welcome screen: Google and email under "Begin listening", only when available. */
  function initWelcome() {
    var box = document.getElementById('auth-acct');
    if (!box) return;
    try { if (typeof isSignedIn === 'function' && isSignedIn()) return; } catch (e) {}
    availableMethods().then(function (m) {
      if (!anyMethod(m) || signedInNow()) return;
      var g = document.getElementById('auth-google');
      var e = document.getElementById('auth-email');
      g.hidden = !m.google;
      e.hidden = !m.email;
      box.hidden = false;
      g.addEventListener('click', function () { google('welcome'); });
      e.addEventListener('click', function () { e.hidden = true; emailFlow(document.getElementById('auth-email-flow'), 'welcome'); });
    });
  }

  /* Invite: after the first session with 60+ seconds of real listening, guests only, once per device. */
  var inviteWired = false;
  function showInvite(m) {
    var sheet = document.getElementById('invite-sheet');
    if (!sheet || !anyMethod(m)) return;
    try { localStorage.setItem(INVITE_KEY, String(Date.now())); } catch (e) {}
    var g = document.getElementById('invite-google');
    var e = document.getElementById('invite-email');
    var flow = document.getElementById('invite-email-flow');
    g.hidden = !m.google;
    e.hidden = !m.email;
    flow.hidden = true;
    flow.innerHTML = '';
    say('invite', '');
    if (!inviteWired) {
      inviteWired = true;
      g.addEventListener('click', function () { google('invite'); });
      e.addEventListener('click', function () { e.hidden = true; emailFlow(flow, 'invite'); });
      document.getElementById('invite-later').addEventListener('click', function () { closeInvite(true); });
      document.getElementById('invite-scrim').addEventListener('click', function () { closeInvite(true); });
    }
    sheet.hidden = false;
    requestAnimationFrame(function () { sheet.classList.add('open'); });
    if (root.EchoDialog) EchoDialog.open(sheet, { focus: '#invite-sheet-title', onEscape: function () { closeInvite(true); } });
    track('invite_shown', { placement: 'post_session' });
  }

  function closeInvite(dismissed) {
    var sheet = document.getElementById('invite-sheet');
    if (!sheet || sheet.hidden) return;
    closeSheet('invite-sheet');
    if (dismissed) track('invite_dismissed', { placement: 'post_session' });
  }

  function inviteAllowed() {
    if (signedInNow() || hasStoredSession()) return false;
    try { if (typeof isSignedIn === 'function' && !isSignedIn()) return false; } catch (e) { return false; }
    try { if (localStorage.getItem(INVITE_KEY) && demo !== 'invite') return false; } catch (e) { return false; }
    return true;
  }

  function inviteWhenCalm(m) {
    setTimeout(function () {
      if (!inviteAllowed() || document.querySelector('.hpsheet.open') || document.querySelector('.playing')) return;
      showInvite(m);
    }, 900);
  }

  root.addEventListener('echo:listen-end', function (ev) {
    var secs = ev && ev.detail && ev.detail.seconds || 0;
    if (secs < 60 || !inviteAllowed()) return;
    availableMethods().then(function (m) { if (anyMethod(m)) inviteWhenCalm(m); });
  });

  function openSheet(id) {
    var sheet = document.getElementById(id);
    if (!sheet) return;
    sheet.hidden = false;
    requestAnimationFrame(function () { sheet.classList.add('open'); });
    if (window.EchoDialog) EchoDialog.open(sheet, { focus: '#' + id + '-title', onEscape: function () { closeSheet(id); } });
  }

  function closeSheet(id) {
    var sheet = document.getElementById(id);
    if (!sheet) return;
    sheet.classList.remove('open');
    setTimeout(function () { sheet.hidden = true; }, 380);
    if (window.EchoDialog) EchoDialog.close(sheet);
  }

  function signedInNow() { return !!(state.session && state.session.user); }

  function deleteRows(id) {
    if (!id || !state.client) return Promise.resolve();
    return Promise.all([
      state.client.from('listening_history').delete().eq('user_id', id),
      state.client.from('bookmarks').delete().eq('user_id', id),
      state.client.from('resume_state').delete().eq('user_id', id),
      state.client.from('breath_streak').delete().eq('user_id', id)
    ]);
  }

  function wipeLocal() {
    try { if (typeof clearListeningData === 'function') clearListeningData(); } catch (e) {}
    try {
      var ks = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('echo:') === 0 && k.indexOf('echo:audit') !== 0) ks.push(k);
      }
      ks.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
  }

  function previewOnly() {
    Array.prototype.forEach.call(document.querySelectorAll('.hpsheet.open'), function (el) { if (el.id) closeSheet(el.id); });
    var toast = document.getElementById('echo-toast');
    if (toast) { toast.textContent = 'Preview only. Nothing was changed.'; toast.hidden = false; setTimeout(function () { toast.hidden = true; }, 2400); }
  }

  function accountSignOut() {
    if (preview) { previewOnly(); return Promise.resolve(); }
    state.signingOut = true;
    state.applying = true;
    state.mergedFor = null;
    state.session = null;
    try { if (typeof window.__echoStopPlayer === 'function') window.__echoStopPlayer(); } catch (e) {}
    try { if (typeof clearListeningData === 'function') clearListeningData(); } catch (e) {}
    var out = state.client
      ? state.client.auth.signOut()
      : ensureClient().then(function (client) { return client.auth.signOut(); }).catch(function () {});
    return Promise.resolve(out).catch(function () {}).then(function () {
      state.applying = false;
      state.signingOut = false;
      closeSheet('acct-outsheet');
      try { if (typeof showView === 'function') showView('home'); } catch (e) {}
      try { if (typeof showAuth === 'function') showAuth(); } catch (e) {}
      renderSlot();
    });
  }

  function accountDelete() {
    if (preview) { previewOnly(); return Promise.resolve(); }
    var id = uid();
    var token = state.session && state.session.access_token;
    state.signingOut = true;
    return deleteRows(id).catch(function () {}).then(function () {
      if (!token) return { ok: false };
      return fetch('/api/delete-account', { method: 'POST', headers: { Authorization: 'Bearer ' + token } })
        .then(function (r) { return r.json(); })
        .catch(function () { return { ok: false }; });
    }).then(function (result) {
      var note = document.getElementById('acct-del-note');
      if (result && result.reason === 'server_key_missing' && note) {
        note.hidden = false;
        note.textContent = 'The history saved to this account is removed. The sign-in itself stays until the server key is set. This device is cleared.';
      }
      return accountSignOut().then(function () { return result; });
    }).then(function () {
      wipeLocal();
      location.reload();
    });
  }

  function hookExistingButtons() {
    var sign = document.getElementById('signout');
    if (sign && !sign.__echoAcct) {
      sign.__echoAcct = true;
      sign.addEventListener('click', function (e) {
        if (!signedInNow() && !hasStoredSession()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        openSheet('acct-outsheet');
      }, true);
    }
    var del = document.getElementById('del-confirm');
    if (del && !del.__echoAcct) {
      del.__echoAcct = true;
      del.addEventListener('click', function (e) {
        if (!signedInNow() && !hasStoredSession()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        accountDelete();
      }, true);
    }
    var outYes = document.getElementById('acct-out-yes');
    var outNo = document.getElementById('acct-out-no');
    var delYes = document.getElementById('acct-del-yes');
    var delNo = document.getElementById('acct-del-no');
    if (outYes) outYes.addEventListener('click', accountSignOut);
    if (outNo) outNo.addEventListener('click', function () { closeSheet('acct-outsheet'); });
    if (delYes) delYes.addEventListener('click', accountDelete);
    if (delNo) delNo.addEventListener('click', function () { closeSheet('acct-delsheet'); });
    var outScrim = document.getElementById('acct-out-scrim');
    var delScrim = document.getElementById('acct-del-scrim');
    if (outScrim) outScrim.addEventListener('click', function () { closeSheet('acct-outsheet'); });
    if (delScrim) delScrim.addEventListener('click', function () { closeSheet('acct-delsheet'); });
  }

  function begin(wantLib) {
    loadConfig().then(function (cfg) {
      state.started = true;
      if (!cfg) { if (demo) renderSlot(); else if (slot) slot.hidden = true; return; }
      renderSlot();
      if (wantLib || hasStoredSession() || authReturn()) return ensureClient();
    }).catch(function () { if (slot) slot.hidden = true; });
  }

  /* "Erase my data" and sign-out also clear the last-listen date the analytics use. */
  if (typeof root.clearListeningData === 'function' && !root.clearListeningData.__echoWrapped) {
    var clearBase = root.clearListeningData;
    root.clearListeningData = function () {
      var r = clearBase.apply(this, arguments);
      try { localStorage.removeItem('echo:lastListen'); } catch (e) {}
      return r;
    };
    root.clearListeningData.__echoWrapped = true;
  }

  hookExistingButtons();
  if (hasStoredSession()) root.__echoAccountState = 'signed_in';
  renderAccountState();
  if (preview) startPreview();
  var profileBtn = document.getElementById('profile-open');
  if (profileBtn) profileBtn.addEventListener('click', function () { begin(false); });
  if (hasStoredSession() || authReturn()) begin(true);
  initWelcome();
  if (demo === 'invite') {
    var waited = 0;
    var t = setInterval(function () {
      waited++;
      if (inviteAllowed()) { clearInterval(t); availableMethods().then(inviteWhenCalm); }
      else if (waited > 120) clearInterval(t);
    }, 1000);
  }

  /* ?preview=…: label the page, fake a signed-in account for "member", then open the right screen once the splash is gone. */
  function startPreview() {
    if (preview === 'member') {
      state.session = { user: { email: 'sample.listener@example.com' } };
      root.__echoAccountState = 'signed_in';
    }
    var dev = document.querySelector('.device') || document.body;
    var flag = document.createElement('div');
    flag.className = 'preview-flag';
    flag.setAttribute('role', 'note');
    flag.textContent = 'Preview · sample data · nothing is saved';
    dev.appendChild(flag);
    var hist = document.getElementById('hist-list');
    if (hist && preview !== 'welcome') {
      var note = document.createElement('p');
      note.className = 'hist-sample';
      note.textContent = 'Sample history for this preview';
      hist.parentNode.insertBefore(note, hist);
    }
    renderAccountState();
    if (preview !== 'guest' && preview !== 'member') return;
    var tries = 0;
    var t = setInterval(function () {
      var sp = document.getElementById('splash');
      if (sp && !sp.hidden && !sp.classList.contains('hide') && ++tries < 80) return;
      clearInterval(t);
      try { if (typeof showView === 'function') showView('profile'); } catch (e) {}
      begin(false);
    }, 150);
  }

  root.__echoAccount = { isSignedIn: signedInNow };
})(typeof window !== 'undefined' ? window : this);
