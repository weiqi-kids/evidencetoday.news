#!/usr/bin/env bash
# 自動發布產線・出草稿端（本日有據 evidencetoday.news）
#   draft-cron.sh <articles|ingredients|myths|news|podcast|videos>
#
# ⚠️ 2026-08-06 業主裁示改「直接發佈制」：草稿不再發 Slack 按鈕等人工 ✅，出稿即自動標
#   approved，publish-approved.sh 過完整 gate 後直接發佈，並在頻道貼上線連結。
#   （原「✅ 核准閘」機制的狀態機/暫存區/TTL 全部沿用，只拿掉人工核准那一步。）
#
# 兩類草稿（型別→分流見 gate-lib.sh gate_is_script）：
#   ▸ 頁面型 news/articles/ingredients/myths：比照全管線在 src/content/<type>/ 原地撰寫並跑真 gate
#     （content:audit / 型別 gate / build），過了搬進暫存區 $PENDING_DIR/<type>/<slug>/、自動標 approved、
#     清工作樹；publish-approved.sh 再 cp 進 src→重跑 gate→commit→push 真正發布上站。
#   ▸ 稿件型 podcast/videos：產「給真人錄/拍的稿子」，**不進 repo、不建站內頁、不跑 build**。
#     claude 寫到 repo 外 scratch → wrapper 搬暫存區；目前兩型別皆已停用（2026-07-07）。
#
# 安裝（crontab；UTC 寫死，與既有 cron 錯開。一律經 ops/bootstrap.sh 啟動）：
#   17 22 * * * .../draft-cron.sh news        # 台北每日 06:17（門檻制，不夠不發）
#   30 3  * * 1 .../draft-cron.sh articles    # 台北週一 11:30
#   30 3  * * 2 .../draft-cron.sh podcast     # 台北週二 11:30（1 份講稿）
#   30 3  * * 3 .../draft-cron.sh ingredients # 台北週三 11:30
#   30 3  * * 4 .../draft-cron.sh videos      # 台北週四 11:30（3 份短影音腳本）
#   30 3  * * 5 .../draft-cron.sh myths       # 台北週五 11:30
#
# 除錯（跳過 claude，直接拿一個既有檔當「假草稿」驗證 搬移+發 Slack+meta 全流程）：
#   DRAFT_TEST_FILE=src/content/articles/xxx.mdx .../draft-cron.sh articles
set -uo pipefail

export PATH="/root/.local/bin:/snap/bin:/usr/local/bin:/usr/bin:/bin"
export TZ="Asia/Taipei"
export IS_SANDBOX=1

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=gate-lib.sh
source "$SELF_DIR/gate-lib.sh"

TYPE="${1:-}"
CH="$(gate_channel "$TYPE" 2>/dev/null)" || true
EXT="$(gate_ext "$TYPE" 2>/dev/null)" || true
if [ -z "$TYPE" ] || [ -z "$CH" ] || [ -z "$EXT" ]; then
  echo "[draft] 用法：draft-cron.sh <articles|ingredients|myths|news|podcast|videos>"; exit 2
fi
LABEL="$(gate_label "$TYPE")"
CONTENT_SUBDIR="src/content/$TYPE"
DRAFT_TEST_FILE="${DRAFT_TEST_FILE:-}"
IS_SCRIPT=0; gate_is_script "$TYPE" && IS_SCRIPT=1
# 稿件型專屬：repo 外 scratch（claude 寫稿處）＋近期主題去重 ledger（主機，不進 repo）
SCRATCH=""; USED_TOPICS_FILE="$CONF_DIR/used-topics-$TYPE.txt"
cd "$REPO"

echo "===== [draft:$TYPE] $(date '+%F %T %Z') 開始 ====="
: # main 已由 ops/bootstrap.sh 同步（repo 內腳本勿自我 pull）

# ── 把一個「成品檔」搬進暫存區 + 發按鈕訊息 + 存 Worker + 寫 meta ────────────────────
# 頁面型 src 為已過 gate 的 src/content 檔；稿件型 src 為 scratch 內的稿子。
# 預覽走 /gate/preview（草稿全文存 Worker KV）；核准/退稿走按鈕。
stage_and_notify() {  # <src_content_file>
  local src="$1" slug stagedir id title desc nsrc gateline ts
  slug="$(basename "$src" ".$EXT")"
  stagedir="$PENDING_DIR/$TYPE/$slug"
  mkdir -p "$stagedir"
  cp "$src" "$stagedir/content.$EXT"
  id="$(gate_id "$TYPE" "$slug")"
  title="$(grep -m1 -E '^title:' "$src" | sed -E 's/^title:[[:space:]]*//; s/^["'\'']//; s/["'\'']$//')"
  [ -z "$title" ] && title="$slug"
  desc="$(grep -m1 -E '^(description|excerpt|summary):' "$src" | sed -E 's/^[a-z]+:[[:space:]]*//; s/^["'\'']//; s/["'\'']$//' | cut -c1-200)"
  nsrc="$(grep -cE 'https?://' "$src")"
  gateline="來源約 ${nsrc} 處連結　•　已過 gate：content:audit + build$( [ -n "$(gate_typecheck "$TYPE")" ] && echo " + $(gate_typecheck "$TYPE")" )　•　$(date '+%Y-%m-%d')"

  # 直接發佈制（2026-08-06 業主裁示，取代 Slack ✅ 核准閘）：不發按鈕訊息、不等人工核准。
  # 仍存 Worker（狀態機/預覽頁沿用）→ 直接標 approved；publish cron 過完整 gate 後發佈，
  # 上線時由 publish-approved.sh 直接在頻道貼連結（meta 的 slack_ts 留空＝頻道訊息而非 thread）。
  # Worker 的 PUT /gate/draft 驗證 slack_ts 非空；直接發佈制沒有按鈕訊息，給佔位值 "0"
  # （僅滿足驗證，無人會按按鈕）；meta.json 的 slack_ts 才是通知走向的依據，留空＝發頻道訊息。
  ts=""
  gate_put_draft "$id" "$TYPE" "$slug" "$title" "$desc" "$CH" "0" "$stagedir/content.$EXT" \
    || echo "[draft] ⚠️ $slug 存 Worker 失敗（狀態機沒有條目時 set_state 不會生效，會卡 pending 至 TTL）"
  gate_set_state "$id" "approved" \
    || echo "[draft] ⚠️ $slug 設 approved 失敗，會卡 pending 至 TTL（可手動 gate_set_state 補救）"
  jq -nc \
    --arg id "$id" --arg type "$TYPE" --arg slug "$slug" --arg title "$title" \
    --arg summary "$desc" --arg ch "$CH" --arg ts "" \
    --argjson created "$(date '+%s')" \
    '{id:$id,type:$type,slug:$slug,title:$title,summary:$summary,gate:"audit+build+typecheck",created_ts:$created,channel:$ch,slack_ts:$ts}' \
    > "$stagedir/meta.json"
  echo "[draft] ✅ 已暫存並自動核准（直接發佈制）：$LABEL/$slug"
}

# ── 稿件型（podcast/videos）：把一份稿直接發到頻道當通知（無核准閘、不進 repo、不存 Worker）──
post_script_file() {  # <md_file>
  local f="$1" title body
  title="$(grep -m1 -E '^title:' "$f" | sed -E 's/^title:[[:space:]]*//; s/^["'\'']//; s/["'\'']$//')"
  [ -z "$title" ] && title="$(basename "$f" .md)"
  # 去掉 frontmatter（第 2 個 --- 之後為正文）
  body="$(awk '/^---[[:space:]]*$/{c++; next} c>=2{print}' "$f")"
  if printf '📝 *%s新稿*：%s\n\n%s' "$LABEL" "$title" "$body" | "$REPO/ops/slack-notify.sh" "$CH" >/dev/null; then
    printf '%s\t%s\n' "$(date '+%Y-%m-%d')" "$title" >> "$USED_TOPICS_FILE"
    echo "[draft] ✅ 已發 $LABEL 頻道：$title"
  else
    echo "[draft] ⚠️ 發送失敗：$title（未記 used-topics，下次可能重複）"
  fi
}

# ── 除錯捷徑：拿既有檔當假草稿，驗證 搬移+Slack+meta+（後續 publish）全流程 ──────────
if [ -n "$DRAFT_TEST_FILE" ]; then
  echo "[draft] DRAFT_TEST_FILE 模式：以 $DRAFT_TEST_FILE 當假草稿（不跑 claude）"
  [ -f "$DRAFT_TEST_FILE" ] || { echo "[draft] 找不到 $DRAFT_TEST_FILE"; exit 1; }
  if [ "$IS_SCRIPT" = "1" ]; then post_script_file "$DRAFT_TEST_FILE"; else stage_and_notify "$DRAFT_TEST_FILE"; fi
  echo "===== [draft:$TYPE] 結束（測試模式）====="
  exit 0
fi

# ── 撰寫 prompt（型別專屬選題 + 共用撰寫/gate + 「存檔不發布」結尾）─────────────────────
# 共用語感／YMYL 鐵則（頁面型與稿件型皆適用）
COMMON_YMYL="$(cat <<'YMYL'
【YMYL 鐵則】台灣繁體中文、禁中國用語、無醫療承諾/具體醫療建議、禁聳動；tags 禁含「/」。
【統一去 AI 味禁用句型（9 類，權威清單見 docs/content-guide.md「鐵則」，各生成端一致）】① 禁「不是X，而是Y」下定義與「不僅…更/還」「不只是…而是/更是」「並非…而是」排比（要對比用「是Y，而非X」）；② 禁「值得注意的是/值得一提的是/換句話說」；③ 禁空泛收束（總的來說/綜上所述/總而言之/歸根結底/整體而言）；④ 禁「真正的問題/關鍵是…」拔高與「隨著…的發展/普及」「在…的今天」開場公式；⑤ 禁「至關重要/不可或缺/舉足輕重」；⑥ 禁模糊引用（研究顯示/有研究指出/專家認為/學者認為/普遍認為）——要嘛附具體可點來源、要嘛不寫（YMYL 醫療尤其嚴）；⑦ 禁用破折號（——）下定義；⑧ 禁模板化第一人稱開場（以「我」起句、我一直覺得/我最近/老實講/朋友最常問我/最近有讀者/我發現/我觀察）；⑨ 禁把站內流量數字寫進文章（GSC／GA4 曝光、點擊、排名、「某關鍵字搜尋量暴增」只供選題；標題、摘要、導言、內文都不得出現，闢謠的 rumorSources 欄位除外）。**開頭第一句直接給具體價值。**
【正向】長短句交錯、每段換開法、每段至少一個具體事實、台灣口語、容許口語瑕疵。
【日期】本機已 TZ=Asia/Taipei，系統時鐘即台灣時間，直接 `date '+%Y-%m-%d'`，**切勿再 +8**。
YMYL
)"

# 頁面型專屬撰寫品質（配圖／結構化來源／審核委員會）
COMMON_RULES_PAGE="$(cat <<RULES
【子代理模型｜硬性省成本】凡用 Agent 工具派子代理一律顯式帶 model 參數，**嚴禁用預設模型（會落到 opus、最貴）**：撰寫與審核委員會一律 model='sonnet'（比照 docs/news_sop.md 設計 Sonnet x n）；僅純機械性檢查（連結驗 200、檔名格式）可用 model='haiku'。
【撰寫品質｜比照 news 全管線】每篇：①平行撰寫（多篇時各派一個 Agent 同訊息並行，每個撰寫 Agent 帶 model='sonnet'）；②配圖每篇 1 封面+2 內文圖，先圖庫後生成、人物一律台灣人，封面寫 frontmatter heroImage/coverAlt/coverImageCredit、內文 2 張嚴格用 \`![<credit>](<full> "<creditUrl>")\`（unsplash/pexels 開頭），URL 先 curl -sI 驗 200，**嚴禁本地行內圖 \`](images/...)\`**（細節見 docs/playbooks/editor-images.md）；③來源鐵律：引用一律寫進 frontmatter 結構化 references（每筆 {title,type,url}，type 用 schema 列舉值，url 為可點 http(s)），**筆數依類型下限、且每筆都要有可點 url**（見下方「七月標準」；\`pnpm check:spec\` 會擋）；④動態審核委員會多輪修稿（每角色派 Agent 並行，審核委員 Agent 帶 model='sonnet'），連續 3 輪未收斂才停。
【七月標準｜硬性下限，2026-08-11 由 GSC 實測反推】2026 年 7 月那批 63 篇的曝光中位數是 14、僅 3 篇零曝光；3–6 月共 215 篇的中位數是 0、約六成零曝光。兩者差別不在有沒有爆紅篇（七月前三名只佔該月曝光 20%），而在**每一篇的規格**。扣掉前三名後，七月剩下的 60 篇仍有 30.5 曝光/篇，六月剩下的 58 篇只有 2.0。所以下面三項是下限不是建議，每篇都要達到：
  ⒜ **結構化 references 的可點來源數下限**（取七月同類型 P25）：articles 6、myths 10、ingredients 7、news 3。七月各類型的中位數是 12/12/10/4，3–6 月則是 3–5/4/5/1–2。湊數沒有意義——每一筆都要是這篇真的引用到的、可點的一級或同儕審查來源。
  ⒝ **正文長度下限**：articles 2,900 字、myths 3,500、ingredients 5,000、news 800。這不是要灌水，是「一個決定講到讀者真的可以行動」的自然長度；寫不到通常代表題目太泛或收得太早。八月的 myths（中位數由七月的 4158 掉到 3117）與 ingredients（6347→5173）已經在退。
  ⒞ **articles 專屬：正文至少 2 條站內連結**（markdown \`](/articles/…)\`、\`](/myths/…)\`、\`](/ingredients/…)\`）。七月 articles 中位數是 2，其餘月份都是 0。連到**這篇真的會把讀者交棒過去**的那一篇，不要為了湊數連；frontmatter 的 relatedArticles 不算，那是版型自動出的。myths/ingredients/news 各月都是 0，沒有實測依據，因此不設此項。
  以上三項由 \`pnpm check:spec\` 執行：**新增檔未達即擋 build**，既有檔只出 WARN。
【醫療審閱署名｜每篇必填】frontmatter 一律寫 \`reviewer: "黃子彥"\`（articles/myths/ingredients 放在 \`author:\` 下一行，news 沒有 author 欄位、放在 \`source:\` 下一行），並把 \`updatedDate\` 設為當天——\`lastReviewed\` 取自 \`updatedDate\`。審閱窗口是使用者，使用者已於 2026-08-06 指示交付內容一律視為已審閱，不要為此再回頭確認。規則見 docs/playbooks/medical-review.md。
【曝光關｜動筆前必做】題目形狀對（過索引關）不等於有人搜（過曝光關）。\`decision-guide\` 索引率 92% 全站最高、曝光卻只有 14/篇，就是「索引得很漂亮的零曝光頁」。動筆前用 node scripts/audience-insights.mjs 或 GSC 確認這個題目**真的有人在搜**，不能靠推論。
$COMMON_YMYL
RULES
)"

# 稿件型專屬撰寫品質（無配圖、無 frontmatter schema；稿末附來源）
COMMON_RULES_SCRIPT="$(cat <<RULES
【撰寫品質】口語、可直接念；把根據講清楚但不掉書袋；不需要配圖、不需要 schema frontmatter。稿末必附「參考來源」清單：每筆「標題 — 可點 http(s) 連結」。
$COMMON_YMYL
RULES
)"

# 頁面型收尾：原地過 gate + 只存不發布
STAGE_ENDING_PAGE="$(cat <<ENDING
【過 gate｜硬性，未過該篇不得留下】依序在 src/content/$TYPE/ 原地跑：pnpm content:audit（命中必改到 pass）$( [ -n "$(gate_typecheck "$TYPE")" ] && echo " → pnpm $(gate_typecheck "$TYPE")" ) → site-build-run evidencetoday.news -- pnpm build 零錯誤（全站 build 一律包 site-build-run 走全機輪流；它回 75＝等鎖逾時、不是稿件錯誤，重跑同一指令即可，不要因此移除稿件）。某篇任一 gate 過不了就把該篇從 src 移除、不要留。
【**重要：只存檔、絕不發布**】通過 gate 的文章就**留在 src/content/$TYPE/<slug>.$EXT**（檔名 slug 用該類型慣例），**不要 git add／commit／push**。發 Slack、搬暫存區、清工作樹都由外層 wrapper 處理，你只要把「過 gate 的成品」留在 src 對應目錄即可。$( [ "$TYPE" = "news" ] && echo "processed-sources.json 照常更新（避免重複選題）；wrapper 會單獨提交它。" )
【收尾】stdout 印出本次留在 src/content/$TYPE/ 的新檔清單（每行一個檔名）與一句摘要。沒有可發的就什麼都別留、印「無新草稿」。
ENDING
)"

# （稿件型收尾 STAGE_ENDING_SCRIPT 在 SCRATCH 建好後才定義，見下方組裝 prompt 區）

# 近期已做主題（稿件型去重，避免每週重複）
RECENT_TOPICS=""
if [ "$IS_SCRIPT" = "1" ] && [ -s "$USED_TOPICS_FILE" ]; then
  RECENT_TOPICS="【近期已做主題（勿重複，請另選）】$(tail -n 30 "$USED_TOPICS_FILE" | paste -sd '；' -)"
fi

case "$TYPE" in
  news)
    SELECT_BLOCK="撰寫趨勢文章。請依本 repo 的 AGENTS.md「撰寫趨勢文章」與 docs/news_sop.md 執行完整管線：Phase 1 用 WebSearch 跑 data/news-automation-config.json 的查詢建素材池（某組 allowed_domains 被封鎖回 400 整組全滅就記錄略過）；去重比對 data/processed-sources.json（已處理跳過，素材池空則靜默結束，印「無新草稿」）。**去重保留期分兩級（2026-09-07 起，不要改回單一 90 天）：\`outputFile\` 有值＝已成稿，保留 \`dedup.retentionDays\`（90 天）；\`outputFile\` 為 null＝未成稿，只保留 \`dedup.unwrittenRetentionDays\`（14 天），過期即從名冊移除、可重新進池。**理由：未成稿多半是當天分數差一點，而研究與法規題材會發展，兩週後可能就夠格；2026-09-06 那輪素材池全空、選題階段連跑都沒跑到，就是被 90 天鎖死的結果。清名冊這一步要在建素材池「之前」做；列既有檔用 ls/Glob 勿 Read 目錄；Phase 2 執行 node scripts/audience-insights.mjs 讀三桶（topicCandidates 併素材池標 internal-demand、writingDirectives 注入撰文、siteOptimizations 收進 run summary 不自動改既有頁）；五維度加權選題。**門檻制（重要）：門檻值一律讀 data/news-automation-config.json 的 \`editorial.scoreThreshold\`（該檔是門檻的唯一權威來源，本 prompt 刻意不複述數字；Phase 1 本來就要讀這個檔跑查詢，選題前把這個值讀出來用）。只有加權分數 ≥ 該值的高把握選題才成篇；當天沒有夠強的選題就什麼都別留、印「無新草稿」靜默結束。run summary 第一行必須印出「本輪門檻＝X」與各候選的分數，讓「門檻是多少、有沒有真的讀到」事後查得出來。** 同主題分組、最高分者優先，本輪至多 1 份高把握工單。**寧可零產出，也不要為發而發**。門檻不必過嚴（趨勢新聞有時效性，壓著不發等於作廢），但要清楚 news 這條產線的定位：2026-08-11 實測，news 佔全站 28% 的篇數只換到 5% 的曝光（3.6/篇，同期 myths 27.5、articles 38.6），且六成從未取得任何曝光。**它的價值在時效與選題雷達，不在流量——不要用它衝量。** 相對地它的 CTR 5.0% 是全站最高，代表寫得不差，是題目本身的搜尋壽命短。**選到「指引更新／法規變動／重大證據反轉」這類題目時：照常寫成 news，同時在 run summary 標記「建議升格為 articles 常青決策文」與建議的 queryPattern（優先 taiwan-regulation-market），讓週一的 articles 產線再寫一篇常青版。兩者是加法不是二選一。** ⚠️ 2026-08-11 這裡原本寫的是「就不要只寫成一則 news、讓 articles 接手」，與上面的分數門檻夾成死結——能過門檻的重大題目幾乎必然就是那三類，於是每天的正確結論都是「無新草稿」，產線連續 18 天零產出（2026-08-19～09-05），而「無新草稿」是設計上的正常結局所以無人察覺。**改這一段時務必檢查它與門檻規則會不會又互相咬死。****標題鐵則：\`titleDisplay\` 必須是讀者會實際打進搜尋框的問句或具體疑問**（例：「更年期荷爾蒙療法的黑框警語拿掉了，代表可以放心用嗎？」），**嚴禁「健康雷達 YYYY-MM-DD」這類日報流水句型、嚴禁把期刊名或研究設計當標題主體**；並確認前 18 字單獨看仍讀得通（social-meta 的 shortTitle 會截斷）。" ;;
  articles)
    SELECT_BLOCK="撰寫常青文章內容（collection=articles）。**動筆前先讀 docs/playbooks/winning-article-formula.md（能贏的文章模子）**，再依 docs/content-guide.md 與既有篇章慣例撰寫。**選題鐵律：每篇題目必須同時具備該 playbook 的六基因**（①單一具體決定 ②「現在」觸發點 ③台灣在地限定 ④權威站沒寫的角度 ⑤切身後果 ⑥答案先行＋範圍狠收）；六基因不全就退化成排不上去的百科泛論、寧可不寫。**題型硬規則（2026-08-11 實測，索引率與曝光產出雙軌）：第一順位 queryPattern=taiwan-regulation-market**——曝光 397/篇，扣掉冠軍頁仍有 86/篇，是目前唯一被驗證能單篇帶進四位數曝光的形狀；題目要長成「某成分或產品在台灣的法規地位跟國外不同、代購或攜帶普遍、官方頁面難讀」。**第二順位 queryPattern=decision-guide**（索引率 92% 全站最高、曝光 38/篇、93% 有曝光；2026-08-11 曾誤判為 14/篇，那是拿剛發布幾天的稿當證據，08-21 已更正）。題目仍必須有實際搜尋量再動筆。**嚴禁在 articles 裡寫 queryPattern=myth-check**（索引率 56%、曝光 10/篇，且與 myths collection 自我競爭，闢謠題一律進 myths）；audience-stage-guide 索引率 88% 但曝光僅 10/篇（樣本已夠老，不是稿齡問題），沒有明確需求訊號就不要寫；comparison 要寫務必收窄成「選錯有後果的二選一」。細節見 docs/playbooks/winning-article-formula.md。**選題第一順位＝擴寫已有牽引力的主題叢集**：先 node scripts/audience-insights.mjs 讀三桶、並對照已有曝光/排名的主題（如 melatonin 等目前流量引擎），把單點頁擴成「主題叢集」（補相鄰子題、強化彼此內鏈）——但每個子題都要獨立通過六基因，別為湊叢集寫泛論。新題循 playbook 的選題法（進口/合法性、保健品×藥物交互作用、某關卡前要不要停、選錯有後果的二選一）。**選題第二順位＝把 news 產線抓到的重大轉向升格為常青決策文**：掃近 14 天 src/content/news/ 已產出的稿，挑出屬於「指引更新／法規變動／重大證據反轉」且站上**沒有**對應常青決策文的題目。news 是一日新聞會被埋掉，這類題目的決策價值是長期的。（2026-08-08 實例：FDA 移除更年期荷爾蒙治療黑框警語只進了一則 radar，而站上 6 篇更年期文全是保健品、沒有一篇談這個醫療決定。）輔助訊號：近 7 天排名 5–15 且有曝光的 query 看前 3 名競品缺口。**動筆前必做的排除檢查**：用 ls/Glob 列出 src/content/articles/ 全部檔名，並確認**排程稿**（publishDate 在未來、draft 非 true）沒有人在寫同一題——排程稿不在 dist 裡，用網站搜尋與 GSC 都看不到，只能直接看 src。2026-08-08 就是漏了這一步，在既有文裡加了一節，跟一篇 08-25 排程稿打對台。**只做常青內容、不要寫成新聞稿**；標題用讀者會打的問句而非名詞短語；列既有檔用 ls/Glob 勿 Read 目錄、避免與既有 slug 重複。本輪挑 1–2 個最高 ROI 主題成篇（寧少勿濫，YMYL）。" ;;
  ingredients)
    SELECT_BLOCK="撰寫常青成分解析內容（collection=ingredients）。請依 docs/content-guide.md 與既有篇章慣例撰寫。**選題第一順位＝站內連結缺口**：掃站內既有文章/闢謠/趨勢中**反覆被提到、卻還沒有專屬成分頁**的成分（用 ls/Glob 列既有 ingredients、用 grep 找站內提及），優先補這些成分頁，讓站內互連更密、強化主題權威。輔助訊號：audience-insights demandScore 高、排名 5–15 競品成分頁缺口。**只做常青內容、不要寫成新聞稿**；避免與既有 slug 重複。本輪挑 1–2 個最高 ROI 成分成篇（寧少勿濫，YMYL）。" ;;
  myths)
    SELECT_BLOCK="撰寫常青闢謠內容（collection=myths，發布前過 pnpm check:myths；版型刻意簡化，照 docs/content-guide.md 與 docs/page-rules/myths.md，勿加更正紀錄這類與閱讀動線無關的區塊）。

【供給來源｜唯一】**只寫「此刻真的有人在傳」的謠言**（2026-09-08 業主裁示）。題庫式發想、憑印象覺得「大家應該常誤會」的題目一律不寫——沒有流傳證據就不是闢謠，是自問自答。動筆前必須先取到下列任一條管道的具體證據。四條都實測可從本機直連；反之 google.com／search.google.com 在本機連不上，不要浪費時間試：
  Ⓐ **Cofacts 真的假的**（LINE 上被回報的訊息，最直接的流傳量證據）：POST https://api.cofacts.tw/graphql ——⚠️ 網址一定要用 api.cofacts.tw，打 cofacts-api.g0v.tw 會 303 轉址並把 POST body 丟掉、回 500。健康類看兩個分類：filter 的 categoryIds 用 [\"medical\", \"lT3h7XEBrIRcahlYugqq\"]（疾病醫藥／保健秘訣食品安全），配 createdAt 的 GTE 限近 90 天，orderBy 用 replyRequestCount DESC。證據＝訊息 id ＋ replyRequestCount（多少人在 LINE 上問這則）＋ createdAt。
  Ⓑ **台灣事實查核中心**：https://tfc-taiwan.org.tw/feed/ （RSS）與 https://tfc-taiwan.org.tw/weekly-top-10-rumors/ （每週謠言 TOP10）。證據＝查核報告 URL ＋ 發布日 ＋（取自 TOP10 時）名次與週次。
  Ⓒ **MyGoPen**：https://www.mygopen.com/feeds/posts/default?alt=rss （Blogger RSS，帶發布日期）。證據＝該篇 URL ＋ 發布日。
  Ⓓ **GSC 實際被打進搜尋框的問句**：跑 node scripts/audience-insights.mjs，讀 data/audience-insights.json 的 topicCandidates——一句話有人搜，就是它正在流傳。證據＝查詢字串 ＋ evidence.impressions ＋ evidence.position。
  Ⓔ **WebSearch 只能當佐證、不能當唯一證據**：用它回頭確認 Ⓐ–Ⓓ 命中的說法近期仍在社群／內容農場／短影音上流通，或補齊流傳版本的原話。單靠 WebSearch 的「感覺很多人在傳」不算證據。

【判準｜刻意留活路，不要再夾出死結】⚠️ 2026-08-11 news 產線就是被兩條選題規則夾成死結，連續 18 天零產出而無人察覺（因為「無新草稿」是設計上的正常結局）。所以這裡只設**二值判準**，不設加權分數門檻：
  ① 命中 Ⓐ–Ⓓ **任一條**即算有流傳證據，**不要求同時命中多條**、也不設「幾人回報以上」的量的下限。
  ② 時間窗先抓近 90 天；四條都撈不到候選才放寬到 180 天；再撈不到才收工印「無新草稿」。
  ③ **已被 TFC／MyGoPen 查核過不是排除理由**——那正是它在流傳的證明。本站要寫的是完整證據鏈與台灣情境版本；但**禁止改寫查核報告原文**，一級文獻自己找（七月標準：myths 可點來源 10 筆、正文 3,500 字）。
  ④ 唯一的排除是撞題：用 ls/Glob 列 src/content/myths/ 既有檔名（勿 Read 目錄）並比對 mythClaim，同題就換下一個候選，**不是整輪放棄**。
  ⑤ 本輪 1–2 則。候選只有 1 則就把那 1 則寫好，不要為湊 2 則而勉強，也不要因為湊不滿 2 則而整輪不寫。

【證據要落地｜用既有 frontmatter 欄位，不要自創新欄位（Zod 會靜默剝除）】
  ▸ rumorSources：每一筆寫成「管道＋可核對的識別＋日期＋量」，例如「Cofacts 訊息 LC8psZ8BEY7yIwhpgSU5（2026-07-30，24 人詢問）」「台灣事實查核中心 2026-08-17～23 每週謠言 TOP10 第 3 名」「GSC 查詢『吃抗凝血劑可以吃魚油嗎』近 28 天曝光 6、平均排名 12.3」。**禁止再填「長輩經驗談」「家庭群組轉傳」「短影音簡化說法」這類無法核對的泛稱**——它不算流傳證據，也會撞硬規則 13 跨頁樣板（pnpm check:boilerplate）。
  ▸ spreadLevel：要對得上上面那個量（回報人數／TOP10 名次／曝光數），不要憑感覺填。
  ▸ currentSituation／popularVersions／whyItSpreads：寫**這一則此刻的真實流傳形態**（在哪個平台、哪個版本的原話、為什麼這個版本現在有人信），不要寫放諸四海皆準的通則。
【run summary｜stdout 必印】每篇一行：slug ｜ 證據管道（Ⓐ–Ⓓ）｜ 識別碼或 URL ｜ 量化數字 ｜ 證據日期。**零產出時也要逐條印出 Ⓐ–Ⓓ 各查了什麼、各自為什麼沒有候選**——2026-09-05 的教訓是零產出只留一行 log，故障就會被當成正常。
【別把自己餓死｜兩個實測會導致零產出的坑，與選題無關】① 2026-08-14 與 09-04 兩輪零產出的原因是主 session 把撰寫子代理丟到背景後空等，被 600 秒上限砍斷——子代理要在**同一則訊息並行派出並等它們回傳**，不要進背景等待模式。② scripts/check-myth-quality.mjs 有 EXPECTED_PUBLISHED_COUNT 哨兵，新增 published 迷思後**必須同步把它調成實際篇數**，否則 pnpm check:myths 必掛、剛寫好的稿會被你自己刪掉。" ;;
  podcast)
    SELECT_BLOCK="你是『喜聞樂健』Podcast 的選題＋寫手。喜聞樂健是**單人主講**的健康科普聊天節目（每集約 15 分鐘）。本次產 **1 份逐字講稿**。
【選題】用 WebSearch 找近期值得聊的熱門健康/營養話題（**健康為主、可踩社會熱點**，像泛科學那樣把硬知識講成能聊的故事）；優先能呼應站內既有深文、可在節目尾自然導流者；可參考 node scripts/audience-insights.mjs 高需求桶。
【講稿格式】單人逐字稿、可直接念。結構：開場鉤子（第一句直接拋出聽眾切身的問題或反常識點，**禁 AI 模板開頭**）→ 3–4 段主軸（每段一個小標＋口語段落，把根據講清楚）→ 收尾（一句可帶走的重點＋導流站內，如「完整整理放在本日有據的某篇」）。約 2000–2500 字。" ;;
  videos)
    SELECT_BLOCK="你是『本日有據影音』短影音的選題＋腳本寫手。題型：**以料理/食材營養小技巧為主軸，可穿插 30 秒拆解健康謠言**。本次產 **3 份各自獨立主題的短影音腳本**。
【選題】每支聚焦一個具體、可操作、可視覺化的點（某個廚房/食材動作＋為什麼，或某個正流傳的謠言＋一句到位的拆解）；避開站內既有 5 支既有主題；可參考 audience-insights 高需求桶與 myths 既有題。三支主題互不重複。
【腳本格式（每支）】時長 30–60 秒。欄位：【鉤子】（前 3 秒一句抓住）→【步驟/重點】（2–3 個短句，口語可邊做邊講）→【收尾口訣】（一句好記＋『訂閱本頻道』）→【口播逐字稿】（可直接念，約 120–180 字）→（稿末附參考來源）。" ;;
esac

# 組裝 prompt（依頁面型/稿件型挑共用規則與收尾）
if [ "$IS_SCRIPT" = "1" ]; then
  SCRATCH="$(mktemp -d "${TMPDIR:-/tmp}/etn-gen-$TYPE.XXXXXX")"
  STAGE_ENDING_SCRIPT="$(cat <<ENDING
【產出位置】把每份稿寫成獨立檔 $SCRATCH/<slug>.md，frontmatter 只放 title 與 description（一句主題說明），正文為講稿/腳本全文。slug 用英文 kebab-case、能識別主題、勿與既有重複。
【**重要：不發布、不碰 repo**】只把檔留在 $SCRATCH/，**絕不要碰 src/、不要 git add／commit／push**。發 Slack、搬暫存區都由外層 wrapper 處理。
【收尾】stdout 印出本次寫入的檔（每行一個 $SCRATCH/<slug>.md）與一句摘要。沒有可出的就什麼都別寫、印「無新草稿」。
ENDING
)"
  RULES_BLOCK="$COMMON_RULES_SCRIPT"
  ENDING_BLOCK="$STAGE_ENDING_SCRIPT"
else
  RULES_BLOCK="$COMMON_RULES_PAGE"
  ENDING_BLOCK="$STAGE_ENDING_PAGE"
fi

PROMPT="你是本日有據 evidencetoday.news 的「${LABEL}半自動撰寫引擎」。本次只負責**出草稿**，不負責發布。

${SELECT_BLOCK}

${RECENT_TOPICS}

${RULES_BLOCK}

${ENDING_BLOCK}"

# ── 取得 src/content 互斥鎖（僅頁面型；稿件型只寫 repo 外 scratch，不碰 src/content）─────
# 與 publish-approved.sh 共用（見 gate-lib.sh CONTENT_LOCK）：撰稿期間未追蹤草稿還沒搬進暫存區，
# 持鎖擋住 publish 的 `git clean -fdq -- src/content`，否則撰稿 >10 分鐘會被每 10 分鐘的 publish
# cron 誤刪（2026-07-10 事故）。fd 8 開到本腳本結束才釋放（涵蓋 claude 撰稿→搬暫存→清工作樹全程）。
# 等鎖上限 600s（publish 單輪通常數分鐘內結束）；等不到就本輪放棄，不無鎖硬寫又被洗掉。
if [ "$IS_SCRIPT" = "0" ]; then
  mkdir -p "$CONF_DIR"
  exec 8>"$CONTENT_LOCK"
  if ! flock -w 600 8; then
    echo "[draft] 取 src/content 鎖逾時（publish-approved 仍在跑？），本輪放棄"
    echo "===== [draft:$TYPE] $(date '+%F %T %Z') 結束（未取得鎖）====="
    exit 0
  fi

  # 與 seo-ops 反思（台 09:55）/大腦（台 10:30）共用的 per-站鎖（2026-07-15 新增）。
  # 同 publish-approved.sh 的理由：seo-ops 是第三個寫這個工作樹的人，撞上會互相刪檔。
  # 本 job 排台 06:17／07:35，離反思有 2 小時多，正常不會撞；但撰稿是 LLM、時長不保證，
  # 故仍取鎖（等 900s；本 job 一天一次，等一下也不該直接放棄整天的稿）。
  exec 200>/tmp/seo-claude-evidencetoday.news.lock
  if ! flock -w 900 200; then
    echo "[draft] 等 seo-ops（反思/大腦）讓出工作樹逾時（>15 分），本輪放棄"
    echo "===== [draft:$TYPE] $(date '+%F %T %Z') 結束（未取得 seo 鎖）====="
    exit 0
  fi
fi

"$SELF_DIR/claude-run.sh" -p "$PROMPT" --model claude-sonnet-5 --dangerously-skip-permissions 2>&1 \
  || echo "[draft] claude 執行失敗（仍續行處理已產出的草稿，如有）"

# ── wrapper 後處理：把成品搬進暫存區 + 發 Slack ──────────────────────────────────
if [ "$IS_SCRIPT" = "1" ]; then
  # 稿件型：成品在 repo 外 scratch，不碰 git；直接發頻道當通知（無核准閘）
  mapfile -t NEW_FILES < <(find "$SCRATCH" -maxdepth 1 -type f -name '*.md' 2>/dev/null | sort)
  if [ ${#NEW_FILES[@]} -eq 0 ]; then
    echo "[draft] 本次無新稿（$SCRATCH 無 .md）"
  else
    echo "[draft] 產出 ${#NEW_FILES[@]} 份稿，逐一發到 $LABEL 頻道"
    for f in "${NEW_FILES[@]}"; do post_script_file "$f"; done
  fi
  rm -rf "$SCRATCH"
  echo "===== [draft:$TYPE] $(date '+%F %T %Z') 結束 ====="
  exit 0
fi

# 頁面型：成品在 src/content，git-detect 新檔。
# ⚠️ 必須同時認「未追蹤（??）」與「已 staged 新增（A）」：2026-08-06 實測撰稿 agent 會自己 git add，
# 只認 ?? 會漏抓，且 staged 稿會被下面 processed-sources 的 commit 一起掃進 main、繞過發佈流程。
git restore --staged "$CONTENT_SUBDIR" 2>/dev/null || true   # 先解除 staged，統一回未追蹤狀態
mapfile -t NEW_FILES < <(git status --porcelain -- "$CONTENT_SUBDIR" | awk '/^(\?\?|A )/{print $NF}')
# 零產出是設計上允許的結局（門檻制），但「連續」零產出是故障訊號。
# 2026-09-05：news 連續 18 天零產出無人察覺——因為零產出只 echo 到主機 log，
# Slack 只在有新稿時才通知，而 processed-sources 的 commit 訊息又寫死成「草稿已入佇列」。
# 這裡改成計數 + 達門檻就吵，避免同樣的靜默故障再發生一次。
ZERO_STREAK_FILE="$CONF_DIR/zero-streak-$TYPE.txt"
ZERO_ALERT_AT=3   # 連續幾次零產出就通知（news 每日跑＝3 天；週更型＝3 週）
# myths 例外（2026-09-08）：供給來源改成「唯一收當下實際在流傳的謠言」後選題面變窄，
# 餓死風險比題庫式發想高；週更 3 次＝靜默三週才吵太慢，提前到連續 2 次（＝兩週沒稿）。
[ "$TYPE" = "myths" ] && ZERO_ALERT_AT=2
if [ ${#NEW_FILES[@]} -eq 0 ]; then
  STREAK=$(( $(cat "$ZERO_STREAK_FILE" 2>/dev/null || echo 0) + 1 ))
  echo "$STREAK" > "$ZERO_STREAK_FILE"
  echo "[draft] 本次無新草稿（src/content/$TYPE/ 無未追蹤/新增檔）｜連續零產出 $STREAK 次"
  if [ "$STREAK" -ge "$ZERO_ALERT_AT" ] && [ -n "$CH" ]; then
    printf '⚠️ *%s 產線連續 %s 次零產出*\n\n選題階段有在跑（processed-sources 仍在更新），但沒有任何稿子成形。\n請查 /var/log/evidencetoday/draft-%s.log，並確認選題規則之間有沒有互相咬死。' \
      "$LABEL" "$STREAK" "$TYPE" | "$REPO/ops/slack-notify.sh" "$CH" >/dev/null \
      && echo "[draft] 已發零產出警報（連續 $STREAK 次）" || echo "[draft] ⚠️ 零產出警報發送失敗"
  fi
else
  rm -f "$ZERO_STREAK_FILE"
  echo "[draft] 偵測到 ${#NEW_FILES[@]} 篇新草稿，逐一暫存+通知"
  for f in "${NEW_FILES[@]}"; do stage_and_notify "$f"; done
fi

# news：保留 processed-sources.json 更新（避免重複選題），單獨提交
if [ "$TYPE" = "news" ] && ! git diff --quiet -- data/processed-sources.json 2>/dev/null; then
  # commit 限定 pathspec：就算工作樹/索引還有其他東西（例如 agent 自行 add 的檔），也不會被掃進來
  # 訊息必須反映實際結果：這道 commit 只要 processed-sources.json 有變就會發出，
  # 零產出那天照樣執行。2026-09-05 查出產線靜默 18 天，git log 卻天天寫「草稿已入
  # 自動發佈佇列」，正是這句寫死的訊息把故障偽裝成正常。
  if [ ${#NEW_FILES[@]} -gt 0 ]; then
    SRC_MSG="chore(news): 標記來源已處理（本輪產出 ${#NEW_FILES[@]} 篇草稿）"
  else
    SRC_MSG="chore(news): 標記來源已處理（本輪零產出，未成稿）"
  fi
  git commit -q -m "$SRC_MSG" -- data/processed-sources.json \
    && git push origin main \
    && echo "[draft] processed-sources.json 已提交" || echo "[draft] processed-sources.json 提交/push 失敗"
fi

# 清工作樹：只還原本腳本會動到的 src/content/（草稿已搬暫存區）與 data/processed-sources.json；
# 不碰 ops/ workers/ docs/ 等其他未提交變更（避免無差別 stash 吃掉不相關的編輯）。
if [ -n "$(git status --porcelain -- src/content data/processed-sources.json)" ]; then
  echo "[draft] 清理 src/content 殘留（草稿已搬暫存區；不動其他未提交變更）"
  git checkout -- src/content data/processed-sources.json 2>/dev/null || true
  git clean -fdq -- src/content 2>/dev/null || true
fi

echo "===== [draft:$TYPE] $(date '+%F %T %Z') 結束 ====="
