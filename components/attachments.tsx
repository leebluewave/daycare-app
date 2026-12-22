"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { RequestAttachment } from "@/lib/logic";

// 출장 증빙서류: 사진·파일 첨부. 파일은 Supabase Storage 비공개 버킷(trip-evidence)에,
// 이름·크기 같은 정보는 request_attachments 표에 둔다.
// 볼 수 있는 사람은 본인·지정 관리자·최종 결재자·승인관리 보기 권한자뿐이다 (서버 정책으로 강제).
export const EVIDENCE_BUCKET = "trip-evidence";
export const MAX_EVIDENCE_FILES = 5;
export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024; // 파일 1개 10MB
export const EVIDENCE_ACCEPT =
  "image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf," +
  ".jpg,.jpeg,.png,.webp,.heic,.heif,.pdf,.hwp,.hwpx,.doc,.docx,.xls,.xlsx";
const ALLOWED_EXT = new Set(["jpg","jpeg","png","webp","heic","heif","pdf",
  "hwp","hwpx","doc","docx","xls","xlsx"]);

export function evidenceExt(name: string) {
  const m = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : "";
}
export function fmtBytes(n: number) {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}
// 고른 파일 검사: 개수·크기·형식. 통과한 파일과 안내 문구를 돌려준다.
export function checkEvidenceFiles(files: File[], existingCount: number) {
  const ok: File[] = []; const problems: string[] = [];
  for (const f of files) {
    if (existingCount + ok.length >= MAX_EVIDENCE_FILES) {
      problems.push(`증빙서류는 신청 1건당 최대 ${MAX_EVIDENCE_FILES}개까지예요`);
      break;
    }
    if (f.size > MAX_EVIDENCE_BYTES) {
      problems.push(`${f.name}: 파일 1개는 10MB 이하만 올릴 수 있어요 (${fmtBytes(f.size)})`);
      continue;
    }
    if (f.size === 0) { problems.push(`${f.name}: 빈 파일이에요`); continue; }
    if (!ALLOWED_EXT.has(evidenceExt(f.name))) {
      problems.push(`${f.name}: 사진(JPG·PNG 등)·PDF·한글·오피스 파일만 올릴 수 있어요`);
      continue;
    }
    ok.push(f);
  }
  return { ok, problems };
}

function migrationHint(message: string) {
  return /trip-evidence|request_attachments|bucket not found|does not exist|schema cache/i.test(message)
    ? "증빙서류 첨부를 쓰려면 Supabase SQL Editor에서 migration.sql을 다시 실행해주세요"
    : message;
}

// 신청이 저장된 뒤 골라둔 파일을 올린다. 파일 경로는 신청 id 폴더 아래 무작위 이름이라
// 원래 파일명에 개인정보가 있어도 주소에 드러나지 않는다.
export async function uploadEvidence(requestId: string, employeeId: string,
  uploadedBy: string, files: File[]) {
  let uploaded = 0; const errors: string[] = [];
  for (const f of files) {
    const ext = evidenceExt(f.name) || "bin";
    const path = `${requestId}/${crypto.randomUUID()}.${ext}`;
    const up = await supabase.storage.from(EVIDENCE_BUCKET)
      .upload(path, f, { contentType: f.type || "application/octet-stream", upsert: false });
    if (up.error) { errors.push(`${f.name}: ${migrationHint(up.error.message)}`); continue; }
    const { error } = await supabase.from("request_attachments").insert({
      request_id: requestId, employee_id: employeeId, uploaded_by: uploadedBy,
      storage_path: path, file_name: f.name,
      mime_type: f.type || "application/octet-stream", size_bytes: f.size,
    });
    if (error) {
      // 정보 저장이 실패하면 방금 올린 파일도 지워 고아 파일을 남기지 않는다.
      await supabase.storage.from(EVIDENCE_BUCKET).remove([path]);
      errors.push(`${f.name}: ${migrationHint(error.message)}`);
      continue;
    }
    uploaded++;
  }
  return { uploaded, errors };
}

export async function deleteEvidence(att: RequestAttachment) {
  const rm = await supabase.storage.from(EVIDENCE_BUCKET).remove([att.storage_path]);
  if (rm.error) return migrationHint(rm.error.message);
  const { error } = await supabase.from("request_attachments").delete().eq("id", att.id);
  return error ? migrationHint(error.message) : "";
}

// 첨부 목록: 사진은 작은 미리보기, 보기 버튼은 10분짜리 임시 링크로 연다 (공개 링크 아님).
export function AttachmentList({ attachments, canDelete, onChanged, setMsg, title }: {
  attachments: RequestAttachment[]; canDelete?: boolean;
  onChanged?: () => void; setMsg?: (m: string) => void; title?: string;
}) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  useEffect(() => {
    let alive = true;
    // HEIC는 브라우저가 미리보기를 못 그리는 경우가 많아 보기 버튼으로만 연다.
    const images = attachments.filter(a => a.mime_type.startsWith("image/")
      && !/heic|heif/.test(a.mime_type));
    if (!images.length) { setThumbs({}); return; }
    supabase.storage.from(EVIDENCE_BUCKET)
      .createSignedUrls(images.map(a => a.storage_path), 600)
      .then(({ data }) => {
        if (!alive || !data) return;
        const map: Record<string, string> = {};
        data.forEach((d: any, i: number) => { if (d.signedUrl) map[images[i].id] = d.signedUrl; });
        setThumbs(map);
      });
    return () => { alive = false; };
  }, [attachments]);

  if (!attachments.length) return null;
  async function view(att: RequestAttachment) {
    const { data, error } = await supabase.storage.from(EVIDENCE_BUCKET)
      .createSignedUrl(att.storage_path, 600);
    if (error || !data?.signedUrl) {
      setMsg?.(migrationHint(error?.message || "파일을 열지 못했어요"));
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }
  async function remove(att: RequestAttachment) {
    if (!confirm(`증빙서류 "${att.file_name}"을(를) 삭제할까요?`)) return;
    setBusy(att.id);
    const err = await deleteEvidence(att);
    setBusy("");
    if (err) setMsg?.(err);
    else { setMsg?.("증빙서류를 삭제했어요"); onChanged?.(); }
  }
  return <div style={{ marginTop: 8 }}>
    <div className="muted">{title || "증빙서류"} {attachments.length}개</div>
    {attachments.map(att => <div key={att.id} className="row"
      style={{ alignItems: "center", marginTop: 6 }}>
      {thumbs[att.id]
        ? <img src={thumbs[att.id]} alt="" onClick={() => view(att)}
            style={{ width: 52, height: 52, objectFit: "cover", borderRadius: 8,
              border: "1px solid #dcc7a3", cursor: "pointer", flex: "none" }} />
        : <span className="chip c-trip" style={{ flex: "none" }}>
            {(evidenceExt(att.file_name) || "파일").toUpperCase()}</span>}
      <span style={{ flex: 1, minWidth: 120, wordBreak: "break-all" }}>
        {att.file_name} <span className="muted">({fmtBytes(Number(att.size_bytes || 0))})</span>
      </span>
      <button type="button" onClick={() => view(att)}>보기</button>
      {canDelete && <button type="button" disabled={busy === att.id}
        onClick={() => remove(att)}>삭제</button>}
    </div>)}
  </div>;
}

export const EVIDENCE_NOTICE =
  `사진(JPG·PNG 등)·PDF·한글·오피스 파일, 1개 10MB 이하, 신청 1건당 최대 ${MAX_EVIDENCE_FILES}개까지 올릴 수 있어요. ` +
  "증빙서류는 본인·관리자·최종 결재자·승인관리 보기 권한자만 볼 수 있어요. " +
  "주민등록번호처럼 필요 없는 개인정보는 가리고 올려주세요.";
