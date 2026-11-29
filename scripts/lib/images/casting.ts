/**
 * casting.ts —— 擬真照的固定選角名單＋場景名單，程式輪替，避免整面圖牆撞臉。
 *
 * 為什麼存在（2026-10-07 站主：「圖片裡的人物相似度蠻高，在整片的圖片牆上常常會看到相似的人物」）：
 * 把最近 60 張封面排在一起看，同一位「三四十歲、及肩深色微捲髮、針織開衫、手托下巴」的女性
 * 出現二十幾次，同一位「三十出頭旁分短髮、丹寧襯衫」的男性十幾次，場景幾乎都是
 * 「落地窗＋窗外台北 101＋木桌筆電盆栽」。成因是 prompt 寫手只拿到一個理想化的選角基準
 *（保養得宜、淡雅妝感、從容自信），而且每張圖各生各的、沒有任何一步記得最近用過誰。
 *
 * 做法：
 * - 選角權在程式：每次展開 prompt 前，從名單挑「最久沒用過」的一批候選（帶一點隨機，
 *   同一篇幾張圖並行展開時才不會拿到同一個人），寫手**只能從候選裡挑**、照角色卡寫外貌。
 * - 場景同理：給一批最久沒用的場景候選，寫手挑一個或寫跟主題直接相關的場景，
 *   但**禁止**預設的「落地窗＋台北 101」。
 * - 實際用了誰、哪個場景，記進 budget/_images/casting-usage.json（讀改寫走 withMutex，紅線 A7）。
 *
 * 名單人數：站主要求至少 30 人（日更好幾篇，人少很快就撞）。新增角色直接往 CAST 加，
 * 測試會擋重複 id 與人數下限。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { getProjectRoot } from '../paths.js';
import { withMutex } from '../mutex.js';
import { faceCatalog, HAIR_EN, HAIR_ZH } from './face-library.js';

export interface CastMember {
  id: string;
  /** 給寫手看的一行摘要（中文），用來判斷適不適合這篇 */
  label: string;
  /** 照抄進 prompt 的外貌描述（英文）：臉型、髮型、特徵、身形、慣常穿著色系 */
  look: string;
  /** 圖庫臉的 id（face-library.ts）：有值＝生圖時附上這張臉的照片，長相以照片為準 */
  faceRef?: string;
}

export const CAST: CastMember[] = [
  // ── 兒童與青少年 ──
  { id: 'kid-girl-7', label: '7 歲女孩、齊瀏海短鮑伯', look: 'a 7-year-old Taiwanese girl with a short bob haircut and straight blunt bangs, round cheeks, bright curious eyes, wearing a mustard-yellow cotton T-shirt' },
  { id: 'kid-boy-8', label: '8 歲男孩、刺蝟短髮、門牙缺一顆', look: 'an 8-year-old Taiwanese boy with spiky short hair, a gap-toothed grin with one missing front tooth, slightly sunburned skin, wearing a navy striped polo shirt' },
  { id: 'kid-girl-10', label: '10 歲女孩、雙辮子、圓框眼鏡', look: 'a 10-year-old Taiwanese girl with two neat braids and small round wire-frame glasses, slender, wearing a light denim pinafore over a white tee' },
  { id: 'kid-boy-11', label: '11 歲男孩、偏胖、平頭', look: 'an 11-year-old Taiwanese boy with a buzz cut, a chubby build and rosy cheeks, wearing an oversized olive-green hoodie' },
  { id: 'teen-girl-15', label: '15 歲女生、高馬尾、運動型', look: 'a 15-year-old Taiwanese girl with a high ponytail, athletic build, tanned skin, wearing a school PE jacket in navy and white' },
  { id: 'teen-boy-16', label: '16 歲男生、蓬鬆中長髮、細框眼鏡', look: 'a 16-year-old Taiwanese boy with fluffy medium-length hair falling over his forehead and thin black-rimmed glasses, lanky, wearing a grey crewneck sweatshirt' },
  // ── 二十幾歲 ──
  { id: 'w20-pixie', label: '24 歲女性、極短精靈頭、小雀斑', look: 'a 24-year-old Taiwanese woman with a very short pixie cut, light freckles across the nose, petite, wearing a rust-orange oversized shirt' },
  { id: 'w20-bob-glasses', label: '27 歲女性、下巴長度直髮、粗框眼鏡', look: 'a 27-year-old Taiwanese woman with a sleek chin-length straight bob and chunky tortoiseshell glasses, wearing a crisp white button-up with rolled sleeves' },
  { id: 'm20-undercut', label: '25 歲男性、兩側推高、細鬍渣', look: 'a 25-year-old Taiwanese man with an undercut hairstyle and light stubble, slim, wearing a black bomber jacket over a white tee' },
  { id: 'm20-curly', label: '28 歲男性、自然捲短髮、圓臉', look: 'a 28-year-old Taiwanese man with naturally curly short hair and a round friendly face, stocky build, wearing a forest-green work shirt' },
  // ── 三十幾歲 ──
  { id: 'w30-longstraight', label: '33 歲女性、及腰黑直長髮、高個子', look: 'a 33-year-old Taiwanese woman with waist-length straight black hair tucked behind the ears, tall and slender, wearing a charcoal turtleneck' },
  { id: 'w30-bun-athletic', label: '35 歲女性、低包頭、健身體態', look: 'a 35-year-old Taiwanese woman with hair in a low bun, toned athletic build, tanned, wearing a sage-green athletic zip jacket' },
  { id: 'w30-short-layer', label: '38 歲女性、耳下短層次髮、微胖', look: 'a 38-year-old Taiwanese woman with an ear-length layered haircut, a soft full-figured build, warm smile lines, wearing a cobalt-blue blouse' },
  { id: 'w30-wolfcut', label: '36 歲女性、狼尾剪、鼻樑高、細長眼', look: 'a 36-year-old Taiwanese woman with a choppy shoulder-grazing wolf cut, a high nose bridge and narrow monolid eyes, medium build, wearing a mustard corduroy overshirt' },
  { id: 'm30-crew-beard', label: '34 歲男性、平頭短髮、落腮短鬍', look: 'a 34-year-old Taiwanese man with a short crew cut and a neatly trimmed full beard, broad-shouldered, wearing a brick-red henley' },
  { id: 'm30-glasses-slim', label: '36 歲男性、金屬細框眼鏡、清瘦', look: 'a 36-year-old Taiwanese man with neatly combed-back hair and thin gold-rimmed glasses, lean, wearing a light grey knit polo' },
  { id: 'm30-indigenous', label: '37 歲原住民男性、深膚色、濃眉', look: 'a 37-year-old Taiwanese Indigenous (Amis) man with deep bronze skin, thick eyebrows and short wavy hair, muscular, wearing a mustard work jacket' },
  { id: 'm30-tall-heavy', label: '39 歲男性、壯碩高大、寸頭', look: 'a 39-year-old Taiwanese man, tall and heavy-set, with a very short buzz cut and a gentle expression, wearing a navy fleece vest over a plaid shirt' },
  // ── 四十幾歲 ──
  { id: 'w40-silverstreak', label: '44 歲女性、短髮帶一撮挑白、俐落', look: 'a 44-year-old Taiwanese woman with a sharp asymmetric short cut with a natural silver streak, angular face, wearing a camel blazer' },
  { id: 'w40-perm', label: '47 歲女性、蓬鬆小捲燙、圓臉', look: 'a 47-year-old Taiwanese woman with a voluminous tight perm, round face with laugh lines, plump build, wearing a floral print blouse in coral and white' },
  { id: 'w40-ponytail-run', label: '42 歲女性、低馬尾、跑者體態', look: 'a 42-year-old Taiwanese woman with a low ponytail, lean runner\'s build, sun-kissed skin, wearing a lavender running top' },
  { id: 'm40-receding', label: '45 歲男性、髮線後退、啤酒肚', look: 'a 45-year-old Taiwanese man with a receding hairline, a slight beer belly and kind eyes, wearing a beige short-sleeve shirt' },
  { id: 'm40-greytemples', label: '48 歲男性、兩鬢斑白、方臉', look: 'a 48-year-old Taiwanese man with greying temples, a square jaw and deep-set eyes, wearing a dark olive field jacket' },
  { id: 'm40-chef', label: '43 歲男性、光頭、手臂結實', look: 'a 43-year-old Taiwanese man with a shaved head and strong forearms, medium build, wearing a white chef jacket or a dark apron depending on scene' },
  // ── 五十幾歲 ──
  { id: 'w50-greybob', label: '55 歲女性、自然灰白鮑伯、細框眼鏡', look: 'a 55-year-old Taiwanese woman with a natural grey-white bob and thin red-framed reading glasses, slim, wearing a teal linen tunic' },
  { id: 'w50-shortcurl', label: '58 歲女性、短捲髮、豐腴', look: 'a 58-year-old Taiwanese woman with short curly black hair, full-figured, cheerful round face, wearing a maroon cardigan over a cream top' },
  { id: 'm50-moustache', label: '53 歲男性、八字鬍、中等身材', look: 'a 53-year-old Taiwanese man with a neat moustache and side-parted salt-and-pepper hair, average build, wearing a navy blue windbreaker' },
  { id: 'm50-farmer', label: '57 歲男性、曬黑、皺紋深、農務體格', look: 'a 57-year-old Taiwanese man with deeply tanned weathered skin, crow\'s feet and a wiry strong build, wearing a faded khaki work shirt' },
  // ── 六十歲以上 ──
  { id: 'w60-whitebun', label: '66 歲女性、白髮盤髻、清瘦', look: 'a 66-year-old Taiwanese woman with white hair pinned in a bun, slender and upright, gentle wrinkles, wearing a soft blue qipao-collar jacket' },
  { id: 'w60-shortgrey-glasses', label: '68 歲女性、灰色短髮、老花眼鏡掛胸前', look: 'a 68-year-old Taiwanese woman with short grey hair and reading glasses hanging on a beaded chain, plump, wearing a mauve knit vest' },
  { id: 'w70-cane', label: '76 歲女性、白短髮、拄拐杖、駝背', look: 'a 76-year-old Taiwanese woman with short white hair, a slightly stooped posture and a wooden walking cane, wearing a warm brown padded jacket' },
  { id: 'm60-bald', label: '64 歲男性、頂上微禿、白鬍子短', look: 'a 64-year-old Taiwanese man, balding on top with a short white beard, stocky, wearing a checked flannel shirt in grey and blue' },
  { id: 'm60-cap', label: '69 歲男性、鴨舌帽、瘦高', look: 'a 69-year-old Taiwanese man in a flat cap, tall and thin with hollow cheeks, wearing a beige vest over a white shirt' },
  { id: 'm70-wheelchair', label: '78 歲男性、坐輪椅、白髮稀疏', look: 'a 78-year-old Taiwanese man with sparse white hair seated in a wheelchair, thin, wearing a dark green cardigan' },
  // ── 專業人員造型（依場景換裝） ──
  { id: 'pro-w-doctor', label: '41 歲女醫師／治療師、短直髮、白袍或制服', look: 'a 41-year-old Taiwanese woman clinician with short straight hair tucked behind one ear and no makeup-heavy look, focused eyes, wearing a white coat or navy scrubs as the scene requires' },
  { id: 'pro-m-doctor', label: '52 歲男醫師／治療師、灰髮、白袍或制服', look: 'a 52-year-old Taiwanese male clinician with short grey hair and rimless glasses, calm expression, wearing a white coat or dark polo uniform as the scene requires' },
];

/** 圖庫臉角色的 id 前綴（後接圖庫 id） */
export const LIB_PREFIX = 'lib-';

/**
 * 圖庫臉角色（2026-11-17 站主：「務必要把所有女性都加進來」）——目錄裡每一張都是一位角色。
 * 長相不寫成文字，寫成「參考照裡的那位」：生圖時程式會把照片附上去（見 cast-session.ts）。
 */
export const LIBRARY_CAST: CastMember[] = faceCatalog().items.map(f => ({
  id: `${LIB_PREFIX}${f.id}`,
  label: `20 多歲女性、${HAIR_ZH[f.hair]}（圖庫臉：生成時附上她的照片，長相以照片為準）`,
  look: `the young East Asian woman in her twenties shown in reference photo [${LIB_PREFIX}${f.id}], with ${HAIR_EN[f.hair]} `
    + '(reproduce exactly her face, facial features and hairstyle from the reference photo; dress her as the scene requires)',
  faceRef: f.id,
}));

const ALL_CAST_BY_ID = new Map<string, CastMember>([...CAST, ...LIBRARY_CAST].map(c => [c.id, c]));
/** 依 id 找角色（文字角色＋圖庫臉） */
export function castById(id: string): CastMember | undefined {
  return ALL_CAST_BY_ID.get(id);
}

export interface Scene { id: string; label: string; look: string }

/** 場景名單。刻意沒有「落地窗＋城市天際線」：那是過去幾十張的預設，要它就得寫成跟主題直接相關的理由 */
export const SCENES: Scene[] = [
  { id: 'clinic-room', label: '台式診間', look: 'a compact Taiwanese clinic consultation room with an exam bed, a small desk and a wall-mounted light, clean and practical' },
  { id: 'rehab-gym', label: '復健／物理治療室', look: 'a physical therapy room with parallel bars, exercise mats and therapy equipment' },
  { id: 'pharmacy', label: '社區藥局櫃台', look: 'a neighborhood Taiwanese community pharmacy counter with shelves of packaged medicine (no readable brand names)' },
  { id: 'traditional-market', label: '傳統市場攤位', look: 'a lively Taiwanese traditional wet market stall with fresh vegetables and hanging lamps' },
  { id: 'home-kitchen', label: '公寓小廚房', look: 'a small, lived-in Taiwanese apartment kitchen with a gas stove, tiled backsplash and a rice cooker' },
  { id: 'dining-table', label: '家中餐桌', look: 'a family dining table in an older Taiwanese apartment with a round tray of dishes and plastic stools' },
  { id: 'living-room-old', label: '老公寓客廳', look: 'a cozy older Taiwanese apartment living room with a wooden sofa, family photos and a ceiling fan' },
  { id: 'bedroom-night', label: '夜晚臥室', look: 'a dim bedroom at night lit by a warm bedside lamp' },
  { id: 'neighborhood-park', label: '社區公園', look: 'a Taiwanese neighborhood park with banyan trees, a walking path and exercise equipment' },
  { id: 'riverside-path', label: '河濱步道', look: 'a riverside bike and walking path with a grassy bank under a soft morning sky' },
  { id: 'school-classroom', label: '國小教室', look: 'a Taiwanese elementary school classroom with wooden desks, a green chalkboard and children\'s drawings on the wall' },
  { id: 'community-center', label: '社區活動中心', look: 'a community activity center room with folding tables, stacked chairs and a bulletin board' },
  { id: 'church-hall', label: '小教會課後教室', look: 'a small church fellowship hall used as an after-school room, with long tables and simple art supplies' },
  { id: 'art-studio', label: '畫室／工作坊', look: 'a bright art workshop with easels, paint-stained tables and jars of brushes' },
  { id: 'museum-gallery', label: '美術館展廳', look: 'a quiet museum gallery with framed paintings and soft track lighting' },
  { id: 'office-openplan', label: '一般辦公室', look: 'an ordinary open-plan office with cubicle partitions, fluorescent lighting and stacked files' },
  { id: 'meeting-room', label: '小會議室', look: 'a small meeting room with a whiteboard (blank) and a laminate table' },
  { id: 'cafe-corner', label: '巷弄咖啡店', look: 'a narrow Taiwanese alley cafe with a wooden counter and potted plants by the door' },
  { id: 'mrt-platform', label: '捷運月台／車廂', look: 'a Taipei MRT platform or train carriage with handrails and commuters in the background' },
  { id: 'convenience-store', label: '便利商店', look: 'a Taiwanese convenience store aisle with snacks and a drinks fridge (no readable brand names)' },
  { id: 'gym-studio', label: '健身房／韻律教室', look: 'a fitness studio with mirrors, dumbbells and yoga mats' },
  { id: 'lab-bench', label: '實驗室工作台', look: 'a research lab bench with microscopes, pipettes and sample racks' },
  { id: 'server-room', label: '機房／工程現場', look: 'a data center aisle or engineering workshop with racks and cable trays' },
  { id: 'farm-field', label: '農田／戶外工作', look: 'an open rural Taiwanese farm field or orchard under natural daylight' },
];

const USAGE_FILE = () => path.join(getProjectRoot(), 'budget', '_images', 'casting-usage.json');
interface Usage { cast: Record<string, number>; scene: Record<string, number> }

async function readUsage(): Promise<Usage> {
  try {
    const u = JSON.parse(await fs.readFile(USAGE_FILE(), 'utf-8')) as Partial<Usage>;
    return { cast: u.cast ?? {}, scene: u.scene ?? {} };
  } catch { return { cast: {}, scene: {} }; }
}

/**
 * 最久沒用的前 pool 個裡隨機抽 n 個。
 * 隨機是為了同一篇的幾張圖**並行**展開時不會拿到同一批（它們讀到的是同一份用量紀錄）。
 */
export function pickLeastRecent<T extends { id: string }>(items: T[], used: Record<string, number>, n: number, pool: number, rand = Math.random): T[] {
  const sorted = [...items].sort((a, b) => (used[a.id] ?? 0) - (used[b.id] ?? 0) || (rand() - 0.5));
  const head = sorted.slice(0, Math.max(n, Math.min(pool, sorted.length)));
  for (let i = head.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [head[i], head[j]] = [head[j], head[i]]; }
  return head.slice(0, n);
}

export interface CastingOffer {
  cast: CastMember[];
  scenes: Scene[];
  /** 本篇已經出場的角色（同一個角色之後每張圖都必須沿用，不可換人） */
  roster?: CastMember[];
  /** 這一格上一版用的角色（重生時沿用，除非退回原因就是人物本身） */
  previous?: string[];
}

/**
 * 這張圖的候選選角與候選場景。
 * 圖庫臉另外給一批（nLib 位）：圖庫有一千多張，混進同一個池子會把文字角色擠光，
 * 每篇都只剩年輕女性可選。分開給，年齡與性別的多樣性才保得住。
 */
export async function offerCasting(nCast = 10, nScenes = 6, nLib = 5): Promise<CastingOffer> {
  const u = await readUsage();
  return {
    cast: [
      ...pickLeastRecent(CAST, u.cast, nCast, nCast * 2),
      ...pickLeastRecent(LIBRARY_CAST, u.cast, nLib, nLib * 8),
    ],
    scenes: pickLeastRecent(SCENES, u.scene, nScenes, nScenes * 2),
  };
}

/** 記下實際用了誰、哪個場景（只記名單上認得的 id） */
export async function recordCasting(castIds: string[], sceneId?: string): Promise<void> {
  const known = ALL_CAST_BY_ID;
  const knownScene = new Set(SCENES.map(s => s.id));
  const ids = castIds.filter(id => known.has(id));
  if (!ids.length && !(sceneId && knownScene.has(sceneId))) return;
  await withMutex('casting-usage', async () => {
    const u = await readUsage();
    const now = Date.now();
    for (const id of ids) u.cast[id] = now;
    if (sceneId && knownScene.has(sceneId)) u.scene[sceneId] = now;
    await fs.mkdir(path.dirname(USAGE_FILE()), { recursive: true });
    await fs.writeFile(USAGE_FILE(), JSON.stringify(u, null, 2) + '\n');
  });
}

/** 寫手 prompt 裡的選角／場景段落 */
export function castingBlock(offer: CastingOffer): string {
  const line = (c: CastMember) => `- [${c.id}] ${c.label}｜外貌：${c.look}`;
  const roster = offer.roster?.length
    ? `本篇已經出場的角色（🔴 同一篇文章裡同一個人物**必須沿用這裡的角色**，不可以換成別人；畫面需要的人物跟其中某位是同一個人時，直接用他）：
${offer.roster.map(line).join('\n')}
${offer.previous?.length ? `這一格上一版用的是 ${offer.previous.map(id => `[${id}]`).join('、')}，重寫時沿用同一位，除非退回原因就是人物本身。\n` : ''}
只有畫面需要一個**本篇還沒出場的新人物**時，才從下面的候選挑。

`
    : '';
  return `${roster}選角（**只能從下列候選挑**，依文章讀者群與畫面需要挑 1–3 位；照「外貌」那段寫，不要改成別的長相）：
${offer.cast.map(line).join('\n')}
標示「圖庫臉」的角色是二十幾歲的年輕女性，只在畫面需要這個年紀的女性時選；外貌那段照抄，臉由程式附上的照片決定。

場景（從下列候選挑一個；只有當文章主題明確需要別的場景時才自訂，且要跟主題直接相關）：
${offer.scenes.map(s => `- [${s.id}] ${s.label}｜${s.look}`).join('\n')}
禁止預設的「大片落地窗＋窗外城市天際線／台北 101」背景，除非文章就是在講那個地方。`;
}

/** 寫手自訂的本篇專屬角色 id 前綴 */
export const CUSTOM_PREFIX = 'new-';

/**
 * 從寫手輸出取 CAST: a,b、SCENE: x 與 NEWCAST: 自訂角色，並把這些行從本文剝掉。
 * NEWCAST 格式：`NEWCAST: new-kid5 | 5 歲男孩、短髮 | a 5-year-old Taiwanese boy ...`
 */
export function splitCastingLines(text: string): { text: string; cast: string[]; scene?: string; custom: CastMember[] } {
  let cast: string[] = []; let scene: string | undefined;
  const custom: CastMember[] = [];
  const kept: string[] = [];
  for (const line of text.split('\n')) {
    const nc = line.match(/^\s*NEWCAST\s*[:：]\s*([^|｜]+)[|｜]([^|｜]+)[|｜](.+)$/i);
    if (nc) {
      const id = nc[1].trim().replace(/[[\]`]/g, '').toLowerCase();
      if (new RegExp(`^${CUSTOM_PREFIX}[a-z0-9-]{1,40}$`).test(id) && nc[3].trim().length >= 20) {
        custom.push({ id, label: nc[2].trim(), look: nc[3].trim() });
      }
      continue;
    }
    const c = line.match(/^\s*CAST\s*[:：]\s*(.*)$/i);
    const s = line.match(/^\s*SCENE\s*[:：]\s*([A-Za-z0-9-]+)/i);
    if (c) { cast = c[1].split(/[,，\s]+/).map(x => x.replace(/[[\]]/g, '').trim()).filter(Boolean); continue; }
    if (s) { scene = s[1]; continue; }
    kept.push(line);
  }
  return { text: kept.join('\n').trim(), cast, scene, custom };
}
