// 代价：一集只上传一份 mp4。字幕写入数据库，不预切成许多视频文件。
import { spawnSync } from "node:child_process";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { AbortMultipartUploadCommand, ListMultipartUploadsCommand, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { createClient } from "@supabase/supabase-js";
import { alignSubtitles, clearText, parseSrt } from "../lib/srt.ts";

const inbox = path.resolve("inbox");

async function loadEnv() {
  const file = path.resolve(".env.local");
  const text = await fs.readFile(file, "utf8").catch(() => "");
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

function codeInName(name, code) {
  return new RegExp(`(?:^|[^0-9])${code}(?:[^0-9]|$)`, "i").test(name);
}

async function readCues(code) {
  const names = (await fs.readdir(inbox)).filter(
    (name) => name.toLowerCase().endsWith(".srt") && codeInName(name, code),
  );
  const english = names.find((name) => /(?:-en|\.en)\.srt$/i.test(name));
  const chinese = names.find((name) => /(?:-zh|\.zh)\.srt$/i.test(name));
  const bilingual = names.find((name) => name !== english && name !== chinese);
  if (bilingual) {
    return clearText(alignSubtitles(parseSrt(await fs.readFile(path.join(inbox, bilingual), "utf8"))));
  }
  if (english && chinese) {
    return clearText(
      alignSubtitles(
        parseSrt(await fs.readFile(path.join(inbox, english), "utf8")),
        parseSrt(await fs.readFile(path.join(inbox, chinese), "utf8")),
      ),
    );
  }
  return null;
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

function ffmpegBin() {
  const candidates = ["ffmpeg", path.join(process.env.TEMP ?? "", "ffmpeg.exe")];
  for (const bin of candidates) {
    const result = spawnSync(bin, ["-version"], { stdio: "ignore" });
    if (result.status === 0) return bin;
  }
  return null;
}

function ensureMp4(code, file, extension) {
  if (extension === "mp4") return file;
  const bin = ffmpegBin();
  if (!bin) {
    console.log(`${code}: 未能把 mkv 转成 mp4。请先安装 ffmpeg，或另存为 ${code}.mp4 再放进 inbox。`);
    return null;
  }
  const target = path.join(inbox, `${code}.mp4`);
  const result = spawnSync(
    bin,
    ["-y", "-i", file, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+faststart", target],
    { stdio: "inherit" },
  );
  if (result.status !== 0) {
    console.log(`${code}: 未能把 mkv 转成 mp4。请检查视频编码，或另存为 ${code}.mp4 再放进 inbox。`);
    return null;
  }
  console.log(`${code}: 已由 mkv 复制成 ${code}.mp4，时间轴不变`);
  return target;
}

async function uploadEpisode(code, file) {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    console.log(`${code}: 跳过上传，R2 密钥还没写入 .env.local`);
    return null;
  }

  const objectKey = `episodes/${code}.mp4`;
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  const listed = await client.send(new ListMultipartUploadsCommand({ Bucket: bucket, Prefix: objectKey }));
  for (const item of listed.Uploads ?? []) {
    if (item.Key !== objectKey || !item.UploadId) continue;
    await client.send(
      new AbortMultipartUploadCommand({ Bucket: bucket, Key: objectKey, UploadId: item.UploadId }),
    );
  }
  const stat = await fs.stat(file);
  const upload = new Upload({
    client,
    params: {
      Bucket: bucket,
      Key: objectKey,
      Body: createReadStream(file),
      ContentType: "video/mp4",
    },
  });
  let reported = 0;
  upload.on("httpUploadProgress", (progress) => {
    const loaded = progress.loaded ?? 0;
    if (loaded - reported < 100 * 1024 * 1024) return;
    reported = loaded;
    console.log(`${code}: 已传 ${Math.round(loaded / 1024 / 1024)} / ${Math.round(stat.size / 1024 / 1024)} MB`);
  });
  await upload.done();
  console.log(`${code}: 已上传 ${objectKey} (${stat.size} 字节)`);
  return { objectKey, bytes: stat.size };
}

async function insertEpisode(supabase, season, episode, upload) {
  const code = `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
  const row = {
    season,
    episode,
    title: code === "S00E00" ? "测试样片" : code,
  };
  if (upload) {
    row.object_key = upload.objectKey;
    row.bytes = upload.bytes;
  }
  const { data, error } = await supabase
    .from("episodes")
    .upsert(row, { onConflict: "season,episode" })
    .select("id")
    .single();
  if (error) throw new Error(`insertEpisode: ${error.message}`);
  return data.id;
}

async function insertSubtitleLines(supabase, episodeId, cues) {
  const { error: deleteError } = await supabase
    .from("subtitle_lines")
    .delete()
    .eq("episode_id", episodeId);
  if (deleteError) throw new Error(`删除旧台词失败: ${deleteError.message}`);

  const rows = cues.map((cue) => ({
    episode_id: episodeId,
    seq: cue.seq,
    start_sec: cue.startSec,
    end_sec: cue.endSec,
    en: cue.en,
    zh: cue.zh,
    speaker: cue.speaker,
  }));
  for (let index = 0; index < rows.length; index += 200) {
    const { error } = await supabase.from("subtitle_lines").insert(rows.slice(index, index + 200));
    if (error) throw new Error(`insertSubtitleLines: ${error.message}`);
  }
  return rows.length;
}

async function main() {
  await loadEnv();
  const chosen = new Map();
  for (const name of await fs.readdir(inbox)) {
    const match = name.match(/S(\d{2})E(\d{2})/i);
    const extension = path.extname(name).slice(1).toLowerCase();
    if (!match || (extension !== "mp4" && extension !== "mkv")) continue;
    const season = Number(match[1]);
    const episode = Number(match[2]);
    const code = `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
    const current = chosen.get(code);
    if (!current || extension === "mp4") {
      chosen.set(code, { name, season, episode, extension, code });
    }
  }
  if (chosen.size === 0) {
    console.log("inbox 里没有 SxxExx.mp4 或 SxxExx.mkv");
    process.exitCode = 1;
    return;
  }

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabase = serviceKey
    ? createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;
  if (!supabase) {
    console.log("跳过数据库写入，SUPABASE_SERVICE_ROLE_KEY 还没写入 .env.local");
  }

  for (const item of chosen.values()) {
    const { name, season, episode, extension, code } = item;
    const cues = await readCues(code);
    if (!cues) {
      console.log(`${name}: 缺少同名 srt，已跳过`);
      continue;
    }

    const backup = { code, season, episode, lines: cues };
    await fs.writeFile(path.join(inbox, `${code}.json`), `${JSON.stringify(backup, null, 2)}\n`);
    console.log(`${code}: 已写入 JSON，前 3 条：`);
    for (const cue of cues.slice(0, 3)) {
      console.log(
        `  #${cue.seq} ${cue.startSec.toFixed(3)}-${cue.endSec.toFixed(3)} [${cue.speaker ?? ""}] ${cue.zh} | ${cue.en}`,
      );
    }

    const video = ensureMp4(code, path.join(inbox, name), extension);
    const upload = video ? await uploadEpisode(code, video) : null;
    if (!supabase) continue;
    const episodeId = await insertEpisode(supabase, season, episode, upload);
    const count = await insertSubtitleLines(supabase, episodeId, cues);
    console.log(`${code}: 数据库 ${count} 行`);
  }
}

const sample = `12
00:01:23,450 --> 00:01:26,800
Sheldon: This is the English line.
谢尔顿：这是对应的中文。
`;
const checked = clearText(alignSubtitles(parseSrt(sample)));
if (checked.length !== 1 || checked[0].startSec !== 83.45 || checked[0].speaker !== "Sheldon") {
  console.error("字幕解析自检失败", checked);
  process.exit(1);
}

await main();
