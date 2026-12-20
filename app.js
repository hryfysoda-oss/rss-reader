// RSSリーダーの画面（GitHub Pages）。データは Apps Script の Web API（config.js の RSS_API。token はブラウザに覚える）。
var S = {
  sites: [],          // サイト一覧（サーバーの rss_sites_）
  fetchedAt: 0,
  view: 'sites',
  key: null,          // 開いているサイト
  items: [],          // 開いているサイトの記事
  cache: {},          // 記事の手元のキャッシュ（サイト → {items, loadedAt, pending}）
  shown: {},          // 一覧を開いたときに未読だった記事（読んでも一覧を開き直すまで表示しておく）
  filters: [],        // 非表示のルール [{w, s, g}]（サーバーの filters シートから。g はグループ名）
  groups: [],         // フィルターのグループ [{n 名前, s [適用先], w [キーワード], m メモ}]（設定画面で直す）
  mode: (function () { try { return localStorage.getItem('rssMode') === 'all' ? 'all' : 'unread'; } catch (e) { return 'unread'; } })(),
  filterOn: (function () { try { return localStorage.getItem('rssFilter') !== 'off'; } catch (e) { return true; } })(),  // 端末ごとに覚える
  sub: { g: null },   // 開いている一覧の上の段（Yahoo 地域の地方。サイト一覧の地方の行から開いたとき）
  chip: null,         // 一覧の上のチップで選んだ分類（提供元・県・カテゴリー。開き直すと外す）
  chipsAll: false,    // チップを全部出すか（多いときは上位だけ）
  providers: {},      // 提供元 → 都道府県（サーバーの providers シート）
  cur: null,          // 開いている記事
  scroll: { sites: 0, list: 0 },
  pages: {},          // 本文のキャッシュ（URL → 組み直した HTML）
  lastPoll: Date.now()
};
var $ = function (id) { return document.getElementById(id); };
var QUIET = function () {}; QUIET.quiet = true;   // 裏の読み込みの失敗は知らせない（オフライン等）

// ---------- サーバー呼び出し（Apps Script の Web API） ----------
var TOKEN_KEY = 'rssToken';
function token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
function apiGet(type, params) {
  var q = 'type=' + encodeURIComponent(type) + '&token=' + encodeURIComponent(token());
  Object.keys(params || {}).forEach(function (k) { q += '&' + k + '=' + encodeURIComponent(params[k]); });
  return fetch(RSS_API + '?' + q, { cache: 'no-store' });
}
function apiPost(type, body) {
  body = body || {};
  body.type = type; body.token = token();
  // text/plain にして、ブラウザの事前確認（Apps Script は応えない）を起こさない
  return fetch(RSS_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
}
var API = {
  rss_api_sites: function () { return apiGet('sites'); },
  rss_api_all: function () { return apiGet('all'); },
  rss_api_changes: function (since) { return apiGet('changes', { since: since }); },
  rss_api_items: function (key) { return apiGet('items', { key: key }); },
  rss_api_page: function (url) { return apiGet('page', { url: url }); },
  rss_api_mark: function (ids, read, feed, upto, sub) { return apiPost('mark', { ids: ids, read: read !== false, feed: feed, upto: upto, sub: sub || null }); },
  rss_api_filters: function (groups) { return apiPost('filters', { groups: groups }); },
  rss_api_providers: function (set) { return apiPost('providers', { set: set }); },
  rss_api_refresh: function () { return apiPost('refresh'); },
  rss_api_appfetch: function (stale) { return apiPost('appfetch', { stale: stale }); }
};
// 読み込みの印（2026-12-20a ユーザー：ローディングを分かりやすく）：記事・サイト一覧を取る呼び出しの間は、画面の上に動く帯を出し、
// サイト一覧の見出しの「12:34 取得」を「更新中…」にする（手元の記事を出したまま、裏で最新を取っていると分かるように）。
// PC のタブの取得（appfetch）・既読の送信・本文は出さない（本文は本文の欄に出す）
var BUSY_FNS = { rss_api_sites: 1, rss_api_all: 1, rss_api_changes: 1, rss_api_items: 1, rss_api_refresh: 1 };
var busyN = 0;
function busy(d) {
  busyN = Math.max(0, busyN + d);
  document.body.classList.toggle('busy', busyN > 0);
  showFetched();
}
function call(fn, args, ok, ng) {
  if (window.RSS_TRANSPORT) return window.RSS_TRANSPORT(fn, args, ok, ng);   // 試験用
  var tracked = !!BUSY_FNS[fn], ended = false;
  var end = function () { if (tracked && !ended) { ended = true; busy(-1); } };
  if (tracked) busy(1);
  var ok0 = ok, ng0 = ng;
  ok = function (r) { end(); (ok0 || function () {})(r); };
  ng = function (msg) { end(); if (ng0) ng0(msg); };
  if (ng0 && ng0.quiet) ng.quiet = true;
  var fail = function (msg) { if (!(ng && ng.quiet)) toast('エラー：' + msg); if (ng) ng(msg); };
  API[fn].apply(null, args || [])
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (d) {
      if (d && d.ok) { (ok || function () {})(d.result); return; }
      if (d && d.error === 'token') { askToken('token が違います。入れ直してください。'); ng('token'); return; }
      fail(d && d.error || '応答が読めません');
    })
    .catch(function (e) { fail(navigator.onLine === false ? 'オフラインです' : (e && e.message || e)); });
}
function toast(msg) {
  var t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(function () { t.remove(); }, 3500);
}
function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
// サイト名を画面用に短くする（2026/12/08 ユーザー指示。データ・キーワードの「サイト:名前」は元の名前のまま）。
// ①「 - 」「|」「：」で分け、フォルダ名を含む部分は外す（Yahoo フォルダの「国際 - Yahoo!ニュース」→「国際」）。
// ②フォルダ名が無ければ頭の部分だけ（「沖縄タイムス＋プラス | 沖縄の最新ニュースサイト」→ 前だけ）。③末尾の「速報」「最新記事一覧」などを外す。
// withFolder：一覧の見出し・記事の上など、フォルダが見えない所では ① で外したフォルダ名を前に付ける（「NHK 国際」）。
function siteName(s, withFolder) {
  if (!s) return '';
  var t = String(s.title || '').replace(/\s+/g, ' ').trim();
  var norm = function (x) { return String(x).toLowerCase().replace(/[\s!！・.\-_]/g, ''); };
  var fk = norm(s.folder || ''), parts = t.split(/\s*[|｜]\s*|\s+[-‐–—]\s+|\s*[：:]\s*/).filter(Boolean), out = t, dropped = false;
  if (parts.length > 1) {
    var rest = fk ? parts.filter(function (p) { return norm(p).indexOf(fk) < 0; }) : parts;
    if (rest.length && rest.length < parts.length) { out = rest.join(' '); dropped = true; } else out = parts[0];
  }
  var r;
  while ((r = out.replace(/\s*(速報|最新記事一覧|最新情報|最新ニュース|ヘッドライン|新着記事|新着)$/, '')) !== out && r) out = r;
  return dropped && withFolder ? s.folder + ' ' + out : out;
}
function fmtTime(ms) {
  if (!ms) return '';
  var d = new Date(Number(ms)), n = new Date();
  var hm = d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2);
  return d.toDateString() === n.toDateString() ? hm : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
}
function site(key) { for (var i = 0; i < S.sites.length; i++) if (S.sites[i].key === key) return S.sites[i]; return null; }

// 非表示の判定（filter.js の rss_muted_ と同じ）
function norm(s) { return String(s || '').normalize('NFKC').toLowerCase(); }
function mutedBy(title, f) {
  if (!f) return null;
  var t = norm(title);
  for (var i = 0; i < S.filters.length; i++) {
    var r = S.filters[i];
    if (r.s !== '*' && r.s !== 'f:' + f.folder && r.s !== 'k:' + f.key) continue;
    if (t.indexOf(norm(r.w)) >= 0) return r;
  }
  return null;
}
// サイトの未読の数・一番新しい未読（フィルター ON なら隠すものを除いた数、OFF なら全部）
function cnt(s) { return S.filterOn ? s.unread : (s.unreadAll || 0); }

// サブ分類（判定は subcat.js。サーバーと同じファイル）。分け方（rule）はサーバーがサイトに付けて送る（s.sub）。
// Yahoo 地域（k=pref）は、サイト一覧に地方の行（s.subs）を出し、一覧のチップは県。ほかはチップで提供元・カテゴリー。
var subMemo = new WeakMap(), subVer = '';
function subOf(it, f) {
  if (!f || !f.sub) return null;
  var m = subMemo.get(it);
  if (m === undefined) { m = rssSubOf(it.t, it.l, f.sub, S.providers, it.s); subMemo.set(it, m); }
  return m;
}
function isPref(f) { return !!(f && f.sub && f.sub.k === 'pref'); }
/** チップの値：Yahoo 地域をサイトごと開いたときは地方、地方から開いたときは県、ほかは分類。 */
function chipKey(it, f) {
  var sb = subOf(it, f);
  if (!sb) return null;
  return isPref(f) && !S.sub.g ? sb.g : sb.c;
}
/** 開いている地方の記事か（地方から開いていなければ全部）。 */
function inBase(it, f) {
  if (!S.sub.g || !isPref(f)) return true;
  var sb = subOf(it, f);
  return !!sb && sb.g === S.sub.g;
}
/** 今の一覧（地方・チップ）に入る記事か。 */
function inView(it, f) { return inBase(it, f) && (!S.chip || chipKey(it, f) === S.chip); }
/** 今の一覧の絞り込みをサーバーに伝える形（{g 地方, c 県・分類}。絞っていなければ null）。 */
function viewSpec(f) {
  if (!f || !f.sub) return null;
  var g = isPref(f) ? (S.sub.g || S.chip || '') : '', c = isPref(f) ? (S.sub.g && S.chip ? S.chip : '') : (S.chip || '');
  return g || c ? { g: g, c: c } : null;
}
/** 読んでいるサイトの数を、手元の記事から数え直す（既読の送信が届く前でも合うように）。地方ごとの数も。 */
function syncCounts(s) {
  if (!s) return;
  var subs = s.subs && isPref(s) ? {} : null;
  s.unreadAll = 0; s.unread = 0;
  // お知らせ（pending）で待っている新しい記事も数える（前は今の並びだけで数え、PC の左のサイト一覧の数が、新しい記事を入れる前の
  // 数に戻っていた。2026/12/10 ユーザー指摘）
  var list = S.items, c = S.cache[s.key];
  if (c && c.pending && s.key === S.key) {
    var ids = {};
    S.items.forEach(function (it) { ids[it.id] = true; });
    list = S.items.concat(c.pending.filter(function (it) { return !ids[it.id]; }));
  }
  list.forEach(function (it) {
    if (it.r) return;
    var m = mutedBy(it.t, s);
    s.unreadAll++; if (!m) s.unread++;
    if (!subs) return;
    var g = subOf(it, s).g, x = subs[g] = subs[g] || { g: g, unread: 0, unreadAll: 0, latest: 0, latestAll: 0 };
    x.unreadAll++; x.latestAll = Math.max(x.latestAll, it.a || 0);
    if (!m) { x.unread++; x.latest = Math.max(x.latest, it.a || 0); }
  });
  if (subs) s.subs = rssGroupOrder().filter(function (g) { return subs[g]; }).map(function (g) { return subs[g]; });
}
/** 今の一覧（地方・チップ）の未読の数。 */
function unreadCount() {
  var f = site(S.key);
  return S.items.filter(function (it) { return !it.r && inView(it, f) && (!S.filterOn || !mutedBy(it.t, f)); }).length;
}

// ---------- 画面の切り替え（戻るボタン・Android の戻るに合わせる） ----------
// PC（幅 1000px 以上）は3列（body.wide）：左 サイト・中 記事一覧・右 記事（設定は右に出す）。どの view でも3列とも出しておき、
// S.view は「いま操作している列」。スクロールは列ごと（window ではなく列の scrollTop）。スマホ・狭い窓は1列で今までどおり。
var MQ = window.matchMedia ? window.matchMedia('(min-width: 1000px)') : { matches: false };
function wide() { return document.body.classList.contains('wide'); }
var PANE = { sites: 'vSites', list: 'vList', detail: 'vDetail', settings: 'vSettings' };
function paneY(v) { return wide() ? $(PANE[v]).scrollTop : window.scrollY; }
function setPaneY(v, y) { if (wide()) $(PANE[v]).scrollTop = y; else window.scrollTo(0, y); }
/** 列の位置を保ったまま描き直す。 */
function keepY(v, f) { var y = paneY(v); f(); setPaneY(v, y); }
function show(view) {
  var w = MQ.matches && view !== 'token';
  if (!wide() && (S.view === 'sites' || S.view === 'list')) S.scroll[S.view] = window.scrollY;
  document.body.classList.toggle('wide', w);
  S.view = view;
  $('vSites').classList.toggle('hidden', !w && view !== 'sites');
  $('vList').classList.toggle('hidden', !w && view !== 'list');
  $('vDetail').classList.toggle('hidden', view !== 'detail');
  $('vSettings').classList.toggle('hidden', view !== 'settings');
  $('vToken').classList.toggle('hidden', view !== 'token');
  $('vList').classList.toggle('none', w && (view === 'sites' || !S.key));
  document.body.classList.toggle('panel', w && (view === 'detail' || view === 'settings'));   // 記事・設定は右から重なるパネル
  $('bDetailBack').textContent = $('bSetBack').textContent = w ? '×' : '‹';
  if (w) { if (view === 'detail' || view === 'settings') $(PANE[view]).scrollTop = 0; }
  else window.scrollTo(0, view === 'detail' || view === 'settings' ? 0 : (S.scroll[view] || 0));
}
/** PC：列の幅。サイトの列（--wS）と記事のパネル（--wD）を境目のドラッグで変え、端末に覚える。ダブルクリックで元の幅。 */
(function () {
  var KEYS = { '--wS': 'rssWidthSites', '--wD': 'rssWidthPanel' };
  function set(name, px) { document.body.style.setProperty(name, Math.round(px) + 'px'); }
  function saved(name) { try { return Number(localStorage.getItem(KEYS[name])) || 0; } catch (e) { return 0; } }
  ['--wS', '--wD'].forEach(function (n) { if (saved(n)) set(n, saved(n)); });
  function sitesW() { return $('vSites').getBoundingClientRect().width || 280; }
  function drag(id, name, width) {
    var h = $(id);
    h.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (h.setPointerCapture) h.setPointerCapture(e.pointerId);
      document.body.classList.add('dragging');
      var last = 0;
      var mv = function (ev) { last = width(ev.clientX); set(name, last); };
      var up = function () {
        h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up);
        document.body.classList.remove('dragging');
        if (last) try { localStorage.setItem(KEYS[name], String(Math.round(last))); } catch (x) {}
      };
      h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up);
    });
    h.ondblclick = function () {
      document.body.style.removeProperty(name);
      try { localStorage.removeItem(KEYS[name]); } catch (x) {}
    };
  }
  var clamp = function (v, lo, hi) { return Math.max(lo, Math.min(hi, v)); };
  drag('rzSites', '--wS', function (x) { return clamp(x, 160, 520); });
  drag('rzDetail', '--wD', function (x) { var W = window.innerWidth; return clamp(W - x, 320, W - sitesW() - 160); });
})();
/** 窓の幅が 1000px をまたいだら、今の画面のまま1列⇔3列を切り替える。 */
if (MQ.addEventListener) MQ.addEventListener('change', relayout); else if (MQ.addListener) MQ.addListener(relayout);
function relayout() {
  if (S.view === 'token') return;
  show(S.view);
  renderSites();
  if (S.key && S.view !== 'sites') { renderList(); if (S.view === 'detail' || wide()) showCur(); }
}
// 戻る（ブラウザ・Android の戻る）は history で。試験では RSS_NAV で差し替える
var NAV = window.RSS_NAV || {
  push: function (s) { history.pushState(s, ''); },
  replace: function (s) { history.replaceState(s, ''); },
  onChange: function (f) { window.addEventListener('popstate', function (e) { f(e.state); }); }
};
function go(state, replace) {
  if (replace) NAV.replace(state);
  else NAV.push(state);
  route(state);
}
function route(st) {
  st = st || { v: 'sites' };
  // サイト一覧から入るときは開き直す（キャッシュから出し、要れば裏で取り直す）。記事・設定から戻るときは位置を保つ
  if (st.v === 'list') {
    if (S.key !== st.k || S.view === 'sites' || (st.g || null) !== S.sub.g) openList(st.k, st.g);
    else { var from = S.view; renderList(); show('list'); if (from === 'detail') showCur(); }
  }
  else if (st.v === 'detail' && S.key === st.k) openDetail(st.id);
  else if (st.v === 'settings') openSettings(st.k);
  else { renderSites(); show('sites'); }
  if (wide() && st.v !== 'sites') { keepY('sites', renderSites); showSel(); }   // PC：左の未読の数・選んでいるサイトを合わせる
}
/** PC：選んでいるサイトの行が左の列で隠れていれば見える位置へ（「既読→次」で次のサイトへ移ったとき等）。 */
function showSel() {
  var row = document.querySelector('#sBody .site.sel');
  if (!row || !row.scrollIntoView) return;
  var p = $('vSites').getBoundingClientRect(), r = row.getBoundingClientRect();
  var top = p.top + $('vSites').querySelector('header').offsetHeight;
  if (r.top < top || r.bottom > p.bottom) row.scrollIntoView({ block: 'center' });
}
NAV.onChange(function (st) { route(st); });
function back() { history.back(); }
/** 記事から一覧に戻ったとき、最後に読んだ記事の行が見えるようにし、印を付ける（「次の記事」で進んだ先から戻っても読み終わった位置に）。 */
function showCur() {
  if (!S.cur) return;
  var row = document.querySelector('#lBody .item[data-id="' + S.cur.id + '"]');
  if (!row) return;
  row.classList.add('cur');
  var r = row.getBoundingClientRect(), h = window.innerHeight || document.documentElement.clientHeight;
  var top = 60, bottom = h;
  if (wide()) { var p = $('vList').getBoundingClientRect(); top = p.top + $('vList').querySelector('header').offsetHeight; bottom = p.bottom; }
  if (row.scrollIntoView && (r.top < top || r.bottom > bottom)) row.scrollIntoView({ block: 'center' });
}

// ---------- サイト一覧 ----------
// 最後の取得からこれ以上たっていたら「止まっています」（取得は10分ごと。Apps Script の1日90分を超えると止まる）
var STOP_MINUTES = 30;
/** 取りこぼし（あふれ）の記録のうち、24時間以内のもの [[時刻ms, 件数], …]。 */
function overRecent(s) {
  var min = Date.now() - 24 * 60 * 60 * 1000;
  return (s.over || []).filter(function (x) { return x[0] >= min; });
}
function setSites(d) {
  if (!d || !d.feeds) return;
  S.sites = d.feeds; S.fetchedAt = d.fetchedAt; S.filters = d.filters || []; S.filterErrors = d.filterErrors || [];
  S.groups = d.filterGroups || groupsFromRules(S.filters);
  S.providers = d.providers || {}; S.providerErrors = d.providerErrors || [];
  // 自動の取得が止まっていないか：サーバーの今（応答した時刻）と最後の取得を比べる。手元に保存した一覧（now が無い）では見ない
  if (d.now) { S.stopped = d.now - (d.fetchedAt || 0) > STOP_MINUTES * 60000; S.usage = d.usage || {}; }
  // マスター・分け方が変わったら分類を作り直す
  var ver = JSON.stringify([S.providers, S.sites.map(function (s) { return s.sub || 0; })]);
  if (ver !== subVer) { subVer = ver; subMemo = new WeakMap(); }
  pruneUnsent();
  // 「既読→次」の後、それより新しい記事が無いサイト（地方）は、既読が届く前の数を出さない
  S.sites.forEach(function (s) {
    (unsentFeed[s.key] || []).forEach(function (uf) {
      if (!uf.spec) {
        if ((s.latestAll || 0) <= uf.upto) { s.unread = 0; s.unreadAll = 0; (s.subs || []).forEach(function (x) { x.unread = 0; x.unreadAll = 0; }); }
        return;
      }
      if (!uf.spec.g || uf.spec.c) return;   // 県・分類だけの既読は数が分からないので、届くまで待つ
      (s.subs || []).forEach(function (x) {
        if (x.g !== uf.spec.g || (x.latestAll || 0) > uf.upto) return;
        s.unread = Math.max(0, s.unread - x.unread); s.unreadAll = Math.max(0, s.unreadAll - x.unreadAll);
        x.unread = 0; x.unreadAll = 0;
      });
    });
  });
  if (d.version) $('appVer').textContent = '画面 ' + RSS_WEB_VERSION + '／サーバー ' + d.version;
}
// 地方の行を畳んだサイト（端末ごとに覚える）
var subClosed = (function () { try { return JSON.parse(localStorage.getItem('rssSubClosed') || '{}'); } catch (e) { return {}; } })();
function subCnt(x) { return S.filterOn ? x.unread : (x.unreadAll || 0); }
function renderSites() {
  var box = $('sBody'), total = 0, folder = null;
  box.textContent = '';
  var ul = el('ul', 'list');
  S.sites.forEach(function (s) {
    total += cnt(s);
    if (s.folder !== folder) { folder = s.folder; if (folder) ul.appendChild(el('li', 'folder', folder)); }
    var open = S.key === s.key && S.view !== 'sites';
    var li = el('li', 'site' + (cnt(s) ? '' : ' zero') + (open && !S.sub.g ? ' sel' : ''));
    var name = el('span', 'name', siteName(s));
    name.title = s.title;
    if (s.err) { name.appendChild(document.createElement('br')); name.appendChild(el('span', 'err', '⚠ ' + s.err)); }
    var ov = overRecent(s);
    if (ov.length) {
      name.appendChild(document.createElement('br'));
      var w = el('span', 'err', '⚠ 取りこぼし 24時間で' + ov.length + '回（最後 ' + fmtTime(ov[ov.length - 1][0]) + '）');
      w.title = 'フィードに載る件数より多く出て、取る前に押し出された記事があります。くわしくは設定の「自動の取得」';
      name.appendChild(w);
    }
    li.appendChild(name);
    // 地方の行（Yahoo 地域）：未読のある地方だけ。▾／▸ で畳む
    var subs = isPref(s) ? (s.subs || []).filter(function (x) { return subCnt(x) > 0 || (open && S.sub.g === x.g); }) : [];
    if (subs.length) {
      var tg = el('button', 'tog', subClosed[s.key] ? '▸' : '▾');
      tg.title = subClosed[s.key] ? '地方ごとの行を出す' : '地方ごとの行を畳む';
      tg.onclick = function (e) {
        e.stopPropagation();
        if (subClosed[s.key]) delete subClosed[s.key]; else subClosed[s.key] = 1;
        try { localStorage.setItem('rssSubClosed', JSON.stringify(subClosed)); } catch (x) {}
        keepY('sites', renderSites);
      };
      li.appendChild(tg);
    }
    li.appendChild(el('span', 'count', String(cnt(s))));
    li.onclick = function () { go({ v: 'list', k: s.key }, wide() && S.view !== 'sites'); };   // 3列で別のサイトへ移るときは履歴を積まない（Esc でサイト一覧へ）
    ul.appendChild(li);
    if (subClosed[s.key]) return;
    subs.forEach(function (x) {
      var c = el('li', 'site subsite' + (subCnt(x) ? '' : ' zero') + (open && S.sub.g === x.g ? ' sel' : ''));
      c.appendChild(el('span', 'name', x.g));
      c.appendChild(el('span', 'count', String(subCnt(x))));
      c.onclick = function () { go({ v: 'list', k: s.key, g: x.g }, wide() && S.view !== 'sites'); };
      ul.appendChild(c);
    });
  });
  if (S.stopped) {
    var stop = el('p', 'stopwarn', '⚠ 自動の取得が ' + fmtTime(S.fetchedAt) + ' から止まっています。Apps Script の1日の上限（90分）を' +
      '超えたかもしれません。「更新」で手で取れます。直し方は 日々の運用一覧.txt の「RSSリーダーの自動の取得が止まったとき」。');
    box.appendChild(stop);
  }
  box.appendChild(ul);
  $('sTotal').textContent = total ? '未読 ' + total : '未読なし';
  showFetched();
}
function showFetched() {
  var f = $('sFetched');
  if (!f) return;
  f.textContent = busyN > 0 ? '更新中…' : S.fetchedAt ? fmtTime(S.fetchedAt) + ' 取得' : '';
  f.classList.toggle('stopped', !!S.stopped && !busyN);
  f.classList.toggle('updating', busyN > 0);
}
function note(text, spin) {   // 本文の欄の知らせ（取得中は回る印）
  $('dNote').textContent = text;
  $('dNote').classList.toggle('spin', !!spin);
}
$('bRefresh').onclick = function () {
  var b = this; b.disabled = true; b.textContent = '取得中…';
  call('rss_api_refresh', [], function (d) {
    b.disabled = false; b.textContent = '更新';
    setSites(d); renderSites(); toast('新しい記事 ' + (d.added || 0) + ' 件');
  }, function () { b.disabled = false; b.textContent = '更新'; });
};

// ---------- 記事一覧 ----------
// 記事は手元に持つ（S.cache：サイト → {items, loadedAt, pending}）。ブラウザ（localStorage）にも保存し、次に開いたときは
// 保存した分からすぐ出す。起動時に裏で全サイト分を1回で読んで入れ替え（loadAll）、開いているサイトは新しい記事をお知らせにする。
// サイトを開くとき、サーバーに新しい記事・別の端末での既読があるときだけ、裏でそのサイトを取り直す（revalidate）。
var STORE_KEY = 'rssCache1';
function newest(s) { return s ? Math.max(s.latest || 0, s.latestAll || 0) : 0; }
function cacheSet(key, items) { S.cache[key] = { items: items, loadedAt: newest(site(key)), pending: null }; saveCache(); }

/** ブラウザへの保存（まとめて0.5秒後）。入りきらなければ、要約を短くして未読だけにしてもう一度。 */
function saveCache() {
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(function () {
    var full = {}, slim = {};
    Object.keys(S.cache).forEach(function (k) {
      var c = S.cache[k];
      full[k] = { items: c.items, loadedAt: c.loadedAt };
      slim[k] = { loadedAt: 0, items: c.items.filter(function (it) { return !it.r; }).map(function (it) {
        return { id: it.id, t: it.t, l: it.l, d: it.d, s: String(it.s || '').slice(0, 150), r: it.r, a: it.a };
      }) };
    });
    var sites = { feeds: S.sites, fetchedAt: S.fetchedAt, filters: S.filters, filterGroups: S.groups, providers: S.providers };
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ savedAt: Date.now(), sites: sites, cache: full, syncAt: S.syncAt, fullAt: S.fullAt })); return; } catch (e) {}
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ savedAt: Date.now(), sites: sites, cache: slim })); return; } catch (e) {}
    try { localStorage.removeItem(STORE_KEY); } catch (e) {}
  }, 500);
}
/** 同じ id の記事を1つにする（前の不具合で保存に重なって残った分を、起動したときに消す）。 */
function uniqById(list) {
  var seen = {};
  return (list || []).filter(function (it) { if (seen[it.id]) return false; seen[it.id] = true; return true; });
}
function restoreCache() {
  try {
    var d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!d || !d.cache) return;
    if (d.sites) setSites(d.sites);
    S.syncAt = d.syncAt || 0; S.fullAt = d.fullAt || 0;   // 要約を削った保存（slim）には無い → 起動時に全件
    S.sites.forEach(function (s) {
      var c = d.cache[s.key];
      if (c && c.items) S.cache[s.key] = { items: uniqById(c.items), loadedAt: c.loadedAt || 0, pending: null };
    });
  } catch (e) {}
}

// 送った既読（id → {at, done}）と「既読→次」（サイト → [{upto, at, done, spec}]。spec は地方・チップで絞っていたときの
// {g, c}）。届く前と、届いてから5分は、取り直した中身より手元を優先する（既読を送る前に読み始めた全件読み・取り直しの応答が、
// 届いた後に来ても既読が戻らないように）。
var unsent = {}, unsentFeed = {}, MARK_HOLD = 5 * 60 * 1000;
function markRead(ids, feed, upto, spec) {
  if (!ids.length && !feed) return;
  var now = Date.now(), e = { at: now, done: 0 }, fe = null;
  ids.forEach(function (id) { unsent[id] = e; });
  markTwins(ids, e);
  if (feed) { fe = { upto: upto, at: now, done: 0, spec: spec || null }; (unsentFeed[feed] = unsentFeed[feed] || []).push(fe); }
  call('rss_api_mark', feed ? [ids, true, feed, upto, spec || null] : [ids, true], function () {
    var t = Date.now(); e.done = t; if (fe) fe.done = t;
  });
  saveCache();
}
/** 別のサイトの同じ記事（同じリンク、または題名が同じで発行が2日以内）も手元ですぐ既読にする。サーバー（store.js の rss_mark_・
 *  rss_twins_）も同じ条件で既読にするが、画面は次に取り直すまで未読のままだった（NHK 政治と経済。2026/12/08 ユーザー指摘）。 */
var TWIN_DAYS = 2 * 24 * 3600 * 1000;
function markTwins(ids, e) {
  var want = {}, links = {}, keys = {};
  ids.forEach(function (id) { want[id] = true; });
  S.sites.forEach(function (s) {
    var c = S.cache[s.key];
    if (c) c.items.forEach(function (it) {
      if (!want[it.id]) return;
      if (it.l) links[it.l] = true;
      var k = rssTwinKey(it.t, s.sub);
      if (k) (keys[k] = keys[k] || []).push({ feed: s.key, d: it.d || 0 });
    });
  });
  S.sites.forEach(function (s) {
    var c = S.cache[s.key];
    if (!c) return;
    c.items.concat(c.pending || []).forEach(function (it) {
      if (it.r || want[it.id]) return;
      var hit = it.l && links[it.l];
      if (!hit) {
        var h = keys[rssTwinKey(it.t, s.sub)];
        hit = h && h.some(function (x) { return x.feed !== s.key && Math.abs(x.d - (it.d || 0)) <= TWIN_DAYS; });
      }
      if (!hit) return;
      it.r = e.at; unsent[it.id] = e;
      if (c.pending && c.items.indexOf(it) < 0) return;   // お知らせ（pending）だけにある記事は数に入っていない
      // サイト一覧の数を減らす（地方の行も）
      var m = mutedBy(it.t, s);
      s.unreadAll = Math.max(0, (s.unreadAll || 0) - 1); if (!m) s.unread = Math.max(0, (s.unread || 0) - 1);
      if (s.subs && isPref(s)) s.subs.forEach(function (x) {
        if (x.g !== subOf(it, s).g) return;
        x.unreadAll = Math.max(0, x.unreadAll - 1); if (!m) x.unread = Math.max(0, x.unread - 1);
      });
    });
  });
}
function pruneUnsent() {
  var now = Date.now(), old = function (e) { return e.done && now - e.done > MARK_HOLD; };
  Object.keys(unsent).forEach(function (id) { if (old(unsent[id])) delete unsent[id]; });
  Object.keys(unsentFeed).forEach(function (k) {
    unsentFeed[k] = unsentFeed[k].filter(function (e) { return !old(e); });
    if (!unsentFeed[k].length) delete unsentFeed[k];
  });
}
/** 手元で既読にした分を、サーバーから来た記事に重ねる。 */
function localReads(key, list) {
  pruneUnsent();
  var ufs = unsentFeed[key] || [], s = site(key);
  list.forEach(function (f) {
    if (f.r) return;
    if (unsent[f.id]) { f.r = unsent[f.id].at; return; }
    for (var i = 0; i < ufs.length; i++) {
      var uf = ufs[i];
      if ((f.a || 0) <= uf.upto && (!uf.spec || rssSubMatch(subOf(f, s), uf.spec))) { f.r = uf.at; return; }
    }
  });
  return list;
}

/** 取り直した記事を手元に入れる。既読・未読はサーバーに合わせる（まだ送っていない既読だけは手元のまま）。
    開いている一覧（open=true）は並びを変えず、新しい記事があればお知らせ（pending）にする。 */
/** 新しい未読の記事のうち、今開いている一覧の表示（地方・チップ・フィルター）に出るものがあるか。お知らせ（「新しい記事があります」）は
 *  これがあるときだけ出す（前はどれか1つでも未読ならお知らせにしたので、ほかの地方の記事でも出て、押しても数が変わらなかった。
 *  2026/12/10 ユーザー指摘）。 */
function shownNew(key, list) {
  var f = site(key);
  return (list || []).some(function (it) { return !it.r && inView(it, f) && (!S.filterOn || !mutedBy(it.t, f)); });
}
/** 並び（取り込んだ時刻の新しい順）に記事を足す。配列はそのまま（開いている一覧の S.items も同じ配列なので、地方・チップを
 *  切り替えるとすぐ出る）。 */
function addInPlace(items, add) {
  Array.prototype.push.apply(items, add);
  items.sort(function (a, b) { return ((b.a || 0) - (a.a || 0)) || ((b.d || 0) - (a.d || 0)); });
}
function mergeFresh(key, fresh, at, open) {
  var c = S.cache[key];
  localReads(key, fresh);
  if (!c) { cacheSet(key, fresh); return; }
  var byId = {}, newOnes = [];
  c.items.forEach(function (it) { byId[it.id] = it; });
  fresh.forEach(function (f) {
    var o = byId[f.id];
    if (o) { o.r = f.r; if (f.s === undefined) f.s = o.s; }   // 全件では既読の要約を送ってこないので、持っている要約を残す
    else if (!f.r) newOnes.push(f);
  });
  if (!open) { c.items = fresh; c.pending = null; c.loadedAt = at; }
  else if (shownNew(key, newOnes)) c.pending = fresh;
  else {
    // 今の表示に出ない新しい記事（ほかの地方・チップ・フィルターで隠す記事）は、お知らせにせず並びにそっと入れる
    if (newOnes.length) addInPlace(c.items, newOnes);
    c.loadedAt = Math.max(c.loadedAt, at);
  }
  saveCache();
}
function listOpen(key) { return S.key === key && S.view !== 'sites'; }
/** 記事一覧が画面に出ているか（3列では記事・設定を見ている間も出ている）。 */
function listShown() { return S.view === 'list' || (wide() && S.key && S.view !== 'sites' && S.view !== 'token'); }
function rerenderOpen(key) {
  if (!listOpen(key)) return;
  if (listShown()) keepY('list', function () { renderList(); if (S.view === 'detail') markCur(); });
  showBanner(!!S.cache[key].pending);
}
/** 一覧で読んでいる記事に印だけ付ける（スクロールはしない）。 */
function markCur() {
  var row = S.cur && document.querySelector('#lBody .item[data-id="' + S.cur.id + '"]');
  if (row) row.classList.add('cur');
}

var quietAll = function () { S.loadingAll = false; }; quietAll.quiet = true;
function loadAll() {
  S.loadingAll = true;
  call('rss_api_all', [], function (d) {
    S.loadingAll = false;
    S.syncAt = d.now || 0; S.fullAt = Date.now();
    var items = d.items || {};
    delete d.items;
    setSites(d);
    S.sites.forEach(function (s) { mergeFresh(s.key, items[s.key] || [], newest(s), listOpen(s.key)); });
    if (S.view === 'sites' || wide()) keepY('sites', renderSites);
    if (S.view !== 'sites' && S.key && !autoApply(S.key)) rerenderOpen(S.key);
  }, quietAll);
}
function stale(s, c) {
  return newest(s) > c.loadedAt || (s.unreadAll || 0) !== c.items.filter(function (it) { return !it.r; }).length;
}
function useItems(c) {
  S.items = c.items;
  S.shown = {};
  S.items.forEach(function (it) { if (!it.r) S.shown[it.id] = true; });
}
function showBanner(on) {
  $('lBanner').textContent = '新しい記事があります（タップで入れる）';
  $('lBanner').classList.toggle('hidden', !on);
}
function openList(key, g) {
  var s = site(key), c = S.cache[key];
  S.key = key; S.scroll.list = 0;
  S.sub = { g: g && isPref(s) ? g : null }; S.chip = null; S.chipsAll = false;
  $('lTitle').textContent = siteName(s, true); $('lTitle').classList.remove('two');
  $('lSearch').value = '';
  setTools(false);
  showBanner(c && c.pending);
  if (c) {
    useItems(c);
    show('list');
    renderList();
    setPaneY('list', 0);
    if (s && stale(s, c) && !S.loadingAll) revalidate(key, true);   // 先読みの途中なら、それが入れる
    return;
  }
  S.items = [];
  $('lBody').textContent = '';
  $('lBody').appendChild(el('li', 'empty spin', '読み込んでいます（数秒かかります）'));
  show('list');
  call('rss_api_items', [key], function (items) {
    if (!S.cache[key]) cacheSet(key, items);
    if (S.key !== key) return;
    useItems(S.cache[key]);
    renderList();
    setPaneY('list', 0);
  });
}
/** 一覧の一番上にいる（まだスクロールしていない）ときは、新しい記事をお知らせを出さずにそのまま入れる。 */
function autoApply(key) {
  var c = S.cache[key];
  if (!c || !c.pending || S.view !== 'list' || S.key !== key || paneY('list') > 80) return false;
  applyPending();
  return true;
}
/** 裏でサイトを取り直す。既読はそのまま反映（並びは変えない）。新しい記事は、auto（一覧を開いた直後）で一番上にいれば
 *  そのまま入れ、読んでいる途中ならお知らせを出してタップで入れる。 */
function revalidate(key, auto) {
  var at = newest(site(key));
  call('rss_api_items', [key], function (fresh) {
    mergeFresh(key, fresh, at, listOpen(key));
    if (!(auto && autoApply(key))) rerenderOpen(key);
  }, QUIET);
}
/** お知らせのタップ：取り直した記事に入れ替える（手元で既読にしたものは既読のまま）。 */
function applyPending() {
  var key = S.key, c = S.cache[key];
  if (!c || !c.pending) { openList(key); return; }
  var local = {};
  c.items.forEach(function (it) { if (it.r) local[it.id] = it.r; });
  c.pending.forEach(function (f) { if (!f.r && local[f.id]) f.r = local[f.id]; });
  c.items = c.pending; c.pending = null;
  c.loadedAt = newest(site(key));
  saveCache();
  showBanner(false);
  useItems(c);
  renderList();
  setPaneY('list', 0);
  if (wide()) keepY('sites', renderSites);   // PC：左のサイト一覧の数も合わせる
}
/** 表示の切り替え（未読・既読・すべて）と検索に合う記事。非表示のものは数えて返す。 */
function listItems() {
  var q = norm($('lSearch').value.trim()), f = site(S.key), muted = 0, chips = {};
  var list = S.items.filter(function (it) {
    if (!inBase(it, f)) return false;   // 地方から開いたときは、その地方の記事だけ
    if (q) { if ((norm(it.t) + '\n' + norm(it.s)).indexOf(q) < 0) return false; }  // 検索は既読も含める
    else if (S.mode === 'unread') { if (it.r && !S.shown[it.id]) return false; }
    var ck = chipKey(it, f), inChip = !S.chip || ck === S.chip, m = mutedBy(it.t, f);
    if (m && inChip) muted++;
    if (m && S.filterOn) return false;
    if (ck !== null) chips[ck] = (chips[ck] || 0) + 1;   // チップの数（チップで絞る前）
    return inChip;
  });
  return { list: list, muted: muted, chips: chips };
}
function visibleItems() { return listItems().list; }
/** 一覧の上のチップ（提供元・県・カテゴリー）。多いときは上位 CHIP_MAX だけ出し、「＋N」で全部。 */
var CHIP_MAX = 12;
function renderChips(chips) {
  var box = $('lChips'), f = site(S.key), keys = Object.keys(chips);
  box.textContent = '';
  if (S.chip && keys.indexOf(S.chip) < 0) keys.push(S.chip);
  if (!f || !f.sub || (keys.length < 2 && !S.chip)) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  var order = isPref(f) && !S.sub.g ? rssGroupOrder() : null;   // 地方は北から。ほかは多い順
  keys.sort(function (a, b) {
    return order ? order.indexOf(a) - order.indexOf(b) : ((chips[b] || 0) - (chips[a] || 0)) || (a < b ? -1 : a > b ? 1 : 0);
  });
  var shown = S.chipsAll ? keys : keys.slice(0, CHIP_MAX);
  if (S.chip && shown.indexOf(S.chip) < 0) shown.push(S.chip);
  var all = el('button', 'chip sub' + (S.chip ? '' : ' on'), 'すべて');
  all.onclick = function () { setChip(null); };
  box.appendChild(all);
  shown.forEach(function (k) {
    var b = el('button', 'chip sub' + (k === S.chip ? ' on' : ''), k + ' ' + (chips[k] || 0));
    b.onclick = function () { setChip(k === S.chip ? null : k); };
    box.appendChild(b);
  });
  if (keys.length > shown.length || (S.chipsAll && keys.length > CHIP_MAX)) {
    var more = el('button', 'chip sub more', S.chipsAll ? 'たたむ' : '＋' + (keys.length - shown.length));
    more.onclick = function () { S.chipsAll = !S.chipsAll; keepY('list', renderList); };
    box.appendChild(more);
  }
}
/** チップを選ぶ（もう一度押すと外す）。「未読のみ」を押したときと同じく、読んだ記事は消える。 */
function setChip(k) {
  S.chip = k;
  S.shown = {};
  S.items.forEach(function (it) { if (!it.r) S.shown[it.id] = true; });
  renderList();
  setPaneY('list', 0);
}
/** 一覧の題名に出す分類の短い形（スマホで切れないよう、意味の変わらない部分を省く）：末尾の（…）［…］（テレビ朝日系（ANN）→
 *  テレビ朝日系）・「Yahoo!ニュース オリジナル」・ドメインの www. と終わり（.hatenablog.jp・.co.jp・.com など）。全部消えるならそのまま。 */
function shortSub(v) {
  var t = String(v || '');
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(t)) {
    t = t.replace(/^www\./, '').replace(/\.(hatenablog|hatena|hateblo|hatenadiary)(\.[a-z]+)+$/, '')
      .replace(/\.(co|or|ne|ac|go)\.jp$/, '').replace(/\.(com|jp|net|org|dev|io|info|blog|me|app|tech)$/, '');
  } else {
    t = t.replace(/^Yahoo!ニュース\s*オリジナル\s*/, '').replace(/\s*[（(［\[][^（）()［］\[\]]*[）)］\]]\s*$/, '').trim();
  }
  return t || String(v || '');
}
function renderList() {
  var s = site(S.key), box = $('lBody'), r = listItems(), f = s;
  var unread = unreadCount(), anyUnread = S.items.some(function (it) { return !it.r && inView(it, f); });
  if (s) {
    syncCounts(s);
    // スマホで「…」に切れてどこを見ているか分からないので（2026/12/08 ユーザー指示）：地方・チップで絞っているときは2行にする。
    // 上の小さい行にサイト名（とチップを選んだときの地方）、下の大きい行に一番細かい分類と件数。長いときは分類の後ろを縮め、件数は切らない
    var h = $('lTitle'), cnt = '（' + unread + '）', sub = S.chip || S.sub.g;
    h.textContent = '';
    h.classList.toggle('two', !!sub);
    if (sub) {
      h.appendChild(el('span', 'tt', siteName(s, true) + (S.sub.g && S.chip ? '｜' + S.sub.g : '')));
      var m = el('span', 'tm');
      var sn = shortSub(sub), tn = el('span', 'tn', sn);
      if (sn.length > 9) tn.classList.add('long');   // 長い名前は字を小さく
      m.appendChild(tn);
      m.appendChild(el('span', 'tc', cnt));
      h.appendChild(m);
    } else {
      h.appendChild(el('span', 'tn', siteName(s, true)));
      h.appendChild(el('span', 'tc', cnt));
    }
    h.title = s.title + (S.sub.g ? '｜' + S.sub.g : '') + (S.chip ? '｜' + S.chip : '') + cnt;
  }
  renderChips(r.chips);
  var seg = $('lMode').children;
  for (var i = 0; i < seg.length; i++) seg[i].classList.toggle('on', seg[i].getAttribute('data-m') === S.mode);
  var chip = $('lMuted');
  chip.classList.toggle('off', !S.filterOn);
  chip.textContent = S.filterOn ? 'フィルター ON' + (r.muted ? '（非表示 ' + r.muted + '）' : '')
                                : 'フィルター OFF' + (r.muted ? '（該当 ' + r.muted + '）' : '');
  toolsMark();
  box.textContent = '';
  if (!r.list.length) box.appendChild(el('li', 'empty', $('lSearch').value ? '見つかりません'
    : S.mode === 'all' ? '記事はありません' : '未読はありません'));
  r.list.forEach(function (it) {
    var m = mutedBy(it.t, f);
    var li = el('li', 'item' + (it.r ? ' read' : '') + (m ? ' muted' : ''));
    var t = el('div', 't', rssTitle(it.t, f && f.sub) || '（題名なし）');
    t.appendChild(el('span', 'd', fmtTime(it.d)));
    if (m) { var mw = el('span', 'mw', '非表示：' + m.w); if (m.g) mw.title = 'グループ：' + m.g; t.appendChild(mw); }
    li.appendChild(t);
    if (it.s) li.appendChild(el('div', 'm', it.s));
    li.setAttribute('data-id', it.id);
    // PC：パネルで開いている記事の行をもう一度押すと閉じる。記事から別の記事へは履歴を積まない（Esc で一覧へ）
    li.onclick = function () {
      if (wide() && S.view === 'detail' && S.cur === it) back();
      else go({ v: 'detail', k: S.key, id: it.id }, S.view === 'detail');
    };
    box.appendChild(li);
  });
  $('lFoot').classList.toggle('hidden', !anyUnread);
}
$('lSearch').oninput = renderList;
// 一覧の上の検索・表示の切り替え・フィルターは普段使わないので畳んでおき、「⋯」で下にせり出す（2026/12/05 ユーザー指示）
function setTools(open) {
  $('lTools').classList.toggle('open', open);
  $('bTools').setAttribute('aria-expanded', open ? 'true' : 'false');
  toolsMark();
}
/** 畳んでいても、検索中・「すべて」・フィルター OFF のときは「⋯」に印を付ける（ふだんと違う表示になっていると分かるように）。 */
function toolsMark() {
  var odd = !!$('lSearch').value.trim() || S.mode === 'all' || !S.filterOn;
  $('bTools').classList.toggle('dot', odd && !$('lTools').classList.contains('open'));
}
$('bTools').onclick = function () { setTools(!$('lTools').classList.contains('open')); };
$('lMode').onclick = function (e) {
  var m = e.target.getAttribute && e.target.getAttribute('data-m');
  if (!m) return;
  S.mode = m;
  try { localStorage.setItem('rssMode', m); } catch (x) {}
  // 押したときに数え直す：この一覧で読んだ記事も「未読のみ」で消える（記事から戻ったときは位置がずれないよう残す）
  S.shown = {};
  S.items.forEach(function (it) { if (!it.r) S.shown[it.id] = true; });
  renderList();
  setPaneY('list', 0);
};
$('lMuted').onclick = function () {
  S.filterOn = !S.filterOn;
  try { localStorage.setItem('rssFilter', S.filterOn ? 'on' : 'off'); } catch (x) {}
  renderList();
};
$('bFilter').onclick = function () { go({ v: 'settings', k: S.key }); };
$('bListBack').onclick = back;
$('bAllRead').onclick = $('bAllRead2').onclick = allReadNext;
$('lBanner').onclick = applyPending;

/** チップごとの未読の数（今の地方の中。フィルター ON なら隠す記事を除く）。 */
function chipUnread(f) {
  var n = {};
  S.items.forEach(function (it) {
    if (it.r || !inBase(it, f) || (S.filterOn && mutedBy(it.t, f))) return;
    var k = chipKey(it, f);
    if (k !== null) n[k] = (n[k] || 0) + 1;
  });
  return n;
}
/** 「既読→次」で回る順の行：サイト。地方の行を出すサイト（Yahoo 地域）は地方ごと。 */
function navRows() {
  var rows = [];
  S.sites.forEach(function (s) {
    if (!isPref(s) || !s.subs) { rows.push({ s: s, g: null }); return; }
    var by = {};
    s.subs.forEach(function (x) { by[x.g] = x; });
    rssGroupOrder().forEach(function (g) { rows.push({ s: s, g: g, x: by[g] || { unread: 0, unreadAll: 0 } }); });
  });
  return rows;
}
/** 一覧（地方・チップで絞っていればその分だけ）の未読を全部既読にして次へ。チップで絞っていれば未読のある次のチップ、
 *  無ければ未読のある次のサイト（Yahoo 地域は次の地方）。どこにも無ければサイト一覧へ。 */
function allReadNext() {
  var f = site(S.key), spec = viewSpec(f), now = Date.now(), c = S.cache[S.key];
  var before = S.chip ? chipUnread(f) : null;
  var ids = [];
  S.items.forEach(function (it) { if (!it.r && inView(it, f)) { ids.push(it.id); it.r = now; } });
  // サイト一覧の数に入っていた記事（S.fetchedAt までに取り込んだ分）は、まだ受け取っていなくてもサーバーで既読にする
  // （絞っていれば、その地方・分類の分だけ）
  markRead(ids, S.key, S.fetchedAt, spec);
  if (c && c.pending) localReads(S.key, c.pending);
  if (f) { syncCounts(f); if (!spec) { f.unread = 0; f.unreadAll = 0; } }
  if (S.chip) {
    // 次のチップ：前の並び（多い順・地方は北から）で今のチップの後ろ、無ければ前から
    var after = chipUnread(f), keys = Object.keys(before), order = isPref(f) && !S.sub.g ? rssGroupOrder() : null;
    keys.sort(function (a, b) { return order ? order.indexOf(a) - order.indexOf(b) : (before[b] - before[a]) || (a < b ? -1 : a > b ? 1 : 0); });
    var at = keys.indexOf(S.chip), nextChip = null;
    for (var k = 1; k <= keys.length; k++) {
      var key = keys[(at + k) % keys.length];
      if (key !== S.chip && after[key]) { nextChip = key; break; }
    }
    if (nextChip) { setChip(nextChip); return; }
  }
  var rows = navRows(), cur = -1;
  var here = function (r) { return r.s.key === S.key && (!S.sub.g || r.g === S.sub.g); };
  rows.forEach(function (r, i) { if (here(r)) cur = i; });
  for (var j = 1; j <= rows.length; j++) {
    var r = rows[(cur + j) % rows.length];
    if (here(r)) continue;
    if (r.g ? subCnt(r.x) > 0 : cnt(r.s) > 0) { go(r.g ? { v: 'list', k: r.s.key, g: r.g } : { v: 'list', k: r.s.key }, true); return; }
  }
  toast('未読はもうありません'); go({ v: 'sites' }, true);
}

// ---------- 記事 ----------
function openDetail(id) {
  var it = null;
  S.items.forEach(function (x) { if (x.id === id) it = x; });
  if (!it) { go(S.sub.g ? { v: 'list', k: S.key, g: S.sub.g } : { v: 'list', k: S.key }, true); return; }
  S.cur = it;
  var s = site(S.key);
  $('dSite').textContent = siteName(s, true);
  $('dTitle').textContent = rssTitle(it.t, s && s.sub) || '（題名なし）';
  $('dTitle').href = it.l; $('dOpen').href = it.l;
  $('dMeta').textContent = fmtTime(it.d);
  var body = $('dBody'); body.textContent = '';
  String(it.s || '').split('\n').forEach(function (p) { if (p.trim()) body.appendChild(el('p', '', p)); });
  note('');
  if (!it.r) { it.r = Date.now(); markRead([it.id]); }
  show('detail');
  // 3列：中の一覧の既読・未読の数を描き直し、読んでいる記事に印を付けて見える位置へ（左の数は route が描き直す）
  if (wide()) { keepY('list', renderList); showCur(); }
  loadBody(it, s);
}
/** 記事のページを取って本文を取り出す。S.pages（URL → {html, chars, next} か null）に覚える。first は記事の1ページ目の URL。 */
function fetchPage(url, first, done) {
  if (S.pages[url] !== undefined) { done(S.pages[url]); return; }
  call('rss_api_page', [url], function (r) {
    var pg = null;
    if (r && r.html) {
      try {
        var e = rssExtract(r.html, r.url || url, document, first, r.next);
        if (e) pg = { html: e.node.innerHTML, chars: e.chars, next: e.next };
      } catch (x) {}
    }
    S.pages[url] = pg;
    done(pg, r && r.err);
  }, function (msg) { done(null, msg || 'エラー'); });
}
function loadBody(it, s) {
  S.more = null; renderMore();
  if (!it.l || (s && s.noFetch)) { note(s && s.noFetch ? 'このサイトは本文を取りに行きません（RSS の要約）' : ''); return; }
  var cached = S.pages[it.l] !== undefined;
  if (!cached) note('本文を取得しています（数秒かかります。下は RSS の要約）', true);
  fetchPage(it.l, it.l, function (pg, err) {
    if (S.cur !== it) return;
    if (err && !pg && !cached) { note('本文を取れませんでした（RSS の要約）'); return; }
    // 要約より短く取れたときは要約のまま（取り出しの失敗とみなす）
    putBody(it, pg && pg.chars > String(it.s || '').replace(/\s+/g, '').length ? pg : null, err);
  });
}
function putBody(it, pg, err) {
  if (pg) { $('dBody').innerHTML = pg.html; note(''); if (pg.next) startMore(it, pg); }
  else note('本文を取り出せませんでした（RSS の要約）' + (err ? '：' + err : ''));
}

// ---------- 複数ページの記事 ----------
// 次のページは1つ先だけを裏で取っておき（全部を一度に取ると待たせる）、本文の終わりまで読んだら（下の「続き」が見えたら・
// 押したら）区切りを付けて足し、その次を取りに行く。10ページまで。
// 本文が取れないページ（300字未満：クッキーの案内・著者紹介など、または前のページと同じ）は足さず、「続きはサイトで」にする。
var MORE_MAX = 10, MORE_MIN_CHARS = 300;
function plainText(html) { var d = document.createElement('div'); d.innerHTML = html; return d.textContent.replace(/\s+/g, ''); }
function startMore(it, pg) {
  S.more = { it: it, first: it.l, n: 1, seen: {}, next: pg.next, ready: null, busy: false, want: false, failed: '', site: '',
             firstHtml: pg.html, texts: [plainText(pg.html)] };
  S.more.seen[it.l] = true;
  renderMore();
  prefetchMore();
}
function prefetchMore() {
  var m = S.more;
  if (!m || !m.next || m.busy || m.ready) return;
  if (m.n >= MORE_MAX || m.seen[m.next]) { m.next = ''; renderMore(); return; }
  var url = m.next;
  m.busy = true; m.failed = '';
  fetchPage(url, m.first, function (pg, err) {
    if (S.more !== m) return;   // 別の記事を開いた
    m.busy = false;
    if (!pg) { m.failed = err || '本文を取り出せませんでした'; delete S.pages[url]; renderMore(); return; }
    var t = plainText(pg.html);
    if (pg.chars < MORE_MIN_CHARS || m.texts.indexOf(t) >= 0) { m.next = ''; m.site = url; renderMore(); return; }
    m.ready = { url: url, pg: pg, text: t };
    if (m.want) appendMore(); else renderMore();
  });
}
function appendMore() {
  var m = S.more;
  if (!m) return;
  if (!m.ready) { m.want = true; if (!m.busy && m.failed) { prefetchMore(); } renderMore(); return; }
  var r = m.ready;
  m.ready = null; m.want = false; m.n++; m.seen[r.url] = true;
  $('dBody').appendChild(el('div', 'pagesep', '― ' + m.n + 'ページ目 ―'));
  var box = document.createElement('div');
  box.innerHTML = r.pg.html;
  // 2ページ目以降の頭に1ページ目と同じもの（題名・日付・書き手など）があれば削る
  var p1 = document.createElement('div'), k = 0;
  p1.innerHTML = m.firstHtml;
  var same = function (a, b) { return a.textContent.replace(/\s+/g, '') === b.textContent.replace(/\s+/g, ''); };
  while (box.firstElementChild && p1.children[k] && same(box.firstElementChild, p1.children[k])) { box.removeChild(box.firstElementChild); k++; }
  m.texts.push(r.text);
  $('dBody').appendChild(box);
  m.next = r.pg.next && !m.seen[r.pg.next] ? r.pg.next : '';
  renderMore();
  prefetchMore();
}
function renderMore() {
  var b = $('dMore'), m = S.more;
  if (!m || !(m.next || m.ready || m.site)) { b.classList.add('hidden'); b.textContent = ''; return; }
  b.classList.remove('hidden');
  var p = (m.n + 1) + 'ページ目';
  b.textContent = m.site ? '続きはサイトで（' + p + '）' : m.failed ? p + 'を取れませんでした（押すともう一度）' : m.want ? p + 'を読み込み中…' : '続き（' + p + '）';
}
$('dMore').onclick = function () {
  var m = S.more;
  if (!m) return;
  if (m.site) window.open(m.site, '_blank', 'noopener');
  else if (m.failed && !m.busy) { m.want = true; prefetchMore(); renderMore(); }
  else appendMore();
};
// 「続き」が画面に入ったら（本文の終わりまで読んだら）足す
if (window.IntersectionObserver) {
  new IntersectionObserver(function (es) {
    es.forEach(function (e) { var m = S.more; if (e.isIntersecting && m && !m.failed && !m.site && S.view === 'detail') appendMore(); });
  }, { rootMargin: '0px 0px 300px 0px' }).observe($('dMore'));
}
$('bDetailBack').onclick = $('dList').onclick = back;
$('dNext').onclick = function () {
  var list = visibleItems(), i = list.indexOf(S.cur);
  var next = list[i + 1];
  if (next) go({ v: 'detail', k: S.key, id: next.id }, true);
  else { toast('この一覧の最後の記事です'); if (!wide()) back(); }
};
/** 前の記事（キーボードの k）。 */
function prevItem() {
  var list = visibleItems(), i = list.indexOf(S.cur);
  if (i > 0) go({ v: 'detail', k: S.key, id: list[i - 1].id }, true);
  else toast('この一覧の最初の記事です');
}
/** 一覧から記事へ（キーボードの j/k）：前に読んだ記事の次（前）、無ければ一番上。 */
function openFromList(step) {
  var list = visibleItems(), i = list.indexOf(S.cur);
  var it = i < 0 ? list[0] : list[i + step];
  if (it) go({ v: 'detail', k: S.key, id: it.id });
}

// ---------- 設定（非表示のキーワード。グループごと） ----------
// グループ＝名前・適用先（全サイト／フォルダ／サイトを複数）・キーワード。シートの1行が1グループ（filter.js）。
// 画面から保存するとグループを全部送り直す（並び・メモはそのまま）。
function scopeLabel(s) {
  if (s === '*') return '全サイト';
  if (s.indexOf('f:') === 0) return 'フォルダ：' + s.slice(2);
  var f = site(s.slice(2));
  return 'サイト：' + (f ? f.title : '（OPML から外したサイト）');
}
function scopeOptions() {
  var opts = [['*', '全サイト']], folders = {};
  S.sites.forEach(function (f) { if (f.folder && !folders[f.folder]) { folders[f.folder] = true; opts.push(['f:' + f.folder, 'フォルダ：' + f.folder]); } });
  S.sites.forEach(function (f) { opts.push(['k:' + f.key, 'サイト：' + f.title]); });
  return opts;
}
/** グループがそのサイトに効くか。 */
function applies(g, f) {
  return !!f && g.s.some(function (s) { return s === '*' || s === 'f:' + f.folder || s === 'k:' + f.key; });
}
/** サーバーがグループを返さないとき（前の版）：適用先ごとに1グループ。 */
function groupsFromRules(rules) {
  var by = {}, out = [];
  (rules || []).forEach(function (r) {
    if (!by[r.s]) { by[r.s] = { n: scopeLabel(r.s), s: [r.s], w: [], m: '' }; out.push(by[r.s]); }
    by[r.s].w.push(r.w);
  });
  return out;
}
var editing = null;   // 開いているグループの番号（新しいグループは -1）
function openSettings(preset) {
  S.preset = preset && site(preset) ? preset : null;
  editing = null; S.newDraft = null;
  $('fWord').value = '';
  fillQuick();
  renderGroups();
  renderProviders();
  renderAuto();
  show('settings');
}
/** 日本時間の日付 yyyy-MM-dd（サーバーの RSS_USAGE の日付と同じ）。 */
function ymdJst(ms) { return new Date(ms + 9 * 3600000).toISOString().slice(0, 10); }
/** 設定の「自動の取得」：止まっていないか・日ごとのトリガーの時間（RSS の分）・取りこぼしの記録（7日分）。 */
function renderAuto() {
  $('aStop').classList.toggle('hidden', !S.stopped);
  var u = S.usage || {}, today = u[ymdJst(Date.now())] || {};
  $('aStop').textContent = !S.stopped ? '' : today.budget
    ? '今日はトリガーの時間が予算（45分）に達したので、自動の取得を止めています（0時に戻ります。「更新」と PC のタブからの取得は使えます）'
    : '⚠ 自動の取得が ' + fmtTime(S.fetchedAt) + ' から止まっています（日々の運用一覧.txt の「RSSリーダーの自動の取得が止まったとき」）';
  var ul = $('aUsage');
  ul.textContent = '';
  Object.keys(u).sort().reverse().slice(0, 7).forEach(function (day) {
    var x = u[day], min = x.ms / 60000;
    var li = el('li', 'usage', day.slice(5).replace('-', '/') + '　' + min.toFixed(1) + '分' +
      '（全サイト ' + (x.full || 0) + '回・Yahoo 地域だけ ' + (x.extra || 0) + '回・何もしない ' + (x.idle || 0) + '回' +
      (x.app || x.appx ? '・PC のタブから ' + (x.app || 0) + '回' + (x.appx ? '（混む時間の追加 ' + x.appx + '回）' : '') : '') + (x.lost ? '・途中で落ちた ' + x.lost + '回' : '') +
      (x.budget ? '・予算で止めた ' + x.budget + '回' : '') + '）' +
      (x.slow && x.slow.length ? '　遅い回：' + x.slow.slice(0, 3).map(function (s) { return s[0] + ' ' + s[2] + '秒'; }).join('・') : '') +
      (min > 45 ? '　⚠ RSS だけで上限の半分を超えています' : ''));
    ul.appendChild(li);
  });
  if (!ul.firstChild) ul.appendChild(el('li', 'usage', '（記録はまだありません）'));
  var lines = [];
  S.sites.forEach(function (s) {
    (s.over || []).forEach(function (x) { lines.push({ at: x[0], t: s.title + '：' + fmtTime(x[0]) + ' に ' + x[1] + '件が全部新しい' }); });
  });
  lines.sort(function (a, b) { return b.at - a.at; });
  $('aOver').textContent = lines.length
    ? '取りこぼし（7日分）：前の取得からの間に、フィードに載る件数より多く出た回です。多いときは混む時間を広げます（仕様書の「取得の間隔」）。\n' +
      lines.map(function (l) { return '・' + l.t; }).join('\n')
    : '取りこぼし：この7日はありません。';
}

// ---------- 設定（地域の提供元 → 都道府県。サーバーの providers シート） ----------
/** 未登録の提供元（手元にある Yahoo 地域の記事から）。県は名前・題名から当てたものを選んでおく。 */
function renderProviders() {
  var prefSites = S.sites.filter(isPref);
  $('pSec').classList.toggle('hidden', !prefSites.length);
  if (!prefSites.length) return;
  var errs = S.providerErrors || [];
  $('pErr').textContent = errs.length ? 'シートで読めなかった行：\n' + errs.join('\n') : '';
  $('pErr').classList.toggle('hidden', !errs.length);
  var unreg = {};
  prefSites.forEach(function (s) {
    var c = S.cache[s.key];
    (c ? c.items : []).forEach(function (it) {
      var sb = subOf(it, s);
      if (!sb || !sb.u || !sb.p) return;
      var u = unreg[sb.p] = unreg[sb.p] || { n: 0, votes: {}, t: it.t };
      u.n++;
      if (RSS_PREFS.indexOf(sb.c) >= 0) u.votes[sb.c] = (u.votes[sb.c] || 0) + 1;   // 名前・要約の住所・題名から当てた県（記事ごと）
    });
  });
  var keys = Object.keys(unreg).sort(function (a, b) { return unreg[b].n - unreg[a].n; });
  $('pInfo').textContent = '登録済み ' + Object.keys(S.providers).length + ' 件／' +
    (keys.length ? '未登録 ' + keys.length + ' 件（手元にある記事から）' : '未登録の提供元はありません');
  var ul = $('pList'), rows = [];
  ul.textContent = '';
  // まとめて登録（2026/12/08 ユーザー指示：1件ずつだと1回の応答が遅い）。チェックした行を1回で送る。
  // 県を当てられた行は最初からチェック。県を選ぶとチェックが付く
  var bulk = el('button', 'primary', '');
  var count = function () {
    var n = rows.filter(function (r) { return r.ck.checked && r.sel.value; }).length;
    bulk.textContent = 'チェックした ' + n + ' 件をまとめて登録';
    bulk.disabled = !n;
  };
  bulk.onclick = function () {
    var set = rows.filter(function (r) { return r.ck.checked && r.sel.value; }).map(function (r) { return { p: r.p, v: r.sel.value }; });
    if (!set.length) { toast('県を選んでチェックしてください'); return; }
    saveProviders(set, set.length + ' 件を登録しました');
  };
  if (keys.length) { var top = el('li', 'provBulk'); top.appendChild(bulk); ul.appendChild(top); }
  keys.forEach(function (p) {
    var u = unreg[p], li = el('li', 'prov');
    u.guess = Object.keys(u.votes).sort(function (a, b) { return u.votes[b] - u.votes[a]; })[0] || '';   // 一番多く当たった県
    var ck = el('input'); ck.type = 'checkbox'; ck.checked = !!u.guess; ck.onchange = count;
    li.appendChild(ck);
    li.appendChild(el('span', 'pn', p));
    li.appendChild(el('span', 'pc', u.n + '件'));
    var sel = el('select');
    [['', '県を選ぶ']].concat(RSS_PREFS.map(function (x) { return [x, x]; }), [[RSS_SUB_NATIONAL, '全国（題名の地名で分ける）'], [RSS_SUB_ABROAD, '海外']])
      .forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; sel.appendChild(op); });
    sel.value = u.guess;
    sel.onchange = function () { ck.checked = !!sel.value; count(); };
    li.appendChild(sel);
    li.appendChild(el('span', 'pt', '例：' + u.t));
    ul.appendChild(li);
    rows.push({ p: p, ck: ck, sel: sel });
  });
  count();
}
function saveProviders(set, msg) {
  var btns = document.querySelectorAll('#pList button');
  for (var k = 0; k < btns.length; k++) btns[k].disabled = true;
  call('rss_api_providers', [set], function (d) {
    setSites(d); renderProviders(); toast(msg);
    if (wide()) keepY('sites', renderSites);
  }, function () { for (var k = 0; k < btns.length; k++) btns[k].disabled = false; });
}
/** 「グループに追加」の選択肢。開いていたサイトに効くグループを先に選んでおく。 */
function fillQuick() {
  var sel = $('fGroup'), f = S.preset && site(S.preset), pick = -1;
  sel.textContent = '';
  S.groups.forEach(function (g, i) {
    var op = el('option', '', g.n + '（' + g.w.length + '）');
    op.value = String(i); sel.appendChild(op);
    if (pick < 0 && applies(g, f)) pick = i;
  });
  var op = el('option', '', '＋ 新しいグループ'); op.value = 'new'; sel.appendChild(op);
  sel.value = pick >= 0 ? String(pick) : S.groups.length ? '0' : 'new';
}
/** キーワードの欄を分ける（、 , ， 改行）。サーバーの rss_splitWords_ と同じ。 */
function splitWords(text) {
  var seen = {}, out = [];
  String(text || '').split(/[,，、\r\n]+/).forEach(function (w) {
    w = w.trim();
    if (!w || w.length > 50 || seen[norm(w)]) return;
    seen[norm(w)] = true; out.push(w);
  });
  return out;
}
function copyGroups() {
  return S.groups.map(function (g) { return { n: g.n, s: g.s.slice(), w: g.w.slice(), m: g.m || '' }; });
}
function newDraft(words) {
  return { n: '', s: S.preset ? ['k:' + S.preset] : ['*'], w: words || [], m: '' };
}
function renderGroups() {
  var ul = $('fList');
  ul.textContent = '';
  $('fErr').textContent = (S.filterErrors || []).length ? 'シートで読めなかった行：\n' + S.filterErrors.join('\n') : '';
  $('fErr').classList.toggle('hidden', !(S.filterErrors || []).length);
  if (!S.groups.length && editing !== -1) ul.appendChild(el('li', 'empty', 'グループはまだありません'));
  S.groups.forEach(function (g, i) { ul.appendChild(groupRow(g, i)); });
  if (editing === -1) {
    var li = el('li', 'group open');
    li.appendChild(el('div', 'gh', '新しいグループ'));
    li.appendChild(groupEditor(S.newDraft, -1));
    ul.appendChild(li);
  }
}
/** グループの行：名前・キーワードの数・適用先。押すと編集の欄を開く（もう一度押すと閉じる）。 */
function groupRow(g, i) {
  var li = el('li', 'group' + (editing === i ? ' open' : ''));
  var head = el('div', 'gh');
  head.appendChild(el('b', '', g.n));
  head.appendChild(el('span', 'gc', g.w.length + '語'));
  head.appendChild(el('div', 'gs', g.s.length ? g.s.map(scopeLabel).join('・') : '適用先なし（効いていません）'));
  if (editing !== i && g.w.length) head.appendChild(el('div', 'gw', g.w.join('、')));
  head.onclick = function () { editing = editing === i ? null : i; S.newDraft = null; renderGroups(); };
  li.appendChild(head);
  if (editing === i) li.appendChild(groupEditor({ n: g.n, s: g.s.slice(), w: g.w.slice(), m: g.m || '' }, i));
  return li;
}
/** 編集の欄：名前・適用先（チップ。× で外す、選んで足す）・キーワード。保存／グループ削除（新しいグループは「やめる」）。 */
function groupEditor(d, i) {
  var box = el('div', 'ge');
  var name = el('input', 'gn'); name.placeholder = 'グループの名前（例：車・お金）'; name.value = d.n; name.maxLength = 40;
  box.appendChild(el('label', '', '名前')); box.appendChild(name);
  box.appendChild(el('label', '', '適用先（複数可）'));
  var chips = el('div', 'chips'), add = el('select', 'gadd');
  box.appendChild(chips); box.appendChild(add);
  function drawScopes() {
    chips.textContent = '';
    if (!d.s.length) chips.appendChild(el('span', 'none', 'まだありません（下から選ぶ）'));
    d.s.forEach(function (s) {
      var c = el('span', 'sc', scopeLabel(s)), x = el('button', 'x', '×');
      x.setAttribute('aria-label', scopeLabel(s) + ' を外す');
      x.onclick = function () { d.s = d.s.filter(function (y) { return y !== s; }); drawScopes(); };
      c.appendChild(x); chips.appendChild(c);
    });
    add.textContent = '';
    var first = el('option', '', '＋ 適用先を足す'); first.value = ''; add.appendChild(first);
    scopeOptions().forEach(function (o) {
      if (d.s.indexOf(o[0]) >= 0) return;
      var op = el('option', '', o[1]); op.value = o[0]; add.appendChild(op);
    });
    add.value = '';
  }
  add.onchange = function () { if (add.value) { d.s.push(add.value); drawScopes(); } };
  drawScopes();
  box.appendChild(el('label', '', 'キーワード（「、」や改行で区切る）'));
  var ta = el('textarea', 'w');
  ta.value = d.w.join('、');
  ta.rows = Math.min(8, Math.max(3, Math.ceil(ta.value.length / 22)));
  box.appendChild(ta);
  var ops = el('div', 'ops');
  var del = el('button', '', i < 0 ? 'やめる' : 'グループ削除'), save = el('button', 'primary', '保存');
  del.onclick = function () {
    if (i < 0) { editing = null; S.newDraft = null; renderGroups(); return; }
    if (!confirm('グループ「' + d.n + '」（' + S.groups[i].w.length + '語）を削除しますか？')) return;
    var gs = copyGroups(); gs.splice(i, 1);
    saveGroups(gs, 'グループ「' + d.n + '」を削除しました');
  };
  save.onclick = function () {
    var words = splitWords(ta.value), n = name.value.trim();
    if (!n) { toast('名前を入れてください'); name.focus(); return; }
    if (!d.s.length) { toast('適用先を1つ以上選んでください'); return; }
    var g = { n: n, s: d.s.slice(), w: words, m: d.m || '' }, gs = copyGroups();
    if (i < 0) gs.push(g); else gs[i] = g;
    saveGroups(gs, 'グループ「' + n + '」を保存しました（' + words.length + '語）');
  };
  ops.appendChild(del); ops.appendChild(save);
  box.appendChild(ops);
  if (i < 0) setTimeout(function () { name.focus(); }, 0);
  return box;
}
function saveGroups(groups, msg) {
  var btns = document.querySelectorAll('#vSettings button');
  for (var k = 0; k < btns.length; k++) btns[k].disabled = true;
  var done = function () { for (var k = 0; k < btns.length; k++) btns[k].disabled = false; };
  call('rss_api_filters', [groups], function (d) {
    done();
    setSites(d);
    editing = null; S.newDraft = null;
    fillQuick(); renderGroups(); toast(msg);
  }, done);
}
/** 「グループに追加」：選んだグループにキーワードを足す（入っているものは足さない）。新しいグループなら編集の欄を開く。 */
$('fAdd').onclick = function () {
  var v = $('fGroup').value, words = splitWords($('fWord').value);
  if (!words.length) { $('fWord').focus(); return; }
  if (v === 'new') {
    S.newDraft = newDraft(words); editing = -1;
    $('fWord').value = '';
    renderGroups();
    return;
  }
  var i = Number(v), g = S.groups[i];
  if (!g) return;
  var add = words.filter(function (w) { return !g.w.some(function (x) { return norm(x) === norm(w); }); });
  if (!add.length) { toast('どれももう入っています'); return; }
  $('fWord').value = '';
  var gs = copyGroups(); gs[i].w = gs[i].w.concat(add);
  saveGroups(gs, '「' + g.n + '」に ' + add.length + '語追加しました' + (add.length < words.length ? '（' + (words.length - add.length) + '語は入っていた）' : ''));
};
$('fWord').onkeydown = function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('fAdd').click(); };   // Ctrl+Enter で追加
$('fNew').onclick = function () { S.newDraft = newDraft(); editing = -1; renderGroups(); };
$('bSettings').onclick = function () { go({ v: 'settings' }); };
$('bSetBack').onclick = back;

// ---------- 開いている間の更新（見ている間は3分ごと・隠れている間も10分ごと・画面に戻ったとき） ----------
// 差分（changes）で取る：前回からの新しい記事と既読の変化だけ。全件（all）は約1.7MB（圧縮後 約600KB。2026/12/09 実測 3〜5秒）なので、
// 前回の全件から6時間たったとき（差分の20秒後に裏で）と、差分で合わなかったサイトが多いときだけ。
var SYNC_MARGIN = 15 * 60 * 1000, FULL_EVERY = 6 * 60 * 60 * 1000;
var quietPoll = function () { S.polling = false; }; quietPoll.quiet = true;
function poll() {
  S.lastPoll = Date.now();
  if (S.loadingAll || (S.polling && Date.now() - S.polling < 3 * 60 * 1000)) return;   // 返ってこない呼び出しで止まったままにしない
  if (!S.syncAt) { loadAll(); return; }
  // 全件の取り直し（6時間ごと）は、久しぶりに開いたときに当たりやすい。全件は差分の約3倍の量（圧縮後 約600KB）で、スマホでは
  // 待たされるので、先に差分で新しい記事を出し、全件は20秒後に裏で取る（2026/12/09 ユーザー：スマホで開くと遅い）
  var fullDue = Date.now() - (S.fullAt || 0) > FULL_EVERY;
  S.polling = Date.now();
  call('rss_api_changes', [S.syncAt - SYNC_MARGIN], function (d) {
    S.polling = false;
    if (S.loadingAll) return;   // 待っている間に全件を読み始めた
    if (fullDue && !S.fullTimer) S.fullTimer = setTimeout(function () { S.fullTimer = null; if (!S.loadingAll) loadAll(); }, 20000);
    var items = d.items || {};
    delete d.items;
    setSites(d);
    if (d.now) S.syncAt = d.now;
    S.sites.forEach(function (s) { mergeDelta(s.key, items[s.key] || [], listOpen(s.key)); });
    // 差分で合わないサイト（別の端末で未読に戻した等）は取り直す。多ければ全件
    var old = S.sites.filter(function (s) { var c = S.cache[s.key]; return c && !c.pending && stale(s, c); });
    if (old.length > 3) loadAll();
    else old.forEach(function (s) { revalidate(s.key, true); });
    var cur = site(S.key);
    if (S.view !== 'sites' && cur) syncCounts(cur);  // 既読の送信が届く前の数を出さない
    if (S.view === 'sites' || wide()) keepY('sites', renderSites);
    if (S.view !== 'sites' && S.key && !autoApply(S.key)) rerenderOpen(S.key);
  }, quietPoll);
}
/** 差分を手元の記事に入れる。既読はそのまま反映。新しい記事は、閉じているサイトはすぐ並びに入れ、開いている一覧は
 *  お知らせ（pending）にする（未読が無ければ黙って入れる）。重なって来た記事は id で1つに。 */
function mergeDelta(key, delta, open) {
  var c = S.cache[key];
  if (!c) return;   // まだ読んでいないサイトは、開いたときに取る
  localReads(key, delta);
  // 持っているかは、並びの記事（items）とお知らせ（pending）の両方で見る。前は pending だけで見ていたので、items にだけ入った記事が
  // 差分のたび（since は15分さかのぼるので同じ記事が何度も来る）に足され、同じ記事が8行並んだ（2026/12/09 ユーザー指摘）
  var inItems = {}, inPending = {}, add = [];
  c.items.forEach(function (it) { inItems[it.id] = it; });
  (c.pending || []).forEach(function (it) { inPending[it.id] = it; });
  delta.forEach(function (f) {
    if (inItems[f.id]) inItems[f.id].r = f.r;
    if (inPending[f.id]) inPending[f.id].r = f.r;
    if (!inItems[f.id] && !inPending[f.id]) { add.push(f); inItems[f.id] = f; }   // delta の中の重なりも1つに
  });
  if (add.length) {
    var sortNew = function (list) { return list.sort(function (a, b) { return ((b.a || 0) - (a.a || 0)) || ((b.d || 0) - (a.d || 0)); }); };
    var unreadAdded = add.filter(function (f) { return !f.r; });
    if (open && shownNew(key, unreadAdded)) c.pending = sortNew(add.concat(c.pending || c.items));
    // 今の表示に出ない新しい記事・既読で来た記事は、お知らせにせず並びにそっと入れる（開いている一覧と同じ配列のまま）
    else if (open && !c.pending) addInPlace(c.items, add);
    else {
      c.items = sortNew(add.concat(c.items));
      if (c.pending) c.pending = sortNew(add.concat(c.pending));
    }
  }
  c.loadedAt = Math.max(c.loadedAt, newest(site(key)));
  saveCache();
}
// 見ている間は3分ごと。隠れている間（別のタブ・最小化）も10分ごとに取っておき、戻ったときに待たせない
// （Web アプリとしての呼び出しなので Apps Script のトリガーの1日90分には入らない。PC がスリープ中は動かない）
setInterval(function () {
  var hidden = document.visibilityState !== 'visible';
  if (Date.now() - S.lastPoll < 60 * 1000) return;   // 取得の後に読んだばかり
  if (!hidden || Date.now() - S.lastPoll >= 10 * 60 * 1000 - 5000) poll();
}, 3 * 60 * 1000);
setInterval(appFetch, 60 * 1000);
// PC のタブはサイトからの取得も受け持つ（2026/12/09〜）：5分ごとに頼み、サーバーが「最後の全サイトの取得から10分たっていれば
// 全サイト、そうでなく混む時間帯なら Yahoo 地域など（RSS_EXTRA_FETCH）だけ」を取る（2026/12/11〜 後者も）。
// Web アプリとしての呼び出しなのでトリガーの1日90分に入らず、PC を開いている間はトリガーの回が何もしなくなる。
// スマホは裏に回ると止まるので頼まない（取得はトリガーに任せる）
var IS_PC = !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent), APP_FETCH_EVERY = 5 * 60 * 1000;
S.lastAppFetch = Date.now() - APP_FETCH_EVERY + 60 * 1000;   // 開いて1分後に1回頼む（取ったばかりならサーバーが断る）
function appFetch() {
  if (!IS_PC || !token() || Date.now() - S.lastAppFetch < APP_FETCH_EVERY - 5000) return false;
  S.lastAppFetch = Date.now();
  // 取れても取れなくても、続けていつもの差分を読む（取った記事もここで入る）
  var after = function (r) { if (!r || r.fetched || Date.now() - S.lastPoll >= 3 * 60 * 1000) poll(); }; after.quiet = true;
  call('rss_api_appfetch', [10], after, after);
  return true;
}
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible' && Date.now() - S.lastPoll > 60 * 1000) poll();
});
document.addEventListener('keydown', function (e) {
  var tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') { if (e.key === 'Escape') e.target.blur(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  var k = e.key;
  if (k === 'Escape' && S.view !== 'sites' && S.view !== 'token') back();
  else if (S.view === 'detail' && (k === 'j' || k === 'ArrowRight')) $('dNext').click();
  else if (S.view === 'detail' && (k === 'k' || k === 'ArrowLeft')) prevItem();
  else if (S.view === 'list' && (k === 'j' || k === 'k')) openFromList(k === 'j' ? 1 : 0);
  else if ((S.view === 'list' || (wide() && S.view === 'detail')) && k === '/') { e.preventDefault(); setTools(true); $('lSearch').focus(); }
  else if (S.view === 'detail' && k === 'v' && S.cur && S.cur.l) window.open(S.cur.l, '_blank', 'noopener');
});

// ---------- token（初めて使う端末） ----------
function askToken(msg) {
  $('tMsg').textContent = msg || '';
  $('tInput').value = '';
  show('token');
}
$('tSave').onclick = function () {
  var t = $('tInput').value.trim();
  if (t.length < 20) { $('tMsg').textContent = 'token が短すぎます'; return; }
  try { localStorage.setItem(TOKEN_KEY, t); } catch (e) {}
  start();
};
function start() {
  if (!token()) { askToken(); return; }
  go({ v: 'sites' }, true);
  if (!S.sites.length) $('sBody').appendChild(el('p', 'empty spin', '読み込んでいます（数秒かかります）'));
  poll();   // 差分を取る（前の全件から6時間たっていれば、20秒後に裏で全件も）
}

// 案内のリンク（…/#token=xxx）から開いたら token を覚えて、アドレスから消す
(function () {
  var m = location.hash.match(/token=([^&]+)/);
  if (m) {
    try { localStorage.setItem(TOKEN_KEY, decodeURIComponent(m[1])); } catch (e) {}
    history.replaceState(null, '', location.pathname + location.search);
  }
})();
if ('serviceWorker' in navigator && !window.RSS_TRANSPORT) navigator.serviceWorker.register('sw.js').catch(function () {});
restoreCache();
start();

