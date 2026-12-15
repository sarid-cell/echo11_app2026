/* Listening history (Step H). Everything here stays on the device; echo11-account.js
   uploads the qualifying sessions for people who chose a free account.

   Two lists:
   - Recently played (echo:recent): any session where sound actually ran, even 10 seconds.
     The last 10, kept on this device only, never synced.
   - Listening history (echo:history): sessions with at least 60 seconds of real playback
     (pauses excluded). This is what counts for streaks, minutes and sessions, and what syncs.

   Each history entry: { id, name, hz, cat, ts (start), end, sec (real seconds), plan
   (planned seconds, 0 = no time limit), st, why, min, u (account it belongs to, if any),
   upd (local change counter), syn (the upd value the account last accepted) }.
   st: in_progress | completed | stopped (ended before the planned length) | unlimited
   (no time limit; never "completed").

   Saved as it goes: at 60 seconds, then every 30 seconds and on pause, lock or close.
   An entry left "in progress" by a closed tab is finished on the next start.

   Mood (calmer / same / sharper) lives in echo:moods, keyed by entry id, on this device
   only. It is never part of an entry, a sync row or an analytics event.

   Ownership: an entry belongs to the account that was signed in when it began (u), or to
   no one (a guest entry). That never changes while it is written: if the sign-in ends while
   sound plays, the sound goes on and the entry keeps its owner; its saves go to that
   account's set-aside list (echo:parked:<id>), never to the guest list and never to another
   account. Guest entries join the first account that signs in, as before.

   24 hours per entry: when real playback reaches 86,400 s the entry closes ("no time limit")
   and, if the sound goes on, a new entry continues. Longer entries from before are split on
   the next start. Every entry fits the account's database rule.

   Storage: every write reports whether it worked. An entry the browser refused to store is
   held in memory for this page (and still uploaded for signed-in people); end() says
   saved:false. Nothing is reported as safe that is not.

   Size: the device keeps about 500 entries. Only entries the account has already accepted
   are trimmed past that (they stay in the account), and their count, minutes and days are
   kept in a small summary so the stats stay right. Guest history is never trimmed, and an
   entry that has not reached the account is never dropped. */
(function (root) {
  var KEY = 'echo:history';
  var RECENT = 'echo:recent';
  var MOODS = 'echo:moods';
  var ROLL = 'echo:histRollup';
  var TOTAL = 'echo:histTotal';
  var VER = 'echo:histV';
  var PARK = 'echo:parked:';
  var CAP = 500;
  var MIN_SEC = 60;
  var SAVE_MS = 30000;
  var RECENT_MAX = 10;
  var MOOD_MAX = 600;
  var DAY_SEC = 86400;            /* one entry holds at most 24 h of real playback */
  var LIMIT_RETRY_MS = 86400000;  /* an entry refused for the account limit is tried again after a day */
  var STATUSES = { in_progress: 1, completed: 1, stopped: 1, unlimited: 1 };

  function create(getStore, now) {
    now = now || function () { return Date.now(); };
    var cur = null;
    var owner = null;
    var held = {};        /* id -> entry the browser refused to store (this page only) */
    var writeFailed = 0;  /* failed writes since the page opened */
    var askedPersist = false;
    var hook = null;      /* called when an entry could only be held in memory */
    var earlier = [];     /* account sessions older than the device keeps, loaded on request */

    function ls() { try { return getStore(); } catch (e) { return null; } }
    function get(k, d) {
      try { var v = ls().getItem(k); if (v == null) return d; var p = JSON.parse(v); return p == null ? d : p; } catch (e) { return d; }
    }
    function set(k, v) {
      try { if (v == null) ls().removeItem(k); else ls().setItem(k, JSON.stringify(v)); return true; } catch (e) { writeFailed++; return false; }
    }
    function storageWorks() {
      try { var s = ls(); s.setItem('echo:wtest', '1'); var ok = s.getItem('echo:wtest') === '1'; s.removeItem('echo:wtest'); return ok; } catch (e) { return false; }
    }
    var storageOk = storageWorks();
    /* The account stored in this browser (Supabase keeps it under sb-<project>-auth-token), so
       its history shows from the first paint, before the sign-in library has loaded. The account
       module confirms or clears this as soon as it knows. */
    function storedUid() {
      try {
        var s = ls();
        for (var i = 0; i < s.length; i++) {
          var k = s.key(i);
          if (!k || k.indexOf('sb-') !== 0 || k.indexOf('auth-token') < 0) continue;
          var v = JSON.parse(s.getItem(k) || 'null');
          var u = v && (v.user || v.currentSession && v.currentSession.user);
          if (u && u.id) return String(u.id);
        }
      } catch (e) {}
      return null;
    }

    function uuid() {
      try { if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID(); } catch (e) {}
      var s = '';
      for (var i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
      return s.slice(0, 8) + '-' + s.slice(8, 12) + '-4' + s.slice(13, 16) + '-a' + s.slice(17, 20) + '-' + s.slice(20, 32);
    }

    function minutes(sec) { return Math.max(1, Math.round((sec || 0) / 60)); }
    function dayKey(ts) { var d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
    function byTs(a, b) { return (b.ts || 0) - (a.ts || 0); }
    function unsynced(e) { return !e.syn || e.syn !== e.upd; }
    function same(a, b) { return (a || null) === (b || null); }
    /* refused by the account for this exact version: not sent again (the limit: after a day) */
    function rejected(e) {
      return !!(e.rej && e.rej === e.upd && (e.rejWhy !== 'limit' || now() - (e.rejAt || 0) < LIMIT_RETRY_MS));
    }

    /* An entry longer than 24 h becomes 24 h pieces with stable ids (id, id~2, id~3 …), so two
       devices or two runs make the same pieces. Nothing is dropped. */
    function splitLong(e) {
      if (!e || !(e.sec > DAY_SEC)) return [e];
      var total = Math.round(e.sec);
      var sizes = [];
      for (var left = total; left > 0; left -= DAY_SEC) sizes.push(Math.min(DAY_SEC, left));
      var n = sizes.length;
      if (sizes[n - 1] < MIN_SEC) {            /* keep every piece countable: the last one gets 60 s */
        sizes[n - 2] -= MIN_SEC - sizes[n - 1];
        sizes[n - 1] = MIN_SEC;
      }
      var out = [];
      var start = e.ts;
      sizes.forEach(function (part, i) {
        var p = Object.assign({}, e, {
          id: i === 0 ? e.id : e.id + '~' + (i + 1),
          ts: start, sec: part, min: minutes(part), plan: 0, st: 'unlimited',
          why: i === 0 ? (e.why || 'split') : 'split', upd: (e.upd || 0) + 1
        });
        delete p.syn; delete p.rej; delete p.rejWhy; delete p.rejAt;
        start += part * 1000;
        p.end = i < n - 1 ? start : Math.max(start, e.end || start);
        out.push(p);
      });
      return out;
    }
    function splitAll(list) {
      var out = [];
      var changed = false;
      (list || []).forEach(function (e) {
        var parts = splitLong(e);
        if (parts.length !== 1 || parts[0] !== e) changed = true;
        out.push.apply(out, parts);
      });
      return { list: out, changed: changed };
    }
    function finalStatus(plan, completed) { return completed && plan > 0 ? 'completed' : plan > 0 ? 'stopped' : 'unlimited'; }

    /* Old entries ({name,hz,cat,min,ts,feel,completed}) become v2 entries once. Their id is the
       old sync key (ts|name), so nothing already uploaded is uploaded twice. Mood moves out. */
    function migrate() {
      var list = get(KEY, []);
      if (!Array.isArray(list)) list = [];
      var moods = get(MOODS, {});
      var changed = false;
      var out = [];
      list.forEach(function (h) {
        if (!h || !h.name || h.ts == null) { changed = true; return; }
        if (h.id && h.sec != null) {
          if (h.feel !== undefined) { if (h.feel) moods[h.id] = { feel: String(h.feel), ts: h.ts }; delete h.feel; changed = true; }
          out.push(h);
          return;
        }
        changed = true;
        var sec = (parseInt(h.min, 10) || 0) * 60;
        if (sec < MIN_SEC) return;           /* never counted before either */
        var id = String(h.ts) + '|' + String(h.name);
        if (h.feel) moods[id] = { feel: String(h.feel), ts: h.ts };
        out.push({
          id: id, name: String(h.name), hz: h.hz || '', cat: h.cat || 'binaural',
          ts: h.ts - sec * 1000, end: h.ts, sec: sec, plan: sec, st: 'completed', why: 'legacy',
          min: minutes(sec), upd: 1
        });
      });
      var sp = splitAll(out);
      if (sp.changed) { out = sp.list; changed = true; }
      /* nothing is playing while the page starts: finish entries a closed tab left open */
      out.forEach(function (e) {
        if (e.st === 'in_progress') {
          e.st = finalStatus(e.plan, false);
          e.why = 'closed';
          e.upd = (e.upd || 0) + 1;
          changed = true;
        }
      });
      if (changed) { out.sort(byTs); set(KEY, out); set(MOODS, moods); }
      if (get(VER, 0) !== 2) set(VER, 2);
    }

    function all() {
      var list = get(KEY, []);
      return Array.isArray(list) ? list : [];
    }
    /* what this person may see: guest entries and the signed-in account's own, plus anything
       held in memory for them. Another account's entries never show. */
    function visible() {
      var list = all().filter(function (e) { return !e.u || e.u === owner; });
      var ids = {};
      list.forEach(function (e) { ids[e.id] = 1; });
      Object.keys(held).forEach(function (id) {
        var e = held[id];
        if (!ids[id] && (!e.u || e.u === owner)) list.push(e);
      });
      return list.sort(byTs);
    }
    function parkedOf(u) { var p = get(PARK + u, []); return Array.isArray(p) ? p : []; }

    /* Ask the browser to keep this site's storage, once, when there is history worth keeping.
       Only where no permission prompt appears (Firefox asks the person, so it is skipped). */
    function askPersist() {
      if (askedPersist) return;
      askedPersist = true;
      try {
        var nav = root.navigator;
        if (!nav || !nav.storage || !nav.storage.persist || /firefox/i.test(nav.userAgent || '')) return;
        nav.storage.persisted().then(function (on) { if (!on) return nav.storage.persist(); }).catch(function () {});
      } catch (e) {}
    }

    function rollup() { return get(ROLL, null); }

    /* Past CAP: drop only entries the account already has (they stay there), and only for
       the account on this device. Their totals go to the summary. */
    function trim(list) {
      if (list.length <= CAP) return list;
      var keep = list.slice(0, CAP);
      var roll = rollup();
      list.slice(CAP).forEach(function (e) {
        if (e.u && !unsynced(e) && e.st !== 'in_progress' && (!roll || roll.u === e.u)) {
          roll = roll || { u: e.u, n: 0, sec: 0, days: {} };
          roll.n++;
          roll.sec += e.sec || 0;
          roll.days[dayKey(e.ts)] = 1;
        } else keep.push(e);
      });
      if (roll) set(ROLL, roll);
      return keep;
    }

    function write(list) {
      list.sort(byTs);
      return set(KEY, trim(list));
    }

    function touchRecent(c) {
      var list = get(RECENT, []);
      if (!Array.isArray(list)) list = [];
      list = list.filter(function (r) { return r && r.id !== c.id; });
      list.unshift({ id: c.id, name: c.name, hz: c.hz, cat: c.cat, ts: c.ts, sec: Math.round(c.sec) });
      set(RECENT, list.slice(0, RECENT_MAX));
    }

    function findIn(list, id) {
      for (var k = 0; k < list.length; k++) if (list[k] && list[k].id === id) return k;
      return -1;
    }

    /* Writes the current entry. Its owner was fixed when it began: if that account is no longer
       the one signed in here, the entry goes to that account's set-aside list instead. If the
       browser refuses the write, the entry is held in memory. Returns true only when stored. */
    function save(st, why) {
      if (!cur || cur.sec < MIN_SEC) return false;
      var toPark = !!(cur.u && cur.u !== owner);
      var list = toPark ? parkedOf(cur.u) : all();
      var i = findIn(list, cur.id);
      var old = i >= 0 ? list[i] : null;
      if (!toPark && old && !same(old.u, cur.u)) { cur.blocked = true; return false; }   /* never rewrite another owner's entry */
      var e = {
        id: cur.id, name: cur.name, hz: cur.hz, cat: cur.cat, ts: cur.ts, end: now(),
        sec: Math.min(DAY_SEC, Math.round(cur.sec)), plan: cur.plan, st: st, why: why || null, min: minutes(cur.sec),
        upd: Math.max(old && old.upd || 0, held[cur.id] && held[cur.id].upd || 0, cur.upd || 0) + 1
      };
      if (cur.u) e.u = cur.u;
      var prev = old || held[cur.id];
      if (prev && prev.syn) e.syn = prev.syn;
      cur.upd = e.upd;
      cur.lastSave = now();
      if (i >= 0) list[i] = e; else list.unshift(e);
      var ok = toPark ? set(PARK + cur.u, list) : write(list);
      if (ok) delete held[e.id];
      else {
        held[e.id] = e;
        try { if (hook) hook(e); } catch (err) {}
      }
      cur.saved = ok;
      return ok;
    }

    var api = {
      MIN_SEC: MIN_SEC,
      CAP: CAP,
      DAY_SEC: DAY_SEC,

      /* ── player ── */
      begin: function (meta, open) {
        if (cur) api.end('switch');
        meta = meta || {};
        var resume = !!(open && open.hid && open.name === meta.name);
        if (resume) {
          /* continue the same entry only for the same owner: a resume point left by another
             account (or by a guest whose entry was not joined) starts a new entry */
          var found = null;
          all().forEach(function (e) { if (e && e.id === String(open.hid)) found = e; });
          /* no hu: a resume point from a guest (or from before this field existed, when sign-in
             was not public), which joins the account like every guest entry */
          resume = found ? same(found.u, owner) : (!open.hu || open.hu === owner);
          if (resume && +open.hsec >= DAY_SEC) resume = false;
        }
        cur = {
          id: resume ? String(open.hid) : uuid(),
          ts: resume && open.hts ? +open.hts : now(),
          sec: resume ? Math.max(0, +open.hsec || 0) : 0,
          name: String(meta.name || ''), hz: meta.hz || '', cat: meta.cat || 'binaural',
          plan: 0, recent: false, lastSave: 0, u: owner || null, upd: 0
        };
        return cur.id;
      },
      plan: function (sec) { if (cur) cur.plan = isFinite(sec) && sec > 0 ? Math.round(sec) : 0; },
      add: function (d) {
        if (!cur || !(d > 0) || d > 3600) return;
        cur.sec += d;
        if (!cur.recent) { cur.recent = true; touchRecent(cur); }
        if (cur.sec >= DAY_SEC) {
          /* 24 h of real playback: close this entry and go on in a new one, same owner */
          /* the new entry starts with 60 s, so even a short tail counts and nothing is lost */
          var carry = cur.sec - (DAY_SEC - MIN_SEC);
          var c = cur;
          c.sec = DAY_SEC - MIN_SEC;
          save(finalStatus(0, false), 'split');
          cur = {
            id: uuid(), ts: now() - carry * 1000, sec: carry, name: c.name, hz: c.hz, cat: c.cat,
            plan: 0, recent: true, lastSave: 0, u: c.u, upd: 0
          };
        }
      },
      tick: function () {
        if (cur && cur.sec >= MIN_SEC && (!cur.lastSave || now() - cur.lastSave >= SAVE_MS)) save('in_progress');
      },
      checkpoint: function () { if (cur && cur.sec >= MIN_SEC) save('in_progress'); },
      /* kind: completed (the planned length was reached) | exit | switch */
      end: function (kind) {
        if (!cur) return null;
        var c = cur;
        if (c.recent) touchRecent(c);
        var ok = c.sec >= MIN_SEC;
        var saved = false;
        if (ok) {
          saved = save(finalStatus(c.plan, kind === 'completed'), kind || 'exit');
          set('echo:last', { name: c.name, hz: c.hz, cat: c.cat, ts: now(), min: minutes(c.sec) });
          askPersist();
        }
        cur = null;
        return { id: c.id, qualified: ok, saved: saved, sec: Math.round(c.sec), owner: c.u || null };
      },
      /* stored with echo:open, so "Resume" continues the same entry (for the same owner) */
      openFields: function () { return cur ? { hid: cur.id, hts: cur.ts, hsec: Math.floor(cur.sec), hu: cur.u || null } : {}; },
      current: function () { return cur ? { id: cur.id, sec: cur.sec, u: cur.u || null } : null; },

      /* ── reading ── */
      all: all,
      visible: visible,
      recent: function () { var r = get(RECENT, []); return Array.isArray(r) ? r : []; },
      withMoods: function () {
        var moods = get(MOODS, {});
        return visible().map(function (e) {
          var m = moods[e.id];
          return m && m.feel ? Object.assign({}, e, { feel: m.feel }) : e;
        });
      },
      moodFor: function (id) { var m = get(MOODS, {})[id]; return m && m.feel || null; },
      setMood: function (id, feel) {
        if (!id) return;
        var moods = get(MOODS, {});
        if (feel) moods[id] = { feel: String(feel).slice(0, 20), ts: now() };
        else delete moods[id];
        var ids = Object.keys(moods);
        if (ids.length > MOOD_MAX) {
          ids.sort(function (a, b) { return (moods[a].ts || 0) - (moods[b].ts || 0); })
            .slice(0, ids.length - MOOD_MAX).forEach(function (k) { delete moods[k]; });
        }
        set(MOODS, moods);
      },
      /* sessions in total: on the device plus the trimmed summary, or the account's count if higher */
      total: function () {
        var n = visible().length;
        var r = rollup();
        if (r && (!owner || r.u === owner)) n += r.n || 0;
        var t = get(TOTAL, null);
        if (t && owner && t.u === owner && t.n > n) n = t.n;
        return n;
      },
      rollupDays: function () {
        var r = rollup();
        return r && (!owner || r.u === owner) ? Object.keys(r.days || {}).map(Number) : [];
      },

      /* the account's own totals and streaks (listening_summary), for the signed-in account */
      summary: function () {
        var t = get(TOTAL, null);
        return t && owner && t.u === owner ? t : null;
      },
      setSummary: function (u, s) {
        if (!u || !s) return;
        set(TOTAL, { u: u, n: +s.sessions || 0, sec: +s.listened_seconds || 0, streak: +s.current_streak || 0,
          best: +s.best_streak || 0, last: s.last_active_day || null, at: now() });
      },
      /* older sessions read from the account past what this device keeps (memory only) */
      earlier: function () { return earlier.filter(function (e) { return e.u === owner; }); },
      addEarlier: function (rows, u) {
        var have = {};
        visible().concat(earlier).forEach(function (e) { have[e.id] = 1; });
        var n = 0;
        (rows || []).forEach(function (r) {
          var e = api.fromRow(r, u);
          if (e && !have[e.id]) { have[e.id] = 1; earlier.push(e); n++; }
        });
        earlier.sort(byTs);
        return n;
      },
      storageOk: function () { return storageOk; },
      /* entries the browser refused to store (memory only), and whether any write failed */
      health: function (u) {
        var h = Object.keys(held).map(function (id) { return held[id]; });
        return {
          writeFailed: writeFailed,
          held: h.filter(function (e) { return same(e.u, u); }).length,
          heldUnsent: h.filter(function (e) { return same(e.u, u) && unsynced(e); }).length
        };
      },
      onHeld: function (fn) { hook = fn; },

      /* ── account sync (echo11-account.js) ── */
      setOwner: function (u) { owner = u || null; },
      owner: function () { return owner; },
      unsynced: unsynced,
      pendingCount: function (u) {
        var ids = {};
        all().forEach(function (e) { if (e.u === u && unsynced(e) && !rejected(e)) ids[e.id] = 1; });
        parkedOf(u).forEach(function (e) { if (!rejected(e)) ids[e.id] = 1; });
        Object.keys(held).forEach(function (id) { var e = held[id]; if (e.u === u && unsynced(e)) ids[id] = 1; });
        return Object.keys(ids).length;
      },
      /* entries the account refused: { data: n, limit: n } */
      rejectedCount: function (u) {
        var out = { data: 0, limit: 0 };
        all().concat(parkedOf(u)).forEach(function (e) {
          if (e.u === u && rejected(e)) out[e.rejWhy === 'limit' ? 'limit' : 'data']++;
        });
        return out;
      },
      markRejected: function (ids, why) {
        var map = {};
        (ids || []).forEach(function (id) { map[id] = 1; });
        var list = all();
        list.forEach(function (e) { if (map[e.id]) { e.rej = e.upd; e.rejWhy = why || 'data'; e.rejAt = now(); } });
        Object.keys(held).forEach(function (id) { var e = held[id]; if (map[id]) { e.rej = e.upd; e.rejWhy = why || 'data'; e.rejAt = now(); } });
        write(list);
      },
      /* First sign-in on this device: guest entries join the account. Another account's
         unsent entries are set aside for it (not shown, not uploaded to this one). */
      claim: function (u) {
        if (!u) return { joined: 0, setAside: 0, restored: 0 };
        var joined = 0, aside = 0, restored = 0;
        var keep = [];
        var others = {};
        all().forEach(function (e) {
          if (!e.u) { e.u = u; e.syn = 0; joined++; keep.push(e); }
          else if (e.u === u) keep.push(e);
          else if (unsynced(e)) { (others[e.u] = others[e.u] || []).push(e); aside++; }
        });
        /* another account's unsent entries: set aside for it; if the browser cannot store that,
           they stay in the list (hidden, never uploaded here) rather than being lost */
        Object.keys(others).forEach(function (o) { if (!api.park(o, others[o])) keep = keep.concat(others[o]); });
        Object.keys(held).forEach(function (id) { if (!held[id].u) { held[id].u = u; held[id].syn = 0; } });
        if (cur && !cur.u) cur.u = u;          /* a guest session playing now joins, like every guest entry */
        var parked = splitAll(parkedOf(u)).list;
        if (parked.length) {
          parked.forEach(function (p) {
            for (var i = 0; i < keep.length; i++) {
              if (keep[i].id === p.id) { if ((p.upd || 0) > (keep[i].upd || 0)) keep[i] = p; return; }
            }
            keep.push(p);
            restored++;
          });
        }
        var r = rollup();
        if (r && r.u !== u) set(ROLL, null);
        var t = get(TOTAL, null);
        if (t && t.u !== u) set(TOTAL, null);
        /* the set-aside list is removed only once the joined list is stored */
        if (write(keep) && parked.length) set(PARK + u, null);
        earlier = [];
        owner = u;
        return { joined: joined, setAside: aside, restored: restored };
      },
      outbox: function (u) {
        var list = all().filter(function (e) { return e.u === u && unsynced(e) && !rejected(e); });
        var ids = {};
        list.forEach(function (e) { ids[e.id] = 1; });
        Object.keys(held).forEach(function (id) {
          var e = held[id];
          if (!ids[id] && e.u === u && unsynced(e) && !rejected(e)) list.push(e);
        });
        return list;
      },
      ack: function (snap) {
        var map = {};
        (snap || []).forEach(function (s) { map[s.id] = s.upd; });
        var list = all();
        list.forEach(function (e) { if (map[e.id] != null && e.upd === map[e.id]) { e.syn = map[e.id]; delete e.rej; delete e.rejWhy; delete e.rejAt; } });
        Object.keys(held).forEach(function (id) { if (map[id] != null && held[id].upd === map[id]) held[id].syn = map[id]; });
        write(list);
      },
      toRow: function (e, u) {
        var start = new Date(e.ts);
        var end = new Date(e.end || e.ts);
        return {
          user_id: u,
          client_key: String(e.id).slice(0, 80),
          name: String(e.name).slice(0, 80),
          hz: e.hz ? String(e.hz).slice(0, 40) : null,
          category: e.cat ? String(e.cat).slice(0, 40) : null,
          minutes: minutes(Math.min(DAY_SEC, e.sec)),
          listened_seconds: Math.min(DAY_SEC, Math.max(MIN_SEC, Math.round(e.sec))),
          planned_seconds: e.plan > 0 && e.plan <= DAY_SEC ? Math.max(MIN_SEC, Math.round(e.plan)) : null,
          status: STATUSES[e.st] && !(e.st === 'completed' && !(e.plan > 0 && e.plan <= DAY_SEC)) ? e.st : (e.plan > 0 ? 'stopped' : 'unlimited'),
          listened_at: start.toISOString(),
          ended_at: end.toISOString()
        };
      },
      fromRow: function (r, u) {
        var ts = Date.parse(r.listened_at);
        if (!r || !r.client_key || !r.name || isNaN(ts)) return null;
        var sec = r.listened_seconds != null ? +r.listened_seconds : (+r.minutes || 0) * 60;
        if (sec < MIN_SEC) return null;
        var end = Date.parse(r.ended_at || '');
        return {
          id: String(r.client_key), name: String(r.name), hz: r.hz || '', cat: r.category || 'binaural',
          ts: ts, end: isNaN(end) ? ts + sec * 1000 : end, sec: sec,
          plan: r.planned_seconds ? +r.planned_seconds : 0,
          st: STATUSES[r.status] ? r.status : 'completed', why: null, min: minutes(sec),
          u: u, upd: 1, syn: 1
        };
      },
      /* Pulled rows join by id. Never replaces an entry that has not reached the account yet. */
      merge: function (rows, u, count) {
        var list = all();
        var idx = {};
        list.forEach(function (e, i) { idx[e.id] = i; });
        var added = 0;
        (rows || []).forEach(function (r) {
          var e = api.fromRow(r, u);
          if (!e) return;
          var i = idx[e.id];
          if (i == null) { idx[e.id] = list.length; list.push(e); added++; return; }
          var l = list[i];
          if (l.u && l.u !== u) return;
          if (unsynced(l)) return;
          e.upd = l.upd || 1;
          e.syn = e.upd;
          e.why = l.why || null;
          list[i] = e;
        });
        write(list);
        if (count != null && isFinite(count)) {
          var prev = get(TOTAL, null);
          set(TOTAL, Object.assign({}, prev && prev.u === u ? prev : {}, { u: u, n: +count }));
        }
        return added;
      },
      /* Unsent entries of an account, kept apart until that account signs in here again. */
      park: function (u, entries) {
        if (!u) return 0;
        var src = entries || all().filter(function (e) { return e.u === u && unsynced(e); })
          .concat(Object.keys(held).map(function (id) { return held[id]; }).filter(function (e) { return e.u === u && unsynced(e); }));
        if (!src.length) return 0;
        var parked = get(PARK + u, []);
        if (!Array.isArray(parked)) parked = [];
        src.forEach(function (e) {
          for (var i = 0; i < parked.length; i++) if (parked[i].id === e.id) { if ((e.upd || 0) >= (parked[i].upd || 0)) parked[i] = e; return; }
          parked.push(e);
        });
        /* false when the browser refused: the caller must not remove the originals */
        return set(PARK + u, parked) ? src.length : false;
      },
      /* entries of u still waiting: on the device list, set aside, or held in memory */
      unsentCount: function (u) { return api.pendingCount(u); },
      /* Remove an account's entries from this device (after park), keep the rest. */
      dropOwner: function (u) {
        if (!u) return;
        write(all().filter(function (e) { return e.u !== u; }));
        var r = rollup();
        if (r && r.u === u) set(ROLL, null);
        var t = get(TOTAL, null);
        if (t && t.u === u) set(TOTAL, null);
        earlier = [];
        if (owner === u) owner = null;
      },
      removeParked: function (u) { if (u) set(PARK + u, null); },
      /* the small status in Profile → History */
      label: function (st) {
        return st === 'completed' ? ' · completed' : st === 'stopped' ? ' · ended early'
          : st === 'unlimited' ? ' · no time limit' : st === 'in_progress' ? ' · in progress' : '';
      },
      keys: { history: KEY, recent: RECENT, moods: MOODS, rollup: ROLL, total: TOTAL, version: VER, parkedPrefix: PARK }
    };

    migrate();
    owner = storedUid();
    if (all().length) askPersist();
    return api;
  }

  if (typeof module !== 'undefined' && module.exports && typeof document === 'undefined') {
    module.exports = { create: create };
    return;
  }
  root.EchoHistory = create(function () { return root.localStorage; });

  /* Profile → History shows 50 sessions, then 50 more per tap. Past what this device keeps,
     a signed-in account's older sessions are read from the account (echo11-account.js). */
  if (root.document) {
    root.document.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('#hist-more');
      if (!b || b.disabled) return;
      root.__echoHistShow = (root.__echoHistShow || 50) + 50;
      var render = function () { try { if (typeof root.renderProfile === 'function') root.renderProfile(); } catch (err) {} };
      var H = root.EchoHistory;
      var have = H ? H.visible().length + H.earlier().length : 0;
      if (have < root.__echoHistShow && typeof root.__echoLoadEarlier === 'function') {
        b.disabled = true;
        b.textContent = 'Loading earlier sessions…';
        root.__echoLoadEarlier().then(render, render);
      } else render();
    });
  }
})(typeof window !== 'undefined' ? window : this);
