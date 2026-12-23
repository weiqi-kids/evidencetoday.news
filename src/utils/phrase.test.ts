import { describe, expect, it } from 'vitest';
import { splitPhrases } from './phrase';

describe('splitPhrases', () => {
  const titles = [
    '南極磷蝦油vs魚油：價格貴三倍，效果有比較好嗎？',
    '包裝水的瓶蓋顏色能分辨水源和種類？只有特定品牌能直接喝？',
    'DHEA（脫氫表雄固酮）',
    '「食物相剋」的說法查證',
  ];

  it('接回來和原標題一字不差', () => {
    for (const t of titles) expect(splitPhrases(t).join('')).toBe(t);
  });

  it('標點不會落在行首，開引號不會落在行尾', () => {
    for (const t of titles) {
      for (const p of splitPhrases(t)) {
        expect(p).not.toMatch(/^[，。、：；？！」』）]/);
        expect(p).not.toMatch(/[「『（]$/);
      }
    }
  });

  it('不從詞中間斷開', () => {
    expect(splitPhrases('包裝水的瓶蓋顏色能分辨水源').some((p) => p.startsWith('色'))).toBe(false);
  });

  it('連字號兩邊不拆開', () => {
    expect(splitPhrases('5-羥基色胺酸').some((p) => p.endsWith('-'))).toBe(false);
    expect(splitPhrases('子宮頸抹片報告寫 ASC-US、或 HPV 陽性').some((p) => p.includes('ASC-US'))).toBe(true);
  });
});
