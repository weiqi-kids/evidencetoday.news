// 外連封面的本地副本命名規則（純函式，無 fs）。
// 建置端（src/utils/local-cover.ts）與下載端（scripts/localize-covers.mjs）共用這一支，
// 兩邊算出來的檔名必須一模一樣，才對得上。
//
// 為什麼用「網址雜湊」當檔名、而不是改 frontmatter：
// - frontmatter 的圖庫網址是「圖庫去重」的依據（scripts/used-images.mjs、make-cover.mjs 的 usedIds
//   都靠網址裡的 photo id），改成本地路徑會讓已用過的圖再被推薦一次；
// - 署名（coverImageCredit）與換圖流程都不用動，編輯器照舊填圖庫網址即可；
// - 同一個網址永遠對到同一個檔，網址一換（換圖）就自然對不到舊檔、退回外連，不會顯示錯圖。
import { createHash } from 'node:crypto';

/** public 底下存放外連封面本地副本的目錄（站內路徑）。 */
export const EXT_COVER_DIR = '/covers/ext';

/** 卡片用小圖寬度（手機單欄 360px × 2 倍螢幕）。 */
export const CARD_WIDTH = 720;

/** 內頁大圖最大寬度（不放大：原圖較小就維持原寬）。 */
export const FULL_MAX_WIDTH = 1280;

/** 網址 → 16 碼雜湊（前後空白不影響）。 */
export function extCoverKey(url) {
  return createHash('sha1').update(String(url).trim()).digest('hex').slice(0, 16);
}

/** 網址 → { full, card } 兩個站內路徑。 */
export function extCoverPaths(url) {
  const key = extCoverKey(url);
  return { full: `${EXT_COVER_DIR}/${key}.webp`, card: `${EXT_COVER_DIR}/${key}-card.webp` };
}

/** 是否為外連（http/https）網址。 */
export function isExternalUrl(url) {
  return typeof url === 'string' && /^https?:\/\//.test(url.trim());
}
