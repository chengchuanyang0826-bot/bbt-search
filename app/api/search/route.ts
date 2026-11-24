import { connection } from "next/server";
import { searchSubtitles } from "@/lib/db";

export async function GET(request: Request) {
  await connection();
  const raw = new URL(request.url).searchParams.get("q") ?? "";
  const term = raw.trim().replace(/[%_]/g, "");
  if (!term) {
    return Response.json({ lines: [] });
  }

  try {
    const lines = await searchSubtitles(term);
    return Response.json({ lines });
  } catch {
    return Response.json({ error: "搜索失败" }, { status: 500 });
  }
}
