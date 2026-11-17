#!/usr/bin/env bash
# ゲスト専用ビルド（frontend/dist-guest）を LP のバケットの app/ 以下へ置く（https://kurofukubo.com/app/）。
#   app/ 以外（バケット直下・LP のページ）には一切書かない。--delete は使わない（古い assets は残るが害はない）。
#   app/ に置いても意味の無いファイル（ads.txt・robots.txt・updates.json・OGP 画像・PWA アイコン）は上げない。
#   順番: assets → 画像 → guest-bridge.html → index.html（HTML が、まだ無い assets を指す瞬間を作らない）。
#
# 先に:  コミット → cd frontend && npm run build:guest → aws sso login --profile kakeibo-prod
# 実行:  bash lp/deploy-guest-app.sh
# 巻き戻し: 前のコミットで build:guest し直してこのスクリプトをもう一度。/app/ ごと止めるなら
#          aws s3 rm s3://kakeibo-lp-117953360790/app/index.html（と guest-bridge.html）→ /app/* を無効化
set -euo pipefail
export PYTHONUTF8=1 AWS_PAGER=""

BUCKET=kakeibo-lp-117953360790
DIST=E2ANL068WDF75Y
PROFILE=kakeibo-prod
REGION=us-east-1
CC_HTML="public, max-age=0, must-revalidate"
CC_ASSET="public, max-age=31536000, immutable"   # ファイル名にハッシュが付く
CC_IMAGE="public, max-age=86400"                 # ファイル名は固定
# 上げるもの（dist-guest 直下）と、上げないもの。どちらにも無いファイルがあれば止める（気づかずに上げない）
HTML=(guest-bridge.html index.html)
IMAGES=(favicon.svg favicon-16.png favicon-32.png apple-touch-icon.png howto-1-balance.gif howto-2-entry.gif ios-dashboard.webp ios-entry.webp)
SKIP=(ads.txt robots.txt updates.json ogp.png ogp-promo.png icon-192.png icon-512.png)

cd "$(dirname "$0")/.."
SRC=frontend/dist-guest

typeof() {
  case "$1" in
    *.html) echo "text/html; charset=utf-8" ;;
    *.js)   echo "text/javascript; charset=utf-8" ;;
    *.css)  echo "text/css; charset=utf-8" ;;
    *.svg)  echo "image/svg+xml" ;;
    *.png)  echo "image/png" ;;
    *.gif)  echo "image/gif" ;;
    *.webp) echo "image/webp" ;;
    *) echo "  !! Content-Type が決まらない: $1" >&2; exit 1 ;;
  esac
}

# 書き込みはすべてここを通す。宛先が app/ 以下でなければ止める
put() {
  local src=$1 key=$2 cc=$3 ct
  case "$key" in app/?*) ;; *) echo "  !! app/ 以外へは書かない: $key"; exit 1 ;; esac
  ct=$(typeof "$src")   # 決まらなければここで止まる（引数の中の $(...) だと set -e が効かない）
  aws s3 cp "$src" "s3://$BUCKET/$key" \
    --profile "$PROFILE" --region "$REGION" \
    --content-type "$ct" --cache-control "$cc" --only-show-errors
  echo "  uploaded: $key"
}

echo "== 0. 事前確認 =="
[ -d "$SRC" ] || { echo "  !! $SRC がありません: cd frontend && npm run build:guest"; exit 1; }
for f in "${HTML[@]}"; do [ -f "$SRC/$f" ] || { echo "  !! $SRC/$f がありません"; exit 1; }; done
# ビルドの元に未コミットの変更が無いこと（別件の作業中の変更を本番に混ぜない）
DIRTY=$(git status --porcelain -- frontend/src frontend/public frontend/index.html frontend/guest-bridge.html frontend/vite.config.js frontend/package.json)
[ -z "$DIRTY" ] || { echo "  !! frontend に未コミットの変更があります。コミットしてからビルドし直してください:"; echo "$DIRTY"; exit 1; }
# ビルドが最後のコミットより新しいこと
[ "$(stat -c %Y "$SRC/index.html")" -ge "$(git log -1 --format=%ct -- frontend)" ] \
  || { echo "  !! $SRC が最後のコミットより古い。npm run build:guest し直してください"; exit 1; }
# 本番の接続情報が入っていないこと（値そのものと、ドメインの両方で探す。値は表示しない）
for envf in frontend/.env.local frontend/.env.production; do
  [ -f "$envf" ] || continue
  while IFS='=' read -r k v; do
    case "$k" in VITE_API_URL|VITE_COGNITO_*) ;; *) continue ;; esac
    v=$(printf '%s' "$v" | tr -d '"\r')
    [ -n "$v" ] || continue
    if grep -rqF -- "$v" "$SRC"; then echo "  !! $SRC に $envf の $k の値が入っています"; exit 1; fi
  done < "$envf"
done
for p in amazoncognito.com execute-api; do
  if grep -rqF -- "$p" "$SRC"; then echo "  !! $SRC に $p が入っています"; exit 1; fi
done
# 直下のファイルが一覧どおりであること・assets は js と css だけであること
for f in "$SRC"/*; do
  b=$(basename "$f")
  [ "$b" = assets ] && continue
  printf '%s\n' "${HTML[@]}" "${IMAGES[@]}" "${SKIP[@]}" | grep -qxF "$b" || { echo "  !! 一覧に無いファイル: $b（上げるか上げないかを決めて一覧に足す）"; exit 1; }
done
for f in "$SRC"/assets/*; do
  case "$f" in *.js|*.css) ;; *) echo "  !! assets に js・css 以外: $(basename "$f")"; exit 1 ;; esac
done
aws sts get-caller-identity --profile "$PROFILE" --region "$REGION" --query Arn --output text >/dev/null \
  || { echo "  !! AWS にログインしていません: aws sso login --profile $PROFILE"; exit 1; }
echo "  ok"

echo "== 1. 反映（app/ 以下だけ） =="
for f in "$SRC"/assets/*; do put "$f" "app/assets/$(basename "$f")" "$CC_ASSET"; done
for f in "${IMAGES[@]}"; do put "$SRC/$f" "app/$f" "$CC_IMAGE"; done
for f in "${HTML[@]}"; do put "$SRC/$f" "app/$f" "$CC_HTML"; done

echo "== 2. CloudFront 無効化 =="
MSYS_NO_PATHCONV=1 aws cloudfront create-invalidation \
  --distribution-id "$DIST" \
  --paths "/app/*" "/app" \
  --profile "$PROFILE" --region "$REGION" \
  --query 'Invalidation.{Id:Id,Status:Status}' --output table

echo
echo "== 完了 =="
echo "  確認: curl -sI https://kurofukubo.com/app/ | grep -iE '^(HTTP|content-type|content-security-policy|x-frame-options)'"
echo "        # 200・text/html・CSP（frame-ancestors 'self'）・X-Frame-Options: SAMEORIGIN が正しい"
echo "        curl -sI https://kurofukubo.com/app/guest-bridge.html | grep -iE '^(HTTP|content-security-policy|x-frame-options|cache-control)'"
echo "        # 200・frame-ancestors https://app.kurofukubo.com・X-Frame-Options が無い が正しい"
echo "        curl -sI https://kurofukubo.com/app | grep -iE '^(HTTP|location)'   # 301 → /app/"
