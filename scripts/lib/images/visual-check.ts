/**
 * 生成圖視覺自檢：圖片產出後，用輕量模型實際看圖檢查有無明顯瑕疵
 * （文字溢出/重疊/截斷/亂碼、版面破碎、與需求明顯不符）。
 *
 * 背景：SVG/chart/diagram/scene 過去都是「一次生成、檔案非空即採用」，
 * 絕對定位的 SVG 文字遇長中文標籤會溢出重疊，全靠運氣。此檢查讓不合格的圖
 * 有一次重生成機會（由呼叫端決定）；檢查本身失敗（CLI 錯誤）一律放行，不阻斷出圖。
 *
 * 事實核對（2026-11-07 補）：只看排版的檢查擋不住「字很清楚、但內容是編的」——
 * 生圖模型會自己補人名、改數字。帶 articleText 時，圖上的人名、機構、產品、數字、
 * 日期等逐項對照文章，文章裡沒有或寫法不一致就回 `factual: false`。
 * 呼叫端對事實錯誤的處置比排版瑕疵嚴：重生後仍不符就不採用（寧缺勿錯）。
 *
 * writer 附註：runClaudeAgentText(dir, prompt, {model, tools:'Read'}) ＝在 dir 目錄起一個能讀檔的
 * agent 跑一次、回純文字（引擎目前是 codex，'haiku' 是別名對應輕量模型）。換成任何「能看圖的模型＋
 * 讀本機圖檔」呼叫即可。
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runClaudeAgentText } from './claude-cli.js';
import type { RefImage } from './cast-session.js';

export interface VisualVerdict {
  ok: boolean;
  reason?: string;
  /** false＝圖上的文字／數字與文章對不上（只在帶 articleText 時會出現） */
  factual?: boolean;
}

/** 事實核對送給模型的文章全文上限（字元） */
const ARTICLE_TEXT_MAX = 16_000;

/**
 * 把 content.md 整理成給事實核對用的純文字：去掉 frontmatter 以外的圖片引用、
 * 佔位與 HTML 註解（圖片的 alt／prompt 是要被核對的對象，不能拿來當依據）。
 */
export function articleTextForCheck(md: string): string {
  return md
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, ARTICLE_TEXT_MAX);
}

/**
 * 檢查一張生成圖；imagePath 需為模型可視覺讀取的點陣圖（PNG/JPG）。
 * opts.realism=true 時改用「擬真照片」檢查維度（hero／scene 生成照用）：
 * 檢查五官/肢體變形、圖內文字/浮水印痕跡、明顯 AI 生成破綻、人物是否亞洲面孔。
 * opts.articleText：本篇全文（先過 articleTextForCheck），有給才做事實核對；擬真照不做（本來就不准有字）。
 */
export async function visualCheck(
  imagePath: string,
  prompt: string,
  alt: string,
  opts: { realism?: boolean; graphic?: boolean; articleText?: string } = {},
): Promise<VisualVerdict> {
  const dir = path.dirname(imagePath);
  const file = path.basename(imagePath);
  // 生成型平面圖（gpt-image 畫的資訊圖／流程圖／圖表）：中文字最容易糊掉、缺筆畫、變成怪字，
  // 額外點名這一項。SVG/graphviz/matplotlib 畫的圖用內建 CJK 字型，不會有這問題。
  const graphicExtra = opts.graphic
    ? '\n- 中文字出現缺筆畫、怪字、拼湊出來的假字、簡體字，或同一個詞前後不一致（AI 生成圖的典型破綻）'
    : '';
  const factCheck = !opts.realism && !!opts.articleText;
  const factBlock = factCheck
    ? `

接著做事實核對。這張圖要放進下面這篇文章，圖上的內容不可以超出文章：
<<<文章全文
${opts.articleText}
文章全文>>>

先把圖上所有文字逐列抄進 image_text（表格就照列與欄抄），再拿抄下來的內容一項一項對文章，只找兩類問題：
- unknown_terms：圖上出現的人名、機構名、產品或型號名、數值（數字、百分比、金額、日期、分數、排名），在文章裡找不到的。**逐字照抄圖上的寫法**，一個名稱或一個數值一項，不要抄整句、不要寫說明
- misassigned：圖上把某個數值、名稱或特性歸給 A，文章卻寫它屬於 B（包含表格兩欄內容對調、比較圖把高低寫反）。用一句話寫「圖上 A＝…，文章是 B」

以下都**不算**問題，不要列：流程圖的箭頭與先後排列、用詞改寫或摘要、一般名詞與說明用語（「步驟」「輸入」「紀錄」「專家」「種子」「晶片」這類，不是專有名詞就不收）、圖上用英文而文章用中文譯名（例如 Huawei Ascend 與華為昇騰是同一個東西）、數字寫法差異（1,000 與 1000）。`
    : '';
  const outputSpec = factCheck
    ? '只輸出一個 JSON 物件，不要其他文字：{"image_text":["圖上文字，一列一項"],"layout":"ok|no","layout_reason":"排版不合格時一句中文原因","unknown_terms":[],"misassigned":[]}'
    : '輸出格式：第一行只寫 ok 或 no；若 no，第二行用一句中文說明原因。不要其他文字。';
  const checkPrompt = opts.realism
    ? `請實際檢視圖片檔 ${file}，檢查這張「擬真照片」配圖有沒有明顯破綻。

這張圖想呈現的內容（英文需求）：${prompt}
中文圖說：${alt}

只要符合下列任一即為「不合格」：
- 手指、五官、肢體變形或數量錯誤（多指/少指、扭曲的臉）
- 圖內出現任何文字、字幕或浮水印痕跡（本圖應完全無文字）
- 有明顯的生成破綻：不自然的光影、過度平滑或塑膠感質感、物件穿模
- 圖中若有人物，但明顯不是亞洲（東亞）面孔

輕微的美觀問題（配色普通、風格樸素）不算不合格。
輸出格式：第一行只寫 ok 或 no；若 no，第二行用一句中文說明原因。不要其他文字。`
    : `請實際檢視圖片檔 ${file}，檢查這張自動生成的文章配圖有沒有明顯瑕疵。

這張圖想呈現的內容（英文需求）：${prompt}
中文圖說：${alt}

只要符合下列任一即為「不合格」：
- 文字溢出邊界、互相重疊、被截斷，或出現亂碼/明顯錯字
- 版面明顯破碎、元素重疊到難以閱讀
- 圖的內容與想呈現的內容明顯不符${graphicExtra}

輕微的美觀問題（配色普通、留白不均、風格樸素）不算不合格。${factBlock}
${outputSpec}`;

  try {
    const out = (await runClaudeAgentText(dir, checkPrompt, { model: 'haiku', tools: 'Read', timeoutMs: 180_000 })).trim();
    if (factCheck) {
      const v = parseFactVerdict(out, opts.articleText!);
      if (v) return v;
      return { ok: true }; // 輸出解析不出來＝檢查失敗，比照下方不阻斷
    }
    const lines = out.split('\n').map(l => l.trim()).filter(Boolean);
    const first = (lines[0] || '').toLowerCase();
    if (first.startsWith('no')) {
      return { ok: false, reason: lines.slice(1).join(' ') || undefined };
    }
    return { ok: true };
  } catch {
    return { ok: true }; // 檢查失敗不阻斷流程
  }
}

/**
 * 同一篇同一角色是不是同一張臉（2026-11-17 站主：同一篇文章裡人物不可以換臉）。
 *
 * 把生成圖與參考臉複製到同一個暫存目錄再請模型看：參考臉散在各篇的 cast/ 與圖庫快取，
 * 不一定在自檢模型可讀的範圍內。檢查本身失敗一律放行（跟 visualCheck 一致），
 * 但只要判 no，呼叫端會帶著原因重生一次。
 */
export async function faceConsistencyCheck(imagePath: string, refs: RefImage[]): Promise<VisualVerdict> {
  if (refs.length === 0) return { ok: true };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-writer-face-'));
  try {
    const target = `image${path.extname(imagePath) || '.jpg'}`;
    await fs.copyFile(imagePath, path.join(dir, target));
    const lines: string[] = [];
    for (let i = 0; i < refs.length; i++) {
      const name = `ref-${i + 1}${path.extname(refs[i].path) || '.jpg'}`;
      await fs.copyFile(refs[i].path, path.join(dir, name));
      lines.push(`- ${name}：${refs[i].look}`);
    }
    const prompt = `請實際檢視圖片檔 ${target}，以及下列參考臉：
${lines.join('\n')}

${target} 是同一篇文章裡的另一張配圖。參考臉裡的每一位，若出現在 ${target} 中，必須是**同一個人**：
臉型、五官、眉眼、膚色、髮型要對得上。表情、角度、服裝、光線、背景不同都正常，不算問題；
年紀看起來差不多即可。參考臉的人物沒有出現在畫面中（例如畫面只拍到別人或沒有人）也不算問題。

只有在畫面裡對應的人物**明顯是另一個人**時才算不合格。
輸出格式：第一行只寫 ok 或 no；若 no，第二行用一句英文說明哪一位不像、差在哪（例如 "the woman's face does not match ref-1: rounder face and different eye shape"）。不要其他文字。`;
    const out = (await runClaudeAgentText(dir, prompt, { model: 'haiku', tools: 'Read', timeoutMs: 180_000 })).trim();
    const ls = out.split('\n').map(l => l.trim()).filter(Boolean);
    if ((ls[0] || '').toLowerCase().startsWith('no')) {
      const why = ls.slice(1).join(' ') || 'a person does not match the reference face';
      return { ok: false, reason: `Same-character face mismatch: ${why}. The person must have exactly the same face as the attached reference photo.` };
    }
    return { ok: true };
  } catch {
    return { ok: true };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** 比對用正規化：去空白、千分位逗號，全形英數轉半形，英文轉小寫 */
function normalizeForMatch(t: string): string {
  return t
    .replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/(\d),(?=\d{3})/g, '$1')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/**
 * 解析事實核對的 JSON 輸出。
 *
 * 模型列的 unknown_terms 會再用程式到文章裡逐字比對一次：文章裡其實有的就剔掉。
 * 只靠模型判斷時，它會把「用詞改寫」「流程先後」也當成事實錯誤，正確的圖被大量擋下；
 * 名稱與數值在不在文章裡，程式比得比模型準。
 *
 * 解析不出來回 null（呼叫端當成檢查失敗）。
 */
export function parseFactVerdict(out: string, articleText: string): VisualVerdict | null {
  const start = out.indexOf('{');
  const end = out.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(out.slice(start, end + 1)) as Record<string, unknown>; } catch { return null; }
  if (!('layout' in o)) return null;

  const strs = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && x.trim() !== '').map(x => x.trim());
  const article = normalizeForMatch(articleText);
  const unknown = strs(o.unknown_terms).filter(t => {
    const n = normalizeForMatch(t);
    if (!n) return false;
    if (article.includes(n)) return false;
    // 數值帶單位時（77.0%、1,340 分）只比數字本身
    const num = n.match(/\d+(?:\.\d+)?/g);
    if (num && n.replace(/[\d.%]/g, '').length <= 2 && num.every(x => article.includes(x))) return false;
    return true;
  });
  const misassigned = strs(o.misassigned);

  if (unknown.length > 0 || misassigned.length > 0) {
    const parts = [
      ...(unknown.length ? [`文章沒有：${unknown.map(t => `「${t}」`).join('、')}`] : []),
      ...misassigned,
    ];
    return { ok: false, factual: false, reason: `圖上內容與文章不符（${parts.join('；')}）` };
  }
  const layoutOk = typeof o.layout === 'string' && o.layout.trim().toLowerCase().startsWith('ok');
  if (!layoutOk) {
    const r = typeof o.layout_reason === 'string' && o.layout_reason.trim() ? o.layout_reason.trim() : undefined;
    return { ok: false, factual: true, reason: r };
  }
  return { ok: true, factual: true };
}
