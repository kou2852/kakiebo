#!/usr/bin/env bash
# app.kurofukubo.com の CSP（手作りの応答ヘッダーポリシー kurofukubo-app-csp-ro。テンプレート外）の
# frame-src に https://kurofukubo.com を1つだけ足す。ゲスト帳簿の受け渡しページ
# （https://kurofukubo.com/app/guest-bridge.html）を見えない iframe で開くために要る。
#
#   既定（引数なし）: 現行の設定を取得し、変更前後の CSP と差分を表示するだけ。何も変えない。
#   --apply         : 表示に続けて、取得時の ETag を付けて更新する（その間に他で変更されていれば失敗する）。
#
# CSP 以外の項目は1文字も変えない（変更後の設定から CSP を元に戻すと取得したものと完全に一致することを確かめる）。
# 応答ヘッダーポリシーの変更は配信中の応答にそのまま効くので、無効化は要らない。
# 巻き戻し: 表示される「変更前の CSP」に戻す（このスクリプトの逆。ETag を付けて update-response-headers-policy）。
#
# 先に:  aws sso login --profile kakeibo-prod
# 実行:  bash hosting/update-app-csp-frame-src.sh          （表示だけ）
#        bash hosting/update-app-csp-frame-src.sh --apply  （更新）
set -euo pipefail
export PYTHONUTF8=1 AWS_PAGER=""

PROFILE=kakeibo-prod
REGION=us-east-1
POLICY_NAME=kurofukubo-app-csp-ro
ADD=https://kurofukubo.com

APPLY=0
case "${1:-}" in
  "") ;;
  --apply) APPLY=1 ;;
  *) echo "  !! 不明な引数: $1（--apply だけ使える）"; exit 1 ;;
esac

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

echo "== 0. 事前確認 =="
aws sts get-caller-identity --profile "$PROFILE" --region "$REGION" --query Arn --output text >/dev/null \
  || { echo "  !! AWS にログインしていません: aws sso login --profile $PROFILE"; exit 1; }
ID=$(aws cloudfront list-response-headers-policies --type custom --profile "$PROFILE" --region "$REGION" \
  --query "ResponseHeadersPolicyList.Items[?ResponseHeadersPolicy.ResponseHeadersPolicyConfig.Name=='$POLICY_NAME'].ResponseHeadersPolicy.Id" \
  --output text)
[ -n "$ID" ] && [ "$ID" != "None" ] && [ "$(echo "$ID" | wc -w)" -eq 1 ] \
  || { echo "  !! $POLICY_NAME がちょうど1つ見つかりません（$ID）"; exit 1; }
echo "  policy: $POLICY_NAME ($ID)"

echo "== 1. 現行の設定を取得 =="
aws cloudfront get-response-headers-policy-config --id "$ID" --profile "$PROFILE" --region "$REGION" \
  --output json > "$WORK/got.json"

echo "== 2. frame-src に $ADD を足す（ローカルの処理） =="
# 出力: 1行目 = ETag、2行目 = 変更前の CSP、3行目 = 変更後の CSP。新しい設定は $WORK/new.json
node - "$WORK/got.json" "$WORK/new.json" "$ADD" > "$WORK/out.txt" <<'NODE'
const fs = require('fs');
const [, , gotPath, newPath, add] = process.argv;
const got = JSON.parse(fs.readFileSync(gotPath, 'utf8'));
const etag = got.ETag;
const cfg = got.ResponseHeadersPolicyConfig;
if (!etag || !cfg) throw new Error('ETag か ResponseHeadersPolicyConfig がありません');
const holder = cfg.SecurityHeadersConfig && cfg.SecurityHeadersConfig.ContentSecurityPolicy;
if (!holder || typeof holder.ContentSecurityPolicy !== 'string') throw new Error('CSP がありません');
const before = holder.ContentSecurityPolicy;
// 区切りや空白はそのまま残し、frame-src の区画の末尾にだけ足す（他の指令は1文字も変えない）
const parts = before.split(';');
const idx = parts.map((d, n) => (d.trim().split(/\s+/)[0].toLowerCase() === 'frame-src' ? n : -1)).filter((n) => n !== -1);
// frame-src が無いと既定は default-src になる。ここで新しく作ると意味が変わるので止める
if (idx.length !== 1) throw new Error(`frame-src が ${idx.length} 個あります（1個のときだけ扱う）。手で確認してください`);
const i = idx[0];
if (parts[i].trim().split(/\s+/).slice(1).includes(add)) { console.log(etag); console.log(before); console.log(before); process.exit(0); }
parts[i] = parts[i].replace(/(\s*)$/, ` ${add}$1`);
const after = parts.join(';');
const next = JSON.parse(JSON.stringify(cfg));
next.SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy = after;
// CSP 以外が1文字も変わっていないこと
const back = JSON.parse(JSON.stringify(next));
back.SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy = before;
if (JSON.stringify(back) !== JSON.stringify(cfg)) throw new Error('CSP 以外が変わっています');
// 未設定の XSSProtection は取得すると {} で返るが、そのまま送ると必須項目の欠落で拒否される。空のものだけ省く（未設定のまま）
const sh = next.SecurityHeadersConfig;
if (sh.XSSProtection && Object.keys(sh.XSSProtection).length === 0) delete sh.XSSProtection;
fs.writeFileSync(newPath, JSON.stringify(next));
console.log(etag); console.log(before); console.log(after);
NODE
ETAG=$(sed -n 1p "$WORK/out.txt")
BEFORE=$(sed -n 2p "$WORK/out.txt")
AFTER=$(sed -n 3p "$WORK/out.txt")
echo "  ETag: $ETAG"
echo "  --- 変更前（巻き戻しに使う）"
echo "  $BEFORE"
echo "  +++ 変更後"
echo "  $AFTER"
echo "  --- frame-src の差分"
diff <(echo "$BEFORE" | tr ';' '\n' | sed 's/^ *//') <(echo "$AFTER" | tr ';' '\n' | sed 's/^ *//') || true

if [ "$BEFORE" = "$AFTER" ]; then
  echo "== 既に $ADD が入っています。何もしません =="
  exit 0
fi

if [ "$APPLY" -ne 1 ]; then
  echo
  echo "== 表示だけで終わりました（何も変えていません）。反映するには --apply を付けて実行 =="
  exit 0
fi

echo "== 3. 更新（ETag 付き） =="
# Windows の aws は /tmp/... を読めないので Windows のパスにする（cygpath が無い環境ではそのまま）
NEW_JSON=$(cygpath -w "$WORK/new.json" 2>/dev/null || echo "$WORK/new.json")
MSYS_NO_PATHCONV=1 aws cloudfront update-response-headers-policy --id "$ID" --if-match "$ETAG" \
  --response-headers-policy-config "file://$NEW_JSON" \
  --profile "$PROFILE" --region "$REGION" \
  --query 'ResponseHeadersPolicy.ResponseHeadersPolicyConfig.SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy' \
  --output text

echo
echo "== 完了 =="
echo "  確認: curl -sI https://app.kurofukubo.com/ | grep -i '^content-security-policy:' | grep -o 'frame-src[^;]*'"
echo "        # frame-src https://googleads.g.doubleclick.net https://tpc.googlesyndication.com $ADD が正しい"
