/**
 * generate.ts —— 唯一生圖入口（照 agent.writer：直接呼叫 codex 內建 image_gen）。
 */
import { generateCodexImage, type CodexImageResult } from './codex-image.js';
import type { RefImage } from './cast-session.js';

export function generateImage(prompt: string, refs: RefImage[] = []): Promise<CodexImageResult> {
  return generateCodexImage(prompt, refs);
}
