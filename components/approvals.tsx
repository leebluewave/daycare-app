"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { DOCUMENT_LABEL, TYPE_LABEL, addDays, remainingLeave, requestDocumentLocked, todayStr, weekday, won } from "@/lib/logic";
import { AttachmentList } from "@/components/attachments";
import { actualHoursOf } from "@/components/overtime";

// 승인관리: 승인 대기 휴가·출장 신청, 운영일지 주간 결재,
// 월별 출근부·근무상황부 월 단위 결재, 초과근무 확인을 한곳에 모아 본다.
// 승인 완료된 서류도 아래에 따로 표시하고, 잘못 승인했으면 승인 취소로
// 승인 대기(초과근무는 확인 대기)로 되돌릴 수 있다.
// 메뉴는 기본적으로 지정 관리자(이효숙)와 최종 결재자(원장)만 보고,
// '승인관리 보기' 권한을 받은 직원도 볼 수 있다 (page.tsx에서 게이트).
// 최종 승인·승인 취소는 최종 결재자(원장) 본인 또는 지정 관리자(Lee)가 대리로 할 수 있다.
// 대리로 결재해도 도장은 원장 도장으로 찍힌다. 신청 반려는 신청 승인 권한자도 가능 (서버 RPC가 최종 판정).
// 기간 정해서 한 번에 뽑기는 맨 아래에 두고 지정 관리자(Lee)만 본다.
export default function Approvals({ requests, employees, me, settings, perm,
  operationPending, operationApproved, operationError, canViewOperation,
  documentPending, documentError, documentApprovals, onOpenDocument,
  attachments, attachmentsError, overtimePending, overtimeApproved, overtimeError, onPrintOvertime,
  onDecideRequest, onPrintRequest, onPrintBatch, onOpenOperation, reload, setMsg, canProxy }: any) {
  const [busy, setBusy] = useState("");
  const [showApproved, setShowApproved] = useState(true);
  // 기간 정해서 승인완료 서류 한 번에 뽑기 (기본값: 이번 달 1일~말일)
  const monthRange = (offset: number) => {
    const now = new Date(todayStr() + "T00:00:00");
    const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
    const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { from: fmt(first), to: fmt(last) };
  };
  const [batchFrom, setBatchFrom] = useState(() => monthRange(0).from);
  const [batchTo, setBatchTo] = useState(() => monthRange(0).to);
  const [batchTypes, setBatchTypes] = useState<Record<string, boolean>>(
    { requests: true, overtime: true, operation: true, documents: true });
  const [batchBusy, setBatchBusy] = useState(false);
  const isFinal = settings.final_approver_id === me.id;
  // 원장 본인 또는 지정 관리자(Lee)가 급할 때 대리로 최종 결재 (도장은 원장 도장)
  const canDecide = isFinal || !!canProxy;
  const canReject = !!perm.approve || canDecide;
  const empOf = (id: string) => employees.find((e: any) => e.id === id);
  const fmtAt = (v: string) => v ? v.slice(0, 16).replace("T", " ") : "";
  const pending = requests.filter((r: any) => r.status === "pending")
    .sort((a: any, b: any) => a.start_date.localeCompare(b.start_date)
      || String(a.created_at).localeCompare(String(b.created_at)));
  // 승인 완료는 최근 승인한 것부터
  const approvedRequests = requests.filter((r: any) => r.status === "approved")
    .sort((a: any, b: any) => String(b.decided_at || b.start_date)
      .localeCompare(String(a.decided_at || a.start_date)));
  const approvedOperation = [...(operationApproved || [])]
    .sort((a: any, b: any) => b.week_start.localeCompare(a.week_start));
  const approvedDocuments = (documentApprovals || []).filter((d: any) => d.status === "approved")
    .sort((a: any, b: any) => b.month.localeCompare(a.month)
      || a.doc_type.localeCompare(b.doc_type));

  const sqlHint = (error: any, fn: string) =>
    new RegExp(`${fn}|schema cache|does not exist`, "i").test(error?.message || "")
      ? "승인 취소 기능을 쓰려면 Supabase SQL Editor에서 승인취소 SQL을 실행해주세요"
      : error.message;

  async function decideOperation(weekStart: string, approve: boolean) {
    if (!confirm(approve ? "이 주 운영일지를 승인할까요?" : "이 주 운영일지를 반려할까요?")) return;
    setBusy(weekStart);
    try {
      const { error } = await supabase.rpc("decide_operation_week",
        { p_week_start: weekStart, p_approve: approve });
      if (error) {
        setMsg(/decide_operation_week|schema cache|does not exist/i.test(error.message)
          ? "결재 기능을 쓰려면 Supabase SQL Editor에서 migration.sql을 다시 실행해주세요"
          : error.message);
        return;
      }
      setMsg(approve ? "운영일지를 승인했어요" : "운영일지를 반려했어요. 담당이 수정해서 다시 올릴 수 있어요");
      reload();
    } finally { setBusy(""); }
  }

  async function decideDocument(doc: any, approve: boolean) {
    const label = DOCUMENT_LABEL[doc.doc_type as keyof typeof DOCUMENT_LABEL] || doc.doc_type;
    const [y, m] = doc.month.split("-").map(Number);
    if (!confirm(approve ? `${y}년 ${m}월 ${label}를 승인할까요?`
      : `${y}년 ${m}월 ${label}를 반려할까요?`)) return;
    const key = `${doc.doc_type}:${doc.month}`;
    setBusy(key);
    try {
      const { error } = await supabase.rpc("decide_document_approval",
        { p_doc_type: doc.doc_type, p_month: doc.month, p_approve: approve });
      if (error) {
        setMsg(/decide_document_approval|schema cache|does not exist/i.test(error.message)
          ? "결재 기능을 쓰려면 Supabase SQL Editor에서 migration.sql을 다시 실행해주세요"
          : error.message);
        return;
      }
      setMsg(approve ? `${label}를 승인했어요`
        : `${label}를 반려했어요. 담당이 수정해서 다시 올릴 수 있어요`);
      reload();
    } finally { setBusy(""); }
  }

  // 승인 취소: 승인 완료를 승인 대기로 되돌린다 (서버 RPC가 권한·잠금 최종 판정)
  async function cancelApproval(key: string, fn: string, args: any,
    confirmMsg: string, doneMsg: string) {
    if (busy) return;
    if (!confirm(confirmMsg)) return;
    setBusy(key);
    try {
      const { error } = await supabase.rpc(fn, args);
      if (error) { setMsg(sqlHint(error, fn)); return; }
      setMsg(doneMsg);
      reload();
    } finally { setBusy(""); }
  }

  // 초과근무 최종 확인(원장 도장): 검토(Lee)가 끝난 줄들을 직원·월 단위로
  // 한 번에 전체 확인 칸에 도장 찍는다
  const groupOvertime = (items: any[]) => Object.values((items || []).reduce(
    (acc: Record<string, any>, item: any) => {
      const k = `${item.employee_id}:${item.month}`;
      (acc[k] = acc[k] || { employee_id: item.employee_id, month: item.month,
        data: item.data, items: [] }).items.push(item);
      return acc;
    }, {})) as any[];
  const overtimeGroups = groupOvertime(overtimePending);
  const overtimeApprovedGroups = groupOvertime(overtimeApproved)
    .sort((a: any, b: any) => b.month.localeCompare(a.month));
  const range = (a: string, b: string) => a || b ? `${a || ""}~${b || ""}` : "-";
  async function confirmOvertimeAll(group: any) {
    const emp = empOf(group.employee_id);
    const [y, m] = group.month.split("-").map(Number);
    if (!confirm(`${emp?.name || ""}님 ${y}년 ${m}월 초과근무 ${group.items.length}줄을 한 번에 전체 확인(원장 도장)할까요?`)) return;
    const key = `overtime:${group.employee_id}:${group.month}`;
    setBusy(key);
    try {
      const { error } = await supabase.rpc("set_overtime_confirmed_all", {
        p_employee_id: group.employee_id, p_month: group.month });
      if (error) {
        setMsg(/set_overtime_confirmed_all|schema cache|does not exist/i.test(error.message)
          ? "초과근무 확인을 쓰려면 Supabase SQL Editor에서 migration.sql을 다시 실행해주세요"
          : error.message);
        return;
      }
      setMsg("초과근무 전체 확인 도장을 찍었어요");
      reload();
    } finally { setBusy(""); }
  }

  const requestBody = (r: any) => {
    const emp = empOf(r.employee_id);
    return <>
      <b>{emp?.name || "직원"}</b> <span className="muted">{emp?.position}</span>
      {" "}<span className="chip c-late">{TYPE_LABEL[r.type] || r.type}</span>
      {r.status === "approved" && <>{" "}<span className="chip c-present">승인완료</span></>}
      <div>{r.start_date} ({weekday(r.start_date)}) ~ {r.end_date} ({weekday(r.end_date)})
        {" "}({r.days}일)
        {r.start_time && r.end_time ? ` · ${r.start_time}~${r.end_time}` : ""}</div>
      {r.reason && <div className="muted">{r.type === "trip" ? "출장목적" : "사유"}: {r.reason}</div>}
      {r.handover && <div className="muted">인수인계: {r.handover}</div>}
      {r.type === "trip" && <div className="muted">
        출장지: {r.trip?.destination || "-"}
        {r.trip?.calc ? ` · 여비 합계 ${won(r.trip.calc.total)}` : ""}</div>}
      {r.type === "trip" &&
        <AttachmentList attachments={(attachments || []).filter((a: any) => a.request_id === r.id)}
          setMsg={setMsg} />}
      <div className="muted">신청일 {fmtAt(r.created_at)}
        {emp ? ` · 남은 연차 ${remainingLeave(emp, requests)}일` : ""}</div>
      {r.status === "approved" && r.decided_at &&
        <div className="muted">승인일 {fmtAt(r.decided_at)}
          {r.decided_by && empOf(r.decided_by)
            ? ` · ${empOf(r.decided_by).name} ${empOf(r.decided_by).position}` : ""}</div>}
    </>;
  };

  const overtimeLines = (group: any) => group.items
    .slice().sort((a: any, b: any) => a.date.localeCompare(b.date))
    .map((item: any) => {
      const e = item.entry || {};
      const hours = actualHoursOf(e);
      return <div key={item.date} className="muted">
        {item.date} ({weekday(item.date)}) · 계획 {range(e.planStart, e.planEnd)}
        {" "}· 인정 {range(e.recogStart, e.recogEnd)}
        {hours !== null ? ` · 실적 ${hours}시간` : ""}
        {(e.content || e.planContent) ? ` · ${e.content || e.planContent}` : ""}
      </div>;
    });

  // 일괄 뽑기 대상: 기간과 겹치는 승인완료 서류만 센다.
  // 신청서는 신청 기간, 운영일지는 그 주(월~토), 출근부·근무상황부·초과근무는 그 달이 기간과 겹치면 포함.
  const batchValid = !!batchFrom && !!batchTo && batchFrom <= batchTo;
  const overlaps = (a: string, b: string) => batchValid && a <= batchTo && b >= batchFrom;
  const monthOverlaps = (month: string) => {
    const [y, m] = month.split("-").map(Number);
    const last = new Date(y, m, 0).getDate();
    return overlaps(`${month}-01`, `${month}-${String(last).padStart(2, "0")}`);
  };
  const batchCounts = {
    requests: approvedRequests.filter((r: any) => overlaps(r.start_date, r.end_date)).length,
    overtime: overtimeApprovedGroups.filter((g: any) => monthOverlaps(g.month)).length,
    operation: approvedOperation.filter((w: any) => overlaps(w.week_start, addDays(w.week_start, 5))).length,
    documents: approvedDocuments.filter((d: any) => monthOverlaps(d.month)).length,
  };
  const batchTotal = Object.entries(batchCounts)
    .reduce((sum, [k, n]) => sum + (batchTypes[k] ? n : 0), 0);
  // 기간 안에 아직 결재가 안 끝난 건은 일괄 뽑기에서 빠지므로 미리 알려준다.
  const batchPending = {
    requests: pending.filter((r: any) => overlaps(r.start_date, r.end_date)).length,
    overtime: overtimeGroups.filter((g: any) => monthOverlaps(g.month)).length,
    operation: operationPending.filter((w: any) => overlaps(w.week_start, addDays(w.week_start, 5))).length,
    documents: (documentPending || []).filter((d: any) => monthOverlaps(d.month)).length,
  };
  const batchPendingTotal = Object.values(batchPending).reduce((a, b) => a + b, 0);
  const batchOptions: [string, string, string][] = [
    ["requests", "휴가·출장 신청서", "선생님 순서대로"],
    ["overtime", "초과근무 계획 및 내역서", "확인완료된 선생님·월"],
    ["operation", "운영일지 (주간)", "가로 양식"],
    ["documents", "월별 출근부·근무상황부", "승인완료된 달"],
  ];
  async function printBatch() {
    if (!batchValid || batchTotal === 0 || batchBusy || !onPrintBatch) return;
    setBatchBusy(true);
    try { await onPrintBatch({ from: batchFrom, to: batchTo, types: batchTypes }); }
    finally { setBatchBusy(false); }
  }

  return <div>
    <div className="card">
      <h3>승인관리</h3>
      <div className="row">
        <span className="chip c-late">휴가·출장 승인 대기 {pending.length}건</span>
        <span className="chip c-late">운영일지 결재 대기 {operationPending.length}건</span>
        <span className="chip c-late">출근부·근무상황부 결재 대기 {(documentPending || []).length}건</span>
        <span className="chip c-late">초과근무 확인 대기 {overtimeGroups.length}건</span>
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <span className="chip c-present">휴가·출장 승인완료 {approvedRequests.length}건</span>
        <span className="chip c-present">운영일지 승인완료 {approvedOperation.length}건</span>
        <span className="chip c-present">출근부·근무상황부 승인완료 {approvedDocuments.length}건</span>
        <span className="chip c-present">초과근무 확인완료 {overtimeApprovedGroups.length}건</span>
      </div>
      <p className="muted">최종 승인은 최종 결재자(원장)가 하고, 급할 때는 지정 관리자도 대리로 할 수 있어요 (도장은 원장 도장).
        승인 완료된 서류는 아래에 따로 모아뒀고, 잘못 승인했으면 승인 취소로 승인 대기로 되돌릴 수 있어요.
        {canDecide ? " 승인·반려 버튼으로 바로 결재해주세요."
          : " 승인 대기·승인 완료 건을 확인하는 화면이에요."}</p>
      {operationError && <p className="err">운영일지 결재 대기를 불러오지 못했어요.
        Supabase SQL Editor에서 migration.sql을 다시 실행한 뒤 새로고침해주세요.</p>}
      {documentError && <p className="err">월별 출근부·근무상황부 결재 대기를 불러오지 못했어요.
        Supabase SQL Editor에서 migration.sql을 다시 실행한 뒤 새로고침해주세요.</p>}
      {attachmentsError && <p className="err">출장 증빙서류를 불러오지 못했어요.
        Supabase SQL Editor에서 migration.sql을 다시 실행한 뒤 새로고침해주세요.</p>}
      {overtimeError && <p className="err">초과근무 확인 대기를 불러오지 못했어요.
        Supabase SQL Editor에서 migration.sql을 다시 실행한 뒤 새로고침해주세요.</p>}
    </div>

    <div className="card"><h3>휴가·출장 승인 대기 ({pending.length}건)</h3>
      {pending.length === 0 && <p className="muted">승인 대기 중인 신청이 없어요</p>}
    </div>
    {pending.map((r: any) => {
      const emp = empOf(r.employee_id);
      const docLocked = requestDocumentLocked(documentApprovals, r.start_date, r.end_date);
      return <div className="card" key={r.id}>
        {requestBody(r)}
        {docLocked && <div className="muted">그 달 출근부·근무상황부가 결재 대기·승인 완료라
          서류 결재가 끝나거나 잠금이 해제된 뒤에 승인할 수 있어요</div>}
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={() => onPrintRequest(r)}>신청서 인쇄·PDF</button>
          {canDecide && <button className="primary" disabled={docLocked} onClick={() => {
            if (confirm(`${emp?.name || ""}님 ${TYPE_LABEL[r.type] || r.type} 신청을 승인할까요?`))
              onDecideRequest(r, true);
          }}>최종 승인</button>}
          {canReject && <button onClick={() => {
            if (confirm(`${emp?.name || ""}님 ${TYPE_LABEL[r.type] || r.type} 신청을 반려할까요?`))
              onDecideRequest(r, false);
          }}>반려</button>}
        </div>
      </div>;
    })}

    <div className="card"><h3>운영일지 주간 결재 대기 ({operationPending.length}건)</h3>
      {operationPending.length === 0 && !operationError &&
        <p className="muted">결재 대기 중인 운영일지가 없어요</p>}
      {operationPending.map((w: any) => {
        const submitter = empOf(w.submitted_by);
        return <div key={w.week_start} style={{ borderTop: "1px solid #f3e8d2", padding: "10px 0" }}>
          <b>{w.week_start} ({weekday(w.week_start)}) ~ {addDays(w.week_start, 5)} ({weekday(addDays(w.week_start, 5))})</b>
          {" "}<span className="chip c-late">결재 대기</span>
          <div className="muted">
            {submitter ? <><b>{submitter.name}</b> {submitter.position}님이 </> : ""}
            {fmtAt(w.submitted_at)}에 결재 올렸어요</div>
          <div className="row" style={{ marginTop: 8 }}>
            {canViewOperation &&
              <button onClick={() => onOpenOperation(w.week_start)}>운영일지에서 보기</button>}
            {canDecide && <>
              <button className="primary" disabled={busy === w.week_start}
                onClick={() => decideOperation(w.week_start, true)}>승인</button>
              <button disabled={busy === w.week_start}
                onClick={() => decideOperation(w.week_start, false)}>반려</button>
            </>}
          </div>
        </div>;
      })}
      {!canDecide && operationPending.length > 0 &&
        <p className="muted">운영일지 승인·반려는 최종 결재자(원장) 또는 대리 관리자만 할 수 있어요</p>}
    </div>

    <div className="card"><h3>월별 출근부·근무상황부 결재 대기 ({(documentPending || []).length}건)</h3>
      {(documentPending || []).length === 0 && !documentError &&
        <p className="muted">결재 대기 중인 출근부·근무상황부가 없어요</p>}
      {(documentPending || []).map((doc: any) => {
        const submitter = empOf(doc.submitted_by);
        const label = DOCUMENT_LABEL[doc.doc_type as keyof typeof DOCUMENT_LABEL] || doc.doc_type;
        const [y, m] = doc.month.split("-").map(Number);
        const key = `${doc.doc_type}:${doc.month}`;
        return <div key={key} style={{ borderTop: "1px solid #f3e8d2", padding: "10px 0" }}>
          <b>{y}년 {m}월 {label}</b>
          {" "}<span className="chip c-late">결재 대기</span>
          <div className="muted">
            {submitter ? <><b>{submitter.name}</b> {submitter.position}님이 </> : ""}
            {fmtAt(doc.submitted_at)}에 결재 올렸어요</div>
          <div className="row" style={{ marginTop: 8 }}>
            <button onClick={() => onOpenDocument(doc.doc_type, doc.month)}>
              {label}에서 보기</button>
            {canDecide && <>
              <button className="primary" disabled={busy === key}
                onClick={() => decideDocument(doc, true)}>승인</button>
              <button disabled={busy === key}
                onClick={() => decideDocument(doc, false)}>반려</button>
            </>}
          </div>
        </div>;
      })}
      {!canDecide && (documentPending || []).length > 0 &&
        <p className="muted">출근부·근무상황부 승인·반려는 최종 결재자(원장) 또는 대리 관리자만 할 수 있어요</p>}
    </div>

    <div className="card"><h3>초과근무 확인 대기 ({overtimeGroups.length}건)</h3>
      {overtimeGroups.length === 0 && !overtimeError &&
        <p className="muted">검토가 끝나 확인을 기다리는 초과근무가 없어요</p>}
      {overtimeGroups.map((group: any) => {
        const emp = empOf(group.employee_id);
        const [y, m] = group.month.split("-").map(Number);
        const key = `overtime:${group.employee_id}:${group.month}`;
        return <div key={key} style={{ borderTop: "1px solid #f3e8d2", padding: "10px 0" }}>
          <b>{emp?.name || "직원"}</b> <span className="muted">{emp?.position}</span>
          {" "}{y}년 {m}월 초과근무 {group.items.length}줄
          {" "}<span className="chip c-present">검토 완료</span>
          {" "}<span className="chip c-late">확인 대기</span>
          {overtimeLines(group)}
          <div className="row" style={{ marginTop: 8 }}>
            <button onClick={() => onPrintOvertime(group.items[0])}>내역서 인쇄·PDF</button>
            {canDecide && <button className="primary" disabled={busy === key}
              onClick={() => confirmOvertimeAll(group)}>한 번에 전체 확인 (원장 도장)</button>}
          </div>
        </div>;
      })}
      {!canDecide && overtimeGroups.length > 0 &&
        <p className="muted">초과근무 최종 확인 도장은 최종 결재자(원장) 또는 대리 관리자만 찍을 수 있어요</p>}
    </div>

    <div className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h3 style={{ margin: 0 }}>승인완료된 서류</h3>
        <button aria-expanded={showApproved} onClick={() => setShowApproved(!showApproved)}>
          {showApproved ? "접기" : "펼치기"}</button>
      </div>
      <p className="muted">최근 승인한 것부터 보여요. 승인 취소를 누르면 승인 대기로 돌아가서
        다시 승인·반려할 수 있어요 (초과근무는 확인 대기로 돌아가요).</p>
      {showApproved && <>
        <h4>휴가·출장 승인완료 ({approvedRequests.length}건)</h4>
        {approvedRequests.length === 0 && <p className="muted">승인 완료된 신청이 없어요</p>}
        {approvedRequests.map((r: any) => {
          const emp = empOf(r.employee_id);
          const docLocked = requestDocumentLocked(documentApprovals, r.start_date, r.end_date);
          const key = `cancel-request:${r.id}`;
          return <div key={r.id} style={{ borderTop: "1px solid #f3e8d2", padding: "10px 0" }}>
            {requestBody(r)}
            {docLocked && <div className="muted">그 달 출근부·근무상황부가 결재 대기·승인 완료라
              승인 취소를 할 수 없어요. 먼저 그 서류 결재를 반려하거나 잠금을 해제해주세요</div>}
            <div className="row" style={{ marginTop: 8 }}>
              <button onClick={() => onPrintRequest(r)}>신청서 인쇄·PDF</button>
              {canDecide && <button disabled={docLocked || busy === key}
                onClick={() => cancelApproval(key, "undo_request_approval", { p_id: r.id },
                  `${emp?.name || ""}님 ${TYPE_LABEL[r.type] || r.type} 신청 승인을 취소하고 승인 대기로 되돌릴까요?`,
                  "승인을 취소했어요. 승인 대기로 돌아갔어요")}>
                {busy === key ? "취소 중…" : "승인 취소"}</button>}
            </div>
          </div>;
        })}

        <h4>운영일지 승인완료 ({approvedOperation.length}건)</h4>
        {approvedOperation.length === 0 && !operationError &&
          <p className="muted">승인 완료된 운영일지가 없어요</p>}
        {approvedOperation.map((w: any) => {
          const submitter = empOf(w.submitted_by);
          const key = `cancel-operation:${w.week_start}`;
          return <div key={w.week_start} style={{ borderTop: "1px solid #f3e8d2", padding: "10px 0" }}>
            <b>{w.week_start} ({weekday(w.week_start)}) ~ {addDays(w.week_start, 5)} ({weekday(addDays(w.week_start, 5))})</b>
            {" "}<span className="chip c-present">승인완료</span>
            <div className="muted">
              {submitter ? <><b>{submitter.name}</b> {submitter.position}님이 </> : ""}
              {fmtAt(w.submitted_at)}에 결재 올렸어요
              {w.decided_at ? ` · 승인일 ${fmtAt(w.decided_at)}` : ""}</div>
            <div className="row" style={{ marginTop: 8 }}>
              {canViewOperation &&
                <button onClick={() => onOpenOperation(w.week_start)}>운영일지에서 보기</button>}
              {canDecide && <button disabled={busy === key}
                onClick={() => cancelApproval(key, "undo_operation_week_approval",
                  { p_week_start: w.week_start },
                  "이 주 운영일지 승인을 취소하고 결재 대기로 되돌릴까요?",
                  "운영일지 승인을 취소했어요. 결재 대기로 돌아갔어요")}>
                {busy === key ? "취소 중…" : "승인 취소"}</button>}
            </div>
          </div>;
        })}

        <h4>월별 출근부·근무상황부 승인완료 ({approvedDocuments.length}건)</h4>
        {approvedDocuments.length === 0 && !documentError &&
          <p className="muted">승인 완료된 출근부·근무상황부가 없어요</p>}
        {approvedDocuments.map((doc: any) => {
          const submitter = empOf(doc.submitted_by);
          const label = DOCUMENT_LABEL[doc.doc_type as keyof typeof DOCUMENT_LABEL] || doc.doc_type;
          const [y, m] = doc.month.split("-").map(Number);
          const key = `cancel-document:${doc.doc_type}:${doc.month}`;
          return <div key={key} style={{ borderTop: "1px solid #f3e8d2", padding: "10px 0" }}>
            <b>{y}년 {m}월 {label}</b>
            {" "}<span className="chip c-present">승인완료</span>
            <div className="muted">
              {submitter ? <><b>{submitter.name}</b> {submitter.position}님이 </> : ""}
              {fmtAt(doc.submitted_at)}에 결재 올렸어요
              {doc.decided_at ? ` · 승인일 ${fmtAt(doc.decided_at)}` : ""}</div>
            <div className="row" style={{ marginTop: 8 }}>
              <button onClick={() => onOpenDocument(doc.doc_type, doc.month)}>
                {label}에서 보기</button>
              {canDecide && <button disabled={busy === key}
                onClick={() => cancelApproval(key, "undo_document_approval",
                  { p_doc_type: doc.doc_type, p_month: doc.month },
                  `${y}년 ${m}월 ${label} 승인을 취소하고 결재 대기로 되돌릴까요?`,
                  `${label} 승인을 취소했어요. 결재 대기로 돌아갔어요`)}>
                {busy === key ? "취소 중…" : "승인 취소"}</button>}
            </div>
          </div>;
        })}

        <h4>초과근무 확인완료 ({overtimeApprovedGroups.length}건)</h4>
        {overtimeApprovedGroups.length === 0 && !overtimeError &&
          <p className="muted">확인 완료된 초과근무가 없어요</p>}
        {overtimeApprovedGroups.map((group: any) => {
          const emp = empOf(group.employee_id);
          const [y, m] = group.month.split("-").map(Number);
          const key = `cancel-overtime:${group.employee_id}:${group.month}`;
          return <div key={key} style={{ borderTop: "1px solid #f3e8d2", padding: "10px 0" }}>
            <b>{emp?.name || "직원"}</b> <span className="muted">{emp?.position}</span>
            {" "}{y}년 {m}월 초과근무 {group.items.length}줄
            {" "}<span className="chip c-present">확인완료</span>
            {overtimeLines(group)}
            <div className="row" style={{ marginTop: 8 }}>
              <button onClick={() => onPrintOvertime(group.items[0])}>내역서 인쇄·PDF</button>
              {canDecide && <button disabled={busy === key}
                onClick={() => cancelApproval(key, "unset_overtime_confirmed_all",
                  { p_employee_id: group.employee_id, p_month: group.month },
                  `${emp?.name || ""}님 ${y}년 ${m}월 초과근무 ${group.items.length}줄 확인 도장을 취소할까요?`,
                  "초과근무 확인 도장을 취소했어요. 확인 대기로 돌아갔어요")}>
                {busy === key ? "취소 중…" : "확인 취소"}</button>}
            </div>
          </div>;
        })}
        {!canDecide &&
          <p className="muted">승인·확인 취소는 최종 결재자(원장) 또는 대리 관리자만 할 수 있어요</p>}
      </>}
    </div>

    {canProxy && <>
    <div className="card">
      <h3>기간 정해서 한 번에 뽑기</h3>
      <p className="muted">한 달치 결재가 다 끝나면 기간을 정해서 모든 선생님 승인완료 서류를
        한 번에 인쇄·PDF로 뽑을 수 있어요. 신청서 → 초과근무 → 운영일지 → 출근부·근무상황부
        순서로 나오고, 가로 양식(운영일지·출근부)은 자동으로 가로로 나와요.
        승인 대기·반려 건은 빠지고, 초과근무는 확인완료된 선생님·월만 들어가요
        (그 달에 아직 확인 안 된 줄이 있으면 그 줄은 확인 도장 없이 나와요).</p>
      <div className="row">
        <button onClick={() => { const r = monthRange(0); setBatchFrom(r.from); setBatchTo(r.to); }}>이번 달</button>
        <button onClick={() => { const r = monthRange(-1); setBatchFrom(r.from); setBatchTo(r.to); }}>지난달</button>
      </div>
      <div className="grid2" style={{ marginTop: 8 }}>
        <div><label>시작일</label><input type="date" value={batchFrom}
          onChange={e => setBatchFrom(e.target.value)} /></div>
        <div><label>종료일</label><input type="date" min={batchFrom} value={batchTo}
          onChange={e => setBatchTo(e.target.value)} /></div>
      </div>
      {!batchValid && <p className="err">종료일은 시작일보다 빠를 수 없어요</p>}
      <div style={{ marginTop: 8 }}>
        {batchOptions.map(([key, label, hint]) =>
          <label key={key} style={{ display: "flex", gap: 8, alignItems: "center",
            margin: "6px 0", fontSize: 14, color: "inherit" }}>
            <input type="checkbox" style={{ width: "auto" }} checked={!!batchTypes[key]}
              onChange={e => setBatchTypes({ ...batchTypes, [key]: e.target.checked })} />
            <span style={{ flex: 1 }}>{label} <span className="muted">({hint})</span></span>
            <b>{batchCounts[key as keyof typeof batchCounts]}건</b>
          </label>)}
      </div>
      {batchValid && batchPendingTotal > 0 &&
        <p className="muted">이 기간에 아직 결재 안 끝난 건이 {batchPendingTotal}건 있어요
          (휴가·출장 {batchPending.requests} · 초과근무 {batchPending.overtime} ·
          운영일지 {batchPending.operation} · 출근부·근무상황부 {batchPending.documents}).
          그 건들은 이번 뽑기에서 빠져요.</p>}
      {batchValid && batchTotal === 0 &&
        <p className="muted">이 기간에 뽑을 승인완료 서류가 없어요</p>}
      <div className="row" style={{ marginTop: 8 }}>
        <button className="primary" disabled={!batchValid || batchTotal === 0 || batchBusy}
          onClick={printBatch}>
          {batchBusy ? "모으는 중…" : `승인완료 ${batchTotal}건 한 번에 인쇄·PDF`}</button>
      </div>
      <p className="muted">인쇄 창에서 머리글/바닥글 체크를 해제해주세요.
        종이가 많이 나올 수 있으니 미리보기에서 장수를 먼저 확인해주세요.</p>
    </div>
    </>}
  </div>;
}
