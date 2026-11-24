// 在本机把每句台词的截图和 15 秒片段传到 R2。Netlify 上没有整集，也没有 ffmpeg。
import { spawnSync } from "node:child_process";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AbortMultipartUploadCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { createClient } from "@supabase/supabase-js";

const CLIP_SECONDS = 15;

async function loadEnv() {
  const text = await fs.readFile(path.resolve(".env.local"), "utf8").catch(() => "");
  for (const line of text.split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index < 0) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim();
    if (value && !process.env[key]) process.env[key] = value;
  }
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`缺少环境变量 ${name}`);
  return value;
}

function storage() {
  return new S3Client({
    region: "auto",
    endpoint: `https://${requireEnv("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: requireEnv("R2_ACCESS_KEY_ID"),
      secretAccessKey: requireEnv("R2_SECRET_ACCESS_KEY"),
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    requestHandler: new NodeHttpHandler({
      connectionTimeout: 15_000,
      requestTimeout: 120_000,
      socketTimeout: 120_000,
    }),
  });
}

async function abortStaleUploads(client, bucket, key) {
  const listed = await client.send(new ListMultipartUploadsCommand({ Bucket: bucket, Prefix: key }));
  for (const item of listed.Uploads ?? []) {
    if (item.Key !== key || !item.UploadId) continue;
    await client.send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: item.UploadId }));
  }
}

function missing(error) {
  return error?.$metadata?.httpStatusCode === 404;
}

async function exists(client, bucket, key) {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

function ffmpegBin() {
  const candidates = ["ffmpeg", path.join(process.env.TEMP ?? "", "ffmpeg.exe")];
  for (const bin of candidates) {
    if (spawnSync(bin, ["-version"], { stdio: "ignore" }).status === 0) return bin;
  }
  throw new Error("缺少 ffmpeg");
}

function episodeCode(line) {
  return `S${String(line.season).padStart(2, "0")}E${String(line.episode).padStart(2, "0")}`;
}

function label(line) {
  return `${episodeCode(line)} ${line.startSec.toFixed(2)}`;
}

async function listLines() {
  const supabase = createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"));
  const lines = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await supabase
      .from("subtitle_lines")
      .select("start_sec, episodes!inner(season, episode)")
      .order("id", { ascending: true })
      .range(from, from + 499);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      const episode = Array.isArray(row.episodes) ? row.episodes[0] : row.episodes;
      lines.push({ season: episode.season, episode: episode.episode, startSec: Number(row.start_sec) });
    }
    if (!data || data.length < 500) break;
  }
  const seen = new Set();
  return lines.filter((line) => {
    const key = `${line.season}:${line.episode}:${Math.round(line.startSec * 1000)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function cutFrame(source, startSec, target) {
  const result = spawnSync(
    ffmpegBin(),
    [
      "-y",
      "-ss",
      Math.max(0, startSec).toFixed(3),
      "-i",
      source,
      "-frames:v",
      "1",
      "-update",
      "1",
      "-vf",
      "scale=960:-1",
      "-q:v",
      "4",
      target,
    ],
    { stdio: "ignore" },
  );
  if (result.status !== 0) throw new Error("截图失败");
}

function cutClip(source, startSec, target) {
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
  const first = spawnSync(ffmpegBin(), withAudio, { stdio: ["ignore", "ignore", "pipe"] });
  if (first.status === 0) return;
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
  const second = spawnSync(ffmpegBin(), videoOnly, { stdio: ["ignore", "ignore", "pipe"] });
  if (second.status !== 0) throw new Error(second.stderr?.toString().slice(-200) || "切片失败");
}

async function main() {
  await loadEnv();
  const client = storage();
  const bucket = requireEnv("R2_BUCKET");
  const lines = await listLines();
  const limit = Number(process.env.PUBLISH_LIMIT || lines.length);
  const selected = lines.slice(0, limit);
  console.log(`共 ${lines.length} 句，这次处理 ${selected.length} 句`);
  let frameOk = 0;
  let clipOk = 0;
  const failures = [];
  const skipFrames = process.env.SKIP_FRAMES === "1";

  if (!skipFrames) for (let index = 0; index < selected.length; index += 1) {
    const line = selected[index];
    const code = episodeCode(line);
    const ms = Math.round(line.startSec * 1000);
    const source = path.resolve("inbox", `${code}.mp4`);
    const frameKey = `frames/${code}/${ms}.jpg`;
    try {
      if (await exists(client, bucket, frameKey)) {
        frameOk += 1;
        console.log(`截图 ${index + 1}/${selected.length} ${label(line)} 已有`);
      } else {
        await fs.access(source);
        const target = path.join(os.tmpdir(), `${code}-${ms}.jpg`);
        try {
          cutFrame(source, line.startSec, target);
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: frameKey,
              Body: await fs.readFile(target),
              ContentType: "image/jpeg",
            }),
          );
        } finally {
          await fs.rm(target, { force: true });
        }
        frameOk += 1;
        console.log(`截图 ${index + 1}/${selected.length} ${label(line)} 已上传`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`截图 ${label(line)} ${message}`);
      console.log(`截图失败 ${label(line)} ${message}`);
    }
  }

  for (let index = 0; index < selected.length; index += 1) {
    const line = selected[index];
    const code = episodeCode(line);
    const ms = Math.round(line.startSec * 1000);
    const source = path.resolve("inbox", `${code}.mp4`);
    const clipKey = `clips/v2/${code}/${ms}.mp4`;
    try {
      if (await exists(client, bucket, clipKey)) {
        clipOk += 1;
        console.log(`片段 ${index + 1}/${selected.length} ${label(line)} 已有`);
      } else {
        await fs.access(source);
        const target = path.join(os.tmpdir(), `${code}-${ms}.mp4`);
        try {
          console.log(`片段 ${index + 1}/${selected.length} ${label(line)} 开始切片`);
          cutClip(source, line.startSec, target);
          await abortStaleUploads(client, bucket, clipKey);
          await new Upload({
            client,
            params: {
              Bucket: bucket,
              Key: clipKey,
              Body: createReadStream(target),
              ContentType: "video/mp4",
            },
          }).done();
        } finally {
          await fs.rm(target, { force: true });
        }
        clipOk += 1;
        console.log(`片段 ${index + 1}/${selected.length} ${label(line)} 已上传`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`片段 ${label(line)} ${message}`);
      console.log(`片段失败 ${label(line)} ${message}`);
    }
  }

  console.log(`完成：截图 ${frameOk}/${selected.length}，片段 ${clipOk}/${selected.length}，失败 ${failures.length}`);
  if (failures.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
