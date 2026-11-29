#!/usr/bin/env tsx
/**
 * make-ai-portrait-cover.ts —— 文章寫實 AI 封面（含人像），完全照 agent.writer 的 hero 生成段。
 *
 * 流程（= agent.writer scripts/lib/images/hero.ts 的 tryGenerate／tryGenerateWith）：
 *   ArticleCast.open(budget/cast/<slug>) → expandPhotoPrompt（選角輪替、寫手展開）
 *   → ticket.refs()（參考臉）→ generateImage（codex image_gen，-i 附參考臉）
 *   → fitToCover 裁 3:2 → 1600 寬 JPEG q88
 *   → visualCheck(realism) ＋ faceConsistencyCheck → 不過就帶著原因重生一次
 *   → ticket.provide（本篇第一次出場的角色以這張當參考臉）→ ticket.done（finally）
 *   → optimizeImageInPlace
 * 本日有據多一步：轉成站上封面規格 public/covers/<slug>.webp（1280x720、≤170KB，同 make-cover.mjs）。
 * 浮水印：本站不蓋浮水印，改由 frontmatter 的 coverImageCredit 標「本日有據 AI 生成影像」。
 *
 * 真實照片優先：圖庫實拍先用 make-cover.mjs，找不到合適的才用本腳本（docs/playbooks/editor-images.md §八）。
 * 已存在的 public/covers/<slug>.webp 一律不覆蓋（主編 2026-11-29：已有的照片不要改），要重做加 --force。
 *
 * 用法：
 *   npx tsx scripts/make-ai-portrait-cover.ts <slug> --brief "<英文拍攝需求>" --alt "<中文畫面描述>" [--caption "<圖說>"] [--reset] [--force]
 *   --reset：清掉這篇的卡司表重新選角（整篇重新填圖時才用）
 *
 * ⚠️ 產出後**人眼看過**才寫 coverAlt（同 make-cover.mjs 的規則）。
 */
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { getProjectRoot } from './lib/paths.js';
import { ArticleCast, type CastTicket } from './lib/images/cast-session.js';
import { expandPhotoPrompt, composePhotoPrompt } from './lib/images/photo-prompt.js';
import { generateImage } from './lib/images/generate.js';
import { fitToCover } from './lib/cover-fit.js';
import { visualCheck, faceConsistencyCheck } from './lib/images/visual-check.js';
import { optimizeImageInPlace } from './lib/images/optimize.js';

/** hero 擬真生成 prompt 短模板（prompt 寫手展開失敗時的保底；原文取自 agent.writer hero.ts） */
export function heroGenPromptTemplate(genPrompt: string, retryHint?: string): string {
  const retry = retryHint?.trim()
    ? `\n\nCRITICAL — a previous attempt was REJECTED by review for this reason, fix it: "${retryHint.trim()}"`
    : '';
  return `Ultra-realistic editorial news photograph, landscape orientation (3:2 aspect ratio, e.g. 1536x1024), natural lighting, shot on a professional camera, shallow depth of field. ${genPrompt}. All people in the image MUST be East Asian (Taiwanese). The setting MUST look like Taiwan. Absolutely NO text, NO captions, NO watermarks anywhere in the image.${retry}`;
}

interface Plan { genPrompt: string; alt: string; caption?: string }

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

/** 文章主題＝frontmatter title＋description（agent.writer 的 extractArticleContext） */
async function articleContext(slug: string): Promise<string | undefined> {
  for (const col of ['articles', 'news', 'ingredients']) {
    for (const ext of ['mdx', 'md']) {
      const f = path.join(getProjectRoot(), 'src', 'content', col, `${slug}.${ext}`);
      if (!existsSync(f)) continue;
      const fm = (await fs.readFile(f, 'utf-8')).match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
      const pick = (k: string) => fm.match(new RegExp(`^${k}:\\s*["']?(.+?)["']?\\s*$`, 'm'))?.[1];
      return [pick('title'), pick('description')].filter(Boolean).join('：') || undefined;
    }
  }
  return undefined;
}

async function tryGenerate(plan: Plan, dest: string, ctx: string | undefined, errors: string[], cast: ArticleCast): Promise<boolean> {
  const expanded = await expandPhotoPrompt(
    { brief: plan.genPrompt, alt: plan.alt, caption: plan.caption, articleContext: ctx }, undefined, cast, '1',
  );
  const ticket = expanded?.ticket;
  try {
    return await tryGenerateWith(plan, dest, expanded, errors, ticket);
  } finally {
    ticket?.done();
  }
}

async function tryGenerateWith(
  plan: Plan, dest: string,
  expanded: Awaited<ReturnType<typeof expandPhotoPrompt>>,
  errors: string[], ticket: CastTicket | undefined,
): Promise<boolean> {
  const buildPrompt = (retryHint?: string) => (expanded
    ? composePhotoPrompt(expanded.detail, { hasPeople: expanded.hasPeople, retryHint })
    : heroGenPromptTemplate(plan.genPrompt, retryHint));
  const refs = ticket ? await ticket.refs() : [];
  if (refs.length) console.log(`     🧑 附參考臉：${refs.map(r => r.castId).join(', ')}`);

  let first: Awaited<ReturnType<typeof generateImage>>;
  try {
    first = await generateImage(buildPrompt(), refs);
  } catch (e) {
    errors.push(`生成失敗：${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
  const jpg = await sharp((await fitToCover(first.buffer)).buffer).resize({ width: 1600, withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
  await fs.writeFile(dest, jpg);

  let verdict = await visualCheck(dest, plan.genPrompt, plan.alt, { realism: true });
  if (verdict.ok && refs.length) verdict = await faceConsistencyCheck(dest, refs);
  let kept = first.buffer;
  if (!verdict.ok) {
    errors.push(`擬真自檢不合格（${verdict.reason || '未說明'}），已帶著原因重生成一次`);
    try {
      const second = await generateImage(buildPrompt(verdict.reason), refs);
      const jpg2 = await sharp((await fitToCover(second.buffer)).buffer).resize({ width: 1600, withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
      await fs.writeFile(dest, jpg2);
      kept = second.buffer;
    } catch { /* 保留第一次結果 */ }
  }
  await ticket?.provide(kept);
  await optimizeImageInPlace(dest);
  return true;
}

/** 轉成站上封面規格（同 make-cover.mjs：1280x720 attention 裁切、webp ≤170KB） */
async function toSiteCover(src: string, out: string): Promise<number> {
  for (const q of [82, 76, 70, 64]) {
    await sharp(src).resize(1280, 720, { fit: 'cover', position: 'attention' }).webp({ quality: q }).toFile(out);
    const kb = Math.round((await fs.stat(out)).size / 1024);
    if (kb <= 170 || q === 64) return kb;
  }
  return 0;
}

async function main() {
  const slug = process.argv[2];
  const brief = arg('brief');
  const alt = arg('alt');
  if (!slug || slug.startsWith('--') || !brief || !alt) {
    console.error('用法：npx tsx scripts/make-ai-portrait-cover.ts <slug> --brief "<英文拍攝需求>" --alt "<中文畫面描述>" [--caption "<圖說>"] [--reset] [--force]');
    process.exit(1);
  }
  const root = getProjectRoot();
  const out = path.join(root, 'public', 'covers', `${slug}.webp`);
  if (existsSync(out) && !process.argv.includes('--force')) {
    console.error(`· ${slug}：public/covers 已有封面，不覆蓋（要重做加 --force）`);
    process.exit(1);
  }
  const workDir = path.join(root, 'budget', 'covers', slug);
  await fs.mkdir(workDir, { recursive: true });
  const dest = path.join(workDir, '1.jpg');
  const cast = await ArticleCast.open(path.join(root, 'budget', 'cast', slug), { reset: process.argv.includes('--reset') });

  const errors: string[] = [];
  const ok = await tryGenerate({ genPrompt: brief, alt, caption: arg('caption') }, dest, await articleContext(slug), errors, cast);
  for (const w of [...errors, ...cast.warnings]) console.warn(`  ⚠️ ${w}`);
  if (!ok) process.exit(1);

  await fs.mkdir(path.dirname(out), { recursive: true });
  const kb = await toSiteCover(dest, out);
  console.log(`✓ ${slug}.webp  1280x720  ${kb}KB  （原檔 ${path.relative(root, dest)}）`);
  console.log(`  卡司：${cast.roster().map(c => c.id).join(', ') || '（無人物）'}`);
  console.log('  frontmatter：coverImage: "/covers/' + slug + '.webp"、coverImageCredit: "本日有據 AI 生成影像"；coverAlt 要看過圖再寫。');
}

main().catch(e => { console.error(e instanceof Error ? e.stack : e); process.exit(1); });
