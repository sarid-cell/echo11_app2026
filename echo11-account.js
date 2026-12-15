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

  function parseJson(raw, fallback) {
    try { var v = JSON.parse(raw); return v == null ? fallback : v; } catch (e) { return fallback; }
  }

  /* Saved frequencies across devices: each name keeps its last change (saved or removed, and
     when). The newer change wins, so a frequency removed on one device stays removed. */
  function mergeSaved(log, remote, order) {
    var by = {};
    Object.keys(log || {}).forEach(function (n) {
      var l = log[n];
      if (l) by[n] = { on: !!l.on, t: +l.t || 0 };
    });
    (remote || []).forEach(function (r) {
      if (!r || !r.name) return;
      var t = Date.parse(r.updated_at || '') || 0;
      var on = !r.deleted_at;
      var l = by[r.name];
      if (!l || t > l.t || (t === l.t && on && !l.on)) by[r.name] = { on: on, t: t };
    });
    var names = [];
    (order || []).forEach(function (n) { if (by[n] && by[n].on && names.indexOf(n) < 0) names.push(n); });
    Object.keys(by).forEach(function (n) { if (by[n].on && names.indexOf(n) < 0) names.push(n); });
    return { names: names, log: by };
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
    module.exports = { mergeSaved: mergeSaved, unionNames: unionNames, mergeBreath: mergeBreath, pickMethods: pickMethods, isNewUser: isNewUser };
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
        if (event === 'SIGNED_OUT') {
          /* signed out somewhere else, or the sign-in expired: that account's unsent sessions are
             kept apart on this device and leave the screen; guest listening stays */
          var was = state.lastUid;
          state.session = null; state.mergedFor = null; state.sync = null; state.lastUid = null;
          root.__echoAccountState = 'guest';
          if (was && H()) { quiet(function () { H().park(was); H().dropOwner(was); }); refreshUi(); }
          renderSlot();
        }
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

  /* supabase-js resolves with { error } instead of rejecting: turn that into a rejection,
     so the profile only says "synced" after the server accepted every write. */
  function check(res) {
    if (res && res.error) throw res.error;
    return res;
  }

  function H() { return root.EchoHistory || null; }

  /* Writes that come from the account itself must not schedule another upload. */
  function quiet(fn) {
    state.applying = true;
    try { return fn(); } finally { state.applying = false; }
  }

  /* Upload every entry the account has not accepted yet. The row key is the entry id, so a
     retry or a second device sends the same row again instead of a new one. */
  function pushHistory() {
    var id = uid();
    var h = H();
    if (!id || !state.client || state.signingOut || !h) return Promise.resolve();
    var box = h.outbox(id);
    if (!box.length) return Promise.resolve();
    var chunks = [];
    for (var i = 0; i < box.length; i += 200) chunks.push(box.slice(i, i + 200));
    return chunks.reduce(function (p, part) {
      return p.then(function () {
        if (state.signingOut) return;
        var snap = part.map(function (e) { return { id: e.id, upd: e.upd }; });
        return state.client.from('listening_history')
          .upsert(part.map(function (e) { return h.toRow(e, id); }), { onConflict: 'user_id,client_key' })
          .then(check)
          .then(function () { if (!state.signingOut) quiet(function () { h.ack(snap); }); });
      });
    }, Promise.resolve());
  }

  /* The newest 500 rows join the device list by id. Nothing on the device is replaced unless
     the account already has it. Mood is not a column: it never leaves the device. */
  function pullHistory() {
    var id = uid();
    var h = H();
    if (!id || !state.client || state.signingOut || !h) return Promise.resolve();
    return state.client.from('listening_history')
      .select('client_key,name,hz,category,minutes,listened_seconds,planned_seconds,status,listened_at,ended_at', { count: 'exact' })
      .order('listened_at', { ascending: false })
      .limit(h.CAP)
      .then(function (res) {
        check(res);
        if (state.signingOut || uid() !== id) return;
        quiet(function () { h.merge(res.data || [], id, res.count); });
        state.pulledAt = Date.now();
      });
  }

  function savedLog() {
    var log = readLocal('echo:savedLog', null);
    if (log && typeof log === 'object') return log;
    log = {};
    var names = readLocal('echo:saved', []);
    (Array.isArray(names) ? names : []).forEach(function (n) { log[n] = { on: true, t: 0 }; });
    return log;
  }

  /* Each save or remove on this device is remembered with its time (guests too), so the
     account can tell a removal from a frequency this device never had. */
  function noteSavedChange() {
    if (state.signingOut) return;
    var log = savedLog();
    var names = readLocal('echo:saved', []);
    if (!Array.isArray(names)) names = [];
    var t = Date.now();
    names.forEach(function (n) { if (!log[n] || !log[n].on) log[n] = { on: true, t: t }; });
    Object.keys(log).forEach(function (n) { if (log[n].on && names.indexOf(n) < 0) log[n] = { on: false, t: t }; });
    if (!Object.keys(log).length) return;
    writeLocal('echo:savedLog', log);
  }

  function syncSaved() {
    var id = uid();
    if (!id || !state.client || state.signingOut) return Promise.resolve();
    return state.client.from('bookmarks').select('name,deleted_at,updated_at').then(function (res) {
      check(res);
      if (state.signingOut || uid() !== id) return;
      var m = mergeSaved(savedLog(), res.data, readLocal('echo:saved', []));
      writeLocal('echo:saved', m.names);
      writeLocal('echo:savedLog', m.log);
      var rows = Object.keys(m.log).map(function (name) {
        var when = new Date(Math.max(1, m.log[name].t)).toISOString();
        return { user_id: id, name: name, deleted_at: m.log[name].on ? null : when, updated_at: when };
      });
      if (!rows.length) return;
      return state.client.from('bookmarks').upsert(rows, { onConflict: 'user_id,name' }).then(check);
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
      }, { onConflict: 'user_id' }).then(check);
    }
    if (!merge) return state.client.from('resume_state').delete().eq('user_id', id).then(check);
    return state.client.from('resume_state').select('name,hz,category,elapsed,session_seconds').maybeSingle().then(function (res) {
      check(res);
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
      if (!local || !local.last) return state.client.from('breath_streak').delete().eq('user_id', id).then(check);
      return state.client.from('breath_streak').upsert({
        user_id: id, days: local.n || 0, last_day: local.last, updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' }).then(check);
    }
    return state.client.from('breath_streak').select('days,last_day').maybeSingle().then(function (res) {
      check(res);
      if (state.signingOut) return;
      var merged = mergeBreath(local, res.data);
      if (!merged) return;
      writeLocal('echo:breathDays', merged);
      return state.client.from('breath_streak').upsert({
        user_id: id, days: merged.n || 0, last_day: merged.last || null, updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' }).then(check);
    });
  }

  /* Sync status shown in the profile: pending (signed in, nothing sent yet), syncing,
     synced (every write and read in the last run succeeded), offline, failed. */
  function offlineNow() { return typeof navigator !== 'undefined' && navigator.onLine === false; }

  function setSync(status) {
    state.sync = status;
    if (status === 'synced') state.syncedAt = Date.now();
    renderAccountState();
    renderSyncLine();
  }

  function runSync(job) {
    if (offlineNow()) { setSync('offline'); return Promise.reject(new Error('offline')); }
    setSync('syncing');
    return Promise.resolve().then(job).then(function () {
      state.dirty = {};
      state.retryN = 0;
      clearTimeout(state.retryT);
      state.retryT = null;
      setSync('synced');
    }, function (err) {
      var off = offlineNow();
      setSync(off ? 'offline' : 'failed');
      track('sync_error', { reason: off ? 'offline' : 'server' });
      if (!off) laterRetry();
      throw err;
    });
  }

  /* After a failure: try again in 15 s, 1 min, then every 5 min. Offline waits for "online".
     Several jobs failing together schedule one retry; the delay grows only when a retry fails. */
  function laterRetry() {
    if (state.retryT) return;
    var n = state.retryN = (state.retryN || 0) + 1;
    var wait = n === 1 ? 15000 : n === 2 ? 60000 : 300000;
    state.retryT = setTimeout(function () {
      state.retryT = null;
      if (state.session && (state.sync === 'failed' || state.sync === 'offline')) retrySync();
    }, wait);
  }

  function mergeThenPull() {
    var id = uid();
    if (!id || state.signingOut) return Promise.resolve();
    if (state.mergedFor === id) { renderSlot(); return Promise.resolve(); }
    state.mergedFor = id;
    var h = H();
    if (h) quiet(function () { h.claim(id); });
    return runSync(function () {
      return Promise.all([pushHistory().then(pullHistory), syncSaved(), syncResume(true), syncBreath(true)]);
    })
      .then(refreshUi)
      .catch(function () { state.mergedFor = null; renderSlot(); });
  }

  /* Try again: the first merge if it never finished, else every change still waiting. */
  function retrySync() {
    if (!state.session || !state.client || state.signingOut) return;
    if (!state.mergedFor) { mergeThenPull(); return; }
    var keys = Object.keys(state.dirty || {});
    if (keys.indexOf('echo:saved') < 0) keys.push('echo:saved');
    runSync(function () {
      return Promise.all(keys.filter(function (k) { return k !== 'echo:history'; }).map(function (k) { return jobFor(k)(); })
        .concat([pushHistory().then(pullHistory)]));
    }).then(refreshUi).catch(function () {});
  }

  if (root.addEventListener) {
    root.addEventListener('online', function () {
      if (state.session && (state.sync === 'offline' || state.sync === 'failed')) retrySync();
    });
    root.addEventListener('offline', function () {
      if (state.session && state.sync !== 'synced') setSync('offline');
    });
    /* back on screen: send what is waiting; refresh from the account at most every 5 minutes */
    if (root.document) root.document.addEventListener('visibilitychange', function () {
      if (document.hidden || !state.session || !state.client || state.signingOut || !state.mergedFor) return;
      var h = H();
      var waiting = h && h.outbox(uid()).length;
      if (state.sync === 'failed' || state.sync === 'offline' || waiting || Date.now() - (state.pulledAt || 0) > 300000) retrySync();
    });
  }

  function jobFor(key) {
    return key === 'echo:history' ? function () { return pushHistory(); }
      : key === 'echo:saved' ? function () { return syncSaved(); }
      : key === 'echo:open' ? function () { return syncResume(false); }
      : key === 'echo:breathDays' ? function () { return syncBreath(false); }
      : null;
  }

  function schedule(key) {
    state.dirty = state.dirty || {};
    state.dirty[key] = 1;
    clearTimeout(state.timers[key]);
    state.timers[key] = setTimeout(function () {
      if (!state.session || !state.client || state.applying || state.signingOut) return;
      var job = jobFor(key);
      if (job) runSync(job).then(refreshUi).catch(function () {});
    }, 400);
  }

  root.__echoOnStore = function (key) {
    if (key === 'echo:saved') { renderSavedSec(); if (!state.applying) noteSavedChange(); }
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

  /* The same Google button as the welcome screen and the invitation (white, Google "G"). */
  function googleButton(id) {
    var icon = document.querySelector('#auth-google .pic');
    return '<button type="button" class="auth-provider google" id="' + id + '">' + (icon ? icon.outerHTML : '') + 'Continue with Google</button>';
  }

  var topSec = slot && slot.parentNode;   /* .prof-acct-sec, under the stats */

  /* Profile → "Account & privacy": the last section. Built here (not in index.html) and the
     existing Sign out / Delete rows are moved into it, so the shared profile markup stays as is. */
  function privacySection() {
    var sec = document.getElementById('acct-privacy');
    if (sec) return sec;
    var view = document.getElementById('view-profile');
    var sign = document.getElementById('signout');
    var del = document.getElementById('delete-account');
    if (!view || !sign || !del) return null;
    var last = view.querySelector('.prof-sec.last');
    if (last) last.classList.remove('last');
    sec = document.createElement('div');
    sec.className = 'prof-sec last prof-privacy';
    sec.id = 'acct-privacy';
    sec.innerHTML = '<div class="sec-head"><span class="seclabel">Account &amp; privacy</span></div>'
      + '<div class="slist">'
      + '<button type="button" class="srow" id="analytics-row" role="switch" aria-checked="false">'
      + '<span class="sic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/></svg></span>'
      + '<span class="sname">Optional analytics<small id="analytics-sub">Google Analytics · off</small></span>'
      + '<span class="sw" aria-hidden="true"><i></i></span></button>'
      + '</div>';
    view.appendChild(sec);
    var list = sec.querySelector('.slist');
    list.appendChild(sign);
    list.appendChild(del);
    var row = sec.querySelector('#analytics-row');
    row.addEventListener('click', function () {
      if (!root.echoConsent) return;
      root.echoConsent.set(root.echoConsent.get() === 'granted' ? 'denied' : 'granted');
      renderAnalyticsRow();
    });
    document.addEventListener('echo:consent', renderAnalyticsRow);
    renderAnalyticsRow();
    return sec;
  }

  function renderAnalyticsRow() {
    var row = document.getElementById('analytics-row');
    if (!row) return;
    var on = !!(root.echoConsent && root.echoConsent.get() === 'granted');
    row.setAttribute('aria-checked', on ? 'true' : 'false');
    var sub = document.getElementById('analytics-sub');
    if (sub) sub.textContent = 'Google Analytics · ' + (on ? 'on' : 'off');
  }

  /* Saved frequencies, right under the history (read from this device's list). */
  function renderSavedSec() {
    var view = document.getElementById('view-profile');
    var hist = document.getElementById('hist-list');
    if (!view || !hist) return;
    var sec = document.getElementById('prof-saved');
    if (!sec) {
      sec = document.createElement('div');
      sec.className = 'prof-sec';
      sec.id = 'prof-saved';
      var histSec = hist.closest ? hist.closest('.prof-sec') : hist.parentNode;
      histSec.parentNode.insertBefore(sec, histSec.nextSibling);
    }
    var names = readLocal('echo:saved', []);
    if (!Array.isArray(names)) names = [];
    sec.innerHTML = '<div class="sec-head"><span class="seclabel">Saved frequencies</span></div>'
      + (names.length
        ? '<div class="saved-chips">' + names.slice(0, 12).map(function (n) { return '<span class="saved-chip">' + escapeHtml(n) + '</span>'; }).join('') + '</div>'
        : '<p class="saved-empty">Nothing saved yet. Tap the bookmark on any frequency to keep it here.</p>')
      + '<button type="button" class="saved-open" id="saved-open">Open the library</button>';
    sec.querySelector('#saved-open').addEventListener('click', function () {
      try { if (typeof showView === 'function') showView('library'); } catch (e) {}
    });
  }

  function syncText() {
    switch (state.sync) {
      case 'synced': return 'Synced with your account';
      case 'syncing': return 'Syncing…';
      case 'offline': return 'Offline · ' + (waitingText() || 'changes are kept on this device') + ' and sync when you are back online';
      case 'failed': return 'Sync did not finish · ' + (waitingText() || 'your history is still on this device') + ' · trying again shortly';
      default: return 'Waiting to sync';
    }
  }

  function waitingText() {
    var h = H();
    var n = h && uid() ? h.pendingCount(uid()) : 0;
    return n ? n + ' session' + (n === 1 ? '' : 's') + ' kept on this device' : '';
  }

  function renderSyncLine() {
    var line = slot && slot.querySelector('.acct-sync');
    if (!line) return;
    line.setAttribute('data-sync', state.sync || 'pending');
    line.querySelector('.acct-sync-t').textContent = syncText() + (preview && state.sync === 'synced' ? ' (sample)' : '');
    var retry = slot.querySelector('#acct-retry');
    if (retry) retry.hidden = !(state.sync === 'failed' || state.sync === 'offline');
  }

  function renderSlot() {
    if (!slot) return;
    var priv = privacySection();
    if (state.session && state.session.user) {
      var email = state.session.user.email || 'your account';
      /* signed in: the account card lives in "Account & privacy" at the bottom */
      if (priv && slot.parentNode !== priv) priv.insertBefore(slot, priv.querySelector('.slist'));
      slot.hidden = false;
      slot.className = 'acct acct-member';
      slot.innerHTML = '<p class="acct-k">Your free account</p>'
        + '<p class="acct-who">Signed in as <b>' + escapeHtml(email) + '</b>' + (preview ? ' (sample account)' : '') + '</p>'
        + '<p class="acct-sync" role="status" aria-live="polite"><span class="ps-dot" aria-hidden="true"></span><span class="acct-sync-t"></span></p>'
        + '<button type="button" class="acct-quiet" id="acct-retry" hidden>Try again</button>'
        + '<p class="acct-msg" role="status"></p>';
      slot.querySelector('#acct-retry').addEventListener('click', function () {
        if (preview) { previewOnly(); return; }
        retrySync();
      });
      renderSyncLine();
      renderAccountState();
      renderSavedSec();
      return;
    }
    if (topSec && slot.parentNode !== topSec) topSec.appendChild(slot);
    slot.className = 'acct';
    renderAccountState();
    renderSavedSec();
    if (!state.enabled && !demo) { slot.hidden = true; slot.innerHTML = ''; return; }
    availableMethods().then(function (m) {
      if (state.session && state.session.user) return;
      if (!anyMethod(m)) { slot.hidden = true; slot.innerHTML = ''; return; }
      slot.hidden = false;
      slot.innerHTML = '<p class="acct-k">Free account · optional</p>'
        + '<p class="acct-lead">Keep your listening history and saved frequencies across your devices.</p>'
        + '<div class="acct-row">'
        + (m.google ? googleButton('acct-google') : '')
        + (m.email ? '<button type="button" class="auth-provider email" id="acct-email">Continue with email</button><div class="auth-email-flow" id="acct-email-flow" hidden></div>' : '')
        + '<p class="acct-msg" role="status" aria-live="polite"></p></div>'
        + '<p class="acct-fine">No account needed to listen.</p>';
      var g = slot.querySelector('#acct-google');
      var e = slot.querySelector('#acct-email');
      if (g) g.addEventListener('click', function () { google('profile'); });
      if (e) e.addEventListener('click', function () { e.hidden = true; emailFlow(slot.querySelector('#acct-email-flow'), 'profile'); });
    });
  }

  /* Profile header: who this is and what kind of access it is. One "Founding" label (the pill), no repeats. */
  function renderAccountState() {
    var signed = signedInNow();
    var stored = !signed && hasStoredSession();
    root.__echoAccountState = signed || stored ? 'signed_in' : 'guest';
    var name = document.querySelector('#view-profile .prof-id h2');
    if (name) {
      var meta = signed && state.session.user.user_metadata || {};
      var first = String(meta.given_name || meta.full_name || meta.name || '').trim().split(/\s+/)[0];
      name.textContent = signed || stored ? (first || (preview ? 'Sample listener' : 'Listener')) : 'Guest listener';
    }
    var pf = document.getElementById('prof-founder');
    if (pf) pf.textContent = 'Since 2026';
    var chip = document.getElementById('prof-state');
    var t = document.getElementById('prof-state-t');
    if (chip && t) {
      var sync = signed || stored ? (state.sync || 'pending') : '';
      chip.setAttribute('data-state', signed || stored ? 'signed_in' : 'guest');
      if (sync) chip.setAttribute('data-sync', sync); else chip.removeAttribute('data-sync');
      t.textContent = !(signed || stored) ? 'Guest · history kept in this browser'
        : sync === 'synced' ? 'Signed in · synced' + (preview ? ' (sample)' : '')
        : sync === 'syncing' ? 'Signed in · syncing…'
        : sync === 'offline' ? 'Signed in · offline, will sync later'
        : sync === 'failed' ? 'Signed in · sync did not finish'
        : 'Signed in · waiting to sync';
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
    var who = session && session.user && session.user.id;
    if (who) { state.lastUid = who; if (H()) H().setOwner(who); }
    if (!state.sync) state.sync = 'pending';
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
    if (!id || !state.client) return Promise.reject(new Error('no client'));
    return Promise.all([
      state.client.from('listening_history').delete().eq('user_id', id),
      state.client.from('bookmarks').delete().eq('user_id', id),
      state.client.from('resume_state').delete().eq('user_id', id),
      state.client.from('breath_streak').delete().eq('user_id', id)
    ]).then(function (rs) { rs.forEach(check); });
  }

  /* Clears this device after an account deletion. Another account's unsent sessions (kept
     apart after its sign-out) are not this person's to delete, so they stay. */
  function wipeLocal(id) {
    try { if (typeof clearListeningData === 'function') clearListeningData(); } catch (e) {}
    try {
      var ks = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf('echo:') !== 0 || k.indexOf('echo:audit') === 0) continue;
        if (k.indexOf('echo:parked:') === 0 && k !== 'echo:parked:' + id) continue;
        ks.push(k);
      }
      ks.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
  }

  function previewOnly() {
    Array.prototype.forEach.call(document.querySelectorAll('.hpsheet.open'), function (el) { if (el.id) closeSheet(el.id); });
    var toast = document.getElementById('echo-toast');
    if (toast) { toast.textContent = 'Preview only. Nothing was changed.'; toast.hidden = false; setTimeout(function () { toast.hidden = true; }, 2400); }
  }

  function lastUpload() {
    if (state.deleting || !state.session || !state.client || offlineNow()) return Promise.resolve();
    var t;
    return Promise.race([
      pushHistory().catch(function () {}),
      new Promise(function (r) { t = setTimeout(r, 4000); })
    ]).then(function () { clearTimeout(t); });
  }

  function accountSignOut() {
    if (preview) { previewOnly(); return Promise.resolve(); }
    return lastUpload().then(signOutNow);
  }

  function signOutNow() {
    var who = uid() || state.lastUid;
    if (who && H() && !state.deleting) quiet(function () { H().park(who); });
    if (H()) H().setOwner(null);
    state.lastUid = null;
    clearTimeout(state.retryT);
    state.retryT = null;
    state.retryN = 0;
    state.signingOut = true;
    state.applying = true;
    state.mergedFor = null;
    state.session = null;
    state.sync = null;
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

  /* Sign-out sheet: says when sessions have not reached the account yet, and what happens to them. */
  function outPendingNote() {
    var yes = document.getElementById('acct-out-yes');
    if (!yes) return;
    var p = document.getElementById('acct-out-pending');
    if (!p) {
      p = document.createElement('p');
      p.className = 'hp-body';
      p.id = 'acct-out-pending';
      yes.parentNode.insertBefore(p, yes);
    }
    var h = H();
    var n = h && uid() ? h.pendingCount(uid()) : 0;
    p.hidden = !n;
    p.textContent = n ? (n === 1 ? '1 session has' : n + ' sessions have') + ' not reached your account yet. We try once more as you sign out. Anything still waiting stays on this device, kept apart, and uploads the next time you sign in here.' : '';
  }

  function delNote(text) {
    var note = document.getElementById('acct-del-note');
    if (!note) return;
    note.hidden = !text;
    note.textContent = text || '';
  }

  /* Deletes the account's history, then the sign-in. If neither the rows nor the sign-in could
     be removed (offline, server down), nothing on the device is cleared and the person is told. */
  function accountDelete() {
    if (preview) { previewOnly(); return Promise.resolve(); }
    if (state.deleting) return Promise.resolve();
    var id = uid();
    var token = state.session && state.session.access_token;
    if (offlineNow()) { delNote('You are offline. Nothing was deleted. Try again when you are back online.'); return Promise.resolve(); }
    state.deleting = true;
    delNote('Deleting…');
    return deleteRows(id).then(function () { return true; }, function () { return false; }).then(function (rowsOk) {
      if (!token) return { rowsOk: rowsOk, result: { ok: false } };
      return fetch('/api/delete-account', { method: 'POST', headers: { Authorization: 'Bearer ' + token } })
        .then(function (r) { return r.json(); })
        .catch(function () { return { ok: false, reason: 'unreachable' }; })
        .then(function (result) { return { rowsOk: rowsOk, result: result || { ok: false } }; });
    }).then(function (r) {
      if (!r.rowsOk && !r.result.ok) {
        state.deleting = false;
        delNote('Could not reach your account. Nothing was deleted. Please try again.');
        return null;
      }
      if (!r.result.ok && r.result.reason === 'server_key_missing') {
        delNote('The history saved to this account is removed. The sign-in itself stays until the server key is set. This device is cleared.');
      }
      if (H()) H().removeParked(id);
      return signOutNow().then(function () {
        wipeLocal(id);
        location.reload();
      });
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
        outPendingNote();
        openSheet('acct-outsheet');
      }, true);
    }
    var row = document.getElementById('delete-account');
    if (row && !row.__echoAcct) {
      row.__echoAcct = true;
      row.addEventListener('click', function (e) {
        if (!signedInNow()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        delNote('');
        openSheet('acct-delsheet');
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
  privacySection();
  renderSavedSec();
  if (preview) startPreview();
  var profileBtn = document.getElementById('profile-open');
  if (profileBtn) profileBtn.addEventListener('click', function () { begin(false); });
  if (hasStoredSession() || authReturn()) begin(true);
  initWelcome();
  if (demo === 'invite') {
    var waited = 0;
    var t = setInterval(function () {
      waited++;
      var sp = document.getElementById('splash');
      if (inviteAllowed() && !(sp && !sp.hidden)) { clearInterval(t); availableMethods().then(inviteWhenCalm); }
      else if (waited > 120) clearInterval(t);
    }, 1000);
  }

  /* ?preview=…: label the page, fake a signed-in account for "member", then open the right screen once the splash is gone. */
  function startPreview() {
    if (preview === 'member') {
      state.session = { user: { email: 'sample.listener@example.com' } };
      root.__echoAccountState = 'signed_in';
      var q = '';
      try { q = new URLSearchParams(location.search).get('sync') || ''; } catch (e) {}
      state.sync = /^(pending|syncing|offline|failed)$/.test(q) ? q : 'synced';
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
      /* wait until the splash has finished fading (hidden), not just started: otherwise its logo ghosts through the profile cards */
      if (sp && !sp.hidden && ++tries < 100) return;
      clearInterval(t);
      try { if (typeof showView === 'function') showView('profile'); } catch (e) {}
      begin(false);
    }, 150);
  }

  root.__echoAccount = { isSignedIn: signedInNow };
})(typeof window !== 'undefined' ? window : this);
