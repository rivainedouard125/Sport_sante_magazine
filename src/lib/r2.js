import {
  S3Client,
  PutObjectCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';

const DEFAULT_BUCKET = 'sport-sante-magazine';
const DEFAULT_CACHE_CONTROL = 'public, max-age=31536000, immutable';

let client;

function getBucketName() {
  return process.env.R2_BUCKET_NAME || DEFAULT_BUCKET;
}

function getClient() {
  if (!client) {
    client = new S3Client({
      region: 'auto',
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return client;
}

export function isR2Configured() {
  return Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      process.env.R2_PUBLIC_URL
  );
}

export function getR2PublicUrl(key) {
  const base = String(process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '');
  const encodedKey = String(key || '')
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${base}/${encodedKey}`;
}

export async function uploadToR2({
  key,
  body,
  contentType,
  cacheControl = DEFAULT_CACHE_CONTROL,
}) {
  if (!isR2Configured()) {
    throw new Error('Cloudflare R2 is not configured.');
  }

  await getClient().send(
    new PutObjectCommand({
      Bucket: getBucketName(),
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: cacheControl,
    })
  );

  return getR2PublicUrl(key);
}

export async function listR2Objects(prefix) {
  if (!isR2Configured()) return [];

  const objects = [];
  let continuationToken;

  do {
    const response = await getClient().send(
      new ListObjectsV2Command({
        Bucket: getBucketName(),
        Prefix: prefix,
        ContinuationToken: continuationToken,
      })
    );

    for (const item of response.Contents || []) {
      if (!item.Key || item.Key.endsWith('/')) continue;
      objects.push({
        key: item.Key,
        url: getR2PublicUrl(item.Key),
        size: item.Size ?? 0,
        lastModified: item.LastModified ?? null,
      });
    }

    continuationToken = response.IsTruncated
      ? response.NextContinuationToken
      : undefined;
  } while (continuationToken);

  return objects;
}

export async function deleteFromR2(key) {
  if (!isR2Configured()) {
    throw new Error('Cloudflare R2 is not configured.');
  }

  await getClient().send(
    new DeleteObjectCommand({
      Bucket: getBucketName(),
      Key: key,
    })
  );
}
