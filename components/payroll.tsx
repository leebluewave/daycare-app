"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Employee, Settings, todayStr, won } from "@/lib/logic";

// 급여대장: 본인 급여만 본다. 전 직원 대장은 지정 관리자(Lee)와
// 최종 결재자(원장)만 보고, 입력·수정은 Lee만 한다.
// 직원·설정 관리/승인관리 등 다른 권한이 있어도 남의 급여는 열리지 않는다.
// 서버 정책(payroll_months)도 같은 기준으로 막는다.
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
  severanceDetail?: SeveranceDetail; // 가입자별 부담금 상세내역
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
interface PayrollRow { employee_id: string; month: string; data: PayrollData; updated_at?: string }

const EMPTY: PayrollData = { payItems: [], deductItems: [], severanceItems: [],
  calculationItems: [], payDate: "", department: "", note: "" };
// 실제 급여명세서 양식의 항목 이름만 깔아둔다. 금액은 비어 있고 이름 변경·삭제·추가 가능.
const TEMPLATE: PayrollData = {
  payItems: ["기본급", "관리업무수당", "연구수당", "자격수당", "가계지원비",
    "환경개선수당", "연장근로수당", "연차수당", "연장근로수당정산",
    "명절/스승의날수당", "미지급금", "휴일근로수당", "근로자의날수당", "시간외정산"]
    .map(label => ({ label, amount: "" })),
  deductItems: ["국민연금", "건강보험", "장기요양보험료", "고용보험",
    "건강보험휴직정산", "장기요양휴직정산", "건강보험수시정산",
    "소득세", "지방소득세", "농특세"]
    .map(label => ({ label, amount: "" })),
  severanceItems: [],
  severanceDetail: { periodStart: "", periodEnd: "", employer: "", employee: "0",
    conversionPeriodStart: "", conversionPeriodEnd: "", conversionEmployer: "0",
    conversionEmployee: "0", businessFee: "0", memberFee: "0" },
  calculationItems: [
    { label: "기본급", amount: "", note: "보육교직원 인건비 지급기준" },
    { label: "연장근로수당", amount: "", note: "통상시급 × 연장근로시간 × 1.5" },
  ],
  payDate: "", department: "", workDays: "", totalWorkHours: "",
  overtimeHours: "", nightHours: "", holidayHours: "", hourlyWage: "",
  familyCount: "", note: "",
};
const MIGRATION_MSG =
  "급여대장 표가 아직 없어요. Supabase SQL Editor에서 급여대장-SQL만.sql을 실행하면 입력·조회가 돼요.";

const num = (v: any) => {
  const n = Number(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const sumItems = (items?: PayrollItem[]) =>
  (items || []).reduce((s, i) => s + num(i.amount), 0);
const cleanItems = (items: PayrollItem[]) => items
  .map(i => ({ label: (i.label || "").trim() || "기타", amount: num(i.amount),
    ...(i.note?.trim() ? { note: i.note.trim() } : {}) }))
  .filter(i => i.amount !== 0 || i.label !== "기타");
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

export default function Payroll({ me, employees, settings, canProxy, isFinalApprover, setPrint, privates = [] }: {
  me: Employee; employees: Employee[]; settings: Settings;
  canProxy: boolean; isFinalApprover: boolean; setPrint: (node: any) => void;
  privates?: any[];
}) {
  const canSeeAll = canProxy || isFinalApprover;
  const [rows, setRows] = useState<PayrollRow[]>([]);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState(todayStr().slice(0, 7));
  const [selectedId, setSelectedId] = useState(me.id);
  const [draft, setDraft] = useState<PayrollData>(EMPTY);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  // 본인 전용 화면에서는 조회 자체를 본인 행으로 한정한다 (서버 정책과 이중 방어).
  const visibleEmployees = canSeeAll ? employees : employees.filter(e => e.id === me.id);
  const selected = visibleEmployees.find(e => e.id === selectedId) || me;
  // 생년월일은 지금 보고 있는 한 사람 것만 양식에 넘긴다.
  const selectedPriv = privates.find((p: any) => p.employee_id === selected.id) || {};

  async function load() {
    setLoading(true);
    let q = supabase.from("payroll_months")
      .select("employee_id,month,data,updated_at").order("month");
    if (!canSeeAll) q = q.eq("employee_id", me.id);
    const { data, error } = await q;
    setLoading(false);
    if (error) { setLoadError(MIGRATION_MSG); setRows([]); return; }
    setLoadError("");
    // 혹시 서버가 더 돌려줘도 화면에서는 본인 것만 남긴다.
    setRows(((data || []) as PayrollRow[])
      .filter(r => canSeeAll || r.employee_id === me.id));
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rowOf = (empId: string, m: string) =>
    rows.find(r => r.employee_id === empId && r.month === m) || null;
  const saved = rowOf(selected.id, month);

  // 직원·달이 바뀌면 그 달 저장값(없으면 입력 틀)을 편집 칸에 채운다.
  useEffect(() => {
    setDraft(saved ? normalize(saved.data) : structuredClone(TEMPLATE));
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected.id, month, saved?.updated_at]);

  const view: PayrollData = canProxy ? draft : normalize(saved?.data);
  const payTotal = sumItems(view.payItems);
  const deductTotal = sumItems(view.deductItems);
  const netPay = payTotal - deductTotal;
  const severanceMonth = severanceAccumulation(view);

  // 퇴직금 누적: 선택한 달까지의 모든 달 부담금·기타 내역을 더한다.
  // 편집 중인 달은 저장 전 값(draft)으로 바꿔 계산한다.
  const severanceHistory = useMemo(() => {
    const mine = rows.filter(r => r.employee_id === selected.id)
      .map(r => ({ month: r.month, data: normalize(r.data) }))
      .filter(r => severanceAccumulation(r.data) !== 0);
    if (canProxy && severanceAccumulation(draft) !== 0
      && !mine.some(r => r.month === month))
      mine.push({ month, data: draft });
    mine.sort((a, b) => a.month.localeCompare(b.month));
    let cumulative = 0;
    return mine.map(r => {
      const data = canProxy && r.month === month ? draft : r.data;
      const change = severanceAccumulation(data);
      cumulative += change;
      return { month: r.month, items: severanceDisplayItems(data), change, cumulative };
    });
  }, [rows, selected.id, month, canProxy, draft]);
  const severanceCumulative = severanceHistory
    .filter(h => h.month <= month).at(-1)?.cumulative || 0;

  function updateDraft(next: PayrollData) { setDraft(next); setDirty(true); }
  const leaveGuard = () => !dirty
    || confirm("저장 안 한 급여 내용이 있어요. 버리고 이동할까요?");
  function setItems(key: "payItems" | "deductItems" | "severanceItems" | "calculationItems", items: PayrollItem[]) {
    updateDraft({ ...draft, [key]: items });
  }
  async function save() {
    if (!canProxy || saving) return;
    const data: PayrollData = {
      payItems: cleanItems(draft.payItems),
      deductItems: cleanItems(draft.deductItems),
      severanceItems: cleanItems(draft.severanceItems),
      severanceDetail: Object.fromEntries(Object.entries(draft.severanceDetail || {})
        .map(([k, v]) => [k, String(v || "").trim()])),
      calculationItems: cleanCalculationItems(draft.calculationItems),
      payDate: draft.payDate || "", department: (draft.department || "").trim(),
      workDays: (draft.workDays || "").trim(),
      totalWorkHours: (draft.totalWorkHours || "").trim(),
      overtimeHours: (draft.overtimeHours || "").trim(),
      nightHours: (draft.nightHours || "").trim(),
      holidayHours: (draft.holidayHours || "").trim(),
      hourlyWage: (draft.hourlyWage || "").trim(),
      familyCount: (draft.familyCount || "").trim(),
      note: (draft.note || "").trim(),
    };
    if (data.payItems.some(i => num(i.amount) < 0) || data.deductItems.some(i => num(i.amount) < 0)) {
      setMsg("지급·공제 금액은 0원 이상으로 적어주세요. 퇴직금 중간정산·지급만 마이너스로 적을 수 있어요.");
      return;
    }
    setSaving(true);
    const { error } = await supabase.from("payroll_months").upsert({
      employee_id: selected.id, month, data, updated_at: new Date().toISOString(),
    });
    setSaving(false);
    if (error) { setMsg(`저장하지 못했어요: ${error.message}`); return; }
    setMsg(`${selected.name}님 ${monthLabel(month)} 급여를 저장했어요`);
    setDirty(false);
    load();
  }
  async function remove() {
    if (!canProxy || !saved) return;
    if (!confirm(`${selected.name}님 ${monthLabel(month)} 급여 기록을 지울까요? 퇴직금 내역도 함께 지워져요.`)) return;
    const { error } = await supabase.from("payroll_months").delete()
      .eq("employee_id", selected.id).eq("month", month);
    if (error) { setMsg(`지우지 못했어요: ${error.message}`); return; }
    setMsg("지웠어요");
    load();
  }
  function copyPrevious() {
    const prev = rows.filter(r => r.employee_id === selected.id && r.month < month)
      .sort((a, b) => b.month.localeCompare(a.month))[0];
    if (!prev) { setMsg("복사할 지난 달 기록이 없어요"); return; }
    updateDraft(normalize(prev.data));
    setMsg(`${monthLabel(prev.month)} 내역을 복사했어요. 금액을 확인하고 저장해주세요`);
  }
  const formNode = <PayrollPrint month={month} employee={selected} data={view}
    centerName={settings.center_name} priv={selectedPriv}
    severanceMonth={severanceMonth} severanceCumulative={severanceCumulative} />;
  function print() {
    // 인쇄도 지금 보고 있는 한 사람 것만 나간다.
    setPrint(formNode);
  }

  return <div>
    <div className="card">
      <h3>급여대장</h3>
      <p className="muted">{canSeeAll
        ? "전 직원 급여를 볼 수 있어요. 입력·수정은 지정 관리자만 할 수 있어요."
        : "본인 급여만 보여요. 다른 선생님 급여는 보이지 않아요."}</p>
      <div className="row">
        <input type="month" style={{ width: 180 }} value={month}
          onChange={e => { if (e.target.value && leaveGuard()) setMonth(e.target.value); }} />
        {canSeeAll && <select style={{ width: 220 }} value={selected.id}
          onChange={e => { if (leaveGuard()) setSelectedId(e.target.value); }}>
          {employees.map(e => <option key={e.id} value={e.id}>
            {e.name} {e.position}{e.id === me.id ? " (나)" : ""}</option>)}
        </select>}
        <button onClick={print}>인쇄·PDF</button>
      </div>
      {loadError && <p className="err">{loadError}</p>}
      {msg && <p>{msg}</p>}
      {loading && <p className="muted">불러오는 중…</p>}
    </div>

    {canSeeAll && <div className="card">
      <h4 style={{ marginTop: 0 }}>{monthLabel(month)} 전 직원 현황</h4>
      <div className="payroll-overview">
        {employees.map(e => {
          const r = rowOf(e.id, month);
          const d = normalize(r?.data);
          const net = sumItems(d.payItems) - sumItems(d.deductItems);
          const sev = severanceAccumulation(d);
          const cum = rows.filter(x => x.employee_id === e.id && x.month <= month)
            .reduce((s, x) => s + severanceAccumulation(normalize(x.data)), 0);
          return <button key={e.id} type="button"
            className={`payroll-person${e.id === selected.id ? " sel" : ""}`}
            onClick={() => { if (leaveGuard()) setSelectedId(e.id); }}>
            <span><b>{e.name}</b> <span className="muted">{e.position}</span></span>
            <span>{r ? `실지급 ${won(net)}` : "미입력"}</span>
            <span className="muted">퇴직금 {won(sev)} · 누적 {won(cum)}</span>
          </button>;
        })}
      </div>
      <h4 style={{ margin: "18px 0 8px" }}>가입자별 부담금 상세내역</h4>
      <div className="scrollx"><table className="sheet payroll-table payroll-burden-table">
        <thead><tr>
          <th>순번</th><th>가입자명</th><th>부담금납입기간</th>
          <th>사업주부담금</th><th>가입자부담금</th>
          <th>일시전환부담금납입기간</th><th>사업주부담금</th><th>가입자부담금</th>
          <th>사업자수수료</th><th>가입자수수료</th><th>부담금합계</th>
        </tr></thead>
        <tbody>
          {employees.map((e, idx) => {
            const d = normalize(rowOf(e.id, month)?.data);
            const x = d.severanceDetail || {};
            const p = monthPeriod(month);
            return <tr key={e.id}>
              <td>{idx + 1}</td><td className="l"><b>{e.name}</b></td>
              <td>{fmtSlashDate(x.periodStart || p.start)} ~ {fmtSlashDate(x.periodEnd || p.end)}</td>
              <td>{fmtNum(x.employer)}</td><td>{fmtNum(x.employee)}</td>
              <td>{x.conversionPeriodStart || x.conversionPeriodEnd
                ? `${fmtSlashDate(x.conversionPeriodStart)} ~ ${fmtSlashDate(x.conversionPeriodEnd)}` : "~"}</td>
              <td>{fmtNum(x.conversionEmployer)}</td><td>{fmtNum(x.conversionEmployee)}</td>
              <td>{fmtNum(x.businessFee)}</td><td>{fmtNum(x.memberFee)}</td>
              <td><b>{fmtNum(severanceBurdenTotal(d))}</b></td>
            </tr>;
          })}
        </tbody>
      </table></div>
    </div>}

    <div className="card">
      <h4 style={{ marginTop: 0 }}>
        <b>{selected.name}</b> <span className="muted">{selected.position}</span>
        {" · "}{monthLabel(month)} 급여
      </h4>
      {!saved && !canProxy && !loading &&
        <p className="muted">이 달 급여 기록이 아직 없어요.</p>}
      <div className="payroll-summary">
        <div><span>지급 총액</span><b>{won(payTotal)}</b></div>
        <div><span>공제 총액</span><b>{won(deductTotal)}</b></div>
        <div className="payroll-net"><span>실지급액</span><b>{won(netPay)}</b></div>
        <div><span>이 달 퇴직금</span><b>{won(severanceMonth)}</b></div>
        <div><span>퇴직금 누적</span><b>{won(severanceCumulative)}</b></div>
      </div>
      {canProxy
        ? <>
          <div className="grid2">
            <div><label>지급일</label>
              <input type="date" value={draft.payDate || ""}
                onChange={e => updateDraft({ ...draft, payDate: e.target.value })} /></div>
            <div><label>부서</label>
              <input value={draft.department || ""} placeholder="부서 또는 호봉"
                onChange={e => updateDraft({ ...draft, department: e.target.value })} /></div>
            <div><label>비고</label>
              <input value={draft.note || ""} placeholder="예: 명절수당 포함"
                onChange={e => updateDraft({ ...draft, note: e.target.value })} /></div>
          </div>
          <h4 style={{ margin: "16px 0 6px" }}>근무 정보</h4>
          <div className="grid2">
            {([
              ["workDays", "근로일수", "예: 22"],
              ["totalWorkHours", "총근로시간수", "예: 181.00"],
              ["overtimeHours", "연장근로시간수", "예: 6.00"],
              ["nightHours", "야간근로시간수", ""],
              ["holidayHours", "휴일근로시간수", ""],
              ["hourlyWage", "통상시급(원)", "숫자만"],
              ["familyCount", "가족수", ""],
            ] as const).map(([key, label, placeholder]) =>
              <div key={key}><label>{label}</label>
                <input inputMode="decimal" value={draft[key] || ""} placeholder={placeholder}
                  onChange={e => updateDraft({ ...draft, [key]: e.target.value })} /></div>)}
          </div>
          <ItemEditor title="지급 내역" items={draft.payItems}
            onChange={items => setItems("payItems", items)} />
          <ItemEditor title="공제 내역" items={draft.deductItems}
            onChange={items => setItems("deductItems", items)} />
          <h4 style={{ margin: "16px 0 6px" }}>퇴직금 부담금 상세내역
            <span className="muted"> · 부담금합계 {won(severanceBurdenTotal(draft))}</span></h4>
          <p className="muted" style={{ margin: "0 0 8px" }}>
            수수료는 부담금합계에만 들어가고, 퇴직금 누적에는 사업주·가입자 부담금과
            일시전환 부담금만 쌓여요.</p>
          <div className="grid2">
            {([
              ["periodStart", "부담금납입기간 시작", "date"],
              ["periodEnd", "부담금납입기간 종료", "date"],
              ["employer", "사업주부담금", "number"],
              ["employee", "가입자부담금", "number"],
              ["conversionPeriodStart", "일시전환부담금납입기간 시작", "date"],
              ["conversionPeriodEnd", "일시전환부담금납입기간 종료", "date"],
              ["conversionEmployer", "일시전환 사업주부담금", "number"],
              ["conversionEmployee", "일시전환 가입자부담금", "number"],
              ["businessFee", "사업자수수료", "number"],
              ["memberFee", "가입자수수료", "number"],
            ] as const).map(([key, label, type]) =>
              <div key={key}><label>{label}</label>
                <input type={type} inputMode={type === "number" ? "numeric" : undefined}
                  value={draft.severanceDetail?.[key] || ""}
                  onChange={e => updateDraft({ ...draft,
                    severanceDetail: { ...draft.severanceDetail, [key]: e.target.value } })} /></div>)}
          </div>
          <ItemEditor title="기타 퇴직금 내역" items={draft.severanceItems}
            onChange={items => setItems("severanceItems", items)}
            hint="중간정산·지급처럼 따로 빼거나 더할 것만 적어주세요. 지급은 마이너스(-)예요." />
          <ItemEditor title="계산방법" items={draft.calculationItems || []}
            onChange={items => setItems("calculationItems", items)} withNote
            hint="지급/공제항목, 산출식 또는 산출방법, 금액 순서로 적어주세요." />
          <div className="row" style={{ marginTop: 14 }}>
            <button className="primary" disabled={saving} onClick={save}>
              {saving ? "저장 중…" : dirty ? "저장하기" : "저장됨"}</button>
            <button onClick={copyPrevious}>지난 달 복사</button>
            {saved && <button onClick={remove}>이 달 기록 지우기</button>}
          </div>
        </>
        : <>{view.note && <p className="muted">비고: {view.note}</p>}</>}
      <h4 style={{ margin: "20px 0 8px" }}>급여명세서 양식 미리보기</h4>
      <div className="scrollx payroll-preview">{formNode}</div>
    </div>

    <div className="card">
      <h4 style={{ marginTop: 0 }}>퇴직금 적립 내역</h4>
      {severanceHistory.length === 0
        ? <p className="muted">아직 퇴직금 내역이 없어요.</p>
        : <div className="scrollx"><table className="sheet payroll-table">
          <thead><tr><th>달</th><th>내역</th><th>그 달 변동</th><th>누적</th></tr></thead>
          <tbody>
            {[...severanceHistory].reverse().map(h => <tr key={h.month}>
              <td>{monthLabel(h.month)}</td>
              <td className="l">{h.items.filter(i => num(i.amount) !== 0)
                .map(i => `${i.label} ${won(num(i.amount))}`).join(" · ") || "-"}</td>
              <td>{won(h.change)}</td>
              <td><b>{won(h.cumulative)}</b></td>
            </tr>)}
          </tbody>
        </table></div>}
    </div>
  </div>;
}

function ItemEditor({ title, items, onChange, hint, withNote }: {
  title: string; items: PayrollItem[]; onChange: (items: PayrollItem[]) => void;
  hint?: string; withNote?: boolean;
}) {
  const set = (i: number, patch: Partial<PayrollItem>) =>
    onChange(items.map((item, j) => j === i ? { ...item, ...patch } : item));
  return <div style={{ marginTop: 16 }}>
    <h4 style={{ margin: "0 0 6px" }}>{title}
      <span className="muted"> · 합계 {won(sumItems(items))}</span></h4>
    {hint && <p className="muted" style={{ margin: "0 0 8px" }}>{hint}</p>}
    {items.map((item, i) => <div key={i}
      className={`payroll-edit-row${withNote ? " payroll-edit-row-note" : ""}`}>
      <input value={item.label} placeholder="항목 이름" aria-label="항목 이름"
        onChange={e => set(i, { label: e.target.value })} />
      {withNote && <input value={item.note || ""} placeholder="산출식 또는 산출방법"
        aria-label="산출식 또는 산출방법"
        onChange={e => set(i, { note: e.target.value })} />}
      <input type="number" inputMode="numeric" value={item.amount} placeholder="금액(원)"
        aria-label="금액" onChange={e => set(i, { amount: e.target.value })} />
      <button type="button" aria-label="항목 지우기"
        onClick={() => onChange(items.filter((_, j) => j !== i))}>×</button>
    </div>)}
    <button type="button" onClick={() => onChange([...items, { label: "", amount: "" }])}>
      + 항목 추가</button>
  </div>;
}

// 개인 급여명세서 인쇄: 실제 양식 구조, 한 사람 것만, 흰 종이 A4 세로 한 장.
// 퇴직금 부담금 상세는 양식 아래쪽 줄에 적는다.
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
  const calcRows = Math.max(9, calc.length);
  const extraSeverance = severanceDisplayItems(d)
    .filter(i => !i.label.includes("부담금"));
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
          const item = calc[i];
          return <tr key={i}>
            <td>{item?.label || ""}</td>
            <td className="l">{item?.note || ""}</td>
            <td className="payroll-amount">
              {item && num(item.amount) !== 0 ? fmtNum(item.amount) : ""}</td>
          </tr>;
        })}
      </tbody>
    </table>

    <table className="sheet payroll-form-severance">
      <colgroup><col style={{ width: "24%" }} /><col style={{ width: "26%" }} />
        <col style={{ width: "17%" }} /><col style={{ width: "13%" }} />
        <col style={{ width: "17%" }} /><col style={{ width: "13%" }} /></colgroup>
      <tbody>
        <tr><th colSpan={6} className="payroll-band">퇴직금 부담금 상세내역</th></tr>
        <tr>
          <th>부담금납입기간</th>
          <td>{fmtSlashDate(x.periodStart || p.start)} ~ {fmtSlashDate(x.periodEnd || p.end)}</td>
          <th>사업주부담금</th><td className="payroll-amount">{fmtNum(x.employer)}</td>
          <th>가입자부담금</th><td className="payroll-amount">{fmtNum(x.employee)}</td>
        </tr>
        <tr>
          <th>일시전환부담금납입기간</th>
          <td>{x.conversionPeriodStart || x.conversionPeriodEnd
            ? `${fmtSlashDate(x.conversionPeriodStart)} ~ ${fmtSlashDate(x.conversionPeriodEnd)}` : "~"}</td>
          <th>사업주부담금</th><td className="payroll-amount">{fmtNum(x.conversionEmployer)}</td>
          <th>가입자부담금</th><td className="payroll-amount">{fmtNum(x.conversionEmployee)}</td>
        </tr>
        <tr>
          <th>사업자수수료</th><td className="payroll-amount">{fmtNum(x.businessFee)}</td>
          <th>가입자수수료</th><td className="payroll-amount">{fmtNum(x.memberFee)}</td>
          <th className="payroll-gray">부담금합계</th>
          <td className="payroll-gray payroll-amount"><b>{fmtNum(severanceBurdenTotal(d))}</b></td>
        </tr>
        <tr>
          <th>이 달 퇴직금 적립</th>
          <td className="payroll-amount"><b>{fmtNum(severanceMonth)}</b></td>
          <th>퇴직금 누적</th>
          <td className="payroll-amount"><b>{fmtNum(severanceCumulative)}</b></td>
          <th>기타 내역</th>
          <td className="l">{extraSeverance.map(i =>
            `${i.label} ${fmtNum(i.amount)}`).join(" · ")}</td>
        </tr>
      </tbody>
    </table>
    <p className="payroll-form-foot">귀하의 노고에 감사드립니다.
      {d.note ? <span> · 비고: {d.note}</span> : null}</p>
  </div>;
}
