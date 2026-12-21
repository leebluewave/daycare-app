"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { DEDUCT, Employee, LeaveRequest, TYPE_LABEL, addDays, eachDate, sortEmployees, statutoryLeave, todayStr } from "@/lib/logic";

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
      const manualUsed = (p.history||[]).filter(h=>h.manual && DEDUCT.has(h.type))
        .reduce((s,h)=>s+Number(h.days ?? defaultDays(h.type)),0);
      const used = r2(Number(p.used_before||0) + appUsed + manualUsed);
      const remain = r2(generated - used);
      const hist = [...(p.history||[])];
      for (const r of approved) {
        const dates = r.type==="annual" ? eachDate(r.start_date, r.end_date) : [r.start_date];
        for (const d of dates) hist.push({ type: r.type, date: d });
      }
      hist.sort((a,b)=>a.date.localeCompare(b.date));
      const years = emp.work_start_date && period_start
        ? Math.max(1, Math.floor((new Date(period_start).getTime()-new Date(emp.work_start_date).getTime())/(365.25*864e5))+1) : "";
      // 다음 기간: 이번 기간 종료 다음날 기준 근속연수 자동 계산
      const next = emp.work_start_date && period_end
        ? statutoryLeave(emp.work_start_date, addDays(period_end, 1)) : null;
      rows.push({ emp, period:p, idx, period_start, period_end, generated, used, remain, hist, years, manualUsed,
        auto, isAuto: !!useAuto, next });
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
          <span key={j} className="ledger-chip">{HIST_LABEL[h.type]||TYPE_LABEL[h.type]||h.type} {short(h.date)}{h.memo?` (${h.memo})`:""}</span>)}</td>
      </tr>)}</tbody>
    </table>
    <p className="worklog-note">※ 총 연차는 근로기준법 근속연수 기준 자동 계산(관리자 예외 수정 가능). 사용 내역은 승인된 신청이 자동 반영됩니다.</p>
  </div>;
}

export default function LeaveLedger({ employees, requests, settings, canEdit, setPrint, reload }: any) {
  const [periods, setPeriods] = useState<LeavePeriod[]>([]);
  const [msg, setMsg] = useState("");
  const [edit, setEdit] = useState<any>(null);
  const [manualFor, setManualFor] = useState<string|null>(null); // emp.id+period_start
  const [manual, setManual] = useState<any>({ type:"annual", date:todayStr(), days:1, memo:"" });
  const [busy, setBusy] = useState(false);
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
      leave_used_before: Math.min(payload.used_before + Number(edit.manualUsed||0), payload.generated) }).eq("id", edit.emp.id);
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
          generated: r.generated, used_before: Number(r.period.used_before||0),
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
    const entry = { id: Math.random().toString(36).slice(2)+Date.now().toString(36),
      type: manual.type, date: manual.date, days: DEDUCT.has(manual.type) ? days : 0,
      memo: manual.memo?.trim() || undefined, manual: true };
    const history = [...(r.period.history||[]), entry];
    if (await persistHistory(r, history, DEDUCT.has(manual.type) ? days : 0)) {
      setMsg(`${r.emp.name} ${HIST_LABEL[manual.type]} 수동으로 추가했어요`);
      setManual({ type:"annual", date:todayStr(), days:1, memo:"" });
      setManualFor(null);
    }
  }
  async function removeManual(r:any, entry:any) {
    if (!confirm(`${r.emp.name} ${HIST_LABEL[entry.type]||entry.type} ${entry.date} 수동 내역을 지울까요?`)) return;
    const history = (r.period.history||[]).filter((h:any)=>h.id !== entry.id);
    const days = DEDUCT.has(entry.type) ? Number(entry.days ?? defaultDays(entry.type)) : 0;
    if (await persistHistory(r, history, -days)) setMsg("수동 내역을 지웠어요");
  }

  const [openId, setOpenId] = useState<string|null>(null);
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
    <button onClick={()=>setEdit({...r, used_before:Number(r.period.used_before||0)})}>수정</button>
    {r.period.id && r.period.manual_override &&
      <button onClick={()=>backToAuto(r)}>자동 계산</button>}
  </div>;

  return <div className="card">
    <div className="row" style={{justifyContent:"space-between"}}>
      <h3>연차 휴가 관리대장</h3>
      <button onClick={()=>setPrint(<LeaveLedgerPrint employees={employees} periods={periods}
        requests={requests} settings={settings} />)}>A4 가로 인쇄·PDF</button>
    </div>
    <p className="muted">이름을 누르면 잔여 개수와 언제 썼는지, 다음 기간에 몇 개 생성되는지 펼쳐져요. 총 연차·기간은 입사일 기준 근로기준법으로 자동 계산돼요.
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
            <span className="ledger-name-sub">발생 기간 {r.period_start||"-"} ~ {r.period_end||"-"}</span>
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
          <div className="ledger-hist-title">언제 썼는지</div>
          <div className="ledger-person-hist">{histChips(r)}</div>
          {r.next
            ? <div className="ledger-next">
                <b>다음 기간 생성 예정 {r.next.generated}개</b>
                {diff>0 && <span className="ledger-next-diff">올해보다 {diff}개 늘어요</span>}
                {diff<0 && <span className="ledger-next-diff">올해보다 {-diff}개 줄어요</span>}
                <div className="muted">{r.next.period_start} ~ {r.next.period_end}
                  {r.next.years>0 && <> · 근속 {r.next.years}년 기준</>}</div>
              </div>
            : <div className="ledger-next"><span className="muted">
                입사일이 없어 다음 기간 생성 개수를 계산할 수 없어요.</span></div>}
          {manualForm(r)}
          {editBtns(r)}
          {others.length>0 && <div className="ledger-prev">
            <div className="ledger-hist-title">이전 기간</div>
            {others.map((o:any,i:number)=><div key={i} className="ledger-prev-row">
              <div>{o.period_start} ~ {o.period_end} · 총 {o.generated} · 사용 {o.used} · <b>잔여 {o.remain}</b></div>
              <div className="ledger-person-hist">{histChips(o)}</div>
              {manualForm(o)}
              {editBtns(o)}
            </div>)}
          </div>}
        </div>}
      </div>;
    })}</div>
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
