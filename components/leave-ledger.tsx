"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { DEDUCT, Employee, LeaveRequest, SINGLE_DAY_TYPES, TYPE_LABEL, addDays, eachDate, sortEmployees, statutoryLeave, todayStr } from "@/lib/logic";

export interface LeavePeriod {
  id?: string; employee_id: string; period_start: string; period_end: string;
  generated: number; used_before: number;
  history: { type: string; date: string; days?: number; memo?: string; manual?: boolean; id?: string }[];
  manual_override?: boolean;
}
const HIST_LABEL: Record<string,string> = { annual:"연차", half:"반차", am_half:"오전반차", pm_half:"오후반차",
  hourly:"시간연차", family_event:"경조휴가", unpaid:"무급휴가", sick:"병가",
  official:"공가", maternity:"산전산후휴가" };
export const MANUAL_TYPES = ["annual","am_half","pm_half","hourly","family_event","sick","official","unpaid","maternity"];
export const defaultDays = (type:string)=> type==="annual" ? 1
  : (type==="am_half"||type==="pm_half") ? 0.5 : type==="hourly" ? 0.125 : 0;
const r2 = (n:number)=>Math.round(n*100)/100;
const short = (d:string)=>d.slice(2).replaceAll("-",".");

export function ledgerRows(employees: Employee[], periods: LeavePeriod[], requests: LeaveRequest[]) {
  const rows: any[] = [];
  for (const emp of sortEmployees(employees)) {
    const mine = periods.filter(p=>p.employee_id===emp.id)
      .sort((a,b)=>a.period_start.localeCompare(b.period_start));
    const list: LeavePeriod[] = mine.length ? [...mine] : [{
      employee_id: emp.id, period_start:"", period_end:"",
      generated: Number(emp.leave_generated||0), used_before: Number(emp.leave_used_before||0), history: [],
    }];
    // 마지막 저장 기간이 이미 끝났으면 새 기간을 실제로 열어준다.
    // 그래야 마이너스 이월 차감이 다음 기간 총 연차에 바로 반영된다.
    const lastStored = list[list.length-1];
    const lastAuto = statutoryLeave(emp.work_start_date, lastStored.period_start || todayStr());
    const lastEnd = (!lastStored.manual_override && lastAuto) ? lastAuto.period_end
      : (lastStored.period_end || lastAuto?.period_end || "");
    if (mine.length && lastEnd && lastEnd < todayStr() && emp.work_start_date) {
      const cur = statutoryLeave(emp.work_start_date, todayStr());
      if (cur) list.push({ employee_id: emp.id,
        period_start: cur.period_start > lastEnd ? cur.period_start : addDays(lastEnd, 1),
        period_end: cur.period_end, generated: cur.generated, used_before: 0,
        history: [], manual_override: false });
    }
    const mineRows: any[] = [];
    let prevRemain: number | null = null;
    list.forEach((p, idx) => {
      const auto = statutoryLeave(emp.work_start_date, p.period_start || todayStr());
      const useAuto = !p.manual_override && auto;
      const period_start = useAuto ? auto.period_start : (p.period_start || auto?.period_start || "");
      const period_end = useAuto ? auto.period_end : (p.period_end || auto?.period_end || "");
      const baseGenerated = useAuto ? auto.generated : Number(p.generated||0);
      // 마이너스 잔여는 다음 기간 생성 개수에서 그만큼 차감해 이월한다.
      const carryIn = prevRemain !== null && prevRemain < 0 ? prevRemain : 0;
      const generated = r2(baseGenerated + carryIn);
      const inPeriod = (d:string)=> !period_start || (d>=period_start && d<=period_end);
      // 기간 신청(연달아 연차)은 실제 날짜별로 나눠 기간에 넣는다.
      // 기간 경계를 넘으면 각 기간에 속한 날짜만 차감되고, 일요일은 빼는
      // 신청 일수 계산(requestDays)과 같은 기준을 쓴다.
      const reqDates = (r: LeaveRequest) => SINGLE_DAY_TYPES.has(r.type)
        ? [r.start_date]
        : eachDate(r.start_date, r.end_date)
            .filter(d=>new Date(d+"T00:00:00").getDay() !== 0);
      const approved = requests.filter(r=>r.employee_id===emp.id && r.status==="approved"
        && (DEDUCT.has(r.type) || r.type==="family_event" || r.type==="unpaid")
        && reqDates(r).some(inPeriod));
      const appUsed = approved.filter(r=>DEDUCT.has(r.type)).reduce((s,r)=>
        s + (r.type === "annual"
          ? reqDates(r).filter(inPeriod).length
          : Number(r.days||0)), 0);
      const manualUsed = (p.history||[]).filter(h=>h.manual && DEDUCT.has(h.type))
        .reduce((s,h)=>s+Number(h.days ?? defaultDays(h.type)),0);
      const used = r2(Number(p.used_before||0) + appUsed + manualUsed);
      const remain = r2(generated - used);
      const hist = [...(p.history||[])];
      for (const r of approved) {
        for (const d of reqDates(r).filter(inPeriod)) hist.push({ type: r.type, date: d });
      }
      hist.sort((a,b)=>a.date.localeCompare(b.date));
      const years = emp.work_start_date && period_start
        ? Math.max(1, Math.floor((new Date(period_start).getTime()-new Date(emp.work_start_date).getTime())/(365.25*864e5))+1) : "";
      prevRemain = remain;
      mineRows.push({ emp, period:p, idx, period_start, period_end, generated, baseGenerated, carryIn,
        used, remain, hist, years, manualUsed, auto, isAuto: !!useAuto, next: null });
    });
    // 다음 기간 생성 예정: 이미 다음 기간 행이 있으면 그 행의 실제 총 연차(이월 차감 반영)를,
    // 없으면 근속연수 자동 계산에서 마이너스 잔여만큼 차감한 값을 보여준다.
    mineRows.forEach((r, i) => {
      const following = mineRows[i+1];
      if (following) {
        const st = emp.work_start_date && following.period_start
          ? statutoryLeave(emp.work_start_date, following.period_start) : null;
        r.next = { period_start: following.period_start, period_end: following.period_end,
          generated: following.generated, baseGenerated: following.baseGenerated,
          carryIn: following.carryIn, years: st?.years ?? 0 };
      } else if (emp.work_start_date && r.period_end) {
        const st = statutoryLeave(emp.work_start_date, addDays(r.period_end, 1));
        if (st) {
          const carryIn = r.remain < 0 ? r.remain : 0;
          r.next = { ...st, baseGenerated: st.generated, carryIn,
            generated: r2(st.generated + carryIn) };
        }
      }
      rows.push(r);
    });
  }
  return rows;
}
const remainClass = (n:number)=> n<0 ? "remain-neg" : n<=3 ? "remain-low" : "remain-ok";

export function LeaveLedgerPrint({ employees, periods, requests, settings }: any) {
  const rows = ledgerRows(employees, periods, requests);
  // 기존 대장 틀처럼 사용 내역을 날짜마다 한 칸씩 나눈다.
  // 내역이 적은 달에도 빈 칸 격자가 유지되도록 최소 25칸을 둔다.
  const histCols = Math.max(25, ...rows.map((r:any)=>r.hist.length));
  const histWidth = 69.2 / histCols;
  return <div className="form-page ledger-print">
    <h2 className="form-title ledger-print-title">{settings?.center_name || "충남경찰청어린이집"} 연차 휴가 관리대장</h2>
    <table className="sheet ledger-table ledger-grid-table">
      <colgroup>
        <col style={{width:"4.2%"}} /><col style={{width:"5.2%"}} />
        <col style={{width:"2.4%"}} /><col style={{width:"5.2%"}} />
        <col style={{width:"5.2%"}} /><col style={{width:"2.8%"}} />
        <col style={{width:"2.8%"}} /><col style={{width:"3%"}} />
        {Array.from({length:histCols},(_,j)=><col key={j} style={{width:`${histWidth}%`}} />)}
      </colgroup>
      <thead>
        <tr>
          <th rowSpan={2}>성명</th><th rowSpan={2}>입사일</th>
          <th rowSpan={2}>근속<br/>연수</th>
          <th colSpan={2}>연차 발생 기간</th>
          <th rowSpan={2}>총<br/>연차</th><th rowSpan={2}>사용</th>
          <th rowSpan={2} className="ledger-remain-head">잔여</th>
          <th colSpan={histCols}>사용 내역</th>
        </tr>
        <tr>
          <th>시작</th><th className="ledger-end-head">종료</th>
          {Array.from({length:histCols},(_,j)=><th key={j} className="ledger-hist-no">{j+1}</th>)}
        </tr>
      </thead>
      <tbody>{rows.map((r,i)=><tr key={i}>
        <td className="ledger-name-cell">{r.emp.name}</td>
        <td>{r.emp.work_start_date||""}</td><td>{r.years}</td>
        <td>{r.period_start}</td>
        <td className="ledger-end-cell">{r.period_end}</td>
        <td>{r.generated}{r.carryIn<0 && <div className="ledger-carry-print">이월 {r.carryIn}</div>}</td>
        <td>{r.used}</td>
        <td className={remainClass(r.remain)}><b>{r.remain}</b></td>
        {Array.from({length:histCols},(_,j)=>{
          const h = r.hist[j];
          if (!h) return <td key={j} className="ledger-hist-cell" />;
          const days = h.manual && DEDUCT.has(h.type)
            && Number(h.days ?? defaultDays(h.type)) !== defaultDays(h.type)
            ? `${h.days}일` : "";
          return <td key={j} className="ledger-hist-cell">
            <span className="ledger-hist-type">
              {HIST_LABEL[h.type]||TYPE_LABEL[h.type]||h.type}{days && ` ${days}`}
            </span>
            <span className="ledger-hist-date">{short(h.date)}</span>
            {h.memo && <span className="ledger-hist-memo">{h.memo}</span>}
          </td>;
        })}
      </tr>)}</tbody>
    </table>
    <p className="worklog-note ledger-print-note">※ 총 연차는 근로기준법 근속연수 기준 자동 계산(관리자 예외 수정 가능). 잔여가 마이너스면 다음 기간 생성 개수에서 그만큼 차감해 이월합니다. 사용 내역은 승인된 신청이 자동 반영됩니다.</p>
  </div>;
}

export default function LeaveLedger({ employees, requests, settings, canEdit, selfOnly, setPrint, reload }: any) {
  const [periods, setPeriods] = useState<LeavePeriod[]>([]);
  const [msg, setMsg] = useState("");
  const [edit, setEdit] = useState<any>(null);
  const [manualFor, setManualFor] = useState<string|null>(null); // emp.id+period_start
  const [manual, setManual] = useState<any>({ type:"annual", date:todayStr(), days:1, memo:"" });
  const [busy, setBusy] = useState(false);
  const selfId = selfOnly ? employees[0]?.id : null;
  // 본인 전용 화면은 넘겨받은 자료에 다른 직원이 섞여 있어도 본인 것만 쓴다.
  const visibleEmployees = selfOnly ? employees.filter((e: Employee) => e.id === selfId) : employees;
  const visibleRequests = selfOnly ? requests.filter((r: LeaveRequest) => r.employee_id === selfId) : requests;
  const load = useCallback(async () => {
    // 본인 전용 화면은 조회부터 본인 행만 가져온다 (서버 정책도 본인 행만 허용).
    let q = supabase.from("leave_periods").select("*").order("period_start");
    if (selfId) q = q.eq("employee_id", selfId);
    const { data, error } = await q;
    if (error) { setMsg("대장 초기 자료가 아직 없어요. Supabase SQL Editor에서 seed_leave.sql을 실행해주세요. (자동 계산으로 표시 중)"); setPeriods([]); }
    else setPeriods(((data||[]) as LeavePeriod[])
      .filter(p => !selfId || p.employee_id === selfId));
  }, [selfId]);
  useEffect(()=>{ load(); },[load]);
  const rows = useMemo(()=>ledgerRows(visibleEmployees, periods, visibleRequests),
    [visibleEmployees,periods,visibleRequests]);

  async function save() {
    const payload = { employee_id: edit.emp.id, period_start: edit.period_start, period_end: edit.period_end,
      generated: Number(edit.generated), used_before: Number(edit.used_before),
      history: edit.period.history || [], manual_override: true };
    const q = edit.period.id
      ? supabase.from("leave_periods").update(payload).eq("id", edit.period.id)
      : supabase.from("leave_periods").insert(payload);
    const { error } = await q;
    if (error) { setMsg(error.message); return; }
    // 최신 기간이면 직원 연차 값도 맞춰 남은 연차 표시와 일치시킨다 (이월 차감 반영한 실제 총 연차)
    const effective = Math.max(0, r2(payload.generated + Number(edit.carryIn||0)));
    await supabase.from("employees").update({ leave_generated: effective,
      leave_used_before: Math.min(payload.used_before + Number(edit.manualUsed||0), effective) }).eq("id", edit.emp.id);
    setEdit(null); setMsg("저장했어요"); load(); reload?.();
  }
  async function backToAuto(r:any) {
    if (!r.period.id) return;
    const { error } = await supabase.from("leave_periods")
      .update({ manual_override: false }).eq("id", r.period.id);
    setMsg(error ? error.message : "자동 계산으로 되돌렸어요"); load();
  }

  // 수동 추가/삭제: leave_periods.history(jsonb)에 manual 항목으로 저장 (새 테이블 불필요)
  async function persistHistory(r:any, history:any[], deltaUsed:number) {
    setBusy(true);
    try {
      let error:any = null;
      if (r.period.id) {
        ({ error } = await supabase.from("leave_periods").update({ history }).eq("id", r.period.id));
      } else {
        // 기간 행이 아직 없으면 자동 계산 기간으로 행을 만들어 저장
        if (!r.period_start || !r.period_end) { setMsg("입사일이 없어 연차 기간을 정할 수 없어요. 먼저 수정에서 기간을 넣어주세요."); return false; }
        ({ error } = await supabase.from("leave_periods").insert({
          employee_id: r.emp.id, period_start: r.period_start, period_end: r.period_end,
          generated: r.baseGenerated, used_before: Number(r.period.used_before||0),
          history, manual_override: false }));
      }
      if (error) { setMsg(error.message); return false; }
      // 직원 남은 연차 표시(다른 화면)에도 반영
      if (deltaUsed !== 0) {
        const next = Math.max(0, r2(Number(r.emp.leave_used_before||0) + deltaUsed));
        await supabase.from("employees").update({ leave_used_before: next }).eq("id", r.emp.id);
      }
      await load(); reload?.();
      return true;
    } finally { setBusy(false); }
  }
  async function addManual(r:any) {
    const days = Number(manual.days);
    if (!manual.date) { setMsg("날짜를 골라주세요."); return; }
    if (DEDUCT.has(manual.type) && !(days > 0)) { setMsg("일수를 적어주세요."); return; }
    // 같은 날짜 연차 중복 방지: 이미 그 날짜에 연차(승인 신청·수동 내역)가 있으면
    // 또 넣지 않는다. 오전반차+오후반차처럼 서로 다른 반차는 허용한다.
    const dup = (r.hist || []).find((h:any)=>h.date === manual.date
      && (h.type === manual.type || h.type === "annual" || manual.type === "annual"));
    if (dup) {
      setMsg(`${r.emp.name}님은 ${manual.date}에 이미 ${HIST_LABEL[dup.type] || dup.type} 내역이 있어요. 같은 날짜에는 연차를 또 넣을 수 없어요`);
      return;
    }
    const entry = { id: Math.random().toString(36).slice(2)+Date.now().toString(36),
      type: manual.type, date: manual.date, days: DEDUCT.has(manual.type) ? days : 0,
      memo: manual.memo?.trim() || undefined, manual: true };
    const history = [...(r.period.history||[]), entry];
    if (await persistHistory(r, history, DEDUCT.has(manual.type) ? days : 0)) {
      setMsg(`${r.emp.name} ${r.emp.position} ${HIST_LABEL[manual.type]} 수동으로 추가했어요`);
      setManual({ type:"annual", date:todayStr(), days:1, memo:"" });
      setManualFor(null);
    }
  }
  async function removeManual(r:any, entry:any) {
    if (!confirm(`${r.emp.name} ${r.emp.position} ${HIST_LABEL[entry.type]||entry.type} ${entry.date} 수동 내역을 지울까요?`)) return;
    const history = (r.period.history||[]).filter((h:any)=>h.id !== entry.id);
    const days = DEDUCT.has(entry.type) ? Number(entry.days ?? defaultDays(entry.type)) : 0;
    if (await persistHistory(r, history, -days)) setMsg("수동 내역을 지웠어요");
  }

  // 본인 것만 보는 화면이면 자기 내역을 바로 펼쳐서 보여준다.
  const [openId, setOpenId] = useState<string|null>(selfOnly ? (employees[0]?.id ?? null) : null);
  // 직원별로 묶고, 오늘 포함 기간(없으면 가장 최근 기간)을 대표로 보여준다
  const groups = useMemo(()=>{
    const today = todayStr(); const map = new Map<string, any[]>();
    for (const r of rows) { if (!map.has(r.emp.id)) map.set(r.emp.id, []); map.get(r.emp.id)!.push(r); }
    return [...map.values()].map(list=>{
      const cur = list.find(r=>r.period_start && r.period_start<=today && today<=r.period_end)
        || [...list].reverse().find(r=>r.period_start && r.period_start<=today) || list[0];
      return { emp: cur.emp, cur, others: list.filter(r=>r!==cur).reverse() };
    });
  },[rows]);
  const histChips = (r:any)=> r.hist.length ? r.hist.map((h:any,j:number)=>
    <span key={j} className={`ledger-chip${h.manual?" ledger-chip-manual":""}`}
      title={h.manual ? "수동 추가" : undefined}>
      {HIST_LABEL[h.type]||TYPE_LABEL[h.type]||h.type} {short(h.date)}
      {h.manual && DEDUCT.has(h.type) && Number(h.days ?? defaultDays(h.type)) !== defaultDays(h.type)
        ? ` ${h.days}일` : ""}
      {h.memo ? ` (${h.memo})` : ""}
      {h.manual && canEdit &&
        <button type="button" className="ledger-chip-del" aria-label="수동 내역 삭제"
          disabled={busy} onClick={()=>removeManual(r,h)}>×</button>}
    </span>)
    : <span className="muted">사용 내역 없음</span>;
  const manualKey = (r:any)=> r.emp.id + "|" + (r.period_start||"");
  const manualForm = (r:any)=> canEdit && (manualFor === manualKey(r)
    ? <div className="ledger-manual-form">
        <div className="ledger-hist-title">연차 수동 추가</div>
        <div className="grid2">
          <div><label>종류</label>
            <select value={manual.type} onChange={e=>setManual({...manual,type:e.target.value,
              days:defaultDays(e.target.value)})}>
              {MANUAL_TYPES.map(t=><option key={t} value={t}>{HIST_LABEL[t]}</option>)}
            </select></div>
          <div><label>날짜</label>
            <input type="date" value={manual.date}
              onChange={e=>setManual({...manual,date:e.target.value})} /></div>
          <div><label>일수{!DEDUCT.has(manual.type) && " (연차에서 안 빠져요)"}</label>
            <input type="number" step="0.125" min="0" value={manual.days}
              disabled={!DEDUCT.has(manual.type)}
              onChange={e=>setManual({...manual,days:e.target.value})} /></div>
          <div><label>메모 (선택)</label>
            <input value={manual.memo} placeholder="예: 작년 누락분"
              onChange={e=>setManual({...manual,memo:e.target.value})} /></div>
        </div>
        <div className="row">
          <button className="primary" disabled={busy} onClick={()=>addManual(r)}>추가하기</button>
          <button disabled={busy} onClick={()=>setManualFor(null)}>취소</button>
        </div>
      </div>
    : <div className="row ledger-person-actions">
        <button onClick={()=>{ setManualFor(manualKey(r));
          setManual({ type:"annual", date:todayStr(), days:1, memo:"" }); }}>+ 연차 수동 추가</button>
      </div>);
  const editBtns = (r:any)=> canEdit && <div className="row ledger-person-actions">
    <button onClick={()=>setEdit({...r, generated:r.baseGenerated,
      used_before:Number(r.period.used_before||0)})}>수정</button>
    {r.period.id && r.period.manual_override &&
      <button onClick={()=>backToAuto(r)}>자동 계산</button>}
  </div>;

  return <div className="card">
    <div className="row" style={{justifyContent:"space-between"}}>
      <h3>{selfOnly ? "내 연차대장" : "연차 휴가 관리대장"}</h3>
      <button onClick={()=>setPrint(<LeaveLedgerPrint employees={visibleEmployees} periods={periods}
        requests={visibleRequests} settings={settings} />)}>A4 가로 인쇄·PDF</button>
    </div>
    <p className="muted">{selfOnly
      ? "내 연차 잔여 개수와 언제 썼는지, 다음 기간에 몇 개 생성되는지 볼 수 있어요. 다른 직원 연차는 보이지 않아요."
      : "이름을 누르면 잔여 개수와 언제 썼는지, 다음 기간에 몇 개 생성되는지 펼쳐져요."}
      {" "}총 연차·기간은 입사일 기준 근로기준법으로 자동 계산돼요.
      인쇄 창에서 머리글/바닥글 체크를 해제해주세요.</p>
    {msg && <p className="err">{msg}</p>}
    <div className="ledger-list">{groups.map(({emp, cur:r, others})=>{
      const open = openId===emp.id;
      const diff = r.next ? r.next.generated - r.generated : 0;
      return <div key={emp.id} className="ledger-item">
        <button className="ledger-name-btn" onClick={()=>setOpenId(open?null:emp.id)}
          aria-expanded={open}>
          <span className="ledger-name-main">
            <b>{emp.name}</b> <span className="muted">{emp.position}</span>
            <span className="ledger-name-sub">발생 기간 {r.period_start||"-"} ~ {r.period_end||"-"}
              {r.carryIn<0 && <span className="ledger-carry"> · 마이너스 이월 {-r.carryIn}일 차감 반영</span>}
              {r.carryIn===0 && r.remain<0 && <span className="ledger-carry"> · 다음 기간 {-r.remain}일 차감 예정</span>}
            </span>
          </span>
          <span className={`ledger-remain-pill ${remainClass(r.remain)}`}>잔여 {r.remain}일</span>
          <span className="ledger-chevron">{open?"▲":"▼"}</span>
        </button>
        {open && <div className="ledger-detail">
          <div className="ledger-person-meta">
            <span>입사일 {emp.work_start_date||"-"}</span>
            {r.years!=="" && <span>근속 {r.years}</span>}
            {r.isAuto && <span className="duty-badge">자동 계산</span>}
          </div>
          <div className="ledger-person-period">
            발생 기간 {r.period_start||"-"} ~ <span className="ledger-end">{r.period_end||"-"}</span>
          </div>
          <div className="ledger-nums">
            <div className="ledger-num"><span>총 연차</span><b>{r.generated}</b></div>
            <div className="ledger-num"><span>사용</span><b>{r.used}</b></div>
            <div className={`ledger-num ledger-remain ${remainClass(r.remain)}`}><span>잔여</span><b>{r.remain}</b></div>
          </div>
          {r.carryIn<0 && <p className="ledger-carry">생성 {r.baseGenerated}개 − 지난 기간 마이너스 이월 {-r.carryIn}일 = 총 {r.generated}개</p>}
          {r.remain<0 && <p className="ledger-carry">잔여가 마이너스라 다음 기간 생성 개수에서 {-r.remain}일 차감돼요.</p>}
          <div className="ledger-hist-title">언제 썼는지</div>
          <div className="ledger-person-hist">{histChips(r)}</div>
          {r.next
            ? <div className="ledger-next">
                <b>다음 기간 생성 예정 {r.next.generated}개</b>
                {diff>0 && <span className="ledger-next-diff">올해보다 {diff}개 늘어요</span>}
                {diff<0 && <span className="ledger-next-diff">올해보다 {-diff}개 줄어요</span>}
                {r.next.carryIn<0 && <div className="ledger-carry">
                  기준 {r.next.baseGenerated}개 − 마이너스 이월 {-r.next.carryIn}일 차감</div>}
                <div className="muted">{r.next.period_start} ~ {r.next.period_end}
                  {r.next.years>0 && <> · {r.next.years+1}년차 기준</>}</div>
              </div>
            : <div className="ledger-next"><span className="muted">
                입사일이 없어 다음 기간 생성 개수를 계산할 수 없어요.</span></div>}
          {manualForm(r)}
          {editBtns(r)}
          {others.length>0 && <div className="ledger-prev">
            <div className="ledger-hist-title">이전 기간</div>
            {others.map((o:any,i:number)=><div key={i} className="ledger-prev-row">
              <div>{o.period_start} ~ {o.period_end} · 총 {o.generated} · 사용 {o.used} · <b>잔여 {o.remain}</b>
                {o.carryIn<0 && <span className="ledger-carry"> (생성 {o.baseGenerated} − 마이너스 이월 {-o.carryIn})</span>}
              </div>
              <div className="ledger-person-hist">{histChips(o)}</div>
              {manualForm(o)}
              {editBtns(o)}
            </div>)}
          </div>}
        </div>}
      </div>;
    })}</div>
    {edit && <div className="modal"><div>
      <h3>{edit.emp.name} <span className="muted" style={{fontSize:"inherit",fontWeight:400}}>{edit.emp.position}</span> 연차 기간 수정 (예외)</h3>
      <label>기간 시작</label>
      <input type="date" value={edit.period_start} onChange={e=>setEdit({...edit,period_start:e.target.value})} />
      <label>기간 종료</label>
      <input type="date" value={edit.period_end} onChange={e=>setEdit({...edit,period_end:e.target.value})} />
      <label>총 연차(생성 개수{edit.carryIn<0 ? ", 마이너스 이월 차감 전" : ""})</label>
      <input type="number" step="0.5" value={edit.generated} onChange={e=>setEdit({...edit,generated:e.target.value})} />
      <label>그전 사용일수</label>
      <input type="number" step="0.5" value={edit.used_before}
        onChange={e=>setEdit({...edit,used_before:e.target.value})} />
      <p className="muted">저장하면 자동 계산 대신 이 값이 우선해요. 되돌리려면 목록의 자동 계산 버튼을 누르세요.
        {edit.carryIn<0 && <> 지난 기간 마이너스 이월 {-edit.carryIn}일은 여기서 뺀 값에서 다시 차감돼요.</>}</p>
      <div className="row"><button className="primary" onClick={save}>저장</button>
        <button onClick={()=>setEdit(null)}>닫기</button></div>
    </div></div>}
  </div>;
}
