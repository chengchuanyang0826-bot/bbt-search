import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// 代价：视频只签发预签名地址，不把 mp4 读进服务器。截图是小图，可以读取后交给页面。

const EXPIRES_SECONDS = 3600;

function requireEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`缺少环境变量 ${name}`);
  return value;
}

function client() {
  return new S3Client({
    region: "auto",
    endpoint: `https://${requireEnv("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: requireEnv("R2_ACCESS_KEY_ID"),
      secretAccessKey: requireEnv("R2_SECRET_ACCESS_KEY"),
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

function isMissing(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "$metadata" in error &&
    (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404
  );
}

export function frameObjectKey(season: number, episode: number, startSec: number) {
  const code = `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
  return `frames/${code}/${Math.round(startSec * 1000)}.jpg`;
}

function assertFrameKey(objectKey: string) {
  if (!/^frames\/S\d{2}E\d{2}\/\d+\.jpg$/.test(objectKey)) {
    throw new Error("只能读取截图");
  }
}

/** 读取已经传到 R2 的一张截图。没有则返回 null。不读取 mp4。 */
export async function readStoredFrame(objectKey: string) {
  assertFrameKey(objectKey);
  try {
    const found = await client().send(
      new GetObjectCommand({ Bucket: requireEnv("R2_BUCKET"), Key: objectKey }),
    );
    if (!found.Body) return null;
    return Buffer.from(await found.Body.transformToByteArray());
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/** 把一张截图放到 R2，供 Netlify 直接读取。 */
export async function writeStoredFrame(objectKey: string, bytes: Buffer) {
  assertFrameKey(objectKey);
  await client().send(
    new PutObjectCommand({
      Bucket: requireEnv("R2_BUCKET"),
      Key: objectKey,
      Body: bytes,
      ContentType: "image/jpeg",
    }),
  );
}

/** 给一集正片签发 1 小时的读取地址。调用方不得把 object_key 回给浏览器。 */
export async function presignEpisode(objectKey: string) {
  const url = await getSignedUrl(
    client(),
    new GetObjectCommand({ Bucket: requireEnv("R2_BUCKET"), Key: objectKey }),
    { expiresIn: EXPIRES_SECONDS },
  );
  return {
    url,
    expiresAt: new Date(Date.now() + EXPIRES_SECONDS * 1000).toISOString(),
  };
}
