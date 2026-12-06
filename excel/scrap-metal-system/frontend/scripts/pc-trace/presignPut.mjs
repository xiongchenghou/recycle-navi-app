/* global process, console */
// S3 署名付き URL（SigV4 query 文字列方式）。AWS CLI の `s3 presign` は GET しか署名できないので PUT 用に自前で持つ。
// 凭据は呼び出し側が env で渡す（ディスクへは書かない）。使い方:
//   AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… [AWS_SESSION_TOKEN=…] \
//     node presignPut.mjs <bucket> <key> <region> <expiresSec> [METHOD=PUT]
import { createHash, createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const sha256Hex = (s) => createHash('sha256').update(s).digest('hex');
const hmac = (key, s) => createHmac('sha256', key).update(s).digest();
// RFC3986 の厳密エンコード（encodeURIComponent が残す !'()* も符号化する）
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function presign({ method = 'PUT', bucket, key, region, expires = 900, accessKey, secretKey, sessionToken, now = new Date() }) {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ''); // 20130524T000000Z
  const date = amzDate.slice(0, 8);
  const host = region === 'us-east-1' ? `${bucket}.s3.amazonaws.com` : `${bucket}.s3.${region}.amazonaws.com`;
  const path = '/' + key.split('/').map(enc).join('/');
  const scope = `${date}/${region}/s3/aws4_request`;

  const q = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKey}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
  };
  if (sessionToken) q['X-Amz-Security-Token'] = sessionToken; // 署名対象に含める
  const query = Object.keys(q).sort().map((k) => `${enc(k)}=${enc(q[k])}`).join('&');

  const canonical = [method, path, query, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonical)].join('\n');
  const kSigning = hmac(hmac(hmac(hmac('AWS4' + secretKey, date), region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(toSign).digest('hex');
  return `https://${host}${path}?${query}&X-Amz-Signature=${signature}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [bucket, key, region, expires, method] = process.argv.slice(2);
  const { AWS_ACCESS_KEY_ID: accessKey, AWS_SECRET_ACCESS_KEY: secretKey, AWS_SESSION_TOKEN: sessionToken } = process.env;
  if (!bucket || !key || !region || !accessKey || !secretKey) {
    console.error('usage: presignPut.mjs <bucket> <key> <region> <expiresSec> [METHOD]（凭据は env）');
    process.exit(2);
  }
  console.log(presign({ method: method || 'PUT', bucket, key, region, expires: Number(expires) || 900, accessKey, secretKey, sessionToken }));
}
