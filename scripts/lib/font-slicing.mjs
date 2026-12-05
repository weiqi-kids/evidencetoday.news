// 字型 unicode-range 切塊的純邏輯（無 fs / 無 subset-font，便於測試）。

// 把文字的唯一碼位排序後，依碼位連續切成「每段約 targetPerSlice 字」的區段。
// 回傳每段 { chars, min, max }：chars 給 subset-font 子集用，min/max 給 unicode-range。
export function partitionCodepoints(text, targetPerSlice = 200) {
  if (targetPerSlice <= 0) throw new RangeError(`targetPerSlice must be > 0, got ${targetPerSlice}`);
  const cps = [...new Set([...text].map((ch) => ch.codePointAt(0)))].sort((a, b) => a - b);
  const slices = [];
  for (let i = 0; i < cps.length; i += targetPerSlice) {
    const group = cps.slice(i, i + targetPerSlice);
    slices.push({
      chars: group.map((c) => String.fromCodePoint(c)).join(''),
      min: group[0],
      max: group[group.length - 1],
    });
  }
  return slices;
}

// 依「全站用字頻率」切塊（2026-12-05 起 subset-fonts 改用這支）。
//
// 為什麼不再照碼位切：中文常用字在 Unicode 裡是散開的，照碼位連續切成 ~200 字一段，
// 一頁三百多個不同的字會落在幾乎每一段——實測 17 段平均每頁要抓 16.6 段，等於整包下載
// （文章頁手機版光字型 1.8MB）。改成「出現在越多頁的字排越前面」再切，常用字集中在前幾段，
// 實測每頁平均只需 9.4 段，字型下載量約少 45%。
// 代價是 unicode-range 從單一區間變成逐字清單，字型 CSS 變長（壓縮後約多 30KB，全站共用可快取）。
//
// counts：Map<字, 出現在幾頁>。同頻率依碼位排序，確保每次建置結果穩定（切片檔名雜湊不亂跳）。
// 回傳每段 { chars, codepoints }：chars 給 subset-font，codepoints 給 unicodeRangeList。
export function partitionByFrequency(counts, targetPerSlice = 200) {
  if (targetPerSlice <= 0) throw new RangeError(`targetPerSlice must be > 0, got ${targetPerSlice}`);
  const uniq = [...counts.entries()]
    .map(([ch, n]) => [ch.codePointAt(0), n])
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([cp]) => cp);
  const slices = [];
  for (let i = 0; i < uniq.length; i += targetPerSlice) {
    const group = uniq.slice(i, i + targetPerSlice).sort((a, b) => a - b);
    slices.push({ chars: group.map((c) => String.fromCodePoint(c)).join(''), codepoints: group });
  }
  return slices;
}

// 一組碼位 → CSS unicode-range 清單：相鄰碼位合併成區間（U+4e00-4e02），其餘逗號分隔。
export function unicodeRangeList(codepoints) {
  const cps = [...new Set(codepoints)].sort((a, b) => a - b);
  if (cps.length === 0) throw new RangeError('codepoints must not be empty');
  const parts = [];
  let start = cps[0];
  let prev = cps[0];
  for (const c of cps.slice(1).concat([NaN])) {
    if (c === prev + 1) {
      prev = c;
      continue;
    }
    parts.push(unicodeRange(start, prev));
    start = prev = c;
  }
  return parts.join(',');
}

// 碼位 min/max → CSS unicode-range 字串（min==max 時為單點）。
export function unicodeRange(min, max) {
  const hex = (n) => 'U+' + n.toString(16);
  return min === max ? hex(min) : `${hex(min)}-${max.toString(16)}`;
}

// 產一條切片 @font-face（真實 family、font-display:optional、單一 woff2 src、帶 unicode-range）。
export function faceCss({ family, weight, url, range }) {
  return `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:optional;src:url(${url}) format('woff2');unicode-range:${range}}`;
}

// 注意：以 [^}]* 比對 block 內容，假設 @font-face 的值不含巢狀 '}'（字型 CSS 不會）。
// 容忍 @font-face 與 '{' 間的空白，但仍針對壓縮後的單層 block。
// 移除 CSS 中內容參照到 baseName 的所有 @font-face，於尾端插入 newRules。回傳 { css, changed }。
export function replaceFontFaces(css, baseName, newRules) {
  let changed = false;
  const out = css.replace(/@font-face\s*\{[^}]*\}/g, (block) => {
    if (block.includes(baseName)) {
      changed = true;
      return '';
    }
    return block;
  });
  if (!changed) return { css, changed: false };
  return { css: out + newRules.join(''), changed: true };
}
