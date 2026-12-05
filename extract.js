// 記事ページの HTML から本文を取り出し、安全なタグだけで組み直す（画面の中で動く。試験は Node＋jsdom でも動く）。
// 取り出し方：サイトごとの決まり（RSS_SITE_SEL）→ 無い・外れたら、文の多い要素を探す。
// 決まりは CSS セレクタを上から試す。先頭が * のものは、当たった要素を全部（ページの順に）集める。

var RSS_SITE_SEL = {
  'gigazine.net': ['#article .cntimage', '.cntimage'],
  'labaq.com': ['*.blogbody > .main, .blogbody > .mainmore', '.blogbody'],
  'news.yahoo.co.jp': ['article#uamods .article_body', 'article#uamods [class*="articleBody"]', 'article#uamods'],
  'www.itmedia.co.jp': ['*.l-block__main > .p-syntax-sentence, .l-block__main > .p-syntax-image, .l-block__main > a, .l-block__main > h2:not(.-h2-top), .l-block__main > h3, .l-block__main > ul:not(.c-article-row-list), .l-block__main > table', '#cmsBody'],
  'pc.watch.impress.co.jp': ['.main-contents'],
  'forest.watch.impress.co.jp': ['.main-contents'],
  'internet.watch.impress.co.jp': ['.main-contents'],
  'japan.zdnet.com': ['.article_body'],
  'japan.cnet.com': ['.article_body'],
  'wired.jp': ['.body__inner-container', '.article-body__content'],
  'www.gizmodo.jp': ['article [class*="articleBody"]', 'article']
};

var RSS_DROP_TAGS = /^(SCRIPT|STYLE|NOSCRIPT|IFRAME|FORM|BUTTON|INPUT|SELECT|TEXTAREA|NAV|ASIDE|FOOTER|HEADER|SVG|OBJECT|EMBED|VIDEO|AUDIO|CANVAS|TEMPLATE|LINK|META|SOURCE)$/;
var RSS_JUNK = /^(ad|ads|adv|advert\w*|banner\w*|pr|sponsor\w*|breadcrumbs?|pager|pagination|paging|tags?|tag-?list|author\w*|byline|snsbtn\w*)$|share|sns|social|related|recommend|ranking|comment|promo|newsletter|subscribe|follow|popular|pickup-?list/i;
var RSS_MAP = { P: 'p', DIV: 'div', SECTION: 'div', ARTICLE: 'div', MAIN: 'div', H1: 'h3', H2: 'h3', H3: 'h3', H4: 'h4', H5: 'h4', H6: 'h4',
  UL: 'ul', OL: 'ol', LI: 'li', DL: 'dl', DT: 'dt', DD: 'dd', BLOCKQUOTE: 'blockquote', PRE: 'pre', CODE: 'code', FIGURE: 'figure', FIGCAPTION: 'figcaption',
  TABLE: 'table', THEAD: 'thead', TBODY: 'tbody', TR: 'tr', TD: 'td', TH: 'th', HR: 'hr', BR: 'br', STRONG: 'strong', B: 'strong', EM: 'em', I: 'em',
  SUP: 'sup', SUB: 'sub', A: 'a', IMG: 'img', CAPTION: 'figcaption' };

function rssIsJunk(el) {
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true;
  var st = el.getAttribute('style') || '';
  if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(st)) return true;
  var names = ((el.getAttribute('class') || '') + ' ' + (el.id || '')).split(/\s+/);
  for (var i = 0; i < names.length; i++) if (names[i] && RSS_JUNK.test(names[i])) return true;
  return false;
}

function rssAbs(u, base) {
  if (!u) return '';
  u = String(u).trim();
  if (/^(data|javascript|about|mailto):/i.test(u)) return '';
  try { var r = new URL(u, base).href; return /^https?:/i.test(r) ? r : ''; } catch (e) { return ''; }
}

function rssImgSrc(img, base) {
  var c = [img.getAttribute('data-src'), img.getAttribute('data-original'), img.getAttribute('data-lazy-src'),
           img.getAttribute('data-lazy'), img.getAttribute('src')];
  var ss = img.getAttribute('data-srcset') || img.getAttribute('srcset');
  if (ss) c.push(ss.split(',')[0].trim().split(/\s+/)[0]);
  for (var i = 0; i < c.length; i++) {
    var u = rssAbs(c[i], base);
    if (u && !/(blank|spacer|1x1|dummy|loading|placeholder)\.(gif|png|svg)/i.test(u)) return u;
  }
  return '';
}

/** 文の量で本文らしい要素を選ぶ。 */
function rssGuess(doc) {
  var scores = new Map();
  var blocks = doc.body.querySelectorAll('p, div, td, li, blockquote, pre, section, article');
  for (var i = 0; i < blocks.length; i++) {
    var b = blocks[i], own = '';
    for (var n = b.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) own += n.nodeValue;
      else if (n.nodeType === 1 && /^(A|SPAN|STRONG|B|EM|I|BR|FONT|SMALL|MARK|U|SUP|SUB)$/.test(n.tagName)) own += n.textContent;
    }
    own = own.replace(/\s+/g, '');
    if (own.length < 25) continue;
    var junk = false;
    for (var a = b; a && a !== doc.body; a = a.parentElement) if (rssIsJunk(a) || RSS_DROP_TAGS.test(a.tagName)) { junk = true; break; }
    if (junk) continue;
    var s = 1 + Math.min(own.length, 1000) / 50 + (own.match(/[、。，．,]/g) || []).length;
    var target = b.tagName === 'P' || b.tagName === 'LI' ? b.parentElement : b;
    if (b.tagName === 'LI' && target) target = target.parentElement || target;
    if (!target) continue;
    scores.set(target, (scores.get(target) || 0) + s);
    if (target.parentElement) scores.set(target.parentElement, (scores.get(target.parentElement) || 0) + s / 3);
  }
  var best = null, bestS = 0;
  scores.forEach(function (s, el) {
    var text = el.textContent.replace(/\s+/g, '').length || 1, link = 0;
    var as = el.querySelectorAll('a');
    for (var i = 0; i < as.length; i++) link += as[i].textContent.replace(/\s+/g, '').length;
    var f = s * (1 - Math.min(link / text, 0.9));
    if (f > bestS) { bestS = f; best = el; }
  });
  return best;
}

/** src の子を、許したタグ・属性だけで dst に組み直す。 */
function rssClean(src, dst, base, doc) {
  for (var n = src.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 3) { dst.appendChild(doc.createTextNode(n.nodeValue)); continue; }
    if (n.nodeType !== 1) continue;
    var tag = n.tagName.toUpperCase();
    if (RSS_DROP_TAGS.test(tag) || rssIsJunk(n)) continue;
    var to = RSS_MAP[tag];
    if (tag === 'IMG') {
      var u = rssImgSrc(n, base);
      if (!u) continue;
      var img = doc.createElement('img');
      img.setAttribute('src', u);
      img.setAttribute('loading', 'lazy');
      img.setAttribute('referrerpolicy', 'no-referrer');
      if (n.getAttribute('alt')) img.setAttribute('alt', n.getAttribute('alt'));
      dst.appendChild(img);
      continue;
    }
    if (!to) { rssClean(n, dst, base, doc); continue; }   // span・font・picture など：中身だけ
    var e = doc.createElement(to);
    if (tag === 'A') {
      var h = rssAbs(n.getAttribute('href'), base);
      if (h) e.setAttribute('href', h); else e = doc.createElement('span');
    }
    if ((tag === 'TD' || tag === 'TH') && n.getAttribute('colspan')) e.setAttribute('colspan', String(parseInt(n.getAttribute('colspan'), 10) || 1));
    dst.appendChild(e);
    if (to !== 'br' && to !== 'hr') rssClean(n, e, base, doc);
  }
}

function rssPrune(root) {
  var all = root.querySelectorAll('*');
  for (var i = all.length - 1; i >= 0; i--) {
    var e = all[i];
    if (/^(IMG|BR|HR|TD|TH)$/.test(e.tagName)) continue;
    if (!e.textContent.trim() && !e.querySelector('img')) e.parentNode.removeChild(e);
  }
}

/**
 * 記事が複数ページに分かれているときの、次のページの URL（無ければ ''）。
 * 候補：サーバーが拾った <link rel="next">（hint）・<a rel="next">・「次へ」「次のページ」などの文字のリンク。
 * 同じ記事の続きだけを選ぶ：同じホストで、1ページ目（first）と同じパスで ? だけ違う（?page=2）か、1ページ目のパス
 * （拡張子を除く）で始まる（news050.html → news050_2.html、/article/123/ → /article/123/2/）。「次の記事」は選ばない。
 */
var RSS_NEXT_TEXT = /^(次へ|次ページ|次のページ|次のページへ|次ページへ|次のページを読む|続きを読む|next|nextpage)[>›»→＞]*$/i;
function rssNextPage(src, url, first, hint) {
  var f;
  try { f = new URL(first || url); } catch (e) { return ''; }
  var stem = f.pathname.replace(/\.[a-z0-9]+$/i, '').replace(/\/$/, '');
  var cands = [];
  if (hint) cands.push(hint);
  var rel = src.querySelectorAll('a[rel~="next"][href], link[rel~="next"][href]');
  for (var i = 0; i < rel.length; i++) cands.push(rel[i].getAttribute('href'));
  var as = src.querySelectorAll('a[href]');
  for (var j = 0; j < as.length; j++) {
    var t = as[j].textContent.replace(/\s+/g, '').replace(/^[<‹«←＜]+|[>›»→＞]+$/g, '');
    if (RSS_NEXT_TEXT.test(t)) cands.push(as[j].getAttribute('href'));
  }
  var here = String(url).replace(/#.*$/, '');
  for (var k = 0; k < cands.length; k++) {
    var u = rssAbs(cands[k], url);
    if (!u) continue;
    var n = new URL(u);
    n.hash = '';
    if (n.href === here || n.href === f.href.replace(/#.*$/, '') || n.hostname !== f.hostname) continue;
    var samePath = n.pathname === f.pathname && n.search !== f.search;
    // 1ページ目のパスの後ろがページ番号だけ（_2.html・-2・/2/・/page/2）。/news/123 → /news/1234（別の記事）は選ばない
    var under = stem.length > 1 && n.pathname.indexOf(stem) === 0 &&
      /^(?:[_\-\/]|\/page\/?|\/p)\d{1,3}(?:\.[a-z0-9]+)?\/?$/i.test(n.pathname.slice(stem.length));
    if (samePath || under) return n.href;
  }
  return '';
}

/**
 * html：ページの HTML、url：そのページの URL、doc：組み立てに使う document（画面では document）。
 * first：記事の1ページ目の URL（2ページ目以降を読むとき）、hint：サーバーが拾った <link rel="next">。
 * 戻り値 {node: 組み直した div, chars: 本文の文字数, how: 'site' | 'guess', next: 次のページの URL か ''} または null。
 */
function rssExtract(html, url, doc, first, hint) {
  doc = doc || document;
  var src = new DOMParser().parseFromString(html, 'text/html');
  var baseEl = src.querySelector('base[href]');
  var base = baseEl ? rssAbs(baseEl.getAttribute('href'), url) || url : url;
  var host = '';
  try { host = new URL(url).hostname; } catch (e) {}
  var pick = null, how = '';
  (RSS_SITE_SEL[host] || []).some(function (sel) {
    var el;
    if (sel[0] === '*') {
      var hits = src.querySelectorAll(sel.slice(1));
      el = src.createElement('div');
      for (var i = 0; i < hits.length; i++) el.appendChild(hits[i].cloneNode(true));
    } else {
      el = src.querySelector(sel);
    }
    if (el && el.textContent.replace(/\s+/g, '').length >= 100) { pick = el; how = 'site'; return true; }
    return false;
  });
  if (!pick) { pick = rssGuess(src); how = 'guess'; }
  if (!pick) return null;
  var out = doc.createElement('div');
  rssClean(pick, out, base, doc);
  rssPrune(out);
  var chars = out.textContent.replace(/\s+/g, '').length;
  var next = '';
  try { next = rssNextPage(src, url, first, hint); } catch (e) {}
  return chars >= 80 ? { node: out, chars: chars, how: how, next: next } : null;
}
