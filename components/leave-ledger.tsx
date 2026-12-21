"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { DEDUCT, Employee, LeaveRequest, TYPE_LABEL, eachDate, sortEmployees, statutoryLeave, todayStr } from "@/lib/logic";

export interface LeavePeriod {
  id?: string; employee_id: string; period_start: string; period_end: string;
  generated: number; used_before: number; history: { type: string; date: string }[];
  manual_override?: boolean;
}
const HIST_LABEL: Record<string,string> = { annual:"연차", half:"반차", am_half:"오전반차", pm_half:"오후반차",
  hourly:"시간연차", family_event:"경조휴가" };
const r2 = (n:number)=>Math.round(n*100)/100;
const short = (d:string)=>d.slice(2).replaceAll("-",".");

export function ledgerRows(employees: Employee[], periods: LeavePeriod[], requests: LeaveRequest[]) {
  const rows: any[] = [];
  for (const emp of sortEmployees(employees)) {
    const mine = periods.filter(p=>p.employee_id===emp.id)
      .sort((a,b)=>a.period_start.localeCompare(b.period_start));
    const list: LeavePeriod[] = mine.length ? mine : [{
      employee_id: emp.id, period_start:"", period_end:"",
      generated: Number(emp.leave_generated||0), used_before: Number(emp.leave_used_before||0), history: [],
    }];
    list.forEach((p, idx) => {
      const auto = statutoryLeave(emp.work_start_date, p.period_start || todayStr());
      const useAuto = !p.manual_override && auto;
      const period_start = useAuto ? auto.period_start : (p.period_start || auto?.period_start || "");
      const period_end = useAuto ? auto.period_end : (p.period_end || auto?.period_end || "");
      const generated = useAuto ? auto.generated : Number(p.generated||0);
      const inPeriod = (d:string)=> !period_start || (d>=period_start && d<=period_end);
      const approved = requests.filter(r=>r.employee_id===emp.id && r.status==="approved"
        && (DEDUCT.has(r.type) || r.type==="family_event") && inPeriod(r.start_date));
      const appUsed = approved.filter(r=>DEDUCT.has(r.type)).reduce((s,r)=>s+Number(r.days||0),0);
      const used = r2(Number(p.used_before||0) + appUsed);
      const remain = r2(generated - used);
      const hist = [...(p.history||[])];
      for (const r of approved) {
        const dates = r.type==="annual" ? eachDate(r.start_date, r.end_date) : [r.start_date];
        for (const d of dates) hist.push({ type: r.type, date: d });
      }
      hist.sort((a,b)=>a.date.localeCompare(b.date));
      const years = emp.work_start_date && period_start
        ? Math.max(1, Math.floor((new Date(period_start).getTime()-new Date(emp.work_start_date).getTime())/(365.25*864e5))+1) : "";
      rows.push({ emp, period:p, idx, period_start, period_end, generated, used, remain, hist, years,
        auto, isAuto: !!useAuto });
    });
  }
  return rows;
}
const remainClass = (n:number)=> n<0 ? "remain-neg" : n<=3 ? "remain-low" : "remain-ok";

export function LeaveLedgerPrint({ employees, periods, requests, settings }: any) {
  const rows = ledgerRows(employees, periods, requests);
  return <div className="form-page ledger-print">
    <h2 className="form-title" style={{textAlign:"center"}}>{settings?.center_name || "충남경찰청어린이집"} 연차 휴가 관리대장</h2>
    <table className="sheet ledger-table">
      <thead><tr>
        <th>성명</th><th>입사일</th><th>근속</th><th>연차 발생 기간</th>
        <th>총 연차</th><th>사용</th><th>잔여</th><th>사용 내역</th>
      </tr></thead>
      <tbody>{rows.map((r,i)=><tr key={i}>
        <td>{r.emp.name}</td><td>{r.emp.work_start_date||""}</td><td>{r.years}</td>
        <td>{r.period_start} ~ <span className="ledger-end">{r.period_end}</span></td>
        <td>{r.generated}</td><td>{r.used}</td>
        <td className={remainClass(r.remain)}><b>{r.remain}</b></td>
        <td className="l ledger-hist">{r.hist.map((h:any,j:number)=>
          <span key={j} className="ledger-chip">{HIST_LABEL[h.type]||TYPE_LABEL[h.type]||h.type} {short(h.date)}</span>)}</td>
      </tr>)}</tbody>
    </table>
    <p className="worklog-note">※ 총 연차는 근로기준법 근속연수 기준 자동 계산(관리자 예외 수정 가능). 사용 내역은 승인된 신청이 자동 반영됩니다.</p>
  </div>;
}

export default function LeaveLedger({ employees, requests, settings, canEdit, setPrint, reload }: any) {
  const [periods, setPeriods] = useState<LeavePeriod[]>([]);
  const [msg, setMsg] = useState("");
  const [edit, setEdit] = useState<any>(null);
  const load = useCallback(async () => {
    const { data, error } = await supabase.from("leave_periods").select("*").order("period_start");
    if (error) { setMsg("대장 초기 자료가 아직 없어요. Supabase SQL Editor에서 seed_leave.sql을 실행해주세요. (자동 계산으로 표시 중)"); setPeriods([]); }
    else setPeriods((data||[]) as LeavePeriod[]);
  }, []);
  useEffect(()=>{ load(); },[load]);
  const rows = useMemo(()=>ledgerRows(employees, periods, requests),[employees,periods,requests]);

  async function save() {
    const payload = { employee_id: edit.emp.id, period_start: edit.period_start, period_end: edit.period_end,
      generated: Number(edit.generated), used_before: Number(edit.used_before),
      history: edit.period.history || [], manual_override: true };
    const q = edit.period.id
      ? supabase.from("leave_periods").update(payload).eq("id", edit.period.id)
      : supabase.from("leave_periods").insert(payload);
    const { error } = await q;
    if (error) { setMsg(error.message); return; }
    // 최신 기간이면 직원 연차 값도 맞춰 남은 연차 표시와 일치시킨다
    await supabase.from("employees").update({ leave_generated: payload.generated,
      leave_used_before: Math.min(payload.used_before, payload.generated) }).eq("id", edit.emp.id);
    setEdit(null); setMsg("저장했어요"); load(); reload?.();
  }
  async function backToAuto(r:any) {
    if (!r.period.id) return;
    const { error } = await supabase.from("leave_periods")
      .update({ manual_override: false }).eq("id", r.period.id);
    setMsg(error ? error.message : "자동 계산으로 되돌렸어요"); load();
  }

  return <div className="card">
    <div className="row" style={{justifyContent:"space-between"}}>
      <h3>연차 휴가 관리대장</h3>
      <button onClick={()=>setPrint(<LeaveLedgerPrint employees={employees} periods={periods}
        requests={requests} settings={settings} />)}>A4 가로 인쇄·PDF</button>
    </div>
    <p className="muted">총 연차·기간은 입사일 기준 근로기준법으로 자동 계산돼요. 승인된 연차·반차·시간연차·경조휴가는 사용 내역에 자동 반영됩니다.
      인쇄 창에서 머리글/바닥글 체크를 해제해주세요.</p>
    {msg && <p className="err">{msg}</p>}
    <div className="scrollx ledger-table-wrap"><table className="sheet ledger-table">
      <thead><tr><th>성명</th><th>입사일</th><th>근속</th><th>연차 발생 기간</th>
        <th>총 연차</th><th>사용</th><th>잔여</th><th>사용 내역</th>{canEdit && <th>수정</th>}</tr></thead>
      <tbody>{rows.map((r,i)=><tr key={i}>
        <td><b>{r.emp.name}</b><div className="muted">{r.emp.position}</div></td>
        <td>{r.emp.work_start_date||"-"}</td><td>{r.years}</td>
        <td>{r.period_start}<br/>~ <span className="ledger-end">{r.period_end}</span>
          {r.isAuto && <div className="muted">자동 계산</div>}</td>
        <td>{r.generated}</td><td>{r.used}</td>
        <td className={remainClass(r.remain)}><b>{r.remain}</b></td>
        <td className="l ledger-hist">{r.hist.length ? r.hist.map((h:any,j:number)=>
          <span key={j} className="ledger-chip">{HIST_LABEL[h.type]||TYPE_LABEL[h.type]||h.type} {short(h.date)}</span>) : "-"}</td>
        {canEdit && <td><button onClick={()=>setEdit({...r, used_before:Number(r.period.used_before||0)})}>수정</button>
          {r.period.id && r.period.manual_override &&
            <button onClick={()=>backToAuto(r)}>자동 계산</button>}</td>}
      </tr>)}</tbody>
    </table></div>
    {/* 폰 세로: 가로 표 대신 직원별 카드 (넓은 화면·인쇄는 위 표 유지) */}
    <div className="ledger-cards">{rows.map((r,i)=>
      <div key={i} className="ledger-person">
        <div className="ledger-person-head">
          <b className="ledger-person-name">{r.emp.name}</b>
          <span className="muted">{r.emp.position}</span>
          {r.isAuto && <span className="duty-badge">자동 계산</span>}
        </div>
        <div className="ledger-person-meta">
          <span>입사일 {r.emp.work_start_date||"-"}</span>
          {r.years!=="" && <span>근속 {r.years}</span>}
        </div>
        <div className="ledger-person-period">
          발생 기간 {r.period_start||"-"} ~ <span className="ledger-end">{r.period_end||"-"}</span>
        </div>
        <div className="ledger-nums">
          <div className="ledger-num"><span>총 연차</span><b>{r.generated}</b></div>
          <div className="ledger-num"><span>사용</span><b>{r.used}</b></div>
          <div className={`ledger-num ledger-remain ${remainClass(r.remain)}`}><span>잔여</span><b>{r.remain}</b></div>
        </div>
        <div className="ledger-person-hist">
          {r.hist.length ? r.hist.map((h:any,j:number)=>
            <span key={j} className="ledger-chip">{HIST_LABEL[h.type]||TYPE_LABEL[h.type]||h.type} {short(h.date)}</span>)
            : <span className="muted">사용 내역 없음</span>}
        </div>
        {canEdit && <div className="row ledger-person-actions">
          <button onClick={()=>setEdit({...r, used_before:Number(r.period.used_before||0)})}>수정</button>
          {r.period.id && r.period.manual_override &&
            <button onClick={()=>backToAuto(r)}>자동 계산</button>}
        </div>}
      </div>)}
    </div>
    {edit && <div className="modal"><div>
      <h3>{edit.emp.name} 연차 기간 수정 (예외)</h3>
      <label>기간 시작</label>
      <input type="date" value={edit.period_start} onChange={e=>setEdit({...edit,period_start:e.target.value})} />
      <label>기간 종료</label>
      <input type="date" value={edit.period_end} onChange={e=>setEdit({...edit,period_end:e.target.value})} />
      <label>총 연차(생성 개수)</label>
      <input type="number" step="0.5" value={edit.generated} onChange={e=>setEdit({...edit,generated:e.target.value})} />
      <label>그전 사용일수</label>
      <input type="number" step="0.5" value={edit.used_before}
        onChange={e=>setEdit({...edit,used_before:e.target.value})} />
      <p className="muted">저장하면 자동 계산 대신 이 값이 우선해요. 되돌리려면 목록의 자동 계산 버튼을 누르세요.</p>
      <div className="row"><button className="primary" onClick={save}>저장</button>
        <button onClick={()=>setEdit(null)}>닫기</button></div>
    </div></div>}
  </div>;
}
