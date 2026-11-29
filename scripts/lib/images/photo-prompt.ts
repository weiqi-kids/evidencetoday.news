/**
 * 擬真照專職 prompt 寫手（hero 生成與 scene 用）
 *
 * 導演給的 genPrompt / brief 只有一兩句話，直接餵 gpt-image-2 細節不足。
 * 本模組多一次 sonnet 呼叫，把 brief 展開成「範例級細緻」的完整攝影 prompt：
 * 人物外貌與膚質、服裝配件、姿態表情、場景光線、構圖鏡頭，逐面向具體描述；
 * 再機械套上固定的攝影技術規格串與 Avoid 清單（gpt-image 沒有獨立 negative
 * prompt 參數，避免事項要寫進同一段 prompt）。
 *
 * 展開失敗（CLI 錯誤、兩次都太短）回 null，呼叫端退回原本的短模板組裝——
 * 本模組只提升品質，絕不成為填圖管線的新故障點。
 *
 * writer 附註：runClaudeOnce（claude-cli.ts）是「呼叫目前引擎跑一次純文字」的薄包裝；
 * 我們引擎可切 codex／claude，現在是 codex（gpt-6.1 系列）。model 參數 'sonnet' 是別名，
 * 你那邊換成自己的文字模型呼叫即可。
 */

import { offerCasting, recordCasting, castingBlock, splitCastingLines, type CastingOffer } from './casting.js';
import type { ArticleCast, CastTicket } from './cast-session.js';
import { runClaudeOnce } from './claude-cli.js';

/** 固定攝影技術規格串（品質關鍵詞；鏡頭焦段由展開後的構圖段落決定，這裡保持通用） */
export const PHOTO_TECH_SPEC =
  'Photorealistic, ultra-realistic RAW photo, 8K Ultra HD, HDR, '
  + 'premium lifestyle editorial photography, cinematic photography. '
  + 'Landscape orientation, 3:2 aspect ratio (e.g. 1536x1024). '
  + 'Shot on a full-frame professional mirrorless camera (Sony Alpha A1 class) with a fast prime lens, '
  + 'natural daylight, shallow depth of field, creamy bokeh, global illumination, '
  + 'Kodak Portra 400 style color grading. '
  + 'Natural skin texture with visible pores, realistic hair strands, '
  + 'award-winning photography, masterpiece, best quality.';

/**
 * 硬性條款（亞洲面孔／台灣場景／穿著得體／圖內零文字）——不信任展開結果，一律機械附加。
 *
 * ⚠️ 人物那句改成**條件式**（2026-07-28）：舊版無條件寫「All people MUST be East Asian」，
 * 模型看到就傾向擺人進去——要 flat lay 靜物、要俯拍平鋪的 brief 全被塞了人，
 * 一晚 79 次重生裡有 12 次是這樣來的。現在只有確定要人物時才強制，其餘改成
 * 「若出現人物則必須是東亞面孔」＋「不要自己加人」，locale 保證不變、也不再逼出人。
 */
export const PHOTO_HARD_CLAUSES_WITH_PEOPLE =
  'All people in the image MUST be East Asian (Taiwanese), neatly and naturally presented exactly as described '
  + 'like subjects in a premium lifestyle magazine. Clothing MUST be tasteful and modest — '
  + 'no revealing or suggestive outfits. The setting MUST look like Taiwan. '
  + 'Absolutely NO text, NO captions, NO logos, NO watermarks anywhere in the image.';

/** 明確不要人物（flat lay／靜物／俯拍等） */
export const PHOTO_HARD_CLAUSES_NO_PEOPLE =
  'This image must contain NO people: no faces, no portraits, no human subjects. '
  + 'If a hand or partial limb is genuinely unavoidable for the composition, it must be East Asian. '
  + 'The setting MUST look like Taiwan. '
  + 'Absolutely NO text, NO captions, NO logos, NO watermarks anywhere in the image.';

/** 不確定要不要人物：不逼出人，但若出現必須是東亞面孔 */
export const PHOTO_HARD_CLAUSES_NEUTRAL =
  'Do NOT add people that the brief did not ask for. If any people do appear, they MUST be East Asian '
  + '(Taiwanese), neatly and naturally presented exactly as described, wearing tasteful and modest clothing. '
  + 'The setting MUST look like Taiwan. '
  + 'Absolutely NO text, NO captions, NO logos, NO watermarks anywhere in the image.';

/** 向後相容的別名（既有測試/呼叫端） */
export const PHOTO_HARD_CLAUSES = PHOTO_HARD_CLAUSES_WITH_PEOPLE;

/** 依「這張圖要不要人物」選硬性條款 */
export function hardClausesFor(hasPeople?: boolean): string {
  if (hasPeople === true) return PHOTO_HARD_CLAUSES_WITH_PEOPLE;
  if (hasPeople === false) return PHOTO_HARD_CLAUSES_NO_PEOPLE;
  return PHOTO_HARD_CLAUSES_NEUTRAL;
}

/** Avoid 清單（等價於 negative prompt，寫進 prompt 末尾） */
export const PHOTO_AVOID =
  'Avoid: low quality, blurry, noise, over-processed plastic skin, over-smoothed skin, '
  + 'bad anatomy, wrong body proportions, extra or missing fingers, deformed hands, malformed face, '
  + 'cross-eyed or asymmetrical eyes, bad teeth, duplicate person, mutated limbs, floating objects, '
  + 'overexposed, underexposed, watermark, text, logo, frame, cropped subject, '
  + 'AI artifacts, unnatural pose, unrealistic lighting, the generic hand-on-chin pensive pose, '
  + 'floor-to-ceiling window with city skyline as a default backdrop.';

/** 展開結果的最低字數門檻（英文詞）；低於此視為失敗（退回短模板） */
export const MIN_DETAIL_WORDS = 100;

/** 清掉 markdown 圍欄與前後贅字，只留 prompt 本文 */
export function sanitizeDetail(text: string): string {
  let t = text.trim();
  // 去掉 ```...``` 圍欄（若模型不聽話包了 code block）
  const fence = t.match(/^```[a-z]*\n([\s\S]*?)\n```$/i);
  if (fence) t = fence[1].trim();
  return t;
}

/** 英文詞數（空白切分）達門檻才算合格的展開結果 */
export function detailOk(text: string): boolean {
  return text.split(/\s+/).filter(Boolean).length >= MIN_DETAIL_WORDS;
}

/**
 * 展開後的細節 ＋ 固定技術規格 ＋（依有無人物選的）硬性條款 ＋ Avoid 清單 → 最終 gpt-image prompt。
 * opts.retryHint：上一版被自檢退回的原因，附成硬性修正指令（重生不再是拿同一個 prompt 再賭一次）。
 */
export function composePhotoPrompt(
  detail: string,
  opts: { hasPeople?: boolean; retryHint?: string } = {},
): string {
  const retry = opts.retryHint?.trim()
    ? `\n\nCRITICAL — a previous attempt at this exact image was REJECTED by review for the following reason. `
      + `You MUST fix it in this version while keeping everything else:\n"${opts.retryHint.trim()}"`
    : '';
  return `${PHOTO_TECH_SPEC}\n\n${detail}\n\n${hardClausesFor(opts.hasPeople)}\n\n${PHOTO_AVOID}${retry}`;
}

/** 展開所需的脈絡：導演 brief ＋ 畫面描述 alt ＋（關鍵）這張圖要傳達的訊息 caption ＋ 文章主題 */
export interface PhotoContext {
  /** 導演的 genPrompt / brief（構圖起點） */
  brief: string;
  /** 中文畫面描述（alt） */
  alt: string;
  /** 編輯圖說（這張圖要傳達的訊息；細節都要呼應它） */
  caption?: string;
  /** 文章主題（frontmatter title／description，讓道具與場景扣住內容） */
  articleContext?: string;
}

export function buildWriterPrompt(ctx: PhotoContext, retryHint = false, casting?: CastingOffer): string {
  const retry = retryHint
    ? '\n\n⚠️ 上次輸出太短或格式不符，請務必輸出 150–300 個英文詞的完整 prompt 本文，不要任何說明文字。\n'
    : '';
  const message = ctx.caption?.trim() || ctx.brief;
  const topic = ctx.articleContext?.trim();
  return `你是商業攝影與圖像生成的 prompt 專家。這是一篇文章要用的照片，把拍攝需求展開成一段可直接餵給圖像生成模型的**英文**攝影 prompt。${retry}

最高原則：照片裡**每一個具體細節**（人物的表情神態、動作、手上與周邊的物件、服裝、場景）都必須**服務「這張圖要傳達的訊息」與文章主題**，用來幫讀者看懂內容，不是為了畫面好看而堆砌。與主題無關的細節寧可不寫。
${topic ? `\n文章主題：${topic}` : ''}
這張圖要傳達的訊息（最重要，所有細節都要呼應它）：${message}
拍攝需求（構圖起點）：${ctx.brief}
畫面描述：${ctx.alt}

選角與造型基準：人物是**真實、有生活感、穿著整齊的台灣人**，不是圖庫衛教照裡憔悴、穿鬆垮舊衣的路人；但也**不要每個人都是同一張「雜誌受訪者」臉**——長相、年齡、體型照下面指定的選角卡寫，選角卡沒寫到的不要自己美化成同一型。年齡跟文章讀者群走（乳癌篩檢→40+、更年期→中年、兒少題材→孩子與照顧者）。
${casting ? '\n' + castingBlock(casting) + '\n' : ''}
輸出涵蓋以下面向，具體、視覺化（總長 150–300 個英文詞，連貫段落）：
1. Subject：真實膚質（可見毛孔、自然光澤、不過度磨皮、無塑膠感）；外貌**照選角卡逐字寫**（臉型、髮型、特徵、體型）。人物一律 East Asian (Taiwanese)。**表情與神態要對應上面「要傳達的訊息」**，不愁苦憔悴，也不要每張都同一種從容微笑。若需求不含人物，改寫主體物件的材質與細節。
2. Wardrobe & accessories：服裝寫到**款式、剪裁、材質、顏色**（如 ribbed knit top、tailored linen shirt、soft cashmere cardigan），符合場景（診間→得體有質感的日常穿搭；居家→舒適但有型），**穿著得體、不裸露**。可以有**少量合理的生活感配件**（簡約手錶、細項鍊、小耳環、自然色系美甲）——它們是質感與生活感的來源，前提是不與場景衝突。
3. Props & setting：手上與周邊的物件、以及場景，必須**和文章主題直接相關、能幫讀者看懂主題**（例如飲食主題→相關食材／餐盤；補充品主題→單純的保健食品罐；診間衛教→合理的醫療物件與台式診間）。場景取台灣在地感，環境乾淨明亮有質感。
4. Pose & composition：姿態是**正在做事的動作**、對應訊息（操作、示範、書寫、走動、交談、準備食物…）；**禁止「手托下巴、看著螢幕或紙若有所思」這個預設姿勢**；景別（特寫／半身／全身）、鏡頭焦段與光圈（如 85mm f/1.4）、對焦點（眼睛銳利）、背景自然散景。
5. 拍攝需求裡的其他硬性要求逐一保留。

嚴禁：
- 名牌 logo、與場景衝突的浮誇單品（就醫場景不會有晚宴首飾）、為堆砌而堆砌的無關道具。
- 裸露、暴露、性暗示的穿著或姿態。
- 圖內任何文字、招牌字樣、logo、浮水印。
- 明顯歐美的場景（西文招牌、歐式街景）。
- 「AI generated」等字樣。
輸出格式（務必遵守）：
- 第一行只寫 PEOPLE: yes 或 PEOPLE: no
- 第二行寫 CAST: 用到的選角 id（逗號分隔；沒有人物寫 none）。🔴 畫面裡**每一個看得到臉的人物**都要列進來，不可以有名單外、沒登記的人——沒登記的人程式鎖不住長相，同一篇下一張圖就會換臉
- 第三行寫 SCENE: 用到的場景 id（自訂場景寫 custom）——這張圖的畫面裡是否**應該**出現人物。拍攝需求是靜物特寫、食材平鋪（flat lay）、俯拍擺盤、物件示意這類**不需要人**的畫面就寫 no；需求明講或明顯需要人物入鏡才寫 yes。判斷依據是需求本身，不要為了畫面豐富自行加人。
- 本篇角色與候選都不合適（例如需求要 5 歲孩子、候選只有 11 歲）時，可以自訂本篇專屬角色：每位另起一行 \`NEWCAST: new-<英文小寫短代號> | 中文一句說明（年齡、性別、髮型） | 英文外貌描述（年齡、臉型、髮型、特徵、體型、慣常穿著）\`，並把這個 id 也寫進 CAST。本篇已出場的角色不要重新自訂
- 接下來才是英文 prompt 本文，不要說明、標題、條列編號或 markdown 圍欄。`;
}

/** 展開結果：細節段落 ＋ 這張圖該不該有人物（決定硬性條款怎麼寫） */
export interface ExpandedPhoto {
  detail: string;
  /** 寫手判定畫面「應該」出現人物；解析不到回 undefined（走中性條款） */
  hasPeople?: boolean;
  /** 有帶本篇卡司表時：這張圖的選角 ticket（生圖前取參考臉、生圖後交出成品、最後 done） */
  ticket?: CastTicket;
}

/**
 * 從展開輸出的第一行取出 `PEOPLE: yes|no`，並把該行從細節段落中剝掉。
 * 解析不到就回 undefined——中性條款不逼出人、也不禁止，行為最保守。
 */
export function splitPeopleFlag(text: string): ExpandedPhoto {
  const m = text.match(/^\s*PEOPLE\s*[:：]\s*(yes|no)\b[^\n]*\n?/i);
  if (!m) return { detail: text.trim() };
  return {
    detail: text.slice(m[0].length).trim(),
    hasPeople: m[1].toLowerCase() === 'yes',
  };
}

/**
 * 把 brief（連同 caption／文章主題）展開成扣住內容的細節段落（純細節，不含技術規格與 Avoid，
 * 由 composePhotoPrompt 組裝）＋ 判定該不該有人物。兩次都失敗回 null，呼叫端退回短模板。
 */
export async function expandPhotoPrompt(
  ctx: PhotoContext, model = 'sonnet', cast?: ArticleCast, slot?: string,
): Promise<ExpandedPhoto | null> {
  // 有本篇卡司表：選角排隊，一次只展開一張，後面的看得到前面選了誰（cast-session.ts）
  if (cast) return cast.decide(() => expandOnce(ctx, model, cast, slot));
  return expandOnce(ctx, model);
}

async function expandOnce(
  ctx: PhotoContext, model: string, cast?: ArticleCast, slot?: string,
): Promise<ExpandedPhoto | null> {
  // 選角與場景由程式輪替給候選（casting.ts）；讀不到用量紀錄就照樣給，只是不輪替
  const base = await offerCasting().catch(() => undefined);
  const roster = cast?.roster() ?? [];
  const offer: CastingOffer | undefined = base
    ? { ...base, roster, previous: cast?.previousFor(slot) }
    : undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const out = await runClaudeOnce(buildWriterPrompt(ctx, attempt === 2, offer), model, 180_000);
      const first = splitPeopleFlag(sanitizeDetail(out));
      const cl = splitCastingLines(first.detail);
      const parsed: ExpandedPhoto = { ...first, detail: cl.text };
      if (detailOk(parsed.detail)) {
        const people = parsed.hasPeople !== false;
        await recordCasting(people ? cl.cast : [], cl.scene).catch(() => {});
        if (cast && people) {
          parsed.ticket = cast.claim(cl.cast, slot, cl.custom);
          console.log(`     🎭 #${slot ?? '?'} 選角：${parsed.ticket.cast.join(', ') || '（未登記任何角色）'}`);
        }
        return parsed;
      }
    } catch {
      /* 交給下一輪重試 */
    }
  }
  console.warn('     ⚠️ 擬真照 prompt 展開失敗（兩次），退回短模板');
  return null;
}
