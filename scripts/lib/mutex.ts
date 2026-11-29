/**
 * mutex.ts —— 跨進程檔案鎖（agent.writer 的 withMutex 對應實作）。
 * 做法照 writer：mkdir 鎖目錄（原子操作）＋過期接管；保護 casting-usage.json 的讀改寫。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { getProjectRoot } from './paths.js';

/** 鎖超過這麼久沒釋放視為持有者已死，可接管 */
const STALE_MS = 2 * 60 * 1000;
const WAIT_MS = 100;
const GIVE_UP_MS = 60 * 1000;

export async function withMutex<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const dir = path.join(getProjectRoot(), 'budget', '_locks', `${name}.lock`);
  await fs.mkdir(path.dirname(dir), { recursive: true });
  const started = Date.now();
  for (;;) {
    try {
      await fs.mkdir(dir);
      break;
    } catch {
      try {
        const st = await fs.stat(dir);
        if (Date.now() - st.mtimeMs > STALE_MS) {
          await fs.rm(dir, { recursive: true, force: true });
          continue;
        }
      } catch { continue; /* 剛好被釋放，重搶 */ }
      if (Date.now() - started > GIVE_UP_MS) throw new Error(`等鎖 ${name} 超過 ${GIVE_UP_MS / 1000} 秒`);
      await new Promise(r => setTimeout(r, WAIT_MS));
    }
  }
  try {
    return await fn();
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
