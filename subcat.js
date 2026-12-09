// サブ分類（Yahoo の提供元・Yahoo 地域の都道府県・産経の芸能など）の判定。
// 同じファイルを gas\RSSリーダー\subcat.js（サーバー：サイト一覧の地方ごとの数・「既読→次」）と
// RSSリーダー\web\subcat.js（画面：一覧の絞り込み）に置く。直したら必ず両方へコピーする（中身は同じ）。
// どのサイトをどう分けるか（rule）はサーバーの config.js の RSS_SUBCATS。サーバーがサイト一覧で各サイトに付けて画面へ送る。
// 提供元 → 都道府県のマスターはデータのスプレッドシートの providers シート（サーバーが {正規化した名前: 県} で画面へ送る）。

var RSS_PREFS = ['北海道', '青森', '岩手', '宮城', '秋田', '山形', '福島', '茨城', '栃木', '群馬', '埼玉', '千葉', '東京', '神奈川',
  '新潟', '富山', '石川', '福井', '山梨', '長野', '岐阜', '静岡', '愛知', '三重', '滋賀', '京都', '大阪', '兵庫', '奈良', '和歌山',
  '鳥取', '島根', '岡山', '広島', '山口', '徳島', '香川', '愛媛', '高知', '福岡', '佐賀', '長崎', '熊本', '大分', '宮崎', '鹿児島', '沖縄'];
var RSS_REGIONS = [
  ['北海道', ['北海道']],
  ['東北', ['青森', '岩手', '宮城', '秋田', '山形', '福島']],
  ['関東', ['茨城', '栃木', '群馬', '埼玉', '千葉', '東京', '神奈川']],
  ['中部', ['新潟', '富山', '石川', '福井', '山梨', '長野', '岐阜', '静岡', '愛知']],
  ['近畿', ['三重', '滋賀', '京都', '大阪', '兵庫', '奈良', '和歌山']],
  ['中国', ['鳥取', '島根', '岡山', '広島', '山口']],
  ['四国', ['徳島', '香川', '愛媛', '高知']],
  ['九州', ['福岡', '佐賀', '長崎', '熊本', '大分', '宮崎', '鹿児島']],
  ['沖縄', ['沖縄']]
];
var RSS_REGION_OTHER = '全国・その他';   // マスターで「全国」「海外」の提供元で、題名から県が分からない記事と、未登録の提供元
var RSS_SUB_NATIONAL = '全国', RSS_SUB_ABROAD = '海外', RSS_SUB_UNREG = '未登録';
// 題名から県を当てるとき、県名だけ（「県」等が付かない）でも県とみなすもの。人の名前に多い県名（福島・石川・山口など）は
// 「福島県」「（福島・…）」「=福島」のように書いてあるときだけ。
var RSS_PREF_BARE = ['北海道', '青森', '岩手', '茨城', '栃木', '群馬', '埼玉', '東京', '神奈川', '新潟', '山梨', '岐阜', '静岡', '愛知', '三重',
  '滋賀', '京都', '大阪', '兵庫', '奈良', '和歌山', '鳥取', '徳島', '愛媛', '佐賀', '大分', '鹿児島', '沖縄'];
// 題名によく出る市の名前（県名が書いていないとき）。人の名前に多いもの（松本・金沢・豊田など）は入れない
var RSS_CITIES = { '札幌': '北海道', '函館': '北海道', '旭川': '北海道', '釧路': '北海道', '帯広': '北海道', '小樽': '北海道',
  '仙台': '宮城', '盛岡': '岩手', '郡山': '福島', 'いわき': '福島', '宇都宮': '栃木', '前橋': '群馬', 'さいたま': '埼玉',
  '横浜': '神奈川', '川崎': '神奈川', '相模原': '神奈川', '横須賀': '神奈川', '甲府': '山梨',
  '浜松': '静岡', '名古屋': '愛知', '豊橋': '愛知', '津市': '三重', '四日市': '三重', '堺市': '大阪',
  '神戸': '兵庫', '姫路': '兵庫', '尼崎': '兵庫', '西宮': '兵庫', '米子': '鳥取', '松江': '島根', '出雲': '島根', '倉敷': '岡山',
  '下関': '山口', '北九州': '福岡', '博多': '福岡', '久留米': '福岡', '那覇': '沖縄',
  '浅草': '東京', '新宿': '東京', '池袋': '東京', '吉祥寺': '東京', '八王子': '東京', '鎌倉': '神奈川', '藤沢': '神奈川',
  '川越': '埼玉', '大宮': '埼玉', '浦安': '千葉', '木更津': '千葉', '船橋': '千葉', '松戸': '千葉', '熱海': '静岡',
  '沼津': '静岡', '志摩': '三重', '難波': '大阪', '心斎橋': '大阪', 
  '尾道': '広島', '宗像': '福岡', '佐世保': '長崎', '別府': '大分', '延岡': '宮崎', '名護': '沖縄', '宮古島': '沖縄',
  '道産': '北海道' };   // 道産＝北海道産（道産牛乳）

function rssSubNorm(s) { return String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim(); }

/** Yahoo の題名の最後の半角かっこ＝提供元。中に全角かっこが入ることがある：「…(テレビ朝日系（ANN）)」。 */
function rssProvider(title) {
  var m = /\(([^()]+)\)\s*$/.exec(String(title || ''));
  return m ? m[1].trim() : '';
}

/** 県の名前を短い形に（「沖縄県」「東京都」「大阪府」→ 沖縄・東京・大阪）。県でなければ ''。 */
function rssPrefName(v) {
  var s = String(v || '').normalize('NFKC').trim();
  if (RSS_PREFS.indexOf(s) >= 0) return s;   // 「京都」の「都」は外さない
  s = s.replace(/[都府県]$/, '');
  return RSS_PREFS.indexOf(s) >= 0 ? s : '';
}

function rssRegionOf(pref) {
  for (var i = 0; i < RSS_REGIONS.length; i++) if (RSS_REGIONS[i][1].indexOf(pref) >= 0) return RSS_REGIONS[i][0];
  return RSS_REGION_OTHER;
}

/** 文の中から県を当てる（一番前に出てくるもの）。県名＋「県・府・都」や「（県名・」「=県名」「【県名】」は確か、県名だけは
 *  RSS_PREF_BARE だけ（name＝提供元の名前なら、人の名前ではないので県名だけでもよい：OHK岡山放送）、市の名前は RSS_CITIES と
 *  places.js の市区町村（下）。
 *  「東京都」の「京都」は京都にしない。当たらなければ ''。 */
function rssPrefIn(text, name) { return rssPrefFind(text, name).p; }
/** rssPrefIn と同じで、見つけた位置も返す（{p 県か '', at 位置, head 頭〔かっこを除く〕なら true}）。 */
function rssPrefFind(text, name) {
  var t = String(text || '').normalize('NFKC'), best = '', at = Infinity;
  RSS_PREFS.forEach(function (p) {
    var i = -1;
    while ((i = t.indexOf(p, i + 1)) >= 0) {
      if (i >= at) return;
      if (p === '京都' && t.charAt(i - 1) === '東') continue;
      var after = t.charAt(i + p.length), before = t.charAt(i - 1);
      var sure = name || p === '北海道' || /[県府都・)）=】］\]]/.test(after) || /[(（=・【［\[]/.test(before);
      if (sure || RSS_PREF_BARE.indexOf(p) >= 0) { best = p; at = i; return; }
    }
  });
  Object.keys(RSS_CITIES).forEach(function (c) {
    var i = t.indexOf(c);
    if (i >= 0 && i < at) { best = RSS_CITIES[c]; at = i; }
  });
  // 市区町村（places.js）：「宇部市」「日の出町」のように市町村区まで書いてあればどこでも、「土浦で」「飯田・川路で」のように
  // 名前だけなら題名の頭だけ（人の名前と間違えないよう）。同じ名前が2つ以上の県にあるもの（府中・森町など）は使わない。
  // 2文字の名前（柏市・呉市・津市など。idx.full2）は、前が頭か区切りのときだけ（「【柏市】」「、呉市で」。rssPlaceEdge。
  // 「東村山市」の東村・「観光市場」の光市にしない。2026/12/09 ユーザー指摘：【柏市】【呉市】がその他になっていた）
  var idx = rssPlaceIndex(), u = rssPlaceNorm(t), k, w, h = /^[「『【〈《"'“‘]*/.exec(u)[0].length;
  // 名前の頭が見つけた位置より前なら差し替える（終わりは後ろでもよい：「大津市」の中の「津市」〔RSS_CITIES〕より「大津市」）
  for (var i = 0; i < u.length && i < at + 7; i++) {
    if ('市町村区'.indexOf(u.charAt(i)) < 0) continue;
    for (k = 7; k >= 2; k--) {
      if (i + 1 - k < 0) continue;
      w = u.slice(i + 1 - k, i + 1);
      var hit = k >= 3 ? idx.full[w] : idx.full2[w] && rssPlaceEdge(u, i - 1, i + 1) ? idx.full2[w] : '';
      if (hit && i + 1 - k < at) { best = hit; at = i + 1 - k; break; }
    }
  }
  // 頭のかっこ（「渋谷 スナック横丁」開業へ）は飛ばす。名前のあとは助詞・区切り・「駅」・カタカナ（渋谷ブリッジで・中野駅）
  if (at > h) for (k = 6; k >= 2; k--) {
    w = u.slice(h, h + k);
    if (idx.stem[w] && /^[でにのへ・、 「」』】(（駅ァ-ヺー]/.test(u.charAt(h + k))) { best = idx.stem[w]; at = h; break; }
  }
  return { p: best, at: best ? at : -1, head: !!best && at <= h };
}

/** u の a 文字目が2文字の地名の頭で、b 文字目がその後ろのとき、前が文の頭か区切りで、後ろが漢字でないか
 *  （漢字なら「柏市内」「呉市長」「津市民」「燕市役所」のような続き方だけ）。 */
function rssPlaceEdge(u, a, b) {
  return (a <= 0 || /[\s「『【〈《(（・、。,=\]】」』）)]/.test(u.charAt(a - 1))) &&
    (!/[\u3400-\u9fff々〆]/.test(u.charAt(b)) || /[内長民役議立在営職教消警]/.test(u.charAt(b)));
}

/** 提供元の名前の頭にある市町村名（「苫小牧民報」「江東経済新聞」）→ 県か ''。名前に県名が無いときに使う。
 *  「宮古毎日新聞」（沖縄）が岩手の宮古市になるように外れることがあるので、自動の登録は記事と食い違わないときだけ（providers.js）。 */
function rssNameHead(name) {
  var idx = rssPlaceIndex(), n = rssPlaceNorm(name);
  for (var k = Math.min(7, n.length - 1); k >= 2; k--) {
    var w = n.slice(0, k);
    if (idx.full[w]) return idx.full[w];
    if (idx.stem[w]) return idx.stem[w];
  }
  return '';
}

/** 要約の（ ）の中の住所（「（江東区越中島）」「（大阪市北区梅田1）」「（静岡県…）」）→ 県か ''。一番前のもの。 */
function rssAddrPref(summary) {
  var idx = rssPlaceIndex(), re = /[（(]([^（）()]{2,40})[）)]/g, m;
  var s = rssPlaceNorm(String(summary || '')).replace(/\(/g, '（').replace(/\)/g, '）');
  while ((m = re.exec(s))) {
    var a = m[1], pm = /^(北海道|東京都|京都府|大阪府|.{2,3}県)/.exec(a), p = pm ? rssPrefName(pm[1]) : '';
    if (p) return p;
    for (var k = Math.min(7, a.length); k >= 2; k--) {
      var w = a.slice(0, k);
      if (/[市区町村]$/.test(w) && (k >= 3 ? idx.full[w] : idx.full2[w])) return k >= 3 ? idx.full[w] : idx.full2[w];
    }
  }
  return '';
}

/** 記事そのものから当てた県（{p 県か '', w a 要約の住所・t 題名・s 要約の文}）。題名の頭の地名（「横浜グリーン…」「江東・…」）
 *  → 要約の住所（「（江東区越中島）」。会社の本社のこともあるので頭の地名より後）→ 題名の途中の地名 → 要約の文の地名
 *  （「佐賀県産イチゴ」「同県白石町の」「渋谷の若者」。2026/12/08 ユーザー指示）、の順。提供元の名前は使わない。 */
function rssArticleFind(title, summary) {
  var f = rssPrefFind(String(title || '').replace(/\([^()]*\)\s*$/, '')), a;
  if (f.head) return { p: f.p, w: 't' };
  if ((a = rssAddrPref(summary))) return { p: a, w: 'a' };
  if (f.p) return { p: f.p, w: 't' };
  if ((a = rssPrefIn(summary))) return { p: a, w: 's' };
  return { p: '', w: '' };
}
/** 記事そのものから当てた県か ''（自動の登録の裏付けに使う）。 */
function rssArticlePref(title, summary) { return rssArticleFind(title, summary).p; }

/** 市区町村の名前をそろえる（駒ヶ根／駒ケ根）。 */
function rssPlaceNorm(s) { return String(s || '').normalize('NFKC').replace(/ヶ/g, 'ケ').replace(/ヵ/g, 'カ'); }
/** places.js の一覧 → {full: {宇部市: 山口}, full2: {柏市: 千葉}（2文字の名前）, stem: {宇部: 山口}}（2つ以上の県にある名前は ''）。
 *  初めて使うときに1回作る。 */
var rssPlaceIdx = null;
function rssPlaceIndex() {
  if (rssPlaceIdx) return rssPlaceIdx;
  var full = {}, full2 = {}, stem = {}, src = typeof RSS_PLACES_SRC === 'object' ? RSS_PLACES_SRC : {};
  var put = function (m, key, p) { m[key] = Object.prototype.hasOwnProperty.call(m, key) && m[key] !== p ? '' : p; };
  Object.keys(src).forEach(function (p) {
    src[p].split('、').forEach(function (n) {
      n = rssPlaceNorm(n);
      if (n === '中央区') return;   // 政令市の中央区（大阪・札幌など）と区別できない
      if (n.length >= 3) put(full, n, p);
      // 2文字：港区・北区は政令市の区（名古屋・大阪など。places.js に無い）と、栄町は那覇の栄町と区別できない
      else if (n.length === 2 && ['港区', '北区', '栄町'].indexOf(n) < 0) put(full2, n, p);
      var s = n.replace(/[市町村区]$/, '');
      if (s !== n && s.length >= 2) put(stem, s, p);
    });
  });
  rssPlaceIdx = { full: full, full2: full2, stem: stem };
  return rssPlaceIdx;
}

/** URL の部品。 */
function rssUrlParts(url) {
  var m = /^[a-z]+:\/\/([^\/?#]+)([^?#]*)(\?[^#]*)?/i.exec(String(url || ''));
  if (!m) return { host: '', path: [], query: {} };
  var q = {};
  (m[3] || '').slice(1).split('&').forEach(function (kv) {
    if (!kv) return;
    var p = kv.split('=');
    try { q[decodeURIComponent(p[0])] = decodeURIComponent(p.slice(1).join('=').replace(/\+/g, ' ')); } catch (e) {}
  });
  return { host: m[1].toLowerCase().replace(/:\d+$/, ''), path: m[2].split('/').filter(function (x) { return x; }), query: q };
}

/** 記事のサブ分類。rule はサイトの分け方（config.js の RSS_SUBCATS）、master は {正規化した提供元: 県・全国・海外}、summary は要約。
 *  返すのは {g 上の段（地方。県で分けるサイトだけ）, c 分類（県・提供元・カテゴリー）, p 提供元, u 未登録なら true,
 *  w 県をどこから決めたか（m マスター・n 名前の県名・h 名前の頭の市町村・a 要約の住所・t 題名）} か null。 */
function rssSubOf(title, link, rule, master, summary) {
  if (!rule || !rule.k) return null;
  var k = rule.k, map = rule.map || {}, v;
  if (k === 'provider') return { g: '', c: rssProvider(title) || '（提供元なし）' };
  if (k === 'host') { v = rssUrlParts(link).host.replace(/^www\./, ''); return { g: '', c: map[v] || v || '（不明）' }; }
  if (k === 'query' || k === 'path') {
    var u = rssUrlParts(link);
    v = k === 'query' ? (u.query[rule.p] || '') : (u.path[rule.i] || '');
    return { g: '', c: map[v] || (v ? (map['*'] || v) : (map[''] || 'その他')) };
  }
  if (k === 'suffix') {
    var sm = new RegExp(rule.re).exec(String(title || '').trim());
    v = sm ? sm[1].normalize('NFKC').replace(/\s+/g, ' ').trim() : '';
    return { g: '', c: map[v] || v || rule.none || 'その他' };
  }
  if (k === 'pref') {
    var p = rssProvider(title), sre = rule.subp && rule.subp[p], sm = sre ? new RegExp(sre).exec(String(summary || '')) : null;
    if (sm) p = sm[1].trim();   // みんなの経済新聞は要約の「（江東経済新聞）」を提供元に（2026/12/07 ユーザー指示）
    var m = (master || {})[rssSubNorm(p)] || '', pref = rssPrefName(m), w = pref ? 'm' : '';
    // マスターに無い提供元は名前（県名 → 頭の市町村）から、それでも分からない・全国の提供元は記事（題名の頭の地名 → 要約の住所
    // → 題名の途中の地名）から当てる（2026/12/07 ユーザー指示）
    if (!pref && m !== RSS_SUB_ABROAD) {
      if (!m && (pref = rssPrefIn(p, true))) w = 'n';
      else if (!m && (pref = rssNameHead(p))) w = 'h';
      else { var af = rssArticleFind(title, summary); pref = af.p; w = af.w; }
    }
    if (pref) return { g: rssRegionOf(pref), c: pref, p: p, u: !m, w: w };
    return { g: RSS_REGION_OTHER, c: m === RSS_SUB_ABROAD ? RSS_SUB_ABROAD : m ? RSS_SUB_NATIONAL : RSS_SUB_UNREG, p: p, u: !m, w: '' };
  }
  return null;
}

/** 表示する題名（分け方が strip なら、題名の終わりの分類の部分を消す。沖縄タイムスの「 - 沖縄タイムス紙面掲載記事」など）。 */
function rssTitle(title, rule) {
  var t = String(title || '');
  if (!rule || !rule.strip || !rule.re) return t;
  var s = t.trim().replace(new RegExp(rule.re), '');
  return s || t;
}

/** 別のサイトの同じ記事を見分けるための題名（Yahoo の (提供元)・沖縄タイムスの終わりを除き、NFKC で空白を除く）。
 *  短い題名（「首相動静」など、別の記事でも同じになりやすい）は ''（つながない）。 */
var RSS_TWIN_MIN = 12;
function rssTwinKey(title, rule) {
  var t = String(title || '');
  if (rule && (rule.k === 'provider' || rule.k === 'pref')) t = t.replace(/\([^()]*\)\s*$/, '');
  t = rssTitle(t, rule).normalize('NFKC').replace(/\s+/g, '');
  return t.length >= RSS_TWIN_MIN ? t : '';
}

/** 上の段（地方）の並び。 */
function rssGroupOrder() { return RSS_REGIONS.map(function (r) { return r[0]; }).concat([RSS_REGION_OTHER]); }

/** spec（{g, c} のうち入っているもの）に記事の分類が当てはまるか。 */
function rssSubMatch(sb, spec) {
  if (!spec || (!spec.g && !spec.c)) return true;
  if (!sb) return false;
  return (!spec.g || sb.g === spec.g) && (!spec.c || sb.c === spec.c);
}
