"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { addDays, dustGrade, mondayOf, todayStr, weekday } from "@/lib/logic";
import { OperationLog } from "./print";

export default function Operation({ settings, employees, duty, setPrint }: any) {
  const [week, setWeek] = useState(mondayOf(todayStr()));
  const [data, setData] = useState<any>({ days: {} });
  const [msg, setMsg] = useState("");
  const days = Array.from({ length: 6 }, (_, i) => addDays(week, i));

  async function load(w = week) {
    const { data: row } = await supabase.from("operation_weeks").select("data").eq("week_start", w).maybeSingle();
    setData(row?.data || { days: {} });
  }
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [week]);

  async function autofill() {
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(`/api/airkorea?station=${encodeURIComponent(settings.airkorea_station)}`,
      { headers: { Authorization: `Bearer ${session?.access_token}` } });
    const json = await res.json();
    if (!res.ok) { setMsg(json.error || "미세먼지를 불러오지 못했어요"); return; }
    setData((prev: any) => {
      const next = structuredClone(prev); next.days = next.days || {};
      for (const [date, dust] of Object.entries<any>(json.days)) {
        if (!days.includes(date)) continue;
        next.days[date] = next.days[date] || {};
        for (const [k, v] of Object.entries<any>(dust))
          if (!next.days[date][k] && !next.days[date][k + "_manual"])
            next.days[date][k] = `${v.value} ${v.grade}`;
      }
      next.dustSource = `한국환경공단 에어코리아 (${json.station})`;
      return next;
    });
    setMsg("에어코리아 값을 채웠어요. 저장을 눌러주세요 (최근 24시간 값만 자동)");
  }
  useEffect(() => { autofill(); /* eslint-disable-next-line */ }, [week]);

  const setDay = (d: string, k: string, v: any) => setData((p: any) => {
    const n = structuredClone(p); n.days = n.days || {}; n.days[d] = n.days[d] || {};
    n.days[d][k] = v; if (k.startsWith("pm")) n.days[d][k + "_manual"] = true; return n;
  });
  const dustInput = (d: string, k: string, kind: "pm10" | "pm25") => (
    <input value={data.days?.[d]?.[k] || ""} placeholder="수치"
      onChange={e => {
        const v = e.target.value; const num = Number(v.replace(/[^0-9.]/g, ""));
        setDay(d, k, v && !Number.isNaN(num) && /^\d+$/.test(v.trim()) ? `${num} ${dustGrade(kind, num)}` : v);
      }} />
  );
  async function save() {
    const { error } = await supabase.from("operation_weeks")
      .upsert({ week_start: week, data, updated_at: new Date().toISOString() });
    setMsg(error ? error.message : "저장했어요");
  }
  return <div>
    <div className="card">
      <div className="row">
        <button onClick={() => setWeek(addDays(week, -7))}>← 지난주</button>
        <b>{days[0]} ~ {days[5]}</b>
        <button onClick={() => setWeek(addDays(week, 7))}>다음주 →</button>
        <button onClick={autofill}>미세먼지 불러오기</button>
        <button className="primary" onClick={save}>저장</button>
        <button onClick={() => setPrint(<OperationLog weekStart={week} data={data} settings={settings} duty={duty} employees={employees} />)}>인쇄·PDF</button>
      </div>
      {msg && <p className="muted">{msg}</p>}
      <div className="grid2">
        <div><label>입소 영유아 성명(반명)</label>
          <input value={data.enrolled || ""} onChange={e => setData({ ...data, enrolled: e.target.value })} /></div>
        <div><label>퇴소 영유아 성명(반명)</label>
          <input value={data.withdrawn || ""} onChange={e => setData({ ...data, withdrawn: e.target.value })} /></div>
      </div>
    </div>
    {days.map(d => <div className="card" key={d}>
      <h3>{d} ({weekday(d)})</h3>
      <div className="grid2">
        <div><label>미세먼지 10:00</label>{dustInput(d, "pm10_10", "pm10")}</div>
        <div><label>초미세먼지 10:00</label>{dustInput(d, "pm25_10", "pm25")}</div>
        <div><label>미세먼지 16:00</label>{dustInput(d, "pm10_16", "pm10")}</div>
        <div><label>초미세먼지 16:00</label>{dustInput(d, "pm25_16", "pm25")}</div>
      </div>
      <label>행사 및 특이사항</label>
      <textarea value={data.days?.[d]?.events || ""} onChange={e => setDay(d, "events", e.target.value)} />
      {(settings.class_names || []).map((c: string) => {
        const v = data.days?.[d]?.classes?.[c] || {};
        const setCls = (k: string, val: string) => setData((p: any) => {
          const n = structuredClone(p); n.days[d] = n.days[d] || {}; n.days[d].classes = n.days[d].classes || {};
          n.days[d].classes[c] = { ...(n.days[d].classes[c] || {}), [k]: val }; return n;
        });
        return <div key={c}><label>{c} 현원 / 결석 / 출석</label><div className="grid3">
          <input type="number" placeholder="현원" value={v.present ?? ""} onChange={e => setCls("present", e.target.value)} />
          <input type="number" placeholder="결석" value={v.absent ?? ""} onChange={e => setCls("absent", e.target.value)} />
          <input type="number" placeholder="출석" value={v.attend ?? ""} onChange={e => setCls("attend", e.target.value)} />
        </div></div>;
      })}
      {[["trainees","실습교사·자원봉사자"],["meeting","보육교직원 관리·회의"],["parents","부모와의 협력"],["visitors","방문자"]]
        .map(([k, label]) => <div key={k}><label>{label}</label>
          <input value={data.days?.[d]?.[k] || ""} onChange={e => setDay(d, k, e.target.value)} /></div>)}
      <p className="muted">당직: {duty.filter((x:any)=>x.work_date===d)
        .map((x:any)=>`${x.slot==="morning"?"오전":"오후"} ${employees.find((e:any)=>e.id===x.employee_id)?.name||""}`).join(", ") || "없음"}</p>
    </div>)}
  </div>;
}
