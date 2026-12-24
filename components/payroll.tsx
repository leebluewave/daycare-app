"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Employee, Settings, todayStr } from "@/lib/logic";
import { evidenceExt, fmtBytes } from "@/components/attachments";

// 급여명세서: 입력 칸 없이 각자 본인 것만 보고, 지정 관리자(Lee)만 전 직원 것을 본다.
// 원장·직원·설정 관리/승인관리 등 다른 권한이 있어도 남의 급여는 열리지 않는다.
// 자료는 매달 받은 명세서로 SQL 입력하고, 서버 정책(payroll_months)도 본인+Lee만 연다.
// 열람 잠금: 지정 관리자(Lee)는 생년월일 없이 바로 열리고,
// 다른 선생님은 본인 생년월일 6자리(예: 1986.04.21 → 860421)를 넣어야 열린다.
// 잠금이 풀리기 전에는 급여 자료를 불러오지도 않는다.
// 사진 명세서: 이름 밑에 사진(또는 PDF)으로 올리는 칸은 지정 관리자(Lee)만 본다.
// 올린 사진은 각자 본인과 Lee만 본다 (서버 정책 payroll_photos + 비공개 버킷도 같은 기준).
export const PAYROLL_PHOTO_BUCKET = "payroll-photos";
const MAX_PHOTOS_PER_MONTH = 5;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_ACCEPT =
  "image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf," +
  ".jpg,.jpeg,.png,.webp,.heic,.heif,.pdf";
const PHOTO_EXT = new Set(["jpg", "jpeg", "png", "webp", "heic", "heif", "pdf"]);
const PHOTO_MIGRATION_MSG =
  "사진 명세서를 쓰려면 Supabase SQL Editor에서 급여명세서사진-SQL만.sql을 실행해주세요.";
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
  severanceCumulative?: number | string; // 누적적립금 (퇴직적립금 바로 밑 줄, 준 누적표 금액 그대로)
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
interface PayrollPhoto {
  id: string; employee_id: string; month: string; storage_path: string;
  file_name: string; mime_type: string; size_bytes: number; created_at?: string;
}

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
  severanceCumulative: d?.severanceCumulative ?? "",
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
const severanceAccumulation = (d: any) => {
  const x = d?.severanceDetail || {};
  return num(x.employer) + num(x.employee) + num(x.conversionEmployer)
    + num(x.conversionEmployee) + sumItems(d?.severanceItems);
};
const monthLabel = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return `${y}년 ${mo}월`;
};

export default function Payroll({ me, employees, canSeeAll, settings, setPrint, priv, privAll }: {
  me: Employee; employees?: Employee[]; canSeeAll?: boolean; settings: Settings;
  setPrint: (node: any) => void; priv?: any; privAll?: any[];
}) {
  const [rows, setRows] = useState<PayrollRow[]>([]);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(false);
  const [month, setMonth] = useState(todayStr().slice(0, 7));
  // Lee만 직원 선택 가능. 그 외에는 항상 본인으로 고정한다.
  const [targetId, setTargetId] = useState(me.id);
  const target = (canSeeAll && (employees || []).find(e => e.id === targetId)) || me;
  const targetPriv = target.id === me.id ? priv
    : (privAll || []).find((x: any) => x.employee_id === target.id) || {};
  // Lee(canSeeAll)는 잠금 없이 바로 연다. 다른 선생님만 생년월일 잠금.
  const [unlocked, setUnlocked] = useState(!!canSeeAll);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState("");
  const [photos, setPhotos] = useState<PayrollPhoto[]>([]);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const [photoMsg, setPhotoMsg] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  // 등록된 생년월일(YYYY-MM-DD)에서 6자리(YYMMDD)를 만든다.
  const birthDigits = /^\d{4}-\d{2}-\d{2}/.test(priv?.birth_date || "")
    ? String(priv.birth_date).replaceAll("-", "").slice(2, 8) : "";

  // 사람이 바뀌면 다시 잠근다. Lee는 잠금 없이 바로 열린다.
  useEffect(() => { setUnlocked(!!canSeeAll); setPin(""); setPinError(""); setRows([]);
    setPhotos([]); setPhotoUrls({}); setPhotoMsg("");
    setTargetId(me.id); }, [me.id, canSeeAll]);

  const tryUnlock = (value: string) => {
    if (!birthDigits) return;
    if (value === birthDigits) { setUnlocked(true); setPin(""); setPinError(""); }
    else { setPin(""); setPinError("생년월일이 맞지 않아요. 다시 넣어주세요."); }
  };
  const lock = () => { setUnlocked(false); setPin(""); setPinError(""); setRows([]);
    setPhotos([]); setPhotoUrls({}); setPhotoMsg(""); };

  useEffect(() => {
    if (!unlocked && !canSeeAll) return;
    setLoading(true);
    (async () => {
      // Lee가 아니면 조회 자체를 본인 행으로 한정한다 (서버 정책과 이중 방어).
      let q = supabase.from("payroll_months")
        .select("employee_id,month,data,updated_at").order("month");
      if (!canSeeAll) q = q.eq("employee_id", me.id);
      const { data, error } = await q;
      setLoading(false);
      if (error) { setLoadError(MIGRATION_MSG); setRows([]); return; }
      setLoadError("");
      setRows(((data || []) as PayrollRow[])
        .filter(r => canSeeAll || r.employee_id === me.id));
    })();
  }, [me.id, unlocked, canSeeAll]);

  // 사진 명세서 목록. Lee가 아니면 조회 자체를 본인 행으로 한정한다.
  const loadPhotos = async () => {
    let q = supabase.from("payroll_photos")
      .select("id,employee_id,month,storage_path,file_name,mime_type,size_bytes,created_at")
      .order("created_at");
    if (!canSeeAll) q = q.eq("employee_id", me.id);
    const { data, error } = await q;
    if (error) { setPhotos([]); if (canSeeAll) setPhotoMsg(PHOTO_MIGRATION_MSG); return; }
    setPhotos(((data || []) as PayrollPhoto[])
      .filter(p => canSeeAll || p.employee_id === me.id));
  };
  useEffect(() => {
    if (!unlocked && !canSeeAll) return;
    loadPhotos();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.id, unlocked, canSeeAll]);

  const monthPhotos = photos.filter(p => p.month === month && p.employee_id === target.id);

  // 보이는 사진만 10분짜리 임시 링크로 미리본다 (공개 링크 아님).
  useEffect(() => {
    let alive = true;
    const images = monthPhotos.filter(p => p.mime_type.startsWith("image/")
      && !/heic|heif/.test(p.mime_type));
    if (!images.length) { setPhotoUrls({}); return; }
    supabase.storage.from(PAYROLL_PHOTO_BUCKET)
      .createSignedUrls(images.map(p => p.storage_path), 600)
      .then(({ data }) => {
        if (!alive || !data) return;
        const map: Record<string, string> = {};
        data.forEach((d: any, i: number) => {
          if (d.signedUrl) map[images[i].id] = d.signedUrl;
        });
        setPhotoUrls(map);
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, target.id, photos]);

  // 올리기·삭제는 Lee만. 화면에서도 Lee에게만 칸을 보여주고 서버 정책도 Lee만 연다.
  const uploadPhotos = async (files: File[]) => {
    if (!canSeeAll || !files.length) return;
    setPhotoBusy(true); setPhotoMsg("");
    const problems: string[] = [];
    let uploaded = 0;
    for (const f of files) {
      if (monthPhotos.length + uploaded >= MAX_PHOTOS_PER_MONTH) {
        problems.push(`사진 명세서는 한 달에 최대 ${MAX_PHOTOS_PER_MONTH}개까지예요`);
        break;
      }
      if (!PHOTO_EXT.has(evidenceExt(f.name))) {
        problems.push(`${f.name}: 사진(JPG·PNG 등)이나 PDF만 올릴 수 있어요`);
        continue;
      }
      if (f.size === 0 || f.size > MAX_PHOTO_BYTES) {
        problems.push(`${f.name}: 파일 1개는 10MB 이하만 올릴 수 있어요 (${fmtBytes(f.size)})`);
        continue;
      }
      const path = `${target.id}/${month}/${crypto.randomUUID()}.${evidenceExt(f.name)}`;
      const up = await supabase.storage.from(PAYROLL_PHOTO_BUCKET)
        .upload(path, f, { contentType: f.type || "application/octet-stream", upsert: false });
      if (up.error) { problems.push(`${f.name}: ${PHOTO_MIGRATION_MSG}`); continue; }
      const { error } = await supabase.from("payroll_photos").insert({
        employee_id: target.id, month, uploaded_by: me.id, storage_path: path,
        file_name: f.name, mime_type: f.type || "application/octet-stream",
        size_bytes: f.size,
      });
      if (error) {
        await supabase.storage.from(PAYROLL_PHOTO_BUCKET).remove([path]);
        problems.push(`${f.name}: ${PHOTO_MIGRATION_MSG}`);
        continue;
      }
      uploaded++;
    }
    setPhotoBusy(false);
    await loadPhotos();
    setPhotoMsg([uploaded ? `사진 명세서 ${uploaded}개를 올렸어요.` : "",
      ...problems].filter(Boolean).join(" "));
  };
  const viewPhoto = async (p: PayrollPhoto) => {
    const { data, error } = await supabase.storage.from(PAYROLL_PHOTO_BUCKET)
      .createSignedUrl(p.storage_path, 600);
    if (error || !data?.signedUrl) { setPhotoMsg(PHOTO_MIGRATION_MSG); return; }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  };
  const deletePhoto = async (p: PayrollPhoto) => {
    if (!canSeeAll) return;
    if (!confirm(`사진 명세서 "${p.file_name}"을(를) 삭제할까요?`)) return;
    setPhotoBusy(true);
    const rm = await supabase.storage.from(PAYROLL_PHOTO_BUCKET).remove([p.storage_path]);
    if (rm.error) { setPhotoBusy(false); setPhotoMsg(PHOTO_MIGRATION_MSG); return; }
    const { error } = await supabase.from("payroll_photos").delete().eq("id", p.id);
    setPhotoBusy(false);
    if (error) { setPhotoMsg(PHOTO_MIGRATION_MSG); return; }
    await loadPhotos();
    setPhotoMsg("사진 명세서를 삭제했어요.");
  };

  const saved = rows.find(r => r.month === month && r.employee_id === target.id) || null;
  const view = normalize(saved?.data);
  const severanceMonth = severanceAccumulation(view);


  const formNode = <PayrollPrint month={month} employee={target} data={view}
    centerName={settings.center_name} priv={targetPriv || {}}
    severanceMonth={severanceMonth} />;

  if (!unlocked && !canSeeAll) return <div>
    <div className="card">
      <h3>급여명세서</h3>
      <p className="muted">본인 급여명세서만 보여요. 생년월일 6자리를 넣으면 열려요.
        (예: 1986.04.21 → 860421)</p>
      {birthDigits ? <>
        <div className="row">
          <input type="password" inputMode="numeric" autoComplete="off"
            style={{ width: 180, letterSpacing: 6, textAlign: "center", fontSize: 20 }}
            value={pin} maxLength={6} placeholder="••••••" aria-label="생년월일 6자리"
            onChange={e => {
              const v = e.target.value.replace(/\D/g, "").slice(0, 6);
              setPin(v); setPinError("");
              if (v.length === 6) tryUnlock(v);
            }}
            onKeyDown={e => { if (e.key === "Enter" && pin.length === 6) tryUnlock(pin); }} />
          <button className="primary" disabled={pin.length !== 6}
            onClick={() => tryUnlock(pin)}>열기</button>
        </div>
        {pinError && <p className="err">{pinError}</p>}
      </> : <p className="err">생년월일이 아직 등록돼 있지 않아서 열 수 없어요.
        왼쪽 메뉴 ‘내 정보·도장’에서 생년월일을 먼저 등록해주세요.</p>}
    </div>
  </div>;

  return <div>
    <div className="card">
      <h3>급여명세서</h3>
      <p className="muted">{canSeeAll
        ? "전 직원 급여명세서를 볼 수 있어요. 직원을 골라 확인하세요."
        : "본인 급여명세서만 보여요."}</p>
      <div className="row">
        {canSeeAll && <select style={{ width: 200 }} value={target.id}
          aria-label="급여명세서 직원" onChange={e => setTargetId(e.target.value)}>
          {(employees || [me]).map(e =>
            <option key={e.id} value={e.id}>{e.name} {e.position}</option>)}
        </select>}
        <input type="month" style={{ width: 180 }} value={month} aria-label="급여 달"
          onChange={e => { if (e.target.value) setMonth(e.target.value); }} />
        {saved && <button onClick={() => setPrint(formNode)}>인쇄·PDF</button>}
        {!canSeeAll && <button onClick={lock}>잠그기</button>}
      </div>
      {loadError && <p className="err">{loadError}</p>}
      {loading && <p className="muted">불러오는 중…</p>}
    </div>

    <div className="card">
      <h4 style={{ marginTop: 0 }}>
        <b>{target.name}</b> <span className="muted">{target.position}</span>
        {" · "}{monthLabel(month)} 급여
      </h4>

      {/* 사진 명세서: 이름 밑. 올리는 칸은 Lee만 보고, 사진은 본인과 Lee만 본다. */}
      {(canSeeAll || monthPhotos.length > 0) && <div style={{ marginBottom: 12 }}>
        <div className="muted">사진 명세서{monthPhotos.length ? ` ${monthPhotos.length}개` : ""}</div>
        {monthPhotos.map(p => <div key={p.id} className="row"
          style={{ alignItems: "center", marginTop: 6 }}>
          {photoUrls[p.id]
            ? <img src={photoUrls[p.id]} alt="" onClick={() => viewPhoto(p)}
                style={{ width: 52, height: 52, objectFit: "cover", borderRadius: 8,
                  border: "1px solid #dcc7a3", cursor: "pointer", flex: "none" }} />
            : <span className="chip c-trip" style={{ flex: "none" }}>
                {(evidenceExt(p.file_name) || "파일").toUpperCase()}</span>}
          <span style={{ flex: 1, minWidth: 120, wordBreak: "break-all" }}>
            {p.file_name} <span className="muted">({fmtBytes(Number(p.size_bytes || 0))})</span>
          </span>
          <button type="button" onClick={() => viewPhoto(p)}>보기</button>
          {canSeeAll && <button type="button" disabled={photoBusy}
            onClick={() => deletePhoto(p)}>삭제</button>}
        </div>)}
        {canSeeAll && <>
          <div className="row" style={{ marginTop: 8, alignItems: "center" }}>
            <input type="file" multiple accept={PHOTO_ACCEPT} disabled={photoBusy}
              aria-label="급여명세서 사진 올리기"
              onChange={e => {
                const files = Array.from(e.target.files || []);
                e.target.value = "";
                uploadPhotos(files);
              }} />
            {photoBusy && <span className="muted">올리는 중…</span>}
          </div>
          <p className="muted">사진(JPG·PNG 등)이나 PDF, 1개 10MB 이하,
            한 달에 최대 {MAX_PHOTOS_PER_MONTH}개까지 올릴 수 있어요.
            올리는 칸은 나만 보이고, 사진은 본인과 나만 볼 수 있어요.</p>
        </>}
        {photoMsg && <p className={photoMsg.includes("SQL") ? "err" : "muted"}>{photoMsg}</p>}
      </div>}

      {!saved && !monthPhotos.length && !loading && !loadError &&
        <p className="muted">이 달 급여명세서가 아직 없어요.</p>}
      {saved && <div className="payroll-preview">{formNode}</div>}
    </div>
  </div>;
}

// 개인 급여명세서 인쇄: 실제 양식 구조, 한 사람 것만, 흰 종이 A4 세로 한 장.
// 퇴직적립금은 계산방법의 연장근로수당 바로 밑 한 줄로만 적고,
// 그 바로 밑에 누적적립금 한 줄을 더 적는다.
// 전 직원 가입자별 부담금 표는 만들지 않는다.
export function PayrollPrint({ month, employee, data, centerName, priv,
  severanceMonth }: any) {
  const d = normalize(data);
  const payTotal = sumItems(d.payItems);
  const deductTotal = sumItems(d.deductItems);
  const lines = Math.max(d.payItems.length, d.deductItems.length, 14);
  const detailFont = lines > 18 ? 10 : lines > 15 ? 11 : 12;
  const itemLines = (items: PayrollItem[]) => items.map((i, idx) =>
    <div className="payroll-form-line" key={idx}>
      <span>{i.label}</span>
      <span>{num(i.amount) !== 0 ? fmtNum(i.amount) : ""}</span>
    </div>);
  const calc = cleanCalculationItems(d.calculationItems);
  // 퇴직금은 상세내역 없이 퇴직적립금·누적적립금 두 줄만 적는다.
  const severanceRows: PayrollItem[] = [
    { label: "퇴직적립금", amount: severanceMonth },
    { label: "누적적립금", amount: d.severanceCumulative ?? "" },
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

    <table className="sheet payroll-form-detail"
      style={{ ["--payroll-detail-font" as any]: detailFont }}>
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
