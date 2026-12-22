/**
 * rehype plugin：長文的閱讀節奏。只加結構與 class，不增刪任何文字（唯一例外見 1）。
 *
 * 1. 漏解析的粗體：CommonMark 遇到「**標題。**後面直接接中文字」不會認成粗體，兩個星號會直接露在頁面上。
 *    把文字節點裡成對的 **…** 補成 <strong>（只移除星號本身）。
 * 2. 章節結論句：h2 後面第一段如果整段都是粗體，標成 .sec__answer，版面放大成該節的一句話答案。
 * 3. 章節容器：全篇 ≥3 個 h2、且六成以上有結論句時，每個 h2 到下一個 h2 包成 <section class="sec">，
 *    其餘內容放進 .sec__more。「只看重點」就是把 .sec__more 收起來。
 *    預設一律展開：內容要被精選摘要取用就必須立即可見（見 FaqAccordion.astro 的說明）。
 * 4. 句末來源：整個括號裡只有站外連結的「（[食藥署](…)；[臺北關](…)）」包成 .src，降低干擾。
 * 5. 表格：包一層可左右捲動的 .table-wrap，並把欄名寫進 td 的 data-label，三欄以上在手機改成逐列卡片。
 * 6. 長段落：超過 150 字的段落在句號處斷成約 80–130 字的小段。只換行、不改字；句末的來源跟著前一句走，
 *    括號或引號還沒關上的地方不斷。
 */
const isEl = (n, tag) => n?.type === 'element' && (!tag || n.tagName === tag);
const el = (tagName, className, children, props = {}) => ({
  type: 'element', tagName, properties: { className: [className], ...props }, children,
});
const blank = (n) => n.type === 'text' && !n.value.trim();
export const textOf = (n) => (n.type === 'text' ? n.value : (n.children ?? []).map(textOf).join(''));
const addClass = (n, c) => {
  n.properties ??= {};
  n.properties.className = [...[].concat(n.properties.className ?? []), c];
};

const BOLD = /\*\*([^*\n]{1,120})\*\*/;

function fixBold(node) {
  if (!node.children || isEl(node, 'code') || isEl(node, 'pre')) return;
  node.children = node.children.flatMap((c) => {
    if (c.type !== 'text' || !BOLD.test(c.value)) return [c];
    return c.value.split(/(\*\*[^*\n]{1,120}\*\*)/).filter(Boolean).map((part) => {
      const m = part.match(/^\*\*([^*\n]+)\*\*$/);
      return m
        ? { type: 'element', tagName: 'strong', properties: {}, children: [{ type: 'text', value: m[1] }] }
        : { type: 'text', value: part };
    });
  });
  node.children.forEach(fixBold);
}

const isExtLink = (n) => isEl(n, 'a') && /^https?:/.test(n.properties?.href ?? '');

function wrapSources(node) {
  if (!node.children) return;
  const kids = node.children;
  const out = [];
  for (let i = 0; i < kids.length; i++) {
    const c = kids[i];
    if (c.type === 'text' && c.value.endsWith('（') && isExtLink(kids[i + 1])) {
      let j = i + 1;
      const links = [];
      while (isExtLink(kids[j])) {
        links.push(kids[j]);
        const sep = kids[j + 1];
        if (sep?.type === 'text' && /^[；;、，,\s]+$/.test(sep.value) && isExtLink(kids[j + 2])) {
          links.push(sep);
          j += 2;
        } else break;
      }
      const tail = kids[j + 1];
      if (tail?.type === 'text' && tail.value.startsWith('）')) {
        if (c.value.length > 1) out.push({ ...c, value: c.value.slice(0, -1) });
        out.push(el('span', 'src', [{ type: 'text', value: '（' }, ...links, { type: 'text', value: '）' }]));
        kids[j + 1] = { ...tail, value: tail.value.slice(1) };
        i = j;
        continue;
      }
    }
    if (!(c.type === 'text' && c.value === '')) out.push(c);
  }
  node.children = out;
  // 已包好的 .src 不再往下走：它自己就是「（連結）」，再處理一次會無限套疊
  out.filter((n) => !n.properties?.className?.includes?.('src')).forEach(wrapSources);
}

const len = (nodes) => nodes.map(textOf).join('').replace(/\s/g, '').length;
const count = (s, ch) => s.split(ch).length - 1;
const balanced = (s) => count(s, '（') === count(s, '）') && count(s, '「') === count(s, '」') && count(s, '『') === count(s, '』');
// MDX 裡直接寫的 <a href="#ref-9"> 不是 element 節點，是 mdxJsxTextElement
const refHref = (n) => n.properties?.href ?? n.attributes?.find?.((a) => a.name === 'href')?.value;
const isCite = (n) => n.properties?.className?.includes?.('src') || String(refHref(n) ?? '').startsWith('#ref-');

const MAX = 150;
const MIN_HEAD = 80;
const MIN_TAIL = 45;

function splitParagraph(p) {
  if (len(p.children) <= MAX) return [p];
  const tokens = p.children.flatMap((c) =>
    c.type === 'text'
      ? c.value.split(/(?<=。[」』）]?)(?![」』）])/).filter(Boolean).map((value) => ({ type: 'text', value }))
      : [c],
  );
  const parts = [];
  let cur = [];
  let sentence = ''; // 目前這段到最後一個非來源節點為止的文字
  tokens.forEach((t, i) => {
    const follows = isCite(t) || blank(t);
    if (!follows && /。[」』）]?\s*$/.test(sentence) && balanced(sentence) && len(cur) >= MIN_HEAD && len(tokens.slice(i)) >= MIN_TAIL) {
      parts.push(cur);
      cur = [];
      sentence = '';
    }
    cur.push(t);
    if (!follows) sentence += textOf(t);
  });
  parts.push(cur);
  return parts.map((children) => ({ ...p, properties: { ...p.properties }, children }));
}

function wrapTables(node) {
  if (!node.children) return;
  node.children = node.children.map((c) => {
    if (!isEl(c, 'table')) {
      wrapTables(c);
      return c;
    }
    const rows = [];
    const walk = (n) => (n.children ?? []).forEach((x) => (isEl(x, 'tr') ? rows.push(x) : walk(x)));
    walk(c);
    const heads = (rows[0]?.children ?? []).filter((x) => isEl(x, 'th')).map((x) => textOf(x).trim());
    rows.slice(1).forEach((r) => r.children.filter((x) => isEl(x, 'td')).forEach((td, i) => {
      if (heads[i]) td.properties = { ...td.properties, 'data-label': heads[i] };
    }));
    const wrap = el('div', 'table-wrap', [c]);
    if (heads.length >= 3) addClass(wrap, 'table-wrap--stack');
    return wrap;
  });
}

const isAnswer = (n) => {
  if (!isEl(n, 'p')) return false;
  const kids = n.children.filter((c) => !blank(c));
  return kids.length === 1 && isEl(kids[0], 'strong');
};

function wrapSections(tree) {
  const kids = tree.children;
  const secs = [];
  kids.forEach((n, i) => {
    if (!isEl(n, 'h2')) return;
    let j = i + 1;
    while (j < kids.length && blank(kids[j])) j++;
    const answer = isAnswer(kids[j]) ? j : -1;
    if (answer > 0) addClass(kids[j], 'sec__answer');
    secs.push({ start: i, answer });
  });
  const answered = secs.filter((s) => s.answer > 0).length;
  if (secs.length < 3 || answered / secs.length < 0.6) return;
  const out = kids.slice(0, secs[0].start);
  secs.forEach((s, k) => {
    const end = secs[k + 1]?.start ?? kids.length;
    const bodyStart = (s.answer > 0 ? s.answer : s.start) + 1;
    const head = kids.slice(s.start, bodyStart).filter((n) => !blank(n));
    out.push(el('section', 'sec', [...head, el('div', 'sec__more', kids.slice(bodyStart, end))]));
  });
  tree.children = out;
}

export default function rehypeArticleRhythm() {
  return (tree) => {
    fixBold(tree);
    wrapSources(tree);
    wrapTables(tree);
    tree.children = tree.children.flatMap((n) => (isEl(n, 'p') && !isAnswer(n) ? splitParagraph(n) : [n]));
    wrapSections(tree);
  };
}
