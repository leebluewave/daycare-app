import { createClient } from "@supabase/supabase-js";

export function serviceClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}
export async function requireUser(req: Request) {
  const token = (req.headers.get("authorization") || "").replace("Bearer ", "");
  if (!token) return null;
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  const { data } = await sb.auth.getUser(token);
  return data.user;
}
export function grade(kind: "pm10"|"pm25", v: number) {
  if (kind === "pm10") return v<=30?"좋음":v<=80?"보통":v<=150?"나쁨":"매우나쁨";
  return v<=15?"좋음":v<=35?"보통":v<=75?"나쁨":"매우나쁨";
}
export async function fetchDust(stationRaw: string) {
  const station = stationRaw.replace(/^\[[^\]]*\]\s*/, "").trim() || "삽교읍";
  const key = process.env.AIRKOREA_SERVICE_KEY;
  if (!key) throw new Error("AIRKOREA_SERVICE_KEY 환경변수가 없어요");
  const url = "https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty"
    + `?serviceKey=${encodeURIComponent(key)}&returnType=json&numOfRows=100&pageNo=1`
    + `&stationName=${encodeURIComponent(station)}&dataTerm=DAILY&ver=1.3`;
  const res = await fetch(url, { cache: "no-store" });
  const json = await res.json();
  const items: any[] = json?.response?.body?.items || [];
  // dataTime "2026-12-21 10:00" 형태. 오늘/어제 10시·16시 값을 날짜별로 반환
  const out: Record<string, Record<string, {value:number, grade:string}>> = {};
  for (const it of items) {
    const m = String(it.dataTime||"").match(/^(\d{4}-\d{2}-\d{2}) (\d{2}):00/);
    if (!m || !["10","16"].includes(m[2])) continue;
    out[m[1]] = out[m[1]] || {};
    const pm10 = Number(it.pm10Value), pm25 = Number(it.pm25Value);
    if (!Number.isNaN(pm10)) out[m[1]][`pm10_${m[2]}`] = { value: pm10, grade: grade("pm10", pm10) };
    if (!Number.isNaN(pm25)) out[m[1]][`pm25_${m[2]}`] = { value: pm25, grade: grade("pm25", pm25) };
  }
  return { station, days: out };
}
export function mondayOf(s: string) {
  const d = new Date(s+"T00:00:00Z"); const diff = (d.getUTCDay()+6)%7;
  d.setUTCDate(d.getUTCDate()-diff); return d.toISOString().slice(0,10);
}
export function kstToday() {
  return new Date(Date.now() + 9*3600*1000).toISOString().slice(0,10);
}
