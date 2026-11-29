/**
 * claude-cli.ts —— 文字模型與看圖模型的薄包裝（agent.writer 的 claude-cli 對應實作）。
 * writer 兩者底層都走 codex exec；本日有據照做。
 *
 * - runClaudeOnce(prompt, model, timeoutMs)：跑一次文字模型、回純文字。
 * - runClaudeAgentText(dir, prompt, {model, tools, timeoutMs})：在 dir 起一個能讀檔的 agent。
 *   writer 的 agent 用 Read 工具看圖；codex 在 shell 讀不到影像內容，所以這裡把 prompt
 *   點名、且在 dir 裡存在的圖檔一律用 -i 附上，讓模型真的「看到」圖。
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runCodex } from '../codex-runner.js';

export async function runClaudeOnce(prompt: string, model = 'sonnet', timeoutMs = 180_000): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'etn-text-'));
  try {
    const r = await runCodex(dir, prompt, model, '', undefined, { sandbox: 'read-only', skipGitRepoCheck: true, timeoutMs });
    if (!r.text.trim()) throw new Error('codex 沒有回任何文字');
    return r.text;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const IMG_EXT = /\.(png|jpe?g|webp|gif)$/i;

export async function runClaudeAgentText(
  dir: string,
  prompt: string,
  opts: { model?: string; tools?: string; timeoutMs?: number } = {},
): Promise<string> {
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter(n => IMG_EXT.test(n) && prompt.includes(n));
  // 依 prompt 裡出現的先後附圖，並在 prompt 前註明附圖對應的檔名
  names.sort((a, b) => prompt.indexOf(a) - prompt.indexOf(b));
  const images = names.map(n => path.join(dir, n));
  const header = names.length
    ? `（附圖依序為：${names.join('、')}。請直接看附圖判斷，不需要也不要用指令讀檔。）\n\n`
    : '';
  const r = await runCodex(dir, header + prompt, opts.model ?? 'haiku', '', undefined, {
    sandbox: 'read-only', skipGitRepoCheck: true, timeoutMs: opts.timeoutMs ?? 180_000, images,
  });
  if (!r.text.trim()) throw new Error('codex 沒有回任何文字');
  return r.text;
}
