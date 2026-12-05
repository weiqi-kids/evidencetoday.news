// 封面圖解析：把 frontmatter 的封面值轉成頁面實際要用的 src。
//
// - 外連（http/https）：public/covers/ext/ 有本地副本就用本地 webp（卡片用小圖），沒有就照舊外連。
//   本地副本由 `node scripts/localize-covers.mjs` 產生，命名規則見 ext-cover.mjs。
// - 本地 `/…`：public 下真的存在才採用，避免填錯路徑露破圖。
// - 其他（空值、相對路徑）：undefined，呼叫端顯示佔位圖。
//
// 用 process.cwd() 而非 import.meta.url 相對路徑：production build 打包後 import.meta.url
// 會指向 bundle chunk 位置，相對推算會失準；astro build 執行時 cwd 恆為專案根目錄。
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { extCoverPaths, isExternalUrl } from './ext-cover.mjs';

const existsInPublic = (p: string) => existsSync(join(process.cwd(), 'public', p));

export function resolveCover(cover: unknown, variant: 'full' | 'card' = 'full'): string | undefined {
  if (typeof cover !== 'string') return undefined;
  const value = cover.trim();
  if (isExternalUrl(value)) {
    const { full, card } = extCoverPaths(value);
    if (variant === 'card' && existsInPublic(card)) return card;
    if (existsInPublic(full)) return full;
    return value;
  }
  if (value.startsWith('/') && existsInPublic(value)) return value;
  return undefined;
}
