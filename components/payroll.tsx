"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Employee, Settings, todayStr, won } from "@/lib/logic";

// 급여대장: 본인 급여만 본다. 전 직원 대장은 지정 관리자(Lee)와
// 최종 결재자(원장)만 보고, 입력·수정은 Lee만 한다.
// 직원·설정 관리/승인관리 등 다른 권한이 있어도 남의 급여는 열리지 않는다.
// 서버 정책(payroll_months)도 같은 기준으로 막는다.
export interface PayrollItem { label: string; amount: number | string; note?: string }
export interface PayrollData {
  payItems: PayrollItem[];       // 지급 내역
  deductItems: PayrollItem[];    // 공제 내역
  severanceItems: PayrollItem[]; // 그 달 퇴직금 내역 (적립 +, 중간정산·지급은 -)
  payDate?: string;              // 지급일
  note?: string;                 // 비고
}
interface PayrollRow { employee_id: string; month: string; data: PayrollData; updated_at?: string }

const EMPTY: PayrollData = { payItems: [], deductItems: [], severanceItems: [], payDate: "", note: "" };
// 처음 입력할 때 흔한 항목 이름만 깔아둔다. 금액은 비어 있고 이름 변경·삭제·추가 가능.
const TEMPLATE: PayrollData = {
  payItems: [{ label: "기본급", amount: "" }, { label: "기타수당", amount: "" }],
  deductItems: ["국민연금", "건강보험", "고용보험", "소득세", "지방소득세"]
    .map(label => ({ label, amount: "" })),
  severanceItems: [{ label: "퇴직금 적립", amount: "" }],
  payDate: "", note: "",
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
  payDate: d?.payDate || "", note: d?.note || "",
});
const monthLabel = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return `${y}년 ${mo}월`;
};

export default function Payroll({ me, employees, settings, canProxy, isFinalApprover, setPrint }: {
  me: Employee; employees: Employee[]; settings: Settings;
  canProxy: boolean; isFinalApprover: boolean; setPrint: (node: any) => void;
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
  const severanceMonth = sumItems(view.severanceItems);

  // 퇴직금 누적: 선택한 달까지의 모든 달 내역을 더한다.
  // 편집 중인 달은 저장 전 값(draft)으로 바꿔 계산한다.
  const severanceHistory = useMemo(() => {
    const mine = rows.filter(r => r.employee_id === selected.id)
      .map(r => ({ month: r.month, items: normalize(r.data).severanceItems }))
      .filter(r => r.items.some(i => num(i.amount) !== 0));
    if (canProxy && draft.severanceItems.some(i => num(i.amount) !== 0)
      && !mine.some(r => r.month === month))
      mine.push({ month, items: draft.severanceItems });
    mine.sort((a, b) => a.month.localeCompare(b.month));
    let cumulative = 0;
    return mine.map(r => {
      const items = canProxy && r.month === month ? draft.severanceItems : r.items;
      const change = sumItems(items);
      cumulative += change;
      return { month: r.month, items, change, cumulative };
    });
  }, [rows, selected.id, month, canProxy, draft.severanceItems]);
  const severanceCumulative = severanceHistory
    .filter(h => h.month <= month).at(-1)?.cumulative || 0;

  function updateDraft(next: PayrollData) { setDraft(next); setDirty(true); }
  const leaveGuard = () => !dirty
    || confirm("저장 안 한 급여 내용이 있어요. 버리고 이동할까요?");
  function setItems(key: "payItems" | "deductItems" | "severanceItems", items: PayrollItem[]) {
    updateDraft({ ...draft, [key]: items });
  }
  async function save() {
    if (!canProxy || saving) return;
    const data: PayrollData = {
      payItems: cleanItems(draft.payItems),
      deductItems: cleanItems(draft.deductItems),
      severanceItems: cleanItems(draft.severanceItems),
      payDate: draft.payDate || "", note: (draft.note || "").trim(),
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
  function print() {
    // 인쇄도 지금 보고 있는 한 사람 것만 나간다.
    setPrint(<PayrollPrint month={month} employee={selected} data={view}
      centerName={settings.center_name} severanceMonth={severanceMonth}
      severanceCumulative={severanceCumulative}
      history={severanceHistory.filter(h => h.month <= month)} />);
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
          const sev = sumItems(d.severanceItems);
          const cum = rows.filter(x => x.employee_id === e.id && x.month <= month)
            .reduce((s, x) => s + sumItems(normalize(x.data).severanceItems), 0);
          return <button key={e.id} type="button"
            className={`payroll-person${e.id === selected.id ? " sel" : ""}`}
            onClick={() => { if (leaveGuard()) setSelectedId(e.id); }}>
            <span><b>{e.name}</b> <span className="muted">{e.position}</span></span>
            <span>{r ? `실지급 ${won(net)}` : "미입력"}</span>
            <span className="muted">퇴직금 {won(sev)} · 누적 {won(cum)}</span>
          </button>;
        })}
      </div>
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
            <div><label>비고</label>
              <input value={draft.note || ""} placeholder="예: 명절수당 포함"
                onChange={e => updateDraft({ ...draft, note: e.target.value })} /></div>
          </div>
          <ItemEditor title="지급 내역" items={draft.payItems}
            onChange={items => setItems("payItems", items)} />
          <ItemEditor title="공제 내역" items={draft.deductItems}
            onChange={items => setItems("deductItems", items)} />
          <ItemEditor title="퇴직금 내역 (이 달 쌓인 것)" items={draft.severanceItems}
            onChange={items => setItems("severanceItems", items)}
            hint="적립은 플러스, 중간정산·지급은 마이너스(-)로 적어주세요. 누적은 지난 달까지 모두 더해 자동 계산돼요." />
          <div className="row" style={{ marginTop: 14 }}>
            <button className="primary" disabled={saving} onClick={save}>
              {saving ? "저장 중…" : dirty ? "저장하기" : "저장됨"}</button>
            <button onClick={copyPrevious}>지난 달 복사</button>
            {saved && <button onClick={remove}>이 달 기록 지우기</button>}
          </div>
        </>
        : <>
          {view.payDate && <p className="muted">지급일 {view.payDate}</p>}
          <ItemTable title="지급 내역" items={view.payItems} total={payTotal} />
          <ItemTable title="공제 내역" items={view.deductItems} total={deductTotal} />
          <ItemTable title="퇴직금 내역 (이 달 쌓인 것)" items={view.severanceItems}
            total={severanceMonth} />
          {view.note && <p className="muted">비고: {view.note}</p>}
        </>}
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

function ItemEditor({ title, items, onChange, hint }: {
  title: string; items: PayrollItem[]; onChange: (items: PayrollItem[]) => void; hint?: string;
}) {
  const set = (i: number, patch: Partial<PayrollItem>) =>
    onChange(items.map((item, j) => j === i ? { ...item, ...patch } : item));
  return <div style={{ marginTop: 16 }}>
    <h4 style={{ margin: "0 0 6px" }}>{title}
      <span className="muted"> · 합계 {won(sumItems(items))}</span></h4>
    {hint && <p className="muted" style={{ margin: "0 0 8px" }}>{hint}</p>}
    {items.map((item, i) => <div key={i} className="payroll-edit-row">
      <input value={item.label} placeholder="항목 이름" aria-label="항목 이름"
        onChange={e => set(i, { label: e.target.value })} />
      <input type="number" inputMode="numeric" value={item.amount} placeholder="금액(원)"
        aria-label="금액" onChange={e => set(i, { amount: e.target.value })} />
      <button type="button" aria-label="항목 지우기"
        onClick={() => onChange(items.filter((_, j) => j !== i))}>×</button>
    </div>)}
    <button type="button" onClick={() => onChange([...items, { label: "", amount: "" }])}>
      + 항목 추가</button>
  </div>;
}

function ItemTable({ title, items, total }: {
  title: string; items: PayrollItem[]; total: number;
}) {
  const shown = (items || []).filter(i => num(i.amount) !== 0);
  return <div style={{ marginTop: 16 }}>
    <h4 style={{ margin: "0 0 6px" }}>{title}</h4>
    {shown.length === 0
      ? <p className="muted">내역이 없어요.</p>
      : <table className="sheet payroll-table">
        <tbody>
          {shown.map((i, idx) => <tr key={idx}>
            <td className="l">{i.label}{i.note ? ` (${i.note})` : ""}</td>
            <td style={{ textAlign: "right" }}>{won(num(i.amount))}</td>
          </tr>)}
          <tr><th className="l">합계</th>
            <th style={{ textAlign: "right" }}>{won(total)}</th></tr>
        </tbody>
      </table>}
  </div>;
}

// 개인 급여대장 인쇄: 한 사람 것만, 흰 종이 A4 세로.
export function PayrollPrint({ month, employee, data, centerName,
  severanceMonth, severanceCumulative, history }: any) {
  const d = normalize(data);
  const payTotal = sumItems(d.payItems);
  const deductTotal = sumItems(d.deductItems);
  const section = (title: string, items: PayrollItem[], total: number) => <>
    <h3 style={{ margin: "18px 0 6px", fontSize: 16 }}>{title}</h3>
    <table className="sheet form-table">
      <tbody>
        {items.filter(i => num(i.amount) !== 0).map((i, idx) => <tr key={idx}>
          <td className="l">{i.label}{i.note ? ` (${i.note})` : ""}</td>
          <td style={{ textAlign: "right", width: "35%" }}>{won(num(i.amount))}</td>
        </tr>)}
        <tr><th className="l">합계</th>
          <th style={{ textAlign: "right" }}>{won(total)}</th></tr>
      </tbody>
    </table>
  </>;
  return <div className="form-page payroll-page">
    <h1 className="form-title" style={{ textAlign: "center" }}>
      {monthLabel(month)} 급여대장</h1>
    <table className="sheet form-table"><tbody>
      <tr><th style={{ width: "22%" }}>어린이집명</th><td className="l">{centerName}</td>
        <th style={{ width: "18%" }}>성명</th>
        <td className="l">{employee?.name} {employee?.position}</td></tr>
      <tr><th>지급일</th><td className="l">{d.payDate || ""}</td>
        <th>실지급액</th><td className="l"><b>{won(payTotal - deductTotal)}</b></td></tr>
    </tbody></table>
    {section("지급 내역", d.payItems, payTotal)}
    {section("공제 내역", d.deductItems, deductTotal)}
    {section("퇴직금 내역 (이 달 쌓인 것)", d.severanceItems, severanceMonth)}
    <p style={{ marginTop: 12 }}>퇴직금 누적: <b>{won(severanceCumulative)}</b>
      {d.note ? ` · 비고: ${d.note}` : ""}</p>
    {!!history?.length && <>
      <h3 style={{ margin: "18px 0 6px", fontSize: 16 }}>퇴직금 적립 내역</h3>
      <table className="sheet form-table">
        <thead><tr><th>달</th><th>내역</th><th>그 달 변동</th><th>누적</th></tr></thead>
        <tbody>
          {[...history].reverse().map((h: any) => <tr key={h.month}>
            <td>{monthLabel(h.month)}</td>
            <td className="l">{h.items.filter((i: PayrollItem) => num(i.amount) !== 0)
              .map((i: PayrollItem) => `${i.label} ${won(num(i.amount))}`).join(" · ") || "-"}</td>
            <td style={{ textAlign: "right" }}>{won(h.change)}</td>
            <td style={{ textAlign: "right" }}><b>{won(h.cumulative)}</b></td>
          </tr>)}
        </tbody>
      </table>
    </>}
  </div>;
}
