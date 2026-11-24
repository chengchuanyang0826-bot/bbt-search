import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { frameObjectKey, readStoredFrame, writeStoredFrame } from "@/lib/r2";

// 卡片底图只截一帧。本机可临时缓存，Netlify 从 R2 读取。

const cacheDir = path.resolve("data/frames");
const pending = new Map<string, Promise<void>>();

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

function framePath(season: number, episode: number, startSec: number) {
  return path.join(cacheDir, `${episodeCode(season, episode)}-${Math.round(startSec * 1000)}.jpg`);
}

async function createFrame(season: number, episode: number, startSec: number, target: string) {
  const bin = ffmpegBin();
  if (!bin) throw new Error("缺少 ffmpeg");
  const source = path.resolve("inbox", `${episodeCode(season, episode)}.mp4`);
  await fs.access(source);
  await fs.mkdir(cacheDir, { recursive: true });
  const result = spawnSync(
    bin,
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

/** 返回这一句时间点的 JPEG。优先本机缓存，其次 R2，最后才在本机现截并上传。 */
export async function readFrame(season: number, episode: number, startSec: number) {
  const target = framePath(season, episode, startSec);
  const objectKey = frameObjectKey(season, episode, startSec);
  try {
    return await fs.readFile(target);
  } catch {
    const stored = await readStoredFrame(objectKey).catch(() => null);
    if (stored) return stored;
    let job = pending.get(target);
    if (!job) {
      job = createFrame(season, episode, startSec, target)
        .then(async () => {
          await writeStoredFrame(objectKey, await fs.readFile(target));
        })
        .finally(() => pending.delete(target));
      pending.set(target, job);
    }
    await job;
    return fs.readFile(target);
  }
}
