"use client";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { DocumentApproval, Employee, LeaveRequest, POSITIONS, RequestAttachment, Settings, TYPE_LABEL, addDays, calcTrip,
  adminManager, documentLocked, findDocumentApproval, findLeaveDateConflict, operationManager, remainingLeave, requestDays, SINGLE_DAY_TYPES,
  requestDocumentLocked, sortEmployees, todayStr, weekday, won } from "@/lib/logic";
import { LeaveForm, MonthlySheet, OperationLog, TripExpenseSheet, TripForm, WorkLog } from "@/components/print";
import Admin from "@/components/admin";
import Operation from "@/components/operation";
import Schedule from "@/components/schedule";
import LeaveLedger from "@/components/leave-ledger";
import Approvals from "@/components/approvals";
import Overtime, { OvertimePrint } from "@/components/overtime";
import Payroll from "@/components/payroll";
import DocumentApprovalBar from "@/components/document-approval";
import { AttachmentList, EVIDENCE_ACCEPT, EVIDENCE_BUCKET, EVIDENCE_NOTICE,
  checkEvidenceFiles, fmtBytes, uploadEvidence } from "@/components/attachments";

const LEAVE_TYPES = ["annual","am_half","pm_half","hourly","unpaid","family_event","sick","official","maternity","trip"];

const DEFAULT_SETTINGS: Settings = {
  center_name: "충남경찰청어린이집",
  center_address: "충청남도 예산군 삽교읍 청사로 201",
  final_approver_id: null,
  operation_manager_id: null,
  admin_manager_id: null,
  class_names: ["봄","여름","가을","겨울"],
  class_sizes: { "봄": 10, "여름": 11, "가을": 8, "겨울": 21 },
  airkorea_station: "삽교읍",
  app_link: "https://daycare-app-swart.vercel.app",
  workday_hours: 8,
  expense_rates: { localUnder4:10000, localOver4:15000, dailyDirector:20000,
    dailyTeacher:15000, dailyOther:15000, mealDirector:8000, mealTeacher:7000,
    mealOther:7000, lodging:40000, car50:20000, car90:30000, car130:40000, carOver130:50000 },
};

export default function Home() {
  const [user, setUser] = useState<any>(null);
  const [me, setMe] = useState<Employee | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [attendance, setAttendance] = useState<any[]>([]);
  const [duty, setDuty] = useState<any[]>([]);
  const [priv, setPriv] = useState<any>({});
  const [privAll, setPrivAll] = useState<any[]>([]);
  const [targetId, setTargetId] = useState<string>("");
  const [tab, setTab] = useState("today");
  const [drawer, setDrawer] = useState(false);
  const [date, setDate] = useState(todayStr());
  const [month, setMonth] = useState(todayStr().slice(0,7));
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [printNode, setPrintNode] = useState<any>(null);
  const [printSelected, setPrintSelected] = useState<Record<string, boolean>>({});
  const [reqFilter, setReqFilter] = useState<"all"|"leave"|"trip">("all");
  const [reqMonth, setReqMonth] = useState("");
  const [form, setForm] = useState<any>(null);
  const [operationPending, setOperationPending] = useState<any[]>([]);
  const [operationApproved, setOperationApproved] = useState<any[]>([]);
  const [operationPendingError, setOperationPendingError] = useState(false);
  const [documentApprovals, setDocumentApprovals] = useState<DocumentApproval[]>([]);
  const [documentApprovalError, setDocumentApprovalError] = useState(false);
  const [operationWeek, setOperationWeek] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<RequestAttachment[]>([]);
  const [attachmentsError, setAttachmentsError] = useState(false);
  const [overtimeRows, setOvertimeRows] = useState<any[]>([]);
  const [overtimeError, setOvertimeError] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // 중복 연차 신청 안내 팝업 (신청서 팝업 위에 겹쳐 뜬다)
  const [duplicatePopup, setDuplicatePopup] = useState("");
  const [showWorklogPreview, setShowWorklogPreview] = useState(true);

  const loadBusyRef = useRef(false);
  const loadAgainRef = useRef(false);
  const load = useCallback(async () => {
    // 불러오는 중에 다시 불러오기를 눌러도 조회가 겹쳐서 서로 덮어쓰지 않게 한다.
    if (loadBusyRef.current) { loadAgainRef.current = true; return; }
    loadBusyRef.current = true;
    setLoading(true);
    // 응답이 영원히 오지 않으면 오류 화면에서 다시 시도할 수 있게 25초에서 끊는다.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    const timeoutError = () => new Error(
      "서버 응답이 늦어서 불러오기를 멈췄어요. 인터넷 연결을 확인하고 다시 불러오기를 눌러주세요.");
    try {
      // getUser()는 매번 인증 서버를 한 번 더 거친다. 저장된 세션을 먼저 읽고,
      // 실제 데이터 조회에서 서버(RLS)가 토큰을 검증하게 해서 첫 진입을 줄인다.
      const { data: { session }, error: authError } = await Promise.race([
        supabase.auth.getSession(),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener("abort", () => reject(timeoutError()));
        }),
      ]);
      if (authError) setLoadError(`로그인 정보를 확인하지 못했어요: ${authError.message}`);
      const user = session?.user || null;
      setUser(user); if (!user) { return; }
      // 초대 코드 연결 전 선생님은 본인 행 하나만 확인한다. 예전에는 연결 화면이
      // 뜨기 전에도 출근·신청·첨부·초과근무 등 10개 조회를 모두 기다렸다.
      const mineRes = await supabase.from("employees").select("*")
        .eq("auth_user_id", user.id).eq("active", true)
        .abortSignal(controller.signal).maybeSingle();
      if (controller.signal.aborted) throw timeoutError();
      if (mineRes.error) {
        // 연결 여부 자체를 확인 못 한 것이므로 초대 코드 화면이 아니라 오류 카드로 보낸다.
        throw new Error(`연결 상태를 확인하지 못했어요: ${mineRes.error.message}`);
      }
      if (!mineRes.data) {
        setMe(null);
        setEmployees([]);
        setSettings(DEFAULT_SETTINGS);
        setLoadError("");
        return;
      }
      const [emp, set, req, att, du, pr, op, doc, ev, ot] = await Promise.all([
        supabase.from("employees").select("*").eq("active", true).order("created_at").abortSignal(controller.signal),
        supabase.from("settings").select("*").eq("id", 1).abortSignal(controller.signal).maybeSingle(),
        supabase.from("leave_requests").select("*").order("created_at", { ascending: false }).abortSignal(controller.signal),
        supabase.from("attendance").select("*").abortSignal(controller.signal),
        supabase.from("duty_assignments").select("*").abortSignal(controller.signal),
        supabase.from("employee_private").select("*").abortSignal(controller.signal),
        // 운영일지 결재 대기·승인 완료 (승인관리용). migration 재실행 전이면 status 열이 없어 오류가 나는데,
        // 그때는 승인관리 화면에만 안내를 띄우고 나머지는 정상 동작하게 한다.
        supabase.from("operation_weeks")
          .select("week_start,status,submitted_by,submitted_at,decided_by,decided_at")
          .in("status", ["pending", "approved"]).order("week_start").abortSignal(controller.signal),
        // 월별 출근부·근무상황부 결재 상태. migration 재실행 전이면 표가 없어
        // 오류가 나는데, 그때는 해당 화면에만 안내를 띄우고 나머지는 정상 동작하게 한다.
        supabase.from("document_approvals")
          .select("doc_type,month,status,submitted_by,submitted_at,decided_by,decided_at")
          .order("month").abortSignal(controller.signal),
        // 출장 증빙서류 목록. migration 재실행 전이면 표가 없어 오류가 나는데,
        // 그때는 첨부 안내만 띄우고 나머지는 정상 동작하게 한다.
        supabase.from("request_attachments").select("*").order("created_at").abortSignal(controller.signal),
        // 초과근무 확인 대기 (승인관리용). migration 재실행 전이면 표가 없어
        // 오류가 나는데, 그때는 승인관리·초과근무 화면에만 안내를 띄운다.
        supabase.from("overtime_months").select("employee_id,month,data,updated_at")
          .order("month").abortSignal(controller.signal),
      ]);
      if (controller.signal.aborted) throw timeoutError();
      setOperationPending(op.error ? [] : (op.data || []).filter((w: any) => w.status === "pending"));
      setOperationApproved(op.error ? [] : (op.data || []).filter((w: any) => w.status === "approved"));
      setOperationPendingError(!!op.error);
      setDocumentApprovals(doc.error ? [] : ((doc.data || []) as DocumentApproval[]));
      setDocumentApprovalError(!!doc.error);
      setAttachments(ev.error ? [] : ((ev.data || []) as RequestAttachment[]));
      setAttachmentsError(!!ev.error);
      setOvertimeRows(ot.error ? [] : (ot.data || []));
      setOvertimeError(!!ot.error);
      const errors = [emp, set, req, att, du, pr]
        .map(r => r.error?.message).filter(Boolean) as string[];
      if (!set.data) {
        errors.unshift(set.error
          ? "어린이집 설정을 불러오지 못했어요. Supabase에서 Data API가 켜져 있는지, migration.sql을 실행했는지 확인해주세요. 일단 기본 설정으로 진행합니다."
          : "어린이집 설정 행이 없어요. Supabase SQL Editor에서 migration.sql을 다시 실행해주세요. 일단 기본 설정으로 진행합니다.");
      }
      setLoadError(errors.join(" / "));
      const emps = sortEmployees((emp.data || []) as Employee[]);
      setEmployees(emps);
      setSettings(set.data ? { ...DEFAULT_SETTINGS, ...set.data } : DEFAULT_SETTINGS);
      setRequests(req.data || []);
      setAttendance(att.data || []); setDuty(du.data || []);
      const mine = emps.find(e => e.auth_user_id === user.id) || (mineRes.data as Employee);
      setMe(mine);
      setPrivAll(pr.data || []);
      setPriv((pr.data || []).find((p:any)=>p.employee_id===mine?.id) || {});
    } catch (e: any) {
      // 실제 원인을 그대로 보여준다. 이미 불러온 화면이 있으면 그 화면을 유지하고
      // 상단 안내로만 알리고, 첫 진입이면 아래 오류 카드가 뜬다.
      setLoadError(e?.message || `데이터를 불러오지 못했어요: ${e}`);
    } finally {
      clearTimeout(timer);
      loadBusyRef.current = false;
      setLoading(false);
      if (loadAgainRef.current) { loadAgainRef.current = false; load(); }
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (printNode) { const t=setTimeout(()=>window.print(),200); return ()=>clearTimeout(t); } }, [printNode]);

  // 로그인 직후에는 user가 먼저 잡히고 settings는 조회가 끝나야 잡힌다.
  // 그 사이에 오류 카드를 띄우면 로그인할 때마다 오류가 뜬 것처럼 보인다.
  if (loading && !settings) return <div className="wrap"><p>불러오는 중…</p></div>;
  if (!user) return <Auth done={load} loadError={loadError} />;
  if (!settings) return <div className="wrap"><div className="card" style={{maxWidth:460,margin:"40px auto"}}>
    <h3>데이터를 불러오지 못했어요</h3>
    <p className="err">{loadError || "Supabase Data API가 켜져 있는지, migration.sql을 실행했는지 확인해주세요."}</p>
    <div className="row"><button className="primary" disabled={loading} onClick={load}>
      {loading ? "불러오는 중…" : "다시 불러오기"}</button>
      <button onClick={async()=>{await supabase.auth.signOut(); location.reload();}}>로그아웃</button></div>
  </div></div>;
  if (!me) return <Join reload={load} loadError={loadError} />;

  const perm = me.permissions || ({} as any);
  const approver = employees.find(e => e.id === settings.final_approver_id) || null;
  const empOf = (id:string) => employees.find(e=>e.id===id);
  // 전 직원 대리 관리는 지정 관리자(이효숙) 한 명만 가능. staff 권한이 있어도 안 된다.
  const manager = adminManager(settings, employees);
  const canProxy = !!manager && manager.id === me.id;
  // 승인관리는 기본적으로 지정 관리자(이효숙)와 최종 결재자(원장)만 본다.
  // 다른 직원은 '승인관리 보기' 권한을 받아야 볼 수 있다.
  const isFinalApprover = settings.final_approver_id === me.id;
  // 최종 결재는 원장 본인 또는 지정 관리자(Lee)가 급할 때 대리로 가능. 도장은 원장 도장.
  const canDecideFinal = isFinalApprover || canProxy;
  const canSeeApprovals = canProxy || isFinalApprover || !!perm.approvals;
  // 연차대장: 전 직원 대장은 지정 관리자(Lee)와 최종 결재자(원장)만 본다.
  // 직원·설정 관리/근무상황부 인쇄 권한이 있어도 전 직원 연차는 열리지 않는다.
  // (그 권한을 받은 선생님에게 다른 사람 연차까지 보이던 문제 방지)
  // 그 외 직원은 '내 연차대장 보기' 권한이 있을 때 본인 것만 본다.
  const canSeeAllLedger = !!(canProxy || isFinalApprover);
  // 운영일지·근무상황부 조회는 연결된 누구나 가능하다.
  // 작성·수정·인쇄는 기존 권한자(운영일지 작성/근무상황부 인쇄·관리자·담당·최종 결재자)만 가능하다.
  const opManager = operationManager(settings, employees);
  const canEditOperation = !!(perm.operation || perm.staff || canProxy || opManager?.id === me.id);
  const canPrintOperation = canEditOperation || isFinalApprover;
  const canPrintWorklog = !!(perm.worklog || perm.staff || canProxy || isFinalApprover);
  // 근무상황부 조회를 위해 승인된 신청은 모두 불러오지만, 휴가·출장 목록에서는
  // 권한 없는 직원에게 다른 사람 신청 카드(인쇄 버튼 포함)를 보여주지 않는다.
  const canSeeAllRequests = !!(perm.approve || perm.approvals || perm.attendance || perm.worklog || perm.staff || canProxy || isFinalApprover);
  const visibleRequests = canSeeAllRequests ? requests : requests.filter(r => r.employee_id === me.id);
  const shownRequests = visibleRequests.filter(r =>
    (reqFilter === "all" || (reqFilter === "trip" ? r.type === "trip" : r.type !== "trip"))
    && (!reqMonth || r.start_date.slice(0, 7) === reqMonth));
  const canSeeLedger = canSeeAllLedger || !!perm.ledger;
  const documentPending = documentApprovals.filter(d => d.status === "pending");
  // 초과근무 흐름: 작성 → 검토(Lee 도장) → 확인(원장 도장). 검토 끝난 것만 확인 대기다.
  const overtimePending = overtimeRows.flatMap((row: any) =>
    Object.entries(row.data?.entries || {})
      .filter(([, e]: any) => e?.reviewed && !e?.confirmed)
      .map(([date, entry]: any) => ({ employee_id: row.employee_id,
        month: row.month, date, entry, data: row.data })))
    .sort((a: any, b: any) => a.date.localeCompare(b.date));
  // 초과근무 확인 완료 (승인관리에서 따로 표시하고 확인 취소도 할 수 있다)
  const overtimeApproved = overtimeRows.flatMap((row: any) =>
    Object.entries(row.data?.entries || {})
      .filter(([, e]: any) => e?.confirmed)
      .map(([date, entry]: any) => ({ employee_id: row.employee_id,
        month: row.month, date, entry, data: row.data })))
    .sort((a: any, b: any) => b.date.localeCompare(a.date));
  const overtimePendingGroups = new Set(
    overtimePending.map((i: any) => `${i.employee_id}:${i.month}`)).size;
  const pendingCount = requests.filter(r => r.status === "pending").length
    + operationPending.length + documentPending.length + overtimePendingGroups;
  // 인쇄 결재 칸: 승인 완료일 때만 원장 도장 (승인한 사람 도장 우선)
  const docApprovalPrint = (docType: "monthly_attendance" | "work_log", m: string) => {
    const row = findDocumentApproval(documentApprovals, docType, m);
    // 대리 결재여도 도장은 원장 도장: 최종 결재자 우선
    return { status: row?.status || "draft",
      approver: approver || (row?.decided_by && empOf(row.decided_by)) };
  };
  // 근무상황부는 화면 미리보기와 인쇄·PDF가 같은 양식을 쓰게 한다.
  const workLogForm = <WorkLog month={month} requests={requests} employees={employees}
    approver={approver} settings={settings} approval={docApprovalPrint("work_log", month)} />;
  const monthlyLocked = (m: string) => documentLocked(documentApprovals, "monthly_attendance", m);
  const requestLocked = (r: { start_date: string; end_date: string }) =>
    requestDocumentLocked(documentApprovals, r.start_date, r.end_date);
  const attachmentsOf = (requestId: string) =>
    attachments.filter(a => a.request_id === requestId);
  // 증빙서류는 본인·지정 관리자·최종 결재자·승인관리 보기 권한자만 본다 (서버 정책과 동일).
  const canSeeEvidence = (r: LeaveRequest) =>
    r.employee_id === me.id || canProxy || isFinalApprover || !!perm.approvals;
  const target = (canProxy && empOf(targetId)) || me;
  const myAtt = attendance.find(a => a.employee_id === target.id && a.work_date === date);

  async function setStatus(status: string | null) {
    // 연차 당일에 다시 들어오기 귀찮지 않게 다음날 등 미래 날짜도 미리 체크할 수 있다.
    const future = date > todayStr();
    if (status === null) {
      const { error } = await supabase.from("attendance").delete()
        .eq("employee_id", target.id).eq("work_date", date);
      if (error) setMsg(error.message);
      else if (future) setMsg(`${date} 체크를 지웠어요`);
    } else {
      const { error } = await supabase.from("attendance")
        .upsert({ employee_id: target.id, work_date: date, status });
      if (error) setMsg(error.message);
      else if (target.id !== me!.id)
        setMsg(`${target.name}님 ${date} ${status==="present"?"출근":"지각"}으로 ${future ? "미리 " : ""}체크했어요`);
      else if (future)
        setMsg(`${date} ${status==="present"?"출근":"지각"}으로 미리 체크했어요`);
    }
    load();
  }
  async function toggleDuty(slot: string) {
    const has = duty.some(d=>d.employee_id===target.id && d.work_date===date && d.slot===slot);
    const q = has
      ? supabase.from("duty_assignments").delete()
          .eq("employee_id", target.id).eq("work_date", date).eq("slot", slot)
      : supabase.from("duty_assignments").insert({ employee_id: target.id, work_date: date, slot });
    const { error } = await q;
    if (error) setMsg(error.message);
    load();
  }
  function openForm(type: string, d = date, empId = target.id) {
    setPendingFiles([]);
    setForm({ id: null, employee_id: empId, employee_ids: [empId], status: "pending", type, start_date: d, end_date: d, start_time: type==="hourly"?"09:00":"",
      end_time: type==="hourly"?"10:00":"", reason:"", handover:"",
      trip:{ destination:"", address:"", distanceKm:"", scope:"outside", hoursOver4:true,
        transportMode:"car", actualFare:"", mealCount:0, lodging:false, certificate:false,
        carpool:false, isDriver:true, report:"" } });
  }
  function editForm(r: LeaveRequest) {
    setPendingFiles([]);
    setForm({ id: r.id, employee_id: r.employee_id, employee_ids: [r.employee_id], status: r.status, type: r.type,
      start_date: r.start_date,
      end_date: SINGLE_DAY_TYPES.has(r.type) ? r.start_date : r.end_date,
      start_time: r.type === "hourly" ? (r.start_time || "09:00") : "",
      end_time: r.type === "hourly" ? (r.end_time || "10:00") : "",
      reason: r.reason || "", handover: r.handover || "",
      trip: { destination:"", address:"", distanceKm:"", scope:"outside", hoursOver4:true,
        transportMode:"car", actualFare:"", mealCount:0, lodging:false, certificate:false,
        carpool:false, isDriver:true, report:"", ...(r.trip || {}) } });
  }
  async function submitForm() {
    if (submitting) return;
    const original = form.id ? requests.find(r => r.id === form.id) : null;
    if ((original?.status === "approved" || (canProxy && form.status === "approved"))
      && (requestLocked(form) || (original && requestLocked(original)))) {
      setMsg("결재 대기·승인 완료된 월의 서류에 반영되는 신청은 수정할 수 없어요. 관리자만 잠금을 해제할 수 있어요");
      return;
    }
    if (!form.start_date || !form.end_date || form.end_date < form.start_date) {
      setMsg("종료일은 시작일보다 빠를 수 없어요"); return;
    }
    if (form.type === "hourly" && (!form.start_time || !form.end_time || form.end_time <= form.start_time)) {
      setMsg("시간연차 종료 시간은 시작 시간보다 늦어야 해요"); return;
    }
    const tripEmpIds: string[] = (!form.id && form.type === "trip" && canProxy)
      ? (form.employee_ids || [form.employee_id]) : [form.employee_id];
    if (!tripEmpIds.length) { setMsg("출장자를 한 명 이상 골라주세요"); return; }
    const emp = empOf(tripEmpIds[0]) || me!;
    // 연달아 쉬는 종일 휴가는 기간 신청 한 건(=신청서 한 장)으로 저장한다.
    // 반차·시간연차는 하루만 저장해 출근부에 여러 날 번지지 않게 한다.
    const endDate = SINGLE_DAY_TYPES.has(form.type) ? form.start_date : form.end_date;
    const days = requestDays(form.type, form.start_date, endDate, form.start_time, form.end_time, settings!.workday_hours);
    if (form.type !== "trip" && days <= 0) {
      setMsg("일요일만으로는 휴가를 신청할 수 없어요. 기간을 다시 골라주세요"); return;
    }
    // 같은 사람 같은 날짜 연차 중복 방지 (신청서를 두 번 써도 막는다).
    // 다른 선생님과 같은 날짜인 건 괜찮다. 서버 트리거도 같은 기준으로 막는다.
    if (form.status !== "rejected" && form.status !== "cancelled") {
      const conflict = findLeaveDateConflict(requests, emp.id, form.type, form.start_date, endDate, form.id);
      if (conflict) {
        const when = conflict.start_date === conflict.end_date
          ? conflict.start_date : `${conflict.start_date}~${conflict.end_date}`;
        const who = emp.id !== me!.id ? `${emp.name}님은 ` : "";
        const status = conflict.status === "approved" ? "승인 완료된" : "승인 대기 중인";
        setDuplicatePopup(`${who}이미 ${when}에 ${status} ${TYPE_LABEL[conflict.type] || "연차"} 신청이 있어요. 같은 날짜에는 연차를 또 신청할 수 없어요. 날짜를 바꿔서 다시 신청해주세요.`);
        return;
      }
    }
    const trip = form.type === "trip"
      ? { ...form.trip, calc: calcTrip(emp.position, {...form.trip, startDate: form.start_date, endDate}, settings!.expense_rates) } : {};
    const payload: any = { employee_id: emp.id, type: form.type, start_date: form.start_date,
      end_date: endDate,
      start_time: form.type === "hourly" ? form.start_time : "",
      end_time: form.type === "hourly" ? form.end_time : "", days,
      reason: form.reason, handover: form.handover, trip };
    // 관리자는 대리 작성 시 승인 완료로 바로 등록할 수도 있다.
    if (canProxy && form.status) {
      payload.status = form.status;
      // 대리로 승인 완료로 등록해도 도장은 원장 도장으로 찍히게 최종 결재자를 기록
      payload.decided_by = form.status === "approved" ? (approver?.id || me!.id) : null;
      payload.decided_at = form.status === "approved" ? new Date().toISOString() : null;
    }
    setSubmitting(true);
    try {
      const { data: saved, error } = form.id
        ? await supabase.from("leave_requests").update(payload).eq("id", form.id)
            .select("id").single()
        : await supabase.from("leave_requests").insert(payload).select("id").single();
      if (error || !saved) {
        // 화면에서 못 본 신청과 겹쳐 서버가 막은 경우도 같은 팝업으로 알린다.
        if (error?.message?.includes("같은 날짜에 이미 연차 신청")) {
          setDuplicatePopup(`${error.message}. 날짜를 바꿔서 다시 신청해주세요.`);
        } else setMsg(error?.message || "저장하지 못했어요");
        return;
      }
      // 출장 증빙서류: 신청이 저장된 뒤 골라둔 파일을 올린다.
      let evidenceMsg = "";
      if (form.type === "trip" && pendingFiles.length) {
        const { uploaded, errors } = await uploadEvidence(saved.id, emp.id, me!.id, pendingFiles);
        if (uploaded) evidenceMsg += ` 증빙서류 ${uploaded}개를 첨부했어요.`;
        if (errors.length) evidenceMsg += ` 첨부 실패: ${errors.join(" / ")} 신청을 수정해서 다시 올려주세요.`;
      }
      // 출장자를 여럿 골랐으면 나머지 사람 신청서도 같은 내용으로 한 장씩 만든다.
      const extraNames: string[] = [];
      for (const extraId of tripEmpIds.slice(1)) {
        const extraEmp = empOf(extraId);
        if (!extraEmp) continue;
        const extraPayload = { ...payload, employee_id: extraEmp.id,
          trip: { ...form.trip, calc: calcTrip(extraEmp.position, {...form.trip, startDate: form.start_date, endDate}, settings!.expense_rates) } };
        const { data: extraSaved, error: extraError } = await supabase
          .from("leave_requests").insert(extraPayload).select("id").single();
        if (extraError || !extraSaved) {
          evidenceMsg += ` ${extraEmp.name}님 신청은 저장하지 못했어요${extraError ? `: ${extraError.message}` : ""}.`;
          continue;
        }
        extraNames.push(extraEmp.name);
        if (pendingFiles.length) {
          const { uploaded, errors } = await uploadEvidence(extraSaved.id, extraEmp.id, me!.id, pendingFiles);
          if (uploaded) evidenceMsg += ` ${extraEmp.name}님 증빙서류 ${uploaded}개를 첨부했어요.`;
          if (errors.length) evidenceMsg += ` 첨부 실패: ${errors.join(" / ")}`;
        }
      }
      setPendingFiles([]);
      setForm(null);
      setMsg((form.id ? "수정했어요"
        : extraNames.length ? `${[emp.name, ...extraNames].join("·")}님 출장 신청 ${extraNames.length + 1}건을 등록했어요`
        : emp.id !== me!.id ? `${emp.name}님 신청을 대신 등록했어요`
        : "신청했어요. 최종 결재자 승인을 기다려주세요") + evidenceMsg);
      load();
    } finally { setSubmitting(false); }
  }
  async function decide(r: LeaveRequest, approve: boolean) {
    const { error } = await supabase.rpc("decide_request", { p_id: r.id, p_approve: approve });
    if (error?.message?.includes("같은 날짜에 이미 연차 신청")) {
      setDuplicatePopup(`${error.message}. 겹친 신청 중 한 건을 반려·취소한 뒤 승인해주세요.`);
    } else setMsg(error ? error.message : approve ? "승인했어요" : "반려했어요");
    load();
  }
  function requestFormNode(r: LeaveRequest) {
    const emp = empOf(r.employee_id);
    return r.type === "trip"
      ? <TripForm req={r} emp={emp} approver={approver} settings={settings} />
      : <LeaveForm req={r} emp={emp} approver={approver} settings={settings}
          priv={privAll.find((p:any)=>p.employee_id===r.employee_id) || (r.employee_id===me!.id ? priv : {})} />;
  }
  function printRequest(r: LeaveRequest) { setPrintNode(requestFormNode(r)); }
  // 신청서 여러 장 골라서 한 번에 인쇄 (신청 목록 체크박스)
  function printSelectedRequests() {
    const picked = shownRequests.filter(r => printSelected[r.id])
      .sort((a, b) => a.start_date.localeCompare(b.start_date)
        || String(a.created_at).localeCompare(String(b.created_at)));
    if (!picked.length) { setMsg("인쇄할 신청서를 먼저 골라주세요"); return; }
    setPrintNode(<div className="batch-print">{picked.map(r =>
      <Fragment key={r.id}>{requestFormNode(r)}</Fragment>)}</div>);
  }

  function printExpenseSheets() {
    // 월을 골랐으면 그달 출장 전부, 아니면 체크한 것만 사람별로 묶는다
    const picked = reqMonth
      ? visibleRequests.filter(r => r.type === "trip" && r.start_date.slice(0, 7) === reqMonth)
      : shownRequests.filter(r => r.type === "trip" && printSelected[r.id]);
    if (!picked.length) { setMsg(reqMonth ? "그달 출장 신청이 없어요" : "명세서로 뽑을 출장을 먼저 골라주세요"); return; }
    const byEmp = new Map<string, LeaveRequest[]>();
    picked.forEach(r => byEmp.set(r.employee_id, [...(byEmp.get(r.employee_id) || []), r]));
    setPrintNode(<div className="batch-print">{[...byEmp.entries()].map(([id, reqs]) =>
      <Fragment key={id}><TripExpenseSheet emp={empOf(id)} reqs={reqs} /></Fragment>)}</div>);
  }
  // 기간 정해서 승인완료 서류 한 번에 뽑기 (승인관리에서 호출).
  // 신청서(선생님 순서) → 초과근무(선생님 순서) → 운영일지(주 순서) →
  // 출근부·근무상황부(월 순서)로 한 인쇄 작업에 이어 붙인다.
  // 가로 양식은 globals.css의 .batch-print 규칙이 이름 있는 페이지로 돌려준다.
  async function printBatch({ from, to, types }: any) {
    const overlaps = (a: string, b: string) => a <= to && b >= from;
    const monthOverlaps = (month: string) => {
      const [y, m] = month.split("-").map(Number);
      const last = new Date(y, m, 0).getDate();
      return overlaps(`${month}-01`, `${month}-${String(last).padStart(2, "0")}`);
    };
    const empIndex = (id: string) => {
      const i = employees.findIndex(e => e.id === id);
      return i < 0 ? employees.length : i;
    };
    const nodes: any[] = [];

    if (types.requests) {
      requests.filter(r => r.status === "approved" && overlaps(r.start_date, r.end_date))
        .sort((a, b) => empIndex(a.employee_id) - empIndex(b.employee_id)
          || a.start_date.localeCompare(b.start_date)
          || String(a.created_at).localeCompare(String(b.created_at)))
        .forEach(r => nodes.push(<Fragment key={`req-${r.id}`}>
          {requestFormNode(r)}</Fragment>));
    }
    if (types.overtime) {
      const groups = new Map<string, any>();
      overtimeApproved.forEach((item: any) => {
        const k = `${item.employee_id}:${item.month}`;
        if (!groups.has(k)) groups.set(k, item);
      });
      [...groups.values()].filter((item: any) => monthOverlaps(item.month))
        .sort((a: any, b: any) => empIndex(a.employee_id) - empIndex(b.employee_id)
          || a.month.localeCompare(b.month))
        .forEach((item: any) => nodes.push(
          <Fragment key={`ot-${item.employee_id}-${item.month}`}>
            <OvertimePrint month={item.month} employee={empOf(item.employee_id)}
              data={item.data} reviewer={manager} approver={approver} />
          </Fragment>));
    }
    if (types.operation) {
      // 운영일지 본문(data)은 승인관리 목록에 없어서 뽑을 때만 불러온다.
      const { data: weeks, error } = await supabase.from("operation_weeks")
        .select("week_start,data,status")
        .eq("status", "approved")
        .gte("week_start", addDays(from, -5)).lte("week_start", to)
        .order("week_start");
      if (error) {
        setMsg(`운영일지를 불러오지 못해 일괄 뽑기를 멈췄어요: ${error.message}`);
        return;
      }
      (weeks || []).filter((w: any) => overlaps(w.week_start, addDays(w.week_start, 5)))
        .forEach((w: any) => nodes.push(
          <Fragment key={`op-${w.week_start}`}>
            <OperationLog weekStart={w.week_start} data={w.data || { days: {} }}
              settings={settings} duty={duty} employees={employees}
              approval={{ status: "approved", approver }} />
          </Fragment>));
    }
    if (types.documents) {
      documentApprovals.filter(d => d.status === "approved" && monthOverlaps(d.month))
        .sort((a, b) => a.month.localeCompare(b.month)
          || (a.doc_type === "monthly_attendance" ? -1 : 1))
        .forEach(d => nodes.push(
          <Fragment key={`doc-${d.doc_type}-${d.month}`}>
            {d.doc_type === "monthly_attendance"
              ? <MonthlySheet month={d.month} employees={employees}
                  attendance={attendance} requests={requests} settings={settings}
                  approver={approver}
                  approval={docApprovalPrint("monthly_attendance", d.month)} />
              : <WorkLog month={d.month} requests={requests} employees={employees}
                  approver={approver} settings={settings}
                  approval={docApprovalPrint("work_log", d.month)} />}
          </Fragment>));
    }
    if (!nodes.length) { setMsg("이 기간에 뽑을 승인완료 서류가 없어요"); return; }
    setPrintNode(<div className="batch-print">{nodes}</div>);
  }

  return <>
  <div className="screen wrap">
    <header className="top">
      <button onClick={()=>setDrawer(true)} aria-label="메뉴">☰</button>
      <div style={{display:"flex",alignItems:"center",gap:4,margin:"0 auto",textAlign:"center"}}>
        <img src="/logo.png" alt="경찰 문장" />
        <div><b>{settings.center_name}</b><div className="muted"><b style={{color:"#4a3a28"}}>{me.name}</b> {me.position} · 남은 연차 {remainingLeave(me, requests)}일</div></div>
        <img src="/sprout-logo.png" alt="벼싹 로고" className="sprout" />
      </div>
      <button onClick={async()=>{await supabase.auth.signOut(); location.reload();}}>로그아웃</button>
    </header>
    {loadError && <div className="card"><p className="err">{loadError}</p>
      <button onClick={load}>다시 불러오기</button></div>}
    {msg && <div className="card">{msg}</div>}

    {tab === "today" && <div className="card">
      <div className="row">
        <button onClick={()=>setDate(addDays(date,-1))}>← 전날</button>
        <input type="date" style={{width:170}} value={date}
          onChange={e=>{ if (e.target.value) setDate(e.target.value); }} />
        <button onClick={()=>setDate(addDays(date,1))}>다음날 →</button>
        {date!==todayStr() && <button onClick={()=>setDate(todayStr())}>오늘로 돌아가기</button>}
      </div>
      <h3>{date} ({weekday(date)}) 출근 체크</h3>
      {date > todayStr() &&
        <p className="muted">아직 오지 않은 날이에요. 출근·지각·연차·반차·당직을 미리 체크할 수 있어요.</p>}
      {canProxy && <div className="row" style={{alignItems:"center"}}>
        <label style={{margin:0}}>관리 대상</label>
        <select style={{width:220}} value={target.id} onChange={e=>setTargetId(e.target.value)}>
          {employees.map(e=><option key={e.id} value={e.id}>{e.name} {e.position}{e.id===me.id?" (나)":""}</option>)}
        </select>
        {target.id!==me.id && <span className="muted">{target.name}님 출결·당직·휴가를 대신 관리 중이에요</span>}
      </div>}
      <div className="row">
        <button className={myAtt?.status==="present"?"sel":""} disabled={monthlyLocked(date.slice(0,7))}
          onClick={()=>setStatus("present")}>출근함</button>
        <button className={myAtt?.status==="late"?"sel":""} disabled={monthlyLocked(date.slice(0,7))}
          onClick={()=>setStatus("late")}>지각</button>
        {[["annual","연차"],["am_half","오전반차"],["pm_half","오후반차"],["unpaid","무급"],["family_event","경조"]]
          .map(([t,label])=><button key={t}
            disabled={requestLocked({ start_date: date, end_date: date })}
            onClick={()=>openForm(t)}>{label}</button>)}
        {myAtt && <button disabled={monthlyLocked(date.slice(0,7))}
          onClick={()=>setStatus(null)}>체크 지우기</button>}
      </div>
      {(monthlyLocked(date.slice(0,7)) || requestLocked({ start_date: date, end_date: date })) &&
        <p className="muted">이 달 출근부·근무상황부가 결재 대기·승인 완료라 기록을 수정할 수 없어요</p>}
      <h4>당직</h4><div className="row">
        {(["morning","afternoon"] as const).map(slot=>
          <button key={slot} className={duty.some(d=>d.employee_id===target.id&&d.work_date===date&&d.slot===slot)?"sel":""}
            onClick={()=>toggleDuty(slot)}>{slot==="morning"?"오전 당직":"오후 당직"}</button>)}
      </div>
      <h4 style={{marginBottom:6}}>이날 현황 <span className="muted">({employees.length}명{canProxy?" · 이름을 누르면 그 직원 관리":""})</span></h4>
      {(()=>{
        const statusOf = (e: Employee) => {
          const a = attendance.find(x=>x.employee_id===e.id&&x.work_date===date);
          const r = requests.find(x=>x.employee_id===e.id&&x.start_date<=date&&x.end_date>=date&&x.status!=="cancelled"&&x.status!=="rejected");
          if (r) return { label: TYPE_LABEL[r.type] + (r.status==="pending" ? "·대기" : ""),
            cls: r.type==="annual"||r.type==="hourly" ? "c-annual"
              : r.type==="am_half"||r.type==="pm_half" ? "c-half"
              : r.type==="family_event"||r.type==="maternity" ? "c-family"
              : r.type==="trip" ? "c-trip" : r.type==="sick" ? "c-sick"
              : r.type==="official" ? "c-official" : "c-unpaid",
            group: "leave" };
          if (a?.status==="present") return { label:"출근", cls:"c-present", group:"present" };
          if (a?.status==="late") return { label:"지각", cls:"c-late", group:"late" };
          return { label:"미체크", cls:"c-none", group:"none" };
        };
        const counts = { present:0, late:0, leave:0, none:0 } as Record<string,number>;
        employees.forEach(e=>{ counts[statusOf(e).group]++; });
        return <>
          <div className="today-summary">
            <span className="chip c-present">출근 {counts.present}</span>
            <span className="chip c-late">지각 {counts.late}</span>
            <span className="chip c-annual">휴가·출장 {counts.leave}</span>
            <span className="chip c-none">미체크 {counts.none}</span>
          </div>
          <div className="today-grid">
            {employees.map(e=>{
              const s = statusOf(e);
              const slots = duty.filter(d=>d.employee_id===e.id&&d.work_date===date).map(d=>d.slot);
              return <div key={e.id} className={`today-person${e.id===me.id?" is-me":""}`}
                style={canProxy?{cursor:"pointer",outline:e.id===target.id?"2px solid #d9a441":"none"}:undefined}
                onClick={canProxy?()=>setTargetId(e.id):undefined}
                title={canProxy?"눌러서 이 직원 관리하기":undefined}>
                <div className="today-who">
                  <b>{e.name}</b>
                  <span className="today-pos">{e.position}</span>
                  {slots.includes("morning") && <span className="duty-badge">오전당직</span>}
                  {slots.includes("afternoon") && <span className="duty-badge">오후당직</span>}
                </div>
                <span className={`chip ${s.cls}`}>{s.label}</span>
              </div>;})}
          </div>
        </>;
      })()}
    </div>}

    {tab === "requests" && <div>
      <div className="card"><h3>휴가·출장 신청</h3>
      {canProxy && <div className="row" style={{alignItems:"center"}}>
        <label style={{margin:0}}>신청 대상</label>
        <select style={{width:220}} value={target.id} onChange={e=>setTargetId(e.target.value)}>
          {employees.map(e=><option key={e.id} value={e.id}>{e.name} {e.position}{e.id===me.id?" (나)":""}</option>)}
        </select>
        {target.id!==me.id && <span className="muted">{target.name}님 신청을 대신 작성해요</span>}
      </div>}
      <div className="row">
        {LEAVE_TYPES.map(t=><button key={t} onClick={()=>openForm(t, todayStr())}>{TYPE_LABEL[t]}</button>)}
      </div><p className="muted">인쇄 창에서 머리글/바닥글 체크를 해제해주세요.</p></div>
      <div className="row" style={{alignItems:"center"}}>
        {([["all","전체"],["leave","휴가"],["trip","출장"]] as const).map(([k,label]) =>
          <button key={k} className={reqFilter===k?"primary":""} onClick={()=>setReqFilter(k)}>{label}</button>)}
        <input type="month" style={{width:170}} value={reqMonth}
          onChange={e=>setReqMonth(e.target.value)} />
        {reqMonth && <button onClick={()=>setReqMonth("")}>전체 기간</button>}
        <span className="muted">{shownRequests.length}건</span>
      </div>
      <div className="row" style={{alignItems:"center"}}>
        <button className="primary" disabled={!shownRequests.some(r=>printSelected[r.id])}
          onClick={printSelectedRequests}>
          선택한 신청서 {shownRequests.filter(r=>printSelected[r.id]).length}건 한 번에 인쇄·PDF</button>
        <button onClick={()=>{ setPrintSelected(Object.fromEntries(shownRequests.map(r=>[r.id,true])));
          setPrintNode(<div className="batch-print">{shownRequests.slice()
            .sort((a,b)=>a.start_date.localeCompare(b.start_date))
            .map(r=><Fragment key={r.id}>{requestFormNode(r)}</Fragment>)}</div>); }}>
          전체 선택해서 한 번에 인쇄</button>
        <button onClick={()=>setPrintSelected({})}>선택 해제</button>
        <button onClick={printExpenseSheets}>{reqMonth ? `${Number(reqMonth.slice(5,7))}월 여비명세서 선생님별로 인쇄` : "선택한 출장 여비명세서 인쇄"}</button>
      </div>
      {shownRequests.map(r=><div className="card" key={r.id}>
        <label style={{display:"inline-flex",gap:6,alignItems:"center",marginRight:8}}>
          <input type="checkbox" style={{width:"auto"}} checked={!!printSelected[r.id]}
            onChange={e=>setPrintSelected({...printSelected,[r.id]:e.target.checked})} />인쇄 선택</label>
        <b>{empOf(r.employee_id)?.name}</b> <span className="muted">{empOf(r.employee_id)?.position}</span> {TYPE_LABEL[r.type]} · {r.start_date}{r.end_date !== r.start_date ? `~${r.end_date}` : ""} ({r.days}일)
        · {r.status==="pending"?"승인 대기":r.status==="approved"?"승인":r.status==="rejected"?"반려":"취소"}
        <div className="muted">{r.reason}{r.type==="trip"&&r.trip?.calc?` · 여비 합계 ${won(r.trip.calc.total)}`:""}</div>
        {r.type==="trip" && canSeeEvidence(r) &&
          <AttachmentList attachments={attachmentsOf(r.id)}
            canDelete={canProxy || (r.employee_id===me.id && r.status==="pending")}
            onChanged={load} setMsg={setMsg} />}
        <div className="row">
          <button onClick={()=>printRequest(r)}>신청서 인쇄·PDF</button>
          {r.status==="pending" && canDecideFinal &&
            <button className="primary" disabled={requestLocked(r)} onClick={()=>decide(r,true)}>최종 승인</button>}
          {r.status==="pending" && (perm.approve || canDecideFinal) &&
            <button onClick={()=>decide(r,false)}>반려</button>}
          {(canProxy || (r.employee_id===me.id && r.status==="pending")) &&
            <button disabled={r.status==="approved" && requestLocked(r)}
              onClick={()=>editForm(r)}>수정</button>}
          {canProxy &&
            <button disabled={r.status==="approved" && requestLocked(r)} onClick={async()=>{
              if (!confirm(`${empOf(r.employee_id)?.name||""}님 ${TYPE_LABEL[r.type]} 신청을 삭제할까요? 첨부한 증빙서류도 함께 지워져요.`)) return;
              const paths = attachmentsOf(r.id).map(a => a.storage_path);
              if (paths.length) {
                const rm = await supabase.storage.from(EVIDENCE_BUCKET).remove(paths);
                if (rm.error) { setMsg(`증빙서류를 지우지 못해 신청을 삭제하지 않았어요: ${rm.error.message}`); return; }
              }
              const { error } = await supabase.from("leave_requests").delete().eq("id", r.id);
              setMsg(error?error.message:"삭제했어요"); load();}}>삭제</button>}
          {(r.employee_id===me.id || canProxy) && ["pending","approved"].includes(r.status) &&
            <button disabled={r.status==="approved" && requestLocked(r)}
              onClick={async()=>{const {error}=await supabase.rpc("cancel_request",{p_id:r.id});
              setMsg(error?error.message:"취소했어요"); load();}}>취소</button>}
        </div></div>)}
    </div>}

    {tab === "operation" && <Operation key={operationWeek || "current"} initialWeek={operationWeek}
          settings={settings} employees={employees} duty={duty} setPrint={setPrintNode} me={me} canProxy={canProxy}
          canEdit={canEditOperation} canPrint={canPrintOperation} />}

    {tab === "approvals" && (canSeeApprovals
      ? <Approvals requests={requests} employees={employees} me={me} settings={settings} perm={perm}
          operationPending={operationPending} operationApproved={operationApproved}
          operationError={operationPendingError}
          canViewOperation={true}
          documentPending={documentPending} documentError={documentApprovalError}
          documentApprovals={documentApprovals} canProxy={canProxy}
          onOpenDocument={(docType: string, m: string) => {
            setMonth(m); setTab(docType === "work_log" ? "worklog" : "monthly"); }}
          attachments={attachments} attachmentsError={attachmentsError}
          overtimePending={overtimePending} overtimeApproved={overtimeApproved}
          overtimeError={overtimeError}
          onPrintOvertime={(item: any) => setPrintNode(
            <OvertimePrint month={item.month} employee={empOf(item.employee_id)}
              data={item.data} reviewer={manager} approver={approver} />)}
          onDecideRequest={decide} onPrintRequest={printRequest} onPrintBatch={printBatch}
          onOpenOperation={(w: string) => { setOperationWeek(w); setTab("operation"); }}
          reload={load} setMsg={setMsg} />
      : <div className="card">승인관리 보기 권한이 없어요</div>)}

    {tab === "worklog" && <div className="card">
      <h3>근무상황부</h3>
      <div className="row"><input type="month" style={{width:180}} value={month} onChange={e=>setMonth(e.target.value)} />
      {canPrintWorklog && <button onClick={()=>setPrintNode(workLogForm)}>인쇄·PDF</button>}</div>
      {!canPrintWorklog && <p className="muted">조회만 가능해요. 인쇄는 근무상황부 인쇄 권한이 있는 직원만 할 수 있어요.</p>}
      <DocumentApprovalBar docType="work_log" month={month} approvals={documentApprovals}
        loadError={documentApprovalError} employees={employees} canSubmit={canProxy}
        canDecide={canDecideFinal} reload={load} setMsg={setMsg} />
      {canPrintWorklog && <p className="muted">인쇄 창에서 머리글/바닥글 체크를 해제해주세요.</p>}
      <div className="row" style={{justifyContent:"space-between"}}>
        <h4 style={{margin:0}}>양식 미리보기</h4>
        <button aria-expanded={showWorklogPreview}
          onClick={()=>setShowWorklogPreview(!showWorklogPreview)}>
          {showWorklogPreview ? "접기" : "펼치기"}</button>
      </div>
      {showWorklogPreview && <>
        <p className="muted">인쇄 양식 그대로예요.</p>
        <div className="scrollx worklog-preview">{workLogForm}</div>
      </>}
    </div>}

    {tab === "monthly" && <div className="card">
      <h3>월별 출근부</h3>
      <div className="row"><input type="month" style={{width:180}} value={month} onChange={e=>setMonth(e.target.value)} />
      <button onClick={()=>setPrintNode(<MonthlySheet month={month} employees={employees}
        attendance={attendance} requests={requests} settings={settings} approver={approver}
        approval={docApprovalPrint("monthly_attendance", month)} />)}>A4 가로 인쇄·PDF</button></div>
      <DocumentApprovalBar docType="monthly_attendance" month={month} approvals={documentApprovals}
        loadError={documentApprovalError} employees={employees} canSubmit={canProxy}
        canDecide={canDecideFinal} reload={load} setMsg={setMsg} />
      <p className="muted">인쇄 창에서 머리글/바닥글 체크를 해제해주세요.</p>
      <div className="scrollx"><MonthlySheet month={month} employees={employees}
        attendance={attendance} requests={requests} settings={settings} approver={approver}
        approval={docApprovalPrint("monthly_attendance", month)} /></div>
    </div>}

    {tab === "admin" && (perm.staff
      ? <Admin employees={employees} settings={settings} requests={requests} reload={load} me={me} />
      : <div className="card">관리자 권한이 없어요</div>)}

    {tab === "overtime" && <Overtime me={me} employees={employees} canProxy={canProxy}
      isFinalApprover={isFinalApprover} reviewer={manager} approver={approver}
      setPrint={setPrintNode} />}

    {/* 급여명세서: 각자 본인 것만 보고, 지정 관리자(Lee)만 전 직원 것을 본다.
        원장·다른 권한으로는 남의 급여가 열리지 않는다. */}
    {tab === "payroll" && <Payroll me={me} employees={employees} canSeeAll={canProxy}
      settings={settings} setPrint={setPrintNode} priv={priv} privAll={privAll} />}

    {/* 교사 근무시간 안내는 권한과 상관없이 연결된 모든 교직원이 볼 수 있다.
        수정·저장은 지정 관리자(Lee)와 '교사 근무시간 안내 수정' 권한을
        배분받은 담당 교사만 가능하다. */}
    {tab === "schedule" && <Schedule canEdit={!!(perm.schedule || canProxy)} setPrint={setPrintNode} />}
    {tab === "ledger" && (canSeeAllLedger
      ? <LeaveLedger employees={employees} requests={requests} settings={settings} canEdit={canProxy} setPrint={setPrintNode} reload={load} />
      : perm.ledger
      ? <LeaveLedger employees={[me]} requests={requests.filter(r=>r.employee_id===me.id)}
          settings={settings} canEdit={false} selfOnly setPrint={setPrintNode} reload={load} />
      : <div className="card">연차 관리대장 조회 권한이 없어요</div>)}

    {tab === "mine" && <Mine me={me} priv={priv} reload={load} setMsg={setMsg} />}

    <nav className="bottom">
      {[["today","오늘 출근"],["requests","휴가·출장"],["operation","운영일지"],["worklog","근무상황부"],["overtime","초과근무"],["admin","관리자"]]
        .map(([k,label])=><button key={k} className={tab===k?"sel":""}
          onClick={()=>{ if (k==="operation") setOperationWeek(null); setTab(k); }}>{label}</button>)}
    </nav>
    {drawer && <div className="drawer" onClick={()=>setDrawer(false)}><div onClick={e=>e.stopPropagation()}>
      <h3>메뉴</h3>
      <button onClick={()=>{setTab("monthly");setDrawer(false);}}>월별 출근부</button>
      <button onClick={()=>{setTab("schedule");setDrawer(false);}}>교사 근무시간 안내</button>
      {canSeeLedger &&
        <button onClick={()=>{setTab("ledger");setDrawer(false);}}>
          {canSeeAllLedger ? "연차 관리대장" : "내 연차대장"}</button>}
      <button onClick={()=>{setTab("payroll");setDrawer(false);}}>급여명세서</button>
      <button onClick={()=>{setTab("mine");setDrawer(false);}}>내 정보·도장</button>
      {canSeeApprovals &&
        <button onClick={()=>{setTab("approvals");setDrawer(false);}}>
          승인관리{pendingCount > 0 ? ` (${pendingCount}건 대기)` : ""}</button>}
      <button onClick={()=>setDrawer(false)}>닫기</button>
    </div></div>}

    {form && <div className="modal"><div>
      <h3>{form.type==="trip" ? "출장신청서" : "휴가신청서"} {form.id ? "수정" : "작성"}</h3>
      {canProxy && (form.type==="trip" && !form.id
        ? <><label>출장자 (여럿 선택 가능)</label>
          <div className="row" style={{flexWrap:"wrap",gap:8}}>
            {employees.map(e=>{
              const ids: string[] = form.employee_ids || [form.employee_id];
              const checked = ids.includes(e.id);
              return <label key={e.id} style={{display:"flex",gap:5,alignItems:"center",
                border:"1px solid #ddd",borderRadius:999,padding:"5px 10px",
                background:checked?"#f6e3b4":"transparent"}}>
                <input type="checkbox" style={{width:"auto"}} checked={checked}
                  onChange={ev=>{
                    const next = ev.target.checked ? [...ids,e.id] : ids.filter(id=>id!==e.id);
                    setForm({...form,employee_ids:next,employee_id:next[0]||form.employee_id});
                  }} />
                {e.name} {e.position}{e.id===me.id?" (나)":""}
              </label>;
            })}
          </div>
          <p className="muted">고른 사람마다 출장신청서가 한 장씩 만들어져요.</p></>
        : <><label>대상 직원</label>
          <select value={form.employee_id} onChange={e=>setForm({...form,employee_id:e.target.value,employee_ids:[e.target.value]})}>
            {employees.map(e=><option key={e.id} value={e.id}>{e.name} {e.position}{e.id===me.id?" (나)":""}</option>)}
          </select></>)}
      <label>종류</label><select value={form.type} onChange={e=>{
        const type = e.target.value;
        setForm({ ...form, type,
          end_date: SINGLE_DAY_TYPES.has(type) ? form.start_date : form.end_date,
          start_time: type === "hourly" ? (form.start_time || "09:00") : "",
          end_time: type === "hourly" ? (form.end_time || "10:00") : "" });
      }}>
        {LEAVE_TYPES.map(t=><option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select>
      <div className="grid2">
        <div><label>시작일</label><input type="date" value={form.start_date}
          onChange={e=>setForm({ ...form, start_date: e.target.value,
            end_date: SINGLE_DAY_TYPES.has(form.type) || e.target.value > form.end_date
              ? e.target.value : form.end_date })} /></div>
        <div><label>종료일</label><input type="date" min={form.start_date}
          disabled={SINGLE_DAY_TYPES.has(form.type)} value={form.end_date}
          onChange={e=>setForm({ ...form,
            end_date: e.target.value < form.start_date ? form.start_date : e.target.value })} /></div>
      </div>
      <p className="muted">{SINGLE_DAY_TYPES.has(form.type)
        ? "반차·시간연차는 하루씩 신청해요."
        : "연달아 쉬어도 종료일까지 한 번에 신청하면 신청서 한 장으로 나와요."}</p>
      {form.type==="hourly" && <div className="grid2">
        <div><label>시작 시간</label><input type="time" value={form.start_time} onChange={e=>setForm({...form,start_time:e.target.value})} /></div>
        <div><label>종료 시간</label><input type="time" value={form.end_time} onChange={e=>setForm({...form,end_time:e.target.value})} /></div>
      </div>}
      <label>{form.type==="trip" ? "출장목적" : "사유"}</label>
      <textarea value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})} />
      <label>인수인계</label>
      <textarea value={form.handover} onChange={e=>setForm({...form,handover:e.target.value})} />
      {form.type==="trip" && <TripFields form={form} setForm={setForm} settings={settings}
        position={(empOf(form.employee_id)||me).position} setMsg={setMsg} />}
      {form.type==="trip" && <div>
        <label>증빙서류 첨부 (영수증·수료증 사진이나 파일)</label>
        {attachmentsError
          ? <p className="err">증빙서류 첨부를 쓰려면 Supabase SQL Editor에서 migration.sql을 다시 실행해주세요.</p>
          : <>
            {form.id && <AttachmentList attachments={attachmentsOf(form.id)}
              canDelete={canProxy || (form.employee_id===me.id && form.status==="pending")}
              onChanged={load} setMsg={setMsg} title="이미 첨부한 증빙서류" />}
            <input type="file" multiple accept={EVIDENCE_ACCEPT} onChange={e=>{
              const chosen = Array.from(e.target.files || []);
              e.target.value = "";
              if (!chosen.length) return;
              const existing = (form.id ? attachmentsOf(form.id).length : 0) + pendingFiles.length;
              const { ok, problems } = checkEvidenceFiles(chosen, existing);
              if (ok.length) setPendingFiles([...pendingFiles, ...ok]);
              if (problems.length) setMsg(problems.join(" / "));
            }} />
            {pendingFiles.map((f,i)=><div key={i} className="row"
              style={{alignItems:"center",marginTop:6}}>
              <span style={{flex:1,minWidth:120,wordBreak:"break-all"}}>
                {f.name} <span className="muted">({fmtBytes(f.size)}) · 저장하면 올라가요</span></span>
              <button type="button" onClick={()=>setPendingFiles(pendingFiles.filter((_,j)=>j!==i))}>빼기</button>
            </div>)}
            <p className="muted">{EVIDENCE_NOTICE}</p>
          </>}
      </div>}
      {canProxy && <><label>상태</label>
      <select value={form.status} onChange={e=>setForm({...form,status:e.target.value})}>
        <option value="pending">승인 대기</option>
        <option value="approved">승인 완료</option>
        <option value="rejected">반려</option>
        <option value="cancelled">취소</option>
      </select></>}
      <p className="muted">차감/기간: 총 {requestDays(form.type,form.start_date,SINGLE_DAY_TYPES.has(form.type)?form.start_date:form.end_date,form.start_time,form.end_time,settings.workday_hours)}일 · 신청서 1장
        · {(empOf(form.employee_id)||me).name}님 남은 연차 {remainingLeave(empOf(form.employee_id)||me, requests)}일</p>
      <div className="row"><button className="primary" disabled={submitting} onClick={submitForm}>
          {submitting ? "저장 중…" : form.id ? "수정 저장" : "신청하기"}</button>
        <button onClick={()=>{setPendingFiles([]);setForm(null);}}>닫기</button></div>
    </div></div>}

    {duplicatePopup && <div className="modal duplicate-popup" role="alertdialog" aria-modal="true"
      aria-labelledby="duplicate-popup-title" onClick={()=>setDuplicatePopup("")}>
      <div onClick={e=>e.stopPropagation()}>
        <h3 id="duplicate-popup-title">중복 연차라 신청할 수 없어요</h3>
        <p>{duplicatePopup}</p>
        <button className="primary" autoFocus onClick={()=>setDuplicatePopup("")}>확인</button>
      </div>
    </div>}
  </div>
  <div className="print-area">{printNode}</div>
  </>;
}

function TripFields({ form, setForm, settings, position, setMsg }: any) {
  const t = form.trip;
  const set = (k:string,v:any)=>setForm({...form,trip:{...t,[k]:v}});
  const calc = calcTrip(position, {...t, startDate: form.start_date, endDate: form.end_date}, settings.expense_rates);
  async function distance() {
    const { data:{session} } = await supabase.auth.getSession();
    const res = await fetch("/api/distance", { method:"POST",
      headers:{ "Content-Type":"application/json", Authorization:`Bearer ${session?.access_token}` },
      body: JSON.stringify({ from: settings.center_address, to: t.address || t.destination }) });
    const json = await res.json();
    if (!res.ok) setMsg(json.error); else set("distanceKm", json.km);
  }
  return <div>
    <label>출장지 (도착지에 바로 적용)</label>
    <input value={t.destination} onChange={e=>set("destination",e.target.value)} />
    <label>출장지 주소 (거리 자동계산용)</label>
    <div className="row"><input style={{flex:1}} value={t.address} onChange={e=>set("address",e.target.value)} />
      <button type="button" onClick={distance}>거리 자동 계산</button></div>
    <div className="grid2">
      <div><label>거리 km (편도, 수정 가능)</label><input type="number" value={t.distanceKm}
        onChange={e=>set("distanceKm",e.target.value)} /></div>
      <div><label>구분</label><select value={t.scope} onChange={e=>set("scope",e.target.value)}>
        <option value="local">관내 (홍성·예산)</option><option value="outside">관외</option></select></div>
      <div><label>교통수단</label><select value={t.transportMode} onChange={e=>set("transportMode",e.target.value)}>
        <option value="car">자가용 (자가)</option><option value="public">대중교통</option></select></div>
      {t.transportMode==="public" && <div><label>실제 운임</label><input type="number" value={t.actualFare}
        onChange={e=>set("actualFare",e.target.value)} /></div>}
      <div><label>출장 시작 시간</label><input type="time" value={t.startTime||""}
        onChange={e=>set("startTime",e.target.value)} /></div>
      <div><label>출장 종료 시간</label><input type="time" value={t.endTime||""}
        onChange={e=>set("endTime",e.target.value)} /></div>
      <div><label>식사 시간 겹침 횟수 (7·12·19시)</label><input type="number" min={0} max={3} value={t.mealCount}
        onChange={e=>set("mealCount",Number(e.target.value))} /></div>
    </div>
    <div className="row">
      {[["hoursOver4","4시간 이상"],["lodging","숙박"],["certificate","개인 자격증 취득 교육 (교통비만)"],
        ["carpool","자가용 동승"],["isDriver","운전자"]]
        .map(([k,label])=><label key={k} style={{display:"flex",gap:6}}>
          <input type="checkbox" style={{width:"auto"}} checked={!!t[k]} onChange={e=>set(k,e.target.checked)} />{label}</label>)}
    </div>
    <label>출장복명 수행사항</label>
    <textarea value={t.report} onChange={e=>set("report",e.target.value)} />
    <p>교통비 {won(calc.transport)} · 일비 {won(calc.daily)} · 식비 {won(calc.meal)} · 숙박비 {won(calc.lodging)}
      · <b>합계 {won(calc.total)}</b></p>
  </div>;
}

function Mine({ me, priv, reload, setMsg }: any) {
  const [contact, setContact] = useState(priv.contact||"");
  const [birth, setBirth] = useState(priv.birth_date||"");
  async function save() {
    const { error } = await supabase.from("employee_private")
      .upsert({ employee_id: me.id, contact, birth_date: birth || null });
    setMsg(error?error.message:"저장했어요"); reload();
  }
  async function uploadStamp(file: File) {
    const img = new Image(); img.src = URL.createObjectURL(file);
    await img.decode();
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 256;
    canvas.getContext("2d")!.drawImage(img,0,0,256,256);
    const { error } = await supabase.from("employees")
      .update({ stamp_image: canvas.toDataURL("image/png") }).eq("id", me.id);
    setMsg(error?error.message:"도장을 올렸어요"); reload();
  }
  return <div className="card"><h3>내 정보·도장</h3>
    <p><b>{me.name}</b> <span className="muted">{me.position}</span> · 근무시작일 {me.work_start_date||"-"}</p>
    <label>연락처 (휴가신청서 자동채움)</label><input value={contact} onChange={e=>setContact(e.target.value)} />
    <label>생년월일</label><input type="date" value={birth} onChange={e=>setBirth(e.target.value)} />
    <button className="primary" onClick={save}>저장</button>
    <label>도장 이미지 직접 올리기 (안 올리면 이름으로 자동 생성)</label>
    <input type="file" accept="image/*" onChange={e=>e.target.files?.[0] && uploadStamp(e.target.files[0])} />
    {me.stamp_image && <button onClick={async()=>{
      await supabase.from("employees").update({stamp_image:null}).eq("id",me.id); reload();
    }}>자동 도장으로 되돌리기</button>}
  </div>;
}

function Auth({ done, loadError }: any) {
  const [email, setEmail] = useState(""); const [pw, setPw] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState<"" | "login" | "signup">("");
  async function go(signup: boolean) {
    if (busy) return;
    setBusy(signup ? "signup" : "login");
    setMsg("");
    try {
      const cleanEmail = email.trim();
      const authCall = signup
        ? supabase.auth.signUp({ email: cleanEmail, password: pw,
            options: { emailRedirectTo: window.location.origin } })
        : supabase.auth.signInWithPassword({ email: cleanEmail, password: pw });
      // 응답이 오지 않으면 버튼이 영원히 "로그인 중…"으로 멈추지 않게 끊는다.
      const { data, error } = await Promise.race([
        authCall,
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error(
          "서버 응답이 늦어요. 인터넷 연결을 확인하고 다시 눌러주세요.")), 25000)),
      ]);
      if (error) { setMsg(error.message); return; }
      // 이메일 확인을 끈 설정이면 가입 응답에 세션이 바로 들어온다.
      // 그때 다시 로그인 버튼을 누르게 하지 말고 초대 코드 화면으로 바로 넘긴다.
      if (data.session) await done();
      else setMsg("가입했어요. 이메일 확인 메일의 링크를 누른 뒤 이 화면에서 로그인해주세요");
    } catch (e: any) {
      setMsg(e?.message || "로그인 중 문제가 생겼어요. 다시 시도해주세요");
    } finally {
      setBusy("");
    }
  }
  return <div className="wrap"><div className="card" style={{maxWidth:420,margin:"40px auto"}}>
    <div style={{display:"flex",alignItems:"center",gap:6,justifyContent:"center"}}>
      <img src="/logo.png" alt="경찰 문장" style={{width:84,height:84,objectFit:"contain",flex:"none"}} />
      <h2 style={{margin:0,textAlign:"center"}}>충남경찰청어린이집 근태</h2>
      <img src="/sprout-logo.png" alt="벼싹 로고" style={{width:56,height:56,objectFit:"contain",flex:"none",marginLeft:3}} />
    </div>
    {loadError && <p className="err">{loadError}</p>}
    <form onSubmit={e=>{e.preventDefault(); go(false);}}>
      <label>이메일</label>
      <input type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} />
      <label>비밀번호</label>
      <input type="password" autoComplete="current-password" value={pw} onChange={e=>setPw(e.target.value)} />
      {msg && <p className="err">{msg}</p>}
      <div className="row">
        <button className="primary" type="submit" disabled={!!busy}>
          {busy === "login" ? "로그인 중…" : "로그인"}</button>
        <button type="button" disabled={!!busy} onClick={()=>go(true)}>
          {busy === "signup" ? "가입 중…" : "가입하기"}</button>
      </div>
    </form>
    <p className="muted">가입 후 관리자에게 받은 초대 코드를 입력하면 연결돼요.</p>
  </div></div>;
}

function Join({ reload, loadError }: any) {
  const [code, setCode] = useState(""); const [name, setName] = useState("");
  const [position, setPosition] = useState("사무원"); const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  async function connect() {
    if (busy) return;
    const cleanCode = code.trim();
    if (!cleanCode) { setMsg("초대 코드를 입력해주세요"); return; }
    setBusy(true);
    setMsg("연결 중이에요. 잠시만 기다려주세요");
    try {
      // 응답이 오지 않을 때 화면이 영원히 멈춘 것처럼 보이지 않게 20초에서 끊는다.
      // 서버에서는 이미 연결됐을 수 있으므로, 시간 초과 뒤에는 상태를 다시 확인한다.
      const { error } = await supabase.rpc("redeem_invite_code", { p_code: cleanCode })
        .abortSignal(AbortSignal.timeout(20000));
      if (error) {
        setMsg(error.message === "관리자만 수정할 수 있어요"
          ? "연결이 서버에서 막혔어요. 관리자에게 초대 연결 SQL 실행이 필요한지 알려주세요"
          : error.message);
        return;
      }
      setMsg("연결됐어요. 화면을 불러오는 중이에요");
      await reload();
    } catch (e: any) {
      const timedOut = e?.name === "TimeoutError" || e?.name === "AbortError";
      setMsg(timedOut
        ? "응답이 늦어 연결 상태를 다시 확인하고 있어요"
        : (e?.message || "연결 중 문제가 생겼어요. 다시 시도해주세요"));
      if (timedOut) await reload();
    } finally {
      setBusy(false);
    }
  }
  return <div className="wrap"><div className="card" style={{maxWidth:460,margin:"40px auto"}}>
    {loadError && <><p className="err">{loadError}</p>
      <button onClick={()=>reload()}>다시 불러오기</button></>}
    <h2>초대 코드로 연결하기</h2>
    <form onSubmit={e=>{e.preventDefault(); connect();}}>
      <label>초대 코드</label>
      <input autoComplete="one-time-code" autoCapitalize="characters" value={code}
        onChange={e=>setCode(e.target.value)} />
      <button className="primary" type="submit" disabled={busy}>
        {busy ? "연결 중…" : "연결하기"}</button>
      {msg && <p className={busy ? "muted" : "err"}>{msg}</p>}
    </form>
    <hr/>
    <h3>처음 만드는 관리자라면</h3>
    <p className="muted">연결된 직원이 아무도 없을 때만 쓸 수 있어요.</p>
    <label>이름</label><input value={name} onChange={e=>setName(e.target.value)} />
    <label>직급</label><select value={position} onChange={e=>setPosition(e.target.value)}>
      {POSITIONS.map(p=><option key={p}>{p}</option>)}</select>
    <button disabled={busy} onClick={async()=>{
      const { error } = await supabase.rpc("bootstrap_admin", { p_name: name, p_position: position });
      if (error) setMsg(error.message); else await reload();
    }}>관리자로 시작하기</button>
    <button onClick={async()=>{await supabase.auth.signOut(); location.reload();}}>로그아웃</button>
  </div></div>;
}
