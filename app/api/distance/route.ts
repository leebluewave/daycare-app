import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server";

async function geocode(q: string) {
  const res = await fetch(
    `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=kr&q=${encodeURIComponent(q)}`,
    { headers: { "User-Agent": "daycare-webapp/1.0" } });
  const arr = await res.json();
  if (!arr?.length) throw new Error(`주소를 찾지 못했어요: ${q}`);
  return { lat: Number(arr[0].lat), lon: Number(arr[0].lon) };
}
export async function POST(req: Request) {
  if (!(await requireUser(req))) return NextResponse.json({ error: "로그인이 필요해요" }, { status: 401 });
  const { from, to } = await req.json();
  try {
    const a = await geocode(from), b = await geocode(to);
    const res = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`);
    const json = await res.json();
    const meters = json?.routes?.[0]?.distance;
    if (!meters) throw new Error("경로를 찾지 못했어요. 거리를 직접 적어주세요");
    return NextResponse.json({ km: Math.round(meters/100)/10 });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 400 }); }
}
