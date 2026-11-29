/**
 * codex 內建 image_gen 生圖
 *
 * 與 openai.ts 是同一個介面的兩種實作，由 generate.ts 決定用哪個。
 * 差別在**計費模式**，不在能力：
 *
 *   openai.ts     → OpenAI Images API，按 token 實際付費，可指定 size／quality
 *   codex-image.ts→ ChatGPT 訂閱內建工具，不另外收費，但**吐不出 size／quality 旋鈕**
 *
 * 切換當時實測的產出尺寸與封面門檻的比對見 docs/history/case-archive.md。
 * 那是**觀察到的預設值、不是保證值**——若哪天預設變小，推送階段的封面寬度檢查
 * （server/lib/publish.ts 的 COVER_MIN_WIDTH）會警告，屆時切回 openai 引擎即可。
 *
 * 檔案落點：codex 把生成圖固定寫到 `$CODEX_HOME/generated_images/<thread_id>/`，
 * 這裡靠 runCodex 回傳的 thread_id 去撈，**不依賴 agent 自己把檔案 cp 到指定路徑**
 * （那要靠模型聽話，會偶發失敗；讀固定目錄是決定性的）。
 *
 * writer 附註：runCodex 實際下的指令等同
 *   codex exec --json -C <臨時目錄> -m <輕量模型> -c model_reasoning_effort=low -s read-only
 *     --skip-git-repo-check -i <參考臉1> -i <參考臉2> "<instruction>"
 * 從 --json 事件流取 thread_id。
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runCodex } from '../codex-runner.js';
import type { ImageGenUsage } from './usage.js';
import type { RefImage } from './cast-session.js';

/** codex 生圖在帳本裡的模型名（對應 image-pricing.json 的同名項目） */
export const CODEX_IMAGE_MODEL = 'codex-image_gen';

export interface CodexImageResult {
  buffer: Buffer;
  usage: ImageGenUsage;
}

/** codex 存放生成圖的根目錄（尊重 CODEX_HOME） */
function generatedImagesRoot(): string {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return path.join(home, 'generated_images');
}

/** 從 <root>/<threadId>/ 取最新的 PNG。 */
async function pickGeneratedPng(threadId: string): Promise<Buffer> {
  const dir = path.join(generatedImagesRoot(), threadId);
  let names: string[];
  try {
    names = (await fs.readdir(dir)).filter(n => n.toLowerCase().endsWith('.png'));
  } catch {
    throw new Error(`codex 未產生任何圖片（找不到 ${dir}）`);
  }
  if (names.length === 0) throw new Error(`codex 未產生任何圖片（${dir} 內沒有 PNG）`);

  // 同一次呼叫可能產生多張（模型自行重試）；取 mtime 最新的那張＝它最後認可的成果
  const stats = await Promise.all(names.map(async n => {
    const p = path.join(dir, n);
    return { p, mtime: (await fs.stat(p)).mtimeMs };
  }));
  stats.sort((a, b) => b.mtime - a.mtime);
  return fs.readFile(stats[0].p);
}

/**
 * 參考臉的說明（附圖依序對應 refs）。只鎖長相：背景、姿勢、服裝、構圖照規格走，
 * 參考照若是本篇先前生成的情境照，不能把那張的場景照抄過來。
 */
export function refFaceInstruction(refs: RefImage[]): string[] {
  if (refs.length === 0) return [];
  return [
    '',
    `附上的 ${refs.length} 張圖是畫面中人物的**臉部參考**，依附圖順序：`,
    ...refs.map((r, i) => `- 附圖 ${i + 1}：${r.look}`),
    '畫面中對應的人物必須和附圖是**同一個人、同一張臉**（臉型、五官、眉眼、膚色、髮型都一致）。',
    '只沿用長相：背景、姿勢、服裝、構圖、光線一律照下方規格，不要照抄附圖。',
  ];
}

/**
 * 用 codex 內建 image_gen 產生一張圖，回傳 PNG Buffer ＋ 用量。
 *
 * 跑在 os.tmpdir() 下的臨時工作目錄：生圖不需要任何專案規範，放進 repo 反而會讓
 * codex 把 L10 那層寫作規範也載進來（純浪費 token，還可能干擾畫面內容）。
 */
export async function generateCodexImage(prompt: string, refs: RefImage[] = []): Promise<CodexImageResult> {
  const started = Date.now();
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-writer-img-'));

  try {
    const instruction = [
      '請產生一張圖片，內容如下方規格所述。',
      '',
      '嚴格要求：',
      '- 只產生圖片這一件事，不要建立、修改或讀取任何檔案，不要解釋你的做法。',
      '- 只產生 1 張，不要產生多個版本。',
      '- 產生完成即結束，圖片留在預設輸出位置即可，不需要複製或搬移。',
      ...refFaceInstruction(refs),
      '',
      '--- 圖片規格 ---',
      prompt,
    ].join('\n');

    // 生圖不需要推理深度，用 low（haiku 別名 → model_reasoning_effort=low）省額度。
    const r = await runCodex(workdir, instruction, 'haiku', '', undefined, {
      sandbox: 'read-only',      // 不讓它動檔案；圖是由內建工具寫到 CODEX_HOME，不經 sandbox
      skipGitRepoCheck: true,    // 臨時目錄不是 git repo
      timeoutMs: 10 * 60 * 1000, // 生圖比寫稿快，10 分鐘綽綽有餘
      images: refs.map(r => r.path),
    });

    if (!r.threadId) throw new Error('codex 未回傳 thread_id，無法定位生成圖');
    const buffer = await pickGeneratedPng(r.threadId);

    return {
      buffer,
      usage: {
        model: CODEX_IMAGE_MODEL,
        // 內建工具不吐 quality 參數，記成 builtin 以免與 openai 的 low/medium/high 混淆
        quality: 'builtin',
        size: 'auto',
        // 這裡的 token 是**對話本身**的用量，不是圖片的計費 token（訂閱制沒有這東西）。
        // 金額不從這些 token 算，走 image-pricing.json 的 per_image_usd，見 image-cost.ts。
        input_tokens: r.usage?.usage[0]?.input_tokens ?? 0,
        output_tokens: r.usage?.usage[0]?.output_tokens ?? 0,
        total_tokens: 0,
        duration_s: Math.round((Date.now() - started) / 1000),
      },
    };
  } finally {
    await fs.rm(workdir, { recursive: true, force: true }).catch(() => { /* 清不掉不影響結果 */ });
  }
}
