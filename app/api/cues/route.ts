import { connection } from "next/server";
import { createAnonClient } from "@/lib/db";
import type { Cue } from "@/types";

function readCount(url: URL, name: string) {
  const raw = url.searchParams.get(name);
  if (raw === null || !/^\d+$/.test(raw)) return null;
  return Number(raw);
}

type CueRow = {
  seq: number;
  start_sec: number | string;
  end_sec: number | string;
  en: string;
  zh: string;
  speaker: string | null;
};

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const season = readCount(url, "season");
  const episode = readCount(url, "episode");
  if (season === null || episode === null) {
    return Response.json({ error: "缺少集数" }, { status: 400 });
  }

  try {
    const supabase = createAnonClient();
    const found = await supabase
      .from("episodes")
      .select("id")
      .eq("season", season)
      .eq("episode", episode)
      .maybeSingle();
    if (found.error) throw new Error(found.error.message);
    if (!found.data) {
      return Response.json({ error: "没有这一集" }, { status: 404 });
    }

    const { data, error } = await supabase
      .from("subtitle_lines")
      .select("seq, start_sec, end_sec, en, zh, speaker")
      .eq("episode_id", found.data.id)
      .order("seq", { ascending: true });
    if (error) throw new Error(error.message);

    const cues: Cue[] = ((data ?? []) as CueRow[]).map((row) => ({
      seq: row.seq,
      startSec: Number(row.start_sec),
      endSec: Number(row.end_sec),
      en: row.en,
      zh: row.zh,
      speaker: row.speaker,
    }));
    return Response.json({ cues });
  } catch {
    return Response.json({ error: "字幕轴失败" }, { status: 500 });
  }
}
