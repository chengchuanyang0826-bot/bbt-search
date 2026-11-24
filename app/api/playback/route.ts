import { connection } from "next/server";
import { presignClip } from "@/lib/clip";
import { createAnonClient } from "@/lib/db";

function readCount(url: URL, name: string) {
  const raw = url.searchParams.get(name);
  if (raw === null || !/^\d+$/.test(raw)) return null;
  return Number(raw);
}

function readStart(url: URL) {
  const raw = url.searchParams.get("start");
  if (raw === null || !/^\d+(\.\d+)?$/.test(raw)) return null;
  return Number(raw);
}

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const season = readCount(url, "season");
  const episode = readCount(url, "episode");
  const start = readStart(url);
  if (season === null || episode === null || start === null) {
    return Response.json({ error: "缺少集数或起点" }, { status: 400 });
  }

  try {
    const supabase = createAnonClient();
    const { data, error } = await supabase
      .from("episodes")
      .select("id")
      .eq("season", season)
      .eq("episode", episode)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) {
      return Response.json({ error: "这一集还没有视频" }, { status: 404 });
    }
    const signed = await presignClip(season, episode, start);
    return Response.json(signed);
  } catch (error) {
    console.error(error);
    const message = error instanceof Error ? error.message : "";
    if (/本机没有|缺少 ffmpeg|切片失败/.test(message)) {
      return Response.json({ error: "这段视频还没准备好" }, { status: 404 });
    }
    return Response.json({ error: "播放地址失败" }, { status: 500 });
  }
}
