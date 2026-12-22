"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Employee, todayStr, weekday } from "@/lib/logic";
import { Stamp } from "@/components/print";

// 초과근무 계획 및 내역서 (Lee가 준 양식 그대로)
// 한 날짜가 계획/내역 두 줄: 계획 줄은 인정시간 칸이 사선, 내역 줄은 계획 칸이 사선.
// 일자·요일·출근시간·실적(인정)시간·검토(사무원)·확인(원장)·비고는 두 줄 병합.
export interface OvertimeEntry {
  clockIn?: string;        // 출근시간
  planStart?: string;      // 계획 시간~
  planEnd?: string;        // 계획 ~시간
  planContent?: string;    // 계획 줄 근무내용
  recogStart?: string;     // 인정시간 시간~
  recogEnd?: string;       // 인정시간 ~시간
  content?: string;        // 내역 줄 근무내용
  actualHours?: string;    // 실적(인정)시간 (비우면 인정시간으로 자동 계산)
  reviewed?: boolean;      // 검토(사무원) 도장
  confirmed?: boolean;     // 확인(원장) 도장
  note?: string;           // 비고
}
export type OvertimeData = { entries: Record<string, OvertimeEntry> };

const EMPTY: OvertimeData = { entries: {} };
const MIGRATION_MSG =
  "초과근무 저장 표가 아직 없어요. Supabase SQL Editor에서 migration.sql을 다시 실행하면 작성·저장이 돼요. 지금은 빈 양식만 보여줍니다.";

export function daysOfMonth(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return Array.from({ length: last }, (_, i) =>
    `${month}-${String(i + 1).padStart(2, "0")}`);
}
// 시간외는 30분 단위 (Lee 확인): 30분 미만은 절사한다. 예) 1시간 20분 → 1시간, 1시간 40분 → 1.5시간
export const floorHalfHour = (hours: number) => Math.floor(hours * 2) / 2;
function hoursBetween(start?: string, end?: string): number | null {
  if (!start || !end) return null;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  if ([sh, sm, eh, em].some(Number.isNaN)) return null;
  let mins = eh * 60 + em - (sh * 60 + sm);
  if (mins < 0) mins += 24 * 60; // 자정 넘김
  return Math.floor(mins / 30) / 2;
}
export function actualHoursOf(e?: OvertimeEntry): number | null {
  if (!e) return null;
  if (e.actualHours !== undefined && e.actualHours !== "" && e.actualHours !== null) {
    const v = Number(e.actualHours);
    return Number.isNaN(v) ? null : floorHalfHour(v);
  }
  return hoursBetween(e.recogStart, e.recogEnd);
}
const fmtHours = (v: number | null) =>
  v === null ? "" : String(Math.round(v * 100) / 100);
export function totalActualHours(data: OvertimeData): number {
  return Math.round(Object.values(data.entries || {})
    .reduce((s, e) => s + (actualHoursOf(e) || 0), 0) * 100) / 100;
}
const hasContent = (e?: OvertimeEntry) => !!e && Object.values(e)
  .some(v => v !== undefined && v !== "" && v !== false && v !== null);
const positionLabel = (emp?: Employee | null) =>
  !emp ? "" : emp.position === "보육교사" ? "교사" : emp.position;

// 시간외는 30분 단위라 분은 00분/30분만 고를 수 있게 한다 (Lee 요청).
// 이미 저장된 값이 00/30분이 아니면 30분 미만 절사 규칙대로 내려서 맞춘다. 예) 18:20 → 18:00, 18:50 → 18:30
export function snapTime(t?: string): string {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return "";
  return `${String(h).padStart(2, "0")}:${m >= 30 ? "30" : "00"}`;
}
const TIME_FIELDS = ["clockIn", "planStart", "planEnd", "recogStart", "recogEnd"] as const;
function snapEntryTimes<T extends OvertimeEntry>(entry: T): T {
  const next = { ...entry };
  for (const k of TIME_FIELDS) if (next[k]) next[k] = snapTime(next[k]);
  return next;
}
// 도장은 완전 끝났을 때 찍는 것 (Lee 동의): 내용이 바뀌면 검토·확인 도장을 자동으로 지운다.
// 시간 절사(00/30분)·실적시간 절사처럼 저장할 때 맞춰지는 값은 바뀐 것으로 치지 않는다.
const CONTENT_FIELDS = ["clockIn", "planStart", "planEnd", "planContent",
  "recogStart", "recogEnd", "content", "actualHours", "note"] as const;
function normalizeOvertimeEntry(entry: OvertimeEntry): OvertimeEntry {
  const next = snapEntryTimes({ ...entry });
  if (next.actualHours !== undefined && next.actualHours !== "") {
    const v = Number(next.actualHours);
    if (!Number.isNaN(v)) next.actualHours = String(floorHalfHour(v));
  }
  return next;
}
export function overtimeContentChanged(before?: OvertimeEntry, after?: OvertimeEntry): boolean {
  if (!before || !after) return false;
  const a = normalizeOvertimeEntry(before);
  const b = normalizeOvertimeEntry(after);
  return CONTENT_FIELDS.some(k => String(a[k] ?? "") !== String(b[k] ?? ""));
}
const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
// 시 선택 + 분 선택(00/30만). 시간을 비우려면 시에서 '없음'을 고른다.
function TimeField({ value, disabled, onChange }: {
  value?: string; disabled?: boolean; onChange: (v: string) => void;
}) {
  const snapped = snapTime(value);
  const hour = snapped ? snapped.slice(0, 2) : "";
  const minute = snapped ? snapped.slice(3, 5) : "00";
  const selStyle = { flex: 1, width: "auto" } as const;
  return <div className="row" style={{ flexWrap: "nowrap" }}>
    <select style={selStyle} value={hour} disabled={disabled} aria-label="시"
      onChange={e => onChange(e.target.value ? `${e.target.value}:${minute}` : "")}>
      <option value="">없음</option>
      {HOURS.map(h => <option key={h} value={h}>{h}시</option>)}
    </select>
    <span>:</span>
    <select style={selStyle} value={minute} disabled={disabled || !hour} aria-label="분"
      onChange={e => hour && onChange(`${hour}:${e.target.value}`)}>
      <option value="00">00분</option>
      <option value="30">30분</option>
    </select>
  </div>;
}

// 인쇄 양식은 한 장에 날짜 25개씩 (Lee 요청): 쓴 날짜를 먼저 채우고 나머지는 빈 줄로 25개까지.
// 쓴 날짜가 25개를 넘으면 다음 장으로 넘기고, 순번은 이어서 매긴다 (예: 26번부터 둘째 장).
// 총 인정시간은 마지막 장에만 적는다.
export const OVERTIME_PRINT_SLOTS = 25;
// 근무내용이 길면 잘리지 않게 두 줄로 접는다. 길수록 글씨를 조금 줄여 칸 안에 들어가게 한다.
function WrapText({ text, note }: { text?: string; note?: boolean }) {
  const value = text || "";
  const cls = ["overtime-wrap", note ? "overtime-wrap-note" : "",
    value.length > 16 ? "overtime-wrap-long" : ""].filter(Boolean).join(" ");
  return <span className={cls}>{value}</span>;
}
export function OvertimePrint({ month, employee, data, reviewer, approver, onReviewToggle }: any) {
  const [y, m] = month.split("-").map(Number);
  const entries: Record<string, OvertimeEntry> = data?.entries || {};
  const usedDates = Object.keys(entries).filter(d => hasContent(entries[d])).sort();
  const pageCount = Math.max(1, Math.ceil(usedDates.length / OVERTIME_PRINT_SLOTS));
  const pages = Array.from({ length: pageCount }, (_, page) =>
    Array.from({ length: OVERTIME_PRINT_SLOTS },
      (_, i) => usedDates[page * OVERTIME_PRINT_SLOTS + i] ?? null));
  return <>
    <style>{`@media print { @page { size: A4 portrait; margin: 0; } }`}</style>
    {pages.map((slots, page) => <div key={page} className="form-page overtime-print">
      <h1 className="overtime-title">
        {y}년 {m}월　초과근무 계획 및 내역서 [{positionLabel(employee)} {employee?.name || ""}]
      </h1>
      <table className="sheet overtime-table">
        <colgroup>
          <col style={{ width: "4%" }} /><col style={{ width: "4.4%" }} />
          <col style={{ width: "5.8%" }} /><col style={{ width: "4.8%" }} />
          <col style={{ width: "6.4%" }} />
          <col style={{ width: "7.2%" }} /><col style={{ width: "7.2%" }} />
          <col style={{ width: "7.2%" }} /><col style={{ width: "7.2%" }} />
          <col style={{ width: "19.7%" }} /><col style={{ width: "6%" }} />
          <col style={{ width: "7%" }} /><col style={{ width: "7%" }} />
          <col style={{ width: "6.7%" }} />
        </colgroup>
        <thead>
          <tr>
            <th rowSpan={2}>순번</th>
            <th rowSpan={2}>구분</th><th rowSpan={2}>일자</th><th rowSpan={2}>요일</th>
            <th rowSpan={2}>출근<br />시간</th>
            <th colSpan={2}>계획</th><th colSpan={2}>인정시간</th>
            <th rowSpan={2}>근무내용</th>
            <th rowSpan={2} className="overtime-head-small">실적<br />(인정)<br />시간</th>
            <th rowSpan={2}>검토<br /><span className="overtime-head-sub">(사무원)</span></th>
            <th rowSpan={2}>확인<br /><span className="overtime-head-sub">(원장)</span></th>
            <th rowSpan={2}>비고</th>
          </tr>
          <tr><th>시간</th><th>시간</th><th>시간</th><th>시간</th></tr>
        </thead>
        <tbody>
          {slots.flatMap((d, i) => {
            const seq = page * OVERTIME_PRINT_SLOTS + i + 1;
            const e = (d && entries[d]) || {};
            const key = d || `blank-${seq}`;
            return [
              <tr key={`${key}-plan`}>
                <td rowSpan={2}>{seq}</td>
                <th className="overtime-kind">계획</th>
                <td rowSpan={2}>{d ? Number(d.slice(8)) : ""}</td>
                <td rowSpan={2}>{d ? weekday(d) : ""}</td>
                <td rowSpan={2}>{e.clockIn || ""}</td>
                <td>{e.planStart || ""}</td><td>{e.planEnd || ""}</td>
                <td className="overtime-diag"></td><td className="overtime-diag"></td>
                <td className="l overtime-content"><WrapText text={e.planContent} /></td>
                <td rowSpan={2}>{fmtHours(actualHoursOf(e))}</td>
                <td rowSpan={2} className="overtime-stamp-cell"
                  style={onReviewToggle && d ? { cursor: "pointer" } : undefined}
                  title={onReviewToggle && d ? "눌러서 검토 도장 찍기/지우기" : undefined}
                  onClick={onReviewToggle && d ? () => onReviewToggle(d) : undefined}>
                  {e.reviewed && reviewer
                    ? <span className="overtime-stamp"><Stamp emp={reviewer} small /></span> : ""}</td>
                <td rowSpan={2} className="overtime-stamp-cell">
                  {e.confirmed && approver
                    ? <span className="overtime-stamp"><Stamp emp={approver} small /></span> : ""}</td>
                <td rowSpan={2} className="l overtime-content"><WrapText text={e.note} note /></td>
              </tr>,
              <tr key={`${key}-actual`}>
                <th className="overtime-kind">내역</th>
                <td className="overtime-diag"></td><td className="overtime-diag"></td>
                <td>{e.recogStart || ""}</td><td>{e.recogEnd || ""}</td>
                <td className="l overtime-content"><WrapText text={e.content} /></td>
              </tr>,
            ];
          })}
          {page === pages.length - 1 && <tr className="overtime-total-row">
            <td colSpan={10} className="overtime-total-label">총 인정시간</td>
            <td colSpan={2} className="overtime-total-value">{fmtHours(totalActualHours({ entries }))}</td>
            <td colSpan={2}></td>
          </tr>}
        </tbody>
      </table>
    </div>)}
  </>;
}

export default function Overtime({ me, employees, canProxy, isFinalApprover,
  reviewer, approver, setPrint }: any) {
  const [month, setMonth] = useState(todayStr().slice(0, 7));
  const [employeeId, setEmployeeId] = useState(me.id);
  const [data, setData] = useState<OvertimeData>(EMPTY);
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<any>(null);
  const [showPreview, setShowPreview] = useState(false); // 양식 미리보기는 접어둔다 (Lee 요청)

  // 초과근무 탭에서는 각자 로그인한 사람 것만 뜨고, 지정 관리자(이효숙)만 전체를 본다.
  // 작성·수정은 본인과 지정 관리자만, 검토 도장은 지정 관리자(Lee),
  // 확인 도장은 최종 결재자(원장)가 찍고, 급할 때는 Lee가 대리로 찍을 수 있다 (도장은 원장 도장).
  const canViewAll = canProxy;
  const employee: Employee = employees.find((e: Employee) => e.id === employeeId) || me;
  const editable = employee.id === me.id || canProxy;
  const total = useMemo(() => totalActualHours(data), [data]);
  const entryDates = Object.keys(data.entries || {})
    .filter(d => hasContent(data.entries[d])).sort();

  async function load(m = month, empId = employeeId) {
    setLoading(true);
    const { data: row, error } = await supabase.from("overtime_months")
      .select("data").eq("employee_id", empId).eq("month", m).maybeSingle();
    if (error) { setData(EMPTY); setMsg(MIGRATION_MSG); }
    else {
      setData(row?.data?.entries ? row.data : EMPTY);
      setMsg("");
    }
    setLoading(false);
  }
  useEffect(() => { load(month, employeeId); /* eslint-disable-next-line */ }, [month, employeeId]);

  async function save(next: OvertimeData, okMsg = "저장했어요") {
    const { error } = await supabase.from("overtime_months").upsert(
      { employee_id: employee.id, month, data: next, updated_at: new Date().toISOString() },
      { onConflict: "employee_id,month" });
    if (error) { setMsg(`저장하지 못했어요. ${MIGRATION_MSG}`); return false; }
    setData(next); setMsg(okMsg);
    return true;
  }
  // 검토(Lee 도장)는 캡스와 대조하면서 줄마다 하나씩 클릭해 찍는다
  async function toggleReviewed(date: string) {
    if (!canProxy) return;
    const entry = data.entries[date];
    if (!hasContent(entry)) {
      setMsg("내역이 적힌 줄만 검토 도장을 찍을 수 있어요");
      return;
    }
    if (entry.confirmed && entry.reviewed) {
      setMsg("원장 확인이 끝난 줄은 검토 도장을 지울 수 없어요");
      return;
    }
    const next: OvertimeData = { entries: { ...data.entries,
      [date]: { ...entry, reviewed: !entry.reviewed } } };
    await save(next, entry.reviewed
      ? `${date} 검토 도장을 지웠어요` : `${date} 검토 도장을 찍었어요`);
  }
  const shiftMonth = (n: number) => {
    const [y, m] = month.split("-").map(Number);
    setMonth(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7));
  };
  function openEdit(date: string) {
    setEdit({ date, ...snapEntryTimes(data.entries[date] || {}) });
  }
  async function saveEdit() {
    const { date, ...entry } = edit;
    // 원장이 다른 직원 것을 확인만 하는 경우: 확인 도장만 서버 함수로 바꾼다
    if (!editable && isFinalApprover) {
      const { error } = await supabase.rpc("set_overtime_confirmed", {
        p_employee_id: employee.id, p_month: month, p_date: date,
        p_confirmed: !!entry.confirmed });
      if (error) { setMsg(`확인 도장을 저장하지 못했어요. ${MIGRATION_MSG}`); return; }
      setEdit(null); setMsg("확인 도장을 저장했어요"); load();
      return;
    }
    const next: OvertimeData = { entries: { ...data.entries } };
    // 시간·실적시간은 30분 단위로 절사해 저장
    const clean: OvertimeEntry = normalizeOvertimeEntry({ ...entry });
    // 도장 찍힌 줄의 내용을 수정하면 검토·확인 도장이 자동으로 지워진다 (Lee 동의).
    // 같은 저장에서 도장을 다시 체크해도 지워지니, 다 끝난 뒤에 다시 찍어야 한다.
    const before = data.entries[date];
    const stampsCleared = !!(before?.reviewed || before?.confirmed)
      && overtimeContentChanged(before, clean);
    if (stampsCleared) { clean.reviewed = false; clean.confirmed = false; }
    if (hasContent(clean)) next.entries[date] = clean;
    else delete next.entries[date];
    const okMsg = stampsCleared
      ? "저장했어요. 내용이 바뀌어서 검토·확인 도장이 지워졌어요"
      : "저장했어요";
    if (await save(next, okMsg)) setEdit(null);
  }
  async function deleteEdit() {
    const stamped = edit.reviewed || edit.confirmed;
    if (!confirm(`${edit.date} 초과근무 내역을 지울까요?${stamped
      ? " 검토·확인 도장이 찍힌 줄이라 도장도 함께 지워져요." : ""}`)) return;
    const next: OvertimeData = { entries: { ...data.entries } };
    delete next.entries[edit.date];
    if (await save(next)) setEdit(null);
  }
  const set = (k: string, v: any) => setEdit({ ...edit, [k]: v });
  // 계획시간을 입력하면 인정시간에 그대로 복사 (Lee 요청). 인정시간만 따로 고치는 것도 가능.
  const setPlan = (k: "planStart" | "planEnd", v: string) =>
    setEdit({ ...edit, [k]: v, [k === "planStart" ? "recogStart" : "recogEnd"]: v });
  // 계획 근무내용을 입력하면 내역 근무내용에 그대로 복사 (Lee 요청). 내역만 따로 고치는 것도 가능.
  const setPlanContent = (v: string) =>
    setEdit({ ...edit, planContent: v, content: v });
  const timeRange = (a?: string, b?: string) =>
    a || b ? `${a || ""}~${b || ""}` : "-";
  // 수정창에서 내용이 원래와 달라졌으면 도장 체크를 풀어 보여준다 (저장하면 실제로 지워짐)
  const editOriginal = edit ? data.entries[edit.date] : undefined;
  const editContentChanged = !!(edit && editOriginal
    && overtimeContentChanged(editOriginal, edit));
  const editHadStamp = !!(editOriginal?.reviewed || editOriginal?.confirmed);

  return <div>
    <div className="card">
      <h3 style={{ marginTop: 0 }}>초과근무 계획 및 내역서</h3>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <button onClick={() => shiftMonth(-1)}>← 지난 달</button>
        <b style={{ fontSize: 17 }}>{month.slice(0, 4)}년 {Number(month.slice(5, 7))}월</b>
        <button onClick={() => shiftMonth(1)}>다음 달 →</button>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <input type="month" style={{ width: 170 }} value={month}
          onChange={e => e.target.value && setMonth(e.target.value)} />
        {month !== todayStr().slice(0, 7) &&
          <button onClick={() => setMonth(todayStr().slice(0, 7))}>이번 달로</button>}
        {canViewAll && <select style={{ width: 210 }} value={employee.id}
          onChange={e => setEmployeeId(e.target.value)}>
          {employees.map((e: Employee) =>
            <option key={e.id} value={e.id}>{e.name} {e.position}{e.id === me.id ? " (나)" : ""}</option>)}
        </select>}
        <button onClick={() => setPrint(
          <OvertimePrint month={month} employee={employee} data={data}
            reviewer={reviewer} approver={approver} />)}>A4 인쇄·PDF</button>
      </div>
      <p className="muted">
        <b>{employee.name}</b> {employee.position} · 총 인정시간 <b>{fmtHours(total)}시간</b>
        {employee.id !== me.id && editable ? " · 대신 작성 중이에요" : ""}
      </p>
      <p className="muted">인쇄 창에서 머리글/바닥글 체크를 해제해주세요.</p>
      {msg && <p className="muted">{msg}</p>}
      {editable && <button className="primary" onClick={() => {
        const today = todayStr();
        openEdit(today.startsWith(month) ? today : `${month}-01`);
      }}>+ 초과근무 추가</button>}
    </div>

    <div className="card">
      {loading ? <p className="muted">불러오는 중…</p>
        : entryDates.length === 0
          ? <p className="muted">이 달 초과근무 내역이 없어요.
              {editable ? " ‘+ 초과근무 추가’를 눌러 날짜별로 적어주세요." : ""}</p>
          : entryDates.map(d => {
            const e = data.entries[d];
            return <div key={d} className="overtime-entry">
              <button className="overtime-entry-open" onClick={() => openEdit(d)}>
                <span className="overtime-entry-date">
                  <b>{Number(d.slice(8))}일 ({weekday(d)})</b>
                  {e.clockIn && <span className="muted"> 출근 {e.clockIn}</span>}
                </span>
                <span className="overtime-entry-main">
                  계획 {timeRange(e.planStart, e.planEnd)}
                  {" · "}인정 {timeRange(e.recogStart, e.recogEnd)}
                  {actualHoursOf(e) !== null && <> · 실적 <b>{fmtHours(actualHoursOf(e))}시간</b></>}
                  {(e.content || e.planContent) &&
                    <span className="muted"> · {e.content || e.planContent}</span>}
                </span>
                <span className="overtime-entry-badges">
                  {e.reviewed && <span className="chip c-present">검토</span>}
                  {e.confirmed && <span className="chip c-annual">확인</span>}
                </span>
              </button>
              {canProxy && <button
                className={e.reviewed ? "overtime-review-btn sel" : "overtime-review-btn"}
                disabled={!!(e.reviewed && e.confirmed)}
                title="캡스와 대조한 줄만 눌러서 검토 도장을 찍어요"
                onClick={() => toggleReviewed(d)}>
                {e.reviewed ? "검토 완료" : "검토 도장"}</button>}
            </div>;
          })}
    </div>

    <div className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h4 style={{ margin: 0 }}>양식 미리보기</h4>
        <button onClick={() => setShowPreview(!showPreview)}>
          {showPreview ? "접기" : "펼치기"}</button>
      </div>
      {showPreview && <>
        <p className="muted">{canProxy
          ? "캡스와 대조하면서 줄마다 검토 칸을 누르면 검토 도장이 찍혀요. 다시 누르면 지워져요."
          : "인쇄 양식 그대로예요. 검토는 지정 관리자, 확인은 원장님이 해요."}</p>
        <div className="scrollx overtime-preview">
          <OvertimePrint month={month} employee={employee} data={data}
            reviewer={reviewer} approver={approver}
            onReviewToggle={canProxy ? toggleReviewed : undefined} />
        </div>
      </>}
    </div>

    {edit && <div className="modal"><div>
      <h3>{employee.name}님 초과근무 {edit.date} ({weekday(edit.date)})</h3>
      <label>날짜</label>
      <input type="date" value={edit.date} min={`${month}-01`}
        max={daysOfMonth(month).slice(-1)[0]} disabled={!editable}
        onChange={e => e.target.value && setEdit(
          { date: e.target.value, ...snapEntryTimes(data.entries[e.target.value] || {}) })} />
      <label>출근시간</label>
      <TimeField value={edit.clockIn} disabled={!editable}
        onChange={v => set("clockIn", v)} />
      <div className="grid2">
        <div><label>계획 시작 시간</label>
          <TimeField value={edit.planStart} disabled={!editable}
            onChange={v => setPlan("planStart", v)} /></div>
        <div><label>계획 종료 시간</label>
          <TimeField value={edit.planEnd} disabled={!editable}
            onChange={v => setPlan("planEnd", v)} /></div>
      </div>
      <label>계획 근무내용</label>
      <input value={edit.planContent || ""} disabled={!editable}
        onChange={e => setPlanContent(e.target.value)} />
      <div className="grid2">
        <div><label>인정 시작 시간</label>
          <TimeField value={edit.recogStart} disabled={!editable}
            onChange={v => set("recogStart", v)} /></div>
        <div><label>인정 종료 시간</label>
          <TimeField value={edit.recogEnd} disabled={!editable}
            onChange={v => set("recogEnd", v)} /></div>
      </div>
      <p className="muted">시간은 30분 단위라 분은 00분/30분만 고를 수 있어요.
        계획시간·계획 근무내용을 입력하면 인정시간·내역 근무내용에 그대로 복사돼요.
        다르면 인정시간·내역 근무내용만 따로 고쳐주세요.</p>
      <label>내역 근무내용</label>
      <input value={edit.content || ""} disabled={!editable}
        onChange={e => set("content", e.target.value)} />
      <div className="grid2">
        <div><label>실적(인정)시간 (시간)</label>
          <input type="number" step="0.5" min="0" value={edit.actualHours ?? ""}
            disabled={!editable}
            placeholder={fmtHours(hoursBetween(edit.recogStart, edit.recogEnd)) || "자동 계산"}
            onChange={e => set("actualHours", e.target.value)} />
          <p className="muted">비우면 인정시간을 30분 단위로 끊어 자동 계산해요 (30분 미만 절사)</p></div>
        <div><label>비고</label>
          <input value={edit.note || ""} disabled={!editable}
            onChange={e => set("note", e.target.value)} /></div>
      </div>
      {editHadStamp && <p className="muted">{editContentChanged
        ? "내용이 바뀌어서 저장하면 검토·확인 도장이 자동으로 지워져요. 다 끝난 뒤에 다시 찍어주세요."
        : "도장이 찍힌 줄이에요. 내용을 수정해 저장하면 검토·확인 도장이 자동으로 지워져요."}</p>}
      <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input type="checkbox" style={{ width: "auto" }}
          checked={!!edit.reviewed && !editContentChanged}
          disabled={!canProxy || editContentChanged}
          onChange={e => set("reviewed", e.target.checked)} />
        검토 (사무원 도장){canProxy ? "" : " — 지정 관리자만 찍을 수 있어요"}</label>
      <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input type="checkbox" style={{ width: "auto" }}
          checked={!!edit.confirmed && !editContentChanged}
          disabled={!(isFinalApprover || canProxy) || editContentChanged}
          onChange={e => set("confirmed", e.target.checked)} />
        확인 (원장 도장){(isFinalApprover || canProxy) ? "" : " — 최종 결재자 또는 대리 관리자만 찍을 수 있어요"}</label>
      <div className="row" style={{ marginTop: 12 }}>
        {(editable || isFinalApprover) &&
          <button className="primary" onClick={saveEdit}>저장</button>}
        {editable && data.entries[edit.date] &&
          <button onClick={deleteEdit}>이 날짜 지우기</button>}
        <button onClick={() => setEdit(null)}>닫기</button>
      </div>
    </div></div>}
  </div>;
}
