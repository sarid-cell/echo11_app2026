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
  var STATUSES = { in_progress: 1, completed: 1, stopped: 1, unlimited: 1 };

  function create(getStore, now) {
    now = now || function () { return Date.now(); };
    var cur = null;
    var owner = null;

    function ls() { try { return getStore(); } catch (e) { return null; } }
    function get(k, d) {
      try { var v = ls().getItem(k); if (v == null) return d; var p = JSON.parse(v); return p == null ? d : p; } catch (e) { return d; }
    }
    function set(k, v) {
      try { if (v == null) ls().removeItem(k); else ls().setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; }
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

    function save(st, why) {
      if (!cur || cur.sec < MIN_SEC) return false;
      var list = all();
      var i = -1;
      for (var k = 0; k < list.length; k++) if (list[k] && list[k].id === cur.id) { i = k; break; }
      var old = i >= 0 ? list[i] : null;
      var e = {
        id: cur.id, name: cur.name, hz: cur.hz, cat: cur.cat, ts: cur.ts, end: now(),
        sec: Math.round(cur.sec), plan: cur.plan, st: st, why: why || null, min: minutes(cur.sec),
        upd: (old && old.upd || 0) + 1
      };
      var u = old && old.u || owner;
      if (u) e.u = u;
      if (old && old.syn) e.syn = old.syn;
      if (i >= 0) list[i] = e; else list.unshift(e);
      cur.lastSave = now();
      return write(list);
    }

    var api = {
      MIN_SEC: MIN_SEC,
      CAP: CAP,

      /* ── player ── */
      begin: function (meta, open) {
        if (cur) api.end('switch');
        meta = meta || {};
        var resume = open && open.hid && open.name === meta.name;
        cur = {
          id: resume ? String(open.hid) : uuid(),
          ts: resume && open.hts ? +open.hts : now(),
          sec: resume ? Math.max(0, +open.hsec || 0) : 0,
          name: String(meta.name || ''), hz: meta.hz || '', cat: meta.cat || 'binaural',
          plan: 0, recent: false, lastSave: 0
        };
        return cur.id;
      },
      plan: function (sec) { if (cur) cur.plan = isFinite(sec) && sec > 0 ? Math.round(sec) : 0; },
      add: function (d) {
        if (!cur || !(d > 0) || d > 3600) return;
        cur.sec += d;
        if (!cur.recent) { cur.recent = true; touchRecent(cur); }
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
        if (ok) {
          save(finalStatus(c.plan, kind === 'completed'), kind || 'exit');
          set('echo:last', { name: c.name, hz: c.hz, cat: c.cat, ts: now(), min: minutes(c.sec) });
        }
        cur = null;
        return { id: c.id, qualified: ok, sec: Math.round(c.sec) };
      },
      /* stored with echo:open, so "Resume" continues the same entry */
      openFields: function () { return cur ? { hid: cur.id, hts: cur.ts, hsec: Math.floor(cur.sec) } : {}; },
      current: function () { return cur ? { id: cur.id, sec: cur.sec } : null; },

      /* ── reading ── */
      all: all,
      recent: function () { var r = get(RECENT, []); return Array.isArray(r) ? r : []; },
      withMoods: function () {
        var moods = get(MOODS, {});
        return all().map(function (e) {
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
        var n = all().length;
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

      /* ── account sync (echo11-account.js) ── */
      setOwner: function (u) { owner = u || null; },
      owner: function () { return owner; },
      unsynced: unsynced,
      pendingCount: function (u) {
        return all().filter(function (e) { return e.u === u && unsynced(e); }).length + get(PARK + u, []).length;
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
        Object.keys(others).forEach(function (o) { api.park(o, others[o]); });
        var parked = get(PARK + u, []);
        if (Array.isArray(parked) && parked.length) {
          parked.forEach(function (p) {
            for (var i = 0; i < keep.length; i++) {
              if (keep[i].id === p.id) { if ((p.upd || 0) > (keep[i].upd || 0)) keep[i] = p; return; }
            }
            keep.push(p);
            restored++;
          });
          set(PARK + u, null);
        }
        var r = rollup();
        if (r && r.u !== u) set(ROLL, null);
        var t = get(TOTAL, null);
        if (t && t.u !== u) set(TOTAL, null);
        write(keep);
        owner = u;
        return { joined: joined, setAside: aside, restored: restored };
      },
      outbox: function (u) { return all().filter(function (e) { return e.u === u && unsynced(e); }); },
      ack: function (snap) {
        var map = {};
        (snap || []).forEach(function (s) { map[s.id] = s.upd; });
        var list = all();
        list.forEach(function (e) { if (map[e.id] != null) e.syn = map[e.id]; });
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
          minutes: minutes(e.sec),
          listened_seconds: Math.max(MIN_SEC, Math.round(e.sec)),
          planned_seconds: e.plan > 0 ? Math.round(e.plan) : null,
          status: STATUSES[e.st] ? e.st : 'stopped',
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
        if (count != null && isFinite(count)) set(TOTAL, { u: u, n: +count });
        return added;
      },
      /* Unsent entries of an account, kept apart until that account signs in here again. */
      park: function (u, entries) {
        if (!u) return 0;
        var src = entries || all().filter(function (e) { return e.u === u && unsynced(e); });
        if (!src.length) return 0;
        var parked = get(PARK + u, []);
        if (!Array.isArray(parked)) parked = [];
        src.forEach(function (e) {
          for (var i = 0; i < parked.length; i++) if (parked[i].id === e.id) { parked[i] = e; return; }
          parked.push(e);
        });
        set(PARK + u, parked);
        return src.length;
      },
      /* Remove an account's entries from this device (after park), keep the rest. */
      dropOwner: function (u) {
        if (!u) return;
        write(all().filter(function (e) { return e.u !== u; }));
        var r = rollup();
        if (r && r.u === u) set(ROLL, null);
        var t = get(TOTAL, null);
        if (t && t.u === u) set(TOTAL, null);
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
    return api;
  }

  if (typeof module !== 'undefined' && module.exports && typeof document === 'undefined') {
    module.exports = { create: create };
    return;
  }
  root.EchoHistory = create(function () { return root.localStorage; });

  /* Profile → History shows 50 sessions, then 50 more per tap. */
  if (root.document) {
    root.document.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('#hist-more');
      if (!b) return;
      root.__echoHistShow = (root.__echoHistShow || 50) + 50;
      try { if (typeof root.renderProfile === 'function') root.renderProfile(); } catch (err) {}
    });
  }
})(typeof window !== 'undefined' ? window : this);
