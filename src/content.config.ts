import { defineCollection } from 'astro:content';
import {
  articlesSchema,
  mythsSchema,
  ingredientsSchema,
  podcastsSchema,
  videosSchema,
  newsSchema,
  topicOverviewsSchema,
} from './content.schemas';

// Schema 定義集中在 src/content.schemas.ts（單一真相來源），供 build 與前台編輯器共用。
// 改欄位請改那支，這裡只負責 defineCollection 包裝。

import sceneCovers from './data/scene-covers.json';

// 只替換已核准的封面，保留文章原稿、日期與審閱資料。
const covers = new Map(Object.entries(sceneCovers));
const descriptions: Record<string, string> = {
  "/images/ai/cold-water-boiled-eggs-myth.webp": "女性把帶殼雞蛋放進裝水的不鏽鋼鍋",
  "/images/ai/blood-color-during-draw-health-myth.webp": "戴手套的手拿著密封血液試管",
  "/images/ai/covid-vaccine-autopsy-74-percent-myth.webp": "男子核對兩份研究資料",
  "/images/ai/garlic-detect-aflatoxin-oil-myth.webp": "砧板上的大蒜與食用油",
  "/images/ai/collagen-breast-cancer-growth-myth.webp": "女性手持量匙查看罐中粉末",
  "/images/ai/brown-vs-white-eggs-nutrition-myth.webp": "市場上挑選白殼與褐殼雞蛋",
  "/images/ai/salt-brushing-gum-disease-myth.webp": "洗手台上分開擺放的鹽和牙刷",
  "/images/ai/flu-vaccine-elderly-death-myth.webp": "長者與護理師交談",
  "/images/ai/podcast-ep02.webp": "錄音麥克風、耳機與營養補充品"
};
function scene<T extends { coverImage?: string; title: string }>(data: T): T {
  const image = covers.get(data.coverImage?.replace(/^https:\/\/evidencetoday\.news\//, '/') ?? '');
  if (!image) return data;
  return {
    ...data,
    coverImage: image,
    coverAlt: 'AI 情境示意｜' + (descriptions[image] ?? data.title),
    coverImageCredit: '本日有據 AI 情境示意',
  };
}

export const collections = {
  articles: defineCollection({ type: 'content', schema: articlesSchema.transform(scene) }),
  myths: defineCollection({ type: 'content', schema: mythsSchema.transform(scene) }),
  ingredients: defineCollection({ type: 'content', schema: ingredientsSchema }),
  podcasts: defineCollection({ type: 'content', schema: podcastsSchema.transform(scene) }),
  videos: defineCollection({ type: 'content', schema: videosSchema }),
  news: defineCollection({ type: 'content', schema: newsSchema }),
  'topic-overviews': defineCollection({ type: 'content', schema: topicOverviewsSchema }),
};
