/* ECHO.11 · 2027 structure: checkpoint 1 (Home → Listen → Player) and
   checkpoint 2 (Dial, Gallery, Science).
   Presentation only. Playback, history, sync, consent and analytics stay in the
   existing scripts; this file calls their public hooks (showView,
   __echoOpenPlayer, __echoStopPlayer, EchoHistory) and mirrors their state. */
(function () {
  'use strict';
  var device = document.querySelector('.device');
  if (!device || device.getAttribute('data-ui') !== '2027' || !window.ECHO) return;
  var $ = function (id) { return document.getElementById(id); };
  var FREQS = window.ECHO.FREQS || [];
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- navigation: five destinations ---------- */
  if (window.views && window.tabFor) {
    window.views.listen = 'view-listen';
    window.views.sleep = 'view-sleep';
    window.views.breathe = 'view-breathe';
    window.views.silence = 'view-silence';
    window.tabFor.listen = window.tabFor.library = window.tabFor.gallery = 'listen';
    window.tabFor.sleep = 'sleep';
    window.tabFor.breathe = 'breathe';
    window.tabFor.silence = 'silence';
    window.tabFor.science = null;
  }
  function go(name) { if (typeof window.showView === 'function') window.showView(name); }
  function markTabs() {
    var cur = (window.tabFor || {})[device.getAttribute('data-screen')] || null;
    document.querySelectorAll('.u-tabbar .tab').forEach(function (t) {
      if (t.dataset.tab === cur) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
  }
  new MutationObserver(function () { markTabs(); heroPlayback(); }).observe(device, { attributes: true, attributeFilter: ['data-screen'] });

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-go]');
    if (!b || !device.contains(b)) return;
    var dest = b.getAttribute('data-go').split(':');
    if (dest[0] === 'listen' && dest[1]) setFilter(dest[1]);
    else if (dest[0] === 'listen' && b.closest('.u-seg')) { /* keep the current filter */ }
    go(dest[0]);
    if (dest[0] === 'profile' && dest[1] && window.echoProfile) window.echoProfile.open(dest[1], true);
  });

  /* ---------- frequencies: intent, band and playback route ---------- */
  var INTENT = {
    focus: ['Alpha Clarity', 'Beta Focus', 'SMR Steady', 'Gamma Insight', 'The Genius Point'],
    sleep: ['Deep Renewal', 'Delta Sleep', 'Lucid Theta', 'Theta Drift']
  };
  function band(f) {
    if (f.cat === 'tone') return 'Tone';
    var v = parseFloat(f.hz) || 10;
    return v < 4 ? 'Delta' : v < 8 ? 'Theta' : v < 13 ? 'Alpha' : v <= 30 ? 'Beta' : 'Gamma';
  }
  function inIntent(f, k) {
    if (k === 'all') return true;
    if (k === 'hp') return f.cat !== 'tone';
    if (k === 'speaker') return f.cat === 'tone';
    if (k === 'calm') return f.cat === 'tone' || band(f) === 'Alpha' || f.n === 'Schumann';
    return (INTENT[k] || []).indexOf(f.n) >= 0;
  }
  function thumb(f) { return 'img/thumb/' + String(f.img || '').replace(/^img\//, '').replace(/\.[a-z]+$/, '') + '.webp'; }
  var HP = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3.5" y="14" width="4" height="6.5" rx="1.6"/><rect x="16.5" y="14" width="4" height="6.5" rx="1.6"/></svg>';
  var SPK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10"/></svg>';
  var PLAY = '<svg class="u-fplay" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function row(f) {
    var hp = f.cat !== 'tone';
    return '<li><button type="button" class="u-frow" data-fname="' + esc(f.n) + '" data-fhz="' + esc(f.hz) + '" data-fcat="' + esc(f.cat) + '">' +
      '<img class="u-fimg" src="' + thumb(f) + '" alt="" width="192" height="192" decoding="async" loading="lazy" />' +
      '<span class="u-ftext"><b>' + esc(f.n) + '</b><span class="u-fmeta">' + esc(f.hz) + ' · ' + band(f) +
      '<i aria-hidden="true">·</i>' + (hp ? HP + ' Headphones' : SPK + ' Any speaker') + '</span></span>' + PLAY + '</button></li>';
  }
  var ORDER = ['Alpha Clarity', 'Theta Drift', 'Gamma Insight', 'Beta Focus', 'Schumann', 'The Heart', 'The Universe'];
  var sorted = FREQS.slice().sort(function (a, b) {
    var ia = ORDER.indexOf(a.n), ib = ORDER.indexOf(b.n);
    if (ia < 0) ia = 99 + FREQS.indexOf(a);
    if (ib < 0) ib = 99 + FREQS.indexOf(b);
    return ia - ib;
  });
  var filter = 'all';
  function setFilter(k) {
    filter = k;
    document.querySelectorAll('#view-listen .u-chip').forEach(function (c) { c.setAttribute('aria-pressed', String(c.dataset.filter === k)); });
    var list = sorted.filter(function (f) { return inIntent(f, k); });
    $('u-flist').innerHTML = list.map(row).join('');
    var chip = document.querySelector('#view-listen .u-chip[data-filter="' + k + '"]');
    $('u-count').textContent = k === 'all' ? '' : list.length + ' frequencies · ' + (chip ? chip.textContent : '');
    if (chip && chip.scrollIntoView && k !== 'all') try { chip.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) {}
  }
  document.querySelectorAll('#view-listen .u-chip').forEach(function (c) {
    c.addEventListener('click', function () { setFilter(c.dataset.filter); });
  });
  setFilter('all');
  var sl = $('u-sleep-list');
  if (sl) sl.innerHTML = sorted.filter(function (f) { return inIntent(f, 'sleep'); }).sort(function (a, b) { return parseFloat(a.hz) - parseFloat(b.hz); }).map(row).join('');

  document.addEventListener('click', function (e) {
    var r = e.target.closest && e.target.closest('.u-frow');
    if (!r || typeof window.__echoOpenPlayer !== 'function') return;
    window.__echoOpenPlayer({ freq: { name: r.dataset.fname, hz: r.dataset.fhz, cat: r.dataset.fcat } });
  });

  /* ---------- S12 Breathe: choose here, then run the existing Calm reset (same timer, same events) ---------- */
  var BR_PAT = { calm: { sec: 10, meta: 'In 4 · out 6' }, box: { sec: 16, meta: 'Box · 4 counts with holds' }, 478: { sec: 19, meta: '4-7-8 · in, hold, out' } };
  var BR_SUB = { in: 'gently through the nose', out: 'slowly, a long exhale', hold: 'hold softly', holdout: 'rest, then breathe in' };
  function brGet(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } }
  function brSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  var brPat = brGet('echo:u:breathPat', 'calm'), brMin = brGet('echo:u:breathMin', '3');
  if (!BR_PAT[brPat]) brPat = 'calm';
  if (['1', '3', '5'].indexOf(brMin) < 0) brMin = '3';
  function brRadios(group, attr, val, onPick) {
    if (!group) return;
    var list = Array.prototype.slice.call(group.querySelectorAll('[role=radio]'));
    function pick(b, focus) {
      list.forEach(function (x) { var on = x === b; x.setAttribute('aria-checked', on ? 'true' : 'false'); x.tabIndex = on ? 0 : -1; });
      if (focus) b.focus();
      onPick(b.getAttribute(attr));
    }
    list.forEach(function (b) { if (b.getAttribute(attr) === val) pick(b, false); });
    group.addEventListener('click', function (e) { var b = e.target.closest('[role=radio]'); if (b) pick(b, false); });
    group.addEventListener('keydown', function (e) {
      var b = e.target.closest('[role=radio]'); if (!b) return;
      var d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!d) return; e.preventDefault();
      pick(list[(list.indexOf(b) + d + list.length) % list.length], true);
    });
  }
  function brMeta() {
    var t = BR_PAT[brPat].meta + ' · ' + brMin + (brMin === '1' ? ' minute' : ' minutes');
    setText('u-br-meta', t);
  }
  brRadios($('u-br-pats'), 'data-p', brPat, function (v) { brPat = v; brSet('echo:u:breathPat', v); brMeta(); });
  brRadios($('u-br-mins'), 'data-m', brMin, function (v) { brMin = v; brSet('echo:u:breathMin', v); brMeta(); });
  var tone = $('u-br-tone');
  function paintTone() { if (tone) tone.setAttribute('aria-checked', brGet('echo:breathCue', '') === '1' ? 'true' : 'false'); }
  paintTone();
  if (tone) tone.addEventListener('click', function () {
    var on = tone.getAttribute('aria-checked') !== 'true';
    try { if (on) localStorage.setItem('echo:breathCue', '1'); else localStorage.removeItem('echo:breathCue'); } catch (e) {}
    paintTone();
  });
  var brStart = $('u-br-start');
  if (brStart) brStart.addEventListener('click', function () {
    var open = $('reset-open'), go = $('breath-start'); if (!open || !go) return;
    open.click();                       /* opens the dialog and reads the soft-tone setting */
    var pb = document.querySelector('#reset-setup .bpick[data-pat="' + brPat + '"]'); if (pb) pb.click();
    var mb = document.querySelector('#reset-setup .bpick[data-min="' + brMin + '"]'); if (mb) mb.click();
    go.click();                         /* same Start as before: breath_start, timer, streak */
  });
  window.addEventListener('storage', paintTone);

  /* ---------- S13 session: sub line, breath count, time left ---------- */
  var breathEl = $('breath'), rCount = $('reset-count'), rTimer = $('reset-timer'), rSub = $('u-br-sub'), rDots = $('u-br-dots'), rProg = $('u-br-prog');
  var brN = 0, brTotal = 0, DOTS = 8;
  if (rDots) rDots.innerHTML = new Array(DOTS + 1).join('<i></i>');
  function brPaint() {
    if (!breathEl) return;
    var ph = breathEl.dataset.phase || 'in';
    if (rSub && rCount) rSub.textContent = (rCount.textContent || '') + ' · ' + (BR_SUB[ph] || '');
    if (rProg && rTimer) rProg.textContent = brTotal ? 'Breath ' + Math.min(brN, brTotal) + ' of ' + brTotal + ' · ' + rTimer.textContent + ' left' : rTimer.textContent + ' left';
    if (rDots) { var on = brTotal ? Math.ceil(Math.min(brN, brTotal) / brTotal * DOTS) : 0; Array.prototype.forEach.call(rDots.children, function (d, i) { d.classList.toggle('on', i < on); }); }
  }
  document.addEventListener('click', function (e) {   /* capture: runs before the original Start handler */
    if (!e.target.closest || !e.target.closest('#breath-start')) return;
    var picked = document.querySelector('#reset-setup .bpick[data-pat][aria-checked="true"]'), pm = document.querySelector('#reset-setup .bpick[data-min][aria-checked="true"]');
    var pid = picked ? picked.getAttribute('data-pat') : '478', mm = pm ? parseInt(pm.getAttribute('data-min'), 10) || 3 : 3;
    brN = 0; brTotal = BR_PAT[pid] ? Math.floor(mm * 60 / BR_PAT[pid].sec) : 0;
  }, true);
  if (breathEl && window.MutationObserver) {
    new MutationObserver(function () { if (breathEl.dataset.phase === 'in' && breathEl.classList.contains('run')) brN++; brPaint(); }).observe(breathEl, { attributes: true, attributeFilter: ['data-phase'] });
    if (rCount) new MutationObserver(brPaint).observe(rCount, { childList: true, characterData: true, subtree: true });
    if (rTimer) new MutationObserver(brPaint).observe(rTimer, { childList: true, characterData: true, subtree: true });
  }

  /* ---------- Profile: replay the intro ---------- */
  var ri = $('srow-intro');
  if (ri) ri.addEventListener('click', function () { if (window.echoIntro) window.echoIntro.replay(); });

  /* ---------- Home: eyebrow, recommendation card, Mission Log ---------- */
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function paintEyebrow() {
    var d = new Date(), h = d.getHours();
    var word = h >= 5 && h < 11 ? 'Morning' : h >= 11 && h < 17 ? 'Day' : h >= 17 && h < 22 ? 'Evening' : 'Night';
    setText('u-eyebrow', DAYS[d.getDay()] + ' · ' + String(h).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ' · ' + word + ' echo');
  }
  function byName(n) { for (var i = 0; i < FREQS.length; i++) if (FREQS[i].n === n) return FREQS[i]; return null; }
  var begin = $('begin-signal'), busy = false;
  /* write only on change: the observer below watches this subtree */
  function setText(id, t) { var el = $(id); if (el && el.textContent !== t) el.textContent = t; }
  function paintRec() {
    if (!begin || busy) return;
    busy = true;
    var label = ($('begin-label') || {}).textContent || '', hz = ($('begin-hz') || {}).textContent || '';
    var resume = begin.dataset.mode === 'resume', f, tag, name, sub;
    if (resume) {
      var fn = begin.querySelector('.begin-fname');
      name = fn ? fn.textContent : label.replace(/^Resume\s*·\s*/, '');
      f = byName(name); tag = 'Resume';
      sub = hz;
    } else {
      var parts = hz.split(' · ');
      f = byName(parts[0]); name = hz; tag = label.replace(/^Begin\s+/, '').replace(/^./, function (c) { return c.toUpperCase(); });
      sub = '';
    }
    var mode = f && f.cat === 'tone' ? 'Any speaker' : 'Headphones';
    setText('u-rec-tag', tag);
    setText('u-rec-name', name);
    var subKey = sub + '|' + mode, se = $('u-rec-sub');
    if (se.getAttribute('data-k') !== subKey) {
      se.setAttribute('data-k', subKey);
      se.innerHTML = (sub ? esc(sub) + ' · ' : '') + (mode === 'Headphones' ? HP : SPK) + ' ' + mode;
    }
    if (f) { var im = $('u-rec-img'), src = thumb(f); if (im.getAttribute('src') !== src) im.setAttribute('src', src); }
    var al = tag + ': ' + name + (sub ? ', ' + sub : '') + ', ' + mode.toLowerCase() + '. Play';
    if (begin.getAttribute('aria-label') !== al) begin.setAttribute('aria-label', al);
    busy = false;
  }
  if (begin) {
    new MutationObserver(paintRec).observe(begin, { attributes: true, attributeFilter: ['data-mode'] });
    ['begin-label', 'begin-hz'].forEach(function (id) { if ($(id)) new MutationObserver(paintRec).observe($(id), { childList: true, subtree: true, characterData: true }); });
  }

  function paintLog() {
    var el = $('u-log-txt'), H = window.EchoHistory;
    if (!el) return;
    var list = [];
    try { list = H && H.visible ? H.visible() : []; } catch (e) {}
    var now = new Date(), d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    d0.setDate(d0.getDate() - (d0.getDay() + 6) % 7);
    var week = list.filter(function (e) { return e && e.ts >= d0.getTime(); });
    var n = week.length;
    if (!n) { el.textContent = list.length ? 'No sessions yet this week.' : 'Your log starts with your first session.'; return; }
    var txt = n + (n === 1 ? ' session' : ' sessions') + ' this week';
    if (n >= 3) {
      var b = { mornings: 0, afternoons: 0, evenings: 0, nights: 0 };
      week.forEach(function (e) { var h = new Date(e.ts).getHours(); b[h >= 5 && h < 12 ? 'mornings' : h >= 12 && h < 17 ? 'afternoons' : h >= 17 && h < 22 ? 'evenings' : 'nights']++; });
      var top = Object.keys(b).sort(function (x, y) { return b[y] - b[x]; })[0];
      if (b[top] / n >= 0.6) txt += ', mostly ' + top;
    }
    el.textContent = txt + '.';
  }
  function paintHome() { paintEyebrow(); paintRec(); paintLog(); }
  var rh = window.__echoRenderHome;
  if (typeof rh === 'function') window.__echoRenderHome = function () { var r = rh.apply(this, arguments); paintHome(); return r; };
  paintHome();
  setInterval(paintEyebrow, 30000);
  window.addEventListener('echo:listen-end', function () { setTimeout(paintLog, 50); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) paintHome(); heroPlayback(); });

  /* ---------- Home video: plays only when Home is on screen and nothing is playing ---------- */
  var hero = document.querySelector('#view-home .hero-media'), player = $('player');
  function heroPlayback() {
    if (!hero) return;
    var listening = player && !player.hidden || ($('miniplayer') && !$('miniplayer').hidden && $('miniplayer').classList.contains('playing'));
    var show = !document.hidden && !$('view-home').hidden && !listening && !reduce;
    if (show && hero.paused) { var p = hero.play(); if (p && p.catch) p.catch(function () {}); }
    else if (!show && !hero.paused) hero.pause();
  }
  if (player) new MutationObserver(heroPlayback).observe(player, { attributes: true, attributeFilter: ['hidden'] });
  if ($('miniplayer')) new MutationObserver(heroPlayback).observe($('miniplayer'), { attributes: true, attributeFilter: ['hidden', 'class'] });

  /* ---------- Player: S08 labels mirror the engine's own state ---------- */
  var BAND = { delta: 'Delta', theta: 'Theta', alpha: 'Alpha', beta: 'Beta', gamma: 'Gamma', tone: 'Pure tone' };
  function paintPlayer() {
    if (!player) return;
    var tone = player.dataset.signal === 'tone';
    var sig = ($('pl-sig') || {}).textContent || '';
    var m = sig.match(/([\d.]+)\s*Hz\s*$/), hz = m ? m[1] + ' Hz' : '';
    setText('u-pl-band', BAND[player.dataset.band] || 'Alpha');
    setText('u-pl-meta', (hz ? hz + ' · ' : '') + (tone ? 'Pure tone' : 'Binaural'));
    setText('u-pl-mode-t', tone ? 'Any speaker' : 'Headphones on');
    $('u-pl-mode').classList.toggle('spk', tone);
    setText('u-why-hz', hz ? 'Why ' + hz + '?' : 'Why this frequency?');
  }
  function paintTimes() {
    var el = $('pl-elapsed'), len = $('pl-len');
    if (el) setText('u-pl-el', el.textContent + ' elapsed');
    if (len) setText('u-len-lbl', /no limit|∞/i.test(len.textContent) ? 'No limit' : len.textContent.replace(/\s*session$/, ''));
  }
  if (player) {
    new MutationObserver(paintPlayer).observe(player, { attributes: true, attributeFilter: ['data-band', 'data-signal'] });
    new MutationObserver(paintPlayer).observe($('pl-sig'), { childList: true, characterData: true, subtree: true });
    new MutationObserver(paintTimes).observe($('pl-elapsed'), { childList: true, characterData: true, subtree: true });
    new MutationObserver(paintTimes).observe($('pl-len'), { childList: true, characterData: true, subtree: true });
    paintPlayer(); paintTimes();
  }
  var stop = $('u-stop');
  if (stop) stop.addEventListener('click', function () {
    if (typeof window.__echoStopPlayer === 'function') window.__echoStopPlayer();
    if (typeof window.__overlayClosed === 'function') window.__overlayClosed();
    if (typeof window.__echoRenderHome === 'function') window.__echoRenderHome();
  });
  /* ---------- S06 Dial: round window photo, Hz unit, Play ---------- */
  var dcard = $('dial-card'), dhz = $('dial-hz'), dplay = $('u-dial-play');
  function roundSrc(src) { return 'img/round/' + String(src || '').replace(/^img\//, '').replace(/\.[a-z]+$/, '') + '.webp'; }
  function paintDial() {
    if (!dcard) return;
    var im = dcard.querySelector('img');
    if (im && im.getAttribute('src').indexOf('img/round/') !== 0) {
      im.setAttribute('src', roundSrc(im.getAttribute('src')));
      im.setAttribute('width', '400'); im.setAttribute('height', '400');
    }
    if (dplay && dcard.dataset.fname) {
      var al = 'Play ' + dcard.dataset.fname + ', ' + (dcard.dataset.fhz || '');
      if (dplay.getAttribute('aria-label') !== al) dplay.setAttribute('aria-label', al);
    }
  }
  function paintHz() {
    if (!dhz || dhz.querySelector('.u-unit')) return;
    var m = dhz.textContent.match(/^\s*([\d.,]+)\s*Hz\s*$/);
    if (m) dhz.innerHTML = esc(m[1]) + '<span class="u-unit">Hz</span>';
  }
  /* The dial card and the saved row draw f.img, the full-size photo (up to 2 MB).
     Lend them the 400 px crop while they draw, then put the original back at once,
     so the player and everything else still see the original path. */
  function lendImg(f, fn) {
    if (!f || !f.img || /^img\/round\//.test(f.img)) return fn();
    var orig = f.img; f.img = roundSrc(orig);
    try { return fn(); } finally { f.img = orig; }
  }
  if (typeof window.setDial === 'function' && typeof window.renderDial === 'function') {
    var setDial0 = window.setDial;
    window.setDial = function (i) {
      var self = this, args = arguments, D = window.DIAL;
      if (D && !D.length) window.renderDial();
      D = window.DIAL || [];
      var f = D[Math.max(0, Math.min(D.length - 1, +i || 0))];
      return lendImg(f, function () { return setDial0.apply(self, args); });
    };
  }
  if (typeof window.renderSaved === 'function') {
    var renderSaved0 = window.renderSaved;
    window.renderSaved = function () {
      var self = this, args = arguments, kept = [];
      FREQS.forEach(function (f) { if (f.img && !/^img\/round\//.test(f.img)) { kept.push([f, f.img]); f.img = roundSrc(f.img); } });
      try { return renderSaved0.apply(self, args); } finally { kept.forEach(function (k) { k[0].img = k[1]; }); }
    };
  }
  if (typeof window.freqCard === 'function') {
    var freqCard0 = window.freqCard;
    window.freqCard = function (f) {
      var self = this, args = arguments;
      return lendImg(f, function () { return freqCard0.apply(self, args); });
    };
  }
  if (dcard) new MutationObserver(paintDial).observe(dcard, { childList: true, attributes: true, attributeFilter: ['data-fname'] });
  /* A long reason ("Tuned for you · Afternoons you come back to …") becomes a short
     kicker plus a sentence. The text, and what a screen reader hears, stay the same. */
  var dwhy = $('dial-why');
  function paintWhy() {
    if (!dwhy || dwhy.querySelector('.u-why-k')) return;
    var html = dwhy.innerHTML, i = html.indexOf(' · ');
    if (i < 0 || dwhy.textContent.length < 34) return;
    dwhy.innerHTML = '<span class="u-why-k">' + html.slice(0, i) + '</span><span class="u-why-x"> · </span><span class="u-why-s">' + html.slice(i + 3) + '</span>';
  }
  if (dwhy) new MutationObserver(paintWhy).observe(dwhy, { childList: true });
  paintWhy();
  if (dhz) new MutationObserver(paintHz).observe(dhz, { childList: true, characterData: true, subtree: true });
  if (dplay) dplay.addEventListener('click', function () { if (dcard) dcard.click(); });
  paintDial(); paintHz();

  /* ---------- S09 · Science: back to where the reader came from ---------- */
  var sci = $('view-science'), sciBack = $('u-sci-back'), sciBackT = $('u-sci-back-t'), sciFrom = 'home';
  var SCI_FROM = { home: 'Echo', listen: 'Listen', library: 'Listen', gallery: 'Listen', profile: 'Profile', sleep: 'Sleep', breathe: 'Breathe', silence: 'Silence' };
  function sciLabel() {
    if (!sciBackT) return;
    var sheet = sci && sci.classList.contains('as-sheet');
    sciBackT.textContent = sheet ? 'Back' : (SCI_FROM[sciFrom] || 'Back');
    sciBack.setAttribute('aria-label', sheet ? 'Back to the player' : 'Back to ' + (SCI_FROM[sciFrom] || 'the previous screen'));
  }
  (function () {
    var last = device.getAttribute('data-screen');
    new MutationObserver(function () {
      var now = device.getAttribute('data-screen');
      if (now === 'science' && last && last !== 'science') sciFrom = last;
      last = now;
      if (now === 'science') sciLabel();
    }).observe(device, { attributes: true, attributeFilter: ['data-screen'] });
    if (sci) new MutationObserver(sciLabel).observe(sci, { attributes: true, attributeFilter: ['class'] });
  })();
  if (sciBack) sciBack.addEventListener('click', function () {
    if (sci && sci.classList.contains('as-sheet')) { var b = $('science-back'); if (b) b.click(); return; }
    go(SCI_FROM[sciFrom] ? sciFrom : 'home');
  });
  (function () {
    var out = $('u-sci-read'), body = sci && sci.querySelector('.sci-content');
    if (!out || !body) return;
    var words = (body.textContent || '').trim().split(/\s+/).length;
    out.textContent = Math.max(1, Math.round(words / 220)) + ' min read';
  })();

  /* ---------- S17–S22 · Profile: hub ("You") and four sub-pages ----------
     The sections keep their place in the markup. data-sub on #view-profile shows one of them;
     with no data-sub the view is the hub. Nothing new is stored or sent anywhere. */
  (function () {
    var view = $('view-profile');
    if (!view) return;
    var tT = $('u-psub-t'), back = $('u-psub-back');
    var SUBS = {
      insights: { k: 'Mission log', t: 'Insights', l: 'Worked out on this device from your own listening.' },
      history: { k: '', t: 'History', l: '' },
      saved: { k: '', t: 'Saved', l: '' },
      account: { k: '', t: 'Account & privacy', l: '' }
    };
    var hubTop = 0, fromRow = null, range = 'week';
    function EH() { return window.EchoHistory || null; }
    function entries() {
      var h = EH();
      if (!h) return [];
      var v = h.visible ? h.visible() : h.withMoods();
      return v.concat(h.earlier ? h.earlier() : []);
    }
    function savedNames() {
      try { var a = JSON.parse(localStorage.getItem('echo:saved') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
    }
    function counts() {
      var h = EH();
      setText('u-pc-hist', String(h ? h.total() : 0));
      setText('u-pc-saved', String(savedNames().length));
    }
    function secs(e) { return e.sec > 0 ? e.sec : (e.min || 0) * 60; }
    function dur(s) {
      var m = Math.round(s / 60);
      if (m < 60) return m + ' min';
      var h = Math.floor(m / 60), r = m % 60;
      return h + 'h' + (r ? ' ' + (r < 10 ? '0' : '') + r : '');
    }
    function durHtml(s) {
      var m = Math.round(s / 60);
      if (m < 60) return m + '<small> min</small>';
      var h = Math.floor(m / 60), r = m % 60;
      return h + '<small>h</small>' + (r ? ' ' + (r < 10 ? '0' : '') + r : '');
    }
    function hh(n) { return (n < 10 ? '0' : '') + n + ':00'; }

    /* S19 · Insights: only what the device actually holds */
    function renderInsights() {
      var box = $('u-ins');
      if (!box) return;
      var all = entries(), now = Date.now();
      var span = range === 'week' ? 7 : range === 'month' ? 30 : 0;
      var list = span ? all.filter(function (e) { return e.ts >= now - span * 864e5; }) : all;
      var total = 0, days = {}, hours = [], played = {};
      for (var i = 0; i < 24; i++) hours.push(0);
      list.forEach(function (e) {
        var s = secs(e), d = new Date(e.ts);
        total += s;
        days[d.toDateString()] = 1;
        hours[d.getHours()]++;
        played[e.name] = (played[e.name] || 0) + s;
      });
      var seg = '<div class="u-seg" role="group" aria-label="Period">' + [['week', 'Week'], ['month', 'Month'], ['all', 'All']].map(function (r) {
        return '<button type="button" data-range="' + r[0] + '" aria-pressed="' + (r[0] === range ? 'true' : 'false') + '">' + r[1] + '</button>';
      }).join('') + '</div>';
      var n = list.length, nd = Object.keys(days).length;
      var tiles = '<div class="u-itiles">'
        + '<div class="u-itile"><b>' + durHtml(total) + '</b><span>Listening</span></div>'
        + '<div class="u-itile"><b>' + n + '</b><span>' + (n === 1 ? 'Session' : 'Sessions') + '</span></div>'
        + '<div class="u-itile"><b>' + nd + '</b><span>' + (nd === 1 ? 'Day' : 'Days') + '</span></div></div>';
      var cap, best = -1, bestN = 0;
      if (n >= 5 && nd >= 3) {
        for (var h = 0; h < 24; h++) {
          var c = hours[h] + hours[(h + 1) % 24] + hours[(h + 2) % 24];
          if (c > bestN) { bestN = c; best = h; }
        }
        cap = '<p class="u-icap">Most sessions start between ' + hh(best) + ' and ' + hh((best + 3) % 24) + '.</p>';
      } else {
        cap = '<p class="u-icap dim">' + (n ? 'Not enough listening yet to see a pattern. It appears after 5 sessions on 3 different days.' : 'No sessions in this period yet.') + '</p>';
      }
      var max = Math.max.apply(null, hours) || 1;
      var bars = hours.map(function (v, h) {
        var on = best >= 0 && (h === best || h === (best + 1) % 24 || h === (best + 2) % 24) && v > 0;
        return '<i' + (on ? ' class="on"' : '') + ' style="height:' + Math.max(3, Math.round(v / max * 100)) + '%"></i>';
      }).join('');
      var when = '<section class="u-icard" aria-label="When you listen"><h3 aria-hidden="true">When you listen</h3>'
        + '<div class="u-hist24" aria-hidden="true">' + bars + '</div>'
        + '<div class="u-haxis" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>' + cap + '</section>';
      var top = Object.keys(played).sort(function (a, b) { return played[b] - played[a]; }).slice(0, 3);
      var most = top.length ? '<section class="u-icard" aria-label="Most played"><h3 aria-hidden="true">Most played</h3><ol class="u-top">' + top.map(function (nm) {
        var f = byName(nm) || {};
        return '<li><img src="' + roundSrc(f.img || 'img/astro-rest.png') + '" alt="" width="34" height="34" loading="lazy" decoding="async" /><b>' + esc(nm) + '</b><span>' + dur(played[nm]) + '</span></li>';
      }).join('') + '</ol></section>' : '';
      var hT = EH() ? EH().total() : 0, foot = '';
      if (hT > all.length) foot = '<p class="u-fine">These figures use the ' + all.length + ' sessions on this device. Your total of ' + hT + ' also counts older sessions kept only as a summary.</p>';
      box.innerHTML = seg + tiles + when + most + foot;
    }
    $('u-ins') && $('u-ins').addEventListener('click', function (e) {
      var b = e.target.closest('[data-range]');
      if (!b || b.dataset.range === range) return;
      range = b.dataset.range;
      renderInsights();
      var nb = $('u-ins').querySelector('[data-range="' + range + '"]');
      if (nb) nb.focus();
    });

    /* S20 · History: a day label on the first row of each day (rows are rendered by the app) */
    var WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    function dayLabel(part) {
      if (part === 'Today' || part === 'Yesterday') return part;
      var m = /^(\d+) days ago$/.exec(part);
      if (!m) return part;
      var d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - parseInt(m[1], 10));
      return parseInt(m[1], 10) <= 6 ? WD[d.getDay()] : d.getDate() + ' ' + MO[d.getMonth()];
    }
    function markDays() {
      var list = $('hist-list');
      if (!list) return;
      var last = null;
      list.querySelectorAll('.hrow').forEach(function (r) {
        var sub = r.querySelector('.hsub'), part = sub ? (sub.textContent.split(' · ')[1] || '') : '';
        var lab = part && part !== last ? dayLabel(part) : null;
        if (lab) { if (r.getAttribute('data-day') !== lab) r.setAttribute('data-day', lab); }
        else if (r.hasAttribute('data-day')) r.removeAttribute('data-day');
        if (part) last = part;
      });
    }
    if ($('hist-list')) new MutationObserver(function () { markDays(); counts(); }).observe($('hist-list'), { childList: true });

    /* S21 · Saved: play or remove; the list is this device's echo:saved, as the library uses it */
    var RM = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M7 3.5h10a1 1 0 0 1 1 1V21l-6-4-6 4V4.5a1 1 0 0 1 1-1z"/></svg>';
    function renderSavedList() {
      var ul = $('u-slist');
      if (!ul) return;
      var names = savedNames();
      ul.innerHTML = names.length ? names.map(function (nm) {
        var f = byName(nm) || { n: nm, hz: '', cat: 'binaural', img: '' }, hp = f.cat !== 'tone';
        return '<li><button type="button" class="u-splay" data-fname="' + esc(f.n) + '" data-fhz="' + esc(f.hz) + '" data-fcat="' + esc(f.cat) + '">'
          + '<img src="' + roundSrc(f.img || 'img/astro-rest.png') + '" alt="" width="48" height="48" loading="lazy" decoding="async" />'
          + '<span><b>' + esc(f.n) + '</b><small>' + esc(f.hz) + (f.hz ? ' · ' : '') + band(f) + ' <i aria-hidden="true">·</i> ' + (hp ? HP + ' Headphones' : SPK + ' Any speaker') + '</small></span></button>'
          + '<button type="button" class="u-srm" data-rm="' + esc(f.n) + '" aria-label="Remove ' + esc(f.n) + ' from saved">' + RM + '</button></li>';
      }).join('') : '<li class="u-sempty-li" style="border:0"><p class="u-sempty">Nothing saved yet. Save a frequency from the player and it appears here.</p></li>';
      if (view.getAttribute('data-sub') === 'saved') setText('u-psub-l', names.length ? names.length + (names.length === 1 ? ' frequency.' : ' frequencies.') : '');
    }
    $('u-slist') && $('u-slist').addEventListener('click', function (e) {
      var rm = e.target.closest('.u-srm');
      if (rm) {
        var nm = rm.getAttribute('data-rm'), li = rm.closest('li'), nx = li && (li.nextElementSibling || li.previousElementSibling);
        var nxName = nx && nx.querySelector('.u-srm') ? nx.querySelector('.u-srm').getAttribute('data-rm') : null;
        localStorage.setItem('echo:saved', JSON.stringify(savedNames().filter(function (n) { return n !== nm; })));
        if (typeof window.__echoRenderSaved === 'function') window.__echoRenderSaved();
        if (typeof window.__echoSyncSave === 'function') window.__echoSyncSave();
        renderSavedList(); counts();
        setText('u-saved-live', nm + ' removed from saved.');
        var to = nxName && $('u-slist').querySelector('.u-srm[data-rm="' + nxName.replace(/"/g, '\\"') + '"]');
        (to || $('u-saved-open')).focus();
        return;
      }
      var p = e.target.closest('.u-splay');
      if (p && typeof window.__echoOpenPlayer === 'function') {
        window.__echoOpenPlayer({ freq: { name: p.dataset.fname, hz: p.dataset.fhz, cat: p.dataset.fcat } });
      }
    });
    $('u-saved-open') && $('u-saved-open').addEventListener('click', function () { go('library'); });

    /* S22 · Account & privacy: say plainly where mood check-ins live */
    function moodRow() {
      var a = $('analytics-row');
      if (!a || $('u-mood-row')) return;
      var d = document.createElement('div');
      d.className = 'srow u-mood-row';
      d.id = 'u-mood-row';
      d.innerHTML = '<span class="sic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg></span>'
        + '<span class="sname">Mood check-ins stay on this device<small>Never synced, never shared</small></span>';
      a.parentNode.insertBefore(d, a.nextSibling);
    }

    function paint(name) {
      var s = SUBS[name];
      setText('u-psub-k', s.k); setText('u-psub-t', s.t); setText('u-psub-l', s.l);
      if (name === 'insights') renderInsights();
      if (name === 'history') markDays();
      if (name === 'saved') renderSavedList();
      if (name === 'account') moodRow();
    }
    function open(name, user) {
      if (!SUBS[name]) return;
      if (!view.hasAttribute('data-sub')) hubTop = view.scrollTop;
      fromRow = view.querySelector('.u-prow[data-psub="' + name + '"]');
      view.setAttribute('data-sub', name);
      paint(name);
      view.scrollTop = 0;
      if (user && tT) tT.focus({ preventScroll: true });
    }
    function close(user) {
      if (!view.hasAttribute('data-sub')) return;
      view.removeAttribute('data-sub');
      counts();
      view.scrollTop = user ? hubTop : 0;
      if (user && fromRow) fromRow.focus({ preventScroll: true });
    }
    view.addEventListener('click', function (e) {
      var r = e.target.closest('.u-prow');
      if (r) open(r.getAttribute('data-psub'), true);
    });
    if (back) back.addEventListener('click', function () { close(true); });
    view.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && view.hasAttribute('data-sub') && !e.defaultPrevented) { e.preventDefault(); close(true); }
    });
    new MutationObserver(function () {
      if (device.getAttribute('data-screen') !== 'profile') { if (view.hasAttribute('data-sub')) { view.removeAttribute('data-sub'); hubTop = 0; } }
      else counts();
    }).observe(device, { attributes: true, attributeFilter: ['data-screen'] });
    document.addEventListener('echo:consent', moodRow);
    window.echoProfile = { open: function (n, focus) { open(n, !!focus); }, close: function () { close(false); }, current: function () { return view.getAttribute('data-sub') || 'hub'; } };
    counts();
    moodRow();
  })();

  markTabs();
  heroPlayback();
})();
