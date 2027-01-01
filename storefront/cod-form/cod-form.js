/* Earthly Elementals: Cash on Delivery order form.
   Buy now and the cart's checkout button open it over the page; the order is made by our server through the store's
   own App Proxy path. If this script fails to load, those buttons go to Shopify's checkout as before. */
(function () {
  'use strict';
  var dlg = document.getElementById('CodForm');
  if (!dlg || !dlg.showModal || !window.fetch) return;
  var $ = function (s) { return dlg.querySelector(s); };
  var root = (window.Shopify && Shopify.routes && Shopify.routes.root) || '/';
  var API = '/apps/track/cod/';
  var MAX = 5, RECOMMENDED = 2;
  var products = {};
  try { products = JSON.parse(document.getElementById('CodProducts').textContent); } catch (e) { return; }
  var form = $('[data-cod-form]'), done = $('[data-cod-done]'), go = $('[data-cod-go]'), goText = $('[data-cod-go-text]'), alertBox = $('[data-cod-alert]');
  var FIELDS = ['firstName', 'lastName', 'phone', 'email', 'address', 'city'];
  var items = [], fromCart = false, codes = [], code = null,   // one code per order: of the checked codes, the one that takes the most off
     ticket = null, trigger = null, busy = false, finished = false;
  var codeOnOffers = false, codeOff = false;   // codeOff: the customer removed the code, or it was refused

  function money(minor) {
    var s = (minor / 100).toFixed(2).replace(/\.00$/, '').split('.');
    return 'Rs ' + s[0].replace(/\B(?=(\d{3})+$)/g, ',') + (s[1] ? '.' + s[1] : '');
  }
  function store(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) {} return null; }
  function post(path, body, ms) {
    var ctl = window.AbortController ? new AbortController() : null;
    var t = ctl && setTimeout(function () { ctl.abort(); }, ms || 25000);
    return fetch(API + path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body || {}), signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.json(); }).then(function (d) { clearTimeout(t); return d; }, function (e) { clearTimeout(t); throw e; });
  }

  /* ---------- Totals (the server works them out again and has the last word) ---------- */
  function unit(it, q) {
    var bp = (it.o || []).reduce(function (m, o) { return q >= o.q && o.bp > m ? o.bp : m; }, 0);
    return bp ? Math.floor(it.c * (10000 - bp) / 1000000) * 100 : it.c;
  }
  function sum(f) { return items.reduce(function (s, i) { return s + f(i); }, 0); }
  function subtotal() { return sum(function (i) { return i.c * i.q; }); }
  function afterOffers() { return sum(function (i) { return unit(i, i.q) * i.q; }); }
  function discount(c) {
    c = c || code; if (!c) return 0;
    var on = items.filter(function (i) { return !i.x && (unit(i, i.q) === i.c || codeOnOffers) && (!c.products || c.products.indexOf(String(i.p)) > -1); });
    var base = on.reduce(function (s, i) { return s + unit(i, i.q) * i.q; }, 0);
    if (c.bp !== undefined) return Math.floor((base * c.bp + 5000) / 10000);
    return Math.min(base, c.amountMinor * (c.each ? on.reduce(function (s, i) { return s + i.q; }, 0) : 1));
  }
  function total() { return afterOffers() - discount(); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
  function renderItems() {
    var box = $('[data-cod-items]'); box.textContent = '';
    if (items.length === 1 && items[0].u && items[0].q <= 3) { renderPacks(box, items[0]); renderTotals(); return; }
    items.forEach(function (it, n) {
      var row = el('div', 'cod__item');
      var img = el('img'); img.alt = ''; img.width = 64; img.height = 64; if (it.i) img.src = it.i;
      var price = el('div', 'cod__price', money(unit(it, it.q) * it.q)); if (unit(it, it.q) < it.c) price.appendChild(el('s', '', money(it.c * it.q)));
      var qty = el('div', 'cod__qty');
      [-1, 0, 1].forEach(function (d) {
        if (!d) { var o = el('output', '', String(it.q)); o.setAttribute('aria-label', it.t + ' quantity'); qty.appendChild(o); return; }
        var b = el('button', '', d < 0 ? '−' : '+'); b.type = 'button'; b.dataset.d = d; b.dataset.n = n;
        b.setAttribute('aria-label', it.t + (d < 0 ? ', one less' : ', one more')); b.disabled = d < 0 ? it.q <= 1 : it.q >= MAX; qty.appendChild(b);
      });
      row.appendChild(img); row.appendChild(el('div', 'cod__name', it.t)); row.appendChild(price); row.appendChild(qty);
      if (items.length > 1) { var rm = el('button', 'cod__rm', 'Remove'); rm.type = 'button'; rm.dataset.rm = n; rm.setAttribute('aria-label', 'Remove ' + it.t); row.appendChild(rm); }
      box.appendChild(row);
    });
    renderTotals();
  }
  /* 1, 2 or 3 packs, as radio buttons */
  function renderPacks(box, it) {
    box.appendChild(el('p', 'cod__name cod__name--one', it.t));
    var set = el('fieldset', 'cod__packs'); set.appendChild(el('legend', '', 'Choose your pack'));
    [1, 2, 3].forEach(function (q) {
      var u = unit(it, q), lab = el('label', 'cod__pack'), input = el('input');
      input.type = 'radio'; input.name = 'pack'; input.value = q; input.checked = it.q === q; lab.appendChild(input);
      var pic = el('span', 'cod__pic'), img = el('img'); img.alt = ''; img.width = 280; img.height = 240; img.src = (it.m && it.m[q - 1]) || it.i; pic.appendChild(img);
      if (u < it.c) pic.appendChild(el('em', 'cod__ribbon', Math.round((it.c - u) * 100 / it.c) + '% OFF')); lab.appendChild(pic);
      var main = el('span', 'cod__pack-main');
      main.appendChild(el('span', 'cod__pack-name', it.u[q - 1])); main.appendChild(el('span', 'cod__pack-sub', it.s[q - 1]));
      var price = el('span', 'cod__price', money(u * q)); if (u < it.c) price.appendChild(el('s', '', money(it.c * q))); main.appendChild(price); lab.appendChild(main);
      if (q === RECOMMENDED && u < it.c) { lab.classList.add('is-best'); lab.appendChild(el('span', 'cod__best', 'Most recommended')); }
      set.appendChild(lab);
    });
    box.appendChild(set);
  }
  function chooseCode() {
    var was = code, most = 0; code = null;
    codes.forEach(function (c) { var d = discount(c); if (d > most || !most) { most = d; code = c; } });
    if (was && was !== code) $('[data-cod-code-msg]').textContent = '';
  }
  function renderTotals() {
    chooseCode();
    $('[data-cod-subtotal]').textContent = money(subtotal());
    var off = subtotal() - afterOffers(), cut = discount();
    $('[data-cod-offer-row]').hidden = !off; $('[data-cod-offer]').textContent = '−' + money(off);
    $('[data-cod-discount-row]').hidden = !cut;
    if (cut) { $('[data-cod-discount-label]').textContent = 'Code ' + code.code; $('[data-cod-discount]').textContent = '−' + money(cut); }
    $('[data-cod-applied]').hidden = !code;
    if (code) $('[data-cod-applied-text]').textContent = cut ? code.code + ' applied' : code.code + ' does not apply to this product.';
    $('[data-cod-total]').textContent = money(total());
    if (!busy) goText.textContent = goText.dataset.label + ' · ' + money(total());
  }
  goText.dataset.label = goText.textContent;
  $('[data-cod-items]').addEventListener('change', function (e) { if (e.target.name === 'pack' && !busy) { items[0].q = Number(e.target.value); renderTotals(); } });
  $('[data-cod-items]').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || busy) return;
    if (b.dataset.rm) items.splice(Number(b.dataset.rm), 1);
    else { var it = items[Number(b.dataset.n)]; it.q = Math.min(MAX, Math.max(1, it.q + Number(b.dataset.d))); }
    var n = b.dataset.n, d = b.dataset.d;
    renderItems();
    var again = n && $('[data-n="' + n + '"][data-d="' + d + '"]');
    if (again && again.disabled) again = $('[data-n="' + n + '"][data-d="' + -d + '"]');
    (again || $('[name="pack"]:checked') || $('[data-cod-close]')).focus();
  });

  /* ---------- Discount code: the one applied on the page, from an email link, or typed here ---------- */
  (function keepUrlCode() { var v = new URLSearchParams(location.search).get('discount'); if (v && /^[\w-]{2,40}$/.test(v)) store('eeUrlCode', v.toUpperCase()); })();
  function savedCodes() {
    var m = /(?:^|; )discount_code=([^;]+)/.exec(document.cookie), all = [store('eeUrlCode'), window.eeOfferCode, store('eeOfferCode')];
    try { if (m) all = all.concat(decodeURIComponent(m[1]).split(',')); } catch (e) {}
    return all.map(function (c) { return String(c || '').trim().toUpperCase(); }).filter(function (c, i, a) { return c && a.indexOf(c) === i; }).slice(0, 4);
  }
  function applyCode(value, typed) {
    var msg = $('[data-cod-code-msg]'); value = String(value || '').trim().toUpperCase(); if (!value) return;
    var has = function (v) { return codes.some(function (c) { return c.code === v; }); };
    if (has(value) && (!typed || code.code === value)) { if (typed) msg.textContent = value + ' is already applied.'; return; }
    if (typed) { codeOff = false; msg.textContent = 'Checking code…'; }
    post('code', { code: value }).then(function (r) {
      if (finished || codeOff) return;
      if (r.ok) {
        if (!has(r.code)) codes.push(r);
        renderTotals();
        if (!typed) return;
        $('[data-cod-code]').value = '';
        msg.textContent = codes.length < 2 || !discount() ? '' : 'Only one code can be used per order. ' + (code.code === r.code ? r.code + ' takes the most off, so it is applied.' : code.code + ' already takes the same or more off, so it stays.');
      }
      else if (typed) msg.textContent = r.error === 'code_used' ? 'This code has already been used.' : r.error === 'limit' ? 'Please try again in a little while.' : 'This code is not valid. Please check the spelling.';
    }).catch(function () { if (typed) msg.textContent = 'We could not check the code. Please try again.'; });
  }
  /* A code the customer copied on the page counts as chosen; one pasted here is applied at once. */
  document.addEventListener('copy', function () { var t = String(window.getSelection() || '').trim().toUpperCase(), box = document.querySelector('[data-offer-box]'); if (box && t && t === box.dataset.code) { store('eeOfferCode', t); codeOff = false; } });
  $('[data-cod-code]').addEventListener('paste', function (e) { var i = e.target; setTimeout(function () { applyCode(i.value, true); }); });
  $('[data-cod-remove]').addEventListener('click', function () { codes = []; dropCode(); $('[data-cod-code-msg]').textContent = ''; $('[data-cod-code]').value = ''; $('[data-cod-code]').focus(); });
  $('[data-cod-apply]').addEventListener('click', function () { applyCode($('[data-cod-code]').value, true); });
  $('[data-cod-code]').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); applyCode(e.target.value, true); } });
  function dropCode() { codes = codes.filter(function (c) { return c !== code; }); codeOff = true; renderTotals(); }   // a refused code gives way to the next best

  /* ---------- Fields ---------- */
  function mobile(v) { var m = /^(?:0092|92|0)?(3\d{9})$/.exec(v.replace(/\D/g, '')); return m && !/(\d)\1{6}$/.test(m[1]); }
  var CHECK = {
    firstName: function (v) { return v.length >= 2 ? '' : 'Enter your first name.'; },
    lastName: function (v) { return v.length >= 1 ? '' : 'Enter your last name.'; },
    phone: function (v) { return mobile(v) ? '' : v ? 'Enter a valid mobile number, like 0321 1234567.' : 'Enter your mobile number.'; },
    email: function (v) { return /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(v) ? '' : v ? 'Enter a valid email, like name@gmail.com.' : 'Enter your email.'; },
    address: function (v) { return v.length >= 10 ? '' : 'Enter your house, street and area so the rider can find you.'; },
    city: function (v) { return v.length >= 2 ? '' : 'Enter your city.'; }
  };
  function setError(name, text) {
    var i = form.elements[name], p = document.getElementById(i.id + 'Err');
    if (text) i.setAttribute('aria-invalid', 'true'); else i.removeAttribute('aria-invalid');
    p.textContent = text; p.hidden = !text;
  }
  function check(name) { var t = CHECK[name](form.elements[name].value.trim()); setError(name, t); return !t; }
  var TYPOS = { 'gmial.com': 1, 'gmai.com': 1, 'gmal.com': 1, 'gamil.com': 1, 'gnail.com': 1, 'gmail.con': 1, 'gmail.co': 1, 'gmail.cm': 1, 'gmaill.com': 1, 'gmail.comm': 1 };
  var hint = $('[data-cod-hint]');
  FIELDS.forEach(function (n) {
    var i = form.elements[n];
    i.addEventListener('blur', function () {
      if (i.value.trim()) check(n);
      if (n === 'email') { var p = i.value.trim().split('@'); var bad = p[1] && TYPOS[p[1].toLowerCase()]; hint.hidden = !bad; if (bad) hint.textContent = 'Did you mean ' + p[0] + '@gmail.com?'; }
    });
    i.addEventListener('input', function () { if (i.getAttribute('aria-invalid')) check(n); var o = {}; FIELDS.forEach(function (f) { o[f] = form.elements[f].value; }); store('eeCod', JSON.stringify(o)); });
  });
  hint.addEventListener('click', function () { var i = form.elements.email; i.value = i.value.trim().split('@')[0] + '@gmail.com'; hint.hidden = true; check('email'); i.focus(); });

  /* ---------- Meta Pixel: Shopify's own pixel only sees Shopify's checkout, so orders made here are reported here,
     once each, under the order's own event id. Loaded only when the form opens. ---------- */
  var pixel = dlg.dataset.pixel;
  function pixelAllowed() { try { var c = window.Shopify && Shopify.customerPrivacy; return !(c && c.marketingAllowed && !c.marketingAllowed()); } catch (e) { return true; } }
  function loadPixel() {
    if (!/^\d{10,20}$/.test(pixel) || !pixelAllowed()) return false;
    if (!window.fbq) {
      var n = window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
      if (!window._fbq) window._fbq = n; n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
      var s = document.createElement('script'); s.async = true; s.src = 'https://connect.facebook.net/en_US/fbevents.js'; document.head.appendChild(s);
    }
    if (!loadPixel.ready) { loadPixel.ready = true; fbq('set', 'autoConfig', false, pixel); fbq('init', pixel); }
    return true;
  }
  function pixelData(value) {
    return { value: value / 100, currency: 'PKR', content_type: 'product_group', content_ids: items.map(function (i) { return String(i.p); }),
      contents: items.map(function (i) { return { id: String(i.p), quantity: i.q }; }), num_items: items.reduce(function (s, i) { return s + i.q; }, 0) };
  }
  function trackStart() { if (store('eeCodIC') || !loadPixel()) return; store('eeCodIC', '1'); fbq('trackSingle', pixel, 'InitiateCheckout', pixelData(total())); }
  function trackPurchase(order, who) {
    if (store('eeCodP') === order.eventId) return; store('eeCodP', order.eventId);
    try { (window.dataLayer = window.dataLayer || []).push({ event: 'ee_cod_order', ee_order: order.number, value: order.totalMinor / 100, currency: 'PKR' }); } catch (e) {}
    // Google Analytics runs in a Shopify custom pixel, which can't see this page's dataLayer; it listens for this event instead.
    try { if (window.Shopify && Shopify.analytics && Shopify.analytics.publish) Shopify.analytics.publish('ee_cod_purchase', { transaction_id: String(order.number), value: order.totalMinor / 100, currency: 'PKR', coupon: code ? code.code : '', items: items.map(function (i) { return { item_id: String(i.v), item_name: i.t, quantity: i.q }; }) }); } catch (e) {}
    if (!loadPixel()) return;
    // fbevents hashes these in the browser before sending
    fbq('init', pixel, { em: who.email.toLowerCase(), ph: '92' + who.phone.replace(/\D/g, '').slice(-10), fn: who.firstName.toLowerCase(), ln: who.lastName.toLowerCase(), ct: who.city.toLowerCase().replace(/[^a-z]/g, ''), country: 'pk' });
    fbq('trackSingle', pixel, 'Purchase', pixelData(order.totalMinor), { eventID: order.eventId });
  }

  /* ---------- Klaviyo: reminder for people who leave the form ----------
     Shopify's "Checkout Started" never happens here, so the form reports its own "Started COD Order" once per visit.
     Only for visitors Klaviyo already knows, or who ticked the reminder box (unticked by default); anyone else's
     details stay in the form. The tick is stored in Klaviyo as email consent. Off without a list id in the theme settings. */
  var K = { site: dlg.dataset.klaviyoSite, list: dlg.dataset.klaviyoList }, optin = $('[data-cod-optin]'), kTimer = 0, kAsked = false;
  function kOn() { return !!(K.list && K.site && window.klaviyo && window.klaviyo.track && pixelAllowed()); }
  function kEmail() { var v = form.elements.email.value.trim(), d = v.split('@')[1]; return optin && optin.checked && !CHECK.email(v) && !TYPOS[d.toLowerCase()] ? v.toLowerCase() : ''; }
  function subscribe(email) {
    if (store('eeCodSub') === email) return; store('eeCodSub', email);
    fetch('https://a.klaviyo.com/client/subscriptions?company_id=' + encodeURIComponent(K.site), { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/vnd.api+json', Accept: 'application/vnd.api+json', revision: '2026-10-15' },
      body: JSON.stringify({ data: { type: 'subscription', attributes: { custom_source: 'COD order form', profile: { data: { type: 'profile', attributes: { email: email, subscriptions: { email: { marketing: { consent: 'SUBSCRIBED' } } } } } } }, relationships: { list: { data: { type: 'list', id: K.list } } } } }) })
      .then(function (r) { if (!r.ok) store('eeCodSub', null); }, function () { store('eeCodSub', null); });
  }
  function startedData() {
    var back = location.origin + (fromCart ? root : location.pathname) + '?cod=' + items.map(function (i) { return i.v + ':' + i.q; }).join(',');
    var lines = items.map(function (i) { var img = i.i && i.i.indexOf('//') === 0 ? 'https:' + i.i : i.i; img = img && img.replace(/width=\d+/, 'width=400').replace(/height=\d+/, 'height=400');
      return { quantity: i.q, line_price: unit(i, i.q) * i.q / 100, product: { id: i.p, title: i.t, images: [{ src: img }] } }; });
    return { $value: total() / 100, $event_id: 'cod_' + Date.now(), currency: 'PKR', Items: items.map(function (i) { return i.t; }), checkout_url: back, line_items: lines, $extra: { checkout_url: back, line_items: lines } };
  }
  function remind() {
    clearTimeout(kTimer);
    if (finished || busy || !items.length || store('eeCodK') || !kOn()) return;
    var data = startedData(), email = kEmail(), send = function () { store('eeCodK', '1'); klaviyo.track('Started COD Order', data); };
    if (email) { klaviyo.identify({ email: email, first_name: form.elements.firstName.value.trim() || undefined }, send); subscribe(email); return; }
    if (kAsked) return; kAsked = true;   // the answer may come later, and only one check runs at a time
    klaviyo.isIdentified(function (yes) { kAsked = false; if (yes && !finished && !store('eeCodK')) send(); });
  }
  function remindSoon(ms) { clearTimeout(kTimer); if (K.list) kTimer = setTimeout(remind, ms); }
  form.elements.email.addEventListener('change', function () { remindSoon(20000); });
  if (optin) optin.addEventListener('change', function () { remindSoon(20000); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden' && dlg.open) remind(); });

  var UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
  (function keepUtm() {
    var q = new URLSearchParams(location.search), o = {}; UTM.forEach(function (k) { if (q.get(k)) o[k] = q.get(k).slice(0, 200); });
    if (Object.keys(o).length) { o.landing_page = location.pathname.slice(0, 200); store('eeCodUtm', JSON.stringify(o)); }
  })();

  /* ---------- Open and close ---------- */
  function newTicket() { ticket = post('start', {}, 15000).then(function (r) { if (!r.ok) throw r;
    if (r.offers) { codeOnOffers = !!r.codeOnOffers; Object.keys(products).forEach(function (id) { products[id].o = r.offers[id]; products[id].x = (r.noCode || []).indexOf(id) > -1; }); var before = total(); items.forEach(function (i) { i.o = r.offers[i.v]; i.x = products[i.v].x; }); if (total() !== before && !busy) renderItems(); }
    return { value: r.ticket, at: Date.now() }; }); ticket.catch(function () {}); return ticket; }
  function open(list, cart, btn) {
    items = list; fromCart = cart; trigger = btn; finished = false;
    form.hidden = false; done.hidden = true; showAlert('');
    try { var o = JSON.parse(store('eeCod') || '{}'); FIELDS.forEach(function (f) { if (!form.elements[f].value && o[f]) form.elements[f].value = o[f]; }); } catch (e) {}
    renderItems(); newTicket();
    if (!dlg.open) dlg.showModal();
    document.documentElement.style.overflow = 'hidden';
    $('.cod__body').scrollTop = 0;
    if (!codeOff) savedCodes().forEach(function (c) { applyCode(c, false); });
    trackStart(); remindSoon(60000);
  }
  dlg.addEventListener('click', function (e) { if (e.target === dlg || e.target.closest('[data-cod-close]')) { if (!busy) dlg.close(); } });
  dlg.addEventListener('cancel', function (e) { if (busy) e.preventDefault(); });
  dlg.addEventListener('close', function () {
    document.documentElement.style.overflow = ''; remind();
    if (finished && fromCart) { location.reload(); return; }
    if (trigger && trigger.isConnected) trigger.focus();
  });
  function pick(id, q) { var p = products[id]; return p && p.a && q >= 1 && q <= MAX ? { v: String(id), p: p.p, t: p.t, c: p.c, w: p.w, i: p.i, u: p.u, s: p.s, m: p.m, o: p.o, x: p.x, q: q } : null; }
  /* The reminder email's button: ?cod=<variant>:<quantity>,… opens the form with the same things again. */
  (function reopen() {
    var q = new URLSearchParams(location.search).get('cod'); if (!q || !/^\d+:[1-5](,\d+:[1-5]){0,4}$/.test(q)) return;
    var list = q.split(',').map(function (x) { x = x.split(':'); return pick(x[0], Number(x[1])); });
    if (list.indexOf(null) < 0) open(list, false, null);
  })();
  document.addEventListener('submit', function (e) {
    var b = e.submitter; if (!b || e.defaultPrevented) return;
    if (b.hasAttribute('data-buy-now')) {
      var f = new FormData(e.target), it = f.get('selling_plan') ? null : pick(f.get('id'), parseInt(f.get('quantity') || '1', 10));
      if (!it) return;                                                                        // subscriptions and large quantities: Shopify's checkout
      e.preventDefault(); e.stopImmediatePropagation(); open([it], false, b);
    } else if (b.name === 'checkout') {
      e.preventDefault(); e.stopImmediatePropagation();
      var form0 = e.target;
      var native = function () { var h = document.createElement('input'); h.type = 'hidden'; h.name = 'checkout'; h.value = '1'; form0.appendChild(h); HTMLFormElement.prototype.submit.call(form0); };
      b.setAttribute('aria-busy', 'true');
      fetch(root + 'cart.js', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (c) {
        b.removeAttribute('aria-busy');
        var list = c.items.map(function (i) { return i.selling_plan_allocation ? null : pick(i.variant_id, i.quantity); });
        if (!list.length || list.length > 5 || list.indexOf(null) > -1) return native();
        var drawer = document.getElementById('CartDrawer'); if (drawer && drawer.open) drawer.close();
        open(list, true, b);
      }).catch(native);
    }
  }, true);

  /* ---------- Shopify's checkout: Pay online, and the way out when our server can't take the order ---------- */
  function toCheckout() {
    var add = fromCart ? Promise.resolve() : fetch(root + 'cart/add.js', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: items.map(function (i) { return { id: Number(i.v), quantity: i.q }; }) }) })
      .then(function (r) { if (!r.ok) throw r; });
    add.then(function () { location.href = root + 'checkout' + (code ? '?discount=' + encodeURIComponent(code.code) : ''); }, function () { showAlert('Checkout did not open. Please try again.'); });
  }
  var online = $('[data-cod-online]'); if (online) online.addEventListener('click', toCheckout);
  function showAlert(text, withCheckout) {
    alertBox.textContent = text; alertBox.hidden = !text;
    if (text && withCheckout) { alertBox.appendChild(document.createTextNode(' ')); var a = el('a', '', 'Order on the checkout page'); a.href = root + 'checkout'; a.addEventListener('click', function (e) { e.preventDefault(); toCheckout(); }); alertBox.appendChild(a); }
  }

  /* ---------- Send ---------- */
  function setBusy(on) { busy = on; go.toggleAttribute('disabled', on); go.setAttribute('aria-busy', String(on)); if (on) goText.textContent = 'Placing your order…'; else renderTotals(); }
  function send(who, tries) {
    return (ticket || newTicket()).catch(function () { return newTicket(); }).then(function (t) {
      var wait = Math.max(0, 2800 - (Date.now() - t.at));
      return new Promise(function (r) { setTimeout(r, wait); }).then(function () {
        var utm; try { utm = JSON.parse(store('eeCodUtm') || 'null') || undefined; } catch (e) {}
        return post('order', { ticket: t.value, items: items.map(function (i) { return { variantId: i.v, quantity: i.q }; }), firstName: who.firstName, lastName: who.lastName, phone: who.phone, email: who.email, address: who.address, city: who.city,
          code: code ? code.code : undefined, expectedTotalMinor: total(), website: form.elements.website.value, utm: utm });
      });
    }).then(function (r) {
      if (!r.ok && (r.error === 'expired' || r.error === 'too_fast') && tries > 0) { if (r.error === 'expired') newTicket(); return send(who, tries - 1); }
      return r;
    });
  }
  function failed(r) {
    if (r.error === 'invalid' && r.fields && r.fields.length) {
      r.fields.forEach(function (f) { if (CHECK[f]) setError(f, CHECK[f]('') || 'Please check this.'); });
      var first = $('[aria-invalid="true"]'); if (first) { first.focus(); return; }
    }
    if (r.error === 'code_used') { dropCode(); showAlert('You have used this discount code before, so we removed it. Your new total is ' + money(total()) + '. Tap confirm again to order.'); return; }
    if (r.error === 'code_invalid') { dropCode(); showAlert('This discount code no longer works, so we removed it. Your new total is ' + money(total()) + '. Tap confirm again to order.'); return; }
    if (r.error === 'duplicate') { showAlert('You have already placed this order' + (r.orderNumber ? ' (' + r.orderNumber + ')' : '') + '. There is no need to order again.'); return; }
    if (r.error === 'out_of_stock') { showAlert('We do not have that many in stock right now. Please choose fewer.'); return; }
    if (r.error === 'total_changed') { showAlert('The price has changed. Please refresh the page and order again. Your details will stay filled in.'); return; }
    if (r.error === 'limit') { showAlert('We cannot take another order here right now.', true); return; }
    showAlert('Your order did not go through. Please try once more.', true);
  }
  function success(order, who) {
    finished = true; store('eeCod', null); clearTimeout(kTimer);
    var agreed = kEmail(); if (agreed && kOn()) subscribe(agreed);
    /* Stops the reminder emails, also when the order has another email than the one Klaviyo knows this visitor by. */
    if (kOn()) klaviyo.isIdentified(function (yes) { if (yes) klaviyo.track('Completed COD Order', { $event_id: order.eventId }); });
    trackPurchase(order, who);
    newTicketAfter();   // after the reports above, which need the code
    $('[data-cod-done-text]').textContent = 'Thank you, ' + who.firstName + '! We will send the details to ' + who.email + ' and contact you on ' + who.phone + ' for delivery.';
    $('[data-cod-number]').textContent = order.number; $('[data-cod-paid]').textContent = money(order.totalMinor) + ' cash';
    var a = $('[data-cod-track]'); a.href = a.href.split('#')[0] + '#t=' + order.trackToken;
    form.hidden = true; done.hidden = false; $('[data-cod-done-title]').focus();
    if (fromCart) fetch(root + 'cart/clear.js', { method: 'POST', credentials: 'same-origin' }).catch(function () {});
  }
  function newTicketAfter() { ticket = null; codes = []; code = null; }
  form.addEventListener('submit', function (e) {
    e.preventDefault(); e.stopPropagation(); if (busy) return;
    showAlert('');
    var bad = FIELDS.filter(function (n) { return !check(n); });
    if (bad.length) { form.elements[bad[0]].focus(); return; }
    var who = {}; FIELDS.forEach(function (n) { who[n] = form.elements[n].value.trim(); });
    setBusy(true);
    send(who, 2).then(function (r) { setBusy(false); if (r.ok) success(r.order, who); else failed(r); })
      .catch(function () { setBusy(false); showAlert('There is a connection problem. Tap again. It will not create a second order.', true); });
  });
})();
