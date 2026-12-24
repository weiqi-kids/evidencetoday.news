// 站內流量數字外洩檢查（2026-12-24）。
//
// 由來：自動寫稿會讀 GA4／GSC 來選題，2026-12-24 的趨勢文章把「本站GSC數據顯示…曝光次數由0跳升至
// 每週20～60次」寫進摘要、導言與內文並上線。那是選題依據，不是給讀者看的內容，讀者也無從查證。
//
// check-content.mjs 的其他規則只看正文（proseMask 會遮掉 frontmatter），但這次最顯眼的一處在 summary，
// 所以這裡掃整個檔案，frontmatter 也算。
//
// 例外：
//   · `rumorSources`：前台不顯示，且 ops/draft-cron.sh 規定闢謠要在這裡填 GSC 曝光當流傳證據。
//     擋了會讓兩條規則互相咬死（見 docs/pitfalls.md「產線靜默故障」）。
//   · 同一行有寫明 Google Trends／搜尋趨勢：那是讀者查得到的公開資料。
const SURGE = '(?:上升|攀升|飆升|跳升|暴增|激增|暴漲|大增|成長|衝上|衝到|衝高|冒出來)';

const RULES = [
  ['站內流量數字（後台工具名）', /(?<![A-Za-z])(?:GSC|GA4)(?![A-Za-z])|Search Console|Google Analytics/],
  ['站內流量數字（本站搜尋／流量資料）', /(?:本站|站內|本網站|我們網站|我們的網站|網站後台)[^。！？]{0,12}(?:搜尋|流量|曝光|點擊)[^。！？]{0,6}(?:數據|資料|次數|紀錄|報表|曝光|顯示)/],
  ['站內流量數字（關鍵字曝光／點擊）', /(?:關鍵[字詞]|搜尋[字詞]|查詢[字詞])[^。！？]{0,30}(?:曝光|點擊)|搜尋曝光/],
  ['沒有公開出處的搜尋量變化', new RegExp(`(?:搜尋量|搜尋次數|搜尋熱度|搜尋[字詞]|關鍵[字詞])[^。！？]{0,25}${SURGE}|${SURGE}的?搜尋量`)],
];

const PUBLIC_SOURCE = /Google Trends|Google 搜尋趨勢|Google搜尋趨勢/;

/** 回傳 [{ line, label, text }]；line 為 1 起算的行號。 */
export function findInternalTraffic(raw) {
  const lines = raw.split(/\r?\n/);
  let fmEnd = -1;
  if (lines[0]?.trim() === '---') fmEnd = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  const hits = [];
  let key = '';
  lines.forEach((line, i) => {
    if (i < fmEnd) {
      const m = /^([A-Za-z_]\w*):/.exec(line);
      if (m) key = m[1];
      if (key === 'rumorSources') return;
    }
    const text = line.replace(/https?:\/\/[^\s)"'>]+/g, ' ');
    if (PUBLIC_SOURCE.test(text)) return;
    for (const [label, re] of RULES) {
      const m = re.exec(text);
      if (!m) continue;
      hits.push({ line: i + 1, label, text: text.slice(Math.max(0, m.index - 15), m.index + m[0].length + 15).trim() });
      break; // 一行報一次就夠
    }
  });
  return hits;
}
