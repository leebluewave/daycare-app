"use client";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { addDays, dustGrade, effectiveClass, mondayOf, operationManager, todayStr, weekday } from "@/lib/logic";
import { OperationLog, OperationLogDay, Stamp } from "./print";

export default function Operation({ settings, employees, duty, setPrint }: any) {
  const [mode, setMode] = useState<"week" | "day">("day");
  const [week, setWeek] = useState(mondayOf(todayStr()));
  const [dayDate, setDayDate] = useState(todayStr());
  const [data, setData] = useState<any>({ days: {} });
  const [msg, setMsg] = useState("");
  const days = Array.from({ length: 6 }, (_, i) => addDays(week, i));
  const visibleDays = mode === "day" ? [dayDate] : days;
  const manager = operationManager(settings, employees);
  const pickDay = (d: string) => { if (!d) return; setDayDate(d); setWeek(mondayOf(d)); };
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    if (mode !== "day") return;
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select")) { touchStart.current = null; return; }
    const touch = e.touches[0];
    touchStart.current = { x: touch.clientX, y: touch.clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (mode !== "day" || !touchStart.current) return;
    const touch = e.changedTouches[0];
    const dx = touch.clientX - touchStart.current.x;
    const dy = touch.clientY - touchStart.current.y;
    touchStart.current = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    pickDay(addDays(dayDate, dx < 0 ? 1 : -1));
  };

  async function load(w = week) {
    const { data: row } = await supabase.from("operation_weeks").select("data").eq("week_start", w).maybeSingle();
    setData(row?.data || { days: {} });
  }
  async function autofill() {
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(`/api/airkorea?station=${encodeURIComponent(settings.airkorea_station)}`,
      { headers: { Authorization: `Bearer ${session?.access_token}` } });
    const json = await res.json();
    if (!res.ok) { setMsg(json.error || "미세먼지를 불러오지 못했어요"); return; }
    setData((prev: any) => {
      const next = structuredClone(prev); next.days = next.days || {};
      for (const [date, dust] of Object.entries<any>(json.days)) {
        if (date < week || date > addDays(week, 6)) continue;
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
  useEffect(() => { load().then(() => autofill()); /* eslint-disable-next-line */ }, [week]);
  useEffect(() => { if (mode === "day") autofill(); /* eslint-disable-next-line */ }, [mode]);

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
  return <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
    <div className="card">
      <div className="row">
        <button className={mode === "day" ? "sel" : ""} onClick={() => { setMode("day"); pickDay(dayDate); }}>하루씩 보기</button>
        <button className={mode === "week" ? "sel" : ""} onClick={() => setMode("week")}>주간 보기</button>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        {mode === "week" ? <>
          <button onClick={() => setWeek(addDays(week, -7))}>← 지난주</button>
          <b>{days[0]} ~ {days[5]}</b>
          <button onClick={() => setWeek(addDays(week, 7))}>다음주 →</button>
        </> : <>
          <button onClick={() => pickDay(addDays(dayDate, -1))}>← 전날</button>
          <input type="date" style={{ width: 170 }} value={dayDate} onChange={e => pickDay(e.target.value)} />
          <button onClick={() => pickDay(addDays(dayDate, 1))}>다음날 →</button>
          {dayDate !== todayStr() && <button onClick={() => pickDay(todayStr())}>오늘로 돌아가기</button>}
        </>}
        <button onClick={autofill}>미세먼지 불러오기</button>
        <button className="primary" onClick={save}>저장</button>
        <button onClick={() => setPrint(mode === "day"
          ? <OperationLogDay date={dayDate} data={data} settings={settings} duty={duty} employees={employees} />
          : <OperationLog weekStart={week} data={data} settings={settings} duty={duty} employees={employees} />)}>
          {mode === "day" ? "하루 인쇄·PDF" : "인쇄·PDF"}</button>
      </div>
      <p className="muted">결재 담당: {manager ? <><b>{manager.name}</b> {manager.position} <Stamp emp={manager} /></> : "지정 안 됨"}</p>
      {mode === "day" && <p className="muted">옆으로 밀면 전날·다음날로 이동해요</p>}
      <p className="muted">인쇄 창에서 머리글/바닥글 체크를 해제해주세요.</p>
      {msg && <p className="muted">{msg}</p>}
      <div className="grid2">
        <div><label>입소 영유아 성명(반명)</label>
          <input value={data.enrolled || ""} onChange={e => setData({ ...data, enrolled: e.target.value })} /></div>
        <div><label>퇴소 영유아 성명(반명)</label>
          <input value={data.withdrawn || ""} onChange={e => setData({ ...data, withdrawn: e.target.value })} /></div>
      </div>
    </div>
    {visibleDays.map(d => <div className="card" key={d}>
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
        const v = effectiveClass(data.days?.[d], c, settings, d);
        const setCls = (k: string, val: string) => setData((p: any) => {
          const n = structuredClone(p); n.days[d] = n.days[d] || {}; n.days[d].classes = n.days[d].classes || {};
          const cur = { ...(n.days[d].classes[c] || {}), [k]: val, [k + "_manual"]: true };
          if (k === "present" || k === "absent") {
            // 현원·결석을 고치면 출석을 현원-결석으로 다시 계산 (출석 칸에서 직접 고칠 수도 있음)
            const eff = effectiveClass({ classes: { [c]: { ...cur, attend: "", attend_manual: false } } }, c, settings, d);
            cur.attend = eff.attend === "" ? "" : String(eff.attend); cur.attend_manual = false;
          }
          n.days[d].classes[c] = cur; return n;
        });
        return <div key={c}><label>{c} 현원 / 결석 / 출석</label><div className="grid3">
          <input type="number" placeholder="현원" value={v.present ?? ""} onChange={e => setCls("present", e.target.value)} />
          <input type="number" placeholder="결석" value={v.absent ?? ""} onChange={e => setCls("absent", e.target.value)} />
          <input type="number" placeholder="출석" value={v.attend ?? ""} onChange={e => setCls("attend", e.target.value)} />
        </div></div>;
      })}
      {(settings.class_names || []).length > 0 && <p className="muted">합계 현원/결석/출석: {
        (["present","absent","attend"] as const).map(k => (settings.class_names || [])
          .reduce((s:number,c:string)=>s+(Number(effectiveClass(data.days?.[d],c,settings,d)[k])||0),0)).join(" / ")}</p>}
      <label>영양관리</label>
      <p className="muted" style={{ margin: "4px 0" }}>급간식 운영일지 별도작성</p>
      {[["trainees","실습교사·자원봉사자"],["meeting","보육교직원 관리·회의"],["parents","부모와의 협력"],["visitors","방문자"]]
        .map(([k, label]) => <div key={k}><label>{label}</label>
          <input value={data.days?.[d]?.[k] || ""} onChange={e => setDay(d, k, e.target.value)} /></div>)}
      {(["morning","afternoon"] as const).map(slot => <div key={slot}>
        <label>{slot === "morning" ? "오전 당직" : "오후 당직"}</label>
        <div className="row">{duty.filter((x:any)=>x.work_date===d&&x.slot===slot)
          .map((x:any)=>employees.find((e:any)=>e.id===x.employee_id)).filter(Boolean)
          .map((e:any)=><span key={e.id}><b>{e.name}</b> <span className="muted">{e.position}</span>(인) <Stamp emp={e} /></span>)}
          {duty.filter((x:any)=>x.work_date===d&&x.slot===slot).length === 0 &&
            <span className="muted">없음</span>}</div>
      </div>)}
    </div>)}
  </div>;
}
