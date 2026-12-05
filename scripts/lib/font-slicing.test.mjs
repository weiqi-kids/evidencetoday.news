import { describe, it, expect } from 'vitest';
import { partitionByFrequency, unicodeRangeList, unicodeRange, replaceFontFaces } from './font-slicing.mjs';

describe('partitionByFrequency', () => {
  it('越常出現的字排越前面，同頻率依碼位', () => {
    const counts = new Map([['乙', 1], ['甲', 5], ['丙', 5], ['丁', 3]]);
    const slices = partitionByFrequency(counts, 2);
    // 甲(U+7532)、丙(U+4E19) 都是 5 次 → 依碼位丙在前；接著丁(3)、乙(1)
    expect(slices.map((s) => s.chars)).toEqual(['丙甲', '丁乙'.split('').sort().join('')]);
  });

  it('每個字只出現在一段，且全部都有', () => {
    const counts = new Map([...'天地玄黃宇宙洪荒日月盈昃'].map((c, i) => [c, i % 3]));
    const slices = partitionByFrequency(counts, 5);
    const all = slices.flatMap((s) => s.codepoints);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(counts.size);
  });

  it('targetPerSlice 必須大於 0', () => {
    expect(() => partitionByFrequency(new Map([['a', 1]]), 0)).toThrow(RangeError);
  });
});

describe('unicodeRangeList', () => {
  it('相鄰碼位合併成區間、其餘逗號分隔', () => {
    expect(unicodeRangeList([0x4e00, 0x4e01, 0x4e02, 0x4e10, 0x41])).toBe('U+41,U+4e00-4e02,U+4e10');
  });

  it('單點與重複碼位', () => {
    expect(unicodeRangeList([0x30, 0x30])).toBe('U+30');
  });

  it('空清單丟錯', () => {
    expect(() => unicodeRangeList([])).toThrow(RangeError);
  });
});

describe('unicodeRange / replaceFontFaces', () => {
  it('unicodeRange 單點與區間', () => {
    expect(unicodeRange(0x41, 0x41)).toBe('U+41');
    expect(unicodeRange(0x41, 0x5a)).toBe('U+41-5a');
  });

  it('只換掉參照到目標字型的 @font-face', () => {
    const css = '@font-face{src:url(/a/noto-x.woff2)}@font-face{src:url(/a/inter.woff2)}.p{color:red}';
    const r = replaceFontFaces(css, 'noto-x', ['@font-face{new}']);
    expect(r.changed).toBe(true);
    expect(r.css).toBe('@font-face{src:url(/a/inter.woff2)}.p{color:red}@font-face{new}');
  });
});
