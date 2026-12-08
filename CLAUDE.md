# CLAUDE.md

このファイルは、このリポジトリで作業する Claude Code への指示書です。実装の前に必ず読んでください。

ここには現行（GEN_VERSION 16）の状態と、進め方・規約・手順・注意点だけを書く。過去の実測値・経緯は git の履歴（旧版の CLAUDE.md）に残っている。

## プロジェクト概要

- **MadoriApp**: 一軒家の間取りを3案生成するWebアプリ。アイデア出し用で、建築基準法・構造の厳密さは対象外。ただし「それっぽく見える」ことが重要
- 経緯: Muse のスペース（静的ページ）で作った単一HTML版が原型。React + TypeScript への移植は完了し、main にマージ済み
- 原型は `legacy/index.html`。挙動の正解として参照するもので、削除・改変しない（`golden.test.ts` が名前・タグを比べる）
- **設計の正は `docs/design.md`（設計書）**。対象範囲、生成の設計、部屋の要件（最小の短辺などの数値基準）を受け入れ基準まで、要件IDつきで定める。設計書は目標の状態を含むので、実装との差は下の「未適合の要件」で確認する。ID は詰め直さない（削除は欠番）。作業別に読む章:
  - 生成ロジック: 4〜11章・13章・18章 / UI・保存: 12章・14章・15章 / テスト: 16章
- 過去の実測値・経緯: git の履歴（旧版の CLAUDE.md）

## 生成方式

**生成方式はランダム配置＋吸収修復の1つだけ**（GEN_VERSION 16 から。平屋・総二階・部分二階の全形。設計は `docs/design.md` 18 章）。固定3帯の旧エンジン（`slicing.ts`・`archetypes.ts` ほか）は PR7 で削除した。旧版（GEN_VERSION 15 以前）の案が残るのは、お気に入りの保存データだけ（下の「旧版のデータ」）。

- 入口: `generate.ts` の `generatePlans(cfg, seed)`（実現可能でない条件は0案）・`generateWithStats`（seed ごとの全候補つき）・`candidatesOf(cfg, seed)`（有効候補）。3案の選抜 `selectPlans` は `select.ts`
- 1試行 = `random/trial.ts` の `runTrial(cfg, seed, t)`: 外形を引く → ランダム配置（`place.ts`）→ 吸収修復（`repair.ts`。余りを隣の部屋が吸収するか、ホールとして残す。その後 `carve.ts` の収納化）→ 派生（ドア・窓）→ ハード制約（`check.ts`）→ 採点。試行 t の乱数は seed と t だけから作る（`random/rng.ts`）ので、1試行だけで案を再現できる
- 候補は seed ごとに作る（`random/engine.ts` の `generateRandom` / `generateRandomCached`）。打ち切りは件数だけ（`random/constants.ts` の `CUTOFF`。時間で切らない）。調整値も `constants.ts` に集める。値を変えると同じ (cfg, seed, t) から別の案が出るので GEN_VERSION を上げる
- 実現可能性 `random/feasibility.ts`（面積の計算＋平屋の吹抜・リビング階段。同期・軽量）。0案の診断 `random/diagnose.ts` の `diagnoseEmpty`（理由は `zeroReason` の面積ベース、代替案は固定 seed `DIAG_SEED`=1 で再生成して3案を確かめたものだけ）
- key: 案は `Plan.trial`（seed と t）を持ち、`keyOfPlan` で `r-<条件>-<seed>-<t>`（`random/key.ts`）。`planFromKey` は `r-` の key だけを組み直す
- Worker（`src/worker/`）: generate（応答の `poolCount` は seed の有効候補数）・diagnose・gallery（`randomGalleryPlans(cfg, seed)`）。App の「別の3案」は seed+1 を1回だけ生成、代替案・おまかせ条件は固定 seed 1 で開く（R-GEN-22・R-INFEAS-15）。おまかせ条件の成立表は未作成で、固定 seed の生成で確かめる
- **旧版のデータ**: v15 以前の共有 URL は版違いで入口（`hash.ts` の `versionMismatch`）が `p` を捨てる。旧お気に入りは保存済みの案そのものを表示する（組み直さない）。このため旧 key の「形式の読み書き」（`enumerate.ts` の `planKey`・`parsePlanKey`・`isPlanKey`、`types.ts` の `Variant`・`Plan.arch`、`describe.ts` の `ARCH_INFO`）は、お気に入りの検証と表示のために残している。旧 key から案は復元しない

## 技術スタック・コマンド

React 19 / TypeScript（strict）/ Vite / Tailwind CSS v4（@tailwindcss/vite）/ vitest / npm

```bash
npm install   # 依存インストール
npm run dev   # 開発サーバー
npm run build # 型チェック + 本番ビルド
npm test      # vitest（golden 系の条件ごとの生成が 1〜3 秒かかり、全体で長い。所要時間は下の「未適合」の v16 の項）
```

## アーキテクチャ

`src/core/` は生成ロジックの中核で、**フレームワーク非依存の純TypeScript**（React・DOM・ブラウザAPIに依存しない。Node/vitest でそのまま動く状態を保つ）。

### core（生成）

- `random/`: 生成エンジン本体（上の「生成方式」）。`constants.ts`（調整値）・`program.ts`（`buildProgram`: 入力→置く部屋の列）・`footprint.ts`（外形）・`place.ts`・`grid.ts`・`repair.ts`・`check.ts`（`floorViolations`。ホール片・玄関の形・キッチンと LDK の隣接など）・`trial.ts`・`engine.ts`・`feasibility.ts`・`diagnose.ts`・`key.ts`・`rng.ts`・`independent.ts`（ハード制約の独立検証。テスト用）
- `types.ts`: 部屋・プラン・入力の型。`Floor.fp?`（その階の板。総二階では付けない）、`Door.kind` に扉のない開口 `'open'` と引き戸 `'slide'`、`FloorRules`（`livingStair`）。`Variant`・`Plan.arch` は旧版の案の形（新エンジンの案は `arch: 0`・variant なし）
- `rng.ts`: seed付き乱数（mulberry32系）。再現性の要
- `rooms.ts`: 部屋種別（目標/最小/最大面積）、居室（HABITABLE）・通り抜け可否（VIA）、`MIN_SHORT`（最小の短辺）、`findEntry`（玄関として扱う部屋）、付属収納の持ち主の共通部品（`isOwnerOf`・`ownerOf`・`ownerMap`・`rewriteOf`）、`ENTRY_MIN_W`=4・`ENTRY_MAX_D`=5（玄関の形）、`ENTRY_HALL`・`bandHall`、`NAME_SC`・`isShoeCloak`
- `generate.ts`: `GEN_VERSION`・`generatePlans`・`generateWithStats`・`candidatesOf`・`selectPlans` の再 export
- `select.ts`・`diversity.ts`・`similarity.ts`: 3案の選抜と多様性。`overlap`（部屋配置の重なり）・`conceptKey`（K3）・`trioSimilarity`・`planSignature`。`testing.ts` に独立実装
- `enumerate.ts`: `keyOfPlan`・`planFromKey`（新 key のみ）・`GALLERY_LIMIT`・`randomGalleryPlans`（多様性優先の貪欲選択）。旧 key の形式の読み書き（`planKey`・`parsePlanKey`・`isPlanKey`）は旧お気に入りの検証用
- `carve.ts`: 修復の後の収納化 `carveFloor`（付け替え → ホール帯の行き止まり → 最大面積超の水回りの外壁側2列を収納に）。`withCarveMemo(fn)` は同期関数専用のメモ（`random/engine.ts` が使う。返り値の配列は共有するので書き換えない）。持ち主のない奥行>2 の `store` は表示名「納戸」
- `closets.ts`: 個室収納の判定（`storageOf`・`privateStorageOf`・`privateStorageCount`・`storageRatio`）。score と explain が共有
- `stair.ts`: 階段の幾何。`STAIR_W`=4・`STAIR_HS`=[5,6]（折り返し 4×5/4×6。4×4 は成立しない）、`stairMouthCovered`・`ldkCoversMouth`・`stairGeom`
- `circulation.ts`: `HALL_RULES`（`minHallLen`=4 だけ。`Object.freeze`。変えたら GEN_VERSION と fixture を更新）、`guardViolations`（G1〜G4）、`mouthRuleOk`
- `validate.ts`: ハード制約の共通部品。全室への到達可能性（起点は `findEntry`）・居室の外壁接触・最低面積・最小の短辺（`shortSideViolations`）・水回りの隣接（`wetViolations`）・ホールの長さ・階段の口の全幅・動線ガード。`validateRooms(rooms, rect)`・`validatePlan`
- `derive.ts`: 隣接グラフからのドア自動生成。玄関・土間とキッチンの間は扉を付けず、WIC は主寝室とだけ、パントリーはキッチン・LDK・玄関・土間とだけ（R-DOOR-21〜23）。階段は相手が `STAIR_OPEN_TYPES`（ホール・玄関・土間・LDK）のときだけ、扉でなく開口 `'open'`。玄関・土間とホールの間も開口、和室に接する扉・ホール-キッチン・キッチン-洗面は引き戸 `'slide'`、キッチン-LDK は開口（R-DOOR-18〜20）。シューズクロークの扉は玄関・土間との間だけ（R-DOOR-17）。ドアの形状は `doorSwing`、`separateSwings` が弧の重なりを避ける。ドア除外表 `NO_DOOR_PAIRS`/`PAIR_OK_PAIRS` は `pairKey`（アルファベット順）の Set で照合
- `windows.ts`: 窓の導出 `computeWindows` と観測 `windowStats`（二面採光率・通風 A/B/C）。窓の配置は生成には入っていない（スコア「二面採光」が参照）。独立実装は `testing.ts`
- `score.ts`: ソフトスコア。重みは `score.ts`・design.md R-EVAL-07 が正。面積適合・縦横比は付属収納（`Room.of` を持つ部屋）を除く
- `describe.ts`: 名前・特徴タグ・`ARCH_INFO`。`explain.ts`: 解説文 `explainPlan`（スコア内訳・配置・入力だけから2〜3文。当てはまらない特徴は書かない。**出力は fixture に入っているので文を足さない**）
- `chokka.ts`: 壁の直下率の観測（スコアは参照しない。生成の検証は `chokkaRate` の下限だけ使う）。`chokkaBreakdown` は帯を前提にした分類の記録用で、新エンジンでは参考値
- `site.ts`・`siteText.ts`（敷地反映。**生成・スコア・名前・タグ・`cfgId`・fixture には一切効かない**）: `siteLayout`、`siteStats`、`siteCaption`、`explainSite`（`explainPlan` とは別関数。そこに文を足さない）
- `loop.ts`: 回遊動線の判定 `hasHouseworkLoop(plan)`（家事回遊）。こだわり「回遊動線」を選んだ条件では、`random/trial.ts` が家事回遊のない案を棄却する。独立実装は `testing.ts`
- `backdoor.ts`・`laundry.ts`・`washer.ts`（洗濯動線。**観測と描画のみ。`computeDoors`・スコア・`computeWindows` に入れない**）
- `furnish.ts`: 家具の決定的な自動配置。ドアの弧・開口の通路・カウンター・既配置家具を避け、置けなければ置かない
- `testing.ts`: テスト共有の条件セットと独立検証（閾値表 `SHORT_MIN` は `MIN_SHORT` と別に持つ）。`CONDITIONS`・`PARTIAL_CONDITIONS`・`BOUNDARY`（0案の境界条件6件。新エンジン用）・`STRESS`（golden の負荷条件。元は旧エンジンの `BOUNDARY_LEGACY`）・`asOldPlan`（新エンジンの案を旧エンジンの案の形にする。旧お気に入り・旧 key のテスト用）
- `fixtureSamples.ts`: 計測系テストの標本を fixture の key から `planFromKey` で組み直す（テスト専用。`gridFullSample`・`gridPartSample`・`popularSample`）。`derivedDigest.ts`: 派生出力のダイジェスト（fixture 用）

### UI・lib

- `src/components/`: 入力フォーム、PlanCard、SVG図面（`FloorSvg`。階段は `Fixtures.tsx` の `UStair`、開口は `OpeningGap`、引き戸は `SlideDoor`）、拡大モーダル、`Gallery`、`FavoritesShelf`、`StarButton`、`Furniture`、`FlowOverlay`、`SiteSvg`（敷地図。拡大・印刷のみ、PNG に含めない）。印刷は PlanCard の print 専用ブロック
- `src/lib/`: `hash.ts`（URLハッシュ。`c` = 入力+seed+v、`p` = key）、`favorites.ts`（保存形式・上限30件・壊れたデータの復旧。旧版（`isOldVersion`）の合計点は式が違うので「旧バージョン」の印と注記）、`metrics.ts`、`randomCondition.ts`、`features.ts`（こだわりの唯一の定義。現在11種。`noRandom` の付くキー（リビング階段・回遊動線・シューズクローク）はおまかせ条件が選ばない）、`flow.ts`（動線 `computeFlows`。core ではなく lib）、`exportPng.ts`（SVG→PNG）、`generationClient.ts`（Worker とのやり取り）
- `src/App.tsx`: 画面の合成と状態管理（表示 seed の履歴は上限20、ハッシュには入れない）

## 生成ロジックの不変条件（安易に変えないこと）

生成アルゴリズムを意図して変える場合は `GEN_VERSION` を上げ、ゴールデンテスト（`__fixtures__/gen-v<GEN_VERSION>*.json`）を更新する（手順は「テスト方針」）。**現在は GEN_VERSION 16**。

- 単位: **1セル = 455mm（半間）**。1畳 = 8セル²、1坪 = 16セル²。座標はすべて整数セル
- 骨格: 試行ごとに、外形（W・H は 12〜30、W/H は 0.62〜1.62）を引き、階ごとに部屋を決定的な順序で乱数配置し、板の余りを隣の部屋が吸収するかホールとして残して隙間なく埋める。結合セルは持たない（玄関と土間、キッチンとパントリーは別の部屋）。座標のスナップはしない
- パイプライン: seed ごとに候補を作る（試行 → 派生（ドア・窓）→ ハード制約で棄却 → スコア → 左右反転の重複除去）→ seed による選抜（最良から8点以内の窓・温度2の Gumbel-top-k。概念キー＋重なり距離（0.20 → 0.15 → 0.10）で多様性を取る）で3案。seed は候補の生成と選抜の両方に使う
- 乱数は seed 付きの決定的なものだけ。試行 t の乱数は (seed, t) だけから作る（他の試行の消費に依らない）。`Math.random`・時刻を生成に使わない
- ハード制約（`check.ts` の `floorViolations`・`validate.ts`・`circulation.ts`）: 到達可能性（VIA 集合）・居室の外壁接触・最低面積・最小の短辺（`MIN_SHORT`: 主寝室6・洋室/書斎/和室5・浴室/洗面/ランドリー/キッチン/WIC/玄関/土間3・トイレ/パントリー2。LDK・階段・ホール・吹抜・収納は対象外）・水回りの隣接・階段の上下一致と口の全幅・動線ガード G1〜G4（主寝室・洋室はホール・玄関・土間から（G3））・ホール片（面積 2 以下のホールの矩形）なし・玄関の形（幅4以上・奥行5以下・縦横比1.5以下）と南辺接触・キッチンと LDK の隣接・こだわりの必須化・シューズクロークの寸法・部分二階の階段が2階の板の端にあること・吹抜が LDK 直上。最大面積はハード制約にしていない（棄却しない）。独立検証は `random/independent.ts`（提示案の全件で違反 0）
- こだわりの表現（R-PROG-17）: 追加の部屋は相手の部屋の直後に相手と辺を2セル以上共有する位置へ置き、欠けた案は棄却する（土間・パントリー・WIC・ランドリー・シューズクローク）。リビング階段は `FloorRules.livingStair`（2階建てだけ。判定は `types.ts` の `isLivingStairCfg`。**部屋の形だけで規則を緩めない**）、回遊動線は家事回遊のない案の棄却。案には `Plan.livingStair`・`Plan.kaiyu`・`Plan.shoeCloak` の印を付け、名前・タグ・解説文・検証はこの印で反映する。選ばない条件の案には、たまたま満たしても印を付けない
- 扉の判定（R-DOOR-21〜23）はすべての条件に効く。`doorOK` は `carve.ts` の到達性・`validateRooms`・動線ガード・回遊動線の判定が見るので、扉を付けるかどうかを変えると部屋の形と候補が変わる（扉の種別だけの変更は派生のみ）
- 扉の相手: 玄関・土間とキッチンの間は扉なし（`NO_DOOR_PAIRS`。隣接は残す）。WIC の扉は主寝室とだけ。パントリーの扉はキッチン・LDK・玄関・土間とだけ。浴室のドアは洗面とだけ。シューズクロークの扉は玄関・土間とだけ。独立検証は `testing.ts` の `doorPartnerViolations`（golden-* の全提示案で違反 0）
- 扉の種別（派生のみの変更で、版は上げていない）: 玄関・土間とホールの間は開口（R-DOOR-19）。和室に接する扉、キッチンとホール・洗面の間は引き戸 `'slide'`（R-DOOR-20）。階段には扉を付けず、ホール・玄関・土間・LDK との間だけ開口。キッチンと LDK の間は開口 `'open'`（R-DOOR-18）
- スコア: 現行の重みは `score.ts`。廊下の少なさは 8% 以下で満点・14% で0点の折れ線。ドアの数には階段の開口も数える。新しいスコア項目を足すと total が動くので足さない。点数は順位付け専用
- seed で再現可能にする。入力 + seed + genVersion は URL ハッシュに保存する。無理な条件（例: 20坪+個室5）は黙って要素を落とさず、理由と代替案を UI に出す
- スコープ: 南道路のみ、矩形外形のみ。中庭型・東西道路・L字外形は v2
- **部分二階**: 座標は1F基準の共通座標。`Floor.fp` はその階の板（総二階では付けない。付けると canon と golden が壊れる）。階ごとの矩形は `floorRect(plan, i)`。`Plan.W/H` は1Fの板、`totalArea` は各階の板面積の合計。2Fは1Fに内包され、北寄せ＋階段側寄せ。1Fとの関係は一辺共有の2形のみ（東西下屋 H2=H1・W2=W1−k、南下屋 W2=W1・H2=H1−k。k≥3。2F面積割合 0.35〜0.45）。`PlanConfig.story?: 'full'|'partial'`（`isPartial(cfg)`。平屋では無視）。`cfgId`・key・hash は部分二階のときだけ `p`/`story` を足す（総二階・平屋の文字列は不変）。LDK は1F前提なので describe/explain は `plan.H` のまま。UI は「2階の形」セグメント、FloorSvg が下屋のハッチを描く

## 未適合の要件・既知の問題（現行 GEN_VERSION 16。挙動は変えない）

設計書は目標を含む。次の要件は未適合で、GEN_VERSION 手順に従った別の変更でだけ満たす（R-DOC-09、R-DOC-10）。ここにないものは未調査で、確認したら追記する。品質改善の優先順は `docs/design.md` 17.2。経緯・過去の版の値は git の履歴を参照。数値の退行防止は各テスト（`chokka.test.ts`・`closet.test.ts`・`windows.test.ts`・`similarity.test.ts`・`loop.test.ts` ほか）が持ち、下の実測は GEN_VERSION 16 の値。

- **v16 の実測**: 実現可能な条件（グリッド・平屋/総二階）135、うち3案がそろう 102（実現可能で0案 27・1案 5・2案 1）。部分二階 63（3案 53）、リビング階段 128（93）、回遊動線 198（144）、シューズクローク 394（274）。直下率の中央値は 人気6 51.3%・グリッド総二階 48.9%（R-VERIFY-25 の基準 50% を下回る）・部分二階 51.7%。二面採光率は 総二階・平屋 68.1%・部分二階 67.9%。通風 C は部屋の 10〜16%。LDK が南面しない案はグリッド 57%・人気6 25%（庭・デッキの導出が効かない）。洗濯機を洗面に描ける率 約9%。個室を通って勝手口へ行く経路が人気6 2・グリッド 12 案。3案の多様性は大きい（重なり ≥0.8 の組 ≈0%、K3 が3案とも違う組 96〜100%）。平均点は 人気6 79.3・平屋 81.0・総二階 76.6・部分二階 74.4。後退（受け入れ済み。実測は各テストのコメントに記録）: ドア弧の重なる階は最大 34.3%（全体 14.8%。旧最大 0.8%。`doorSwing.test.ts`）、VIA以外を経由する動線 30.6%（1564/5114。旧 5%未満。`src/lib/flow.test.ts`）、平屋LDKの二面採光の文 100%（72/72。常套句化。`explain.test.ts`）、洋室の家具配置率 94.3%（594/630。旧 100%。`furnish.test.ts`）、ドアの開き先の切替は最大 5.9%（全体 4.6%。旧 5%未満。`doorSwing.test.ts`）。こだわり条件で3案未満になるもの: 32坪/部分二階/個室4/ランドリー+パントリー+WIC にリビング階段を足したもの、同じ条件に回遊動線を足したもの、36坪/部分二階/個室5/土間+SC+回遊動線。**テストの所要時間は長い**（約60分。golden 系の条件ごとの生成が 1〜3 秒）。部分二階の平均点と 1 seed の時間が R-VERIFY-25 に未達なのは受け入れた判断
- **最大面積（R-ROOM-01）**: ハード制約にしていない（棄却しない）。提示案の超過は グリッド総二階・平屋 268 室・部分二階 141・人気6 96（v16 の標本での再測定は未実施。数値は旧エンジンのもの）。玄関の超過は 0。残りは浴室・トイレ・洗面・収納など
- **収納率（R-IDX-02。目標10%以上）・個室のクローゼット（R-VERIFY-13。暫定適合）**: 全個室に収納が付く案は一部。付かない個室は解説文の弱点で明示する。書斎・和室の収納は対象外。完全な適合は R-EXT-07。退行防止の下限は `closet.test.ts`
- **クローゼットの最小面積（既知。挙動は変えない）**: `carve.ts` で面積 4（2×2）の廊下収納ができうる。収納は最小面積のハード制約の対象外なので棄却されない。直すなら別の GEN_VERSION
- **収納の奥行（R-ROOM-09）**: 収納は短辺の対象外（`min(w,h) ≤ 2` の押入型を表せないため）。R-EXT-06 で作り直す
- **廊下・ホール（R-SPACE-04・R-IDX-01。部分適合）**: 目標 5〜8%。退行防止は `golden-fixture.test.ts` と `closet.test.ts`
- **玄関の形（R-SPACE-50・R-SPACE-59）**: 新エンジンは玄関・土間を幅4以上・奥行5以下・縦横比1.5以下で置く。成立範囲への影響は未確定（R-SPACE-59）。シューズクロークを選んだ条件では玄関収納と SC が両方付く案がある
- **直進階段**: 未対応。R-STAIR-01・R-EVAL-18・R-DOOR-04・13・14 は適合
- **リビング階段（R-STAIR-06）・シューズクローク（R-PROG-16）・回遊動線（R-FLOW-09）**: 条件フォーム・URL・お気に入りで扱える（おまかせ条件は選ばない。R-INFEAS-07）。選んだ条件の指標は目標値の集計に入れず、`golden-living.test.ts`・`golden-shoes.test.ts`・`golden-kaiyu.test.ts` が別に記録する（R-IDX-13〜15）。3案がそろわない条件は診断で「○○を外す」を出す（R-INFEAS-12）。リビング階段は配置が固定される方向に働くので3案の考え方の違いは出にくい（R-SEL-05 の母集団外）。SC は幅 2〜3 の細長い収納になり、最大面積・奥行を超えうる。条件フォームの補足文と、図面の略称「SC」の凡例は未対応。通り抜け型（土間 → SC → ホール）は未対応
- **洗面に LDK からしか入れない案（既知。挙動は変えない）**: G2 は LDK からの入口を許す。C4（G2 から LDK を外す）は成立条件を減らさないが平均点が下がる（旧エンジンでの実測）ので別の設計相談に回す。観測は `laundryStats.washOnlyFromLdk`
- **洗濯動線の残り（R-FLOW-04・R-VERIFY-16。暫定適合）**: 洗う＝洗面に洗濯機を描ける割合は v16 で 約9%（洗面が洗濯機の部屋の案のうち）。干す・勝手口の指標は `laundry.test.ts` が持つ。勝手口の文を出さない形（R-IDX-11）は合成データで固定
- **3案の多様性（R-SEL-05）**: 選抜は `similarity.ts` の `overlap`（24点標本）と `conceptKey` を使う。退行防止は `similarity.test.ts`
- **直下率（観測 R-IDX-09・10）**: v16 の中央値は上の実測。R-IDX-10（帯ごとの内訳）は削除した。LDK 真上の個室の間仕切りは型に固有で解けない
- **窓（R-EXT-08）**: R-WIN-03（通風の評価）は観測のみ。R-WIN-05（道路側の視線）は未対応（R-EXT-12 と一緒）。角部屋の二面採光を生成ルールで寄せるのは未対応
- **家具（R-EXT-10）**: ラベルを省略した部屋は家具のある部屋の一部。R-EXT-10 本体（余白の定義・ハード制約か減点か）は未決定
- **ドア弧**: R-DOOR-12（wc・キッチンで器具と弧が重なる）、R-DOOR-16（wc の外開き特例）、R-DOOR-15（VIA どうしのタイブレーク）が残り
- **駐車場・庭**: 敷地の配置図・目安・文は実施済み（`site.ts`。生成不変）。生成への反映（駐車の側に玄関・庭の側に LDK の角、敷地寸法の入力、隣地の窓）は未実施。スコアの加点は試算で不採用
- **3案が揃わない境界条件（R-INFEAS-09）**: `BOUNDARY` の6件は実現可能だが全 seed で0案。診断と代替案は `diagnoseEmpty`
- **見送り候補（v2 以降）**: アイソメ表示、好みプリセット、北道路・東西道路・L字外形・中庭型、汎用スライシング木

## コーディング規約

- TypeScript strict 前提。`any` の濫用禁止（境界で必要な場合は理由コメント）
- 入力データは破壊的に変更しない。内部で書き換える作業用データは関数内で新しく作る
- `tsconfig.app.json` は `noUncheckedIndexedAccess: true`。配列・Record の添字アクセスは undefined を考慮し、非nullアサーション（`!`）で黙らせない
- UIテキストは日本語。コミットメッセージも日本語
- 描画品質は生成と同じくらい重要（壁の太さ、ドアの開き弧、窓、水回りの器具、階段の段と矢印、和室の畳目、部屋ラベルのサイズ出し分け）

## テスト方針

- golden は2本立て。**v1 の正解は `legacy/index.html`**（`golden.test.ts` が vm で実行し、`planName` / `planTags` を比較）。**現行版の出力は `src/core/__fixtures__/` の gen-v16.json（総二階・平屋）・gen-v16-partial.json（部分二階）・gen-v16-living.json（リビング階段）・gen-v16-kaiyu.json（回遊動線）・gen-v16-shoes.json（シューズクローク）**。`golden-fixture.test.ts`（生成案・その seed の候補の件数/上位10件/ハッシュ・feasibility グリッド）、`golden-partial.test.ts`・`golden-living.test.ts`・`golden-kaiyu.test.ts`・`golden-shoes.test.ts` が通常の `npm test` で照合する。**派生出力（ドア・窓・家具）も fixture の `derived` にダイジェストで固定している**（`derivedDigest.ts`）。derive.ts・windows.ts・furnish.ts の出力が変わると golden が落ちる。意図した変更なら GEN_VERSION 手順と同じ UPDATE_GOLDEN で書き出す（生成が同じで派生出力だけ変えたときは `UPDATE_GOLDEN=force`。ただし derive.ts・windows.ts はスコアに効くので、それらを変えたら普通は生成も変わり、force でなく版上げの案件になる。force で済むのは furnish の変更やスコアに効かないドア形状の変更に限る）
- **GEN_VERSION を上げる手順**: (1) `GEN_VERSION` を上げる → (2) `UPDATE_GOLDEN=1 npx vitest run src/core/golden-fixture.test.ts src/core/golden-partial.test.ts src/core/golden-living.test.ts src/core/golden-kaiyu.test.ts src/core/golden-shoes.test.ts` で gen-v<新版>*.json を書き出す → (3) `npm test`・`npm run build` をグリーンにする。fixture の genVersion が現在の `GEN_VERSION` と同じまま中身だけ変わる更新は拒否される（`UPDATE_GOLDEN=force` のときだけ許可）。旧版の fixture は残さない（比べたいときは git の履歴から取る）
- **計測系テスト（windows・site・similarity・chokka・closet・laundry・loop）の標本**は、グリッドの提示案をライブ生成せず fixture の key から `planFromKey` で組み直す（`fixtureSamples.ts`）。各テストに fixture の genVersion が GEN_VERSION と一致する検査がある。生成が変われば golden-fixture が落ちる。人気6条件×6 seed の標本は windows・site・loop が `popularSample()`（fixture の cases から）で組み直す。chokka・similarity・laundry の人気6 と、生成過程を検証する部分はライブ生成のまま
- core のテストを vitest で書く。最低限: 人気条件（30坪/2階/個室3、30坪/平屋/個室3、35坪/2階/個室4）で複数 seed とも3案生成できる／生成プランが validator のハード制約を満たす／同じ seed + 入力で同じ結果になる
- 旧版のお気に入り・旧 key のテストは、`testing.ts` の `asOldPlan` で新エンジンの案を旧エンジンの案の形にして使う（旧エンジンは削除済み）
- build と test が両方グリーンでない状態で「完了」と報告しない。CI（`.github/workflows/ci.yml`）は pull_request で `npm test`・`npm run build` を回す

## 禁止事項

- GitHub へのプッシュはしない（この実行環境には remote 認証がない。プッシュは Muse 側の連携で行う）
- `legacy/` を削除・改変しない
- 機能追加のついでに生成アルゴリズムの仕様変更をしない（バグを見つけたら、挙動変更の有無を報告に明記する。生成結果が変わる変更は `GEN_VERSION` を上げて別PRで扱う）

## 作業ブランチ

- 作業は機能ごとのフィーチャーブランチを切って行い、PR 経由で `main` に入れる。`main` へ直接コミットしない
