# 広告を消す（iOS・買い切り／月額／年額）— 提出用メモ

コード: `mobile/src/iap.js`・`mobile/src/components/AdFreeCard.jsx`（76c4f9c・9e833bf）。iOS だけ。Android は部品ごと外す（package.json の autolinking exclude）。

## 0. 2026-12-06 決定：3択（案A）

| 商品 | 種類 | 製品 ID | 価格 |
|---|---|---|---|
| 買い切り | 非消耗型 | `com.kurofukubo.app.removeads` | 1,500円 |
| 年額 | 自動更新サブスク（1年） | `com.kurofukubo.app.removeads.yearly` | 1,000円 |
| 月額 | 自動更新サブスク（1か月） | `com.kurofukubo.app.removeads.monthly` | 150円 |

月額と年額は同じサブスクリプショングループ（参照名 `Remove Ads`）に入れる。グループ内の順位は 年額＝1・月額＝2（上位から下位への変更は即時、下位への変更は次の更新から）。
各サブスクにも 表示名・説明・審査用スクリーンショットが要る。グループにも日本語の表示名（`広告を消す`）が要る。

## 1. App Store Connect に入れる値（買い切り）

| 項目 | 値 |
|---|---|
| 種類 | 非消耗型（Non-Consumable） |
| 参照名 | Remove Ads |
| 製品 ID | `com.kurofukubo.app.removeads`（コードと一字一句同じ。後から変えられない） |
| 価格 | （決める） |
| ファミリー共有 | **オフで出す**（2026-12-06 決定）。あとでオンにする。オフ→オンはできるが、オン→オフはできない。オンにしても、すでに買った人の購入はそのまま共有の対象になり、コードの変更は要らない（家族の端末でも起動時の購入履歴の照合で有効になる） |
| 表示名（日本語） | 広告を消す |
| 説明（日本語・55字以内） | 一度の購入で、バナーと全画面の広告をずっと表示しなくします。 |
| 審査用スクリーンショット | 設定 → 広告 の画面（「広告をずっと消す（買い切り）」と購入ボタンが写るもの） |
| 審査メモ | 下の 2. |

配信地域: EU を外す（App の「価格および配信状況」）。

## 2. 審査メモ（App Review Information の Notes に貼る）

```
In-App Purchase "広告を消す" (com.kurofukubo.app.removeads, non-consumable)
removes all banner and interstitial ads permanently.
Auto-renewable subscriptions com.kurofukubo.app.removeads.monthly / .yearly
remove the same ads while the subscription is active.

Where to find it:
Settings tab → 広告 (Ads). Also from the "広告を消す" button at the
bottom-right of the Home tab.

"購入する" = Buy, "購入を復元" = Restore Purchases (same screen).
No account or login is required to buy or restore.
The purchase is tied to the Apple ID, not to an app account.
```

## 3. 特定商取引法に基づく表記（下書き・未公開）

> ⚠ App Store 経由の販売でこの表記が必要かは未確認。載せる場合の下書き。
> 住所・電話番号は「請求があれば遅滞なく開示」とする形（消費者庁の運用で認められている省略）で書いてある。採用するかはユーザーが判断する。

| 項目 | 内容 |
|---|---|
| 販売事業者 | （氏名。請求があれば遅滞なく開示） |
| 運営責任者 | 同上 |
| 所在地 | 請求があれば遅滞なく開示します |
| 電話番号 | 請求があれば遅滞なく開示します |
| 連絡先 | お問い合わせフォーム（https://kurofukubo.com/ のお問い合わせ） |
| 販売価格 | 購入画面に表示する価格（税込） |
| 商品代金以外の必要料金 | 通信料はお客様のご負担です |
| 支払方法 | App Store の支払い方法 |
| 支払時期 | App Store での購入時 |
| 提供時期 | 購入の手続きが終わったあと、すぐに有効になります |
| 返品・キャンセル | デジタル商品の性質上、購入後の返品はお受けできません。返金は Apple の手続き（reportaproblem.apple.com）によります |
| 動作環境 | App Store の商品ページに記載の iOS のバージョン |

## 4. 確認の手順（Sandbox・実機）

1. App Store Connect で Sandbox テスターを作る
2. iPhone の 設定 → App Store → Sandbox アカウント にサインイン
3. TestFlight の 1.0.8 で 設定 → 広告 → 値段が表示されるか
4. 購入 → 広告（バナー・記帳後の全画面）が消えるか
5. アプリを消して入れ直す → 「購入を復元」で戻るか
6. 月額を購入 → 広告が消える。設定 → 広告 に「定期購入をご利用中」と「サブスクリプションを管理」が出る（Sandbox の月額は数分で更新・数回で終わる。終わったあとアプリに戻ると広告が戻る）
7. 購入をキャンセル → エラー表示が出ないか（何も起きないのが正しい）
8. 機内モードで「購入する」→ 「購入できませんでした」が出るか
