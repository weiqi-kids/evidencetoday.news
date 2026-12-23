/**
 * 標題換行：把中文標題切成詞組，換行只發生在詞與詞之間，
 * 不會出現「魚／油」「顏／色」這種從詞中間斷開的標題。
 * 用內建的 Intl.Segmenter 斷詞；單字併進前後的詞，一組最多 7 個字，手機窄欄才排得下。
 */
const segmenter = new Intl.Segmenter('zh-TW', { granularity: 'word' });
const MAX = 7;
const OPEN = /^[「『（《〈(【“]$/;
const CLOSE = /^[，。、：；？！」』）》〉)】”…,.:;?!%％]+$/;

export function splitPhrases(text: string): string[] {
  const out: string[] = [];
  let glueNext = false; // 前一個是開引號或開括號：下一個詞要黏上去
  let closed = true; // 前一組已經以標點或空白結束
  for (const { segment } of segmenter.segment(text)) {
    const last = out.length - 1;
    if (last >= 0 && (CLOSE.test(segment) || /^\s+$/.test(segment))) {
      out[last] += segment;
      closed = true;
      glueNext = false;
      continue;
    }
    if (OPEN.test(segment)) {
      if (glueNext) out[last] += segment;
      else out.push(segment);
      glueNext = true;
      closed = false;
      continue;
    }
    const single = segment.length === 1 || (last >= 0 && out[last].length === 1);
    // 連字號兩邊是同一個詞：5-羥基色胺酸、ASC-US
    const hyphen = last >= 0 && (/[\w]-$/.test(out[last]) || (segment === '-' && !closed));
    if (last >= 0 && (glueNext || hyphen || (!closed && single && out[last].length + segment.length <= MAX))) out[last] += segment;
    else out.push(segment);
    glueNext = false;
    closed = false;
  }
  return out;
}
