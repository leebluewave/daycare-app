"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { DOCUMENT_LABEL, DocumentApproval, DocumentType, OPERATION_STATUS_LABEL,
  OperationStatus, findDocumentApproval } from "@/lib/logic";

// 월별 출근부·근무상황부 월 단위 결재 컨트롤.
// 담당(이효숙, 지정 관리자)이 결재 올리고 최종 결재자(원장)가 승인/반려한다.
// 급할 때는 지정 관리자(Lee)가 대리로 승인/반려할 수 있고 도장은 원장 도장으로 찍힌다.
// 결재 대기·승인 완료 달은 서버 트리거가 원본 기록 수정을 막는다.
export default function DocumentApprovalBar({ docType, month, approvals, loadError,
  employees, canSubmit, canDecide, reload, setMsg }: {
  docType: DocumentType; month: string; approvals: DocumentApproval[];
  loadError?: boolean; employees: any[]; canSubmit: boolean;
  canDecide: boolean; reload: () => void; setMsg: (m: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const row = findDocumentApproval(approvals, docType, month);
  const status: OperationStatus = row?.status || "draft";
  const label = DOCUMENT_LABEL[docType];
  const [y, m] = month.split("-").map(Number);
  const empName = (id?: string | null) => employees.find(e => e.id === id)?.name || "";
  const fmtAt = (v?: string | null) => v ? v.slice(0, 16).replace("T", " ") : "";

  async function run(fn: string, args: any, okMsg: string) {
    setBusy(true);
    try {
      const { error } = await supabase.rpc(fn, args);
      if (error) {
        setMsg(/document_approval|schema cache|does not exist/i.test(error.message)
          ? "결재 기능을 쓰려면 Supabase SQL Editor에서 migration.sql을 다시 실행해주세요"
          : error.message);
        return;
      }
      setMsg(okMsg);
      reload();
    } finally { setBusy(false); }
  }
  const args = { p_doc_type: docType, p_month: month };

  return <div style={{ marginTop: 8 }}>
    <div className="row" style={{ alignItems: "center" }}>
      <b>{y}년 {m}월 {label} 결재</b>
      <span className={`chip ${status === "approved" ? "c-present"
        : status === "pending" ? "c-late"
        : status === "rejected" ? "c-family" : "c-none"}`}>
        {OPERATION_STATUS_LABEL[status]}</span>
      {(status === "draft" || status === "rejected") && canSubmit &&
        <button className="primary" disabled={busy} onClick={() => {
          if (confirm(`${y}년 ${m}월 ${label}를 결재 올릴까요? 올린 뒤에는 승인·반려 전까지 그 달 기록을 수정할 수 없어요`))
            run("submit_document_approval", args,
              "결재 올렸어요. 최종 결재자 승인을 기다려주세요");
        }}>결재 올리기</button>}
      {status === "pending" && canDecide && <>
        <button className="primary" disabled={busy} onClick={() => {
          if (confirm(`${y}년 ${m}월 ${label}를 승인할까요?`))
            run("decide_document_approval", { ...args, p_approve: true }, "승인했어요");
        }}>승인</button>
        <button disabled={busy} onClick={() => {
          if (confirm(`${y}년 ${m}월 ${label}를 반려할까요?`))
            run("decide_document_approval", { ...args, p_approve: false },
              "반려했어요. 담당이 수정해서 다시 올릴 수 있어요");
        }}>반려</button>
      </>}
      {status === "pending" && canSubmit &&
        <button disabled={busy} onClick={() =>
          run("withdraw_document_approval", args, "결재 올리기를 취소했어요")}>
          결재 올리기 취소</button>}
      {status === "approved" && canSubmit &&
        <button disabled={busy} onClick={() => {
          if (confirm("수정 잠금을 해제할까요? 작성 중 상태로 돌아가고 원장 도장은 사라져요"))
            run("unlock_document_approval", args,
              "잠금을 해제했어요. 수정 후 다시 결재 올려주세요");
        }}>수정 잠금 해제</button>}
    </div>
    {loadError && <p className="err">결재 상태를 불러오지 못했어요.
      Supabase SQL Editor에서 migration.sql을 다시 실행한 뒤 새로고침해주세요.</p>}
    {status === "pending" && <p className="muted">
      {empName(row?.submitted_by)}님이 {fmtAt(row?.submitted_at)}에 결재 올렸어요.
      {canDecide ? " 내용을 확인하고 승인 또는 반려해주세요 (도장은 원장 도장)"
        : " 최종 결재자 승인을 기다리는 중이라 그 달 기록을 수정할 수 없어요"}</p>}
    {status === "approved" && <p className="muted">
      {empName(row?.decided_by)}님이 {fmtAt(row?.decided_at)}에 승인했어요.
      그 달 기록은 수정이 잠겨 있어요{canSubmit ? " (관리자만 해제 가능)" : ""}</p>}
    {status === "rejected" && <p className="muted">
      {empName(row?.decided_by)}님이 {fmtAt(row?.decided_at)}에 반려했어요.
      수정해서 다시 결재 올려주세요</p>}
    {(status === "draft" || status === "rejected") && !canSubmit &&
      <p className="muted">결재 올리기는 담당(이효숙)만 할 수 있어요</p>}
  </div>;
}
