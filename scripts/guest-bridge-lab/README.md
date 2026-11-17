# guest-bridge-lab

ゲスト帳簿を `kurofukubo.com/app/`（ゲスト）から `app.kurofukubo.com`（登録後）へ渡す
ブリッジ方式を、本番にもアプリ本体にも触れずにブラウザで確かめるための最小構成。
判定は `frontend/src/utils/guestBridge.js`（実物をそのまま配る）で、ページは受信・保存領域・送信だけを行う。
データはすべて架空。

## 起動

```
node scripts/guest-bridge-lab/server.mjs
```

既定ポートは 8791（`GUEST_BRIDGE_LAB_PORT` で変更。8787・3000・3001 は使えない）。127.0.0.1 だけで待ち受ける。
`*.localhost` はブラウザが 127.0.0.1 に解決するので hosts の編集は不要。

| ホスト | 役 |
|---|---|
| `kk.localhost` | `kurofukubo.com` の代役（ゲスト側・ブリッジ） |
| `app.kk.localhost` | `app.kurofukubo.com` の代役（同じサイトの親） |
| `app.other.localhost` | 別サイトの親（対照） |

`*.localhost` は公開サフィックス一覧に無いので、既定の規則でサイトは `kk.localhost` と `other.localhost` に分かれる。

## 開く順番と期待結果

1. `http://kk.localhost:8791/seed.html` — 架空の仕訳3件の `kk4_guest` と、おとり（`kk_oauth`・`kk4`・`CognitoIdentityServiceProvider.x`）を書き、内容を表示する。
2. `http://app.kk.localhost:8791/host.html` — タブ名が `PASS`。帳簿が届く／おとりが含まれない／clear 後に `kk4_guest` が無い、の3つ。
   clear で `kk4_guest` が消えるので、もう一度試すときは 1 からやり直す。
3. `http://app.other.localhost:8791/host.html` — タブ名が `BLOCKED（期待どおり）`（ブリッジの `frame-ancestors` で読み込みが拒否されるか、応答が来ずにタイムアウト）。
4. probe（1 で書き直してから開く）
   - `http://app.kk.localhost:8791/probe.html` — 「見える」で期待どおり
   - `http://app.other.localhost:8791/probe.html` — 「見えない」で期待どおり（保存領域の分割）

`probe-frame.html` は `frame-ancestors *` で配り、真偽だけを `'*'` 宛てに返す検証専用ページ。本番には置かない。

## フェーズ2: ゲスト専用ビルドと受け取り

先に lab 用のビルドを作る（本番の Cognito・API の値は入れない。既存の `dist`・`dist-guest` は上書きしない）:

```
node scripts/guest-bridge-lab/build-lab.mjs
```

- `frontend/dist-guest-lab` … ゲスト専用ビルド。`http://kk.localhost:8791/app/` で配る。登録先・在否ページは app 役の `http://app.kk.localhost:8791/` を向く（本番には問い合わせない）
- `frontend/dist-lab` … 通常ビルド。在否ページ `/guest-presence.html`（と `/guest-presence/`）だけを配る

`/app/guest-bridge.html` は本番想定の `frame-ancestors http://app.kk.localhost:8791`、
`/guest-presence.html` は本番想定の `frame-ancestors http://kk.localhost:8791` で配る（どちらも X-Frame-Options なし）。

5. `http://kk.localhost:8791/app/` — ログイン画面を経ずにゲストとして始まる（ゲストのバナーが出る）。仕訳を1件以上入れる。
   「無料で登録」を押すと、同じタブで `http://app.kk.localhost:8791/?from=lpguest` へ移る（lab に app 本体は無いので 404。戻ると続きから使える＝`kk4_guest` が残っている）。
6. `http://app.kk.localhost:8791/handoff.html?case=existing` — `PASS`。既存アカウント扱いで取り込まず、LP 側の帳簿は残る。
7. `http://app.kk.localhost:8791/handoff.html?case=importfail` — `PASS`。取り込み失敗で clear せず、印も残る。
8. `http://app.kk.localhost:8791/handoff.html?case=new` — `PASS`。取り込み（固定IDなし・おとりなし）のあと clear され、LP 側の帳簿が消える。
   帳簿は 5 で入れたもの（または 1 の seed）を使う。もう一度試すときは帳簿を入れ直す。

`handoff.html` は実物の `guestHandoff.js`・`guestBridge.js`・`guestMigration.js` を使い、API だけメモリ上の偽物にしている。

## 既存の利用者を app 側へ送る（在否ページ）

`presence-lab.html` は開いたホストの印を付けたり消したりするだけの操作ページ（`?do=mark` / `?do=clear`）。
`?do=clear` は在否の印に加えて、30日の控え（`kk4_guest_backup`・`kk4_guest_backup__enc`・`kk4_guest_backup__encmeta`・`kk_guest_backup_meta`）と
受け取り済みの記録（`kk_guest_move_received`）も消す。表示の「控え・受け取りの記録が残っている」が `[]` なら消し残しなし。

9. 準備: `http://kk.localhost:8791/presence-lab.html?do=clear` と `http://app.kk.localhost:8791/presence-lab.html?do=clear`。
10. 印がある: `http://app.kk.localhost:8791/presence-lab.html?do=mark` → `http://kk.localhost:8791/app/` を開く。
    読み込み中の表示のまま約1秒以内に `http://app.kk.localhost:8791/` へ移る（lab に app 本体は無いので 404 になるが、アドレスバーが app 役のホストなら期待どおり）。
11. 2回目は聞かない: もう一度 `http://kk.localhost:8791/app/` を開く → 今度はゲスト版が始まる（確認済みの印が付いたため）。
    `http://kk.localhost:8791/presence-lab.html` で「確認済みの印: true」。
12. 印が無い: 9 をやり直し（両方の clear）→ `http://kk.localhost:8791/app/` → ゲスト版が始まる。
13. 使い始めた人は聞かない: 12 のあと app 役に印を付けても（`?do=mark`）、`/app/` はゲスト版のまま。

## 注意

- iOS Safari（ITP・保存領域の分割）は実機でしか確かめられない。PC のブラウザで PASS でも、iPhone・iPad で必ず確かめる。
- ブラウザのトラッキング防止やサードパーティ Cookie の設定で結果が変わりうる。結果にはブラウザ名と版を添える。

## 既存ゲストの引っ越し（app 役 → kk.localhost/app/）と30日の控え

lab の app 役（`http://app.kk.localhost:8791/`）は `dist-lab` の実物（通常ビルド）。Cognito は架空の値なのでログインフォームは使わない（どこにも届かない）。
引っ越しの案内と、新しいゲストの送り先は lab 用に有効（`VITE_GUEST_HOME_URL=http://kk.localhost:8791/app/`）。
`/guest-export.html` は本番想定の `frame-ancestors http://kk.localhost:8791`（X-Frame-Options なし）で配る。

準備: `http://kk.localhost:8791/presence-lab.html?do=clear` と `http://app.kk.localhost:8791/presence-lab.html?do=clear`。

14. 引っ越す（全画面の案内）: 先に `http://app.kk.localhost:8791/presence-lab.html?do=mark`（app 役を既存のゲストにする）
    → `http://app.kk.localhost:8791/` を開く → 中身が空なので、案内を出さずに `kk.localhost/app/` へ送られる（空の既存ゲストの扱い）。
    帳簿のある既存ゲストを見るには、`presence-lab.html?do=clear` のあと `http://app.kk.localhost:8791/seed.html` で架空の帳簿を書いてから
    `presence-lab.html?do=mark` → `http://app.kk.localhost:8791/` → 全画面の案内「ゲスト利用の場所が変わりました」（件数の1行・30日の控えの注記・閉じる手段なし）。
    「引っ越して続ける」→ `kk.localhost/app/` で「帳簿を引っ越しています…」→「引っ越しが完了しました。仕訳 3件 を…」→「はじめる」で同じ帳簿。
    app 役をもう一度開くとログイン画面になり、「以前の帳簿の控えがあります（…）。控えから戻して、引っ越しをやり直します」が出る。
    「アカウントを登録・ログインする方はこちら」は従来の登録・ログイン画面へ（lab の Cognito は架空なので、その先は試せない）。
15. 押さずに読めない: `http://kk.localhost:8791/export-probe.html` → タブ名が「応答なし（期待どおり）」。
16. 上書きしない: `kk.localhost/app/` で記帳してある状態で、app 役でも別の帳簿を作って「引っ越す」→ 一度だけ「こちらに既に帳簿があるため…」。
    app 役の帳簿も残っている。
17. 新しいゲストの送り先: 両方を clear → `http://app.kk.localhost:8791/?guest&utm_source=x` → `http://kk.localhost:8791/app/?guest=&utm_source=x` に移り、ゲスト版が始まる。
18. 控えから戻す: 14 のあと `http://kk.localhost:8791/move-lab.html?do=dropbook`（kk.localhost の localStorage を全部消す＝端末のデータ消去）
    → `http://kk.localhost:8791/app/` → 在否確認で app 役へ送られる → ログイン画面の「控えから戻す」→ ゲストとして帳簿が戻り、「引っ越す」の案内も出る。
19. 30日で控えを消す（kk.localhost/app/ 側から）: 14 をやり直した状態で
    `http://app.kk.localhost:8791/move-lab.html?do=age&days=31`（app 役の控えの記録を31日前に）と
    `http://kk.localhost:8791/move-lab.html?do=age&days=31`（受け取り済みの記録を31日前に）→ `http://kk.localhost:8791/app/` を開く（画面はすぐ出る）
    → `http://app.kk.localhost:8791/move-lab.html` で「控えあり: false」、`http://kk.localhost:8791/move-lab.html` で「消去済み: true」。
    29日にした場合は、どちらかが29日なら控えは消えない。
    ※ app 役のトップ（`/`）を開くと、そちらでも31日以上の控えは消える（app 側を開いたときの経路）。kk.localhost 側の経路を見るときは app 役のトップを開かない。

## 引っ越しを完了できなかったとき・引っ越し先に別の帳簿があるとき

20. 失敗させる: `http://app.kk.localhost:8791/__lab/export?off=1`（app 役の受け渡しページが応答しなくなる）→ 14 の「引っ越して続ける」
    → 約4秒で「引っ越しを完了できませんでした。帳簿は元の場所に残っています。」→「もう一度試す」で app 役の全画面へ戻る（帳簿は残っている）。
    `/__lab/export?off=0` で戻すと、もう一度押して完了できる。
21. 別の帳簿があるとき: `kk.localhost/app/` でゲストとして数件記帳しておく。app 役は `presence-lab.html?do=clear` → `seed.html` → `presence-lab.html?do=mark`
    → `http://app.kk.localhost:8791/` の「引っ越して続ける」→「引っ越し先に、すでに別の帳簿があります」。
    - 「以前の帳簿（仕訳 3件）に置き換える」→ 完了の表示 → `/app/` は seed の帳簿になる。設定画面に「置き換える前の帳簿の控えがあります…」→「控えと入れ替える」で、いまの帳簿と入れ替わる（どちらも消えない）。
    - 「いまの帳簿（仕訳 ○件）を使い続ける」→ 完了の表示 → `/app/` は元のまま。app 役のログイン画面に「控えから戻す」が出る（以前の帳簿は app 役の控えに残る）。
22. 暗号化: `http://app.kk.localhost:8791/enc-seed.html?keep=1` → `presence-lab.html?do=mark` → app 役の全画面は「暗号化された帳簿をそのまま引き継ぎます…」→ 引っ越し → 完了の表示 →「はじめる」で既存の解錠画面（パスフレーズ `lab-pass-123`）。

## 登録まわり（偽の API・新規アカウント相当）

23. (a) app 役の暗号化ゲスト: `http://app.kk.localhost:8791/enc-seed.html?keep=1` → `http://app.kk.localhost:8791/register-lab.html?case=local` → `PASS: 端末の鍵で読めた → 移行された`。
    鍵なし: `enc-seed.html?keep=0` → `register-lab.html?case=local` →「鍵なし: 暗号文は消えていない…」→ パスフレーズ `lab-pass-123`（違うものを入れると何度でもやり直せる）→ `PASS: パスフレーズで移行された`。
24. (b) `/app/` 側の暗号化ゲスト: `http://kk.localhost:8791/enc-seed.html?keep=0` → `http://app.kk.localhost:8791/register-lab.html?case=lp` → パスフレーズ → `PASS`（取り込まれ、LP 側の帳簿が消える）。
    平文のゲストなら `http://kk.localhost:8791/seed.html?settings=1` のあと同じページ（パスフレーズは聞かれない）。
    `?settings=1` は帳簿・おとりに加えて、運ぶ設定 `kk_onboarded=1`・`kk_theme=dark`・`kk_noanalytics=1` を LP 側に書く。
    `case=lp` は始める前に app 役の許可リストのキーを消し、本番の DataContext と同じく `writeSettings` に `mergeCarriedSettings(localStorage, s, 'move')` を渡す。
    `PASS` の条件（帳簿の結果に加えて「設定の確認」がすべて true）:
    - 許可リストのキーが届いた … app 役に `kk_onboarded`・`kk_theme`・`kk_noanalytics` が LP 側と同じ値で入る
    - おとりが届いていない … `kk_oauth`・`kk4`・`CognitoIdentityServiceProvider.x` が受け取った設定に無く、app 役にも DECOY の値が無い
    - LP側に設定が残っている … clear のあとに読み直した LP 側の設定に 3つのキーが残る（clear が消すのは帳簿だけ）
    `?settings=1` を付けずに seed した場合は「設定の確認」が false で `FAIL` になる（表示に手順が出る）。
25. (c) `register-lab.html?case=lp&mode=lpchange` → read のあとに LP 側で記帳 → `PASS`（outcome は migrated-lp-kept。LP 側に帳簿が残る）。
26. (d) `register-lab.html?case=lp&mode=partial` → 偽の API が一部しか保存しない → `PASS`（outcome は import-unverified。LP 側に帳簿が残る。
    設定は書かれない＝「設定が書かれていない」が true、app 役に3つのキーが無い。LP 側の設定は残る）。
    25・26 は LP 側の帳簿が残るので続けて試せる。24 のあとは帳簿を作り直す（`seed.html?settings=1`）。
    ※ この確認には `node scripts/guest-bridge-lab/build-lab.mjs` で作り直した `dist-guest-lab`（ブリッジが settings を返す版）が要る。

## 引っ越したあと、初回の案内が出ないこと（設定・状態も運ぶ）

27. app 役に帳簿のある既存ゲストを作る（14 の手順: `presence-lab.html?do=clear` → `seed.html` → `presence-lab.html?do=mark`）。
    続けて `http://app.kk.localhost:8791/move-lab.html?do=veteran`（初回の案内を見終えた状態にする。目印にテーマを dark にする）。
    kk.localhost 側は `http://kk.localhost:8791/move-lab.html?do=dropbook` で空にしておく。
28. `http://app.kk.localhost:8791/` →「引っ越して続ける」→ 完了の表示（この時点で画面が dark になる）→「はじめる」
    → **ダッシュボードに着く**。ガイドツアー・「使ってみていかがですか？」・「iPhoneアプリができました」は出ない。
    27 の `?do=veteran` の表示に「既存の利用者の状態にしました（…）」が出ることを確かめる（以前は `/config/updates.js` が拡張子なしで読む
    `./release` を lab が配っておらず、読み込みで止まって何も書かれなかった。server.mjs で `/config/release` も配るよう直したので、server.mjs を起動し直す）。
    比べるとき: 27 で `?do=veteran` を飛ばすと、従来どおり操作ガイドに着いてツアーが出る（初めての人と同じ）。
