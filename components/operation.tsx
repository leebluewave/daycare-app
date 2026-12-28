"use client";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { OPERATION_STATUS_LABEL, OperationStatus, addDays, dustGrade, formatDust, effectiveClass, mondayOf, operationManager, todayStr, weekday } from "@/lib/logic";
import { OperationLog, OperationLogDay, Stamp } from "./print";

export default function Operation({ settings, employees, duty, setPrint, me, canProxy, initialWeek, canEdit = false, canPrint = false }: any) {
  // 승인관리에서 특정 주를 열면 그 주 주간 보기로 시작한다.
  const [mode, setMode] = useState<"week" | "day">(initialWeek ? "week" : "day");
  const [week, setWeek] = useState(mondayOf(initialWeek || todayStr()));
  const [dayDate, setDayDate] = useState(initialWeek || todayStr());
  const [data, setData] = useState<any>({ days: {} });
  const [meta, setMeta] = useState<any>({ status: "draft" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const days = Array.from({ length: 6 }, (_, i) => addDays(week, i));
  const visibleDays = mode === "day" ? [dayDate] : days;
  const manager = operationManager(settings, employees);
  const approver = employees.find((e: any) => e.id === settings.final_approver_id) || null;
  const status: OperationStatus = meta.status || "draft";
  const approvalLocked = status === "pending" || status === "approved";
  const locked = approvalLocked || !canEdit;
  const isManager = !!manager && manager.id === me?.id;
  const canSubmit = isManager || canProxy;
  // 원장 본인 또는 지정 관리자(Lee)가 급할 때 대리로 승인/반려 (도장은 원장 도장)
  const isApprover = (!!approver && approver.id === me?.id) || !!canProxy;
  const empName = (id: string) => employees.find((e: any) => e.id === id)?.name || "";
  const fmtAt = (v: string) => v ? v.slice(0, 16).replace("T", " ") : "";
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
    const { data: row } = await supabase.from("operation_weeks").select("*").eq("week_start", w).maybeSingle();
    setData(row?.data || { days: {} });
    const m = { status: row?.status || "draft", submitted_by: row?.submitted_by,
      submitted_at: row?.submitted_at, decided_by: row?.decided_by, decided_at: row?.decided_at };
    setMeta(m);
    return m.status as OperationStatus;
  }
  async function autofill(skipLockCheck = false) {
    if (!canEdit) return;
    if (approvalLocked && !skipLockCheck) { setMsg("결재 대기·승인 완료된 주는 수정할 수 없어요"); return; }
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
            next.days[date][k] = `${v.grade}${v.value}`;
      }
      next.dustSource = `한국환경공단 에어코리아 (${json.station})`;
      return next;
    });
    setMsg("에어코리아 값을 채웠어요. 저장을 눌러주세요 (최근 24시간 값만 자동)");
  }
  useEffect(() => { load().then(st => { if (canEdit && st !== "pending" && st !== "approved") autofill(true); }); /* eslint-disable-next-line */ }, [week]);
  useEffect(() => { if (canEdit && mode === "day" && !approvalLocked) autofill(); /* eslint-disable-next-line */ }, [mode]);

  const setDay = (d: string, k: string, v: any) => setData((p: any) => {
    const n = structuredClone(p); n.days = n.days || {}; n.days[d] = n.days[d] || {};
    n.days[d][k] = v; if (k.startsWith("pm")) n.days[d][k + "_manual"] = true; return n;
  });
  const dustInput = (d: string, k: string, kind: "pm10" | "pm25") => (
    <input value={formatDust(data.days?.[d]?.[k])} placeholder="수치"
      onChange={e => {
        const v = e.target.value; const num = Number(v.replace(/[^0-9.]/g, ""));
        setDay(d, k, v && !Number.isNaN(num) && /^\d+$/.test(v.trim()) ? `${dustGrade(kind, num)}${num}` : v);
      }} />
  );
  async function saveData() {
    const { error } = await supabase.from("operation_weeks")
      .upsert({ week_start: week, data, updated_at: new Date().toISOString() });
    return error;
  }
  async function save() {
    if (!canEdit) { setMsg("운영일지 조회만 가능해요"); return; }
    if (approvalLocked) { setMsg("결재 대기·승인 완료된 주는 수정할 수 없어요"); return; }
    const error = await saveData();
    setMsg(error ? error.message : "저장했어요");
  }
  const rpcError = (error: any) => /submit_operation_week|decide_operation_week|unlock_operation_week|withdraw_operation_week|schema cache|does not exist/i.test(error?.message || "")
    ? "결재 기능을 쓰려면 Supabase SQL Editor에서 migration.sql을 다시 실행해주세요"
    : error.message;
  async function runApproval(fn: string, args: any, okMsg: string, saveFirst = false) {
    setBusy(true);
    try {
      if (saveFirst) {
        const err = await saveData();
        if (err) { setMsg(err.message); return; }
      }
      const { error } = await supabase.rpc(fn, args);
      if (error) { setMsg(rpcError(error)); return; }
      await load();
      setMsg(okMsg);
    } finally { setBusy(false); }
  }
  const submitApproval = () => {
    if (!confirm(`${days[0]} ~ ${days[5]} 운영일지를 결재 올릴까요? 올린 뒤에는 승인·반려 전까지 수정할 수 없어요`)) return;
    runApproval("submit_operation_week", { p_week_start: week }, "결재 올렸어요. 최종 결재자 승인을 기다려주세요", true);
  };
  const decideApproval = (approve: boolean) => {
    if (!confirm(approve ? "이 주 운영일지를 승인할까요?" : "이 주 운영일지를 반려할까요?")) return;
    runApproval("decide_operation_week", { p_week_start: week, p_approve: approve },
      approve ? "승인했어요" : "반려했어요. 담당이 수정해서 다시 올릴 수 있어요");
  };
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
        {canEdit && <button disabled={approvalLocked} onClick={() => autofill()}>미세먼지 불러오기</button>}
        {canPrint && <button onClick={() => setPrint(mode === "day"
          ? <OperationLogDay date={dayDate} data={data} settings={settings} duty={duty} employees={employees} approval={{ status, approver }} />
          : <OperationLog weekStart={week} data={data} settings={settings} duty={duty} employees={employees} approval={{ status, approver }} />)}>
          {mode === "day" ? "하루 인쇄·PDF" : "인쇄·PDF"}</button>}
      </div>
      <p className="muted">결재 담당: {manager ? <><b>{manager.name}</b> {manager.position} <Stamp emp={manager} /></> : "지정 안 됨"}
        {" · "}최종 결재자: {approver ? <><b>{approver.name}</b> {approver.position}</> : "지정 안 됨 (관리자 설정에서 지정해주세요)"}</p>
      <div className="row" style={{ alignItems: "center", marginTop: 4 }}>
        <b>{days[0]} ~ {days[5]} 주간 결재</b>
        <span className={`chip ${status === "approved" ? "c-present" : status === "pending" ? "c-late" : status === "rejected" ? "c-family" : "c-none"}`}>
          {OPERATION_STATUS_LABEL[status]}</span>
        {(status === "draft" || status === "rejected") && canSubmit &&
          <button className="primary" disabled={busy} onClick={submitApproval}>결재 올리기</button>}
        {status === "pending" && isApprover && <>
          <button className="primary" disabled={busy} onClick={() => decideApproval(true)}>승인</button>
          <button disabled={busy} onClick={() => decideApproval(false)}>반려</button></>}
        {status === "pending" && canSubmit &&
          <button disabled={busy} onClick={() => runApproval("withdraw_operation_week", { p_week_start: week }, "결재 올리기를 취소했어요")}>결재 올리기 취소</button>}
        {status === "approved" && canProxy &&
          <button disabled={busy} onClick={() => {
            if (confirm("수정 잠금을 해제할까요? 작성 중 상태로 돌아가고 원장 도장은 사라져요"))
              runApproval("unlock_operation_week", { p_week_start: week }, "잠금을 해제했어요. 수정 후 다시 결재 올려주세요");
          }}>수정 잠금 해제</button>}
      </div>
      {status === "pending" && <p className="muted">{empName(meta.submitted_by)}님이 {fmtAt(meta.submitted_at)}에 결재 올렸어요.
        {isApprover ? " 내용을 확인하고 승인 또는 반려해주세요 (도장은 원장 도장)" : " 최종 결재자 승인을 기다리는 중이라 수정할 수 없어요"}</p>}
      {status === "approved" && <p className="muted">{empName(meta.decided_by)}님이 {fmtAt(meta.decided_at)}에 승인했어요. 수정이 잠겨 있어요{canProxy ? " (관리자만 해제 가능)" : ""}</p>}
      {status === "rejected" && <p className="muted">{empName(meta.decided_by)}님이 {fmtAt(meta.decided_at)}에 반려했어요. 수정해서 다시 결재 올려주세요</p>}
      {(status === "draft" || status === "rejected") && !canSubmit &&
        <p className="muted">결재 올리기는 담당{manager ? ` (${manager.name} ${manager.position})` : ""}만 할 수 있어요</p>}
      {mode === "day" && <p className="muted">옆으로 밀면 전날·다음날로 이동해요</p>}
      {canPrint && <p className="muted">인쇄 창에서 머리글/바닥글 체크를 해제해주세요.</p>}
      {!canEdit && <p className="muted">조회만 가능해요. 작성·수정·인쇄는 운영일지 작성 권한이 있는 직원만 할 수 있어요.</p>}
      {msg && <p className="muted">{msg}</p>}
      <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0 }}>
      <div className="grid2">
        <div><label>입소 영유아 성명(반명)</label>
          <input value={data.enrolled || ""} onChange={e => setData({ ...data, enrolled: e.target.value })} /></div>
        <div><label>퇴소 영유아 성명(반명)</label>
          <input value={data.withdrawn || ""} onChange={e => setData({ ...data, withdrawn: e.target.value })} /></div>
      </div>
      </fieldset>
    </div>
    {visibleDays.map(d => <div className="card" key={d}>
      <h3>{d} ({weekday(d)}) <span className={`chip ${status === "approved" ? "c-present" : status === "pending" ? "c-late" : status === "rejected" ? "c-family" : "c-none"}`}>{OPERATION_STATUS_LABEL[status]}</span></h3>
      <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0 }}>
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
          .map((e:any)=><span key={e.id}><b>{e.name}</b> <span className="muted">{e.position}</span> <Stamp emp={e} /></span>)}
          {duty.filter((x:any)=>x.work_date===d&&x.slot===slot).length === 0 &&
            <span className="muted">없음</span>}</div>
      </div>)}
      </fieldset>
    </div>)}
    {canEdit && <div className="operation-save-bar">
      {msg && <span className="operation-save-msg">{msg}</span>}
      <button className="primary operation-save-button" disabled={approvalLocked} onClick={save}>저장</button>
    </div>}
  </div>;
}
