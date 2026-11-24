import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { SearchHit } from "@/types";

// 代价：这里只查台词行。不要从这个文件返回视频地址或 object_key。

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`缺少环境变量 ${name}`);
  }
  return value;
}

/** 页面和搜索接口使用。只带 anon key。 */
export function createAnonClient(): SupabaseClient {
  return createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  );
}

/** 导入脚本使用。不要在浏览器组件里调用。 */
export function createServiceClient(): SupabaseClient {
  return createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

type LineRow = {
  id: string;
  start_sec: number | string;
  end_sec: number | string;
  en: string;
  zh: string;
  speaker: string | null;
  episodes: { season: number; episode: number } | { season: number; episode: number }[];
};

function toHit(row: LineRow): SearchHit {
  const episode = Array.isArray(row.episodes) ? row.episodes[0] : row.episodes;
  return {
    id: row.id,
    season: episode.season,
    episode: episode.episode,
    startSec: Number(row.start_sec),
    endSec: Number(row.end_sec),
    en: row.en,
    zh: row.zh,
    speaker: row.speaker,
  };
}

/** 在 search_text 上做子串匹配。调用方应先去掉首尾空格、% 和 _。 */
export async function searchSubtitles(term: string): Promise<SearchHit[]> {
  const supabase = createAnonClient();
  const { data, error } = await supabase
    .from("subtitle_lines")
    .select("id, start_sec, end_sec, en, zh, speaker, seq, episodes!inner(season, episode)")
    .ilike("search_text", `%${term}%`)
    .order("season", { referencedTable: "episodes", ascending: true })
    .order("episode", { referencedTable: "episodes", ascending: true })
    .order("seq", { ascending: true })
    .limit(50);

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as LineRow[]).map(toHit);
}

const lineColumns = "id, start_sec, end_sec, en, zh, speaker, episodes!inner(season, episode)";

/** 随机取若干句，供首页在用户搜索前展示。 */
export async function listRandomLines(limit: number): Promise<SearchHit[]> {
  const supabase = createAnonClient();
  const counted = await supabase.from("subtitle_lines").select("id", { count: "exact", head: true });
  if (counted.error) throw new Error(counted.error.message);
  const total = counted.count ?? 0;
  if (total === 0) return [];

  const wanted = Math.min(limit, total);
  const indexes = new Set<number>();
  while (indexes.size < wanted) indexes.add(Math.floor(Math.random() * total));

  const rows = await Promise.all(
    [...indexes].map(async (index) => {
      const { data, error } = await supabase
        .from("subtitle_lines")
        .select(lineColumns)
        .order("id", { ascending: true })
        .range(index, index);
      if (error) throw new Error(error.message);
      return (data ?? [])[0] as LineRow | undefined;
    }),
  );

  return rows.filter((row): row is LineRow => Boolean(row)).map(toHit);
}
