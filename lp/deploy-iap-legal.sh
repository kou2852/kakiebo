#!/usr/bin/env bash
# 広告を消す課金（iOS）の審査前に、利用規約・プライバシーポリシー・特商法の3ページを公開する
#   コミット済みの版（HEAD）だけを上げる。作業中の未コミットの変更は載せない。
#
# 実行:  bash deploy-iap-legal.sh
set -euo pipefail
export PYTHONUTF8=1 AWS_PAGER=""

BUCKET=kakeibo-lp-117953360790
DIST=E2ANL068WDF75Y
PROFILE=kakeibo-prod
REGION=us-east-1
CC="public, max-age=0, must-revalidate"
FILES="terms.html privacy.html tokushoho.html"

cd "$(dirname "$0")"
TMPD=$(mktemp -d)

echo "== 0. 事前確認（HEAD の版を取り出す） =="
for f in $FILES; do
  git show "HEAD:lp/$f" > "$TMPD/$f" || { echo "  !! $f がコミットされていません"; exit 1; }
  echo "  ok: $f"
done

echo "== 1. 反映 =="
for f in $FILES; do
  aws s3 cp "$TMPD/$f" "s3://$BUCKET/$f" \
    --profile "$PROFILE" --region "$REGION" \
    --content-type "text/html; charset=utf-8" \
    --cache-control "$CC" --only-show-errors
  echo "  uploaded: $f"
done

echo "== 2. CloudFront 無効化 =="
MSYS_NO_PATHCONV=1 aws cloudfront create-invalidation \
  --distribution-id "$DIST" --paths /terms.html /privacy.html /tokushoho.html \
  --profile "$PROFILE" --region "$REGION" \
  --query 'Invalidation.{Id:Id,Status:Status}' --output table

rm -rf "$TMPD"
echo
echo "== 完了 =="
