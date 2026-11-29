/**
 * paths.ts —— 專案根目錄（agent.writer 的 getProjectRoot 對應實作）。
 * budget/ 放執行期狀態（選角輪替紀錄、圖庫臉快取、各篇卡司表），不進版控。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** scripts/lib/ 往上兩層＝repo 根目錄 */
export function getProjectRoot(): string {
  return path.resolve(HERE, '..', '..');
}
