import { describe, it, expect } from 'vitest';
import plugin, { textOf } from './rehype-article-rhythm.mjs';

const t = (value: string) => ({ type: 'text', value });
const e = (tagName: string, children: any[] = [], properties: any = {}) => ({ type: 'element', tagName, properties, children });
const run = (children: any[]) => { const tree: any = { type: 'root', children }; plugin()(tree); return tree; };
const find = (n: any, cls: string): any[] => [
  ...([].concat(n.properties?.className ?? []) as string[]).includes(cls) ? [n] : [],
  ...(n.children ?? []).flatMap((c: any) => find(c, cls)),
];
const sec = (h: string, a: string | null) => [e('h2', [t(h)]), t('\n'), ...(a ? [e('p', [e('strong', [t(a)])])] : []), e('p', [t('細節')])];

describe('rehypeArticleRhythm', () => {
  it('補回漏解析的粗體，程式碼內的星號不動', () => {
    const tree = run([e('p', [t('**直接問店員。**大型藥妝店')]), e('code', [t('a **b** c')])]);
    expect(tree.children[0].children[0].tagName).toBe('strong');
    expect(textOf(tree.children[0])).toBe('直接問店員。大型藥妝店');
    expect(textOf(tree.children[1])).toBe('a **b** c');
  });

  it('多數章節有結論句才包章節，文字一字不少', () => {
    const kids = [e('p', [t('前言')]), ...sec('一', '答一'), ...sec('二', '答二'), ...sec('三', null)];
    const before = kids.map(textOf).join('').replace(/\s/g, '');
    const tree = run(kids);
    expect(find(tree, 'sec')).toHaveLength(3);
    expect(find(tree, 'sec__answer')).toHaveLength(2);
    expect(find(tree, 'sec__more').map((n) => textOf(n).trim())).toEqual(['細節', '細節', '細節']);
    expect(textOf(tree).replace(/\s/g, '')).toBe(before);
    expect(find(run([...sec('一', '答'), ...sec('二', null), ...sec('三', null)]), 'sec')).toHaveLength(0);
  });

  it('括號內全是站外連結才算來源', () => {
    const a = (s: string, href = 'https://x.tw') => e('a', [t(s)], { href });
    const p = run([e('p', [t('查驗（'), a('食藥署'), t('；'), a('臺北關'), t('）。')])]).children[0];
    expect(find(p, 'src').map(textOf)).toEqual(['（食藥署；臺北關）']);
    expect(textOf(p)).toBe('查驗（食藥署；臺北關）。');
    expect(find(run([e('p', [t('見（'), a('站內', '/articles/x/'), t('）')])]), 'src')).toHaveLength(0);
    expect(find(run([e('p', [t('見（'), a('甲'), t('說的）')])]), 'src')).toHaveLength(0);
  });

  it('表格寫入欄名，三欄以上標記手機堆疊', () => {
    const table = (n: number) => e('table', [
      e('thead', [e('tr', Array.from({ length: n }, (_, i) => e('th', [t('欄' + i)])))]),
      e('tbody', [e('tr', Array.from({ length: n }, () => e('td', [t('值')])))]),
    ]);
    const three = run([table(3)]).children[0];
    expect(three.properties.className).toEqual(['table-wrap', 'table-wrap--stack']);
    expect(three.children[0].children[1].children[0].children[2].properties['data-label']).toBe('欄2');
    expect(run([table(2)]).children[0].properties.className).toEqual(['table-wrap']);
  });

  it('長段落在句號處斷開，字不變、來源跟著前一句、引號內不斷', () => {
    const A = '甲'.repeat(89) + '。', B = '乙'.repeat(60) + '。';
    const cite = { type: 'mdxJsxTextElement', name: 'a', attributes: [{ name: 'href', value: '#ref-1' }], children: [t('[1]')] };
    const tree = run([e('p', [t(A), cite, t(' ' + B)])]);
    expect(tree.children.map((n: any) => textOf(n).trim())).toEqual([A + '[1]', B]);
    expect(run([e('p', [t('短句。短句。')])]).children).toHaveLength(1);
    expect(run([e('p', [t('「' + A + B + '」')])]).children).toHaveLength(1);
  });
});
