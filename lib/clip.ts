import { spawnSync } from "node:child_process";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { presignEpisode } from "@/lib/r2";

// 一句只保留 15 秒，避免浏览器把整集下载下来。声音转成 AAC，浏览器才能出声。

const CLIP_SECONDS = 15;
const inbox = path.resolve("inbox");
const pending = new Map<string, Promise<void>>();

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

function ffmpegBin() {
  const candidates = ["ffmpeg", path.join(process.env.TEMP ?? "", "ffmpeg.exe")];
  for (const bin of candidates) {
    if (spawnSync(bin, ["-version"], { stdio: "ignore" }).status === 0) return bin;
  }
  return null;
}

function episodeCode(season: number, episode: number) {
  return `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
}

async function sourceFile(code: string) {
  const mp4 = path.join(inbox, `${code}.mp4`);
  try {
    await fs.access(mp4);
    return mp4;
  } catch {
    return null;
  }
}

function isMissing(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "$metadata" in error &&
    (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404
  );
}

function cutClip(source: string, startSec: number, target: string) {
  const bin = ffmpegBin();
  if (!bin) throw new Error("缺少 ffmpeg");
  const fast = Math.max(0, startSec - 20);
  const fine = (startSec - fast).toFixed(3);
  const base = ["-y", "-ss", fast.toFixed(3), "-i", source, "-ss", fine, "-t", String(CLIP_SECONDS), "-map", "0:v:0"];
  const withAudio = [
    ...base,
    "-map",
    "0:a:0",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "28",
    "-maxrate",
    "1800k",
    "-bufsize",
    "3600k",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-ac",
    "2",
    "-b:a",
    "160k",
    "-movflags",
    "+faststart",
    target,
  ];
  const videoOnly = [
    ...base,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "28",
    "-maxrate",
    "1800k",
    "-bufsize",
    "3600k",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    target,
  ];
  const first = spawnSync(bin, withAudio, { stdio: ["ignore", "ignore", "pipe"] });
  if (first.status === 0) return;
  const second = spawnSync(bin, videoOnly, { stdio: ["ignore", "ignore", "pipe"] });
  if (second.status !== 0) {
    const detail = second.stderr.toString().slice(-400);
    throw new Error(detail || "切片失败");
  }
}

async function uploadClip(objectKey: string, file: string) {
  const bucket = requireEnv("R2_BUCKET");
  await new Upload({
    client: client(),
    params: {
      Bucket: bucket,
      Key: objectKey,
      Body: createReadStream(file),
      ContentType: "video/mp4",
    },
  }).done();
}

async function createClip(objectKey: string, season: number, episode: number, startSec: number) {
  const code = episodeCode(season, episode);
  const source = await sourceFile(code);
  if (!source) throw new Error(`本机没有 ${code}.mp4`);
  const target = path.join(os.tmpdir(), `${code}-${Math.round(startSec * 1000)}.mp4`);
  try {
    cutClip(source, startSec, target);
    await uploadClip(objectKey, target);
  } finally {
    await fs.rm(target, { force: true });
  }
}

/** 确保这句的 15 秒片段在 R2 里，并返回预签名地址。 */
export async function presignClip(season: number, episode: number, startSec: number) {
  const code = episodeCode(season, episode);
  const objectKey = `clips/v2/${code}/${Math.round(startSec * 1000)}.mp4`;
  const bucket = requireEnv("R2_BUCKET");
  const storage = client();

  async function exists() {
    try {
      await storage.send(new HeadObjectCommand({ Bucket: bucket, Key: objectKey }));
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  if (!(await exists())) {
    let job = pending.get(objectKey);
    if (!job) {
      job = createClip(objectKey, season, episode, startSec).finally(() => pending.delete(objectKey));
      pending.set(objectKey, job);
    }
    await job;
  }

  const signed = await presignEpisode(objectKey);
  return { ...signed, durationSec: CLIP_SECONDS };
}
