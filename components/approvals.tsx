"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { DOCUMENT_LABEL, TYPE_LABEL, addDays, remainingLeave, requestDocumentLocked, weekday, won } from "@/lib/logic";
import { AttachmentList } from "@/components/attachments";
import { actualHoursOf } from "@/components/overtime";

// 승인관리: 승인 대기 휴가·출장 신청, 운영일지 주간 결재,
// 월별 출근부·근무상황부 월 단위 결재를 한곳에 모아 본다.
// 메뉴는 기본적으로 지정 관리자(이효숙)와 최종 결재자(원장)만 보고,
// '승인관리 보기' 권한을 받은 직원도 볼 수 있다 (page.tsx에서 게이트).
// 최종 승인·운영일지 결재는 최종 결재자(원장) 본인 또는 지정 관리자(Lee)가 대리로 할 수 있다.
// 대리로 결재해도 도장은 원장 도장으로 찍힌다. 신청 반려는 신청 승인 권한자도 가능 (서버 RPC가 최종 판정).
export default function Approvals({ requests, employees, me, settings, perm,
  operationPending, operationError, canViewOperation,
  documentPending, documentError, documentApprovals, onOpenDocument,
  attachments, attachmentsError, overtimePending, overtimeError, onPrintOvertime,
  onDecideRequest, onPrintRequest, onOpenOperation, reload, setMsg, canProxy }: any) {
  const [busy, setBusy] = useState("");
  const isFinal = settings.final_approver_id === me.id;
  // 원장 본인 또는 지정 관리자(Lee)가 급할 때 대리로 최종 결재 (도장은 원장 도장)
  const canDecide = isFinal || !!canProxy;
  const canReject = !!perm.approve || canDecide;
  const empOf = (id: string) => employees.find((e: any) => e.id === id);
  const fmtAt = (v: string) => v ? v.slice(0, 16).replace("T", " ") : "";
  const pending = requests.filter((r: any) => r.status === "pending")
    .sort((a: any, b: any) => a.start_date.localeCompare(b.start_date)
      || String(a.created_at).localeCompare(String(b.created_at)));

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

  // 초과근무 최종 확인(원장 도장): 검토(Lee)가 끝난 줄들을 직원·월 단위로
  // 한 번에 전체 확인 칸에 도장 찍는다
  const overtimeGroups = Object.values((overtimePending || []).reduce(
    (acc: Record<string, any>, item: any) => {
      const k = `${item.employee_id}:${item.month}`;
      (acc[k] = acc[k] || { employee_id: item.employee_id, month: item.month,
        data: item.data, items: [] }).items.push(item);
      return acc;
    }, {})) as any[];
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

  return <div>
    <div className="card">
      <h3>승인관리</h3>
      <div className="row">
        <span className="chip c-late">휴가·출장 승인 대기 {pending.length}건</span>
        <span className="chip c-late">운영일지 결재 대기 {operationPending.length}건</span>
        <span className="chip c-late">출근부·근무상황부 결재 대기 {(documentPending || []).length}건</span>
        <span className="chip c-late">초과근무 확인 대기 {overtimeGroups.length}건</span>
      </div>
      <p className="muted">최종 승인은 최종 결재자(원장)가 하고, 급할 때는 지정 관리자도 대리로 할 수 있어요 (도장은 원장 도장).
        {canDecide ? " 승인·반려 버튼으로 바로 결재해주세요."
          : " 승인 대기 건을 확인하는 화면이에요."}</p>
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
        <b>{emp?.name || "직원"}</b> <span className="muted">{emp?.position}</span>
        {" "}<span className="chip c-late">{TYPE_LABEL[r.type] || r.type}</span>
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
        const range = (a: string, b: string) => a || b ? `${a || ""}~${b || ""}` : "-";
        return <div key={key} style={{ borderTop: "1px solid #f3e8d2", padding: "10px 0" }}>
          <b>{emp?.name || "직원"}</b> <span className="muted">{emp?.position}</span>
          {" "}{y}년 {m}월 초과근무 {group.items.length}줄
          {" "}<span className="chip c-present">검토 완료</span>
          {" "}<span className="chip c-late">확인 대기</span>
          {group.items.map((item: any) => {
            const e = item.entry || {};
            const hours = actualHoursOf(e);
            return <div key={item.date} className="muted">
              {item.date} ({weekday(item.date)}) · 계획 {range(e.planStart, e.planEnd)}
              {" "}· 인정 {range(e.recogStart, e.recogEnd)}
              {hours !== null ? ` · 실적 ${hours}시간` : ""}
              {(e.content || e.planContent) ? ` · ${e.content || e.planContent}` : ""}
            </div>;
          })}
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
  </div>;
}
