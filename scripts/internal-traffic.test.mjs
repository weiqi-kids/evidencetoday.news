import { describe, it, expect } from 'vitest';
import { findInternalTraffic } from './lib/internal-traffic.mjs';

const hit = (s) => findInternalTraffic(s).length > 0;

describe('findInternalTraffic', () => {
  it.each([
    '本站GSC數據顯示，近期「韓國褪黑激素軟糖」等代購關鍵字的曝光次數由0跳升至每週20～60次',
    '詢問度一路往上衝，本站的Google搜尋數據也看得到同樣的訊號。',
    '以本站監測到的Google搜尋曝光數據來看，這幾個關鍵字',
    '「睡眠軟糖」「韓國睡眠軟糖副作用」等搜尋量近一週從近乎零暴增',
    '「睡眠軟糖」這個搜尋詞，過去一週曝光量從近乎零直接衝上三位數',
    '近期「吃抗凝血劑可吃黑木耳嗎」搜尋量明顯上升。',
  ])('擋下真的上線過的句子：%s', (s) => expect(hit(s)).toBe(true));

  it.each([
    '用Google Trends搜尋量做的分析，檢驗落髮搜尋量是否在夏秋上升',
    '本站查不到公開的定量數據。',
    '本站查無官方實測數據；白天日照下可能更高',
    '紫外線曝光次數越多，皮膚癌風險越高。',
    '食品原料整合查詢平臺（用「大麻」當關鍵字，不要用 CBG）',
    '可以用本站搜尋找相關文章。',
    '台灣的搜尋量與代購貼文從來沒少過',
    '[連結](https://example.com/?utm_source=GA4)',
  ])('正常句子放行：%s', (s) => expect(hit(s)).toBe(false));

  it('frontmatter 也檢查，行號正確', () => {
    const r = findInternalTraffic('---\ntitle: "x"\nsummary: "本站GSC數據顯示"\n---\n內文\n');
    expect(r.map((h) => h.line)).toEqual([3]);
  });

  it('rumorSources 是前台不顯示的流傳證據，不擋；下一個欄位恢復檢查', () => {
    const fm = '---\r\nrumorSources:\r\n  - "GSC 查詢近 28 天曝光 6"\r\nsummary: "GSC 查詢曝光 6"\r\n---\r\n';
    expect(findInternalTraffic(fm).map((h) => h.line)).toEqual([4]);
  });
});
