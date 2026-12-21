import { NextResponse } from "next/server";
import { fetchDust, kstToday, mondayOf, serviceClient } from "@/lib/server";

// Vercel Cron: 11:10 / 17:10 KST (vercel.json). 빈 칸만 채우고 손으로 고친 값은 덮지 않음.
export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sb = serviceClient();
  const { data: settings } = await sb.from("settings").select("airkorea_station").eq("id", 1).single();
  const { station, days } = await fetchDust(settings?.airkorea_station || "삽교읍");
  const today = kstToday();
  const yesterday = new Date(new Date(today+"T00:00:00Z").getTime() - 86400000).toISOString().slice(0,10);
  let filled = 0;
  for (const date of [yesterday, today]) {
    const dust = days[date]; if (!dust) continue;
    const weekStart = mondayOf(date);
    const { data: row } = await sb.from("operation_weeks").select("data").eq("week_start", weekStart).maybeSingle();
    const data = row?.data || {};
    data.days = data.days || {}; data.days[date] = data.days[date] || {};
    for (const [k, v] of Object.entries(dust)) {
      if (!data.days[date][k] && !data.days[date][k+"_manual"]) {
        data.days[date][k] = `${v.value} ${v.grade}`; filled++;
      }
    }
    data.dustSource = `한국환경공단 에어코리아 (${station})`;
    await sb.from("operation_weeks").upsert({ week_start: weekStart, data, updated_at: new Date().toISOString() });
  }
  return NextResponse.json({ ok: true, filled });
}
