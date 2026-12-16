// AWS から生データを読む（読み取りのみ。例外はログの日ごとのまとめの保存だけ）。集計の判断は metrics.mjs、文面は format.mjs に置く。
// Lambda の Node.js ランタイムに AWS SDK v3 が同梱されているので、依存パッケージは持たない。

import { gunzipSync, gzipSync } from 'node:zlib';
import { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { CognitoIdentityProviderClient, ListUsersCommand, DescribeUserPoolCommand } from '@aws-sdk/client-cognito-identity-provider';
import { SESv2Client, GetAccountCommand } from '@aws-sdk/client-sesv2';
import { CloudWatchLogsClient, FilterLogEventsCommand } from '@aws-sdk/client-cloudwatch-logs';
import { CloudWatchClient, GetMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import { DynamoDBClient, QueryCommand, ScanCommand } from '@aws-sdk/client-dynamodb';
import { SSMClient, GetParameterCommand, PutParameterCommand } from '@aws-sdk/client-ssm';
import { signalQueries, signalsOf, cspStateOf, LP_LOG, lpBeaconLines } from './metrics.mjs';

const env = (k, d) => process.env[k] || d;
// 値はダッシュボード（scripts/admin/server.mjs）と同じ本番リソース
export const CONFIG = {
  logBucket: env('LOG_BUCKET', 'kakeibo-cf-logs-117953360790'),
  logPrefix: env('LOG_PREFIX', 'app/'),                 // app.kurofukubo.com のCloudFrontログ
  distributionId: env('DISTRIBUTION_ID', 'E32HZNCIT2MXUM'), // ファイル名: app/<distId>.YYYY-MM-DD-HH.hash.gz（UTC）
  userPoolId: env('USER_POOL_ID', 'ap-northeast-1_ddBDF3HKK'),
  table: env('TABLE_NAME', 'kakeibo-prod'),
  // 問い合わせ・ご意見の専用テーブル（backend/src/lib/opsTables.js）。移行が済むまでは元の table と両方を読む
  inquiryTable: env('INQUIRY_TABLE_NAME', 'kakeibo-inquiries-prod'),
  feedbackTable: env('FEEDBACK_TABLE_NAME', 'kakeibo-feedback-prod'),
  cleanupLogGroup: env('CLEANUP_LOG_GROUP', '/aws/lambda/kakeibo-saas-prod-CleanupUnconfirmedFunction-GvWvO3WXvqhh'),
  apiName: env('API_NAME', 'kakeibo-saas-prod'),
  appUrl: env('APP_URL', 'https://app.kurofukubo.com/'),
  webhookParam: env('WEBHOOK_PARAM', '/kakeibo/prod/discord-webhook-url'),
  // 問い合わせ・ご意見はそれぞれ別のチャンネル（別の Webhook）へ送る
  webhookParamInquiry: env('WEBHOOK_PARAM_INQUIRY', '/kakeibo/prod/discord-webhook-url-inquiry'),
  webhookParamFeedback: env('WEBHOOK_PARAM_FEEDBACK', '/kakeibo/prod/discord-webhook-url-feedback'),
  // どこまで送ったか（SSM の String パラメータ。初回は Lambda が作る）
  cursorParam: env('CURSOR_PARAM', '/kakeibo/prod/discord-watch-cursor'),
};

const region = env('AWS_REGION', 'ap-northeast-1');
const s3 = new S3Client({ region });
const cognito = new CognitoIdentityProviderClient({ region });
const ses = new SESv2Client({ region });
const logs = new CloudWatchLogsClient({ region });
const cw = new CloudWatchClient({ region });
const ddb = new DynamoDBClient({ region });
const ssm = new SSMClient({ region });

// ── アクセスログ ─────────────────────────────────
// CloudFront のログは1日あたり数十ファイルに分かれて届く。毎回すべてを読み直すと GET が増え続けるので
// （2026-11 に S3 の料金が増えた原因）、締まった日は配信ごと・1日1つにまとめて保存し、以後はそのまとめだけを読む。
// まとめは各ファイルの本文（LP は lpBeaconLines で絞ったあと）をつなげただけ。集計（parseLogs）は行ごとに読むので、
// 結果は元のファイルを読んだときと同じ。
// 置き場所は app/bundles/<配信ID>.<UTC日>.gz（LP の分も）。app/ のライフサイクル expire-90d で90日で消える。
const DAY = 86400000;
// 読むログ。app.kurofukubo.com は全行、LP はゲスト専用ビルド（kurofukubo.com/app/）のビーコンの行だけ
const sources = () => [
  { prefix: CONFIG.logPrefix, distributionId: CONFIG.distributionId, pick: (t) => t },
  { prefix: LP_LOG.prefix, distributionId: LP_LOG.distributionId, pick: lpBeaconLines },
];
const bundlePrefix = () => `${CONFIG.logPrefix}bundles/`;
export const bundleKey = (distributionId, d) => `${bundlePrefix()}${distributionId}.${d}.gz`;
// CloudFront のログは遅れて届くことがある（公式には最大24時間）。UTC で2日前より前の日だけを締まったとみなす
export const isClosedDay = (d, now = Date.now()) => d <= new Date(now - 2 * DAY).toISOString().slice(0, 10);

/** 接頭辞に当たるキーを全部 */
async function listKeys(prefix, client) {
  const keys = [];
  let token;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: CONFIG.logBucket, Prefix: prefix, ContinuationToken: token }));
    for (const o of page.Contents || []) keys.push(o.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

/** キーの順に、展開した本文 */
async function getTexts(keys, client) {
  const texts = new Array(keys.length);
  let i = 0;
  const worker = async () => {
    while (i < keys.length) {
      const n = i++;
      const obj = await client.send(new GetObjectCommand({ Bucket: CONFIG.logBucket, Key: keys[n] }));
      texts[n] = gunzipSync(await obj.Body.transformToByteArray()).toString('utf8');
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  return texts;
}

/** 保存済みのまとめのキー（1回の一覧で全部分かる。無いものを GET で確かめると、権限によっては 404 でなく 403 になる） */
export async function listBundles(client = s3) {
  return new Set(await listKeys(bundlePrefix(), client));
}

/** 元のファイルの本文（その配信・その日のぶん全部。LP は絞ったあと） */
async function rawDayTexts(src, d, client) {
  return (await getTexts(await listKeys(`${src.prefix}${src.distributionId}.${d}-`, client), client)).map(src.pick);
}

/**
 * 締まった日の本文を1つの文字列で。まとめがあればそれだけを読み、無ければ元のファイルから作って保存する。
 * 元のファイルが1つも無い日は null（設定の食い違いのこともあるので、空のまとめは保存しない）。
 * 保存に失敗しても本文は返す（次の回にまた作る）。
 */
export async function closedDayText(src, d, bundles, client = s3) {
  const key = bundleKey(src.distributionId, d);
  if (bundles.has(key)) return (await getTexts([key], client))[0];
  const texts = await rawDayTexts(src, d, client);
  if (!texts.length) return null;
  const text = texts.join('\n');
  try {
    await client.send(new PutObjectCommand({ Bucket: CONFIG.logBucket, Key: key, Body: gzipSync(text), ContentType: 'application/gzip' }));
  } catch (e) {
    console.warn(`ログのまとめを保存できず ${key}: ${e?.name || ''} ${e?.message || ''}`);
  }
  return text;
}
export { sources as logSources };

/**
 * 指定したUTC日のアクセスログを全部読み、展開した本文の配列を返す。
 * LP のログからは、ゲスト専用ビルド（kurofukubo.com/app/）のビーコンの行だけを足す（lpBeaconLines）。
 */
export async function readLogs(utcDates, client = s3, now = Date.now()) {
  const bundles = await listBundles(client);
  const [app, lp] = sources();
  const jobs = utcDates.flatMap((d) => [[app, d], [lp, d]]);
  const out = { app: [], lp: [] };
  // 初回は日ごとに数十ファイルを読むので、4つずつ並べる（ファイルは日の中で16並び）
  const worker = async () => {
    while (jobs.length) {
      const [src, d] = jobs.shift();
      const bucket = src === app ? out.app : out.lp;
      if (isClosedDay(d, now)) {
        const t = await closedDayText(src, d, bundles, client);
        if (t !== null) bucket.push(t);
      } else {
        bucket.push(...await rawDayTexts(src, d, client));
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  // 1件も無いのは「アクセスが無い」ではなく設定の食い違い（配信IDの変更など）。0と誤読しないよう失敗扱いにする
  // LP 側は無い時間帯もあるので、0件でも失敗にしない
  if (!out.app.length) throw new Error('アクセスログが1件も見つかりません（バケット・配信IDを確認）');
  return [...out.app, ...out.lp];
}

/**
 * 登録ユーザー。AttributesToGet: sub でメール等の属性は Cognito 側で除外される＝PIIは受け取らない。
 * @returns {Promise<Array<[status: string, createdIso: string, username: string]>>}
 */
export async function listUsers() {
  const out = [];
  let token;
  do {
    const page = await cognito.send(new ListUsersCommand({
      UserPoolId: CONFIG.userPoolId, AttributesToGet: ['sub'], Limit: 60, PaginationToken: token,
    }));
    for (const u of page.Users || []) out.push([u.UserStatus, new Date(u.UserCreateDate).toISOString(), u.Username]);
    token = page.PaginationToken;
  } while (token);
  return out;
}

export async function getEmailConfiguration() {
  const r = await cognito.send(new DescribeUserPoolCommand({ UserPoolId: CONFIG.userPoolId }));
  return r.UserPool?.EmailConfiguration ?? null;
}

export async function getSesProduction() {
  const r = await ses.send(new GetAccountCommand({}));
  return r.ProductionAccessEnabled ?? null;
}

/** 掃除ジョブの直近3日の最終実行(ms)。実行が無ければ null */
export async function getCleanupLastTs(now) {
  let last = null;
  let token;
  do {
    const page = await logs.send(new FilterLogEventsCommand({
      logGroupName: CONFIG.cleanupLogGroup, filterPattern: 'CLEANUP_UNCONFIRMED',
      startTime: now - 3 * 86400000, nextToken: token,
    }));
    for (const e of page.events || []) last = Math.max(last ?? 0, e.timestamp);
    token = page.nextToken;
  } while (token);
  return last;
}

export async function getSignals(now) {
  const r = await cw.send(new GetMetricDataCommand({
    StartTime: new Date(now - 86400000), EndTime: new Date(now),
    MetricDataQueries: signalQueries(CONFIG.apiName, CONFIG.table),
  }));
  const v = {};
  for (const m of r.MetricDataResults || []) v[m.Id] = m.Values?.[0] ?? 0;
  return signalsOf(v);
}

/** 本番が実際に返しているヘッダーを見る。設定ではなく配信結果を確認する */
export async function getLiveHeaders() {
  const r = await fetch(CONFIG.appUrl, { method: 'HEAD' });
  return { csp: cspStateOf(r.headers.get('content-security-policy'), r.headers.get('content-security-policy-report-only')) };
}

/**
 * 問い合わせ・ご意見は専用テーブルだけを読む（2026-10-28 に元のテーブルから写し終えた。家計データのテーブルは読まない）。
 * ダッシュボードの getInquiries / getFeedback と同じ扱い。
 * @param {(table: string) => Promise<Array<{key: string}>>} read 1つのテーブルから {key, ...} を返す
 */
async function readOpsTable(table, read) {
  return read(table);
}

/** [from, to) に届いたご意見の件数。SK が FEEDBACK#<ISO日時>#<uuid> なのでキー条件だけで数えられ、本文は読まない */
export async function countFeedback(from, to) {
  const items = await readOpsTable(CONFIG.feedbackTable, async (table) => {
    const out = [];
    let start;
    do {
      const page = await ddb.send(new QueryCommand({
        TableName: table,
        KeyConditionExpression: 'PK = :pk AND SK BETWEEN :a AND :b',
        ExpressionAttributeValues: {
          ':pk': { S: 'FEEDBACK' },
          ':a': { S: `FEEDBACK#${new Date(from).toISOString()}` },
          ':b': { S: `FEEDBACK#${new Date(to).toISOString()}` },
        },
        Select: 'SPECIFIC_ATTRIBUTES', ProjectionExpression: 'SK',
        ExclusiveStartKey: start,
      }));
      for (const i of page.Items || []) out.push({ key: i.SK?.S || '' });
      start = page.LastEvaluatedKey;
    } while (start);
    return out;
  });
  return items.length;
}

/**
 * 問い合わせスレッドの状態と最後の発言者。USER#<sub> 配下に散っているので scan で拾う。
 * 読む項目は status と messages だけ（IAM でもこの項目以外は読めないよう絞っている）。
 */
export async function listInquiries() {
  const items = await readOpsTable(CONFIG.inquiryTable, async (table) => {
    const out = [];
    let start;
    do {
      const page = await ddb.send(new ScanCommand({
        TableName: table,
        FilterExpression: 'begins_with(SK, :p)',
        ExpressionAttributeValues: { ':p': { S: 'INQUIRY#' } },
        ExpressionAttributeNames: { '#st': 'status' },
        Select: 'SPECIFIC_ATTRIBUTES', ProjectionExpression: 'SK, #st, messages',
        ExclusiveStartKey: start,
      }));
      for (const i of page.Items || []) {
        // from が無い発言はユーザー発言として扱う（ダッシュボードの getInquiries と同じ）
        const last = i.messages?.L?.at(-1);
        out.push({ key: i.SK?.S || '', status: i.status?.S || 'open', lastFrom: last ? (last.M?.from?.S || 'user') : null });
      }
      start = page.LastEvaluatedKey;
    } while (start);
    return out;
  });
  return items.map(({ status, lastFrom }) => ({ status, lastFrom }));
}

export async function getWebhookUrl(name = CONFIG.webhookParam) {
  const r = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
  return r.Parameter.Value;
}

/** どこまで送ったか。未作成なら null（初回は「これ以降の新着だけ送る」ために現在時刻で作る） */
export async function getCursor() {
  try {
    const r = await ssm.send(new GetParameterCommand({ Name: CONFIG.cursorParam }));
    return JSON.parse(r.Parameter.Value);
  } catch (e) {
    if (e.name === 'ParameterNotFound') return null;
    throw e;
  }
}

export async function putCursor(cursor) {
  await ssm.send(new PutParameterCommand({
    Name: CONFIG.cursorParam, Type: 'String', Overwrite: true, Value: JSON.stringify(cursor),
  }));
}

/** since より後に届いたご意見（本文つき・古い順）。SK が FEEDBACK#<ISO日時>#<uuid> なので時刻で切れる */
export async function listFeedbackSince(since) {
  const items = await readOpsTable(CONFIG.feedbackTable, async (table) => {
    const out = [];
    let start;
    do {
      const page = await ddb.send(new QueryCommand({
        TableName: table,
        KeyConditionExpression: 'PK = :pk AND SK > :a',
        ExpressionAttributeValues: { ':pk': { S: 'FEEDBACK' }, ':a': { S: `FEEDBACK#${since}` } },
        ExpressionAttributeNames: { '#ts': 'timestamp' },
        Select: 'SPECIFIC_ATTRIBUTES', ProjectionExpression: 'SK, #ts, body',
        ExclusiveStartKey: start,
      }));
      for (const i of page.Items || []) {
        const sk = i.SK?.S || '';
        out.push({ key: sk, sk, timestamp: i.timestamp?.S || '', body: i.body?.S || '' });
      }
      start = page.LastEvaluatedKey;
    } while (start);
    return out;
  });
  return items.map(({ key, ...rest }) => rest).sort((a, b) => a.sk.localeCompare(b.sk));
}

/** since より後に動きのあった問い合わせスレッド（古い順）。最後の発言だけを持って帰る */
export async function listInquiriesSince(since) {
  const items = await readOpsTable(CONFIG.inquiryTable, async (table) => {
    const out = [];
    let start;
    do {
      const page = await ddb.send(new ScanCommand({
        TableName: table,
        FilterExpression: 'begins_with(SK, :p) AND updatedAt > :since',
        ExpressionAttributeValues: { ':p': { S: 'INQUIRY#' }, ':since': { S: since } },
        ExpressionAttributeNames: { '#st': 'status' },
        Select: 'SPECIFIC_ATTRIBUTES', ProjectionExpression: 'PK, SK, subject, #st, updatedAt, createdAt, messages',
        ExclusiveStartKey: start,
      }));
      for (const i of page.Items || []) {
        const msgs = i.messages?.L || [];
        const last = msgs.at(-1);
        out.push({
          key: i.SK?.S || '',
          // 誰からかを画面と突き合わせられるよう、ダッシュボードと同じく sub の先頭8桁だけ持つ
          sub: (i.PK?.S || '').replace('USER#', '').slice(0, 8),
          subject: i.subject?.S || '',
          status: i.status?.S || 'open',
          updatedAt: i.updatedAt?.S || '',
          isNew: msgs.length <= 1,
          lastFrom: last ? (last.M?.from?.S || 'user') : null,
          lastBody: last?.M?.body?.S || '',
        });
      }
      start = page.LastEvaluatedKey;
    } while (start);
    return out;
  });
  return items.map(({ key, ...rest }) => rest).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
}
