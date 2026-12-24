"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Employee, Settings, todayStr } from "@/lib/logic";

// 급여대장: 입력 칸 없이 본인 급여명세서만 본다. Lee·원장도 본인 것만 본다.
// 자료는 매달 받은 명세서로 SQL 입력하고, 서버 정책(payroll_months)도 본인 행만 연다.
export interface PayrollItem { label: string; amount: number | string; note?: string }
export interface SeveranceDetail {
  periodStart?: string; periodEnd?: string;
  employer?: string; employee?: string;
  conversionPeriodStart?: string; conversionPeriodEnd?: string;
  conversionEmployer?: string; conversionEmployee?: string;
  businessFee?: string; memberFee?: string;
}
export interface PayrollData {
  payItems: PayrollItem[];       // 지급 내역
  deductItems: PayrollItem[];    // 공제 내역
  severanceItems: PayrollItem[]; // 기타 퇴직금 내역 (적립 +, 중간정산·지급은 -)
  severanceDetail?: SeveranceDetail; // 퇴직금 부담금 상세내역 (개인 양식 계산방법의 연장근로수당 밑에 적는다)
  calculationItems?: PayrollItem[]; // 계산방법 (항목·산출식(note)·금액)
  payDate?: string;              // 지급일
  department?: string;           // 부서
  workDays?: string;             // 근로일수
  totalWorkHours?: string;       // 총근로시간수
  overtimeHours?: string;        // 연장근로시간수
  nightHours?: string;           // 야간근로시간수
  holidayHours?: string;         // 휴일근로시간수
  hourlyWage?: string;           // 통상시급(원)
  familyCount?: string;          // 가족수
  note?: string;                 // 비고
}
const MIGRATION_MSG =
  "급여대장 표가 아직 없어요. Supabase SQL Editor에서 급여대장-SQL만.sql을 실행해주세요.";
interface PayrollRow { employee_id: string; month: string; data: PayrollData; updated_at?: string }

const num = (v: any) => {
  const n = Number(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const sumItems = (items?: PayrollItem[]) =>
  (items || []).reduce((s, i) => s + num(i.amount), 0);
const normalize = (d: any): PayrollData => ({
  payItems: Array.isArray(d?.payItems) ? d.payItems : [],
  deductItems: Array.isArray(d?.deductItems) ? d.deductItems : [],
  severanceItems: Array.isArray(d?.severanceItems) ? d.severanceItems : [],
  severanceDetail: d?.severanceDetail && typeof d.severanceDetail === "object"
    ? d.severanceDetail : {},
  calculationItems: Array.isArray(d?.calculationItems) ? d.calculationItems : [],
  payDate: d?.payDate || "", department: d?.department || "",
  workDays: d?.workDays || "", totalWorkHours: d?.totalWorkHours || "",
  overtimeHours: d?.overtimeHours || "", nightHours: d?.nightHours || "",
  holidayHours: d?.holidayHours || "", hourlyWage: d?.hourlyWage || "",
  familyCount: d?.familyCount || "", note: d?.note || "",
});
const cleanCalculationItems = (items: PayrollItem[] = []) => items
  .map(i => ({ label: (i.label || "").trim(), amount: num(i.amount),
    ...(i.note?.trim() ? { note: i.note.trim() } : {}) }))
  .filter(i => i.label || i.note || i.amount !== 0);
const fmtNum = (v: any) => num(v).toLocaleString("ko-KR");
const fmtDotDate = (v?: string | null) => (v || "").replaceAll("-", ". ");
const fmtSlashDate = (v?: string | null) => (v || "").replaceAll("-", "/");
// 부담금합계에는 수수료까지 들어가지만, 퇴직금 누적에는 수수료를 빼고
// 사업주·가입자 부담금과 일시전환 부담금, 기타 내역(중간정산 등)만 쌓는다.
const severanceBurdenTotal = (d: any) => {
  const x = d?.severanceDetail || {};
  return num(x.employer) + num(x.employee) + num(x.conversionEmployer)
    + num(x.conversionEmployee) + num(x.businessFee) + num(x.memberFee);
};
const severanceAccumulation = (d: any) => {
  const x = d?.severanceDetail || {};
  return num(x.employer) + num(x.employee) + num(x.conversionEmployer)
    + num(x.conversionEmployee) + sumItems(d?.severanceItems);
};
const severanceDisplayItems = (d: any): PayrollItem[] => {
  const x = d?.severanceDetail || {};
  return [
    { label: "사업주부담금", amount: num(x.employer) },
    { label: "가입자부담금", amount: num(x.employee) },
    { label: "일시전환 사업주부담금", amount: num(x.conversionEmployer) },
    { label: "일시전환 가입자부담금", amount: num(x.conversionEmployee) },
    ...(d?.severanceItems || []),
  ].filter(i => num(i.amount) !== 0);
};
const monthPeriod = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  const last = new Date(y, mo, 0).getDate();
  return { start: `${m}-01`, end: `${m}-${String(last).padStart(2, "0")}` };
};
const monthLabel = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return `${y}년 ${mo}월`;
};

export default function Payroll({ me, settings, setPrint, priv }: {
  me: Employee; settings: Settings;
  setPrint: (node: any) => void; priv?: any;
}) {
  const [rows, setRows] = useState<PayrollRow[]>([]);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState(todayStr().slice(0, 7));

  useEffect(() => {
    (async () => {
      // 조회 자체를 본인 행으로 한정한다 (서버 정책과 이중 방어).
      const { data, error } = await supabase.from("payroll_months")
        .select("employee_id,month,data,updated_at")
        .eq("employee_id", me.id).order("month");
      setLoading(false);
      if (error) { setLoadError(MIGRATION_MSG); setRows([]); return; }
      setLoadError("");
      setRows(((data || []) as PayrollRow[]).filter(r => r.employee_id === me.id));
    })();
  }, [me.id]);

  const saved = rows.find(r => r.month === month) || null;
  const view = normalize(saved?.data);
  const severanceMonth = severanceAccumulation(view);

  // 퇴직금 누적: 선택한 달까지의 본인 부담금·기타 내역을 더한다.
  const severanceCumulative = useMemo(() => {
    let cumulative = 0;
    for (const r of rows) {
      if (r.month > month) break;
      cumulative += severanceAccumulation(normalize(r.data));
    }
    return cumulative;
  }, [rows, month]);

  const formNode = <PayrollPrint month={month} employee={me} data={view}
    centerName={settings.center_name} priv={priv || {}}
    severanceMonth={severanceMonth} severanceCumulative={severanceCumulative} />;

  return <div>
    <div className="card">
      <h3>급여대장</h3>
      <p className="muted">본인 급여명세서만 보여요.</p>
      <div className="row">
        <input type="month" style={{ width: 180 }} value={month} aria-label="급여 달"
          onChange={e => { if (e.target.value) setMonth(e.target.value); }} />
        {saved && <button onClick={() => setPrint(formNode)}>인쇄·PDF</button>}
      </div>
      {loadError && <p className="err">{loadError}</p>}
      {loading && <p className="muted">불러오는 중…</p>}
    </div>

    <div className="card">
      <h4 style={{ marginTop: 0 }}>
        <b>{me.name}</b> <span className="muted">{me.position}</span>
        {" · "}{monthLabel(month)} 급여
      </h4>
      {!saved && !loading && !loadError &&
        <p className="muted">이 달 급여명세서가 아직 없어요.</p>}
      {saved && <div className="scrollx payroll-preview">{formNode}</div>}
    </div>
  </div>;
}

// 개인 급여명세서 인쇄: 실제 양식 구조, 한 사람 것만, 흰 종이 A4 세로 한 장.
// 퇴직금 부담금 상세는 계산방법의 연장근로수당 바로 밑 줄에 적는다.
// 전 직원 가입자별 부담금 표는 만들지 않는다.
export function PayrollPrint({ month, employee, data, centerName, priv,
  severanceMonth, severanceCumulative }: any) {
  const d = normalize(data);
  const payTotal = sumItems(d.payItems);
  const deductTotal = sumItems(d.deductItems);
  const x = d.severanceDetail || {};
  const p = monthPeriod(month);
  const lines = Math.max(d.payItems.length, d.deductItems.length, 14);
  const detailFont = lines > 18 ? 10 : lines > 15 ? 11 : 12;
  const itemLines = (items: PayrollItem[]) => items.map((i, idx) =>
    <div className="payroll-form-line" key={idx}>
      <span>{i.label}</span>
      <span>{num(i.amount) !== 0 ? fmtNum(i.amount) : ""}</span>
    </div>);
  const calc = cleanCalculationItems(d.calculationItems);
  const extraSeverance = severanceDisplayItems(d)
    .filter(i => !i.label.includes("부담금"));
  // 퇴직금 부담금 상세내역은 별도 표 없이 계산방법의 연장근로수당 밑에 적는다.
  const severanceRows: PayrollItem[] = [
    { label: "퇴직금 부담금 상세내역",
      note: `부담금납입기간 ${fmtSlashDate(x.periodStart || p.start)} ~ ${fmtSlashDate(x.periodEnd || p.end)} · 부담금합계`,
      amount: severanceBurdenTotal(d) },
    { label: "사업주부담금", amount: num(x.employer) },
    ...(num(x.employee) !== 0
      ? [{ label: "가입자부담금", amount: num(x.employee) }] : []),
    ...(num(x.conversionEmployer) !== 0
      ? [{ label: "일시전환 사업주부담금",
          note: `일시전환부담금납입기간 ${x.conversionPeriodStart || x.conversionPeriodEnd
            ? `${fmtSlashDate(x.conversionPeriodStart)} ~ ${fmtSlashDate(x.conversionPeriodEnd)}` : "~"}`,
          amount: num(x.conversionEmployer) }] : []),
    ...(num(x.conversionEmployee) !== 0
      ? [{ label: "일시전환 가입자부담금", amount: num(x.conversionEmployee) }] : []),
    ...(num(x.businessFee) + num(x.memberFee) !== 0
      ? [{ label: "수수료",
          note: `사업자수수료 ${fmtNum(x.businessFee)} · 가입자수수료 ${fmtNum(x.memberFee)}`,
          amount: num(x.businessFee) + num(x.memberFee) }] : []),
    ...extraSeverance.map(i => ({ ...i, note: "기타 퇴직금 내역" })),
    { label: "이 달 퇴직금 적립", amount: severanceMonth },
    { label: "퇴직금 누적", amount: severanceCumulative },
  ];
  const overtimeIdx = calc.findIndex(i => i.label.trim() === "연장근로수당");
  const calcDisplay = overtimeIdx >= 0
    ? [...calc.slice(0, overtimeIdx + 1), ...severanceRows, ...calc.slice(overtimeIdx + 1)]
    : [...calc, ...severanceRows];
  const calcRows = Math.max(14, calcDisplay.length);
  return <div className="form-page payroll-page">
    <h1 className="payroll-form-title">{monthLabel(month)}분 급여명세서</h1>
    <div className="payroll-form-head">
      <span>어린이집명 : {centerName}</span><span />
      <span>입사일 : {fmtDotDate(employee?.work_start_date)}</span>
      <span>성명 : {employee?.name || ""}</span>
      <span>생년월일 : {fmtDotDate(priv?.birth_date)}</span>
      <span>지급일 : {fmtDotDate(d.payDate)}</span>
      <span>부서 : {d.department || ""}</span>
      <span>직위 : {employee?.position || ""}</span><span />
    </div>

    <table className="sheet payroll-form-detail" style={{ fontSize: detailFont }}>
      <colgroup><col style={{ width: "27%" }} /><col style={{ width: "23%" }} />
        <col style={{ width: "27%" }} /><col style={{ width: "23%" }} /></colgroup>
      <tbody>
        <tr><th colSpan={4} className="payroll-band">세 부 내 역</th></tr>
        <tr><th colSpan={2}>지 급</th><th colSpan={2}>공 제</th></tr>
        <tr><th>임 금 항 목</th><th>지 급 금 액</th>
          <th>공 제 항 목</th><th>공 제 금 액</th></tr>
        <tr className="payroll-detail-body">
          <td colSpan={2} className="payroll-detail-cell">{itemLines(d.payItems)}</td>
          <td colSpan={2} className="payroll-detail-cell">{itemLines(d.deductItems)}</td>
        </tr>
        <tr className="payroll-gray">
          <th>지 급 액 계</th><td className="payroll-amount">{fmtNum(payTotal)}</td>
          <th>공 제 액 계</th><td className="payroll-amount">{fmtNum(deductTotal)}</td>
        </tr>
        <tr>
          <td colSpan={2} className="payroll-blank" />
          <th className="payroll-gray">실 수 령 액</th>
          <td className="payroll-gray payroll-amount"><b>{fmtNum(payTotal - deductTotal)}</b></td>
        </tr>
      </tbody>
    </table>

    <div className="payroll-metrics">
      <span>• 근로일수 : {d.workDays ? `${d.workDays}일` : ""}</span>
      <span>• 연장근로시간수 : {d.overtimeHours || ""}</span>
      <span>• 휴일근로시간수 : {d.holidayHours || ""}</span>
      <span>• 총근로시간수 : {d.totalWorkHours || ""}</span>
      <span>• 야간근로시간수 : {d.nightHours || ""}</span>
      <span>• 통상시급(원) : {d.hourlyWage ? fmtNum(d.hourlyWage) : ""}</span>
      <span>• 가족수 : {d.familyCount || ""}</span>
    </div>

    <table className="sheet payroll-form-calc">
      <colgroup><col style={{ width: "24%" }} /><col style={{ width: "58%" }} />
        <col style={{ width: "18%" }} /></colgroup>
      <tbody>
        <tr><th colSpan={3} className="payroll-band">계 산 방 법</th></tr>
        <tr className="payroll-gray"><th>지급/공제항목</th>
          <th>산출식 또는 산출방법</th><th>금 액</th></tr>
        {Array.from({ length: calcRows }, (_, i) => {
          const item = calcDisplay[i];
          return <tr key={i}>
            <td>{item?.label || ""}</td>
            <td className="l">{item?.note || ""}</td>
            <td className="payroll-amount">
              {item && num(item.amount) !== 0 ? fmtNum(item.amount) : ""}</td>
          </tr>;
        })}
      </tbody>
    </table>

    <p className="payroll-form-foot">귀하의 노고에 감사드립니다.
      {d.note ? <span> · 비고: {d.note}</span> : null}</p>
  </div>;
}
