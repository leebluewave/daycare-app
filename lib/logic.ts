export const POSITIONS = ["보육교사","원장","보조연장교사","대체교사","미화원","보육도우미","사무원","조리사"];
export const PERMS = [
  ["approve","신청 승인"],["approvals","승인관리 보기"],["attendance","월별 출근부 조회·인쇄"],
  ["operation","운영일지 작성·인쇄"],["worklog","근무상황부 인쇄"],
  ["ledger","내 연차대장 보기"],["schedule","교사 근무시간 안내 수정"],
  ["staff","직원·설정 관리"],
] as const;
export type PermKey = typeof PERMS[number][0];
export type Permissions = Record<PermKey, boolean>;
export interface Employee {
  id: string; auth_user_id: string | null; name: string; position: string;
  work_start_date: string | null; leave_generated: number; leave_used_before: number;
  permissions: Permissions; stamp_image: string | null; active: boolean;
}
export interface Settings {
  center_name: string; center_address: string; final_approver_id: string | null;
  operation_manager_id?: string | null;
  admin_manager_id?: string | null;
  class_names: string[]; class_sizes?: Record<string, number>;
  airkorea_station: string; app_link: string;
  workday_hours: number; expense_rates: Record<string, number>;
}
export function operationManager(settings: Settings, employees: Employee[]): Employee | null {
  return employees.find(e => e.id === settings.operation_manager_id)
    || employees.find(e => e.name === "이효숙" && e.position === "사무원")
    || employees.find(e => e.name === "이효숙") || null;
}
// 전 직원 대리 관리(다른 사람 출결·휴가·근무)는 지정 관리자 한 명만 가능.
// 설정에 지정이 없으면 이효숙 사무원(Lee)이 기본 관리자다.
export function adminManager(settings: Settings, employees: Employee[]): Employee | null {
  return employees.find(e => e.id === settings.admin_manager_id)
    || employees.find(e => e.name === "이효숙" && e.position === "사무원")
    || employees.find(e => e.name === "이효숙") || null;
}
export type OperationStatus = "draft" | "pending" | "approved" | "rejected";
export const OPERATION_STATUS_LABEL: Record<OperationStatus, string> = {
  draft: "작성 중", pending: "결재 대기", approved: "승인 완료", rejected: "반려",
};
// 월별 출근부·근무상황부 월 단위 결재 (운영일지 주간 결재와 같은 상태값)
export type DocumentType = "monthly_attendance" | "work_log";
export const DOCUMENT_LABEL: Record<DocumentType, string> = {
  monthly_attendance: "월별 출근부", work_log: "근무상황부",
};
export interface DocumentApproval {
  doc_type: DocumentType; month: string; status: OperationStatus;
  submitted_by: string | null; submitted_at: string | null;
  decided_by: string | null; decided_at: string | null;
}
export function findDocumentApproval(list: DocumentApproval[] | undefined,
  docType: DocumentType, month: string): DocumentApproval | null {
  return (list || []).find(d => d.doc_type === docType && d.month === month) || null;
}
export function documentLocked(list: DocumentApproval[] | undefined,
  docType: DocumentType, month: string): boolean {
  const row = findDocumentApproval(list, docType, month);
  return row?.status === "pending" || row?.status === "approved";
}
// 승인된 신청이 찍히는 서류(겹치는 달 출근부 + 시작 달 근무상황부) 중
// 결재 대기·승인 완료인 달이 있으면 그 신청은 승인/수정/취소/삭제할 수 없다.
export function requestDocumentLocked(list: DocumentApproval[] | undefined,
  startDate: string, endDate: string): boolean {
  return (list || []).some(d => (d.status === "pending" || d.status === "approved") && (
    (d.doc_type === "monthly_attendance"
      && d.month >= startDate.slice(0, 7) && d.month <= endDate.slice(0, 7))
    || (d.doc_type === "work_log" && d.month === startDate.slice(0, 7))));
}
export interface LeaveRequest {
  id: string; employee_id: string; type: string; start_date: string; end_date: string;
  start_time: string; end_time: string; days: number; reason: string; handover: string;
  trip: Record<string, any>; status: string; decided_by: string | null; decided_at?: string | null; created_at: string;
}
// 출장 증빙서류 첨부 (Supabase Storage 비공개 버킷 trip-evidence + 메타데이터 표)
export interface RequestAttachment {
  id: string; request_id: string; employee_id: string; uploaded_by: string | null;
  storage_path: string; file_name: string; mime_type: string; size_bytes: number;
  created_at: string;
}
export const TYPE_LABEL: Record<string,string> = {
  annual:"연차", am_half:"오전반차", pm_half:"오후반차", hourly:"시간연차", trip:"출장",
  unpaid:"무급휴가", family_event:"경조휴가", sick:"병가", official:"공가", maternity:"산전산후휴가",
};
export const DEDUCT = new Set(["annual","am_half","pm_half","hourly"]);
// 반차·시간연차는 하루짜리 신청이다. 연차 등 종일 휴가와 출장은
// 시작일~종료일 기간으로 한 번에 신청해 신청서 한 장으로 인쇄한다.
export const SINGLE_DAY_TYPES = new Set(["am_half","pm_half","hourly"]);
export const ATT_LABEL: Record<string,string> = {
  present:"○", late:"△", annual:"-", am_half:"오전반차", pm_half:"오후반차",
  unpaid:"무급", family_event:"경조", sick:"병가", official:"공가", maternity:"산전산후", trip:"출",
};
export function fmtDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
export function todayStr() { return fmtDate(new Date()); }
export function addDays(s: string, n: number) {
  const d = new Date(s + "T00:00:00"); d.setDate(d.getDate()+n); return fmtDate(d);
}
export function weekday(s: string) { return "일월화수목금토"[new Date(s+"T00:00:00").getDay()]; }
export function mondayOf(s: string) {
  const d = new Date(s+"T00:00:00"); const diff = (d.getDay()+6)%7; d.setDate(d.getDate()-diff); return fmtDate(d);
}
export function eachDate(a: string, b: string) {
  const out: string[] = []; let cur = a;
  while (cur <= b && out.length < 366) { out.push(cur); cur = addDays(cur,1); }
  return out;
}
export function requestDays(type: string, a: string, b: string, st: string, et: string, workday = 8) {
  if (type === "am_half" || type === "pm_half") return 0.5;
  if (type === "hourly") {
    const [sh,sm] = st.split(":").map(Number), [eh,em] = et.split(":").map(Number);
    const h = Math.max(0, (eh*60+em - (sh*60+sm))/60);
    return Math.round((h/workday)*100)/100;
  }
  if (!a || !b || b < a) return 0;
  return eachDate(a,b).filter(d => { const w = new Date(d+"T00:00:00").getDay(); return w !== 0; }).length;
}
// 같은 사람 같은 날짜 연차 중복 방지: 연차·반차·시간연차는 같은 사람의
// 승인 대기/승인 완료 신청이 같은 날짜에 이미 있으면(신청서를 두 번 써도)
// 새로 만들거나 그 날짜로 옮길 수 없다. 다른 선생님과 같은 날짜인 건 괜찮다.
// 반려·취소된 신청은 막지 않는다.
export function findLeaveDateConflict(reqs: LeaveRequest[], employeeId: string, type: string,
  startDate: string, endDate: string, excludeId?: string | null) {
  if (!DEDUCT.has(type)) return null;
  return reqs.find(r => r.id !== excludeId && r.employee_id === employeeId && DEDUCT.has(r.type)
    && (r.status === "pending" || r.status === "approved")
    && r.start_date <= endDate && r.end_date >= startDate) || null;
}
export function remainingLeave(emp: Employee, reqs: LeaveRequest[]) {
  const used = reqs.filter(r => r.employee_id === emp.id && r.status === "approved" && DEDUCT.has(r.type))
    .reduce((s,r) => s + Number(r.days||0), 0);
  return Math.round((Number(emp.leave_generated) - Number(emp.leave_used_before) - used)*100)/100;
}
export function dustGrade(kind: "pm10"|"pm25", v: number) {
  if (kind === "pm10") return v<=30?"좋음":v<=80?"보통":v<=150?"나쁨":"매우나쁨";
  return v<=15?"좋음":v<=35?"보통":v<=75?"나쁨":"매우나쁨";
}
// 미세먼지 표시는 "보통33"처럼 등급 먼저, 숫자 뒤에 붙여서 (예전 "33 보통"도 바꿔 보여줌)
export function formatDust(v?: string) {
  if (!v) return "";
  const m = String(v).trim().match(/^(\d+)\s*(좋음|보통|나쁨|매우나쁨)$/);
  return m ? `${m[2]}${m[1]}` : v;
}
export function calcTrip(position: string, t: Record<string,any>, rates: Record<string,number>) {
  const r = (k:string,d:number)=> Number(rates?.[k] ?? d);
  let transport=0, daily=0, meal=0, lodging=0;
  const km = Number(t.distanceKm||0);
  // 출장 일수: 1박2일이면 일비는 이틀치, 숙박비는 하룻밤치
  const tripDays = (() => {
    const a = Date.parse(t.startDate||""), b = Date.parse(t.endDate||"");
    return isNaN(a)||isNaN(b) ? 1 : Math.max(1, Math.round((b-a)/86400000)+1);
  })();
  if (t.scope === "local") {
    daily = (t.hoursOver4 ? r("localOver4",15000) : r("localUnder4",10000)) * tripDays;
  } else {
    if (t.transportMode === "car") {
      transport = km<=50?r("car50",20000):km<90?r("car90",30000):km<130?r("car130",40000):r("carOver130",50000);
      if (t.carpool && !t.isDriver) transport = 0;
    } else transport = Number(t.actualFare||0);
    if (!t.certificate) {
      const isDir = position === "원장", isTeacher = position === "보육교사";
      daily = (isDir?r("dailyDirector",20000):isTeacher?r("dailyTeacher",15000):r("dailyOther",15000)) * tripDays;
      const per = isDir?r("mealDirector",8000):isTeacher?r("mealTeacher",7000):r("mealOther",7000);
      meal = per * Number(t.mealCount||0);
      lodging = t.lodging ? r("lodging",40000) * Math.max(1, tripDays-1) : 0;
    }
  }
  return { transport, daily, meal, lodging, total: transport+daily+meal+lodging };
}
export const won = (n:number) => `${Number(n||0).toLocaleString()}원`;
// 직원 정렬: 원장 먼저, 나머지는 입사(근무시작)순. 입사일 없으면 뒤로, 동률이면 이름순.
export function sortEmployees(list: Employee[]): Employee[] {
  return [...list].sort((a,b)=>{
    const da = a.position==="원장"?0:1, db = b.position==="원장"?0:1;
    if (da!==db) return da-db;
    const sa = a.work_start_date||"9999-12-31", sb = b.work_start_date||"9999-12-31";
    if (sa!==sb) return sa<sb?-1:1;
    return a.name.localeCompare(b.name,"ko");
  });
}

export const DEFAULT_CLASS_SIZES: Record<string, number> = { "봄": 10, "여름": 11, "가을": 8, "겨울": 21 };
export function classSize(settings: any, c: string) {
  const v = settings?.class_sizes?.[c];
  return v === undefined || v === null || v === "" ? DEFAULT_CLASS_SIZES[c] : Number(v);
}
// 저장된 값이 있으면 그대로, 빈 칸만 기본값으로 채운다.
// 현원 기본값은 반별 현원(봄10·여름11·가을8·겨울21), 토요일은 결석=현원 전원·출석 0.
// 출석은 저장값(직접 고친 값)이 없으면 현원-결석으로 자동 계산한다.
export function effectiveClass(day: any, c: string, settings: any, dateStr: string) {
  const v = day?.classes?.[c] || {};
  const has = (x: any) => x !== undefined && x !== null && x !== "";
  const isSat = new Date(dateStr + "T00:00:00").getDay() === 6;
  const present = has(v.present) ? v.present : v.present_manual ? "" : (classSize(settings, c) ?? "");
  const absent = has(v.absent) ? v.absent : v.absent_manual ? "" : isSat && present !== "" ? present : "";
  const attend = has(v.attend) ? v.attend
    : present === "" ? "" : Number(present) - (absent === "" ? 0 : Number(absent));
  return { present, absent, attend };
}

// 근로기준법 연차 자동 계산: 1년 미만 월 1일(최대 11일),
// 1년 이상 15일, 3년 이상 2년마다 +1일(최대 25일). 입사일 기준 발생 기간.
export function statutoryLeave(workStart: string | null, onDate: string) {
  if (!workStart) return null;
  const start = new Date(workStart + "T00:00:00");
  const on = new Date((onDate || todayStr()) + "T00:00:00");
  if (on < start) return { period_start: workStart, period_end: addDays(fmtDate(new Date(start.getFullYear()+1, start.getMonth(), start.getDate())), -1), generated: 11, years: 0 };
  let years = on.getFullYear() - start.getFullYear();
  const anniv = new Date(start.getFullYear()+years, start.getMonth(), start.getDate());
  if (on < anniv) years--;
  if (years < 1) {
    let months = (on.getFullYear()-start.getFullYear())*12 + (on.getMonth()-start.getMonth());
    if (on.getDate() < start.getDate()) months--;
    return { period_start: workStart,
      period_end: addDays(fmtDate(new Date(start.getFullYear()+1, start.getMonth(), start.getDate())), -1),
      generated: Math.min(11, Math.max(0, months)), years: 0 };
  }
  const pStart = new Date(start.getFullYear()+years, start.getMonth(), start.getDate());
  const pEnd = addDays(fmtDate(new Date(start.getFullYear()+years+1, start.getMonth(), start.getDate())), -1);
  const generated = Math.min(25, 15 + Math.floor(Math.max(0, years-1)/2));
  return { period_start: fmtDate(pStart), period_end: pEnd, generated, years };
}
