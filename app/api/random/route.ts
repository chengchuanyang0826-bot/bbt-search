import { connection } from "next/server";
import { listRandomLines } from "@/lib/db";

export async function GET() {
  await connection();
  try {
    const lines = await listRandomLines(9);
    return Response.json({ lines });
  } catch {
    return Response.json({ error: "读取失败" }, { status: 500 });
  }
}
