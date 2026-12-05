import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { extCoverKey, extCoverPaths, isExternalUrl } from './ext-cover.mjs';
import { resolveCover } from './local-cover';
import { coverUrlsFromFrontmatter, wikimediaThumbUrl } from '../../scripts/localize-covers.mjs';

describe('ext-cover 命名規則', () => {
  it('同一網址（含前後空白）對到同一個檔；不同網址不同檔', () => {
    const u = 'https://images.unsplash.com/photo-123?w=1080';
    expect(extCoverKey(u)).toBe(extCoverKey(`  ${u}\n`));
    expect(extCoverKey(u)).not.toBe(extCoverKey(u + '&q=80'));
    expect(extCoverKey(u)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('extCoverPaths 給大圖與卡片小圖兩個站內路徑', () => {
    const { full, card } = extCoverPaths('https://example.com/a.jpg');
    expect(full).toMatch(/^\/covers\/ext\/[0-9a-f]{16}\.webp$/);
    expect(card).toBe(full.replace('.webp', '-card.webp'));
  });

  it('isExternalUrl 只認 http/https', () => {
    expect(isExternalUrl('https://a.b/c.jpg')).toBe(true);
    expect(isExternalUrl('/covers/x.webp')).toBe(false);
    expect(isExternalUrl(undefined)).toBe(false);
  });
});

describe('resolveCover', () => {
  // 用測試專屬網址在 public/covers/ext 放假檔，測完刪掉。
  const withBoth = 'https://example.test/local-cover-both.jpg';
  const fullOnly = 'https://example.test/local-cover-full-only.jpg';
  const created: string[] = [];
  beforeAll(() => {
    mkdirSync(join('public', '/covers/ext'), { recursive: true });
    for (const p of [extCoverPaths(withBoth).full, extCoverPaths(withBoth).card, extCoverPaths(fullOnly).full]) {
      const abs = join('public', p);
      if (!existsSync(abs)) {
        writeFileSync(abs, '');
        created.push(abs);
      }
    }
  });
  afterAll(() => created.forEach((p) => rmSync(p)));

  it('外連有本地副本：大圖／卡片各自對應', () => {
    expect(resolveCover(withBoth)).toBe(extCoverPaths(withBoth).full);
    expect(resolveCover(withBoth, 'card')).toBe(extCoverPaths(withBoth).card);
  });

  it('沒有卡片小圖時卡片退用大圖', () => {
    expect(resolveCover(fullOnly, 'card')).toBe(extCoverPaths(fullOnly).full);
  });

  it('外連沒有本地副本：照舊外連', () => {
    expect(resolveCover('https://example.test/not-localized.jpg', 'card')).toBe('https://example.test/not-localized.jpg');
  });

  it('本地路徑須存在；空值與相對路徑回 undefined', () => {
    expect(resolveCover('/favicon.svg')).toBe('/favicon.svg');
    expect(resolveCover('/covers/does-not-exist.webp')).toBeUndefined();
    expect(resolveCover(undefined)).toBeUndefined();
    expect(resolveCover('images/1.png')).toBeUndefined();
  });
});

describe('coverUrlsFromFrontmatter', () => {
  it('只抓 frontmatter 內指定欄位的外連網址（有無引號皆可），不抓正文', () => {
    const md = [
      '---',
      'title: 測試',
      'coverImage: "https://images.unsplash.com/photo-1?w=1080"',
      'heroImage: https://images.pexels.com/photos/2/x.jpeg?w=940',
      'thumbnail: "/covers/local.webp"',
      '---',
      'coverImage: "https://images.unsplash.com/photo-9"',
    ].join('\n');
    expect(coverUrlsFromFrontmatter(md, ['coverImage'])).toEqual(['https://images.unsplash.com/photo-1?w=1080']);
    expect(coverUrlsFromFrontmatter(md, ['heroImage', 'thumbnail'])).toEqual(['https://images.pexels.com/photos/2/x.jpeg?w=940']);
  });
});

describe('wikimediaThumbUrl', () => {
  it('原始檔網址轉成官方 1280 寬縮圖；已是縮圖或非 Wikimedia 回 null', () => {
    expect(wikimediaThumbUrl('https://upload.wikimedia.org/wikipedia/commons/0/07/A_b.jpg')).toBe(
      'https://upload.wikimedia.org/wikipedia/commons/thumb/0/07/A_b.jpg/1280px-A_b.jpg',
    );
    expect(wikimediaThumbUrl('https://upload.wikimedia.org/wikipedia/commons/thumb/b/b1/S.jpg/1280px-S.jpg')).toBeNull();
    expect(wikimediaThumbUrl('https://images.unsplash.com/photo-1?w=1080')).toBeNull();
  });
});
