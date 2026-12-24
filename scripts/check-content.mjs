// 內容守門（去 AI 味）——與 check-design.mjs 同框架，掛進 pnpm build 前置。
// 規則來源：credo audit-ai-tone / appi check-ai-tone / evidence audit-ai-tone / yao style-guide 的跨站交集
// （見記憶 content-no-ai-flavor 的四層檢查表）。站台特化規則（folk 療癒詩／yao 顧問腔／credo 括號）不放這，各站自行擴充。
//
// 【evidencetoday 特化】本檔＝ new-astro-site skill 統一引擎 templates/check-content.mjs 的本站副本；
//   上方核心跨站共用、不改；本站把原 scripts/audit-ai-tone.mjs 的 evidence 特化規則 port 到下方 SITE_* 擴充點
//   （2026-07-21 統一，取代自有 AI 腔 gate；結構/來源類 gate check:myths / check:news 另檔保留）。
//
// 兩級判定：
//   ERROR（擋 build，exit 1）：near-zero 誤判的強 AI 指紋，單一命中即擋。
//   WARN （只印，不擋）：高誤判軟訊號，分「詞彙/句式/結構/語氣」四層；
//     單一檔案跨 ≥3 個不同層級命中 → 升級為 ERROR（記憶鐵則：命中 3 項不同層級才算 AI 味）。
//
// 掃描範圍（grandfather 存量，關鍵）：
//   預設＝只掃「相對 origin/main 的變動檔」（已提交＋工作區＋未追蹤）中的 src/**/*.md(x)；
//     抓不到 git base（CI 淺 checkout）→ 掃 0 檔、exit 0，永不誤擋。
//   `--all`＝全站盤點（永遠 exit 0，供人工普查）。
//   `<file>...`＝只掃指定檔（供 newsroom/產線產文後自檢）。
import { readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { findInternalTraffic } from "./lib/internal-traffic.mjs";

const args = process.argv.slice(2);
const ALL = args.includes("--all");
const fileArgs = args.filter((a) => !a.startsWith("--"));

// ── 強指紋（單一命中即 ERROR） ──
const ERROR_TELLS = [
  ["「不是X，而是Y」下定義", /不是[^。！？\n]{1,30}而是/],
  ["「不僅…更/還/也」排比", /不僅[^。！？\n]{1,30}(更|還|也)/],
  ["「不只是…更是/而是」", /不只是?[^。！？\n]{1,30}(更是|而是)/],
  ["「並非…而是」", /並非[^。！？\n]{1,30}而是/],
  ["「值得注意/一提/關注的是」", /值得(注意|一提|關注|玩味)的是/],
  ["「換句話說」", /換句話說/],
  ["空泛收束語", /(綜上所述|總的來說|總結來說|總而言之|歸根結底|整體而言)/],
  ["「真正的問題/關鍵是」", /真正的[^。，、\n]{0,8}(問題|挑戰|關鍵|價值)(是|在於)/],
  ["「隨著/伴隨…的發展」開場公式", /(隨著|伴隨)[^。！？\n]{1,20}的?(發展|普及|進步|到來|興起)[，,]/],
  ["「在…的今天」", /在[^。！？\n]{1,16}的今天/],
  ["拔高套語", /(至關重要|不可或缺|舉足輕重)/],
  ["模糊引用（無出處）", /(研究顯示|有研究指出|多項研究指出|國外研究發現|臨床研究指出|專家認為|學者認為|普遍認為|業界普遍|有文獻(表示|指出))/],
];

// 模板化開頭（只驗正文第一句；當開頭時是 near-zero 誤判 → ERROR）
const BANNED_OPENINGS = [
  /^我[^們]/, /^我$/, /^老實(講|說)/, /^最近[，,]?\s*有(讀者|客戶|朋友|人)/,
  /^在這個/, /^隨著/, /^近年來/,
];

// ── 軟訊號（分層累積；跨 ≥3 層才擋） ──
const WARN_LAYERS = {
  詞彙: [
    ["賦能/助力/底層邏輯類", /(賦能|助力|底層邏輯|頂層設計)/],
    ["化繁為簡/息息相關/不謀而合", /(化繁為簡|息息相關|不謀而合)/],
    ["結構性/系統性堆疊", /(結構性|系統性)(根源|缺口|問題|矛盾|挑戰|斷層)/],
  ],
  句式: [
    ["破折號下定義", /[—―]{1,3}|(?<![-!])--(?!-)/],
    ["三段對仗排比", /針對[^，。\n]{1,20}，[^，。\n]{0,30}針對/],
    ["「這是一個X，也是一個Y」", /這(是|既是)一個[^，。\n]{2,14}，也是一個/],
  ],
  結構: [
    ["首先…其次…最後", /首先[\s\S]{0,200}其次[\s\S]{0,200}最後/],
    ["讓我們/不妨/你是否曾", /(讓我們|不妨|你是否曾|相信透過|希望本文)/],
  ],
  語氣: [
    ["拔高收尾（正是/才是…關鍵）", /(正是|才是)[^。，、\n]{0,22}(的關鍵|關鍵所在|所在)/],
    ["自我辯白腔", /(危言聳聽|老實承認|坦白(說|講)|說白了)/],
    ["燈塔/見證/里程碑", /(的燈塔|重要里程碑|的見證(?!人))/],
  ],
};

// ── 站台特化擴充（各站把自己舊 gate 的規則 port 到這；上方核心跨站共用、不改，保證單一引擎） ──
// 範例：credo 全形括號旁白 → SITE_ERROR_TELLS.push(["括號旁白", /（[^）]*）/]);
//       yao 顧問腔 → SITE_WARN_LAYERS.詞彙.push(["顧問腔", /本質上[是為]|整體邏輯(是|在於)/]);
//       folk 療癒詩 → SITE_ERROR_TELLS.push(["療癒腔", /放下了|釋懷了|照亮彼此/]);
//
// 【evidencetoday port 自舊 audit-ai-tone.mjs（只補「核心沒有、evidence 舊 gate 有」者，核心已涵蓋者不重複）】
const SITE_ERROR_TELLS = [
  // 模糊引用·醫療特化（vague-reference）：核心已有 研究顯示/有研究指出/多項研究指出/國外研究發現/
  //   臨床研究指出/專家認為/學者認為/有文獻(表示|指出)；下列為 evidence 舊 gate 額外的醫療腔模糊引用。
  ["模糊引用（醫療特化，無出處）", /(某研究指出|文獻回顧|研究者觀點|摘自臨床生化教學文獻)/],
  // AI 感句型（ai-phrase，全文攔截）：evidence 舊 gate 有、核心未涵蓋者。
  ["「這件事值得說清楚」", /這件事值得說清楚/],
  ["「我一直覺得」（正文）", /我一直覺得/],
  ["「老實講/說」（正文，非僅開頭）", /老實(講|說)/],
  ["「有人說」（模糊歸因）", /有人說/],
  // 作者假借第一人稱自證經驗（我觀察／我在臨床）是 AI 量產文最常見口氣；舊 gate 由開頭擴為全文攔截
  //   （見 2026-07-21 SEO/AEO 稽核：大量出現在第 2、3 段）。讀者/引述語氣的「我發現／我最近」不在此列。
  ["第一人稱自證經驗（我觀察/我在臨床）", /(我觀察|我在臨床)/],
];
const SITE_WARN_LAYERS = { 詞彙: [], 句式: [], 結構: [], 語氣: [] };
// evidence 舊 gate 的模板化開頭「朋友最常問我/朋友常問我」；核心 BANNED_OPENINGS 已含 我…／老實講／最近有讀者。
const SITE_BANNED_OPENINGS = [/^朋友(最常|常)問我/];
// 舊 gate 的 raw-enum（meta-analysis/rct/observational/animal/in-vitro）刻意「不 port」：舊 gate 本就只警告不擋，
//   且多數命中是 references 的合法 type: schema 值與正文研究類型用詞（前台已由 src/utils/evidence-labels.ts 中文化），
//   放進 WARN 層反而可能湊足「跨 ≥3 層」誤升級為 ERROR。故略過（見交付回報）。
// 站台可在此加白名單（命中不算違規）。預設空。例：credo 法律用語 /民國\d+年/、/第\d+條/。
const ALLOW = [];

// 合併核心＋站台特化
for (const t of SITE_ERROR_TELLS) ERROR_TELLS.push(t);
for (const [layer, tells] of Object.entries(SITE_WARN_LAYERS))
  for (const t of tells) (WARN_LAYERS[layer] ||= []).push(t);
for (const re of SITE_BANNED_OPENINGS) BANNED_OPENINGS.push(re);

// ── 只留正文：遮掉 frontmatter / fenced code / inline code / 連結URL / HTML，保留行結構 ──
function proseMask(raw) {
  const lines = raw.split("\n");
  let inFence = false, fmEnd = -1;
  if (lines[0]?.trim() === "---") {
    for (let i = 1; i < lines.length; i++) if (lines[i].trim() === "---") { fmEnd = i; break; }
  }
  return lines.map((line, i) => {
    if (fmEnd >= 0 && i <= fmEnd) return "";
    if (/^\s*```/.test(line)) { inFence = !inFence; return ""; }
    if (inFence) return "";
    return line
      .replace(/`[^`]*`/g, " ")            // inline code
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1") // 連結/圖：留文字去 URL
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " ");
  });
}

function firstProseSentence(masked) {
  for (const line of masked) {
    const t = line.trim().replace(/^#+\s*/, "").replace(/^[-*>]\s*/, "");
    if (t) return t;
  }
  return "";
}

function scanFile(file) {
  if (!existsSync(file)) return { errors: [], warns: [] };
  const raw = readFileSync(file, "utf8");
  const masked = proseMask(raw);
  const whole = masked.join("\n");
  const errors = [], warns = [];
  // 站內流量數字（GA4／GSC）只供選題，不得出現在文章裡。連 frontmatter 一起掃，見該模組檔頭。
  for (const h of findInternalTraffic(raw)) errors.push({ loc: `${file}:${h.line}`, label: h.label, text: h.text });
  const allowed = (s) => ALLOW.some((re) => re.test(s));

  masked.forEach((line, i) => {
    if (!line.trim() || allowed(line)) return;
    for (const [label, re] of ERROR_TELLS)
      if (re.test(line)) errors.push({ loc: `${file}:${i + 1}`, label, text: line.trim() });
  });

  const first = firstProseSentence(masked);
  if (BANNED_OPENINGS.some((re) => re.test(first)))
    errors.push({ loc: `${file}:開頭`, label: "模板化開頭", text: first.slice(0, 40) });

  const hitLayers = new Set();
  for (const [layer, tells] of Object.entries(WARN_LAYERS))
    for (const [label, re] of tells) {
      const m = re.exec(whole);
      if (m) { warns.push({ file, layer, label, text: m[0].slice(0, 30) }); hitLayers.add(layer); }
    }
  // 跨 ≥3 層 → 整檔升級為 ERROR
  if (hitLayers.size >= 3) {
    errors.push({ loc: file, label: `AI 味跨 ${hitLayers.size} 層（${[...hitLayers].join("/")}）`, text: "軟訊號累積達鐵則門檻" });
  }
  return { errors, warns };
}

function targetFiles() {
  if (fileArgs.length) return fileArgs.filter((f) => /\.mdx?$/.test(f));
  const run = (cmd) => { try { return execSync(cmd, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return null; } };
  if (ALL) {
    // 不要在這裡用帶引號的 pathspec。`execSync` 在 Windows 走 cmd.exe，單引號是字面字元，
    // git 會收到 `'src/**/*.md'` 這個含引號的字串而比對到 0 個檔——於是全站盤點靜默空轉，
    // 而且因為 --all 恆 exit 0，看起來永遠是「通過」。過濾交給 JS，跨 shell 都安全。
    const out = run("git ls-files src");
    return out ? out.split("\n").filter((f) => /^src\/.*\.mdx?$/.test(f)) : [];
  }
  // CI 直推 main 時 origin/main 就是 HEAD，merge-base 的 diff 必然為空、守門空轉。
  // CI 會帶 GATE_BASE_SHA（＝ push 事件的 github.event.before），改比對「這次 push 帶進來的檔案」。
  // 為什麼需要：有一條發文路徑完全不經本機 build（repo 外的工具透過 GitHub API 直接提交），
  // 對它而言 CI 是唯一的關卡。詳見 check-spec.mjs 的 gateBase() 註解。
  const envSha = (process.env.GATE_BASE_SHA || "").trim();
  const useEnv = /^[0-9a-f]{40}$/.test(envSha) && !/^0+$/.test(envSha) && run(`git cat-file -t ${envSha}`) === "commit";
  const base = useEnv ? envSha : run("git merge-base origin/main HEAD");
  if (!base) { console.log("內容守門：抓不到 git base（origin/main），跳過變動掃描。"); return null; }
  const sets = [
    run(`git diff --name-only --diff-filter=ACMR ${base} HEAD`),
    run("git diff --name-only --diff-filter=ACMR HEAD"),
    run("git ls-files --others --exclude-standard"),
  ];
  const files = [...new Set(sets.filter(Boolean).join("\n").split("\n"))]
    .filter((f) => /^src\/.*\.mdx?$/.test(f));
  return files;
}

/* ── 站台特化：密度型訊號（2026-08-07）──────────────────────────────
 * 上方的 WARN_LAYERS 是「有沒有出現」的比對，一個檔案命中一次就記一筆。那種形狀抓不到
 * 「這個寫法本身合法，但用得太密」——而 AI 腔最明顯的一種就是這樣：破折號。
 *
 * 2026-08-07 全站實測：384 篇裡有 235 篇用過破折號，articles 有 84% 的檔案在用、
 * 每篇中位數 4 次，最多一篇 15 次。破折號是合法的中文標點，出現一次不代表什麼；
 * 但每千字四五次就是可辨識的語氣習慣，而那正是讀者與 Google 會感覺到「機器寫的」的地方。
 *
 * 所以判準改成密度，不是有無。門檻 2.0（每千字）取自上面的分佈——中位數約 1.0，
 * 超過兩倍才點名，避免把正常用法一起罵進去。只發 WARN 不擋：這是風格訊號，
 * 不是錯誤，該由編輯決定改不改。
 */
const DENSITY_TELLS = [
  { label: "破折號", re: /——|―――|—(?!—)/g, per1000: 2.0 },
];

function densityWarns(file, masked) {
  const text = masked.join("").replace(/\s/g, "");
  if (text.length < 500) return [];
  const out = [];
  for (const { label, re, per1000 } of DENSITY_TELLS) {
    const n = (text.match(re) || []).length;
    const d = (n / text.length) * 1000;
    if (d > per1000)
      out.push({ file, layer: "密度", label: `${label}密度 ${d.toFixed(1)}/千字（門檻 ${per1000}）`, text: `${n} 次 / ${text.length} 字` });
  }
  return out;
}

const files = targetFiles();
if (files === null) process.exit(0); // 無 git base，安全放行
if (!files.length) { console.log("內容守門：無變動的 .md/.mdx 內容檔。"); process.exit(0); }

let errors = [], warns = [];
for (const f of files) {
  const r = scanFile(f);
  errors.push(...r.errors);
  warns.push(...r.warns);
  // 密度訊號不併入 hitLayers 的「跨 ≥3 層升級」計算——它是風格強度不是 AI 指紋，
  // 用它去湊門檻會把正常的長文誤擋。
  if (existsSync(f)) warns.push(...densityWarns(f, proseMask(readFileSync(f, "utf8"))));
}

if (warns.length) {
  console.error(`內容守門 WARN（軟訊號 ${warns.length}，未達 3 層不擋）：`);
  for (const w of warns) console.error(`  · [${w.layer}] ${w.file}：${w.label}（${w.text}）`);
}
if (errors.length) {
  console.error(`\n內容違規 ${errors.length} 處${ALL ? "（全站盤點，不擋）" : "（擋 build）"}：`);
  for (const e of errors) console.error(`  ✗ ${e.loc} ${e.label}：${e.text}`);
  console.error(`\n改法見記憶 content-no-ai-flavor：AI 出初稿、人味靠最後 20% 手動微調。`);
  if (errors.some((e) => /流量數字|搜尋量變化/.test(e.label))) console.error("站內流量數字：整句刪掉，改以研究、公告或事件本身開頭；要談搜尋熱度，只能引用讀者查得到的公開資料並附連結。");
  if (!ALL) process.exit(1);
  // --all 恆 exit 0（人工普查用），但**不能因此謊報**。2026-09-21 以前這裡會把 ERROR 整批丟掉、
  // 然後印「無 AI 味 ERROR」——盤點工具回報一個它根本沒在看的結論，比沒有工具更糟。
  const nFiles = new Set(errors.map((e) => String(e.loc).split(":")[0])).size;
  console.log(`\n全站盤點完成：掃 ${files.length} 檔，內容 ERROR ${errors.length} 處（分布於 ${nFiles} 檔），WARN ${warns.length} 則。`);
  process.exit(0);
}
console.log(`內容守門通過：掃 ${files.length} 檔，無 ERROR${warns.length ? `（${warns.length} 則 WARN 見上）` : ""}。`);
