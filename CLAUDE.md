# CLAUDE.md

このファイルは、このリポジトリで作業する Claude Code への指示書です。実装の前に必ず読んでください。

ここには現行（GEN_VERSION 16）の状態と、進め方・規約・手順・注意点だけを書く。過去の実測値・経緯は git の履歴（旧版の CLAUDE.md）に残っている。

## プロジェクト概要

- **MadoriApp**: 一軒家の間取りを3案生成するWebアプリ。アイデア出し用で、建築基準法・構造の厳密さは対象外。ただし「それっぽく見える」ことが重要
- 経緯: Muse のスペース（静的ページ）で作った単一HTML版が原型。React + TypeScript への移植は完了し、main にマージ済み
- 原型は `legacy/index.html`。挙動の正解として参照するもので、削除・改変しない
- **設計の正は `docs/design.md`（設計書）**。対象範囲、生成の設計、部屋の要件（最小の短辺などの数値基準）を受け入れ基準まで、要件IDつきで定める。設計書は目標の状態を含むので、実装との差は下の「未適合の要件」で確認する。ID は詰め直さない（削除は欠番）。作業別に読む章:
  - 生成ロジック: 4〜11章・13章 / UI・保存: 12章・14章・15章 / テスト: 16章
- 過去の実測値・経緯: git の履歴（旧版の CLAUDE.md）

## 生成方式の切替状態（GEN_VERSION 16。置き換え PR6）

**本番の生成は新エンジン（`src/core/random/`。ランダム配置＋吸収修復）に切り替わっている**（平屋・総二階・部分二階の全形。設計は `docs/design.md` 18 章）。旧エンジン（固定3帯: `slicing.ts`・`archetypes.ts`・`living.ts`・`stack.ts`・`hall.ts` と `generate.ts` の候補プール）は本番の経路から外れて残っており、**PR7 で削除する**。それまで次の対応で読む:

- 本番の入口: `generate.ts` の `generatePlans(cfg, seed)`（新エンジン。実現可能でない条件は0案）・`generateWithStats`・`candidatesOf`（seed ごとの有効候補）。旧: `generatePlansLegacy`・`candidatePool`・`enumeratePlans`・`galleryPlans`。選抜 `selectPlans` は `select.ts`（両エンジン共通）
- 実現可能性: `program.ts` の `feasibility` は新実装（`random/feasibility.ts`。面積の計算＋平屋の吹抜・リビング階段。同期・軽量）。0案の診断 `diagnoseEmpty` は `random/diagnose.ts`（理由は `zeroReason` の面積ベース、代替案は固定 seed `DIAG_SEED`=1 で再生成して3案を確かめたものだけ）。旧: `feasibilityLegacy`・`diagnoseEmptyLegacy`
- Worker（`src/worker/`）: generate（応答の `poolCount` は seed の有効候補数）・diagnose・gallery（`randomGalleryPlans(cfg, seed)`。要求に seed を持つ）。App の「別の3案」は seed+1 を1回だけ生成、代替案・おまかせ条件は固定 seed 1 で開く（R-GEN-22・R-INFEAS-15）。おまかせ条件の成立表は未作成で、固定 seed の生成で確かめる
- key: 提示案は `Plan.trial` を持ち、`keyOfPlan` で `r-` 形式になる。旧 key の復元（`planFromKey` の旧経路）は動く
- **下の「アーキテクチャ」の core（生成）の記述と「生成ロジックの不変条件」「未適合の要件」は GEN_VERSION 15 の旧エンジンの記述で、PR7 まで書き換えない**。新エンジンの実測は「未適合の要件」の先頭の v16 の項に載せる

## 技術スタック・コマンド

React 19 / TypeScript（strict）/ Vite / Tailwind CSS v4（@tailwindcss/vite）/ vitest / npm

```bash
npm install   # 依存インストール
npm run dev   # 開発サーバー
npm run build # 型チェック + 本番ビルド
npm test      # vitest（約11分。グリッドのプール構築が重い）
```

## アーキテクチャ

`src/core/` は生成ロジックの中核で、**フレームワーク非依存の純TypeScript**（React・DOM・ブラウザAPIに依存しない。Node/vitest でそのまま動く状態を保つ）。

### core（生成）

- `types.ts`: 部屋・プラン・入力の型。`Variant.hN`（2階建ての北帯の高さ 5/6）、`Door.kind` に扉のない開口 `'open'` と引き戸 `'slide'`、`Floor.fp?`（その階の板。総二階では付けない）
- `rng.ts`: seed付き乱数（mulberry32系）。再現性の要
- `rooms.ts`: 部屋種別（目標/最小/最大面積）、居室（HABITABLE）・通り抜け可否（VIA）、`MIN_SHORT`（最小の短辺）、`findEntry`（玄関として扱う部屋。結合セル doma は玄関を兼ねる）、付属収納の持ち主の共通部品（`isOwnerOf`・`ownerOf`・`ownerMap`・`rewriteOf`）、結合セルの名前 `NAME_ENTRY_DOMA`・`NAME_KITCHEN_PANTRY`（slicing と stack が共有）、`ENTRY_MIN_W`=4・`ENTRY_MAX_D`=5（玄関の形。下の「玄関の形」）、`ENTRY_HALL`・`isEntryHall`・`bandHall`（玄関ホールを除く最初のホール。validate/stair/circulation/hall/carve/slicing/backdoor が「ホール」と言うときはこれ）
- `slicing.ts`: 固定3帯の割り付け。`waterfill`（clamp付き二分探索＋最大剰余法）、`layoutBand`（帯内の幅配分。余りは吸収セルへ、溢れたら結合クラスタ（玄関+土間 → キッチン+パントリー）を順に結合）、`layoutFloor`（帯の高さ配分。`{ rooms, heights }`、`capH` で上限）、`footprintList`・`footprintPairs`（外形候補）。帯内の幅と帯の高さの下限に `minShort`。個室セルに幅2のクローゼット（`closet`: `'soft'`/`'hard'`。長さ8超は外壁側8セルだけ残し、ホール側を廊下収納にする `capClosets`）。`align`/`alignD` で 2F のセル境界を 1F の壁の x に寄せる（`alignWidths`。固定幅セル・合計幅は不変、最大面積の超過を増やさない）。`ignoreMinShort` は診断専用。**汎用のスライシング木は未実装（行わない）**
- `living.ts`（GEN_VERSION 11。R-STAIR-10・12・13）: リビング階段。こだわり `livingStair`（2階建てだけ。判定は `types.ts` の `isLivingStairCfg`。平屋は吹抜と同じく `feasibility` が理由と代替案を出す。UI・URL には出るが、おまかせ条件は選ばない）を選んだ条件だけで効く。1F の割り付けの後・`trimHall` の前に `livingStair(rooms, plate)` が LDK ユニットに階段の口の前のホール帯を吸収させる（成立しなければ変種を棄却。`BuildFailure` `'living'`）。あわせて `applyVariant(..., living)` が 1F 南帯の LDK ユニットを階段側の端に寄せ、変種 `Variant.sc`（最も外側の軸。planKey の末尾 `-s`）で玄関の隣にシューズクローク（`store`、`NAME_SC`。下の「シューズクローク」）を足す。規則の切り替えは `FloorRules`（`{ livingStair: true }`）を `trimHall`・`stackOvers`・`carveFloor`・`validateRooms`・`guardViolations`（G4 の置き換え）・`mouthRuleOk`（口の全幅は LDK 1室でも可）に渡す。**部屋の形だけで規則を緩めない**（通常の生成が変わる）。案には `Plan.livingStair` を付け、`validateFloor` は 1F にこの印で規則を渡す
- シューズクローク（GEN_VERSION 13。R-PROG-16・R-DOOR-17）: こだわり `shoeCloak`（`isShoeCloakCfg`。平屋・2階建て。UI・URL には出るが、おまかせ条件は選ばない）を選んだ条件は、`generate.ts` の `variantsFor` が変種の列を SC ありだけに置き換える（回遊動線と両方なら端寄せを掛ける）。`applyVariant` は `variant.sc` の 1F 南帯で玄関ユニットの後ろに SC を足し、`buildPlan` は後処理の後の 1F に SC がなければ棄却する（`BuildFailure` `'shoes'`）。診断の正規形は `canonicalFor`（SC あり）。`carve.ts` は SC を個室のクローゼットに付け替えず、納戸にも改名しない。**SC の扉は玄関・土間との間だけ**（`derive.ts` の `doorOK`。リビング階段の SC にも効く）。案には `Plan.shoeCloak` を付け、名前・タグ・解説文はこの印で反映する（リビング階段の SC の案には付けない）
- 玄関の形（GEN_VERSION 14。R-SPACE-50〜54）: 玄関・土間（結合セル「玄関・土間」を含む）は、割り付けの幅の下限 4（`layoutBand`）・奥行の上限 5（`stackOvers`。結合セルは最小面積で決まる 7〜8 が優先）。北の残りは「玄関ホール（幅 w−2）＋玄関収納（幅 2、`store`、持ち主は玄関・土間）」（入らなければ全部玄関ホール）、東西に隣り合う玄関ホールは1室にまとめる。`trimHall` は玄関・土間にホール帯を吸収させない（`HALL_RULES.entryNoAbsorb`）。**条件単位のフォールバック**（`generate.ts` の `buildPool`）: 候補プール（重複除去の後）が3件に満たない条件だけ、プール全体を以前の玄関の規則（`Variant.oldEntry`。幅の下限・奥行の上限・玄関収納・統合なし、`entryMaxOnly` の吸収あり）で作り直す。判定は件数だけで seed に依存しない。planKey の末尾は `-o`。`FloorRules.oldEntry`・`LayoutFloorOpts.oldEntry` で切り替え、`canonicalFor`（診断の正規形）と `poolSizeWithoutStairUnify` は以前の規則。`planFromKey` は `-o` の key を条件がフォールバックするか確かめずに組む。あわせて 2F の WIC のある主寝室にクローゼットが付く・WIC と辺を共有しない案は `buildPlan` で棄却する
- `stack.ts`（GEN_VERSION 10。R-SPACE-43・46）: 列の積み `stackOvers(rooms, plate)`（階ごとの純関数）。`trimHall` の後・`carveFloor` の前（`archetypes.ts` の `postLayout`）に、最大面積を超える部屋（LDK・ホール・階段・吹抜・収納系を除く）を「主室＋付属（面積 6〜16 の収納。持ち主が個室ならクローゼット）」に割る。玄関・土間は南を主室にして北の残りを玄関ホール（`ENTRY_HALL`）にする（奥行の上限と玄関収納は上の「玄関の形」）。洗面・ランドリーはホール側に付属を付けず、東西の外壁に接していれば付属を外壁と反対側に付ける（洗濯動線のため）。採るのは `validateRooms` と付属の持ち主との辺の共有を満たすときだけ。最大3周。割った部屋は配列の末尾へ移るので並び順に頼らない。玄関ホールは廊下率に数え、帯のホール・玄関/土間との間は開口（`derive.ts` の `isEntryOpening`）
- `program.ts`: 実現可能性 `feasibility` と、0案時の診断 `diagnoseEmpty`（崩れた階の理由、`generatePlans` が実際に3案を返す代替案を最大3件。1変更で出ないときだけ2変更の組合せ）。入力→部屋プログラムは `archetypes.ts` の `bandsFor`
- `archetypes.ts`: アーキタイプ、`applyVariant`、`buildPlan`（1F→2Fの順。2階建ての北帯を `fixedH = hN` で両階共通にし、割り付けの後に `trimHall` → `stackOvers` → `carveFloor`。階段の上下一致（x・y・幅・高さ）・吹抜がLDK直上に収まるかを検査し、満たさなければ null。2F は 1F の壁に寄せて割り付け直し、`validateRooms` に落ちる／個室収納が減るときは寄せない 2F にフォールバック。診断専用 `ignoreStairUnify`。1F メモのキー `f1MemoKey` に hN を含む）
- `derive.ts`: 隣接グラフからのドア自動生成。玄関・土間とキッチンの間は扉を付けず、WIC は主寝室とだけ、パントリーはキッチン・LDK・玄関・土間とだけ（GEN_VERSION 15。R-DOOR-21〜23）。階段は相手が `STAIR_OPEN_TYPES`（ホール・玄関・土間・LDK）のときだけ、扉でなく開口 `'open'`（`openingPassage` は前の 2×2 の通路）。玄関・土間とホールの間も開口、和室に接する扉・ホール-キッチン・キッチン-洗面は引き戸 `'slide'`、キッチン-LDK は開口（R-DOOR-18〜20）。ドアの形状は `doorSwing`、`separateSwings` が弧の重なりを避ける。ドア除外表 `NO_DOOR_PAIRS`/`PAIR_OK_PAIRS` は `pairKey`（アルファベット順）の Set で照合（`derive.test.ts` が正規形を検査）
- `windows.ts`: 窓の導出 `computeWindows` と観測 `windowStats`（二面採光率・通風 A/B/C）。窓の配置は生成には入っていない（スコア「二面採光」が参照。fixture には derived のダイジェストとして入っている）。独立実装は `testing.ts`
- `validate.ts`: ハード制約。全室への到達可能性（起点は `findEntry`）・居室の外壁接触・最低面積・最小の短辺（安全網）・水回りの隣接（`wetViolations`）・ホールの長さ（`HALL_RULES.minHallLen`=4）・階段の口の全幅（`stairMouthCovered`）・動線ガード。`validateRooms(rooms, rect)` が本体
- `hall.ts`: `trimHall`（ホール帯の端を隣の部屋が吸収。玄関/土間は吸収しない（フォールバックの規則では最大面積以下なら可）。採るのは `validateRooms`・付属の持ち主との辺共有・`mouthRuleOk`・個室収納が減らない、を満たすときだけ）
- `carve.ts`: 割り付け後の収納化 `carveFloor`（付け替え → ホール帯の行き止まり → 最大面積超の水回りの外壁側2列を収納に）。`withCarveMemo(fn)` は同期関数専用のメモ（非同期を渡すと効かない。返り値の配列は共有するので書き換えない）。持ち主のない奥行>2 の `store` は表示名「納戸」
- `closets.ts`: 個室収納の判定（`storageOf`・`privateStorageOf`（1階分）・`privateStorageCount`・`storageRatio`）と持ち主の辺の共有 `ownersShare`（hall・stack が使う）。score と explain が共有
- `stair.ts`: 階段の幾何。`STAIR_W`=4・`STAIR_HS`=[5,6]（折り返し 4×5/4×6。4×4 は成立しない）、`stairMouthCovered`・`hallCoversMouth`・`stairGeom`（旧版の直進・4×4 は null）
- `circulation.ts`: `HALL_RULES`（固定値。`Object.freeze` + `Readonly` で読み取り専用。変えたら GEN_VERSION と fixture を更新）、`guardViolations`（G1〜G4）、`mouthRuleOk`
- `score.ts`: ソフトスコア。重みは `score.ts`・design.md R-EVAL-07 が正（二面採光 0.18、個室収納 0.10、他は ×0.9 のまま）。面積適合・縦横比は付属収納（`Room.of` を持つ部屋）を除く
- `diversity.ts`・`similarity.ts`: 3案の多様性。`overlap`（部屋配置の重なり）・`conceptKey`（K3）・`trioSimilarity`。`selectPlans` が選抜に使う。`testing.ts` に独立実装
- `describe.ts`: 名前・特徴タグ。`explain.ts`: 解説文 `explainPlan`（スコア内訳・配置・入力だけから2〜3文。当てはまらない特徴は書かない。**出力は fixture に入っているので文を足さない**）
- `generate.ts`: パイプライン統括。`candidatePool`（seed 非依存・メモ化）、`dedupeBySig`、`selectPlans`、`generatePlansUncached`（診断用）、`GEN_VERSION`。**プールの案は書き換えない**（案どうしで `Room.of` 等を共有する）。変種の列挙は最内側に closet モード、2階建てはその外に hN
- `enumerate.ts`: 候補ギャラリー用（`enumeratePlans`・`galleryPlans`）、`planKey` の生成・解析と `planFromKey`（v5 以前の key は null）。key は `arch-WxH-<変種>[-h<hN>][-p<W2>x<H2>][-k][-s][-e][-o]`
- `chokka.ts`: 壁の直下率の観測（生成・スコアは参照しない）。`testing.ts` に独立実装
- `site.ts`・`siteText.ts`（敷地反映。**生成・スコア・名前・タグ・`cfgId`・fixture には一切効かない**）: `siteLayout`（駐車・ポーチ・通路・庭・デッキ・生け垣・敷地）、`siteStats`、`siteCaption`、`explainSite`（`explainPlan` とは別関数。そこに文を足さない）
- `loop.ts`: 回遊動線の判定 `hasHouseworkLoop(plan)`（家事回遊。**生成・スコアは参照しない**。観測は `loop.test.ts`）。1F のドア・開口（付属収納の折れ戸を除く）のグラフで、ホール類（ホール・玄関ホール・玄関・土間）のつながるものを1つの空間にまとめ、通過できる部屋（その空間・LDK・キッチン・パントリー・洗面・ランドリー。階段・吹抜・付属収納などは入れない）だけを通る閉路（並行辺は1本）のうち、「LDK かキッチン」と「洗面かランドリー」の両方を含むものがあれば真。独立実装は `testing.ts`。GEN_VERSION 15 の提示案: 人気6 0%・グリッド総二階 12.9%・平屋 0%・部分二階 20.5%（`loop.test.ts` が件数で固定。生成が変われば測り直す）。こだわり「回遊動線」（GEN_VERSION 12）は、生成で使う: `hall.ts` の `trimHall` が第1周で家事回遊のできる切り取りを探し（R-SPACE-48）、`archetypes.ts` が端寄せの変種（R-SPACE-49）と家事回遊のない案の棄却（R-FLOW-09）を行う。選ばない条件の生成は変わらない
- `backdoor.ts`・`laundry.ts`・`washer.ts`（洗濯動線。**観測と描画のみ。`computeDoors`・スコア・`computeWindows` に入れない**）: 勝手口候補・物干し場・洗濯機の部屋 `washerRoom`・経路 `laundryRoutes`・`laundryStats`・`laundryClause`（敷地の文）。洗濯機・室内干しパイプの描画位置は `washer.ts`
- `furnish.ts`: 家具の決定的な自動配置。ドアの弧・開口の通路・カウンター・既配置家具を避け、置けなければ置かない。部屋名ラベルは避けず、家具の後に `labelSpot` が空いた場所へ置く
- `testing.ts`: テスト共有の条件セットと独立検証（閾値表 `SHORT_MIN` は `MIN_SHORT` と別に持つ）。`CONDITIONS`・`PARTIAL_CONDITIONS`・`BOUNDARY`（0案の境界条件6件）
- `fixtureSamples.ts`: 計測系テストの標本を fixture の planKey から `planFromKey` で組み直す（テスト専用。`gridFullSample`・`gridPartSample`・人気6 の `popularSample`）

### UI・lib

- `src/components/`: 入力フォーム、PlanCard、SVG図面（`FloorSvg`。階段は `Fixtures.tsx` の `UStair`、開口は `OpeningGap`、引き戸は `SlideDoor`）、拡大モーダル、`Gallery`、`FavoritesShelf`、`StarButton`、`Furniture`、`FlowOverlay`、`SiteSvg`（敷地図。拡大・印刷のみ、PNG に含めない）。印刷は PlanCard の print 専用ブロック
- `src/lib/`: `hash.ts`（URLハッシュ。`c` = 入力+seed+v、`p` = planKey）、`seedNav.ts`、`favorites.ts`（保存形式・上限30件・壊れたデータの復旧。旧版（`isOldVersion`）の合計点は式が違うので「旧バージョン」の印と注記）、`metrics.ts`、`randomCondition.ts`、`features.ts`（こだわりの唯一の定義。現在11種。`noRandom` の付くキー（リビング階段・回遊動線・シューズクローク）はおまかせ条件が選ばない）、`flow.ts`（動線 `computeFlows`。core ではなく lib）、`exportPng.ts`（SVG→PNG。文字列処理とブラウザAPIを分離）
- `src/App.tsx`: 画面の合成と状態管理（表示 seed の履歴は上限20、ハッシュには入れない）

## 生成ロジックの不変条件（安易に変えないこと）

設計は技術相談で確定済み。生成アルゴリズムを意図して変える場合は `GEN_VERSION` を上げ、ゴールデンテスト（`__fixtures__/gen-v<GEN_VERSION>*.json`）を更新する（手順は「テスト方針」）。**現在は GEN_VERSION 15**。

- 単位: **1セル = 455mm（半間）**。1畳 = 8セル²、1坪 = 16セル²。座標はすべて整数セル
- 骨格: **固定3帯構成**（北帯 / ホール帯 / 南帯。1Fの階段は北帯、LDK等は南帯）。2階建ての北帯の高さ hN（5・6）は両階共通で、階段は上下で同じ 4×hN の折り返し。割り付けの後にホール帯の端を隣の部屋が吸収（`hall.ts`）、最大面積超過は列の積み（`stack.ts`）。帯の高さ・幅は water-filling。座標のスナップはしない。変種（クラスタ列の逆順・階段の東西・2F個室の南北配分）で幅を出す
- パイプライン: 候補プール（seed と無関係に全部作る: 派生（ドア・窓）→ ハード制約で棄却 → スコア → 左右反転の重複除去）→ seed による選抜（最良から8点以内の窓・温度2の Gumbel-top-k。概念キー＋重なり距離（0.20 → 0.15 → 0.10）で多様性を取る）で3案。seed は選抜にだけ使う
- リビング階段（GEN_VERSION 11）はこだわりで選んだときだけ。選ばない条件の提示案・プール・派生出力は GEN_VERSION 10 と同じ（書き出し時に v10 の2つの fixture と `genVersion` 以外の全項目が一致することを確認した）
- 扉の判定（GEN_VERSION 15。R-DOOR-21〜23）はすべての条件に効く。`doorOK` は carve の到達性・`validateRooms`・動線ガード・`trimHall`・回遊動線の判定が見るので、扉を付けるかどうかを変えると部屋の形とプールが変わる（扉の種別だけの変更は派生のみ）。玄関-キッチンの扉がないと、ホール帯の行き止まりを切ると玄関側がキッチンの扉でしかつながらなくなる案は、切り出しが棄却される
- 玄関の形（GEN_VERSION 14）はすべての条件に効く（フォールバックの条件の提示案は、planKey の末尾 `-o` を除いて GEN_VERSION 13 と同じ（グリッドで確認））。以下の各版の「選ばない条件は前の版と同じ」は、その版を上げたときの確認
- 回遊動線（GEN_VERSION 12）はこだわりで選んだときだけ。選ばない条件（リビング階段のみを含む）の提示案・プール・派生出力は GEN_VERSION 11 と同じ（書き出し時に v11 の3つの fixture と `genVersion` 以外の全項目が一致することを確認した）
- シューズクローク（GEN_VERSION 13）はこだわりで選んだときだけ。選ばない条件の提示案・プール・派生出力は GEN_VERSION 12 と同じ。例外はリビング階段を選んだ条件（回遊動線との両方選択を含む）の SC のある案で、扉の制限により派生出力のドアのダイジェストだけが変わる（書き出し時に v12 の4つの fixture と比べ、差分が `genVersion` と、`gen-v12-living.json` の 174 件・`gen-v12-kaiyu.json` の 79 件の `derived.*.doors`（すべて SC のある案）だけであることを確認した。提示案・キー・名前・タグ・解説文・プールは一致）
- 2F の切断線の寄せ（R-SPACE-35。ハード制約ではなく方針）: 2階建ての 2F のセル境界・クローゼット内壁を ±1 セルで 1F の壁の x に寄せる（D=1。D=2 は不採用）。クローゼットを失う寄せは採らない。直下率はスコア・ハード制約・解説文・タグにしない（観測のみ）。`trimHall` を 1F に合わせる案（C2）は不採用
- ハード制約: 到達可能性（VIA 集合）・居室の外壁接触・最低面積・最小の短辺（`MIN_SHORT`: 主寝室6・洋室/書斎/和室5・浴室/洗面/ランドリー/キッチン/WIC/玄関/土間3・トイレ/パントリー2。LDK・階段・ホール・吹抜・収納は対象外。短辺を優先するので最大面積超過は棄却しない）・水回りの隣接・階段まわりと動線（階段の口の全幅、ホールの長さ 4 以上、ガード G1〜G4、主寝室・洋室はホール・玄関・土間から（G3）、`keepStorage`、`entryNoAbsorb`）。階段の上下一致・吹抜がLDK直上は `buildPlan` で検査
- ドア: 浴室のドアは洗面とだけ。階段には扉を付けず、ホール・玄関・土間・LDK との間だけ開口
- キッチンと LDK の間は開口 `'open'`（R-DOOR-18。`derive.ts` の `isKitchenOpening`。開口前の通路は LDK 側。派生のみの変更で GEN_VERSION は 14 のまま）
- 扉の相手（GEN_VERSION 15。R-DOOR-21〜23）: 玄関・土間（結合セルを含む）とキッチンの間は扉なし（`NO_DOOR_PAIRS`。隣接は残す）。WIC の扉は主寝室とだけ。パントリーの扉はキッチン・LDK・玄関・土間とだけ。独立検証は `testing.ts` の `doorPartnerViolations`（golden-* の全提示案で違反 0）
- 扉の種別（派生のみの変更で、版は上げていない）: 玄関・土間（結合セルを含む）とホールの間は開口（R-DOOR-19）。和室に接する扉、キッチンとホール・洗面の間は引き戸 `'slide'`（R-DOOR-20。`derive.ts` の `isSlidingPair`。弧がなく、弧の分離の対象外）
- スコア: 現行の重みは `score.ts`。廊下の少なさは 8% 以下で満点・14% で0点の折れ線。ドアの数には階段の開口も数える。新しいスコア項目を足すと総二階の total が動くので足さない
- テンプレートは部屋単位ではなくクラスタ単位（玄関+土間、キッチン+パントリー、主寝室+WIC など）
- seed で再現可能にする。入力 + seed + genVersion は URL ハッシュに保存する
- 無理な条件（例: 20坪+個室5）は黙って要素を落とさず、理由と代替案を UI に出す
- 帯高さの揺らぎ（water-filling の目標比を seed で振る）は採用しない
- スコープ: アーキタイプ3個（2階建て）/ 2個（平屋）、南道路のみ、矩形外形のみ。中庭型・東西道路・L字外形は v2
- **部分二階**: 座標は1F基準の共通座標。`Floor.fp` はその階の板（総二階では付けない。付けると canon と golden が壊れる）。階ごとの矩形は `floorRect(plan, i)`。`Plan.W/H` は1Fの板、`totalArea` は各階の板面積の合計。2Fは1Fに内包され、北寄せ＋階段側寄せ。1Fとの関係は一辺共有の2形のみ（東西下屋 H2=H1・W2=W1−k、南下屋 W2=W1・H2=H1−k。k≥3。2F面積割合 0.35〜0.45）。`PlanConfig.story?: 'full'|'partial'`（`isPartial(cfg)`。平屋では無視）。`cfgId`・planKey・hash は部分二階のときだけ `p`/`story` を足す（総二階・平屋の文字列は不変）。LDK は1F前提なので describe/explain は `plan.H` のまま。UI は「2階の形」セグメント、FloorSvg が下屋のハッチを描く。成立しやすい条件は個室2〜4・30坪前後以上で、吹抜とは相性が悪い

## 未適合の要件・既知の問題（現行 GEN_VERSION 15。数値は特記がなければ回遊動線・リビング階段・シューズクロークを選ばない条件の GEN_VERSION 15 の実測。挙動は変えない）

設計書は目標を含む。次の要件は未適合で、GEN_VERSION 手順に従った別の変更でだけ満たす（R-DOC-09、R-DOC-10）。ここにないものは未調査で、確認したら追記する。品質改善の優先順は `docs/design.md` 17.2。経緯・過去の版の値は git の履歴を参照。

**スライシング木の PR2（通し列・ホールの終端）・PR3 は行わないと決めた**（`tree.ts`・R-SPACE-40〜42 は削除済み）。以下で「スライシング木の版で解く」としていた課題（直進階段・ホールの解消・角に居室を寄せる生成ルール・駐車の側に玄関を置く生成反映など）は、当面未対応のまま残る。

- **新エンジンの実測（GEN_VERSION 16。置き換え PR6。下の GEN_VERSION 15 の項より優先）**: 実現可能な条件（グリッド・平屋/総二階）93 → 135、うち3案がそろう 69 → 102（実現可能で0案 27・1案 5・2案 1）。部分二階 54 → 63（3案 44 → 53）、リビング階段 104 → 128（75 → 93）、回遊動線 147 → 198（109 → 144）、シューズクローク 294 → 394（196 → 274）。直下率の中央値は 人気6 51.3%・グリッド総二階 48.9%（R-VERIFY-25 の基準 50% を下回る）・部分二階 51.7%（v15 は 61.5/55.0/61.5）。二面採光率は 総二階・平屋 68.1%（v15 52.7%）・部分二階 67.9%（84.5%）。通風 C は部屋の 10〜16%（v15 ほぼ 0）。LDK が南面しない案はグリッド 57%・人気6 25%（庭・デッキの導出が効かない）。洗濯機を洗面に描ける率 約9%（v15 約60%）。個室を通って勝手口へ行く経路が人気6 2・グリッド 12 案。3案の多様性は大きく改善（重なり ≥0.8 の組 ≈0%、K3 が3案とも違う組 96〜100%）。平均点は 人気6 79.3・平屋 81.0・総二階 76.6・部分二階 74.4。こだわり条件で v15 は3案・v16 は3案未満になった3件: 32坪/部分二階/個室4/ランドリー+パントリー+WIC にリビング階段を足したもの、同じ条件に回遊動線を足したもの、36坪/部分二階/個室5/土間+SC+回遊動線。**テスト時間は約11分 → 約60分に悪化**（golden 系の条件ごとの生成が 1〜3 秒）。BOUNDARY は新エンジン用に作り直し（実現可能だが全 SEED で0案の6件。旧6件は `STRESS`・`BOUNDARY_LEGACY`）
- **最大面積（R-ROOM-01）**: ハード制約にしていない（棄却しない）。提示案の超過は グリッド総二階・平屋 268 室（v14 は 271）・部分二階 141・人気6 96。玄関の超過は 0。残りは浴室（厚さ 2 で割ると最小面積を割る）・トイレ・洗面・収納など。最大面積を超える収納はグリッド総二階・平屋で 82 室。ハード制約にするのは水回りの縦積みの後
- **収納率（R-IDX-02。目標10%以上）**: 中央値 人気6 13.7%（10%以上 93.5%）・グリッド 12.1%（69.1%）・部分二階 10.8%（62.9%）。玄関収納の分で上がった。退行防止の下限は `closet.test.ts`
- **個室のクローゼット（R-VERIFY-13。暫定適合）**: 全個室に収納が付く案は 人気6 63.9%、グリッド総二階・平屋 61.4%（v14 は 62.8%）、部分二階 61.4%。付かない個室は解説文の弱点で明示する。書斎・和室の収納は対象外。完全な適合（全案で全個室）は R-EXT-07
- **クローゼットの最小面積（既知。挙動は変えない）**: `capClosets` で面積 4（2×2）の廊下収納ができうる。収納は最小面積のハード制約の対象外なので棄却されない。直すなら別の GEN_VERSION
- **収納の奥行（R-ROOM-09）**: 収納は短辺の対象外（`min(w,h) ≤ 2` の押入型を表せないため）。R-EXT-06 で作り直す
- **廊下・ホール（R-SPACE-04・R-IDX-01。部分適合）**: 目標 5〜8%。玄関の北が必ず玄関ホール（廊下率に数える）になるので、GEN_VERSION 14 で悪化した（受け入れた代償）。中央値は 人気6 12.8%、グリッド総二階・平屋 9.5%（v14 は 9.1。8%以下 19.8%、v14 は 22.7%。GEN_VERSION 15 の扉ルールの代償。退行防止の上限 9.6%・下限 19%）、部分二階 9.1%（8%以下 16.7%。退行防止の下限は 15%）。2階の全幅ホールが残る。完全な適合は通し列・ホールの終端（未実装）
- **玄関の形（R-SPACE-50〜53。GEN_VERSION 14）**: 別々のセルの玄関は全案 4×5（縦横比 1.25。v13 の中央値は 2.5〜2.67）。別セルの土間も、平屋の 4×11 が1室あるほかは 4×5。結合セル「玄関・土間」は 4×7・4×8（1.75・2.0）で、奥行を切れない平屋の 4×10（2.5）が1室残る。フォールバックの条件は幅 3 の玄関のまま。こだわりなしでは発生せず、提示案が出るフォールバックの条件は リビング階段 1・回遊動線 8・シューズクローク 5・SC＋リビング階段 4・SC＋回遊動線 12（うちフォールバックで3案になるのは順に 1・4・5・4・6 の計20。残りは以前の規則でも2案）。0案の条件も形式上はフォールバックの結果。玄関収納と分けた玄関ホールは幅 2 の通路になる。SC を選んだ条件では玄関収納と SC が両方付く案がある
- **扉ルールの代償（GEN_VERSION 15。R-DOOR-21）**: 玄関-キッチンの扉をなくした結果、ホール帯の行き止まりを切れない平屋の案が出て、平均点はグリッド平屋 68.1 → 67.0、総二階・平屋の fixture（cases＋grid の提示案 387）で 71.71 → 71.25（−0.46）。3案がそろう条件の数はどの fixture でも v14 と同じ。提示案のキーが変わった条件は 総二階・平屋 33・部分二階 0・回遊動線 7・リビング階段 1・シューズクローク 29。平屋の解説文の「LDK は二面に窓」の出現率は人気条件の標本で 26.4% → 12.5%。玄関-主寝室の扉は残る（G3 と連動するので別の相談）
- **直進階段**: 未対応。帯では成立しない。R-STAIR-01・R-EVAL-18・R-DOOR-04・13・14 は適合
- **リビング階段（R-STAIR-06。生成は GEN_VERSION 11 で適合）**: 条件フォーム・URL・お気に入りで扱える（おまかせ条件は選ばない。R-INFEAS-07）。選んだ条件の指標は目標値の集計に入れず `golden-living.test.ts` が別に記録する（R-IDX-13）。3案がそろうのは 人気6の2階建て 5/5・総二階 31/50・部分二階 44/54（通常の生成と同じ件数）。直下率の中央値 49.4%・52.5%・55.7%（40%未満 14.4%・5.4%・7.6%。解説文の弱点に常に書く）、廊下率の中央値 8.8%・9.0%・9.4%、平均点 80.6・77.5・77.4
- **リビング階段の残り（既知）**: 配置が固定される方向に働くので3案の考え方の違いは出にくい（R-SEL-05 の母集団外）。シューズクローク（SC）は幅 2〜3 の細長い収納になり、最大面積・奥行を超えうる
- **シューズクローク（R-PROG-16。生成は GEN_VERSION 13 で適合）**: 条件フォーム・URL・お気に入りで扱える（おまかせ条件は選ばない。R-INFEAS-07）。選んだ条件の指標は目標値の集計に入れず `golden-shoes.test.ts` が別に記録する（R-IDX-15）。3案がそろうのは 人気6 6/6・総二階 21（選ばないとき 31）・平屋 37（38）・部分二階 43（44）、リビング階段と両方なら 人気 5/5・総二階 21・部分二階 43、回遊動線と両方なら 人気 6/6・総二階 21・平屋 31・部分二階 43（`-s-e` の案を含む。件数は `golden-shoes.test.ts` が固定）。落ちるのは 1F 南帯の幅が足りない条件（総二階 30坪など）で、診断は「シューズクロークを外す」を出す（R-INFEAS-12）。平均点は 人気 75.2・総二階 75.1・平屋 64.6・部分二階 75.0。収納率の中央値は 14.3〜17.9%、廊下率の中央値は 人気 9.6%・総二階 8.6%・平屋 10.3%・部分二階 9.1%
- **シューズクロークの残り（既知）**: SC は南帯の高さいっぱいの帯状で、収納の最大面積 16 を超える案が 62〜95%（面積の中央値 18〜22、最大 34。超える案は解説文の弱点に書く）。リビング階段と両方選ぶと3案の考え方（K3）が3種になる条件がない。扉は開き戸で描く。通り抜け型（土間 → SC → ホール）、SC の長さの抑制、総二階 30坪で成立させる別の置き場所は未対応。条件フォームの補足文と、図面の略称「SC」の凡例は未対応
- **回遊動線（R-FLOW-09。生成は GEN_VERSION 12 で適合）**: 条件フォーム・URL・お気に入りで扱える（おまかせ条件は選ばない。R-INFEAS-07）。選んだ条件の指標は目標値の集計に入れず `golden-kaiyu.test.ts` が別に記録する（R-IDX-14）。3案がそろうのは 人気6 6/6・両方 5/5・総二階 31・平屋 35・部分二階 43。直下率の中央値 人気 51.4%・総二階 55.2%・部分二階 60.8%（40%未満 15.6%・5.4%・0%。人気は両方選択の案を含む）、廊下率の中央値 9.7%・9.2%・8.8%・9.4%、平均点 76.2・76.8・64.9・77.0。3案に満たないのは 26坪/個室2/和室+ランドリー+パントリー+WIC の平屋と 36・40坪/個室5/土間の平屋、32坪/個室3/吹抜の部分二階（いずれも2案）。いずれも診断で「回遊動線を外す」を出す。配置を寄せた代償で、洗面・ランドリーが最大面積を超える案が増える（下りた洗面は 6×8 になりうる。解説文の弱点に書く）
- **洗面に LDK からしか入れない案（既知。挙動は変えない）**: 人気6 16.7%・グリッド総二階・平屋 32.4%（v13 は 29.5%）・部分二階 75.8%（v9 は 8.3%・22.7%・49.2%）。部分二階と人気6 の水準は受け入れる判断。`trimHall` で LDK がホール帯の端を吸収した結果で、G2 は LDK からの入口を許す。C4（G2 から LDK を外す）は成立条件を減らさないが平均点が −1.5〜−3.0 下がる（v10 の実測）ので別の設計相談に回す。観測は `laundryStats.washOnlyFromLdk`
- **洗濯動線の残り（R-FLOW-04・R-VERIFY-16。暫定適合）**: 洗う＝洗面に洗濯機を描ける割合は約6割（v14 の 61.5% → 59.3%。洗面が洗濯機の部屋の案のうち）、干す＝庭なし・勝手口なしで図に干す場所がない案は約10案（室内干しを除く）、しまう＝R-VERIFY-13 に依存。勝手口が付く案は 人気6 97.2%・グリッド 96.1%・部分二階 100%。勝手口経由の干す場所までの中央値は 人気6 3.4m・グリッド 3.1m・部分二階 2.0m、LDK 横切り（勝手口が付く案のうち `toDry.crossesLdk`。`laundry.test.ts` と同じ定義）は提示案で 0%。このため勝手口の文を出さない形（R-IDX-11）に当たる案は現在の標本にない（判定は `laundry.test.ts` が合成データで固定）
- **3案の多様性（R-SEL-05）**: 選抜は `similarity.ts` の `overlap`（24点標本）と `conceptKey` を使う。実測 GEN_VERSION 15（提示案）: 重なり ≥0.8 の組 人気6 0%・総二階・平屋 27.5%・部分二階 31.8%、K3 が3案とも違う組 0% / 29.0% / 20.5%（v13 は 5.6/27.5/31.8% と 0/40.6/52.3%。総二階だけでは GEN_VERSION 14 で 51.6% → 25.8%）。**K3 の低下は玄関の形（GEN_VERSION 14）の改善と引き換えに受け入れた**。原因（選抜の窓の中の概念の偏り）は未確認で、直すなら選抜側の別の相談。標本の細かさ 16・32 の似通った組は v8 の値の85% 以下（部分二階は旧標本を同じ細かさで測った値と比べる）。人気6 の平均点の v8 比は +1.30（退行防止の上限 1.4）。人気6 の K3 が伸びないのは構造的な限界。退行防止は `similarity.test.ts`
- **直下率（観測 R-IDX-09・10）**: GEN_VERSION 15 は人気6 61.5%・グリッド総二階 55.0%（v13 は 59.3%。40%未満 3.2%）・部分二階 61.5%（40%未満 0%）。退行防止の下限は 人気6 ≥55%・グリッド総二階 ≥52% かつ40%未満 ≤10%・部分二階 ≥54%。LDK 真上の個室の間仕切りは型に固有で解けない
- **窓（R-EXT-08）**: 二面採光率（提示案。GEN_VERSION 15）は 総二階・平屋 52.7%・部分二階 84.5%・人気6 75.8%（下限は `windows.test.ts` で ≥0.51・≥0.80・≥0.70）。通風 C は総二階・平屋 0.3%（3室。すべて平屋）・部分二階 0（退行防止: 総二階・平屋の C ≤1.5%、部分二階の C=0）。R-WIN-03（通風の評価）は観測のみ。R-WIN-05（道路側の視線）は未対応（R-EXT-12 と一緒）。角部屋の二面採光を生成ルールで寄せるのは未対応
- **家具（R-EXT-10）**: 置ける率は LDK 280/280・主寝室 280/280・洋室 570/570（`furnish.test.ts` の下限 0.95）。ラベルを省略した部屋は家具のある部屋の 4.6%（上限 0.065 で固定）。R-EXT-10 本体（余白の定義・ハード制約か減点か）は未決定
- **ドア弧**: R-DOOR-12（wc・キッチンで器具と弧が重なる）、R-DOOR-16（wc の外開き特例）、R-DOOR-15（VIA どうしのタイブレーク）が残り
- **駐車場・庭**: 敷地の配置図・目安・文は実施済み（`site.ts`。生成不変）。生成への反映（駐車の側に玄関・庭の側に LDK の角、敷地寸法の入力、隣地の窓）は未実施。スコアの加点は試算で不採用
- **3案が揃わない境界条件（R-INFEAS-09）**: `BOUNDARY` の6件はすべて0案（階段で0案 3件、36坪/吹抜+個室4+WIC+書斎、26坪/個室2/土間、短辺で0案の30坪/平屋/個室5）。診断と代替案は `diagnoseEmpty`
- **見送り候補（v2 以降）**: アイソメ表示、好みプリセット、北道路・東西道路・L字外形・中庭型、ギャラリーの最遠点選択（`galleryPlans`）でスコアの低い案が混じる件

## コーディング規約

- TypeScript strict 前提。`any` の濫用禁止（境界で必要な場合は理由コメント）
- 帯・セルなどの入力データは破壊的に変更しない。内部で書き換える作業用データは関数内で新しく作る
- `tsconfig.app.json` は `noUncheckedIndexedAccess: true`。配列・Record の添字アクセスは undefined を考慮し、非nullアサーション（`!`）で黙らせない
- UIテキストは日本語。コミットメッセージも日本語
- 描画品質は生成と同じくらい重要（壁の太さ、ドアの開き弧、窓、水回りの器具、階段の段と矢印、和室の畳目、部屋ラベルのサイズ出し分け）

## テスト方針

- golden は2本立て。**v1 の正解は `legacy/index.html`**（`golden.test.ts` が vm で実行し、`planName` / `planTags` / `feasibility` を比較）。**現行版の出力は `src/core/__fixtures__/` の gen-v16.json（総二階・平屋）・gen-v16-partial.json（部分二階）・gen-v16-living.json（リビング階段）・gen-v16-kaiyu.json（回遊動線）・gen-v16-shoes.json（シューズクローク）**。`golden-fixture.test.ts`（生成案84件・候補プールの件数/上位10件/ハッシュ・feasibility グリッド192条件）、`golden-partial.test.ts`・`golden-living.test.ts`・`golden-kaiyu.test.ts`・`golden-shoes.test.ts` が通常の `npm test` で照合する。旧版の fixture と移行検証（archive）は削除した（必要なら git の履歴）。**派生出力（ドア・窓・家具）も fixture の `derived` にダイジェストで固定している**（`derivedDigest.ts`。提示案ごとに doors・windows・furniture の 16 桁ハッシュ。入力は幾何と種別だけで、表示名・面積・内部参照は含めない。対象は cases の全案と feasibility グリッドの全提示案）。derive.ts・windows.ts・furnish.ts の出力が変わると両 golden が落ちる。意図した変更なら GEN_VERSION 手順と同じ UPDATE_GOLDEN で書き出す（生成が同じで派生出力だけ変えたときは `UPDATE_GOLDEN=force`。ただし derive.ts・windows.ts はスコアに効くので、それらを変えたら普通は生成も変わり、force でなく版上げの案件になる。force で済むのは furnish の変更やスコアに効かないドア形状の変更に限る）
- **GEN_VERSION を上げる手順**: (1) `GEN_VERSION` を上げる → (2) `UPDATE_GOLDEN=1 npx vitest run src/core/golden-fixture.test.ts src/core/golden-partial.test.ts src/core/golden-living.test.ts src/core/golden-kaiyu.test.ts src/core/golden-shoes.test.ts` で gen-v<新版>.json・gen-v<新版>-partial.json・gen-v<新版>-living.json・gen-v<新版>-kaiyu.json・gen-v<新版>-shoes.json を書き出す → (3) `npm test`・`npm run build` をグリーンにする。fixture の genVersion が現在の `GEN_VERSION` と同じまま中身だけ変わる更新は拒否される（`UPDATE_GOLDEN=force` のときだけ許可）。旧版の fixture は残さない（比べたいときは git の履歴から取る）
- **計測系テスト（windows・site・similarity・chokka・closet・laundry・loop）の標本**は、グリッドの提示案をライブ生成せず fixture の planKey から `planFromKey` で組み直す（`fixtureSamples.ts`）。各テストに fixture の genVersion が GEN_VERSION と一致する検査がある。生成が変われば golden-fixture が落ちる。人気6条件×6 seed の標本は windows・site・loop が `popularSample()`（fixture の cases から）で組み直す。chokka・similarity・laundry の人気6 と、プール自体や生成過程を検証する部分はライブ生成のまま。直下率の退行防止（人気6・グリッドの中央値と40%未満）は `chokka.test.ts` が持ち、`golden-fixture.test.ts` は廊下率・LDK・階段だけを見る
- core のテストを vitest で書く。最低限: 人気条件（30坪/2階/個室3、30坪/平屋/個室3、35坪/2階/個室4）で複数 seed とも3案生成できる／生成プランが validator のハード制約を満たす／同じ seed + 入力で同じ結果になる
- build と test が両方グリーンでない状態で「完了」と報告しない。CI（`.github/workflows/ci.yml`）は pull_request で `npm test`・`npm run build` を回す

## 禁止事項

- GitHub へのプッシュはしない（この実行環境には remote 認証がない。プッシュは Muse 側の連携で行う）
- `legacy/` を削除・改変しない
- 機能追加のついでに生成アルゴリズムの仕様変更をしない（バグを見つけたら、挙動変更の有無を報告に明記する。生成結果が変わる変更は `GEN_VERSION` を上げて別PRで扱う）

## 作業ブランチ

- 作業は機能ごとのフィーチャーブランチを切って行い、PR 経由で `main` に入れる。`main` へ直接コミットしない
