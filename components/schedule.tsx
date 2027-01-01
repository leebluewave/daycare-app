"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { addDays, mondayOf, todayStr } from "@/lib/logic";

export const SCHED_ROWS = ["07:30","09:00-18:00","08:30","09:00-18:00","08:30","09:00-18:00",
  "08:30","09:00-18:00","09:00-18:00","10:30-19:30","10:30-19:30","10:30-19:30"];
const FIXED_HOLIDAYS: Record<string,string> = { "01-01":"신정","03-01":"삼일절","05-05":"어린이날",
  "06-06":"현충일","08-15":"광복절","10-03":"개천절","10-09":"한글날","12-25":"성탄절" };
const WD = ["월","화","수","목","금"];

// 2026년 12월 초기 자료 (Lee가 준 양식 그대로). "/" = 사선(해당 없음)
const DEC_WEEKS: { monday: string; rows: string[][]; note: string }[] = [
 { monday:"2026-11-30", note:"- 30일(월)~4일(금) 김나영 실습, 30일(월) 이지영 연차, 3일(목) 편은영 연차", rows:[
  ["김정희","김정희","김정희","전다빈","전다빈"],["심효경","심효경","심효경","",""],
  ["남정인","이문숙","남정인","이문숙","남정인"],["이문숙","남정인","이문숙","남정인","이문숙"],
  ["김예진","김예진","김예진","김예진","김예진"],["/","/","/","/","/"],
  ["전다빈","","전다빈","김정희","김정희"],["","전다빈","","심효경","심효경"],
  ["/","이지영(겨울)","이지영(겨울)","이지영(겨울)","이지영(겨울)"],
  ["차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)"],
  ["이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)"],
  ["편은영(가을)","편은영(가을)","편은영(가을)","/","편은영(가을)"]]},
 { monday:"2026-12-07", note:"-7(월)~9(수) 김나영 실습, 7일(월) 김정희 연차, 10일(목)~11일(금) 이순복, 전다빈 연차\n11일(금) 윤상희 연차\n-연차 및 오전 당직 겹칠 시 연차 선생님반 우선 지원", rows:[
  ["전다빈","전다빈","전다빈","김정희","김정희"],["","","","심효경","심효경"],
  ["이문숙","남정인","이문숙","남정인","이문숙"],["남정인","이문숙","남정인","이문숙","남정인"],
  ["김예진","김예진","김예진","김나영","김예진"],["/","/","/","김예진","김나영"],
  ["심효경","김정희","심효경","",""],["/","심효경","김정희","",""],
  ["이지영(겨울)","/","/","이지영(겨울)","이지영(겨울)"],
  ["차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)"],
  ["이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)"],
  ["편은영(가을)","편은영(가을)","편은영(가을)","편은영(가을)","편은영(가을)"]]},
 { monday:"2026-12-14", note:"-14일(월) 이지영 실습, 16일(수) 이지영 실습 15일(화) 김예진, 차갑희 연차\n-16일(수) 이효숙연차 17일(목) 편은영 오전반차, 18일(금) 남정인 연차", rows:[
  ["심효경","심효경","심효경","심효경","심효경"],["김정희","김정희","김정희","김정희","김정희"],
  ["남정인","이문숙","남정인","이문숙","이문숙"],["이문숙","남정인","이문숙","남정인","/"],
  ["김나영","김나영","김나영","김예진","김나영"],["김예진","/","김예진","김나영","김예진"],
  ["","전다빈","","전다빈",""],["전다빈","","전다빈","","전다빈"],
  ["/","이지영(겨울)","/","이지영(겨울)","이지영(겨울)"],
  ["차갑희(봄)","/","차갑희(봄)","차갑희(봄)","차갑희(봄)"],
  ["이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)"],
  ["편은영(가을)","편은영(가을)","편은영(가을)","편은영(가을) 오전반차","편은영(가을)"]]},
 { monday:"2026-12-21", note:"- 22일(화) 박근수 연차, 23일(수) 전다빈 연차, 24일(목) 이지영 실습\n- 연차 및 오전 당직 겹칠 시 연차 선생님반 우선 지원", rows:[
  ["남정희","남정희","남정희","남정희",""],["이문숙","이문숙","이문숙","이문숙",""],
  ["김예진","김나영","김예진","김나영",""],["김나영","김예진","김나영","김예진",""],
  ["전다빈","","/","/",""],["","전다빈","","전다빈",""],
  ["김정희","심효경","김정희","심효경",""],["심효경","김정희","심효경","김정희",""],
  ["이지영(겨울)","이지영(겨울)","이지영(겨울)","/",""],
  ["차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)",""],
  ["이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)",""],
  ["편은영(가을)","편은영(가을)","편은영(가을)","편은영(가을)",""]]},
 { monday:"2026-12-28", note:"- 28일(월)~31일(목) 심효경 연차, 30일(수)~31일(목) 차갑희 연차, 31일(목) 김나영연차\n- 연차 및 오전 당직 겹칠 시 연차 선생님반 우선 지원", rows:[
  ["김나영","김나영","김나영","이문숙",""],["김예진","김예진","김예진","남정인",""],
  ["이문숙","남정인","이문숙","김예진",""],["남정인","이문숙","남정인","",""],
  ["","전다빈","","전다빈",""],["전다빈","","전다빈","",""],
  ["김정희","김정희","김정희","김정희",""],["/","/","/","/",""],
  ["이지영(겨울)","이지영(겨울)","이지영(겨울)","이지영(겨울)",""],
  ["차갑희(봄)","차갑희(봄)","/","/",""],
  ["이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)",""],
  ["편은영(가을)","편은영(가을)","편은영(가을)","편은영(가을)",""]]},
];

// 2027년 1월 자료 (Lee가 준 양식 그대로)
const JAN_WEEKS: { monday: string; rows: string[][]; note: string }[] = [
 { monday:"2027-01-04", note:"- 4일(월) 이순복, 편은영 연차 5일(화) 이문숙 연차, 김정희 오후반차, 6일(수) 전다빈 연차\n6일(수)~8일(금) 김예진 연차, 8일(금) 김정희, 차갑희 연차", rows:[
  ["김정희","김정희 오후반차","김정희","김정희","이문숙"],["심효경","심효경","심효경","심효경","남정인"],
  ["남정인","남정인","남정인","이문숙","심효경"],["이문숙","/","이문숙","남정인","/"],
  ["김예진","김나영","김나영","김나영","김나영"],["김나영","김예진","/","/","/"],
  ["","전다빈","","전다빈",""],["전다빈","","/","","전다빈"],
  ["이지영(겨울)","이지영(겨울)","이지영(겨울)","이지영(겨울)","이지영(겨울)"],
  ["차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)","/"],
  ["/","이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)"],
  ["/","편은영(가을)","편은영(가을)","편은영(가을)","편은영(가을)"]]},
 { monday:"2027-01-11", note:"-11일(월)~12일(화) 김나영 연차, 13일(수)~15일(금) 김나영 실습, 13일(수) 이문숙 연차\n-연차 및 오전 당직 겹칠 시 연차 선생님반 우선 지원", rows:[
  ["이문숙","이문숙","김정희","이문숙","이문숙"],["남정인","남정인","심효경","남정인","남정인"],
  ["김예진","김예진","김예진","김예진","김예진"],["/","/","/","/","/"],
  ["전다빈","","전다빈","","전다빈"],["","전다빈","","전다빈",""],
  ["심효경","김정희","남정인","김정희","심효경"],["김정희","심효경","/","심효경","김정희"],
  ["이지영(겨울)","이지영(겨울)","이지영(겨울)","이지영(겨울)","이지영(겨울)"],
  ["차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)"],
  ["이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)"],
  ["편은영(가을)","편은영(가을)","편은영(가을)","편은영(가을)","편은영(가을)"]]},
 { monday:"2027-01-18", note:"-20일(수) 남정인 오후 반차, 21일(목) 편은영 오전반차, 21일(목)~22일(금) 김나영 실습\n-22일(금) 이문숙, 전다빈, 이효숙 연차", rows:[
  ["김예진","김예진","김예진","김예진","김예진"],["김나영","김나영","김나영","/","/"],
  ["남정인","이문숙","남정인오후반차","이문숙","남정인"],["이문숙","남정인","이문숙","남정인","/"],
  ["","전다빈","","전다빈",""],["전다빈","","전다빈","","/"],
  ["김정희","심효경","김정희","심효경","김정희"],["심효경","김정희","심효경","김정희","심효경"],
  ["이지영(겨울)","이지영(겨울)","이지영(겨울)","이지영(겨울)","이지영(겨울)"],
  ["차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)"],
  ["이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)"],
  ["편은영(가을)","편은영(가을)","편은영(가을)","편은영(가을) 오전반차","편은영(가을)"]]},
 { monday:"2027-01-25", note:"- 25일(월)~26일(화) 김정희 연차, 김나영 실습, 27일(수) 이문숙 연차,\n- 29일(금) 심효경, 이순복 연차, 남정인 오후반차", rows:[
  ["전다빈","전다빈","전다빈","전다빈","전다빈"],["","","","",""],
  ["이문숙","남정인","남정인","남정인","이문숙"],["남정인","이문숙","/","이문숙","남정인오후반차"],
  ["김예진","김예진","김나영","김예진","김나영"],["/","/","김예진","김나영","김예진"],
  ["심효경","심효경","심효경","김정희","김정희"],["/","/","김정희","심효경","/"],
  ["이지영(겨울)","이지영(겨울)","이지영(겨울)","이지영(겨울)","이지영(겨울)"],
  ["차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)","차갑희(봄)"],
  ["이순복(여름)","이순복(여름)","이순복(여름)","이순복(여름)","/"],
  ["편은영(가을)","편은영(가을)","편은영(가을)","편은영(가을)","편은영(가을)"]]},
];
const DEC_FOOTER = {
  dutyMorning: "남정인, 김나영, 김정희, 이문숙, 김예진, 전다빈, 심효경",
  dutySaturday: "남정인, 김나영, 김정희, 이문숙, 김예진, 전다빈, 심효경",
  footerNote: "※ 교직원의 당직 순서는 원의 사정에 따라 변경 될 수 있습니다.\n※ 토요일 당직은 교사 대 아동비율로 배치됩니다.",
};

type SchedData = { cells: Record<string,string>; notes: Record<string,string>;
  holidays: Record<string,string>; dutyMorning: string; dutySaturday: string; footerNote: string };

function seedData(month: string): SchedData {
  const data: SchedData = { cells:{}, notes:{}, holidays:{}, ...DEC_FOOTER };
  const seedWeeks = month === "2026-12" ? DEC_WEEKS : month === "2027-01" ? JAN_WEEKS : [];
  if (seedWeeks.length) {
    for (const w of seedWeeks) {
      data.notes[w.monday] = w.note;
      w.rows.forEach((row, r) => row.forEach((v, c) => {
        if (v) data.cells[`${addDays(w.monday, c)}|${r}`] = v;
      }));
    }
    data.holidays = { "2026-12-25": "성탄절", "2027-01-01": "신정" };
  }
  return data;
}
export function weeksOfMonth(month: string): string[] {
  // 운영일지와 같은 기준: 목요일이 든 달의 주로 센다.
  // 예) 2026-12-28 주는 목요일이 12/31이라 12월 5주이고, 2027년 1월 근무표에는 넣지 않는다.
  const weeks: string[] = [];
  for (let w = mondayOf(`${month}-01`); ; w = addDays(w, 7)) {
    const thuMonth = addDays(w, 3).slice(0, 7);
    if (thuMonth > month) break;
    if (thuMonth === month) weeks.push(w);
  }
  return weeks;
}
const fmtDate = (d: string) => `${Number(d.slice(5,7))}/${Number(d.slice(8,10))}`;
const holidayOf = (data: SchedData, d: string) =>
  d in data.holidays ? data.holidays[d] : (FIXED_HOLIDAYS[d.slice(5)] || "");

function WeekTable({ month, monday, idx, data, editable, onCell, onNote, print }: any) {
  const days = Array.from({ length: 5 }, (_, i) => addDays(monday, i));
  const today = todayStr();
  const holidays = days.map((d: string) => holidayOf(data, d));
  return <table className={`sheet sched-table${print ? " sched-print" : ""}`}>
    <thead>
      <tr><th colSpan={6} className="sched-week-title">{Number(month.slice(5,7))}월 {idx+1}주</th></tr>
      <tr><th className="sched-corner"></th>
        {days.map((d: string, i: number) => <th key={d}
          className={`${holidays[i] ? "sched-holiday-date" : ""}${!print && d === today ? " sched-today" : ""}`}>
          {fmtDate(d)}({WD[i]}){!print && d === today ? " 오늘" : ""}</th>)}
      </tr>
    </thead>
    <tbody>
      {SCHED_ROWS.map((label, r) => <tr key={r}>
        <th className="sched-row-label">{label}</th>
        {days.map((d: string, c: number) => {
          if (holidays[c]) {
            if (r > 0) return null;
            return <td key={d} rowSpan={SCHED_ROWS.length} className="sched-holiday"
              onClick={editable ? () => onCell(d, r) : undefined}>{holidays[c]}</td>;
          }
          const v = data.cells[`${d}|${r}`] || "";
          // 인쇄에서는 같은 이름이 이어지면 양식처럼 병합
          if (print && v && v !== "/" && c > 0 && !holidays[c-1] &&
              data.cells[`${days[c-1]}|${r}`] === v) return null;
          let span = 1;
          if (print && v && v !== "/")
            while (c + span < 5 && !holidays[c+span] &&
                   data.cells[`${days[c+span]}|${r}`] === v) span++;
          return <td key={d} colSpan={span}
            className={`${v === "/" ? "sched-diag" : ""}${!print && d === today ? " sched-today-col" : ""}${editable ? " sched-editable" : ""}`}
            onClick={editable ? () => onCell(d, r) : undefined}>{v === "/" ? "" : v}</td>;
        })}
      </tr>)}
      <tr><th className="sched-note-label">비고</th>
        <td colSpan={5} className={`sched-note${editable ? " sched-editable" : ""}`}
          onClick={editable ? () => onNote(monday) : undefined}>
          {(data.notes[monday] || "").split("\n").map((line: string, i: number) =>
            <div key={i}>{line || " "}</div>)}
        </td></tr>
    </tbody>
  </table>;
}

function FooterBox({ data, editable, onEdit }: any) {
  return <div className="sched-footer">
    <div className="sched-footer-duty">
      <div>오전 당직순서 : {data.dutyMorning}</div>
      <div>토요일 당직순서 : {data.dutySaturday}</div>
    </div>
    <table className="sheet sched-footer-note"><tbody><tr>
      <th>비 고</th>
      <td className="l">{data.footerNote.split("\n").map((l: string, i: number) => <div key={i}>{l}</div>)}</td>
    </tr></tbody></table>
    {editable && <button onClick={onEdit}>당직순서·하단 비고 수정</button>}
    <div className="sched-logo">
      <img src="/logo.png" alt="경찰 문장" />
      <span><small>중부권생태공동체 위탁 운영</small><br /><b>충남경찰청 어린이집</b></span>
      <img src="/sprout-logo.png" alt="벼싹 로고" className="sched-logo-sprout" />
    </div>
  </div>;
}

export function SchedulePrint({ month, data }: any) {
  const weeks = weeksOfMonth(month);
  const col = (list: string[], start: number) => <div className="sched-print-col">
    <h2 className="sched-print-title">교사 근무시간 안내</h2>
    {list.map((w, i) =>
      <WeekTable key={w} month={month} monday={w} idx={start + i} data={data} print />)}
    <FooterBox data={data} />
  </div>;
  return <>
    {/* 첫 장: 원래 양식처럼 1~2주 / 3~4주 2열, 열마다 당직순서·비고·로고 */}
    <div className="form-page sched-print-page">
      <div className="sched-print-grid">
        {col(weeks.slice(0, 2), 0)}
        {weeks.length > 2 && col(weeks.slice(2, 4), 2)}
      </div>
    </div>
    {/* 두 번째 장: 5주부터, 당직순서·비고·로고와 함께 */}
    {weeks.length > 4 && <div className="form-page sched-print-page sched-print-page2">
      <div className="sched-print-grid">
        {col(weeks.slice(4, 6), 4)}
        {weeks.length > 6 && col(weeks.slice(6), 6)}
      </div>
    </div>}
  </>;
}

export default function Schedule({ canEdit, setPrint }: any) {
  const [month, setMonth] = useState(todayStr().slice(0,7));
  const [data, setData] = useState<SchedData>(() => seedData(todayStr().slice(0,7)));
  const [msg, setMsg] = useState("");
  const [edit, setEdit] = useState<any>(null); // {kind:'cell'|'note'|'footer', ...}

  async function load(m = month) {
    const { data: row, error } = await supabase.from("schedule_months")
      .select("data").eq("month", m).maybeSingle();
    if (error) { setData(seedData(m));
      setMsg("저장 표가 아직 없어요. Supabase SQL Editor에서 migration.sql을 다시 실행하면 수정·저장이 돼요. 지금은 초기 자료를 보여줍니다.");
      return; }
    // 저장된 달 자료가 있어도 12월 초기 자료(이름·비고)는 빈 칸에 채워 인쇄에 나오게 병합
    const seed = seedData(m);
    setData(row?.data ? { ...seed, ...row.data,
      cells: { ...seed.cells, ...(row.data.cells || {}) },
      notes: { ...seed.notes, ...(row.data.notes || {}) },
      holidays: { ...seed.holidays, ...(row.data.holidays || {}) } } : seed);
    setMsg("");
  }
  useEffect(() => { load(month); /* eslint-disable-next-line */ }, [month]);

  async function save(next = data) {
    const { error } = await supabase.from("schedule_months")
      .upsert({ month, data: next, updated_at: new Date().toISOString() });
    setMsg(error
      ? "저장하지 못했어요. Supabase SQL Editor에서 migration.sql을 다시 실행해주세요."
      : "저장했어요");
    return !error;
  }
  const shiftMonth = (n: number) => {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(d.toISOString().slice(0,7));
  };

  return <div>
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <button onClick={() => shiftMonth(-1)}>← 지난 달</button>
        <b style={{ fontSize: 18 }}>{month.slice(0,4)}년 {Number(month.slice(5,7))}월 교사 근무시간 안내</b>
        <button onClick={() => shiftMonth(1)}>다음 달 →</button>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <input type="month" style={{ width: 170 }} value={month}
          onChange={e => e.target.value && setMonth(e.target.value)} />
        {month !== todayStr().slice(0,7) &&
          <button onClick={() => setMonth(todayStr().slice(0,7))}>이번 달로</button>}
        {canEdit && <button className="primary" onClick={() => save()}>저장</button>}
        <button onClick={() => setPrint(<SchedulePrint month={month} data={data} />)}>A4 인쇄·PDF</button>
      </div>
      <p className="muted">인쇄 창에서 머리글/바닥글 체크를 해제해주세요.</p>
      <p className="muted">모든 교사가 볼 수 있는 한 달 근무표예요. 오늘 날짜 칸은 표시돼 있어요.
        {canEdit ? " 칸을 누르면 이름·사선·공휴일을 고칠 수 있어요." : ""}</p>
      {msg && <p className="muted">{msg}</p>}
    </div>

    {weeksOfMonth(month).map((w, i) => <div className="card sched-card" key={w}>
      <WeekTable month={month} monday={w} idx={i} data={data} editable={canEdit}
        onCell={(d: string, r: number) => setEdit({ kind: "cell", date: d, row: r,
          value: data.cells[`${d}|${r}`] === "/" ? "" : (data.cells[`${d}|${r}`] || ""),
          diag: data.cells[`${d}|${r}`] === "/",
          holiday: holidayOf(data, d) })}
        onNote={(monday: string) => setEdit({ kind: "note", monday,
          value: data.notes[monday] || "" })} />
    </div>)}
    <div className="card"><FooterBox data={data} editable={canEdit}
      onEdit={() => setEdit({ kind: "footer", ...data })} /></div>

    {edit && <div className="modal"><div>
      {edit.kind === "cell" && <>
        <h3>{edit.date} ({WD[(new Date(edit.date + "T00:00:00Z").getUTCDay() + 6) % 7]}) {SCHED_ROWS[edit.row]}</h3>
        <label>교사 이름 (반명 포함 가능)</label>
        <input value={edit.value} disabled={edit.diag || !!edit.holiday}
          onChange={e => setEdit({ ...edit, value: e.target.value })} />
        <label style={{ display: "flex", gap: 6 }}>
          <input type="checkbox" style={{ width: "auto" }} checked={edit.diag}
            disabled={!!edit.holiday}
            onChange={e => setEdit({ ...edit, diag: e.target.checked })} />
          사선 (해당 없음)</label>
        <label>공휴일 이름 (적으면 그날 전체가 공휴일 칸이 돼요. 비우면 해제)</label>
        <input value={edit.holiday} placeholder="예: 성탄절"
          onChange={e => setEdit({ ...edit, holiday: e.target.value })} />
        <div className="row">
          <button className="primary" onClick={async () => {
            const next = structuredClone(data);
            const key = `${edit.date}|${edit.row}`;
            if (edit.diag) next.cells[key] = "/";
            else if (edit.value.trim()) next.cells[key] = edit.value.trim();
            else delete next.cells[key];
            next.holidays[edit.date] = edit.holiday.trim();
            setData(next); setEdit(null); await save(next);
          }}>저장</button>
          <button onClick={() => setEdit(null)}>닫기</button>
        </div>
      </>}
      {edit.kind === "note" && <>
        <h3>주차 비고</h3>
        <textarea rows={4} value={edit.value}
          onChange={e => setEdit({ ...edit, value: e.target.value })} />
        <div className="row">
          <button className="primary" onClick={async () => {
            const next = structuredClone(data);
            next.notes[edit.monday] = edit.value;
            setData(next); setEdit(null); await save(next);
          }}>저장</button>
          <button onClick={() => setEdit(null)}>닫기</button>
        </div>
      </>}
      {edit.kind === "footer" && <>
        <h3>당직순서·하단 비고</h3>
        <label>오전 당직순서</label>
        <input value={edit.dutyMorning} onChange={e => setEdit({ ...edit, dutyMorning: e.target.value })} />
        <label>토요일 당직순서</label>
        <input value={edit.dutySaturday} onChange={e => setEdit({ ...edit, dutySaturday: e.target.value })} />
        <label>하단 비고</label>
        <textarea rows={3} value={edit.footerNote}
          onChange={e => setEdit({ ...edit, footerNote: e.target.value })} />
        <div className="row">
          <button className="primary" onClick={async () => {
            const next = { ...data, dutyMorning: edit.dutyMorning,
              dutySaturday: edit.dutySaturday, footerNote: edit.footerNote };
            setData(next); setEdit(null); await save(next);
          }}>저장</button>
          <button onClick={() => setEdit(null)}>닫기</button>
        </div>
      </>}
    </div></div>}
  </div>;
}
