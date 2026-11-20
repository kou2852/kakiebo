#!/usr/bin/env bash
# app.kurofukubo.com の配信（E32HZNCIT2MXUM）に、kurofukubo.com/app/（ゲスト専用ビルド）が見えない iframe で開く
# 2つのページだけのふるまいを足す。そのページにだけ X-Frame-Options を付けず、frame-ancestors https://kurofukubo.com を返す。
#   /guest-presence.html … 在否ページ（既存の利用の有無だけを答える）
#   /guest-export.html   … 受け渡しページ（ゲストが「引っ越す」を押してから10分の間だけ帳簿を渡す）
#
# テンプレート（hosting/template.yaml）からは足さない。テンプレートにはアクセスログ（Logging）が無いなど
# 実際の配信と食い違っており、change set で反映すると、ログが止まるなど関係ない設定まで変わるおそれがあるため。
#
#   既定（引数なし）: 足す応答ヘッダーポリシーとふるまいを作って、差分を表示するだけ。何も変えない。
#   --apply         : 応答ヘッダーポリシーを作り（同名が既にあればそれを使う）、ETag を付けて配信を更新する。
#
# 応答ヘッダーは app の CSP ポリシー（kurofukubo-app-csp-ro）の SecurityHeadersConfig を写し、
# X-Frame-Options を外して CSP だけを差し替える（HSTS などは app と同じ値のまま）。
# 配信の設定は、足したふるまいを取り除くと取得したものと完全に一致することを確かめてから書く。
# 巻き戻し: 実行前の設定を ./app-distribution-config-before-<日時>.json に保存するので、その DistributionConfig と
#          新しい ETag で update-distribution する。そのあと応答ヘッダーポリシー kurofukubo-app-guest-presence を消す。
#
# 先に:  aws sso login --profile kakeibo-prod
# 実行:  bash hosting/add-app-presence-behavior.sh          （表示だけ）
#        bash hosting/add-app-presence-behavior.sh --apply  （反映）
set -euo pipefail
export PYTHONUTF8=1 AWS_PAGER=""

PROFILE=kakeibo-prod
REGION=us-east-1
DIST=E32HZNCIT2MXUM
APP_POLICY=kurofukubo-app-csp-ro
NEW_POLICY=kurofukubo-app-guest-presence
PATH_PATTERNS=/guest-presence.html,/guest-export.html   # 先頭に、この順で足す
CSP="default-src 'none'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors https://kurofukubo.com"
CACHING_DISABLED=4135ea2d-6df8-44a3-9df3-4b5a84be39ad

APPLY=0
case "${1:-}" in
  "") ;;
  --apply) APPLY=1 ;;
  *) echo "  !! 不明な引数: $1（--apply だけ使える）"; exit 1 ;;
esac

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
winpath() { cygpath -w "$1" 2>/dev/null || echo "$1"; }   # Windows の aws は /tmp/... を読めない

policy_id() {
  aws cloudfront list-response-headers-policies --type custom --profile "$PROFILE" --region "$REGION" \
    --query "ResponseHeadersPolicyList.Items[?ResponseHeadersPolicy.ResponseHeadersPolicyConfig.Name=='$1'].ResponseHeadersPolicy.Id" \
    --output text
}

echo "== 0. 事前確認 =="
aws sts get-caller-identity --profile "$PROFILE" --region "$REGION" --query Arn --output text >/dev/null \
  || { echo "  !! AWS にログインしていません: aws sso login --profile $PROFILE"; exit 1; }
APP_ID=$(policy_id "$APP_POLICY")
[ -n "$APP_ID" ] && [ "$APP_ID" != "None" ] && [ "$(echo "$APP_ID" | wc -w)" -eq 1 ] \
  || { echo "  !! $APP_POLICY がちょうど1つ見つかりません（$APP_ID）"; exit 1; }
NEW_ID=$(policy_id "$NEW_POLICY")
[ "$NEW_ID" = "None" ] && NEW_ID=""
echo "  app のポリシー: $APP_ID / 在否ページのポリシー: ${NEW_ID:-（まだ無い。--apply で作る）}"

echo "== 1. 在否ページの応答ヘッダーポリシー（ローカルで組み立て） =="
aws cloudfront get-response-headers-policy-config --id "$APP_ID" --profile "$PROFILE" --region "$REGION" --output json > "$WORK/app-policy.json"
# 引数のパス変換を止める（Git Bash は /guest-presence.html のような引数を C:/Program Files/Git/... に書き換える）。
# そのぶんファイルは winpath で Windows のパスにして渡す
MSYS_NO_PATHCONV=1 node - "$(winpath "$WORK/app-policy.json")" "$(winpath "$WORK/new-policy.json")" "$NEW_POLICY" "$CSP" <<'NODE'
const fs = require('fs');
const [, , appPath, outPath, name, csp] = process.argv;
const app = JSON.parse(fs.readFileSync(appPath, 'utf8')).ResponseHeadersPolicyConfig;
if (!app || !app.SecurityHeadersConfig) throw new Error('app のポリシーに SecurityHeadersConfig がありません');
const sec = JSON.parse(JSON.stringify(app.SecurityHeadersConfig));
delete sec.FrameOptions; // 埋め込みを許すのは frame-ancestors だけで決める
// 未設定の XSSProtection は取得すると {} で返るが、そのまま送ると必須項目の欠落で拒否される。空のものだけ省く（未設定のまま）
if (sec.XSSProtection && Object.keys(sec.XSSProtection).length === 0) delete sec.XSSProtection;
sec.ContentSecurityPolicy = { Override: true, ContentSecurityPolicy: csp };
const cfg = { Name: name, Comment: '/guest-presence.html and /guest-export.html (framed by kurofukubo.com only)', SecurityHeadersConfig: sec };
fs.writeFileSync(outPath, JSON.stringify(cfg));
console.log(JSON.stringify(cfg, null, 2));
NODE
if [ -n "$NEW_ID" ]; then
  GOT=$(aws cloudfront get-response-headers-policy-config --id "$NEW_ID" --profile "$PROFILE" --region "$REGION" \
    --query 'ResponseHeadersPolicyConfig.SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy' --output text)
  [ "$GOT" = "$CSP" ] || { echo "  !! 既にある $NEW_POLICY の CSP が想定と違います: $GOT"; exit 1; }
  echo "  既にある $NEW_POLICY を使う（CSP は想定どおり）"
fi

echo "== 2. 配信にふるまいを足す（ローカルで組み立て） =="
aws cloudfront get-distribution-config --id "$DIST" --profile "$PROFILE" --region "$REGION" --output json > "$WORK/dist.json"
# 出力: 1行目 = ETag。新しい設定は $WORK/new-dist.json
add_behavior() {
  MSYS_NO_PATHCONV=1 node - "$(winpath "$WORK/dist.json")" "$(winpath "$WORK/new-dist.json")" "$PATH_PATTERNS" "$1" "$CACHING_DISABLED" <<'NODE'
const fs = require('fs');
const [, , distPath, outPath, patternList, rhpId, cachePolicy] = process.argv;
const patterns = patternList.split(',');
const got = JSON.parse(fs.readFileSync(distPath, 'utf8'));
const cfg = got.DistributionConfig;
if (!got.ETag || !cfg || !cfg.DefaultCacheBehavior) throw new Error('ETag か DistributionConfig がありません');
const list = cfg.CacheBehaviors && cfg.CacheBehaviors.Items ? cfg.CacheBehaviors.Items : [];
for (const p of patterns) if (list.some((b) => b.PathPattern === p)) throw new Error(`${p} のふるまいは既にあります。手で確認してください`);
const def = cfg.DefaultCacheBehavior;
const behaviorOf = (pattern) => ({
  PathPattern: pattern,
  TargetOriginId: def.TargetOriginId,
  TrustedSigners: { Enabled: false, Quantity: 0 },
  TrustedKeyGroups: { Enabled: false, Quantity: 0 },
  ViewerProtocolPolicy: 'redirect-to-https',
  AllowedMethods: { Quantity: 2, Items: ['HEAD', 'GET'], CachedMethods: { Quantity: 2, Items: ['HEAD', 'GET'] } },
  SmoothStreaming: false,
  Compress: true,
  LambdaFunctionAssociations: { Quantity: 0 },
  FunctionAssociations: { Quantity: 0 },
  FieldLevelEncryptionId: '',
  CachePolicyId: cachePolicy,
  ResponseHeadersPolicyId: rhpId,
});
const added = patterns.map(behaviorOf);
const next = JSON.parse(JSON.stringify(cfg));
next.CacheBehaviors = { Quantity: list.length + added.length, Items: [...added, ...list] }; // 先頭＝最優先
// 足したふるまいを取り除くと元と完全に一致すること（他の設定を1文字も変えていない）
const back = JSON.parse(JSON.stringify(next));
back.CacheBehaviors.Items.splice(0, added.length);
back.CacheBehaviors.Quantity = list.length;
const orig = JSON.parse(JSON.stringify(cfg));
orig.CacheBehaviors = { Quantity: list.length, Items: list };
if (JSON.stringify(back) !== JSON.stringify(orig)) throw new Error('ふるまい以外が変わっています');
fs.writeFileSync(outPath, JSON.stringify(next));
console.log(got.ETag);
console.error(`  既存のふるまい ${list.length} 個（${list.map((b) => b.PathPattern).join(', ') || 'なし'}）の先頭に足す:`);
console.error(JSON.stringify(added, null, 2));
NODE
}
ETAG=$(add_behavior "${NEW_ID:-<作成後のID>}")
echo "  ETag: $ETAG"
echo "  ログ（Logging）の設定は取得したまま変えない: $(MSYS_NO_PATHCONV=1 node -e 'const c=require(process.argv[1]).DistributionConfig.Logging||{};console.log(JSON.stringify({Enabled:c.Enabled,Bucket:c.Bucket,Prefix:c.Prefix}))' "$(winpath "$WORK/dist.json")")"

if [ "$APPLY" -ne 1 ]; then
  echo
  echo "== 表示だけで終わりました（何も変えていません）。反映するには --apply を付けて実行 =="
  exit 0
fi

echo "== 3. 反映 =="
BACKUP="./app-distribution-config-before-$(date +%Y%m%d%H%M%S).json"
cp "$WORK/dist.json" "$BACKUP"
echo "  実行前の設定を保存: $BACKUP（巻き戻しに使う）"
if [ -z "$NEW_ID" ]; then
  NEW_ID=$(MSYS_NO_PATHCONV=1 aws cloudfront create-response-headers-policy \
    --response-headers-policy-config "file://$(winpath "$WORK/new-policy.json")" \
    --profile "$PROFILE" --region "$REGION" --query 'ResponseHeadersPolicy.Id' --output text)
  echo "  作成: $NEW_POLICY ($NEW_ID)"
  ETAG=$(add_behavior "$NEW_ID" 2>/dev/null)
fi
MSYS_NO_PATHCONV=1 aws cloudfront update-distribution --id "$DIST" --if-match "$ETAG" \
  --distribution-config "file://$(winpath "$WORK/new-dist.json")" \
  --profile "$PROFILE" --region "$REGION" \
  --query 'Distribution.{Id:Id,Status:Status}' --output table

echo
echo "== 完了（配信の反映に数分かかる） =="
echo "  確認: curl -sI https://app.kurofukubo.com/guest-presence.html | grep -iE '^(HTTP|content-security-policy|x-frame-options|cache-control)'"
echo "        curl -sI https://app.kurofukubo.com/guest-export.html | grep -iE '^(HTTP|content-security-policy|x-frame-options|cache-control)'"
echo "        # 200・frame-ancestors https://kurofukubo.com・X-Frame-Options が無い が正しい（在否ページを置いたあと）"
echo "        curl -sI https://app.kurofukubo.com/ | grep -i '^x-frame-options'   # SAMEORIGIN のまま"
