/* CRM Исы: мини-апп в Telegram (isadzheiranov.com/crm/).
   Данные людей выводятся только через textContent. Токен и initData живут только в памяти,
   в хранилище браузера ничего своего не пишем, а initData, которую туда кладёт tg.js, стираем после входа.
   Все id ходят в теле POST, не в адресе. */
(function () {
  'use strict';

  // ------------------------------------------------------------------ константы
  var API = 'https://monticut.com/isa-api/crm/';
  var MSK = 3 * 3600, HOUR = 3600, DAY = 86400;

  var tg = (window.Telegram && window.Telegram.WebApp) || null;
  var initData = (tg && tg.initData) || '';
  var qs = new URLSearchParams(location.search);
  var inTelegram = !!initData || window.TelegramWebviewProxy !== undefined ||
    !!(tg && tg.platform && tg.platform !== 'unknown') || /tgWebApp/.test(location.hash);
  // режим проверки вида: только вне Telegram и только с ?preview=1. Сервер в нём не вызывается вообще.
  var PREVIEW = qs.get('preview') === '1' && !inTelegram;
  var REF = qs.get('l') || '';
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(REF)) REF = '';

  var STAGES = {
    old: { label: 'До видео', dot: '#5c5c63' },
    'new': { label: 'Новая анкета', dot: '#ffd43b' },
    voice: { label: 'Голосовое ушло', dot: '#9d9da6' },
    talk: { label: 'Общаемся', dot: '#9d9da6' },
    call: { label: 'Созвон назначен', dot: '#ffd43b' },
    think: { label: 'Думает', dot: '#9d9da6' },
    bron: { label: 'Бронь', dot: '#5fd38d' },
    won: { label: 'Купил', dot: '#5fd38d' },
    lost: { label: 'Не сейчас', dot: '#ff6b6b' }
  };
  var SHEET_STAGES = ['new', 'voice', 'talk', 'call', 'think', 'bron', 'won', 'lost'];
  var FILTERS = [['all', 'Все'], ['new', 'Новые'], ['voice', 'Голосовое'], ['talk', 'Общаемся'], ['call', 'Созвон'],
    ['think', 'Думают'], ['bron', 'Бронь'], ['won', 'Купили'], ['lost', 'Не сейчас'], ['old', 'До видео'], ['nr', 'Не дошли'], ['off', 'Выключили бота'],
    ['said', 'Написали «РАЗБОР»'], ['bot', 'Бот ведёт'], ['quiet', 'Бот замолчал'], ['cant', 'Бот не может написать']];
  // шаги пути: подписи для воронки и фильтра «Остановились здесь»
  var STUCK_TXT = { began: 'Бросили анкету: ', anketa: 'Голосового пока нет: ', voice: 'Созвона пока нет: ', call: 'Пока не купили: ' };
  var STOP_LABEL = { start: 'Запустили бота', sub: 'Подписались на канал', video: 'Открыли видео', watched: 'Досмотрели видео', began: 'Начали анкету',
    anketa: 'Заполнили анкету', channel: 'Закрытый канал', voice: 'Голосовое от тебя', call: 'Созвон', won: 'Купили' };
  var STEP_NAMES = ['Навык', 'Сегмент', 'Упаковка', 'Клиенты', 'Оффер', 'Продажи'];
  var STEP_TINT = ['#7aa2ff', '#a98bff', '#f28dd0', '#ff9f6b', '#46c9d6', '#b8c46a'];
  var REASONS = ['Не отвечает', 'Не готов сейчас', 'Нет денег сейчас', 'Не подходит'];
  var WRITE_ST = { voice: 1, talk: 1, think: 1, bron: 1, lost: 1 };
  var BRON_FMT = [['group', 'Групповое', 45000], ['solo', 'Личное', 95000]];   // остаток после брони 5 000 ₽
  var BRON_FROM = { voice: 1, talk: 1, call: 1, think: 1 };                    // на этих этапах в карточке видна кнопка «Бронь пришла»
  var MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  var MON_FULL = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  var WD = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
  var ANS_LONG = ['Цель и срок', 'Что мешает расти / потолок', 'Что пробовал', 'Почему сейчас'];
  var ANS_GRID = ['Занятие', 'Доход', 'Пол', 'Возраст'];
  var ANS_OLD = ['Подписан', 'Как узнал', 'Интересный контент', 'Опыт с нейросетями'];
  var ANS_SKIP = { 'Имя': 1, 'Слабая ступень': 1, 'Балл и почему': 1 };
  var NOTE_MAX = 2000;

  // ------------------------------------------------------------------ состояние (только в памяти)
  var S = {
    t: null, bot: '', skew: 0, loaded: false, loadedAt: 0, loadErr: false, skel: false, fatal: null,
    rows: [], byUid: {}, acts: [],
    view: 'deals', tab: 'deals', scroll: { deals: 0, people: 0, stats: 0 },
    expanded: {},
    people: { q: '', f: 'all', step: 0, limit: 60 },
    card: null, queue: null, chat: null, writing: false, chatBusy: false,
    stats: { days: 7, cache: {}, loading: false, err: false, skel: false }
  };
  var P = {}; // постоянные элементы экрана «Люди»

  // ------------------------------------------------------------------ DOM: только createElement и textContent
  function $(id) { return document.getElementById(id); }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { for (var i = 0; i < c.length; i++) add(el, c[i]); return; }
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        var v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), v);
        else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') el[k] = v;
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  var SVGNS = 'http://www.w3.org/2000/svg';
  var ICONS = {
    chev: ['M9.5 5.5l6.5 6.5-6.5 6.5'],
    down: ['M6.5 9.5l5.5 5.5 5.5-5.5'],
    back: ['M15 5l-7 7 7 7'],
    chat: ['M20 11.6c0 3.9-3.6 7-8 7-1.1 0-2.2-.2-3.1-.6L4.5 19.5l1.2-3.4C4.6 14.9 4 13.3 4 11.6c0-3.9 3.6-7 8-7s8 3.1 8 7z'],
    copy: ['M9 9.5a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 20 9.5v9a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 9 18.5z', 'M15 5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16'],
    search: ['M10.8 4.5a6.3 6.3 0 1 0 0 12.6 6.3 6.3 0 1 0 0-12.6z', 'M19.5 19.5l-4.2-4.2'],
    x: ['M7 7l10 10', 'M17 7L7 17'],
    check: ['M5 12.5l4.5 4.5L19 7.5'],
    wifi: ['M3.5 9.5a12 12 0 0 1 17 0', 'M6.5 12.8a7.6 7.6 0 0 1 11 0', 'M9.6 16a3.2 3.2 0 0 1 4.8 0', 'M12 19.2h.01'],
    lock: ['M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3'],
    clock: ['M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16z', 'M12 8v4.5l3 2'],
    tg: ['M20.5 4.5L3.6 11.1c-.8.3-.8 1.4.1 1.6l4.2 1.3 1.6 5c.2.7 1.1.9 1.6.4l2.3-2.2 4.4 3.2c.6.4 1.4.1 1.6-.6l2.6-13.2c.2-.8-.6-1.4-1.5-1.1z', 'M8 14l9-6.5']
  };
  function icon(name, size) {
    var svg = document.createElementNS(SVGNS, 'svg');
    var sz = String(size || 20);
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', sz); svg.setAttribute('height', sz);
    svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true');
    (ICONS[name] || []).forEach(function (d) { var p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', d); svg.appendChild(p); });
    return svg;
  }

  // ------------------------------------------------------------------ Telegram
  function ver(v) { try { return !!(tg && !PREVIEW && tg.isVersionAtLeast(v)); } catch (e) { return false; } }
  function nativeBack() { return ver('6.1'); }
  function haptic(kind) {
    if (!ver('6.1')) return;
    try {
      if (kind === 'select') tg.HapticFeedback.selectionChanged();
      else tg.HapticFeedback.notificationOccurred(kind || 'success');
    } catch (e) {}
  }
  function setClosingConfirm(on) {
    if (!ver('6.2')) return;
    try { if (on) tg.enableClosingConfirmation(); else tg.disableClosingConfirmation(); } catch (e) {}
  }
  function reduced() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }

  // ------------------------------------------------------------------ время: всё по Москве
  function nowS() { return Math.floor(Date.now() / 1000 + S.skew); }
  function msk(ts) {
    var d = new Date((ts + MSK) * 1000);
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), wd: d.getUTCDay() };
  }
  function sod(ts) { return ts - (((ts + MSK) % DAY) + DAY) % DAY; }          // начало дня по Москве
  function at10(days) { return sod(nowS()) + days * DAY + 10 * HOUR; }         // через N дней в 10:00
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fTime(ts) { var p = msk(ts); return pad(p.h) + ':' + pad(p.mi); }
  function fDate(ts) {
    var p = msk(ts), y = msk(nowS()).y;
    return p.d + ' ' + MON[p.mo] + (p.y !== y ? ' ' + p.y : '');
  }
  function fDateTime(ts) { return fDate(ts) + ', ' + fTime(ts); }
  function ymd(ts) { var p = msk(ts); return p.y + '-' + pad(p.mo + 1) + '-' + pad(p.d); }
  function fromYmd(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 1000 - MSK : null;
  }
  function dayDiff(ts) { return Math.round((sod(ts) - sod(nowS())) / DAY); }
  function dayWord(ts, withTime) {
    var d = dayDiff(ts), t = withTime ? fTime(ts) : '';
    if (d === 0) return withTime ? t : 'сегодня';
    if (d === 1) return 'завтра' + (t ? ' ' + t : '');
    if (d === -1) return 'вчера' + (t ? ' ' + t : '');
    return fDate(ts);
  }
  function plural(n, one, few, many) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  }
  function waitInfo(sec) {
    var m = Math.max(1, Math.floor(sec / 60)), hh = Math.floor(m / 60), d = Math.floor(hh / 24);
    var text = m < 60 ? 'ждёт ' + m + ' мин' : hh < 24 ? 'ждёт ' + hh + ' ч' : 'ждёт ' + d + ' ' + plural(d, 'день', 'дня', 'дней');
    return { text: text, cls: hh >= 24 ? 'bad' : hh >= 12 ? 'warn' : '' };
  }
  function agoShort(sec) {
    if (sec < 60) return 'только что';
    var m = Math.floor(sec / 60);
    if (m < 60) return m + ' мин назад';
    var hh = Math.floor(m / 60);
    if (hh < 24) return hh + ' ч назад';
    var d = Math.floor(hh / 24);
    return d < 30 ? d + ' дн. назад' : fDate(nowS() - sec);
  }

  // ------------------------------------------------------------------ человек
  function stageOf(r) {
    if (r.stage && STAGES[r.stage]) return r.stage;
    if (!r.kind || r.kind === 'anketa') return r.step ? 'new' : 'old';
    return null; // «Не дошли»: без этапа
  }
  function ytText(r, cap) {
    var t = r.yt === 'label' ? fem(r, 'пришёл с YouTube', 'пришла с YouTube') : fem(r, 'ушёл смотреть на YouTube', 'ушла смотреть на YouTube');
    return cap ? t.charAt(0).toUpperCase() + t.slice(1) : t;
  }
  function norm(x) {
    var r = {};
    ['uid', 'ref', 'kind', 'name', 'un', 'stage', 'at', 'again', 'step', 'hint', 'pct', 'voice_at', 'call_at', 'next_at', 'ask_at',
      'reason', 'rev', 'last', 'q', 'partial', 'chan', 'reach', 'job', 'stop', 'stop_text', 'src', 'off_at', 'at_step'].forEach(function (k) { r[k] = x[k] == null ? null : x[k]; });
    r.name = String(r.name || 'без имени');
    r.bot = x.bot && typeof x.bot === 'object' && x.bot.text ? { st: String(x.bot.st || ''), text: String(x.bot.text) } : null;
    r.dm_said = !!x.dm_said;
    // label: пришёл с YouTube (смотрел там до бота), open: окно отправило его в YouTube. Процента нет в обоих
    r.yt = x.yt === 'label' || x.yt === 'open' ? x.yt : x.yt === true ? 'open' : null;
    r.dm_in = x.dm_in === 'razbor' || x.dm_in === 'sozvon' ? x.dm_in : null;
    r.phone = !!x.phone;
    r.female = !!x.female;
    r.again = +r.again || 0;
    r.rev = +r.rev || 0;
    r.step = r.step >= 1 && r.step <= 6 ? +r.step : null;
    r.q = fold(r.q);
    r.fname = fold(r.name);
    r.fun = r.un ? fold(r.un) : '';
    r.st = stageOf(r);
    return r;
  }
  // для поиска: без регистра, «ё» = «е» (Артём найдётся по «артем» и наоборот)
  function fold(s) { return String(s == null ? '' : s).toLowerCase().replace(/ё/g, 'е'); }
  function mergeRow(x) {
    if (!x || x.uid == null) return null;
    var old = S.byUid[x.uid];
    if (old && old.rev > (+x.rev || 0)) return old;
    var r = norm(x);
    if (old) S.rows[S.rows.indexOf(old)] = r; else S.rows.push(r);
    S.byUid[r.uid] = r;
    return r;
  }
  function fem(r, m, f) { return r && r.female ? f : m; }
  function stepText(n) { return n + '. ' + STEP_NAMES[n - 1]; }
  function overdue(r, t0) { return !!(r.st && r.st !== 'won' && r.next_at && r.next_at < t0); }
  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length || name === 'без имени') return '?';
    var a = Array.from(parts[0])[0] || '', b = parts[1] ? (/^\d+$/.test(parts[1]) ? parts[1].slice(0, 2) : Array.from(parts[1])[0]) : '';
    return (a + b).toUpperCase();
  }
  function progressText(r) {
    if (r.stop_text) return String(r.stop_text);
    if (r.kind === 'start') return fem(r, 'Только запустил бота', 'Только запустила бота');
    if (r.kind === 'partial' && r.partial && r.partial.of) return 'Вопрос ' + Math.min((+r.partial.n || 0) + 1, r.partial.of) + ' из ' + r.partial.of;
    if (r.kind === 'viewer') return r.yt ? ytText(r, true)
      : r.pct != null ? 'Видео ' + r.pct + '%' : fem(r, 'Открыл видео', 'Открыла видео');
    if (r.kind === 'request') return fem(r, 'Просился в канал без анкеты', 'Просилась в канал без анкеты');
    return '';
  }
  function stepTag(r) {
    if (!r.step) return null;
    var b = h('b', null, r.step + '.');
    b.style.color = STEP_TINT[r.step - 1];
    return h('span', { class: 'step' }, b, STEP_NAMES[r.step - 1]);
  }
  function pill(r, t0, caret) {
    var st = STAGES[r.st], od = overdue(r, t0);
    var dot = h('i', { class: 'dot' });
    if (!od) dot.style.background = st.dot;
    return h('span', { class: 'pill' + (od ? ' od' : '') }, dot, h('span', { class: 'pl' }, st.label + (od ? ' · просрочено' : '')),
      caret ? h('span', { class: 'car' }, icon('down', 14)) : null);
  }
  function snapOf(r) {
    return { stage: r.stage == null ? null : r.stage, voice_at: r.voice_at, call_at: r.call_at, next_at: r.next_at, reason: r.reason };
  }

  // ------------------------------------------------------------------ связь с сервером
  function transport(path, payload) {
    if (PREVIEW) return Mock.handle(path, payload);         // режим проверки: никаких запросов в сеть
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, 15000) : 0;
    return fetch(API + path, {
      method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(payload), signal: ctl ? ctl.signal : undefined
    }).then(function (res) {
      return res.text().then(function (txt) {
        var d = null;
        try { d = JSON.parse(txt); } catch (e) {}
        var good = d && typeof d === 'object' && !Array.isArray(d);
        return { ok: res.ok && !!good, status: res.status, data: good ? d : {} };
      });
    }).catch(function () {
      return { ok: false, net: true, status: 0, data: {} };
    }).then(function (r) { if (timer) clearTimeout(timer); return r; });
  }

  // tg.js кладёт параметры запуска вместе с initData (id, имя, подпись) в sessionStorage, а Telegram
  // держит их в адресе после #. После входа они не нужны: initData остаётся только в памяти этой страницы.
  var scrubbed = false;
  function scrubLaunchData() {
    if (scrubbed || PREVIEW) return;
    scrubbed = true;
    var key = '__telegram__initParams';
    try {
      var p = JSON.parse(sessionStorage.getItem(key) || 'null');
      if (p && typeof p === 'object' && !Array.isArray(p)) {
        if ('tgWebAppData' in p) { delete p.tgWebAppData; sessionStorage.setItem(key, JSON.stringify(p)); }
      } else if (p != null) sessionStorage.removeItem(key);
    } catch (e) { try { sessionStorage.removeItem(key); } catch (e2) {} }
    try {
      if (/tgWebAppData/.test(location.hash) && history.replaceState) history.replaceState(null, '', location.pathname + location.search);
    } catch (e) {}
  }

  var reloginP = null;
  function login() {
    return transport('login', { initData: initData }).then(function (r) {
      if (r.ok && typeof r.data.t === 'string' && r.data.t) {
        S.t = r.data.t;
        if (typeof r.data.bot === 'string') S.bot = r.data.bot;
        scrubLaunchData();
      }
      return r;
    });
  }
  function relogin() {
    if (!reloginP) {
      reloginP = login().then(function (r) { reloginP = null; return r; });
    }
    return reloginP;
  }
  function authFail(r) { return r.status === 401 || (r.status === 403 && r.data.error === 'auth'); }
  // каждый вызов кроме login несёт токен; на 401 один раз входим заново и повторяем
  function api(path, body, again) {
    if (S.fatal) return Promise.resolve({ ok: false, fatal: true, status: 0, data: {} });
    var payload = {};
    for (var k in body) if (Object.prototype.hasOwnProperty.call(body, k)) payload[k] = body[k];
    payload.t = S.t;
    return transport(path, payload).then(function (r) {
      var e = r.data && r.data.error;
      if (r.status === 403 && (e === 'not_admin' || e === 'origin')) { fatal('closed'); r.fatal = true; return r; }
      if (authFail(r)) {
        if (again) { fatal('stale'); r.fatal = true; return r; }
        return relogin().then(function (lr) {
          if (lr.ok && S.t) return api(path, body, true);
          if (lr.net) return { ok: false, net: true, status: 0, data: {} };
          var le = lr.data && lr.data.error;
          fatal(le === 'not_admin' || le === 'origin' ? 'closed' : 'stale');
          return { ok: false, fatal: true, status: lr.status, data: {} };
        });
      }
      return r;
    });
  }

  // ------------------------------------------------------------------ загрузка данных
  var loadP = null;
  function loadLeads() {
    if (loadP) return loadP;
    loadP = api('leads', {}).then(function (r) {
      loadP = null;
      if (r.fatal) return false;
      if (!r.ok) {
        if (!S.loaded) { fatal('net'); return false; }
        S.loadErr = true; renderSoft(); return false;
      }
      applyLeads(r.data); return true;
    });
    return loadP;
  }
  function applyLeads(d) {
    if (typeof d.now === 'number') S.skew = d.now - Date.now() / 1000;
    if (typeof d.bot === 'string') S.bot = d.bot;
    S.acts = Array.isArray(d.acts) ? d.acts.filter(function (x) { return typeof x === 'number'; }) : [];
    var rows = [], by = {};
    (Array.isArray(d.leads) ? d.leads : []).forEach(function (x) {
      if (!x || x.uid == null) return;
      var old = S.byUid[x.uid];
      var r = old && old.rev > (+x.rev || 0) ? old : norm(x);
      rows.push(r); by[r.uid] = r;
    });
    S.rows = rows; S.byUid = by;
    if (S.card && S.card.uid != null && !by[S.card.uid] && S.card.detail) mergeRow(S.card.detail);
    S.loaded = true; S.loadedAt = Date.now(); S.loadErr = false; S.skel = false;
    renderSoft();
  }
  function fetchDetail(uid, quiet) {
    var c = S.card;
    if (!c || c.uid !== uid) return;
    if (!quiet) {
      clearTimeout(c.skelT);
      c.skelT = setTimeout(function () { if (S.card === c && !c.detail) { c.skel = true; renderCard(); } }, 250);
    }
    api('lead', { uid: uid }).then(function (r) {
      clearTimeout(c.skelT);
      if (S.card !== c || r.fatal) return;
      if (r.ok && r.data.lead) {
        mergeRow(r.data.lead); c.detail = r.data.lead; c.err = false; c.skel = false;
        if (!(quiet && selectingInCard())) renderCard();
        return;
      }
      if (r.status === 404) { toast('Не нашёл этого человека'); leaveCard(); return; }
      if (!c.detail) { c.err = true; c.skel = false; renderCard(); }
    });
  }
  var refDone = false; // карточку из ссылки ?l= открыли (или такого человека нет)
  function openByRef(ref) {
    api('lead', { ref: ref }).then(function (r) {
      if (r.fatal || S.fatal) return;
      if (r.ok && r.data.lead) {
        refDone = true;
        var row = mergeRow(r.data.lead);
        if (row) openCard(row.uid, false, r.data.lead);
      } else if (r.status === 404) { refDone = true; toast('Не нашёл этого человека'); }
      else toast('Не открылась карточка. Проверь интернет', 'Повторить', function () { openByRef(ref); }, 6000);
    });
  }

  // ------------------------------------------------------------------ экраны и навигация
  var ROOTS = { deals: 1, people: 1, stats: 1 };
  function go(view, anim) {
    var ae = document.activeElement;
    if (isText(ae) && ae.blur) ae.blur();
    document.body.classList.remove('kb');
    if (ROOTS[S.view]) S.scroll[S.view] = window.scrollY;
    S.view = view;
    if (ROOTS[view]) S.tab = view;
    ['deals', 'people', 'stats', 'card', 'error'].forEach(function (v) { $('v-' + v).hidden = v !== view; });
    document.body.setAttribute('data-view', view);
    $('tabbar').hidden = !ROOTS[view];
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.setAttribute('aria-selected', b.getAttribute('data-tab') === S.tab ? 'true' : 'false');
    });
    updateBack();
    render();
    var el = $('v-' + view);
    if (anim) { el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter'); } else el.classList.remove('enter');
    var y = ROOTS[view] ? (S.scroll[view] || 0) : 0;
    window.scrollTo(0, y);
    requestAnimationFrame(function () { window.scrollTo(0, y); });
  }
  // открытая шторка тоже показывает «Назад»: без него системный «назад» на Android закрывает всё приложение
  function updateBack() {
    if (!nativeBack()) return;
    try { if (!S.fatal && (S.view === 'card' || Sheet.open)) tg.BackButton.show(); else tg.BackButton.hide(); } catch (e) {}
  }
  function render() {
    if (S.view === 'deals') renderDeals();
    else if (S.view === 'people') renderPeople();
    else if (S.view === 'stats') renderStats();
    else if (S.view === 'card') renderCard();
    renderBar();
    renderBadge();
  }
  // мягкая перерисовка после обновления данных: не трогает то, что человек сейчас печатает
  function renderSoft() {
    if (S.fatal) return;
    renderBadge();
    if (S.writing) return;
    if (S.view === 'deals') renderDeals();
    else if (S.view === 'people') renderPeopleList();
    else if (S.view === 'card') { if (!selectingInCard()) renderCard(); renderBar(); }
  }
  function renderBadge() {
    var n = S.rows.filter(function (r) { return r.st === 'new'; }).length, b = $('tbadge');
    b.hidden = !n;
    b.textContent = n > 99 ? '99+' : String(n);
  }
  function switchTab(t) {
    if (!ROOTS[t] || S.fatal) return;
    haptic('select');
    if (S.view === t) { window.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' }); return; }
    go(t);
    if (t === 'stats') loadStats(S.stats.days);
  }
  function goBack() {
    if (Sheet.open) { Sheet.close(); return; }
    if (S.view !== 'card') return;
    if (S.card && S.card.noteDirty) { openNoteSheet(); return; }
    leaveCard();
  }
  function leaveCard() {
    setClosingConfirm(false);
    S.queue = null; S.card = null;
    go(S.tab);
  }

  // ------------------------------------------------------------------ общие куски разметки
  function skeleton(n) {
    var g = h('div', { class: 'group', 'aria-hidden': 'true' });
    for (var i = 0; i < n; i++) {
      g.appendChild(h('div', { class: 'sk-row' }, h('div', { class: 'sk sk-av' }),
        h('div', { class: 'sk-ls' }, h('div', { class: 'sk sk-l', style: 'width:' + (46 + (i * 17) % 30) + '%' }),
          h('div', { class: 'sk sk-l', style: 'width:' + (62 + (i * 11) % 26) + '%' }))));
    }
    return g;
  }
  function section(key, title, list, rowFn, opt) {
    opt = opt || {};
    var wrap = h('section', { class: 'sec' + (opt.first ? ' first' : '') });
    if (title) {
      wrap.appendChild(h('div', { class: 'sec-h' },
        h('h2', null, title, opt.count ? h('span', { class: 'cnt num' }, ' (' + list.length + ')') : null),
        opt.action || null));
    }
    // кнопка из opt.hintAction стоит в строке подсказки: в шапке рядом с длинным заголовком ей на 375px не хватает места
    if (opt.hint) {
      wrap.appendChild(opt.hintAction ? h('div', { class: 'sec-hint act' }, h('p', null, opt.hint), opt.hintAction)
        : h('p', { class: 'sec-hint' }, opt.hint));
    }
    var all = S.expanded[key], shown = all ? list : list.slice(0, 5);
    var box = h('div', { class: opt.bare ? 'stack' : 'group' });
    shown.forEach(function (r) { box.appendChild(rowFn(r)); });
    wrap.appendChild(box);
    if (!all && list.length > 5) {
      wrap.appendChild(h('button', { class: 'more', type: 'button', onclick: function () { S.expanded[key] = true; renderDeals(); } },
        'Показать все (' + list.length + ')'));
    }
    return wrap;
  }
  function chatBtn(uid, label) {
    return h('button', { class: 'btn g sm', type: 'button', onclick: function (e) { openChat(uid, e.currentTarget); } }, icon('chat', 18), label || 'Чат');
  }

  // ------------------------------------------------------------------ Дела
  function renderDeals() {
    var v = $('v-deals');
    clear(v);
    if (PREVIEW) v.appendChild(pvBadge());
    var now = nowS(), p = msk(now), t0 = sod(now), t1 = t0 + DAY;
    var done = S.acts.filter(function (ts) { return ts >= t0; }).length;
    v.appendChild(h('header', { class: 'hdr' },
      h('p', { class: 'hdr-date' }, WD[p.wd] + ', ' + p.d + ' ' + MON_FULL[p.mo]),
      h('div', { class: 'hdr-row' }, h('h1', { class: 'title' }, 'Дела'),
        S.loaded ? h('p', { class: 'done' }, 'Сделано сегодня: ', h('b', { class: 'num' }, String(done))) : null)));
    if (!S.loaded) { if (S.skel) v.appendChild(skeleton(5)); return; }

    var rows = S.rows, first = true, any = false;
    function put(el) { if (first) el.classList.add('first'); first = false; any = true; v.appendChild(el); }

    var banners = rows.filter(function (r) {
      return (r.st === 'new' || r.st === 'old') && r.ask_at && now - r.ask_at < 3 * HOUR && r.ask_at > (r.voice_at || 0);
    }).sort(function (a, b) { return b.ask_at - a.ask_at; });
    if (banners.length) put(section('ban', null, banners, function (r) { return bannerCard(r, now); }, { bare: true }));

    var calls = rows.filter(function (r) { return r.st === 'call' && r.call_at && r.call_at >= now - HOUR && r.call_at < t1; })
      .sort(function (a, b) { return a.call_at - b.call_at; });
    if (calls.length) put(section('calls', 'Созвоны сегодня', calls, callRow));

    var outs = rows.filter(function (r) { return r.st === 'call' && r.call_at && r.call_at < now - HOUR; })
      .sort(function (a, b) { return a.call_at - b.call_at; });
    if (outs.length) put(section('outs', 'Как прошёл созвон?', outs, outcomeRow));

    var voices = rows.filter(function (r) { return r.st === 'new'; })
      .sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
    if (voices.length) {
      var said = voices.filter(function (r) { return r.dm_said || r.dm_in === 'razbor'; }).length;
      put(section('voice', 'Записать голосовое', voices, function (r) { return voiceRow(r, now); }, {
        count: true, hint: 'Сначала те, кто ждёт дольше' + (said ? '. Написали «РАЗБОР»: ' + said + ', проверь личку' : ''),
        hintAction: h('button', { class: 'btn ghost sm', type: 'button', onclick: startQueue }, 'По очереди')
      }));
    }

    var writes = rows.filter(function (r) { return WRITE_ST[r.st] && r.next_at && r.next_at < t1; })
      .sort(function (a, b) {
        var ao = a.next_at < t0 ? 0 : 1, bo = b.next_at < t0 ? 0 : 1;
        return ao - bo || a.next_at - b.next_at;
      });
    if (writes.length) put(section('write', 'Пора написать', writes, function (r) { return writeRow(r, now, t0); }, { count: true }));

    if (!any) {
      v.appendChild(h('div', { class: 'empty' },
        h('p', { class: 'empty-t' }, 'На сегодня всё ✓'),
        h('p', { class: 'empty-s' }, 'Новые анкеты появятся здесь сами.')));
    }
    S.updEl = h('p', { class: 'upd' });
    v.appendChild(S.updEl);
    renderUpd();
  }
  function renderUpd() {
    var el = S.updEl;
    if (!el || !el.isConnected) return;
    clear(el);
    if (S.loadErr) {
      add(el, ['Нет связи. Проверь интернет', h('button', { class: 'link', type: 'button', onclick: function () { loadLeads(); } }, 'Повторить')]);
      return;
    }
    var m = Math.floor((Date.now() - S.loadedAt) / 60000);
    el.textContent = m < 1 ? 'Обновлено только что' : 'Обновлено ' + m + ' мин назад';
  }
  function bannerCard(r, now) {
    var mins = Math.max(1, Math.floor((now - r.ask_at) / 60));
    var ago = mins < 60 ? mins + ' мин' : Math.floor(mins / 60) + ' ч';
    return h('div', { class: 'banner' },
      h('p', null, 'Ты открывал чат с ', h('b', null, r.name), ' ' + ago + ' назад. Голосовое ушло?'),
      h('div', { class: 'duo' },
        h('button', { class: 'btn g sm', type: 'button', onclick: function (e) { write(r.uid, 'ack', {}, e.currentTarget, { quiet: true }); } }, 'Нет ещё'),
        h('button', { class: 'btn y sm', type: 'button', onclick: function (e) { write(r.uid, 'voice', {}, e.currentTarget); } }, 'Да, ушло')));
  }
  function callRow(r) {
    return h('div', { class: 'row' },
      h('button', { class: 'row-main', type: 'button', onclick: function () { openCard(r.uid); } },
        h('div', { class: 'l1' }, h('span', { class: 'nm' }, h('span', { class: 'tm num' }, fTime(r.call_at)), ' · ', r.name)),
        h('div', { class: 'l2' }, stepTag(r), r.female ? h('span', { class: 'tag f' }, 'Созвон с сёстрами') : null)),
      h('span', { class: 'chev' }, icon('chev', 18)));
  }
  function outcomeRow(r) {
    return h('div', { class: 'row' },
      h('button', { class: 'row-main', type: 'button', onclick: function () { openCard(r.uid); } },
        h('div', { class: 'l1' }, h('span', { class: 'nm' }, r.name)),
        h('div', { class: 'l2' }, h('span', { class: 'hint fit num' }, 'созвон ' + dayWord(r.call_at, true)), stepTag(r))),
      h('button', { class: 'btn y sm', type: 'button', onclick: function () { openOutcomeSheet(r.uid); } }, 'Итог'));
  }
  function voiceRow(r, now) {
    var w = waitInfo(now - (r.at || now));
    var small = [];
    if (r.yt) small.push(ytText(r, false));
    else if (r.pct != null) small.push('видео ' + r.pct + '%');
    if (r.again > 0) small.push(fem(r, 'Заполнил заново', 'Заполнила заново'));
    if (r.dm_in) small.push(fem(r, 'написал ', 'написала ') + (r.dm_in === 'razbor' ? '«РАЗБОР»' : '«СОЗВОН»') + ' в личку');
    else if (r.dm_said) small.push(fem(r, 'говорит, что написал «РАЗБОР»', 'говорит, что написала «РАЗБОР»'));
    return h('div', { class: 'row' },
      h('button', { class: 'row-main', type: 'button', onclick: function () { openCard(r.uid); } },
        h('div', { class: 'l1' }, h('span', { class: 'nm' }, r.name), h('span', { class: 'meta num ' + w.cls }, w.text)),
        (r.step || r.hint) ? h('div', { class: 'l2' }, stepTag(r), r.hint ? h('span', { class: 'hint' }, r.hint) : null) : null,
        small.length ? h('p', { class: 'l3 num' }, small.join(' · ')) : null),
      chatBtn(r.uid));
  }
  function writeRow(r, now, t0) {
    var od = r.next_at < t0, why;
    if (r.st === 'voice') {
      var dv = Math.floor((now - (r.voice_at || now)) / DAY);
      why = dv < 1 ? 'Голосовое ушло сегодня, ответа нет' : 'Голосовое ушло ' + dv + ' дн. назад, ответа нет';
    } else if (r.st === 'talk') {
      var dt = Math.floor((now - (r.last || now)) / DAY);
      why = dt < 1 ? 'Нет движения меньше дня' : 'Нет движения ' + dt + ' дн.';
    } else if (r.st === 'think') why = fem(r, 'Обещал подумать, пора вернуться', 'Обещала подумать, пора вернуться');
    else if (r.st === 'bron') why = fem(r, 'Внёс бронь, ждём всю сумму', 'Внесла бронь, ждём всю сумму');
    else why = fem(r, 'Просил вернуться позже', 'Просила вернуться позже');
    if (r.dm_in === 'sozvon') why = fem(r, 'Написал «СОЗВОН» в личку', 'Написала «СОЗВОН» в личку');
    return h('div', { class: 'row col' },
      h('button', { class: 'row-main', type: 'button', onclick: function () { openCard(r.uid); } },
        h('div', { class: 'l1' }, h('span', { class: 'nm' }, r.name),
          h('span', { class: 'meta num' + (od ? ' bad' : '') }, od ? 'просрочено' : dayWord(r.next_at))),
        h('p', { class: 'why' }, why)),
      h('div', { class: 'row-acts' }, chatBtn(r.uid),
        h('button', { class: 'btn g sm', type: 'button', onclick: function (e) { write(r.uid, 'next', { next_at: at10(1) }, e.currentTarget); } }, 'Завтра')));
  }

  // ------------------------------------------------------------------ Люди
  function buildPeopleTop() {
    P.input = h('input', {
      type: 'search', class: 'search', placeholder: 'Имя, ник или слово из ответов', 'aria-label': 'Поиск',
      autocorrect: 'off', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search',
      oninput: function () { S.people.q = P.input.value; S.people.limit = 60; P.clearBtn.hidden = !P.input.value; renderPeopleList(); },
      onkeydown: function (e) { if (e.key === 'Enter') P.input.blur(); }
    });
    P.clearBtn = h('button', { class: 'sclear', type: 'button', 'aria-label': 'Очистить', hidden: true,
      onclick: function () { P.input.value = ''; S.people.q = ''; P.clearBtn.hidden = true; renderPeopleList(); P.input.focus(); } }, icon('x', 18));
    P.stageChips = {};
    var row1 = h('div', { class: 'chips', role: 'group', 'aria-label': 'Этап' });
    FILTERS.forEach(function (f) {
      var n = h('span', { class: 'cn num' });
      var b = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false',
        onclick: function () { haptic('select'); S.people.f = f[0]; S.people.limit = 60; renderPeopleList(); window.scrollTo(0, 0); } }, f[1], n);
      b._n = n; P.stageChips[f[0]] = b; row1.appendChild(b);
    });
    P.stepChips = [];
    var row2 = h('div', { class: 'chips', role: 'group', 'aria-label': 'Ступень' }, h('span', { class: 'chips-l' }, 'Ступень:'));
    for (var i = 0; i <= 6; i++) {
      (function (k) {
        var b = h('button', { class: 'chip sq', type: 'button', 'aria-pressed': 'false',
          onclick: function () { haptic('select'); S.people.step = k; S.people.limit = 60; renderPeopleList(); } }, k ? String(k) : 'Все');
        P.stepChips.push(b); row2.appendChild(b);
      })(i);
    }
    P.top = h('div', { class: 'ptop' }, h('label', { class: 'sfield' }, icon('search', 18), P.input, P.clearBtn), row1, row2);
    P.list = h('div', { class: 'plist' });
  }
  function renderPeople() {
    if (!P.top) buildPeopleTop();
    var v = $('v-people');
    if (!P.top.isConnected) {
      clear(v);
      if (PREVIEW) v.appendChild(pvBadge());
      v.appendChild(h('header', { class: 'hdr' }, h('h1', { class: 'title' }, 'Люди')));
      v.appendChild(P.top); v.appendChild(P.list);
    }
    renderPeopleList();
  }
  function matchQ(r, q) {
    if (!q) return true;
    var q2 = q.charAt(0) === '@' ? q.slice(1) : q;
    return r.fname.indexOf(q) >= 0 || (!!r.fun && r.fun.indexOf(q2) >= 0) || r.q.indexOf(q) >= 0;
  }
  function inFilter(r, f) {
    if (f === 'all') return true;
    if (f === 'nr') return !r.st;
    if (f === 'off') return r.reach === 'no';
    if (f === 'said') return r.dm_said || r.dm_in === 'razbor';
    if (f === 'bot') return !!(r.bot && r.bot.st === 'lead');
    if (f === 'quiet') return !!(r.bot && (r.bot.st === 'wait' || r.bot.st === 'done') && r.un);   // можно написать самому
    if (f === 'cant') return !!(r.bot && r.bot.st === 'cant');
    if (f.indexOf('at:') === 0) return r.at_step === f.slice(3);
    return r.st === f;
  }
  // из «Цифр»: показать в «Людях» тех, кто остановился на шаге
  function showStuck(k) {
    haptic('select');
    S.people.f = 'at:' + k; S.people.q = ''; S.people.step = 0; S.people.limit = 60;
    if (P.input) { P.input.value = ''; P.clearBtn.hidden = true; }
    S.scroll.people = 0;
    go('people');
  }
  function renderPeopleList() {
    if (!P.list) return;
    var now = nowS(), t0 = sod(now), pp = S.people;
    var q = fold(pp.q.trim());
    var base = S.rows.filter(function (r) { return (!pp.step || r.step === pp.step) && matchQ(r, q); });
    FILTERS.forEach(function (f) {
      var b = P.stageChips[f[0]];
      b._n.textContent = String(base.filter(function (r) { return inFilter(r, f[0]); }).length);
      b.setAttribute('aria-pressed', pp.f === f[0] ? 'true' : 'false');
    });
    P.stepChips.forEach(function (b, i) { b.setAttribute('aria-pressed', pp.step === i ? 'true' : 'false'); });

    var list = base.filter(function (r) { return inFilter(r, pp.f); });
    if (P.stopBar) { P.stopBar.remove(); P.stopBar = null; }
    if (pp.f.indexOf('at:') === 0) {
      P.stopBar = h('div', { class: 'stopbar' }, h('span', null, 'Последний шаг: ', h('b', null, STOP_LABEL[pp.f.slice(3)] || '')),
        h('button', { class: 'chip', type: 'button', 'aria-pressed': 'true', onclick: function () {
          haptic('select'); S.people.f = 'all'; renderPeopleList(); } }, 'Сбросить', icon('x', 14)));
      P.top.appendChild(P.stopBar);
    }
    if (pp.f === 'nr' || pp.f === 'off' || pp.f.indexOf('at:') === 0) list.sort(function (a, b) { return (b.last || 0) - (a.last || 0); });
    else {
      list.sort(function (a, b) {
        var ao = overdue(a, t0) ? 0 : 1, bo = overdue(b, t0) ? 0 : 1;
        if (ao !== bo) return ao - bo;
        var an = a.st && a.st !== 'won' ? a.next_at : null, bn = b.st && b.st !== 'won' ? b.next_at : null;
        if (an && bn) return an - bn;
        if (an || bn) return an ? -1 : 1;
        return (b.at || b.last || 0) - (a.at || a.last || 0);
      });
    }
    clear(P.list);
    if (!S.loaded) { if (S.skel) P.list.appendChild(skeleton(6)); return; }
    if (!list.length) {
      if (q || pp.step) {
        P.list.appendChild(h('div', { class: 'empty' }, h('p', { class: 'empty-t' }, 'Никого не нашёл'),
          h('button', { class: 'btn g sm', type: 'button', onclick: function () {
            P.input.value = ''; P.clearBtn.hidden = true; S.people.q = ''; S.people.step = 0; S.people.f = 'all'; renderPeopleList();
          } }, 'Сбросить')));
      } else P.list.appendChild(h('div', { class: 'empty' }, h('p', { class: 'empty-s' }, 'Здесь пока никого')));
      return;
    }
    if (pp.f === 'old') {
      P.list.appendChild(h('button', { class: 'btn g sortbtn', type: 'button', onclick: function () { startSort(list); } }, 'Разобрать по одной'));
    }
    var g = h('div', { class: 'group' });
    list.slice(0, pp.limit).forEach(function (r) { g.appendChild(personRow(r, now, t0)); });
    P.list.appendChild(g);
    if (list.length > pp.limit) {
      P.list.appendChild(h('button', { class: 'more', type: 'button', onclick: function () { S.people.limit = 1e9; renderPeopleList(); } },
        'Показать все (' + list.length + ')'));
    }
  }
  function personRow(r, now, t0) {
    var av = h('span', { class: 'av', 'aria-hidden': 'true' }, initials(r.name));
    if (r.step) { av.style.background = STEP_TINT[r.step - 1] + '26'; av.style.color = STEP_TINT[r.step - 1]; }
    var meta, cls = '';
    if (r.st && r.st !== 'won' && r.st === 'call' && r.call_at) { meta = dayWord(r.call_at, true); cls = r.call_at < t0 ? ' bad' : ''; }
    else if (r.st && r.st !== 'won' && r.next_at) { meta = dayWord(r.next_at); cls = r.next_at < t0 ? ' bad' : ''; }
    else if (r.last || r.at) { meta = agoShort(Math.max(0, now - (r.last || r.at))); cls = ' mut'; }
    else meta = ''; // время неизвестно (например, заявка в канал до запуска CRM): не пишем «только что»
    var l2;
    if (!r.st) l2 = h('span', { class: 'hint fit' }, progressText(r));
    else if (S.people.f === 'off' || S.people.f.indexOf('at:') === 0) l2 = [stepTag(r), h('span', { class: 'hint fit' }, progressText(r))];
    else if (r.st === 'old') l2 = [r.job ? h('span', { class: 'tag' }, r.job) : null, pill(r, t0),
      !r.job && r.hint ? h('span', { class: 'hint' }, r.hint) : null];
    else l2 = [stepTag(r), pill(r, t0)];
    if (r.reach === 'no') l2 = [h('span', { class: 'tag off' }, 'бот выключен')].concat(l2 || []);
    return h('button', { class: 'prow', type: 'button', onclick: function () { openCard(r.uid); } }, av,
      h('span', { class: 'body' },
        h('span', { class: 'l1' }, h('span', { class: 'nm' }, r.name), meta ? h('span', { class: 'meta num' + cls }, meta) : null),
        h('span', { class: 'l2' }, l2)));
  }

  // ------------------------------------------------------------------ Карточка
  function openCard(uid, inQueue, detail) {
    if (!inQueue) S.queue = null;
    setClosingConfirm(false);
    var c = S.card = { uid: uid, detail: detail || null, err: false, skel: false, noteSaved: '', noteDirty: false, el: {},
      ansKey: null, histKey: null, openHist: {} };
    var v = $('v-card');
    clear(v);
    if (PREVIEW) v.appendChild(pvBadge());
    if (!nativeBack()) v.appendChild(h('button', { class: 'back', type: 'button', onclick: goBack }, icon('back', 22), 'Назад'));
    ['qtop', 'head', 'stage', 'bron', 'path', 'step', 'video', 'answers', 'contact', 'note', 'hist'].forEach(function (k) {
      c.el[k] = h('div', { class: 'c-' + k }); v.appendChild(c.el[k]);
    });
    buildNote(c);
    go('card', true);
    if (!detail) fetchDetail(uid, false);
  }
  function cardRow() { var c = S.card; return c && (S.byUid[c.uid] || (c.detail && norm(c.detail))); }
  function renderCard() {
    var c = S.card;
    if (!c) return;
    if (c.done) { renderQueueDone(); return; }
    var r = cardRow();
    if (!r) return;
    var now = nowS(), t0 = sod(now), d = c.detail, el = c.el;

    // очередь: «2 из 4»
    clear(el.qtop);
    if (S.queue) {
      var q = S.queue, bar = h('div', { class: 'bar' }, h('i'));
      bar.firstChild.style.width = Math.round((q.i + 1) / q.uids.length * 100) + '%';
      add(el.qtop, h('div', { class: 'qtop num' }, h('span', null, (q.i + 1) + ' из ' + q.uids.length), bar));
    }

    // шапка
    clear(el.head);
    var meta = (r.un ? '@' + r.un : 'нет ника');
    if (r.kind === 'anketa' && r.at) meta += ' · анкета ' + fDateTime(r.at);
    var badges = [];
    if (r.female) badges.push(h('span', { class: 'tag f' }, 'Созвон с сёстрами'));
    if (r.again > 0) badges.push(h('span', { class: 'tag' }, fem(r, 'Заполнил заново', 'Заполнила заново')));
    add(el.head, [h('h1', { class: 'c-name' }, r.name), h('p', { class: 'c-meta num' }, meta),
      badges.length ? h('div', { class: 'badges' }, badges) : null]);

    // этап
    clear(el.stage);
    if (r.st) {
      var suffix = '';
      if (r.st === 'call' && r.call_at) suffix = '· созвон ' + fDateTime(r.call_at);
      else if (r.next_at && r.st !== 'won') suffix = '· вернуться ' + fDate(r.next_at);
      add(el.stage, h('button', { class: 'stage-btn', type: 'button', 'aria-label': 'Этап: ' + STAGES[r.st].label + '. Изменить',
        onclick: function () { openStageSheet(r.uid); } }, pill(r, t0, true), suffix ? h('span', { class: 'num' }, suffix) : null));
      if (r.st === 'lost' && r.reason) add(el.stage, h('p', { class: 'reason' }, r.reason));
    }

    // бронь: кнопка, а после неё условия и готовый текст
    clear(el.bron);
    if (!S.queue && BRON_FROM[r.st]) {
      add(el.bron, h('button', { class: 'btn g bron-btn', type: 'button', onclick: function () { openBronSheet(r.uid); } }, 'Бронь пришла'));
    } else if (r.st === 'bron' && d && d.bron) {
      add(el.bron, h('div', { class: 'card c-gap bron' }, h('p', { class: 'k' }, 'Бронь'),
        h('p', { class: 'bron-l num' }, bronLine(d.bron)),
        h('div', { class: 'row-acts' },
          h('button', { class: 'btn g sm', type: 'button', onclick: function () { openBronText(r.uid, d.bron, d.prep); } }, 'Текст для лички'),
          h('button', { class: 'btn g sm', type: 'button', onclick: function () { openBronSheet(r.uid); } }, 'Изменить'))));
    }

    // путь: где человек остановился и чего не хватило
    clear(el.path);
    add(el.path, pathBlock(r, d));

    // слабая ступень
    clear(el.step);
    // сервер отдаёт полный ответ отдельным полем step_why (в answers его нет), hint обрезан до 90 знаков
    var why = (d && typeof d.step_why === 'string' && d.step_why.trim()) ? d.step_why : ansGet(d, 'Балл и почему');
    if (r.step) {
      add(el.step, h('div', { class: 'card weak c-gap' }, h('p', { class: 'k' }, 'Слабая ступень'),
        h('p', { class: 'step-big' }, stepText(r.step)),
        (why || r.hint) ? h('p', { class: 'step-why' }, why || r.hint) : null));
    } else if (r.kind === 'anketa') {
      add(el.step, h('div', { class: 'card weak c-gap' }, h('p', { class: 'k' }, 'Слабая ступень'),
        h('p', { class: 'step-why mut' }, 'Слабую ступень не спрашивали (анкета до видео)')));
    }

    // видео
    clear(el.video);
    var vd = d && d.video, pct = vd && vd.pct != null ? vd.pct : r.pct;
    if (pct != null) {
      var watched = vd ? !!vd.watched : pct >= 90;
      var fill = h('i');
      fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
      add(el.video, h('div', { class: 'vrow' }, h('div', { class: 'bar' }, fill),
        h('span', { class: 'vtxt num' + (watched ? ' ok' : '') },
          'Видео: ' + (watched ? fem(r, 'досмотрел', 'досмотрела') : fem(r, 'посмотрел', 'посмотрела')) + ' ' + pct + '%'
          + (vd && vd.yt ? ', потом YouTube' : ''))));
    } else if (r.yt) {
      add(el.video, h('div', { class: 'vrow' }, h('span', { class: 'vtxt' },
        'Видео: ' + ytText(r, false) + ', ' + fem(r, 'сколько смотрел, не видно', 'сколько смотрела, не видно'))));
    }

    // ответы: пересобираем, только когда они поменялись, иначе обновление раз в минуту
    // сбрасывает выделенный текст и дёргает прокрутку
    var ansKey = d ? 'd' + JSON.stringify(d.answers || null) : c.err ? 'err' : c.skel ? 'skel' : '';
    if (ansKey !== c.ansKey) {
      c.ansKey = ansKey;
      clear(el.answers);
      if (!d) {
        if (c.err) {
          add(el.answers, h('div', { class: 'inline-err' }, 'Нет связи. Проверь интернет',
            h('button', { class: 'link', type: 'button', onclick: function () { c.err = false; renderCard(); fetchDetail(c.uid, false); } }, 'Повторить')));
        } else if (c.skel) add(el.answers, h('div', { class: 'c-gap' }, skeleton(3)));
      } else {
        var ans = answersBlock(d.answers);
        if (ans) add(el.answers, h('div', { class: 'card c-gap' }, ans));
      }
    }

    // связь
    clear(el.contact);
    var lines = [];
    if (r.un) lines.push(copyRow('@' + r.un));
    if (d && d.phone) lines.push(copyRow(String(d.phone)));
    if (d && !r.un && !d.phone) lines.push(h('div', { class: 'crow info' }, 'Ника и телефона нет'));
    if (r.chan === 'in' || r.chan === 'wait') {
      lines.push(h('div', { class: 'crow info' }, 'Закрытый канал: ', h('b', null, r.chan === 'in' ? fem(r, 'вошёл', 'вошла') : 'ждёт анкету')));
    }
    lines.push(h('div', { class: 'crow info' }, 'Бот может писать: ',
      h('b', null, r.reach === 'yes' ? 'да' : r.reach === 'no' ? 'нет' : 'пока не знаю')));
    add(el.contact, [h('h2', { class: 'c-h' }, 'Связь'), h('div', { class: 'group' }, lines)]);

    // заметка
    if (d && !c.noteDirty && document.activeElement !== c.noteEl) {
      c.noteSaved = typeof d.note === 'string' ? d.note : '';
      c.noteEl.value = c.noteSaved;
      noteUi(c);
    }
    c.noteEl.disabled = !d;

    // история: тоже только при изменениях; открытые «Прошлая анкета» остаются открытыми
    var histKey = d ? JSON.stringify([d.events || null, d.history || null]) : '';
    if (histKey !== c.histKey) {
      c.histKey = histKey;
      clear(el.hist);
      if (d) {
        var evs = Array.isArray(d.events) ? d.events : [];
        var hist = Array.isArray(d.history) ? d.history : [];
        if (evs.length || hist.length) {
          add(el.hist, h('h2', { class: 'c-h' }, 'История'));
          if (evs.length) {
            add(el.hist, h('ol', { class: 'tl' }, evs.map(function (e) {
              return h('li', null, h('p', { class: 'tl-t' }, String(e.text || '')), e.ts ? h('p', { class: 'tl-d num' }, fDateTime(e.ts)) : null);
            })));
          }
          hist.forEach(function (x, i) {
            var key = x.at ? 't' + x.at : 'i' + i;
            var box = h('details', { class: 'prev', ontoggle: function () { c.openHist[key] = box.open; } },
              h('summary', null, 'Прошлая анкета от ' + (x.at ? fDate(x.at) : '—'), icon('down', 18)),
              h('div', { class: 'in' }, answersBlock(x.answers, true) || h('p', { class: 'mut' }, '—')));
            if (c.openHist[key]) box.open = true;
            add(el.hist, box);
          });
        }
      }
    }
  }
  // идёт выделение текста внутри карточки (чтобы скопировать ответ): мягкое обновление её не трогает
  function selectingInCard() {
    try {
      var sel = window.getSelection();
      return !!(sel && !sel.isCollapsed && sel.rangeCount && $('v-card').contains(sel.getRangeAt(0).commonAncestorContainer));
    } catch (e) { return false; }
  }
  var ISA_STEP = { voice: 1, call: 1, won: 1 };
  var STATE_TXT = { no: 'нет', skip: 'не было', unknown: 'не знаю', miss: 'не до конца' };
  function pathBlock(r, d) {
    var p = d && d.path, stopText = (p && p.stop_text) || r.stop_text, out = [];
    var off = (p && p.off_at) || r.off_at;
    if (stopText || off) {
      var done = !p ? r.st === 'won' : p.stop == null;
      out.push(h('div', { class: 'card stopcard c-gap' + (off ? ' off' : done ? ' ok' : '') },
        h('p', { class: 'k' }, done && !off ? 'Путь пройден' : 'Где остановился'),
        stopText ? h('p', { class: 'stop-t' }, stopText) : null,
        off ? h('p', { class: 'stop-off num' }, fem(r, 'Выключил бота', 'Выключила бота') + ' · ' + fDateTime(off)) : null));
    }
    if (!p || !Array.isArray(p.steps)) return out;
    var rows = p.steps.filter(function (x) { return x && x.state !== 'skip'; }).map(function (x) {
      var cls = x.state === 'done' ? 'ok' : x.k === p.stop ? 'here' : x.state === 'miss' ? 'miss' : '';
      var mark = x.state === 'done' ? icon('check', 16) : x.k === p.stop ? h('i', { class: 'pdot' }) : h('i', { class: 'pdot e' });
      var right = x.state === 'done' ? (x.ts ? fDateTime(x.ts) : '') :
        x.k === p.stop ? (ISA_STEP[x.k] ? 'ждёт' : fem(r, 'не дошёл', 'не дошла')) : STATE_TXT[x.state] || '';
      return h('li', { class: 'pstep ' + cls }, h('span', { class: 'pm' }, mark), h('span', { class: 'pl' }, String(x.label || '')),
        right ? h('span', { class: 'pr num' }, right) : null);
    });
    out.push(h('h2', { class: 'c-h' }, 'Путь'));
    var info = [];
    if (p.src) info.push(h('div', { class: 'crow info' }, fem(r, 'Пришёл: ', 'Пришла: '), h('b', null, String(p.src))));
    if (+p.rem > 0) info.push(h('div', { class: 'crow info' }, 'Бот напоминал: ', h('b', null, p.rem + ' ' + plural(+p.rem, 'раз', 'раза', 'раз'))));
    var bt = (d && d.bot && d.bot.text) || (r.bot && r.bot.text);
    if (bt) info.push(h('div', { class: 'crow info' }, 'Бот: ', h('b', null, String(bt))));
    out.push(h('div', { class: 'group' }, h('ol', { class: 'path' }, rows), info));
    return out;
  }
  function ansGet(d, label) {
    if (!d || !Array.isArray(d.answers)) return '';
    for (var i = 0; i < d.answers.length; i++) {
      var p = d.answers[i];
      if (p && p[0] === label && p[1] != null && String(p[1]).trim()) return String(p[1]);
    }
    return '';
  }
  // ответы в порядке карточки; пустые не показываем и ничего не додумываем
  function answersBlock(list, all) {
    if (!Array.isArray(list)) return null;
    var map = {}, order = [];
    list.forEach(function (p) {
      if (!p || p[0] == null) return;
      var l = String(p[0]), v = p[1] == null ? '' : String(p[1]);
      if (!v.trim() || map[l] != null) return;
      if (!all && ANS_SKIP[l]) return;
      map[l] = v; order.push(l);
    });
    if (!order.length) return null;
    var used = {};
    function take(key) {
      for (var i = 0; i < order.length; i++) {
        var l = order[i];
        if (!used[l] && (l === key || l.indexOf(key) === 0)) { used[l] = 1; return l; }
      }
      return null;
    }
    function item(l) { return h('div', { class: 'ans' }, h('p', { class: 'ans-l' }, l), h('p', { class: 'ans-v' }, map[l])); }
    var out = h('div'), blocks = [];
    var long = ANS_LONG.map(take).filter(Boolean);
    var grid = ANS_GRID.map(take).filter(Boolean);
    var old = ANS_OLD.map(take).filter(Boolean);
    var rest = order.filter(function (l) { return !used[l]; });
    if (long.length) blocks.push(h('div', null, long.map(item)));
    if (grid.length) blocks.push(h('div', { class: 'ans-grid' }, grid.map(item)));
    if (old.length) blocks.push(h('div', null, old.map(item)));
    if (rest.length) blocks.push(h('div', null, rest.map(item)));
    blocks.forEach(function (b, i) { if (i) out.appendChild(h('div', { class: 'ans-sep' })); out.appendChild(b); });
    return out;
  }
  function copyRow(text) {
    return h('button', { class: 'crow num', type: 'button', 'aria-label': 'Скопировать ' + text, onclick: function () { copy(text); } },
      h('span', null, text), h('span', { class: 'ci' }, icon('copy', 18)));
  }
  function copy(text) {
    function ok() { toast('Скопировал'); }
    function legacy() {
      var ta = h('textarea', { readonly: true, 'aria-hidden': 'true', style: 'position:fixed;top:0;left:0;opacity:0;font-size:16px' });
      ta.value = text;
      document.body.appendChild(ta); ta.select();
      var done = false;
      try { done = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      if (done) ok(); else toast('Не получилось скопировать');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, legacy);
    else legacy();
  }
  function buildNote(c) {
    c.noteEl = h('textarea', {
      class: 'note', rows: '3', placeholder: 'Что важно помнить: о чём договорились, что болит', 'aria-label': 'Заметка',
      disabled: true, autocapitalize: 'sentences',
      oninput: function () { noteUi(c); }
    });
    c.noteCnt = h('span', { class: 'cnt num', hidden: true });
    c.noteSave = h('button', { class: 'btn y sm', type: 'button', hidden: true, onclick: function (e) { saveNote(e.currentTarget); } }, 'Сохранить');
    add(c.el.note, [h('h2', { class: 'c-h' }, 'Заметка'), c.noteEl, h('div', { class: 'note-row' }, c.noteCnt, c.noteSave)]);
  }
  function noteUi(c) {
    var ta = c.noteEl, len = ta.value.length;
    ta.style.height = 'auto';
    ta.style.height = Math.max(104, ta.scrollHeight + 2) + 'px';
    c.noteDirty = ta.value !== c.noteSaved;
    c.noteSave.hidden = !c.noteDirty;
    c.noteSave.disabled = len > NOTE_MAX;
    c.noteCnt.hidden = len < NOTE_MAX - 200;
    c.noteCnt.textContent = len > NOTE_MAX ? 'Слишком длинно: ' + len + ' из ' + NOTE_MAX : len + ' из ' + NOTE_MAX;
    c.noteCnt.className = 'cnt num' + (len > NOTE_MAX ? ' bad' : '');
    setClosingConfirm(c.noteDirty);
  }
  function saveNote(btn, close) {
    var c = S.card;
    if (!c || c.noteEl.value.length > NOTE_MAX) return Promise.resolve(false);
    var text = c.noteEl.value;
    return write(c.uid, 'note', { text: text }, btn, { quiet: true, close: !!close }).then(function (ok) {
      if (ok && S.card === c) {
        c.noteSaved = text;
        if (c.detail) c.detail.note = text;
        noteUi(c);
      }
      return ok;
    });
  }

  // нижняя панель действий
  function renderBar() {
    var bar = $('abar'), inn = $('abarIn');
    document.body.removeAttribute('data-bar');
    if (S.view !== 'card' || S.fatal || !S.card) { bar.hidden = true; return; }
    var c = S.card, q = S.queue, btns;
    clear(inn);
    if (c.done) btns = [['Готово', 'y', function () { leaveCard(); }]];
    else {
      var r = cardRow();
      if (!r) { bar.hidden = true; return; }
      var uid = r.uid, now = nowS();
      var chat = function (b) { openChat(uid, b); };
      var callS = function () { openCallSheet(uid); };
      var outS = function () { openOutcomeSheet(uid); };
      if (q && q.kind === 'voice') btns = [['Пропустить', 'g', queueNext], ['Записать голосовое', 'y', chat]];
      else if (q && q.kind === 'sort') {
        btns = [['Уже общались', 'g', function (b) { sortWrite(uid, { stage: 'talk' }, b); }],
          ['Нужно голосовое', 'y', function (b) { sortWrite(uid, { stage: 'new' }, b); }],
          ['Не сейчас', 'g', function (b) { sortWrite(uid, { stage: 'lost', reason: 'Другое: до видео' }, b); }],
          ['Пропустить', 'g', queueNext]];
      } else if (r.st === 'new' || r.st === 'old') btns = [['Уже ушло', 'g', function (b) { write(uid, 'voice', {}, b); }], ['Записать голосовое', 'y', chat]];
      else if (r.st === 'voice' || r.st === 'talk') btns = [['Открыть чат', 'g', chat], ['Назначить созвон', 'y', callS]];
      else if (r.st === 'call' && r.call_at && now < r.call_at) btns = [['Перенести', 'g', callS], ['Открыть чат', 'y', chat]];
      else if (r.st === 'call') btns = [['Открыть чат', 'g', chat], ['Как прошёл созвон?', 'y', outS]];
      else if (r.st === 'think') btns = [['Открыть чат', 'g', chat], ['Итог', 'y', outS]];
      else if (r.st === 'bron') btns = [['Открыть чат', 'g', chat], ['Пришла вся сумма', 'y', function (b) { write(uid, 'outcome', { res: 'won' }, b); }]];
      else btns = [['Открыть чат', 'y', chat]];
    }
    btns.forEach(function (b) {
      inn.appendChild(h('button', { class: 'btn ' + b[1], type: 'button', onclick: function (e) { b[2](e.currentTarget); } }, b[0]));
    });
    inn.className = 'in' + (btns.length === 1 ? ' one' : '');
    if (btns.length === 4) document.body.setAttribute('data-bar', 'four');
    bar.hidden = false;
  }

  // ------------------------------------------------------------------ очередь голосовых и разбор старых анкет
  function startQueue() {
    var uids = S.rows.filter(function (r) { return r.st === 'new'; })
      .sort(function (a, b) { return (a.at || 0) - (b.at || 0); }).map(function (r) { return r.uid; });
    if (!uids.length) return;
    S.queue = { kind: 'voice', uids: uids, i: 0 };
    openCard(uids[0], true);
  }
  function startSort(list) {
    var uids = list.map(function (r) { return r.uid; });
    if (!uids.length) return;
    S.queue = { kind: 'sort', uids: uids, i: 0 };
    openCard(uids[0], true);
  }
  function queueWant(q) { return q.kind === 'voice' ? 'new' : 'old'; }
  function queueNext() {
    var q = S.queue;
    if (!q) return;
    // несохранённую заметку не теряем: сначала спрашиваем, потом идём к следующему
    if (S.card && S.card.noteDirty) { openNoteSheet(queueNext); return; }
    q.i++;
    while (q.i < q.uids.length && !(S.byUid[q.uids[q.i]] && S.byUid[q.uids[q.i]].st === queueWant(q))) q.i++;
    if (q.i >= q.uids.length) {
      setClosingConfirm(false);
      S.card = { done: true, el: {} };
      clear($('v-card'));
      go('card', true);
      return;
    }
    openCard(q.uids[q.i], true);
  }
  function sortWrite(uid, args, btn) {
    write(uid, 'stage', args, btn).then(function (ok) { if (ok && S.queue) queueNext(); });
  }
  function renderQueueDone() {
    var v = $('v-card'), q = S.queue;
    clear(v);
    if (PREVIEW) v.appendChild(pvBadge());
    var left = q ? q.uids.filter(function (u) { return S.byUid[u] && S.byUid[u].st === queueWant(q); }).length : 0;
    var voice = !q || q.kind === 'voice', text;
    if (voice) text = left ? 'Пропущено: ' + left + '. Они остались в «Делах».' : 'Все голосовые записаны ✓';
    else text = left ? 'Пропущено: ' + left + '. Они остались в «До видео».' : 'Все анкеты до видео разобраны ✓';
    v.appendChild(h('div', { class: 'qdone' }, h('div', { class: 'ring' }, icon('check', 30)), h('p', { class: 'empty-t' }, text)));
  }

  // ------------------------------------------------------------------ запись (не оптимистично: ждём ответ сервера)
  function setBusy(btn, on) {
    if (!btn) return;
    if (on) {
      if (btn._kids) return;
      btn.style.minWidth = btn.offsetWidth + 'px';
      btn._kids = Array.prototype.slice.call(btn.childNodes);
      clear(btn); btn.appendChild(document.createTextNode('…'));
      btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    } else {
      if (!btn._kids) return;
      clear(btn); btn._kids.forEach(function (n) { btn.appendChild(n); });
      btn._kids = null; btn.disabled = false; btn.removeAttribute('aria-busy'); btn.style.minWidth = '';
    }
  }
  function write(uid, op, extra, btn, opts) {
    opts = opts || {};
    if (S.writing || S.fatal) return Promise.resolve(false);
    var row0 = S.byUid[uid];
    if (!row0) return Promise.resolve(false);
    var before = snapOf(row0);
    S.writing = true;
    setBusy(btn, true);
    return (loadP || Promise.resolve()).then(function () {
      var row = S.byUid[uid] || row0;
      var body = { uid: uid, rev: row.rev, op: op };
      for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) body[k] = extra[k];
      return api('update', body);
    }).then(function (r) {
      S.writing = false;
      setBusy(btn, false);
      if (r.fatal) return false;
      if (r.ok && r.data.lead) {
        var row = mergeRow(r.data.lead);
        if (opts.close) Sheet.close();
        if (op === 'voice' || op === 'outcome') haptic('success');
        if (opts.undo) toast('Отменил');
        else if (opts.quiet) toast('Готово');
        else {
          toast(opts.toast || 'Готово', 'Отменить', function () {
            write(uid, 'restore', { snap: before }, null, { undo: true });
          }, 6000);
        }
        afterWrite(uid);
        return !!row;
      }
      if (r.status === 409) {
        if (r.data.lead) mergeRow(r.data.lead);
        render();
        toast('Карточка изменилась на другом устройстве. Обновил, нажми ещё раз');
        if (S.card && S.card.uid === uid) fetchDetail(uid, true);
        return false;
      }
      if (r.status === 429) { toast('Подожди пару секунд и нажми ещё раз'); return false; }
      if (r.status === 404) { toast('Не нашёл этого человека'); loadLeads(); return false; }
      if (r.status === 400) { toast('Не сохранилось'); return false; }
      toast('Не сохранилось. Проверь интернет', 'Повторить', function () { write(uid, op, extra, null, opts); }, 6000);
      return false;
    });
  }
  function afterWrite(uid) {
    render();
    loadLeads();
    if (S.card && S.card.uid === uid) fetchDetail(uid, true);
  }

  // ------------------------------------------------------------------ чат и возвращение из него
  function openChat(uid, btn) {
    if (S.chatBusy || S.fatal) return;
    S.chatBusy = true;
    setBusy(btn, true);
    api('chat', { uid: uid }).then(function (r) {
      S.chatBusy = false;
      setBusy(btn, false);
      if (r.fatal) return;
      var url = r.ok && typeof r.data.url === 'string' ? r.data.url : '';
      if (url && /^https:\/\/t\.me\/\+?[A-Za-z0-9_]{1,64}$/.test(url)) {
        S.chat = { uid: uid, at: Date.now(), left: false };
        openLink(url);
        afterChat(uid);
        return;
      }
      if (r.ok && r.data.sent) { openSentSheet(); afterChat(uid); return; }
      // ни ника, ни телефона, а Telegram не дал прислать ссылку (скрытый профиль): повтор не поможет
      if (r.ok && r.data.sent === false) { openNoLinkSheet(uid); clearAsk(uid); return; }
      if (r.status === 429) { toast('Подожди пару секунд и нажми ещё раз'); return; }
      if (r.status === 404) { toast('Не нашёл этого человека'); return; }
      toast(r.net ? 'Нет связи. Проверь интернет' : 'Не получилось открыть чат', 'Повторить', function () { openChat(uid, null); }, 6000);
    });
  }
  function afterChat(uid) {
    loadLeads();
    if (S.card && S.card.uid === uid) fetchDetail(uid, true);
  }
  // сервер уже отметил «открыл чат» (ask_at), хотя чат не открылся: тихо снимаем вопрос «Голосовое ушло?» с Дел
  function clearAsk(uid) {
    loadLeads().then(function () {
      var r = S.byUid[uid];
      if (!r || !r.ask_at || S.writing || S.fatal) return;
      api('update', { uid: uid, rev: r.rev, op: 'ack' }).then(function (x) {
        if (x.ok && x.data.lead) { mergeRow(x.data.lead); renderSoft(); }
      });
    });
  }
  function openLink(url) {
    if (PREVIEW) {
      toast('Тут откроется чат в Telegram');
      setTimeout(function () { onHide(); onShow(); }, 1400);
      return;
    }
    try { tg.openTelegramLink(url); } catch (e) { location.href = url; }
  }
  var lastShow = 0;
  function onHide() { if (S.chat) S.chat.left = true; }
  function onShow() {
    if (S.fatal || !S.t) return;
    var t = Date.now();
    if (t - lastShow > 1500) {
      lastShow = t;
      loadLeads().then(function () { if (S.card && S.card.uid != null && S.view === 'card') fetchDetail(S.card.uid, true); });
    }
    var ch = S.chat;
    if (ch && ch.left) {
      S.chat = null;
      if (Date.now() - ch.at < 30 * 60 * 1000 && S.byUid[ch.uid]) openReturnSheet(ch.uid);
    }
  }

  // ------------------------------------------------------------------ шторки
  var Sheet = {
    open: false, ret: null, timer: 0,
    show: function (label, build, foot) {
      var sh = $('sheet'), sc = $('scrim'), body = $('sbody'), ft = $('sfoot');
      clear(body); clear(ft);
      build(body);
      ft.hidden = !foot;
      if (foot) foot(ft);
      sh.classList.toggle('has-foot', !!foot);
      sh.setAttribute('aria-label', label);
      body.scrollTop = 0;
      if (this.open) return;
      this.open = true;
      this.ret = document.activeElement;
      clearTimeout(this.timer);
      sh.hidden = false; sc.hidden = false;
      void sh.offsetHeight;
      sh.classList.add('on'); sc.classList.add('on');
      document.documentElement.classList.add('locked');
      updateBack();
      setTimeout(function () { var t = body.querySelector('.sh-t'); if (t && Sheet.open) try { t.focus({ preventScroll: true }); } catch (e) {} }, 40);
    },
    close: function () {
      if (!this.open) return;
      this.open = false;
      var sh = $('sheet'), sc = $('scrim');
      sh.classList.remove('on'); sc.classList.remove('on');
      document.documentElement.classList.remove('locked');
      updateBack();
      this.timer = setTimeout(function () {
        if (Sheet.open) return;
        sh.hidden = true; sc.hidden = true; clear($('sbody')); clear($('sfoot'));
      }, (reduced() ? 200 : 320) + 40);
      var r = this.ret; this.ret = null;
      if (r && r.isConnected && r.focus) try { r.focus({ preventScroll: true }); } catch (e) {}
    }
  };
  function sheetTitle(text, sub) {
    return [h('h2', { class: 'sh-t', tabindex: '-1' }, text), sub ? h('p', { class: 'sh-s' }, sub) : null];
  }
  function chip(label, onClick, extra) {
    var b = h('button', { class: 'chip' + (extra ? ' ' + extra : ''), type: 'button', 'aria-pressed': 'false',
      onclick: function (e) { haptic('select'); onClick(e.currentTarget); } }, label);
    return b;
  }
  // запись из шторки: при успехе шторка закрывается до всплывашки
  function wclose(uid, op, extra, btn, opts) { opts = opts || {}; opts.close = true; return write(uid, op, extra, btn, opts); }

  // «Этап»
  function openStageSheet(uid) {
    var r = S.byUid[uid];
    if (!r || !r.st) return;
    Sheet.show('Этап', function (b) {
      add(b, sheetTitle('Этап'));
      var list = h('div', { class: 'radios', role: 'radiogroup', 'aria-label': 'Этап' });
      var lostBox = null, radios = {}, snooze = null;
      SHEET_STAGES.forEach(function (k) {
        var dot = h('i', { class: 'dot' });
        dot.style.background = STAGES[k].dot;
        radios[k] = h('button', { class: 'radio', type: 'button', role: 'radio', 'aria-checked': r.st === k ? 'true' : 'false',
          onclick: function (e) { pick(k, e.currentTarget); } }, dot, h('span', null, STAGES[k].label), h('span', { class: 'rc' }));
        list.appendChild(radios[k]);
        if (k === 'lost') { lostBox = h('div', { class: 'panel', hidden: true }); list.appendChild(lostBox); }
      });
      b.appendChild(list);
      // пока открыты причины «Не сейчас», отмечен этот пункт, а блок «Вернуться» (он только переносит дату) спрятан,
      // чтобы его не приняли за дату возврата для «Не сейчас»
      function lostOpen(on) {
        lostBox.hidden = !on;
        if (snooze) snooze.hidden = on;
        SHEET_STAGES.forEach(function (k) {
          radios[k].setAttribute('aria-checked', (on ? k === 'lost' : k === r.st) ? 'true' : 'false');
        });
      }
      function pick(k, btn) {
        haptic('select');
        if (k === 'call') { openCallSheet(uid); return; }
        if (k === 'bron') { openBronSheet(uid); return; }
        if (k === 'lost') {
          if (lostBox.hidden) {
            clear(lostBox);
            lostBox.appendChild(lostPanel(function (reason, month, b2) {
              var a = { stage: 'lost', reason: reason };
              if (month) a.next_at = at10(30);
              wclose(uid, 'stage', a, b2);
            }));
            lostOpen(true);
          } else lostOpen(false);
          return;
        }
        if (k === r.st) { Sheet.close(); return; }
        wclose(uid, 'stage', { stage: k }, btn);
      }
      if (r.st !== 'won') {
        snooze = h('div');
        b.appendChild(snooze);
        snooze.appendChild(h('p', { class: 'sh-l' }, 'Вернуться'));
        var dateIn = h('input', { type: 'date', class: 'field', 'aria-label': 'Дата', min: ymd(nowS() + DAY), max: ymd(nowS() + 365 * DAY), hidden: true,
          oninput: function () { saveD.disabled = !fromYmd(dateIn.value); } });
        var saveD = h('button', { class: 'btn y', type: 'button', hidden: true, disabled: true, style: 'margin-top:10px',
          onclick: function (e) { var d = fromYmd(dateIn.value); if (d) wclose(uid, 'next', { next_at: d + 10 * HOUR }, e.currentTarget); } }, 'Сохранить');
        var chips = h('div', { class: 'wrap' },
          chip('Завтра', function (c) { wclose(uid, 'next', { next_at: at10(1) }, c); }),
          chip('Через 2 дня', function (c) { wclose(uid, 'next', { next_at: at10(2) }, c); }),
          chip('Через неделю', function (c) { wclose(uid, 'next', { next_at: at10(7) }, c); }),
          chip('Дата…', function (c) {
            c.setAttribute('aria-pressed', 'true');
            dateIn.hidden = false; saveD.hidden = false;
            try { if (dateIn.showPicker) dateIn.showPicker(); else dateIn.focus(); } catch (e) { dateIn.focus(); }
          }));
        add(snooze, [chips, dateIn, saveD]);
      }
    });
  }
  // причины «Не сейчас»: общий кусок для «Этапа» и «Итога»
  function lostPanel(onSave) {
    var month = h('input', { type: 'checkbox', role: 'switch' });
    var other = h('input', { type: 'text', class: 'field', placeholder: 'Напиши коротко', maxlength: '92', autocomplete: 'off', enterkeyhint: 'done', hidden: true,
      'aria-label': 'Другая причина' });
    var otherSave = h('button', { class: 'btn y', type: 'button', hidden: true, style: 'margin-top:10px',
      onclick: function (e) {
        var t = other.value.trim();
        onSave(t ? 'Другое: ' + t : 'Другое', month.checked, e.currentTarget);
      } }, 'Сохранить');
    other.addEventListener('keydown', function (e) { if (e.key === 'Enter') otherSave.click(); });
    var chips = h('div', { class: 'wrap' });
    REASONS.forEach(function (t) { chips.appendChild(chip(t, function (c) { onSave(t, month.checked, c); })); });
    chips.appendChild(chip('Другое', function (c) {
      c.setAttribute('aria-pressed', 'true');
      other.hidden = false; otherSave.hidden = false; other.focus();
    }));
    return h('div', null,
      h('label', { class: 'sw' }, h('span', null, 'Вернуться через месяц'), month, h('span', { class: 'ui', 'aria-hidden': 'true' })),
      h('p', { class: 'sh-l', style: 'margin-top:6px' }, 'Причина'), chips, other, otherSave);
  }

  // «Когда созвон?»
  function openCallSheet(uid) {
    var r = S.byUid[uid];
    if (!r) return;
    var now = nowS(), t0 = sod(now);
    var st = { day: null, min: null, otherDay: false, otherTime: false };
    if (r.call_at && r.call_at > now) { st.day = sod(r.call_at); var cp = msk(r.call_at); st.min = cp.h * 60 + cp.mi; }
    else st.day = msk(now).h >= 21 ? t0 + DAY : t0;
    if (st.day > t0 + 2 * DAY) st.otherDay = true;
    if (st.min != null && (st.min < 600 || st.min > 1290 || st.min % 30)) st.otherTime = true;
    var save, dayChips = [], timeChips = [], dateIn, timeIn, warn, otherDayChip, otherTimeChip;

    function tsOf() { return st.day != null && st.min != null ? st.day + st.min * 60 : null; }
    function refresh() {
      var n = nowS();
      dayChips.forEach(function (c) { c.setAttribute('aria-pressed', !st.otherDay && c._day === st.day ? 'true' : 'false'); });
      otherDayChip.setAttribute('aria-pressed', st.otherDay ? 'true' : 'false');
      dateIn.hidden = !st.otherDay;
      timeChips.forEach(function (c) {
        c.disabled = st.day != null && st.day + c._min * 60 < n;
        c.setAttribute('aria-pressed', !st.otherTime && c._min === st.min ? 'true' : 'false');
      });
      otherTimeChip.setAttribute('aria-pressed', st.otherTime ? 'true' : 'false');
      timeIn.hidden = !st.otherTime;
      var ts = tsOf(), past = ts != null && ts < n;
      warn.hidden = !past;
      clear(save);
      if (ts == null) { save.disabled = true; save.textContent = st.day == null ? 'Выбери день' : 'Выбери время'; }
      else { save.disabled = past; save.textContent = 'Назначить: ' + fDateTime(ts); }
    }
    Sheet.show('Когда созвон?', function (b) {
      add(b, sheetTitle('Когда созвон?', 'Время по Москве'));
      var days = [['Сегодня', t0], ['Завтра', t0 + DAY], ['Послезавтра', t0 + 2 * DAY]];
      var row = h('div', { class: 'wrap', style: 'margin-top:16px' });
      days.forEach(function (d) {
        var c = chip(d[0], function () { st.day = d[1]; st.otherDay = false; refresh(); });
        c._day = d[1]; dayChips.push(c); row.appendChild(c);
      });
      dateIn = h('input', { type: 'date', class: 'field', 'aria-label': 'Другой день', min: ymd(now), max: ymd(now + 365 * DAY),
        value: st.otherDay ? ymd(st.day) : '',
        oninput: function () { var d = fromYmd(dateIn.value); st.day = d; refresh(); } });
      otherDayChip = chip('Другой день', function () {
        st.otherDay = true;
        var d = fromYmd(dateIn.value); st.day = d;
        refresh();
        try { if (dateIn.showPicker) dateIn.showPicker(); else dateIn.focus(); } catch (e) { dateIn.focus(); }
      });
      row.appendChild(otherDayChip);
      add(b, [row, dateIn]);
      b.appendChild(h('p', { class: 'sh-l' }, 'Время'));
      var grid = h('div', { class: 'times' });
      for (var m = 600; m <= 1290; m += 30) {
        (function (mm) {
          var c = chip(pad(Math.floor(mm / 60)) + ':' + pad(mm % 60), function () { st.min = mm; st.otherTime = false; refresh(); }, 'num');
          c._min = mm; timeChips.push(c); grid.appendChild(c);
        })(m);
      }
      otherTimeChip = chip('Другое время', function () {
        st.otherTime = true;
        var mm = parseTime(timeIn.value); st.min = mm;
        refresh();
        try { if (timeIn.showPicker) timeIn.showPicker(); else timeIn.focus(); } catch (e) { timeIn.focus(); }
      }, 'wide');
      grid.appendChild(otherTimeChip);
      timeIn = h('input', { type: 'time', class: 'field', 'aria-label': 'Другое время', step: '300',
        value: st.otherTime && st.min != null ? pad(Math.floor(st.min / 60)) + ':' + pad(st.min % 60) : '',
        oninput: function () { st.min = parseTime(timeIn.value); refresh(); } });
      warn = h('p', { class: 'warnline', hidden: true }, 'Это время уже прошло');
      add(b, [grid, timeIn, warn]);
    }, function (f) {
      save = h('button', { class: 'btn y num', type: 'button', onclick: function (e) {
        var ts = tsOf();
        if (ts == null || ts < nowS()) return;
        var row = S.byUid[uid];
        wclose(uid, 'call', { at: ts }, e.currentTarget,
          { toast: 'Созвон с ' + (row ? row.name : '') + ': ' + fDate(ts) + ' в ' + fTime(ts) + '. Напомню за 30 минут' });
      } });
      f.appendChild(save);
    });
    refresh();
  }
  function parseTime(v) {
    var m = /^(\d{1,2}):(\d{2})/.exec(v || '');
    return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null;
  }

  // «Как прошёл созвон?»
  function openOutcomeSheet(uid) {
    var r = S.byUid[uid];
    if (!r) return;
    function out(args, btn) { wclose(uid, 'outcome', args, btn); }
    Sheet.show('Итог созвона', function (b) {
      add(b, sheetTitle('Как прошёл созвон с ' + r.name + '?'));
      var thinkBox = h('div', { class: 'panel', hidden: true },
        h('p', { class: 'sh-l', style: 'margin-top:6px' }, 'Когда вернуться?'),
        h('div', { class: 'wrap' },
          chip('Завтра', function (c) { out({ res: 'think', next_at: at10(1) }, c); }),
          chip('Через 3 дня', function (c) { out({ res: 'think', next_at: at10(3) }, c); }),
          chip('Через неделю', function (c) { out({ res: 'think', next_at: at10(7) }, c); })));
      var lostBox = h('div', { class: 'panel', hidden: true }, lostPanel(function (reason, month, c) {
        var a = { res: 'lost', reason: reason };
        if (month) a.next_at = at10(30);
        out(a, c);
      }));
      function toggler(label, box) {
        var btn = h('button', { class: 'opt', type: 'button', 'aria-expanded': 'false', onclick: function () {
          haptic('select');
          var open = box.hidden;
          [thinkBox, lostBox].forEach(function (x) { x.hidden = true; });
          Array.prototype.forEach.call(b.querySelectorAll('.opt[aria-expanded]'), function (x) { x.setAttribute('aria-expanded', 'false'); });
          box.hidden = !open;
          btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        } }, h('span', null, label), icon('down', 20));
        return btn;
      }
      b.appendChild(h('div', { class: 'opts' },
        h('button', { class: 'opt won', type: 'button', onclick: function () { openBronSheet(uid); } }, 'Бронь пришла'),
        h('button', { class: 'opt won', type: 'button', onclick: function (e) { out({ res: 'won' }, e.currentTarget); } }, 'Пришла вся сумма'),
        toggler('Думает', thinkBox), thinkBox,
        toggler('Не сейчас', lostBox), lostBox,
        h('button', { class: 'opt', type: 'button', onclick: function (e) { out({ res: 'noshow' }, e.currentTarget); } }, 'Не пришёл')));
    });
  }

  // «Бронь пришла»: формат, остаток и срок. Сервер делает личную ссылку, текст Иса отправляет сам
  function rub(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + '\u00a0₽'; }
  function bronLine(b) {
    var f = b.fmt === 'solo' ? 'Личное сопровождение' : 'Групповое обучение';
    var p = msk(b.until);
    return f + (b.rest ? ' · осталось ' + rub(b.rest) + ' до ' + p.d + ' ' + MON_FULL[p.mo] : ' · доплаты нет');
  }
  function openBronSheet(uid) {
    var r = S.byUid[uid], c = S.card;
    if (!r) return;
    var b0 = c && c.uid === uid && c.detail ? c.detail.bron : null, t0 = sod(nowS());
    var st = { fmt: b0 ? b0.fmt : null, day: b0 ? sod(b0.until) : null, other: false, busy: false };
    if (st.day && [7, 10].indexOf(Math.round((st.day - t0) / DAY)) < 0) st.other = true;
    var fmtChips = [], dayChips = [], rest, dateIn, otherChip, save;
    function restOf() { var v = rest.value.replace(/\s/g, ''); return /^\d{1,8}$/.test(v) ? +v : null; }
    function refresh() {
      fmtChips.forEach(function (x) { x.setAttribute('aria-pressed', x._k === st.fmt ? 'true' : 'false'); });
      dayChips.forEach(function (x) { x.setAttribute('aria-pressed', !st.other && x._d === st.day ? 'true' : 'false'); });
      otherChip.setAttribute('aria-pressed', st.other ? 'true' : 'false');
      dateIn.hidden = !st.other;
      if (st.busy) return;
      var no = !st.fmt ? 'Выбери формат' : restOf() == null ? 'Впиши остаток' : !st.day ? 'Выбери срок' : st.day < t0 ? 'Этот день уже прошёл' : '';
      save.disabled = !!no;
      save.textContent = no || 'Готово, покажи текст';
    }
    Sheet.show('Бронь пришла', function (b) {
      add(b, sheetTitle('Бронь пришла', 'Жми, когда деньги уже у тебя. Одного чека мало.'));
      b.appendChild(h('p', { class: 'sh-l' }, 'Формат'));
      var fr = h('div', { class: 'wrap' });
      BRON_FMT.forEach(function (f) {
        var x = chip(f[1], function () { st.fmt = f[0]; rest.value = rub(f[2]).replace('\u00a0₽', ''); refresh(); });
        x._k = f[0]; fmtChips.push(x); fr.appendChild(x);
      });
      b.appendChild(fr);
      b.appendChild(h('p', { class: 'sh-l' }, 'Осталось доплатить, ₽'));
      rest = h('input', { type: 'text', inputmode: 'numeric', class: 'field num', maxlength: '11', autocomplete: 'off', 'aria-label': 'Осталось доплатить',
        value: b0 ? rub(b0.rest).replace('\u00a0₽', '') : '', oninput: refresh });
      b.appendChild(rest);
      b.appendChild(h('p', { class: 'sh-l' }, 'До какого дня'));
      var dr = h('div', { class: 'wrap' });
      [7, 10].forEach(function (n) {
        var x = chip('Через ' + n + ' дней', function () { st.day = t0 + n * DAY; st.other = false; refresh(); });
        x._d = t0 + n * DAY; dayChips.push(x); dr.appendChild(x);
      });
      dateIn = h('input', { type: 'date', class: 'field', 'aria-label': 'День', min: ymd(t0), max: ymd(t0 + 90 * DAY), value: st.other && st.day ? ymd(st.day) : '',
        oninput: function () { st.day = fromYmd(dateIn.value); refresh(); } });
      otherChip = chip('Дата…', function () {
        st.other = true; st.day = fromYmd(dateIn.value); refresh();
        try { if (dateIn.showPicker) dateIn.showPicker(); else dateIn.focus(); } catch (e) { dateIn.focus(); }
      });
      dr.appendChild(otherChip);
      add(b, [dr, dateIn, h('p', { class: 'sh-s' }, 'Человеку ничего не уйдёт. Я покажу текст, отправишь ты.')]);
    }, function (f) {
      save = h('button', { class: 'btn y', type: 'button', onclick: function () {
        if (st.busy || S.writing || S.fatal) return;
        var row = S.byUid[uid] || r;
        st.busy = true; S.writing = true; save.disabled = true; save.textContent = 'Делаю ссылку…';
        api('bron', { uid: uid, rev: row.rev, fmt: st.fmt, rest: restOf(), until: st.day + 10 * HOUR }).then(function (x) {
          st.busy = false; S.writing = false;
          if (x.fatal) return;
          if (x.ok && x.data.lead && x.data.bron) {
            mergeRow(x.data.lead);
            haptic('success');
            openBronText(uid, x.data.bron, x.data.prep);
            afterWrite(uid);
            return;
          }
          if (x.status === 409 && x.data.lead) { mergeRow(x.data.lead); render(); toast('Карточка обновилась, нажми ещё раз'); }
          else if (x.status === 429) toast('Подожди пару секунд и нажми ещё раз');
          else toast(x.net ? 'Нет связи. Проверь интернет' : 'Не сохранилось');
          refresh();
        });
      } });
      f.appendChild(save);
    });
    refresh();
  }
  function openBronText(uid, b, prep) {
    var r = S.byUid[uid];
    if (!r) return;
    var warn = b.link ? '' : prep ? 'Telegram не дал сделать ссылку. Проверь, что бот админ канала с правом «Добавление подписчиков», и нажми «Изменить» ещё раз.'
      : 'Канал после брони ещё не подключён, поэтому ссылки в тексте нет.';
    Sheet.show('Текст для лички', function (el) {
      add(el, sheetTitle('Текст для лички', r.female ? 'Отправляй через супругу, без кружка.' : 'Сначала кружок, под ним этот текст.'));
      el.appendChild(h('p', { class: 'bron-text' }, b.text));
      if (warn) el.appendChild(h('p', { class: 'warnline' }, warn));
      el.appendChild(h('div', { class: 'sh-btns' },
        h('button', { class: 'btn y', type: 'button', onclick: function () { copy(b.text); } }, 'Скопировать текст'),
        h('button', { class: 'btn g', type: 'button', onclick: function (e) { openChat(uid, e.currentTarget); } }, 'Открыть чат')));
    });
  }

  // «Голосовое ушло?» / «Написал?» после возвращения из чата
  function openReturnSheet(uid) {
    var r = S.byUid[uid];
    if (!r) return;
    // созвон назначен или уже купил: чат открывают, чтобы подтвердить время или помочь клиенту.
    // «Он ответил» перевёл бы человека в «Общаемся» и убрал созвон из «Созвоны сегодня», поэтому не спрашиваем
    if (r.st === 'call' || r.st === 'won') return;
    var newish = r.st === 'new' || r.st === 'old';
    Sheet.show(newish ? 'Голосовое ушло?' : 'Написал?', function (b) {
      if (newish) {
        add(b, sheetTitle('Голосовое ' + r.name + ' ушло?'));
        b.appendChild(h('div', { class: 'sh-btns' },
          h('button', { class: 'btn y', type: 'button', onclick: function (e) {
            wclose(uid, 'voice', {}, e.currentTarget).then(function (ok) {
              if (!ok) return;
              if (S.queue && S.queue.kind === 'voice' && S.card && S.card.uid === uid) queueNext();
            });
          } }, 'Да, ушло'),
          h('button', { class: 'btn g', type: 'button', onclick: function (e) { wclose(uid, 'ack', {}, e.currentTarget, { quiet: true }); } }, 'Нет ещё')));
      } else {
        add(b, sheetTitle('Написал ' + r.name + '?'));
        b.appendChild(h('div', { class: 'sh-btns' },
          h('button', { class: 'btn y', type: 'button', onclick: function (e) { wclose(uid, 'wrote', {}, e.currentTarget); } }, 'Написал, жду ответ'),
          h('button', { class: 'btn g', type: 'button', onclick: function (e) { wclose(uid, 'replied', {}, e.currentTarget); } },
            fem(r, 'Он ответил, общаемся', 'Она ответила, общаемся')),
          h('button', { class: 'btn o', type: 'button', onclick: function () { Sheet.close(); } }, 'Не писал')));
      }
    });
  }
  function openSentSheet() {
    Sheet.show('Ника и телефона нет', function (b) {
      add(b, sheetTitle('Ника и телефона нет. Ссылку на человека прислал в чат с ботом'));
      b.appendChild(h('div', { class: 'sh-btns' },
        h('button', { class: 'btn y', type: 'button', onclick: function () {
          if (PREVIEW) { Sheet.close(); toast('Тут CRM закроется и откроется чат с ботом'); return; }
          try { tg.close(); } catch (e) {}
        } }, icon('tg', 20), 'Перейти в чат')));
    });
  }
  function openNoLinkSheet(uid) {
    var r = S.byUid[uid];
    Sheet.show('Ника и телефона нет', function (b) {
      add(b, sheetTitle('Ника и телефона нет, а профиль скрыт',
        fem(r, 'Telegram не даёт открыть с ним чат.', 'Telegram не даёт открыть с ней чат.')));
      b.appendChild(h('div', { class: 'sh-btns' },
        h('button', { class: 'btn g', type: 'button', onclick: function () { Sheet.close(); } }, 'Понятно')));
    });
  }
  // next: куда идти после ответа (по умолчанию из карточки назад; в очереди к следующему человеку)
  function openNoteSheet(next) {
    var c = S.card;
    if (typeof next !== 'function') next = leaveCard;
    Sheet.show('Заметка не сохранена', function (b) {
      add(b, sheetTitle('Заметка не сохранена'));
      b.appendChild(h('div', { class: 'sh-btns' },
        h('button', { class: 'btn y', type: 'button', onclick: function (e) {
          saveNote(e.currentTarget, true).then(function (ok) { if (ok && S.card === c) next(); });
        } }, 'Сохранить'),
        h('button', { class: 'btn g', type: 'button', onclick: function () {
          if (S.card !== c) { Sheet.close(); return; }
          c.noteDirty = false; setClosingConfirm(false);
          Sheet.close(); next();
        } }, 'Выйти без сохранения')));
    });
  }

  // ------------------------------------------------------------------ Цифры
  function loadStats(days) {
    var s = S.stats;
    if (s.loading) return;
    s.loading = true; s.err = false;
    clearTimeout(s.skelT);
    s.skelT = setTimeout(function () { if (s.loading) { s.skel = true; if (S.view === 'stats') renderStats(); } }, 250);
    api('stats', { days: days }).then(function (r) {
      s.loading = false; s.skel = false;
      clearTimeout(s.skelT);
      if (r.fatal) return;
      if (r.ok) s.cache[days] = r.data; else s.err = true;
      if (S.view === 'stats' && s.days === days) renderStats();
      else if (s.days !== days) loadStats(s.days);
    });
  }
  function renderStats() {
    var v = $('v-stats'), s = S.stats;
    clear(v);
    if (PREVIEW) v.appendChild(pvBadge());
    v.appendChild(h('header', { class: 'hdr' }, h('h1', { class: 'title' }, 'Цифры')));
    var per = h('div', { class: 'wrap', role: 'group', 'aria-label': 'Период' });
    [[7, '7 дней'], [30, '30 дней'], [0, 'Всё время']].forEach(function (p) {
      var c = chip(p[1], function () { if (s.days === p[0]) return; s.days = p[0]; renderStats(); loadStats(p[0]); });
      c.setAttribute('aria-pressed', s.days === p[0] ? 'true' : 'false');
      per.appendChild(c);
    });
    v.appendChild(per);
    var d = s.cache[s.days];
    if (!d) {
      if (s.err) {
        v.appendChild(h('div', { class: 'inline-err' }, 'Нет связи. Проверь интернет',
          h('button', { class: 'link', type: 'button', onclick: function () { s.err = false; renderStats(); loadStats(s.days); } }, 'Повторить')));
      } else if (s.skel) v.appendChild(h('div', { class: 'c-gap' }, skeleton(4)));
      if (!s.loading && !s.err) loadStats(s.days);
      return;
    }
    // воронка: от запуска бота до покупки
    var f = Array.isArray(d.funnel) ? d.funnel : [];
    v.appendChild(h('h2', { class: 'c-h' }, 'Воронка'));
    if (!f.length || !(+f[0].n > 0)) {
      v.appendChild(h('div', { class: 'card' }, h('p', { class: 'blank' }, 'За это время бота никто не запускал. Цифры появятся после первого поста.')));
    } else {
      var top = +f[0].n;
      v.appendChild(h('p', { class: 'fn-hint' }, 'Нажми на «дальше не пошли», и увидишь этих людей'));
      v.appendChild(h('div', { class: 'group' }, f.map(function (x, i) {
        var n = +x.n || 0, fill = h('i'), stuck = +x.stuck || 0, offN = +x.off || 0;
        fill.style.width = Math.max(n ? 2 : 0, Math.round(n / top * 100)) + '%';
        var meta = [];
        if (i && x.pct != null) meta.push(h('span', null, x.pct + '% от прошлого шага'));
        var row = h('div', { class: 'fn' },
          h('div', { class: 'fn-top' }, h('span', { class: 'fn-l' }, String(x.label || STOP_LABEL[x.k] || '')), h('span', { class: 'fn-n num' }, String(n))),
          h('div', { class: 'bar' }, fill),
          meta.length ? h('p', { class: 'fn-p num' }, meta) : null);
        if (stuck) {
          row.appendChild(h('button', { class: 'fn-stuck num', type: 'button', onclick: function () { showStuck(x.k); } },
            h('span', { class: 't' }, (STUCK_TXT[x.k] || 'Дальше не пошли: ') + stuck,
              offN ? h('span', { class: 'off' }, ' · выключили бота: ' + offN) : null), icon('chev', 16)));
        }
        return row;
      })));
    }
    // плитки
    var tiles = [tile(null, d.people, 'Людей за период'), tile(null, d.anketas, 'Анкет за период')];
    if (d.off != null) tiles.push(tile('Выключили бота', d.off, d.off_anketa ? 'из них после анкеты: ' + d.off_anketa : ''));
    if (d.channel && +d.channel.of > 0) tile2('Вошли в закрытый канал', d.channel['in'] + ' из ' + d.channel.of, 'после анкеты');
    if (d.voice_hours != null && isFinite(d.voice_hours)) tile2('Голосовое в среднем через', fmtHours(+d.voice_hours), 'после анкеты');
    tiles.push(tile(null, d.old, 'До видео'));
    function tile(k, n, label) {
      if (k) return h('div', { class: 'tile' }, h('p', { class: 'tile-k' }, k), h('p', { class: 'tile-n num' }, String(+n || 0)), label ? h('p', { class: 'tile-s' }, label) : null);
      return h('div', { class: 'tile' }, h('p', { class: 'tile-k' }, label), h('p', { class: 'tile-n num' }, String(+n || 0)));
    }
    function tile2(k, val, s2) {
      tiles.push(h('div', { class: 'tile' }, h('p', { class: 'tile-k' }, k), h('p', { class: 'tile-n num' }, val), h('p', { class: 'tile-s' }, s2)));
    }
    v.appendChild(h('div', { class: 'tiles c-gap' }, tiles));
    // где бросают анкету, где уходят с видео, откуда пришли
    bars('Где бросают анкету', 'На каком вопросе остановились', d.quit_q);
    bars('Где уходят с видео', 'До скольких процентов досмотрели', d.quit_video);
    bars('Откуда пришли', null, d.src);
    // напоминания бота: что ушло и что из этого вышло
    var nd = Array.isArray(d.nudges) ? d.nudges.filter(function (x) { return x && +x.sent > 0; }) : [];
    if (nd.length) {
      v.appendChild(h('h2', { class: 'c-h' }, 'Напоминания'));
      v.appendChild(h('p', { class: 'fn-hint' }, 'Ушло · нажали · вернулись за сутки · шаг вперёд за 3 дня · выключили бота. По свежим (меньше суток) ещё ждём'));
      v.appendChild(h('div', { class: 'group' }, nd.map(function (x) {
        var parts = [x.sent + ' ушло', x.click + ' нажали', x.back + ' вернулись', x.fwd + ' шаг вперёд'];
        if (+x.off) parts.push(x.off + ' выключили');
        if (+x.lost) parts.push(x.lost + ' не дошло');
        if (+x.fresh) parts.push(x.fresh + ' ждём');
        return h('div', { class: 'srow wide' }, h('span', { class: 'lb' }, String(x.code) + ' · ' + String(x.label || '')),
          h('span', { class: 'n num', style: 'white-space:normal;text-align:right' }, parts.join(' · ')));
      })));
    }
    function bars(title, sub, list) {
      list = Array.isArray(list) ? list.filter(function (x) { return x && +x.n > 0; }) : [];
      if (!list.length) return;
      var mx = Math.max.apply(null, list.map(function (x) { return +x.n; }).concat([1]));
      v.appendChild(h('h2', { class: 'c-h' }, title));
      if (sub) v.appendChild(h('p', { class: 'fn-hint' }, sub));
      v.appendChild(h('div', { class: 'group' }, list.map(function (x) {
        var fill = h('i');
        fill.style.width = Math.round(+x.n / mx * 100) + '%';
        return h('div', { class: 'srow wide' }, h('span', { class: 'lb' }, String(x.label || '')), h('div', { class: 'bar' }, fill),
          h('span', { class: 'n num' }, String(+x.n)));
      })));
    }
    // слабые ступени
    var steps = Array.isArray(d.steps) ? d.steps.slice(0, 6) : [];
    if (steps.length) {
      var mx = Math.max.apply(null, steps.map(function (n) { return +n || 0; }).concat([1]));
      v.appendChild(h('h2', { class: 'c-h' }, 'Слабые ступени'));
      v.appendChild(h('div', { class: 'group' }, steps.map(function (n, i) {
        n = +n || 0;
        var fill = h('i'), b = h('b', null, (i + 1) + '.');
        fill.style.width = Math.round(n / mx * 100) + '%';
        fill.style.background = STEP_TINT[i];
        b.style.color = STEP_TINT[i];
        return h('div', { class: 'srow' }, h('span', { class: 'lb' }, b, ' ' + STEP_NAMES[i]), h('div', { class: 'bar' }, fill), h('span', { class: 'n num' }, String(n)));
      })));
    }
    // файлы
    v.appendChild(h('h2', { class: 'c-h' }, 'Файлы'));
    v.appendChild(h('div', { class: 'files' },
      h('button', { class: 'btn g', type: 'button', onclick: function (e) { sendFile('csv', e.currentTarget); } }, 'Прислать Excel в чат'),
      h('button', { class: 'btn g', type: 'button', onclick: function (e) { sendFile('report', e.currentTarget); } }, 'Прислать отчёт с графиками')));
  }
  function fmtHours(x) {
    var s = x < 10 ? (Math.round(x * 10) / 10).toString().replace('.', ',') : String(Math.round(x));
    return s + ' ч';
  }
  var fileBusy = false;
  function sendFile(kind, btn) {
    if (fileBusy) return;
    fileBusy = true; setBusy(btn, true);
    api('file', { kind: kind }).then(function (r) {
      fileBusy = false; setBusy(btn, false);
      if (r.fatal) return;
      if (r.ok && r.data.sent) { haptic('success'); toast('Отправил в чат с ботом'); return; }
      if (r.status === 429) { toast('Подожди полминуты и нажми ещё раз'); return; }
      toast(r.net ? 'Нет связи. Проверь интернет' : 'Не получилось отправить', 'Повторить', function () { sendFile(kind, null); }, 6000);
    });
  }

  // ------------------------------------------------------------------ экраны ошибок
  function fatal(kind) {
    if (S.fatal === kind) return;
    S.fatal = kind;
    Sheet.close();
    setClosingConfirm(false);
    var text = {
      noinit: 'CRM открывается из бота в Telegram: кнопка «CRM» внизу чата.',
      stale: 'Окно устарело. Закрой CRM и открой заново кнопкой «CRM» внизу чата.',
      closed: 'Это закрытая страница.',
      net: 'Нет связи. Проверь интернет'
    }[kind];
    var v = $('v-error');
    clear(v);
    v.appendChild(h('div', { class: 'err' },
      h('div', { class: 'err-ic' }, icon(kind === 'net' ? 'wifi' : kind === 'closed' ? 'lock' : kind === 'stale' ? 'clock' : 'tg', 26)),
      h('p', { class: 'err-t' }, text),
      kind === 'net' ? h('button', { class: 'btn g', type: 'button', onclick: retryBoot }, 'Повторить') : null));
    go('error');
  }
  function retryBoot() {
    S.fatal = null;
    if (S.t) { go(S.tab); S.skel = !S.loaded; render(); loadLeads(); if (REF && !refDone) openByRef(REF); }
    else start();
  }

  // ------------------------------------------------------------------ всплывашка
  var toastT = 0;
  function toast(text, actLabel, actFn, ms) {
    var el = $('toast');
    clear(el);
    el.appendChild(h('span', { class: 't' }, text));
    el.classList.toggle('act', !!actLabel);
    if (actLabel) {
      el.appendChild(h('span', { class: 'dotsep', 'aria-hidden': 'true' }, '·'));
      el.appendChild(h('button', { type: 'button', onclick: function () { el.classList.remove('on'); clearTimeout(toastT); actFn(); } }, actLabel));
    }
    void el.offsetWidth;
    el.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(function () { el.classList.remove('on'); }, ms || 2400);
  }
  function pvBadge() { return h('p', { class: 'pv' }, h('i'), 'Режим проверки вида'); }

  // ------------------------------------------------------------------ запуск
  function setupTelegram() {
    if (!tg || PREVIEW) return;
    try { tg.ready(); } catch (e) {}
    try { tg.expand(); } catch (e) {}
    if (ver('6.1')) {
      try { tg.setHeaderColor('#0b0b0c'); } catch (e) {}
      try { tg.setBackgroundColor('#0b0b0c'); } catch (e) {}
      try { tg.BackButton.onClick(goBack); } catch (e) {}
    }
    if (ver('7.10')) { try { tg.setBottomBarColor('#0b0b0c'); } catch (e) {} }
    if (ver('7.7')) { try { tg.disableVerticalSwipes(); } catch (e) {} }
    if (ver('8.0')) {
      try { tg.onEvent('activated', onShow); tg.onEvent('deactivated', onHide); } catch (e) {}
    }
  }
  function isText(el) {
    return !!el && !el.readOnly && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search)$/.test(el.type)));
  }
  function setupPage() {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });
    $('scrim').addEventListener('click', function () { Sheet.close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') goBack(); });
    // пока печатаешь, нижние панели прячутся, чтобы клавиатура их не задирала
    document.addEventListener('focusin', function (e) { if (isText(e.target)) document.body.classList.add('kb'); });
    document.addEventListener('focusout', function () {
      setTimeout(function () { if (!isText(document.activeElement)) document.body.classList.remove('kb'); }, 80);
    });
    document.addEventListener('visibilitychange', function () { if (document.hidden) onHide(); else onShow(); });
    setInterval(function () { if (!document.hidden && !S.fatal && S.t && S.loaded) loadLeads(); }, 60000);
    setInterval(renderUpd, 20000);
  }
  function start() {
    S.fatal = null;
    go('deals');
    setTimeout(function () { if (!S.loaded && !S.fatal) { S.skel = true; render(); } }, 250);
    login().then(function (r) {
      if (r.ok && S.t) return r;
      if (r.status === 401) return login();   // на 401 пробуем войти ещё раз
      return r;
    }).then(function (r) {
      if (r.ok && S.t) {
        loadLeads().then(function (ok) { if (ok && PREVIEW) previewScreen(); });
        if (REF) openByRef(REF);
        return;
      }
      var e = r.data && r.data.error;
      if (r.net || r.status >= 500 || r.status === 429) fatal('net');
      else if (r.status === 403 && (e === 'not_admin' || e === 'origin')) fatal('closed');
      else fatal('stale');
    });
  }
  function previewScreen() {
    var s = qs.get('screen') || '';
    function byName(n) { var r = S.rows.filter(function (x) { return x.name === 'Пример ' + n; })[0]; return r && r.uid; }
    if (s === 'people') go('people');
    else if (s === 'stats') { go('stats'); loadStats(S.stats.days); }
    else if (s === 'card') openCard(byName(1));
    else if (s === 'sheet-call') { openCard(byName(14)); setTimeout(function () { openCallSheet(byName(14)); }, 450); }
    else if (s === 'sheet-outcome') { openCard(byName(9)); setTimeout(function () { openOutcomeSheet(byName(9)); }, 450); }
    else if (s === 'sheet-stage') { openCard(byName(1)); setTimeout(function () { openStageSheet(byName(1)); }, 450); }
    else if (s === 'queue') startQueue();
  }

  // ------------------------------------------------------------------ режим проверки вида: данные в памяти, сеть не трогаем
  var Mock = PREVIEW ? makeMock() : null;
  function makeMock() {
    var now0 = Math.floor(Date.now() / 1000), t0 = sod(now0);
    var rows = [], det = {}, evs = {}, acts = [now0 - 3 * HOUR, now0 - 2 * HOUR, now0 - 40 * 60];
    var JOBS = ['Фрилансер', 'Работаю по найму', 'Студент/школьник', 'Мама в декрете', 'Онлайн-проекты', 'Предприниматель, оффлайн-бизнес'];
    var INC = ['Пока 0, только начинаю', 'До 50 000', '50-100 000', '100-300 000'];
    var n = 0;
    function txt(what, long) {
      return 'Пример ответа: ' + what + '.' + (long ? ' Длинный текст, чтобы проверить, как ответ переносится на несколько строк в карточке.' : '');
    }
    function addRow(o) {
      n++;
      var r = { uid: 900000 + n, ref: 'pv' + n, kind: 'anketa', name: 'Пример ' + n, un: null, phone: false, stage: null, at: now0 - DAY,
        again: 0, step: null, hint: '', pct: null, female: false, voice_at: null, call_at: null, next_at: null, ask_at: null,
        reason: null, rev: 1, last: 0, q: '', partial: null, chan: null, reach: 'unknown' };
      for (var k in o) r[k] = o[k];
      // как на сервере: «Слабая ступень» и «Балл и почему» в answers не попадают, полный ответ идёт полем step_why
      var answers = [], why = '';
      if (r.kind === 'anketa' || r.kind === 'partial') {
        answers.push(['Имя', r.name]);
        if (r.step) {
          why = txt('сколько баллов поставил ступени «' + STEP_NAMES[r.step - 1] + '» и почему', n % 2 === 0) +
            (n % 2 === 0 ? ' Ещё одна фраза, чтобы ответ был длиннее 90 знаков и было видно, что он не обрезан. Конец ответа.' : '');
        }
        answers.push(['Пол', r.female ? 'Женщина' : 'Мужчина']);
        if (r.kind === 'anketa') {
          answers.push(['Занятие', JOBS[n % JOBS.length]], ['Доход', INC[n % INC.length]]);
          if (!r.step) {
            answers.push(['Возраст', '25-34'], ['Подписан', 'Полгода'], ['Как узнал и почему остался', txt('как узнал', false)],
              ['Интересный контент', txt('какой контент интересен', false)], ['Опыт с нейросетями', 'Нет, только присматриваюсь'],
              ['Что мешает расти / потолок', txt('что мешает расти', true)]);
          } else {
            answers.push(['Цель и срок', txt('цель и срок', true)], ['Что мешает расти / потолок', txt('что мешает расти', n % 3 === 0)],
              ['Что пробовал', txt('что уже пробовал', false)], ['Почему сейчас', txt('почему именно сейчас', false)]);
          }
        }
      }
      if (r.kind === 'partial') answers = answers.slice(0, r.partial ? r.partial.n + 1 : 3);
      var mp = mockPath(r);
      r.stop = mp.stop; r.stop_text = mp.stop_text; r.src = mp.src; r.at_step = mp.last; r.off_at = r.reach === 'no' ? (r.last || now0) - HOUR : null;
      var block = (answers.filter(function (a) { return a[0] === 'Что мешает расти / потолок'; })[0] || [0, ''])[1];
      r.hint = (why || block).slice(0, 90);
      r.q = [r.name, r.un || ''].concat(answers.map(function (a) { return a[1]; })).join(' ').toLowerCase();
      r.last = r.last || Math.max(r.at || 0, r.voice_at || 0);
      rows.push(r);
      det[r.uid] = {
        answers: answers, step_why: why, phone: r.phone ? '+7 000 000-00-' + pad(n) : null, note: '',
        history: r.again ? [{ at: r.at - 16 * DAY, answers: answers.slice(0, 6) }] : [],
        video: r.pct != null ? { pct: r.pct, opened: (r.at || now0) - 2 * HOUR, watched: r.pct >= 90 ? (r.at || now0) - HOUR : null } : null,
        path: { steps: mp.steps, stop: mp.stop, stop_text: mp.stop_text, src: mp.src, off_at: r.off_at, rem: r.kind === 'anketa' ? 0 : 2 }
      };
      evs[r.uid] = [];
      return r;
    }
    // путь для примера: так же, как считает сервер (crm._path), только по полям примера
    function mockPath(r) {
      var t = r.at || now0, vp = r.pct != null || !!r.step || r.kind === 'start';
      var keys = ['start', 'video', 'watched', 'began', 'anketa', 'channel', 'voice', 'call', 'won'];
      var lab = ['Запустил бота', 'Открыл видео', 'Досмотрел видео', 'Начал анкету', 'Заполнил анкету', 'Вошёл в закрытый канал',
        'Голосовое от тебя', 'Созвон', 'Купил'];
      var st = r.stage || (r.kind === 'anketa' ? (r.step ? 'new' : 'old') : null);
      var done = { start: r.kind !== 'request', video: r.pct != null, watched: r.pct != null && r.pct >= 90,
        began: r.kind === 'anketa' || r.kind === 'partial', anketa: r.kind === 'anketa', channel: r.chan === 'in',
        voice: !!r.voice_at, call: !!r.call_at || st === 'think' || st === 'bron' || st === 'won', won: st === 'won' };
      var ts = { start: t - 3 * HOUR, video: t - 2 * HOUR, watched: t - HOUR, began: t - 20 * 60, anketa: t, channel: t + 60,
        voice: r.voice_at, call: r.call_at, won: t + 5 * DAY };
      var state = {};
      keys.forEach(function (k) {
        state[k] = (k === 'video' || k === 'watched') && !vp ? 'skip' : done[k] ? 'done' : (k === 'channel' && r.kind === 'anketa' && !r.step) ? 'unknown' : 'no';
      });
      var far = -1;
      keys.forEach(function (k, i) { if (state[k] === 'done') far = i; });
      keys.slice(0, Math.max(far, 0)).forEach(function (k) { if (state[k] === 'no') state[k] = k === 'watched' && r.pct != null ? 'miss' : 'unknown'; });
      var stop = null;
      keys.slice(far + 1).some(function (k) { if (state[k] === 'no') { stop = k; return true; } return false; });
      var g = function (m, f) { return r.female ? f : m; };
      var text = {
        start: g('Просился в закрытый канал, бота не запускал', 'Просилась в закрытый канал, бота не запускала'),
        video: g('Запустил бота, видео не открыл', 'Запустила бота, видео не открыла'),
        watched: g('Смотрел видео и ушёл на ', 'Смотрела видео и ушла на ') + r.pct + '%',
        began: g('Досмотрел видео, анкету не начал', 'Досмотрела видео, анкету не начала'),
        anketa: g('Бросил анкету', 'Бросила анкету') + (r.partial ? ' на вопросе ' + (r.partial.n + 1) + ' из ' + r.partial.of + ': «Доход»' : ''),
        channel: g('Заполнил анкету, в закрытый канал не вошёл', 'Заполнила анкету, в закрытый канал не вошла'),
        voice: 'Ждёт твоё голосовое', call: 'Голосовое ушло, созвона пока нет',
        won: st === 'think' ? 'Думает после созвона' : st === 'bron' ? g('Внёс бронь, ждём всю сумму', 'Внесла бронь, ждём всю сумму') : st === 'lost' ? 'Не сейчас' + (r.reason ? ': ' + r.reason : '') : st === 'call' ? 'Созвон назначен' : 'Созвон был, итога нет'
      }[stop] || (stop == null && far === keys.length - 1 ? g('Купил', 'Купила') : null);
      var last = null;
      ['start', 'video', 'watched', 'began', 'anketa', 'voice', 'call', 'won'].forEach(function (k) {
        var i = keys.indexOf(k);
        if (state[k] === 'skip' || !(i <= far || state[k] === 'done')) return;
        last = k;
      });
      return {
        last: last, stop: stop, stop_text: text, src: r.kind === 'request' ? null : ['Кнопка под постом в канале', 'Метка в ссылке: reels5', 'Просто нажал «Старт»'][r.uid % 3],
        steps: keys.map(function (k, i) {
          return { k: k, label: r.female ? lab[i].replace(/л$/, 'ла').replace('Вошёл', 'Вошла').replace(/л (\S+)$/, 'ла $1') : lab[i],
            state: state[k], ts: state[k] === 'done' ? ts[k] || null : null };
        })
      };
    }
    var soon = Math.floor((now0 + 90 * 60) / 1800) * 1800;
    if (soon >= t0 + DAY) soon = now0 - 30 * 60;
    addRow({ stage: 'new', step: 4, at: now0 - 26 * HOUR, pct: 92, again: 1, un: 'primer_odin', phone: true, chan: 'in', reach: 'yes', ask_at: now0 - 12 * 60 }); // 1
    addRow({ step: 2, at: now0 - 14 * HOUR, pct: 100, female: true, phone: true, chan: 'wait', reach: 'yes' });                                              // 2
    addRow({ stage: 'new', step: 6, at: now0 - 5 * HOUR, pct: 74, un: 'primer_tri' });                                                                       // 3
    addRow({ stage: 'new', step: 1, at: now0 - 40 * 60, pct: 95, un: 'primer_4', reach: 'yes' });                                                            // 4
    addRow({ stage: 'new', step: 3, at: now0 - 53 * HOUR, pct: 88, female: true });                                                                          // 5
    addRow({ stage: 'new', step: 5, at: now0 - 9 * HOUR, pct: 97, un: 'primer_6', again: 2, reach: 'no' });                                                 // 6
    addRow({ stage: 'call', step: 4, at: now0 - 4 * DAY, voice_at: now0 - 3 * DAY, call_at: soon, next_at: soon, un: 'primer_7', pct: 100, reach: 'yes' }); // 7
    addRow({ stage: 'call', step: 2, at: now0 - 5 * DAY, voice_at: now0 - 4 * DAY, call_at: now0 - 20 * 60, next_at: now0 - 20 * 60, female: true, un: 'primer_8', pct: 91 }); // 8
    addRow({ stage: 'call', step: 6, at: now0 - 6 * DAY, voice_at: now0 - 5 * DAY, call_at: now0 - 3 * HOUR, next_at: now0 - 3 * HOUR, un: 'primer_9', pct: 100 }); // 9
    addRow({ stage: 'voice', step: 2, at: now0 - 5 * DAY, voice_at: now0 - 3 * DAY, next_at: t0 - DAY + 10 * HOUR, un: 'primer_10', pct: 90 });            // 10
    addRow({ stage: 'talk', step: 5, at: now0 - 7 * DAY, voice_at: now0 - 5 * DAY, next_at: t0 + 10 * HOUR, last: now0 - 60 * HOUR, un: 'primer_11', pct: 96 }); // 11
    addRow({ stage: 'think', step: 3, at: now0 - 9 * DAY, voice_at: now0 - 8 * DAY, next_at: t0 + 9 * HOUR, female: true, un: 'primer_12', pct: 100 });   // 12
    addRow({ stage: 'lost', step: 6, at: now0 - 40 * DAY, reason: 'Не готов сейчас', next_at: t0 + 10 * HOUR, un: 'primer_13', pct: 93 });               // 13
    addRow({ stage: 'voice', step: 1, at: now0 - 2 * DAY, voice_at: now0 - DAY, next_at: now0 + DAY, un: 'primer_14', pct: 98 });                          // 14
    addRow({ stage: 'call', step: 4, at: now0 - 3 * DAY, voice_at: now0 - 2 * DAY, call_at: t0 + 2 * DAY + 15 * HOUR, next_at: t0 + 2 * DAY + 15 * HOUR, un: 'primer_15', pct: 100 }); // 15
    addRow({ stage: 'won', step: 1, at: now0 - 12 * DAY, voice_at: now0 - 11 * DAY, female: true, un: 'primer_16', pct: 100, chan: 'in', reach: 'yes' });  // 16
    addRow({ stage: 'lost', step: 5, at: now0 - 15 * DAY, reason: 'Не отвечает', pct: 90 });                                                                // 17
    addRow({ stage: 'think', step: 2, at: now0 - 8 * DAY, next_at: t0 + 3 * DAY + 10 * HOUR, un: 'primer_18', pct: 92 });                                   // 18
    addRow({ at: now0 - 20 * DAY, un: 'primer_19', reach: 'yes' });                                                                                         // 19 до видео
    addRow({ at: now0 - 25 * DAY, female: true });                                                                                                          // 20 до видео
    addRow({ at: now0 - 31 * DAY, un: 'primer_21' });                                                                                                       // 21 до видео
    addRow({ kind: 'partial', partial: { n: 4, of: 10 }, pct: 100, at: null, last: now0 - 7 * HOUR, un: 'primer_22' });                                    // 22
    addRow({ kind: 'viewer', pct: 40, at: null, last: now0 - 3 * HOUR });                                                                                    // 23
    addRow({ kind: 'request', at: null, last: now0 - 26 * HOUR, chan: 'wait', female: true });                                                               // 24
    addRow({ stage: 'talk', step: 3, at: now0 - 4 * DAY, voice_at: now0 - 3 * DAY, next_at: t0 + 2 * DAY + 10 * HOUR, un: 'primer_25', pct: 99 });        // 25
    addRow({ kind: 'request', at: null, last: null, chan: 'wait' });                                                                                         // 26 заявка без времени
    addRow({ kind: 'start', at: now0 - 2 * HOUR, last: now0 - 2 * HOUR, reach: 'no' });                                                                      // 27 только «Старт», выключил бота
    addRow({ kind: 'start', at: now0 - 30 * 60, last: now0 - 30 * 60, reach: 'yes', un: 'primer_28' });                                                      // 28 только «Старт»
    addRow({ kind: 'viewer', pct: 12, at: null, last: now0 - 5 * HOUR, reach: 'no' });                                                                       // 29 ушёл с видео, выключил

    function find(uid) { return rows.filter(function (r) { return r.uid === uid; })[0]; }
    function stageNow(r) { return stageOf(norm(r)); }
    function clone(r) { return JSON.parse(JSON.stringify(r)); }
    function ev(r, text, now) { evs[r.uid].unshift({ ts: now, text: text }); }
    function dm(ts) { var p = msk(ts); return pad(p.d) + '.' + pad(p.mo + 1); }
    function events(r) {
      var list = evs[r.uid].slice(), d = det[r.uid];
      if (r.kind === 'anketa' && r.at) list.push({ ts: r.at, text: fem(r, 'Заполнил анкету', 'Заполнила анкету') });
      d.history.forEach(function (x) { list.push({ ts: x.at, text: 'Прошлая анкета' }); });
      if (d.video) {
        list.push({ ts: d.video.opened, text: fem(r, 'Открыл видео', 'Открыла видео') });
        if (d.video.watched) list.push({ ts: d.video.watched, text: fem(r, 'Досмотрел видео', 'Досмотрела видео') });
      }
      if (r.chan === 'in') list.push({ ts: (r.at || now0) + HOUR, text: fem(r, 'Вошёл в закрытый канал', 'Вошла в закрытый канал') });
      return list.sort(function (a, b) { return b.ts - a.ts; });
    }
    function bad() { return { ok: false, status: 400, data: { error: 'bad' } }; }
    function okRes(data) { return { ok: true, status: 200, data: data }; }
    function inYear(ts, now) { return typeof ts === 'number' && Math.abs(ts - now) <= 366 * DAY; }
    function okReason(x) { return typeof x === 'string' && (REASONS.indexOf(x) >= 0 || x === 'Другое' || (x.indexOf('Другое: ') === 0 && x.length <= 100)); }

    function update(b, now) {
      var r = find(b.uid);
      if (!r) return { ok: false, status: 404, data: { error: 'none' } };
      if (b.rev !== r.rev) return { ok: false, status: 409, data: { error: 'rev', lead: clone(r) } };
      var st = stageNow(r);
      switch (b.op) {
        case 'voice': r.voice_at = now; if (!r.stage || st === 'new' || st === 'old') r.stage = 'voice'; r.next_at = now + 2 * DAY; r.ask_at = null; ev(r, 'Голосовое ушло', now); acts.push(now); break;
        case 'replied': r.stage = 'talk'; r.next_at = now + 2 * DAY; ev(r, 'Ответил, общаетесь', now); break;
        case 'wrote': r.next_at = now + (st === 'think' ? 3 : 2) * DAY; ev(r, 'Ты написал', now); acts.push(now); break;
        case 'call':
          if (!inYear(b.at, now)) return bad();
          r.call_at = b.at; r.stage = 'call'; r.next_at = b.at; ev(r, 'Созвон назначен на ' + dm(b.at) + ', ' + fTime(b.at), now); acts.push(now); break;
        case 'outcome':
          if (b.res === 'won') { r.stage = 'won'; r.next_at = null; }
          else if (b.res === 'think') { r.stage = 'think'; r.next_at = inYear(b.next_at, now) ? b.next_at : now + 3 * DAY; }
          else if (b.res === 'lost') { if (!okReason(b.reason)) return bad(); r.stage = 'lost'; r.reason = b.reason; r.next_at = inYear(b.next_at, now) ? b.next_at : null; }
          else if (b.res === 'noshow') { r.stage = 'talk'; r.next_at = sod(now) + DAY + 10 * HOUR; ev(r, 'Не пришёл на созвон', now); acts.push(now); break; }
          else return bad();
          ev(r, 'Итог созвона: ' + STAGES[r.stage].label, now); acts.push(now); break;
        case 'stage':
          if (!STAGES[b.stage] || b.stage === 'old') return bad();
          if (b.stage === 'lost' && !okReason(b.reason)) return bad();
          r.stage = b.stage;
          if (b.stage === 'lost') r.reason = b.reason;
          if (b.next_at !== undefined) r.next_at = inYear(b.next_at, now) ? b.next_at : null;
          else r.next_at = { voice: now + 2 * DAY, talk: now + 2 * DAY, think: now + 3 * DAY }[b.stage] || null;
          ev(r, 'Этап: ' + STAGES[b.stage].label + (b.stage === 'lost' ? ' (' + b.reason + ')' : ''), now); break;
        case 'next':
          if (!inYear(b.next_at, now)) return bad();
          r.next_at = b.next_at; ev(r, 'Вернуться: ' + dm(b.next_at), now); break;
        case 'note':
          if (typeof b.text !== 'string' || b.text.length > NOTE_MAX) return bad();
          det[r.uid].note = b.text; ev(r, 'Заметка изменена', now); break;
        case 'ack': r.ask_at = null; break;
        case 'restore':
          var s = b.snap || {};
          r.stage = s.stage || null; r.voice_at = s.voice_at || null; r.call_at = s.call_at || null; r.next_at = s.next_at || null; r.reason = s.reason || null;
          ev(r, 'Отменил действие', now); break;
        default: return bad();
      }
      r.rev++; r.last = now;
      return okRes({ lead: clone(r) });
    }
    function stats(days, now) {
      var from = days ? now - days * DAY : 0;
      var c = rows.filter(function (r) { return (r.at || r.last || 0) >= from; });
      var keys = ['start', 'video', 'watched', 'began', 'anketa', 'voice', 'call', 'won'];
      function reached(r, k) { return !!r.at_step && keys.indexOf(r.at_step) >= keys.indexOf(k); }
      function applies(r, k) { return !((k === 'video' || k === 'watched') && det[r.uid].path.steps[1].state === 'skip'); }
      var f = keys.map(function (k, i) {
        var app = c.filter(function (r) { return applies(r, k); });
        var n = app.filter(function (r) { return reached(r, k); }).length, base = 0;
        if (i) base = app.filter(function (r) {
          for (var j = i - 1; j >= 0; j--) if (applies(r, keys[j])) return reached(r, keys[j]);
          return false;
        }).length;
        var stuck = app.filter(function (r) { return r.at_step === k && k !== 'won'; });
        return { k: k, label: STOP_LABEL[k], n: n, pct: i && base ? Math.round(n / base * 100) : null,
          stuck: stuck.length, off: stuck.filter(function (r) { return r.reach === 'no'; }).length };
      });
      var an = rows.filter(function (r) { return r.kind === 'anketa' && (r.at || 0) >= from; });
      var steps = [0, 0, 0, 0, 0, 0];
      an.forEach(function (r) { if (r.step) steps[r.step - 1]++; });
      return {
        funnel: f, people: c.length, off: c.filter(function (r) { return r.reach === 'no'; }).length,
        off_anketa: c.filter(function (r) { return r.reach === 'no' && r.kind === 'anketa'; }).length,
        channel: { 'in': c.filter(function (r) { return r.chan === 'in'; }).length, of: an.length },
        quit_q: [{ label: 'Доход', n: 1 }, { label: 'Цель и срок', n: 2 }, { label: 'Что мешает расти / потолок', n: 1 }],
        quit_video: [{ label: 'до 10%', n: 0 }, { label: '10–25%', n: 1 }, { label: '25–50%', n: 1 }, { label: '50–75%', n: 1 }, { label: '75–90%', n: 1 }],
        src: [{ label: 'Кнопка под постом в канале', n: 9 }, { label: 'Метка в ссылке: reels5', n: 9 }, { label: 'Просто нажал «Старт»', n: 8 }],
        anketas: an.length, old: rows.filter(function (r) { return stageNow(r) === 'old'; }).length,
        partial: rows.filter(function (r) { return r.kind === 'partial'; }).length, voice_hours: 7.5, steps: steps
      };
    }
    function handle(path, b) {
      var now = Math.floor(Date.now() / 1000), res;
      if (path === 'login') res = okRes({ t: 'preview', exp: now + 12 * HOUR, bot: 'isadzheiranov_bot' });
      else if (path === 'leads') res = okRes({ now: now, bot: 'isadzheiranov_bot', acts: acts.filter(function (x) { return x > now - 2 * DAY; }), leads: rows.map(clone) });
      else if (path === 'lead') {
        var r = b.uid != null ? find(b.uid) : rows.filter(function (x) { return x.ref === b.ref; })[0];
        if (!r) res = { ok: false, status: 404, data: { error: 'none' } };
        else {
          var l = clone(r), d = det[r.uid];
          l.answers = d.answers; l.phone = d.phone; l.history = d.history; l.note = d.note; l.video = d.video; l.events = events(r);
          l.step_why = d.step_why; l.path = d.path; l.bron = d.bron || null; l.prep = r.uid % 2 === 0;
          res = okRes({ lead: JSON.parse(JSON.stringify(l)) });
        }
      } else if (path === 'update') res = update(b, now);
      else if (path === 'bron') {
        var br = find(b.uid);
        if (!br) res = { ok: false, status: 404, data: { error: 'none' } };
        else if (b.rev !== br.rev) res = { ok: false, status: 409, data: { error: 'rev', lead: clone(br) } };
        else {
          var has = br.uid % 2 === 0, dt = msk(b.until);
          det[br.uid].bron = { at: now, fmt: b.fmt, rest: b.rest, until: b.until, link: has,
            text: (has ? 'Вот канал: https://t.me/+primerssylki\nСсылка только для тебя, начни с закрепа.\n\n' : '') + 'Как договорились: ' +
              (b.fmt === 'solo' ? 'личное сопровождение' : 'групповое обучение') + (b.rest ? ', осталось доплатить ' + rub(b.rest) + ' до ' + dt.d + ' ' + MON_FULL[dt.mo] : '') + '.' };
          br.stage = 'bron'; br.next_at = now + 2 * DAY; br.rev++; br.last = now; ev(br, 'Бронь пришла', now);
          res = okRes({ lead: clone(br), bron: det[br.uid].bron, prep: has });
        }
      }
      else if (path === 'chat') {
        var c = find(b.uid);
        if (!c) res = { ok: false, status: 404, data: { error: 'none' } };
        else {
          c.ask_at = now; c.rev++; ev(c, 'Ты открыл чат', now);
          // Пример 20: скрытый профиль, Telegram не дал прислать ссылку ({sent:false})
          res = okRes(c.un ? { url: 'https://t.me/' + c.un } : c.phone ? { url: 'https://t.me/+70000000000' } : { sent: c.name !== 'Пример 20' });
        }
      } else if (path === 'stats') res = okRes(stats(+b.days || 0, now));
      else if (path === 'file') res = okRes({ sent: true });
      else res = bad();
      var delay = path === 'leads' ? 420 : path === 'login' ? 120 : 320;
      return new Promise(function (resolve) { setTimeout(function () { resolve(res); }, delay); });
    }
    return { handle: handle };
  }

  // ------------------------------------------------------------------ старт
  setupPage();
  if (PREVIEW) {
    document.title = 'CRM · проверка вида';
    start();
  } else if (!initData) {
    // внутри Telegram без initData: окно перезагрузили после входа (данные запуска мы стёрли) или открыли не той кнопкой
    if (inTelegram) setupTelegram();
    fatal(inTelegram ? 'stale' : 'noinit');
  } else {
    setupTelegram();
    start();
  }
})();
