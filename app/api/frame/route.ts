import { connection } from "next/server";
import { readFrame } from "@/lib/frame";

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
    return new Response(null, { status: 400 });
  }

  try {
    const bytes = await readFrame(season, episode, start);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "public, max-age=86400",
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
