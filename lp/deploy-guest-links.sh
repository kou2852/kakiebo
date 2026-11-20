#!/usr/bin/env bash
# 2026-11-21 LP のゲスト導線を同じサイトの /app/ に直接向ける
#   - lp/*.html の https://app.kurofukubo.com/?guest… を https://kurofukubo.com/app/?guest… に（24ファイル・68か所）
#     それまでは app.kurofukubo.com が新しいゲストを /app/ へ転送していた（1回余計に飛ぶ）。
#   - index.html「ブラウザで無料で始める」→「このページで無料で始める（登録不要）」
#   - 404.html「アプリを開く」→「家計簿を試す（登録不要）」
#   - analytics.js: kurofukubo.com/app/ 宛てのクリックも cta_app_start で数える（イベント名・項目は今まで通り）
#   ?guest の付かない app.kurofukubo.com（ログインする人向け。contact.html など）はそのまま。
#
# ⚠ 作業フォルダのファイルではなく、コミット済み（HEAD）の中身を上げる。未コミットの変更は本番に混ざらない。
# ⚠ s3 sync は使わない。下に並べたファイルだけを差し替える。
# 戻すとき: このコミットの1つ前を git show で取り出し、同じファイルを同じ Content-Type・Cache-Control で上げ直して無効化する
#   （app.kurofukubo.com/?guest は /app/ への転送が生きている限り、古いリンクのままでも動く）。
#
# 実行:  bash deploy-guest-links.sh
set -euo pipefail
export PYTHONUTF8=1 AWS_PAGER=""

BUCKET=kakeibo-lp-117953360790
DIST=E2ANL068WDF75Y
PROFILE=kakeibo-prod
REGION=us-east-1
CC="public, max-age=0, must-revalidate"

FILES="
404.html
about.html
guide-bs-pl.html
guide-budget.html
guide-categories.html
guide-credit-card.html
guide-csv.html
guide-double-entry.html
guide-dual-income.html
guide-emergency-fund.html
guide-family-bs.html
guide-furusato.html
guide-medical-expense.html
guide-moneyforward.html
guide-net-worth.html
guide-networth-average.html
guide-networth-howmuch.html
guide-networth-investments.html
guide-networth-trend.html
guide-privacy.html
guide-savings-rate.html
guide-start.html
guides.html
index.html
analytics.js
"

cd "$(dirname "$0")"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
for f in $FILES; do git show "HEAD:lp/$f" > "$TMP/$f"; done
# この3ファイルは、本番に出ている中身（「関連記事」の行）がコミット済みより新しい（別作業の未コミット分が先に出ている）。
# HEAD で上書きすると本番の「関連記事」が戻るので、本番の中身を取ってリンクの行き先だけ差し替えて上げる
PROD_BASED="guide-credit-card.html guide-double-entry.html guide-start.html"
for f in $PROD_BASED; do
  curl -sf "https://kurofukubo.com/$f" -o "$TMP/$f.prod" || { echo "  !! 本番の $f を取れません"; exit 1; }
  sed 's#https://app\.kurofukubo\.com/?guest#https://kurofukubo.com/app/?guest#g' "$TMP/$f.prod" > "$TMP/$f"
  # 本番との違いがリンクの行き先だけであること
  if ! diff <(sed 's#https://kurofukubo\.com/app/?guest#X#g' "$TMP/$f") <(sed 's#https://app\.kurofukubo\.com/?guest#X#g' "$TMP/$f.prod") >/dev/null; then
    echo "  !! $f: 本番との違いがリンクの行き先以外にもあります"; exit 1
  fi
  rm "$TMP/$f.prod"
done

echo "== 0. 事前確認（上げる中身 = HEAD） =="
aws sts get-caller-identity --profile "$PROFILE" --region "$REGION" --query Account --output text >/dev/null \
  || { echo "  !! aws にログインしていません（aws sso login --profile $PROFILE）"; exit 1; }
for f in $FILES; do
  if grep -q 'app\.kurofukubo\.com/?guest' "$TMP/$f"; then echo "  !! $f に app.kurofukubo.com/?guest が残っています"; exit 1; fi
done
grep -q 'このページで無料で始める（登録不要）' "$TMP/index.html" || { echo "  !! index.html の文言が新しくありません"; exit 1; }
grep -q "indexOf('/app/')" "$TMP/analytics.js" || { echo "  !! analytics.js が新しくありません"; exit 1; }
echo "  ok"

echo "== 1. 反映 =="
n=0
for f in $FILES; do
  case "$f" in
    *.html) ct="text/html; charset=utf-8" ;;
    *.js)   ct="text/javascript; charset=utf-8" ;;
  esac
  aws s3 cp "$TMP/$f" "s3://$BUCKET/$f" --profile "$PROFILE" --region "$REGION" \
    --content-type "$ct" --cache-control "$CC" --only-show-errors
  n=$((n+1)); echo "  uploaded: $f"
done
echo "  合計 $n 件"

echo "== 2. CloudFront 無効化 =="
PATHS="/"
for f in $FILES; do PATHS="$PATHS /$f"; done
MSYS_NO_PATHCONV=1 aws cloudfront create-invalidation \
  --distribution-id "$DIST" --paths $PATHS \
  --profile "$PROFILE" --region "$REGION" \
  --query 'Invalidation.{Id:Id,Status:Status}' --output table

echo
echo "== 完了。数分後に下で確認 =="
echo "  curl -s https://kurofukubo.com/ | grep -c 'app.kurofukubo.com/?guest'   # 0 が正しい"
echo "  curl -s https://kurofukubo.com/ | grep -c 'このページで無料で始める'     # 1 が正しい"
echo "  ブラウザ: https://kurofukubo.com/?noga=1"
