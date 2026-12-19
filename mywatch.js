/* mywatch.js - personal watchlist link + screenshot upload for the daily dashboard.
   Free: text is read from the screenshot inside the visitor's browser (Tesseract.js),
   sectors come from sectors.json, and the list is kept under an anonymous id by a
   free Cloudflare Worker so the next daily run can scan it. */
(function () {
  'use strict';
  var API = ''; // e.g. 'https://dash-watch.<account>.workers.dev' - empty = browser-only mode
  var TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
  var TESS_OPTS = null; // test hook: {workerPath, corePath, langPath}
  if (window.MYWATCH_CFG) { API = window.MYWATCH_CFG.api != null ? window.MYWATCH_CFG.api : API; TESS = window.MYWATCH_CFG.tess || TESS; TESS_OPTS = window.MYWATCH_CFG.tessOpts || null; }
  var WKEY = 'dash_my_watch_v1', IDKEY = 'dash_my_watch_id_v1', SYNCED = 'dash_my_watch_synced_v1';
  var ls; try { ls = window.localStorage; ls.getItem('x'); } catch (e) { ls = null; }
  if (!ls) return;
  var base = (document.currentScript && document.currentScript.src) ? document.currentScript.src.replace(/[^\/]*$/, '') : '';

  function el(t, c, txt) { var e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; }
  function getW() { try { var v = JSON.parse(ls.getItem(WKEY)); return Array.isArray(v) ? v : null; } catch (e) { return null; } }
  function newId() { var a = new Uint8Array(16); crypto.getRandomValues(a); return btoa(String.fromCharCode.apply(null, a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function getId() { var v = ls.getItem(IDKEY); return v && /^[A-Za-z0-9_-]{16,32}$/.test(v) ? v : null; }
  function link(id) { var u = new URL(location.href); u.hash = ''; u.search = ''; u.searchParams.set('u', id); return u.toString(); }
  function setUrl(id) { try { var u = new URL(location.href); if (u.searchParams.get('u') !== id) { u.searchParams.set('u', id); history.replaceState(null, '', u.toString()); } } catch (e) {} }
  // The report's own watchlist: section 4 cards, minus the private box and visitor-added groups.
  function defaultList() {
    var sec = [].slice.call(document.querySelectorAll('section')).filter(function (x) { var h = x.querySelector('h2'); return h && h.textContent.indexOf('חלק 4') >= 0; })[0];
    var out = []; if (!sec) return out;
    [].slice.call(sec.querySelectorAll('.card')).forEach(function (c) {
      if (c.closest('#mh') || c.closest('#mw-extra') || c.closest('.vwgrp')) return;
      var b = c.querySelector('.ch > b'); var m = b && b.firstChild && b.firstChild.nodeType === 3 ? b.firstChild.nodeValue.trim().match(/^[A-Z0-9.\-]+/) : null;
      if (m && out.indexOf(m[0]) < 0) out.push(m[0]);
    });
    return out;
  }
  function same(a, b) { return JSON.stringify(a || []) === JSON.stringify(b || []); }

  /* ---------- styles (reuses the page's .mhb / .mhact / .src classes) ---------- */
  var css = '#vw-bar{background:var(--c);border:1px dashed var(--a);border-radius:12px;padding:10px 14px;margin:0 0 12px}'
    + '#vw-bar .mhact{margin-top:8px}#vw-link{direction:ltr;font-size:13px;word-break:break-all;background:var(--bg);border:1px solid var(--b);border-radius:8px;padding:6px 8px;margin-top:6px}'
    + '#vw-modal{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:60;display:none;align-items:center;justify-content:center;padding:12px}#vw-modal.open{display:flex}'
    + '#vw-box{background:var(--c);color:var(--t);border-radius:14px;max-width:620px;width:100%;max-height:90vh;overflow:auto;padding:18px}#vw-box h3{margin-top:0;color:inherit}'
    + '#vw-box h4{margin:14px 0 6px;font-size:15px}.vwchips{display:flex;flex-wrap:wrap;gap:6px}.vwchip{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--b);border-radius:8px;padding:4px 8px;font-size:14px;cursor:pointer;direction:ltr}'
    + '.vwchip input{margin:0}.vwchip small{color:var(--m,#888);font-size:11px}.vwchip.weak{border-style:dashed;opacity:.85}'
    + '#vw-box input[type=text]{width:100%;padding:8px;border:1px solid var(--b);border-radius:8px;background:var(--bg);color:var(--t);font-family:inherit;font-size:15px;direction:ltr}'
    + '.vwprog{height:8px;background:var(--b);border-radius:6px;overflow:hidden;margin:10px 0}.vwprog i{display:block;height:100%;width:0;background:var(--a);transition:width .3s}'
    + '.vwok{border:1px solid var(--a);border-radius:10px;padding:10px;margin-top:10px}';
  var st = el('style'); st.textContent = css; document.head.appendChild(st);

  /* ---------- 1. personal link: load the list saved under ?u= ---------- */
  var urlId = null; try { urlId = new URL(location.href).searchParams.get('u'); } catch (e) {}
  if (urlId && !/^[A-Za-z0-9_-]{16,32}$/.test(urlId)) urlId = null;
  if (urlId && urlId !== getId()) { ls.setItem(IDKEY, urlId); }
  var id = getId();
  if (id) setUrl(id);
  if (API && id) {
    fetch(API + '/w/' + id, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (v) {
      if (!v) return;
      var remote = Array.isArray(v.tickers) ? v.tickers : [];
      var local = getW();
      if (remote.length && !same(remote, local)) {
        realSet.call(ls, WKEY, JSON.stringify(remote)); ls.setItem(SYNCED, JSON.stringify(remote));
        if (sessionStorage.getItem('vw_reloaded') !== id) { sessionStorage.setItem('vw_reloaded', id); location.reload(); }
      } else if (!remote.length && local && local.length && urlId == null) {
        push(local); // list existed only in this browser: upload it
      }
    }).catch(function () {});
  }

  /* ---------- 2. keep the server copy in step with every change ---------- */
  var realSet = Storage.prototype.setItem, realRemove = Storage.prototype.removeItem, timer = null;
  function push(list) {
    if (!API) return;
    if (!getId()) { if (!list || !list.length) return; ls.setItem(IDKEY, newId()); setUrl(getId()); }
    clearTimeout(timer);
    timer = setTimeout(function () {
      fetch(API + '/w/' + getId(), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tickers: list || [] }) })
        .then(function (r) { if (r.ok) ls.setItem(SYNCED, JSON.stringify(list || [])); renderBar(); }).catch(function () {});
    }, 400);
  }
  Storage.prototype.setItem = function (k, v) { realSet.apply(this, arguments); if (this === ls && k === WKEY) { try { push(JSON.parse(v)); } catch (e) {} renderBar(); } };
  Storage.prototype.removeItem = function (k) { realRemove.apply(this, arguments); if (this === ls && k === WKEY) { push([]); renderBar(); } };

  /* ---------- 3. the bar under the watchlist box ---------- */
  var bar = el('div', ''); bar.id = 'vw-bar';
  function place() { var mw = document.querySelector('.mwbar'); if (mw && mw.parentNode && bar.parentNode !== mw.parentNode) mw.parentNode.insertBefore(bar, mw.nextSibling); return !!mw; }
  function copy(txt, btn) { var done = function () { var o = btn.textContent; btn.textContent = 'הועתק ✓'; setTimeout(function () { btn.textContent = o; }, 1500); }; if (navigator.clipboard) navigator.clipboard.writeText(txt).then(done, function () {}); }
  function renderBar() {
    bar.textContent = '';
    var p = el('p', 'src'); p.style.margin = '0';
    p.appendChild(el('b', '', '📷 יש לך רשימת מעקב באפליקציה אחרת? '));
    p.appendChild(document.createTextNode('אפשר לצלם אותה (צילום מסך) ולהעלות לכאן. הטיקרים יזוהו וימוינו לפי ענפים, ובדוח של מחר הן ייסרקו במלואן - חדשות, ניתוח והצלבת מקורות.'));
    bar.appendChild(p);
    var act = el('div', 'mhact');
    var up = el('button', 'mhb pri', 'העלאת צילום של רשימת המעקב'); up.type = 'button'; up.addEventListener('click', pick); act.appendChild(up);
    bar.appendChild(act);
    var w = getW(), cur = getId();
    if (API && cur && w && w.length) {
      var lp = el('p', 'src'); lp.style.margin = '10px 0 0';
      lp.appendChild(el('b', '', '🔗 הקישור האישי שלך: '));
      lp.appendChild(document.createTextNode('שמור אותו (למשל במועדפים). הוא פותח את הרשימה שלך בכל מכשיר. כל מי שיש לו את הקישור יכול לראות ולשנות את הרשימה, אז שתף אותו רק עם מי שתרצה.'));
      bar.appendChild(lp);
      var box = el('div', ''); box.id = 'vw-link'; box.textContent = link(cur); bar.appendChild(box);
      var a2 = el('div', 'mhact'); var cb = el('button', 'mhb', 'העתקת הקישור'); cb.type = 'button'; cb.addEventListener('click', function () { copy(link(cur), cb); }); a2.appendChild(cb); bar.appendChild(a2);
    }
  }
  function boot() { renderBar(); if (!place()) { var n = 0, iv = setInterval(function () { if (place() || ++n > 40) clearInterval(iv); }, 250); } }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  /* ---------- 4. screenshot -> tickers ---------- */
  var modal = el('div', ''); modal.id = 'vw-modal'; modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true');
  var box = el('div', ''); box.id = 'vw-box'; modal.appendChild(box);
  modal.addEventListener('click', function (e) { if (e.target === modal && !busy) closeM(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && modal.classList.contains('open') && !busy) closeM(); });
  var busy = false, reloadOnClose = false;
  function openM() { if (!modal.parentNode) document.body.appendChild(modal); modal.classList.add('open'); }
  function closeM() { modal.classList.remove('open'); if (reloadOnClose) location.reload(); }

  var input = el('input'); input.type = 'file'; input.accept = 'image/*'; input.multiple = true; input.style.display = 'none';
  input.addEventListener('change', function () { var f = [].slice.call(input.files || []); input.value = ''; if (f.length) run(f); });
  function pick() { if (!input.parentNode) document.body.appendChild(input); input.click(); }

  function loadScript(src) { return new Promise(function (ok, bad) { if (window.Tesseract) return ok(); var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = bad; document.head.appendChild(s); }); }
  var sectorsP = null;
  function sectors() { if (!sectorsP) sectorsP = fetch(base + 'sectors.json').then(function (r) { return r.json(); }).catch(function () { return { s: ['לא מסווג'], t: {} }; }); return sectorsP; }

  // Upscale, grey, and invert dark-mode screenshots so Tesseract reads them well.
  function prep(file) {
    return new Promise(function (ok, bad) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var k = Math.min(3, Math.max(1, 1800 / Math.max(img.width, 1)));
        var c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        var x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        var d = x.getImageData(0, 0, c.width, c.height), p = d.data, sum = 0, i;
        for (i = 0; i < p.length; i += 4) { var g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; p[i] = p[i + 1] = p[i + 2] = g; sum += g; }
        if (sum / (p.length / 4) < 128) for (i = 0; i < p.length; i += 4) { p[i] = p[i + 1] = p[i + 2] = 255 - p[i]; }
        x.putImageData(d, 0, 0); ok(c);
      };
      img.onerror = function () { URL.revokeObjectURL(url); bad(new Error('img')); };
      img.src = url;
    });
  }

  var DROP = 'USD ILS NIS NYSE NASDAQ AMEX OTC TASE ETF ETFS AM PM EST EDT ET GMT UTC YTD MTD VOL MKT CAP EPS PE CHG LTD INC CORP PLC LLC ADR TTM AH PRE POST AVG MAX MIN DAY WEEK OK FAQ ID USA UK EU'.split(' ');
  var WEAK = 'A I IT ON OR IS BE TO AT GO SO NOW ARE ALL NEW BUY SELL OPEN HIGH LOW TOP ADD EDIT LIST WATCH CAN ONE TWO BIG FUN CAR AI AN AS BY DO HE IF IN ME MY NO OF OUT UP WE YOU THE AND FOR HAS LIVE REAL BEST GOOD SAVE NEXT LAST MORE INFO NEWS HOLD'.split(' ');
  function parse(text, db, extra) {
    var found = {}, order = [];
    function add(t, strength) { if (!found[t]) { found[t] = strength; order.push(t); } else if (strength > found[t]) found[t] = strength; }
    text.split(/\n+/).forEach(function (line) {
      var re = /(?:^|[^A-Za-z0-9$])\$?([A-Z]{1,5}(?:[.\-][A-Z]{1,2})?)(?![A-Za-z0-9])/g, m, first = true;
      while ((m = re.exec(line))) {
        var t = m[1]; if (DROP.indexOf(t) >= 0) continue;
        var known = !!db.t[t] || extra.indexOf(t) >= 0;
        if (known && first && t.length > 1 && WEAK.indexOf(t) < 0) { add(t, 3); first = false; }
        else if (known) add(t, 2);
        else if (t.length >= 2 && WEAK.indexOf(t) < 0) add(t, 1);
      }
    });
    return order.map(function (t) { return { t: t, s: found[t] }; });
  }

  function progress(msg, frac) {
    box.textContent = ''; box.appendChild(el('h3', '', 'קורא את הצילום...'));
    box.appendChild(el('p', 'src', msg));
    var pr = el('div', 'vwprog'); var bi = el('i'); bi.style.width = Math.round((frac || 0) * 100) + '%'; pr.appendChild(bi); box.appendChild(pr);
    box.appendChild(el('p', 'src', 'הזיהוי נעשה כאן בדפדפן. התמונה לא נשלחת לשום שרת. בפעם הראשונה זה יכול לקחת חצי דקה.'));
  }

  function run(files) {
    busy = true; openM(); progress('טוען את כלי הזיהוי...', 0.05);
    var reportT = [].slice.call(document.querySelectorAll('.card .ch > b')).map(function (b) { var m = (b.textContent || '').trim().match(/^[A-Z][A-Z0-9.\-]{0,9}/); return m ? m[0] : ''; }).filter(Boolean);
    var text = '', worker;
    Promise.all([loadScript(TESS), sectors()]).then(function (r) {
      var db = r[1];
      return window.Tesseract.createWorker('eng', 1, Object.assign({
        logger: function (m) { if (m.status === 'recognizing text') progress('מזהה טקסט' + (files.length > 1 ? ' (' + files.length + ' צילומים)' : '') + '...', 0.2 + 0.75 * (m.progress || 0)); }
      }, TESS_OPTS || {})).then(function (w) {
        worker = w;
        return files.reduce(function (p, f) { return p.then(function () { return prep(f); }).then(function (c) { return w.recognize(c); }).then(function (res) { text += '\n' + (res.data.text || ''); }); }, Promise.resolve());
      }).then(function () { if (worker) worker.terminate(); busy = false; review(parse(text, db, reportT), db, reportT); });
    }).catch(function (e) {
      busy = false; if (worker) try { worker.terminate(); } catch (x) {}
      box.textContent = ''; box.appendChild(el('h3', '', 'לא הצלחנו לקרוא את הצילום'));
      box.appendChild(el('p', 'src', 'ייתכן שהחיבור לאינטרנט נקטע או שהקובץ אינו תמונה. אפשר לנסות שוב, או להקליד את הטיקרים ידנית בכפתור "עריכת הרשימה שלי".'));
      var a = el('div', 'mhact'); var c = el('button', 'mhb', 'סגירה'); c.type = 'button'; c.addEventListener('click', closeM); a.appendChild(c); box.appendChild(a);
      if (window.console) console.warn('mywatch', e);
    });
  }

  function chip(t, name, checked, weak) {
    var l = el('label', 'vwchip' + (weak ? ' weak' : '')); var cb = el('input'); cb.type = 'checkbox'; cb.checked = checked; cb.value = t;
    l.appendChild(cb); l.appendChild(el('b', '', t)); if (name) l.appendChild(el('small', '', name)); return l;
  }

  function review(items, db, reportT) {
    box.textContent = '';
    var good = items.filter(function (x) { return x.s >= 2; }), unk = items.filter(function (x) { return x.s === 1; });
    box.appendChild(el('h3', '', good.length ? 'זיהינו ' + good.filter(function (x) { return x.s === 3; }).length + ' מניות ברשימה שלך' : 'לא זיהינו טיקרים בצילום'));
    box.appendChild(el('p', 'src', 'בדוק שהרשימה נכונה: סמן או בטל מניות, והוסף ידנית מה שחסר. מניות במסגרת מקווקוות זוהו בביטחון נמוך ולכן לא סומנו.'));
    var groups = {};
    good.forEach(function (x) { var e = db.t[x.t]; var si = e ? e[0] : db.s.length - 1; (groups[si] = groups[si] || []).push({ t: x.t, n: e ? e[1] : '', s: x.s }); });
    var wrap = el('div', '');
    Object.keys(groups).map(Number).sort(function (a, b) { return a - b; }).forEach(function (si) {
      var name = db.s[si] || 'לא מסווג';
      wrap.appendChild(el('h4', '', name + (name === 'לא מסווג' ? ' (ימוינו בהרצה של מחר)' : '')));
      var cs = el('div', 'vwchips'); groups[si].forEach(function (x) { cs.appendChild(chip(x.t, x.n, x.s === 3, x.s !== 3)); }); wrap.appendChild(cs);
    });
    if (unk.length) {
      wrap.appendChild(el('h4', '', 'מילים שאולי הן טיקרים (לא נמצאו במאגר)'));
      var cu = el('div', 'vwchips'); unk.slice(0, 40).forEach(function (x) { cu.appendChild(chip(x.t, '', false, true)); }); wrap.appendChild(cu);
    }
    box.appendChild(wrap);
    box.appendChild(el('h4', '', 'להוסיף ידנית'));
    var man = el('input'); man.type = 'text'; man.placeholder = 'למשל: AAPL, TEVA, QQQ'; box.appendChild(man);

    var cur = getW(), base0 = cur || defaultList();
    var q = el('p', ''); q.style.marginTop = '14px';
    q.appendChild(el('b', '', cur ? 'להחליף את כל ' + cur.length + ' המניות שכרגע ברשימת המעקב שלך ברשימה החדשה?' : 'להחליף את רשימת המעקב של הדוח (' + base0.length + ' מניות) ברשימה שלך, כך שיוצגו רק המניות שלך?'));
    box.appendChild(q);
    var act = el('div', 'mhact');
    function chosen() {
      var l = [];
      [].slice.call(box.querySelectorAll('.vwchip input')).forEach(function (c) { if (c.checked && l.indexOf(c.value) < 0) l.push(c.value); });
      man.value.toUpperCase().split(/[\s,;]+/).forEach(function (t) { t = t.replace(/[^A-Z0-9.\-]/g, '').slice(0, 10); if (t && l.indexOf(t) < 0) l.push(t); });
      return l;
    }
    function save(mode) {
      var l = chosen(); if (!l.length) { q.textContent = 'לא נבחרה אף מניה.'; return; }
      var out = mode === 'add' ? base0.slice() : [];
      l.forEach(function (t) { if (out.indexOf(t) < 0) out.push(t); });
      out = out.slice(0, 80);
      ls.setItem(WKEY, JSON.stringify(out));
      done(out, l.length);
    }
    var b1 = el('button', 'mhb pri', 'כן, להחליף'); b1.type = 'button'; b1.addEventListener('click', function () { save('replace'); }); act.appendChild(b1);
    if (base0.length) { var b2 = el('button', 'mhb', 'לא, להוסיף לרשימה הקיימת'); b2.type = 'button'; b2.addEventListener('click', function () { save('add'); }); act.appendChild(b2); }
    var b3 = el('button', 'mhb', 'ביטול'); b3.type = 'button'; b3.addEventListener('click', closeM); act.appendChild(b3);
    box.appendChild(act);
  }

  function done(list, n) {
    reloadOnClose = true;
    box.textContent = ''; box.appendChild(el('h3', '', '✓ רשימת המעקב נשמרה (' + list.length + ' מניות)'));
    var ok = el('div', 'vwok');
    ok.appendChild(el('p', '', '⏳ הניתוח המלא של המניות החדשות - חדשות, דוחות, ניתוח והצלבת מקורות - יופיע בדוח של מחר, אחרי הסריקה היומית. עד אז מוצגים עבורן נתונים חיים מ-TradingView.'));
    if (API) {
      ok.appendChild(el('p', 'src', '🔗 זה הקישור האישי שלך. שמור אותו כדי לפתוח את הרשימה מכל מכשיר:'));
      var lb = el('div', ''); lb.id = 'vw-link'; lb.textContent = link(getId()); ok.appendChild(lb);
    } else {
      ok.appendChild(el('p', 'src', 'הרשימה נשמרה בדפדפן הזה.'));
    }
    box.appendChild(ok);
    var act = el('div', 'mhact');
    if (API) { var cb = el('button', 'mhb', 'העתקת הקישור'); cb.type = 'button'; cb.addEventListener('click', function () { copy(link(getId()), cb); }); act.appendChild(cb); }
    var c = el('button', 'mhb pri', 'סגירה והצגת הרשימה'); c.type = 'button'; c.addEventListener('click', closeM); act.appendChild(c);
    box.appendChild(act);
  }

  window.__mywatch = { parse: parse }; // for tests
})();
