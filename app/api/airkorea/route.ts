import { NextResponse } from "next/server";
import { fetchDust, requireUser } from "@/lib/server";

export async function GET(req: Request) {
  if (!(await requireUser(req))) return NextResponse.json({ error: "로그인이 필요해요" }, { status: 401 });
  const station = new URL(req.url).searchParams.get("station") || "삽교읍";
  try { return NextResponse.json(await fetchDust(station)); }
  catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}
