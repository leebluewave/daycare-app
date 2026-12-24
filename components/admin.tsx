"use client";
import { useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { DEFAULT_CLASS_SIZES, Employee, PERMS, POSITIONS, Settings, adminManager, operationManager, remainingLeave, sortEmployees } from "@/lib/logic";

const blankPerms = { approve:false, approvals:false, attendance:false, operation:false, worklog:false, ledger:false, schedule:false, staff:false };

// 관리자 항목은 기본 접힘 — 스크롤을 많이 내리지 않고 제목만 보고 골라 펼친다.
function AdminSection({ title, open, onToggle, children, sectionRef }: any) {
  return <div className="card" ref={sectionRef}>
    <button type="button" onClick={onToggle} aria-expanded={!!open}
      style={{display:"flex",width:"100%",justifyContent:"space-between",alignItems:"center",
        textAlign:"left",fontWeight:700,fontSize:17,padding:"6px 2px",border:0}}>
      <span>{title}</span>
      <span aria-hidden="true" style={{fontSize:14,whiteSpace:"nowrap"}}>{open ? "▲ 접기" : "▼ 펼치기"}</span>
    </button>
    {open && <div style={{marginTop:12}}>{children}</div>}
  </div>;
}

export default function Admin({ employees: rawEmployees, settings, requests, reload, me }: any) {
  const employees = sortEmployees(rawEmployees || []);
  const [form, setForm] = useState<any>({ name:"", position:"보육교사", work_start_date:"",
    leave_generated:0, leave_used_before:0, permissions:{...blankPerms} });
  const [bulk, setBulk] = useState("");
  const [msg, setMsg] = useState("");
  const [invite, setInvite] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [inviteFor, setInviteFor] = useState("");
  const [issuing, setIssuing] = useState("");
  const [bulkPermBusy, setBulkPermBusy] = useState("");
  const [stampBusy, setStampBusy] = useState(false);
  const [stampMsg, setStampMsg] = useState("");
  const inviteRef = useRef<HTMLDivElement>(null);
  const employeeFormRef = useRef<HTMLDivElement>(null);
  const [set, setSet] = useState<Settings>(settings);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const toggleSection = (key: string) =>
    setOpenSections(prev => ({ ...prev, [key]: !prev[key] }));
  const openSection = (key: string) =>
    setOpenSections(prev => prev[key] ? prev : { ...prev, [key]: true });

  async function saveEmployee() {
    if (Number(form.leave_used_before) > Number(form.leave_generated)) {
      setMsg("그전 사용일수가 생성 개수보다 많을 수 없어요"); return;
    }
    const payload = { ...form, work_start_date: form.work_start_date || null,
      leave_generated: Number(form.leave_generated), leave_used_before: Number(form.leave_used_before) };
    const { error } = form.id
      ? await supabase.from("employees").update(payload).eq("id", form.id)
      : await supabase.from("employees").insert(payload);
    setMsg(error ? error.message : "저장했어요");
    if (!error) { setForm({ name:"", position:"보육교사", work_start_date:"", leave_generated:0,
      leave_used_before:0, permissions:{...blankPerms} }); setStampMsg(""); reload(); }
  }
  function editEmployee(e: Employee) {
    setForm({ ...e, work_start_date: e.work_start_date || "",
      permissions: { ...blankPerms, ...e.permissions } });
    setStampMsg("");
    openSection("employee");
    setTimeout(() => employeeFormRef.current?.scrollIntoView({ behavior:"smooth", block:"start" }), 50);
  }
  // 관리자가 다른 직원(원장 등) 도장 이미지도 올릴 수 있게 한다.
  // 수정 중인 직원은 파일을 고르는 즉시 저장되고, 새 직원은 등록할 때 함께 저장된다.
  async function uploadStamp(file: File) {
    if (stampBusy) return;
    setStampBusy(true); setStampMsg("");
    try {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image(); img.src = url;
        await img.decode();
        const canvas = document.createElement("canvas"); canvas.width = canvas.height = 256;
        const ctx = canvas.getContext("2d")!;
        const scale = Math.min(256 / img.naturalWidth, 256 / img.naturalHeight);
        const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
        ctx.drawImage(img, (256 - w) / 2, (256 - h) / 2, w, h);
        const stampImage = canvas.toDataURL("image/png");
        if (form.id) {
          const { error } = await supabase.from("employees")
            .update({ stamp_image: stampImage }).eq("id", form.id);
          if (error) { setStampMsg(`도장을 올리지 못했어요: ${error.message}`); return; }
          setForm({ ...form, stamp_image: stampImage });
          setStampMsg(`${form.name || "직원"} 선생님 도장 이미지를 올렸어요`);
          reload();
        } else {
          setForm({ ...form, stamp_image: stampImage });
          setStampMsg("도장 이미지를 골랐어요. 직원 등록을 누르면 함께 저장돼요");
        }
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      setStampMsg("이미지 파일을 읽지 못했어요. 다른 사진으로 다시 골라주세요");
    } finally {
      setStampBusy(false);
    }
  }
  async function clearStamp() {
    if (stampBusy) return;
    if (!form.id) {
      setForm({ ...form, stamp_image: null });
      setStampMsg("고른 도장 이미지를 지웠어요. 이름으로 자동 생성돼요");
      return;
    }
    setStampBusy(true); setStampMsg("");
    const { error } = await supabase.from("employees")
      .update({ stamp_image: null }).eq("id", form.id);
    setStampBusy(false);
    if (error) { setStampMsg(`자동 도장으로 되돌리지 못했어요: ${error.message}`); return; }
    setForm({ ...form, stamp_image: null });
    setStampMsg(`${form.name || "직원"} 선생님 도장을 이름 자동 생성으로 되돌렸어요`);
    reload();
  }
  // 권한 일괄 설정: 권한 하나를 전체 직원에게 한 번에 켜거나 끈다.
  // '직원·설정 관리'를 끌 때는 본인 것만 남긴다 — 본인까지 끄면 관리자 화면에
  // 다시 들어갈 수 없어서 잠기기 때문이다.
  async function setPermForAll(key: string, label: string, value: boolean) {
    const targets = employees.filter((e: Employee) =>
      !!e.permissions?.[key as keyof typeof blankPerms] !== value
      && !(key === "staff" && !value && e.id === me?.id));
    if (!targets.length) { setMsg(`'${label}' 권한은 이미 전체 직원에게 ${value ? "켜져" : "꺼져"} 있어요`); return; }
    const warn = key === "staff" && value
      ? "\n\n주의: 전원이 직원 등록·설정 변경까지 할 수 있게 돼요."
      : key === "staff" && !value
      ? "\n\n내 '직원·설정 관리' 권한은 관리자 화면에 계속 들어갈 수 있게 그대로 둬요."
      : (key === "approve" || key === "approvals") && value
      ? "\n\n주의: 승인 관련 권한이라 전원이 볼 수 있게 돼요."
      : "";
    if (!confirm(`전체 직원 ${employees.length}명에게 '${label}' 권한을 ${value ? "켤까요" : "끌까요"}?`
      + ` (바뀌는 직원 ${targets.length}명)${warn}`)) return;
    setBulkPermBusy(`${key}:${value}`); setMsg("");
    const results = await Promise.all(targets.map(async (e: Employee) => {
      const { error } = await supabase.from("employees")
        .update({ permissions: { ...blankPerms, ...e.permissions, [key]: value } })
        .eq("id", e.id);
      return { e, error };
    }));
    const failed = results.filter(r => r.error);
    const done = results.length - failed.length;
    // 수정 중인 직원이 바뀌었으면 폼 체크박스도 맞춰둔다 (옛 값으로 덮어쓰지 않게)
    if (form.id && results.some(r => r.e.id === form.id && !r.error)) {
      setForm({ ...form, permissions: { ...form.permissions, [key]: value } });
    }
    setBulkPermBusy("");
    setMsg(failed.length
      ? `'${label}' 권한 ${value ? "켜기" : "끄기"}: ${done}명 적용, ${failed.length}명 실패 (${failed[0].error?.message})`
      : `전체 직원에게 '${label}' 권한을 ${value ? "켰어요" : "껐어요"} (${done}명 변경)`);
    reload();
  }
  async function saveBulk() {
    const rows: any[] = [];
    for (const [i, line] of bulk.split("\n").entries()) {
      if (!line.trim()) continue;
      const parts = line.includes("\t") ? line.split("\t") : line.split(",");
      const [name, position, start, gen, used] = parts.map(s => s?.trim());
      if (name === "이름") continue;
      if (!POSITIONS.includes(position)) { setMsg(`${i+1}번째 줄 직급을 확인해줘: ${position}`); return; }
      if (Number(used||0) > Number(gen||0)) { setMsg(`${i+1}번째 줄 ${name}: 그전 사용일수가 생성 개수보다 많아요`); return; }
      // 같은 사람을 두 번 등록하면 연차도 따로 쌓이므로 중복 등록을 막는다.
      if (employees.some((e:any)=>e.name === name) || rows.some(r=>r.name === name)) {
        setMsg(`${i+1}번째 줄 ${name}: 이미 등록된 이름이에요. 중복 등록은 안 돼요`); return;
      }
      rows.push({ name, position, work_start_date: start || null,
        leave_generated: Number(gen||0), leave_used_before: Number(used||0), permissions: {...blankPerms} });
    }
    const { error } = await supabase.from("employees").insert(rows);
    setMsg(error ? error.message : `${rows.length}명 등록했어요`);
    if (!error) { setBulk(""); reload(); }
  }
  async function issue(emp: Employee) {
    openSection("list");
    setIssuing(emp.id); setMsg(""); setInvite(""); setInviteCode(""); setInviteFor(emp.id);
    try {
      const { data, error } = await supabase.rpc("issue_invite_code", { p_employee_id: emp.id });
      if (error) { setMsg(`초대 코드 발급 실패: ${error.message}`); return; }
      if (!data) { setMsg("초대 코드 발급 실패: 코드가 비어 있어요. 다시 눌러주세요"); return; }
      const appLink = settings.app_link || (typeof window !== "undefined" ? window.location.origin : "https://daycare-app-swart.vercel.app");
      setInviteCode(String(data));
      setInvite(`[${settings.center_name}] ${emp.name} ${emp.position} 선생님, 근태 앱 초대예요.\n`
        + `앱 링크: ${appLink}\n`
        + `초대 코드: ${data} (한 번만 쓸 수 있어요)\n\n`
        + `선생님, 근태 앱 시범 사용 안내드려요.\n`
        + `1. 위 링크를 열고 메일과 비밀번호를 누른 뒤 회원가입해주세요.\n`
        + `2. 초대코드를 넣고 연결하기를 눌러주세요.\n`
        + `3. 연결되면 홈 화면에 추가해두면 앱처럼 바로 열려요. (안드로이드: 크롬 점 세 개 > 설치 및 바로가기 만들기 또는 홈 화면에 추가 / 아이폰: 공유 > 홈 화면에 추가)\n`
        + `4. 출근 체크가 되는지 살펴봐주세요.\n`
        + `안 되거나 이상한 화면이 나오면 캡처해서 보내주세요.`);
      setMsg(`${emp.name} 선생님 초대 코드를 발급했어요. 아래 초대 문구를 복사해서 보내세요`);
      reload();
    } catch (e:any) {
      setMsg(`초대 코드 발급 실패: ${e?.message || "알 수 없는 오류"}`);
    } finally {
      setIssuing("");
      setTimeout(()=>inviteRef.current?.scrollIntoView({behavior:"smooth",block:"center"}), 50);
    }
  }
  async function saveSettings() {
    const payload: any = {
      center_name: set.center_name, center_address: set.center_address,
      final_approver_id: set.final_approver_id || null,
      operation_manager_id: set.operation_manager_id || operationManager(set, employees)?.id || null,
      admin_manager_id: set.admin_manager_id || adminManager(set, employees)?.id || null,
      class_names: set.class_names, class_sizes: set.class_sizes || {},
      airkorea_station: set.airkorea_station,
      app_link: set.app_link, workday_hours: Number(set.workday_hours),
      expense_rates: set.expense_rates, updated_at: new Date().toISOString(),
    };
    let { error } = await supabase.from("settings").update(payload).eq("id", 1);
    if (error && /(class_sizes|operation_manager_id|admin_manager_id)/.test(error.message)) {
      // 아직 migration.sql 재실행 전이면 새 열만 빼고 저장 (담당자는 이효숙 기본값으로 표시됨)
      delete payload.class_sizes; delete payload.operation_manager_id; delete payload.admin_manager_id;
      ({ error } = await supabase.from("settings").update(payload).eq("id", 1));
      if (!error) { setMsg("설정을 저장했어요. 반별 현원·운영일지 담당자 저장은 Supabase에서 migration.sql을 다시 실행한 뒤 가능해요"); reload(); return; }
    }
    setMsg(error ? error.message : "설정을 저장했어요"); reload();
  }
  return <div>
    {msg && <div className="card">{msg}</div>}
    <AdminSection title={`직원 목록 (${employees.length}명)`} open={!!openSections.list} onToggle={()=>toggleSection("list")}>
      {msg && <p style={{background:"#fff3d6",border:"1px solid #e0bf87",borderRadius:8,padding:"8px 10px"}}>{msg}</p>}
      {invite && <div ref={inviteRef} style={{background:"#fdf6ea",border:"1px solid #e0bf87",borderRadius:8,padding:10,marginBottom:10}}><label>초대 문구 (복사해서 보내세요)</label>
        <textarea rows={12} readOnly value={invite} />
        <div className="row" style={{marginTop:8}}>
          <button className="primary" onClick={async()=>{ try{ await navigator.clipboard.writeText(invite); setMsg("초대 문구 전체를 복사했어요"); }catch{ setMsg("복사가 안 되면 문구를 길게 눌러 직접 복사해주세요"); } }}>문구 전체 복사</button>
          {inviteCode && <button onClick={async()=>{ try{ await navigator.clipboard.writeText(inviteCode); setMsg(`초대 코드만 복사했어요: ${inviteCode}`); }catch{ setMsg("복사가 안 되면 코드를 길게 눌러 직접 복사해주세요"); } }}>코드만 복사</button>}
        </div>
        {inviteCode && <p className="muted" style={{marginTop:6}}>초대 코드: <b>{inviteCode}</b></p>}</div>}
      <div className="admin-summary">
        <span>전체 {employees.length}명</span>
        <span>가입 완료 {employees.filter((e:Employee)=>e.auth_user_id).length}명</span>
        <span>미가입 {employees.filter((e:Employee)=>!e.auth_user_id).length}명</span>
      </div>
      <div className="admin-emp-list">
      {employees.map((e:Employee)=><div key={e.id} className="admin-emp">
        <div className="admin-emp-head"><b>{e.name}</b><span className="admin-pos">{e.position}</span></div>
        <div className="admin-emp-meta">
          <span className="admin-tag leave">남은 연차 {remainingLeave(e, requests)}일</span>
          <span className={`admin-tag ${e.auth_user_id ? "joined" : "notjoined"}`}>{e.auth_user_id ? "가입 완료" : "미가입"}</span>
          <span className="admin-tag">{e.stamp_image ? "도장 이미지 있음" : "자동 도장"}</span>
        </div>
        <div className="admin-emp-actions">
          <button onClick={()=>editEmployee(e)}>수정</button>
          <button disabled={issuing===e.id} onClick={()=>issue(e)}>{issuing===e.id ? "발급 중…" : "초대 코드 발급"}</button>
          <button className="danger" onClick={async()=>{ if(confirm(`${e.name} ${e.position} 직원을 지울까요? 기록도 함께 지워져요`)) {
            const {error}=await supabase.from("employees").delete().eq("id",e.id);
            setMsg(error?error.message:"지웠어요"); reload(); }}}>삭제</button>
        </div></div>)}
      </div>
    </AdminSection>

    <AdminSection title="권한 일괄 설정" open={!!openSections.perms} onToggle={()=>toggleSection("perms")}>
      <p className="muted">권한마다 전체 직원({employees.length}명)에게 한 번에 켜거나 끌 수 있어요.
        예를 들어 '내 연차대장 보기'를 모두 켜면 선생님 전원이 자기 연차만 볼 수 있어요.
        '직원·설정 관리'를 모두 끌 때도 내 권한은 관리자 화면에 계속 들어갈 수 있게 그대로 남아요.</p>
      <div className="admin-perm-list">
      {PERMS.map(([k,label])=>{
        const onCount = employees.filter((e:Employee)=>!!e.permissions?.[k]).length;
        const canOff = employees.some((e:Employee)=>!!e.permissions?.[k]
          && !(k === "staff" && e.id === me?.id));
        const busyOn = bulkPermBusy === `${k}:true`, busyOff = bulkPermBusy === `${k}:false`;
        return <div key={k} className="admin-perm">
          <div className="admin-perm-head"><b>{label}</b>
            <span className="admin-perm-count">{onCount}/{employees.length}명 켜짐</span></div>
          <div className="admin-perm-actions">
            <button disabled={!!bulkPermBusy || onCount === employees.length}
              onClick={()=>setPermForAll(k, label, true)}>{busyOn ? "적용 중…" : "모두 켜기"}</button>
            <button disabled={!!bulkPermBusy || !canOff}
              onClick={()=>setPermForAll(k, label, false)}>{busyOff ? "적용 중…" : "모두 끄기"}</button>
          </div>
        </div>;
      })}
      </div>
    </AdminSection>

    <AdminSection sectionRef={employeeFormRef} title={`직원 등록·수정${form.id && form.name ? ` — ${form.name} ${form.position}` : ""}`} open={!!openSections.employee} onToggle={()=>toggleSection("employee")}>
      <div className="admin-group"><h4>기본 정보</h4>
      <div className="grid2">
        <div><label>이름</label><input value={form.name} onChange={e=>setForm({...form,name:e.target.value})} /></div>
        <div><label>직급</label><select value={form.position} onChange={e=>setForm({...form,position:e.target.value})}>
          {POSITIONS.map(p=><option key={p}>{p}</option>)}</select></div>
        <div><label>근무시작일</label><input type="date" value={form.work_start_date||""}
          onChange={e=>setForm({...form,work_start_date:e.target.value})} /></div>
      </div></div>
      <div className="admin-group"><h4>연차</h4>
      <div className="grid2">
        <div><label>연차 생성 개수</label><input type="number" step="0.5" value={form.leave_generated}
          onChange={e=>setForm({...form,leave_generated:e.target.value})} /></div>
        <div><label>그전 연차 사용일수</label><input type="number" step="0.5" value={form.leave_used_before}
          onChange={e=>setForm({...form,leave_used_before:e.target.value})} /></div>
      </div></div>
      <div className="admin-group"><h4>도장</h4>
      <label>도장 이미지 올리기 (안 올리면 이름으로 자동 생성)</label>
      <div className="row" style={{alignItems:"center"}}>
        {form.stamp_image
          ? <img src={form.stamp_image} alt={`${form.name || "직원"} 도장 미리보기`}
              style={{width:64,height:64,objectFit:"contain",background:"#fff",border:"1px solid #e5d5b8",borderRadius:8,padding:4}} />
          : <span className="muted">지금은 이름 자동 도장이에요</span>}
        <input type="file" accept="image/*" disabled={stampBusy}
          style={{flex:1,minWidth:180}}
          onChange={e=>{ const f=e.target.files?.[0]; e.target.value=""; if (f) uploadStamp(f); }} />
        {form.stamp_image && <button type="button" disabled={stampBusy} onClick={clearStamp}>
          자동 도장으로 되돌리기</button>}
      </div>
      <p className="muted">{form.id
        ? "원장님 등 다른 직원 도장도 여기서 올릴 수 있어요. 파일을 고르면 바로 저장돼요."
        : "새 직원 도장은 파일을 고른 뒤 직원 등록을 누르면 함께 저장돼요."}</p>
      {stampBusy && <p className="muted">도장 이미지를 올리는 중이에요…</p>}
      {stampMsg && <p style={{background:"#fff3d6",border:"1px solid #e0bf87",borderRadius:8,padding:"8px 10px"}}>{stampMsg}</p>}
      </div>
      <div className="admin-group"><h4>권한</h4>
      <div className="admin-perm-grid">
        {PERMS.map(([k,label])=><label key={k} className={`admin-perm-check${form.permissions[k] ? " on" : ""}`}>
          <input type="checkbox" checked={!!form.permissions[k]}
            onChange={e=>setForm({...form,permissions:{...form.permissions,[k]:e.target.checked}})} />{label}</label>)}
      </div>
      <p className="muted">승인관리는 기본적으로 지정 관리자(이효숙)와 최종 결재자(원장)만 볼 수 있어요.
        다른 직원도 보게 하려면 그 직원에게 '승인관리 보기' 권한을 체크해주세요.
        '내 연차대장 보기'를 체크하면 그 직원은 본인 연차 잔여·사용 내역만 볼 수 있어요(다른 직원 것은 안 보이고 수정도 안 돼요).
        교사 근무시간 안내는 모든 교직원이 볼 수 있고, 수정은 지정 관리자(이효숙)와
        '교사 근무시간 안내 수정'을 체크한 담당 교사만 할 수 있어요.</p>
      </div>
      <button className="primary admin-save" onClick={saveEmployee}>{form.id ? "수정 저장" : "직원 등록"}</button>
    </AdminSection>

    <AdminSection title="어린이집 설정" open={!!openSections.settings} onToggle={()=>toggleSection("settings")}>
      <div className="admin-group"><h4>어린이집 정보</h4>
      <label>어린이집명</label><input value={set.center_name} onChange={e=>setSet({...set,center_name:e.target.value})} />
      <label>어린이집 주소</label><input value={set.center_address} onChange={e=>setSet({...set,center_address:e.target.value})} />
      </div>
      <div className="admin-group"><h4>결재·담당자</h4>
      <label>최종 결재자 (한 명)</label>
      <select value={set.final_approver_id||""} onChange={e=>setSet({...set,final_approver_id:e.target.value||null})}>
        <option value="">아직 지정 안 함</option>
        {employees.map((e:Employee)=><option key={e.id} value={e.id}>{e.name} {e.position}</option>)}
      </select>
      <label>운영일지 담당자</label>
      <select value={set.operation_manager_id || operationManager(set, employees)?.id || ""}
        onChange={e=>setSet({...set,operation_manager_id:e.target.value||null})}>
        <option value="">지정 안 함 (이효숙 사무원 기본)</option>
        {employees.map((e:Employee)=><option key={e.id} value={e.id}>{e.name} {e.position}</option>)}
      </select>
      <label>관리자 (전 직원 대리 관리, 한 명만)</label>
      <select value={set.admin_manager_id || adminManager(set, employees)?.id || ""}
        disabled={adminManager(settings, employees)?.id !== me?.id}
        onChange={e=>setSet({...set,admin_manager_id:e.target.value||null})}>
        {employees.map((e:Employee)=><option key={e.id} value={e.id}>{e.name} {e.position}</option>)}
      </select>
      <p className="muted">다른 직원 출결·휴가·당직을 대신 관리하는 건 이 관리자 한 명만 할 수 있어요. 관리자 변경도 본인만 가능해요.</p>
      </div>
      <div className="admin-group"><h4>반·현원</h4>
      <label>반 이름 (쉼표로 구분)</label>
      <input value={(set.class_names||[]).join(",")} onChange={e=>setSet({...set,class_names:e.target.value.split(",").map(s=>s.trim()).filter(Boolean)})} />
      <label>반별 현원 (운영일지 기본값)</label>
      <div className="grid2">
        {(set.class_names||[]).map((c:string)=><div key={c}><label>{c} 현원</label>
          <input type="number" min="0" value={set.class_sizes?.[c] ?? DEFAULT_CLASS_SIZES[c] ?? ""}
            onChange={e=>setSet({...set,class_sizes:{...(set.class_sizes||{}),[c]:Number(e.target.value)}})} /></div>)}
      </div>
      <p className="muted">합계 {(set.class_names||[]).reduce((s:number,c:string)=>s+(Number(set.class_sizes?.[c] ?? DEFAULT_CLASS_SIZES[c])||0),0)}명 · 토요일은 결석이 현원 전원, 출석 0으로 기본 반영돼요</p>
      </div>
      <div className="admin-group"><h4>기타 설정</h4>
      <label>에어코리아 측정소</label><input value={set.airkorea_station} onChange={e=>setSet({...set,airkorea_station:e.target.value})} />
      <label>초대 문구에 넣을 앱 링크 (비우면 현재 접속 주소가 자동으로 들어가요)</label><input value={set.app_link} placeholder="https://daycare-app-swart.vercel.app" onChange={e=>setSet({...set,app_link:e.target.value})} />
      <label>하루 근무시간 (시간연차 계산)</label><input type="number" value={set.workday_hours}
        onChange={e=>setSet({...set,workday_hours:Number(e.target.value)})} />
      </div>
      <div className="admin-group"><h4>출장여비 금액 기준</h4>
      <div className="grid2">
        {Object.entries(set.expense_rates||{}).map(([k,v])=><div key={k}><label>{({
          localUnder4:"관내 4시간 미만", localOver4:"관내 4시간 이상",
          dailyDirector:"일비 원장", dailyTeacher:"일비 보육교사", dailyOther:"일비 기타교직원",
          mealDirector:"식비 원장", mealTeacher:"식비 보육교사", mealOther:"식비 기타교직원",
          lodging:"숙박비", car50:"자가용 50km 이하", car90:"자가용 50~90km",
          car130:"자가용 90~130km", carOver130:"자가용 130km 이상",
        } as Record<string,string>)[k] || k}</label>
          <input type="number" value={v} onChange={e=>setSet({...set,expense_rates:{...set.expense_rates,[k]:Number(e.target.value)}})} /></div>)}
      </div>
      </div>
      <button className="primary admin-save" onClick={saveSettings}>설정 저장</button>
    </AdminSection>

    <AdminSection title="일괄 등록" open={!!openSections.bulk} onToggle={()=>toggleSection("bulk")}>
      <p className="muted">한 줄에 이름, 직급, 근무시작일, 연차 생성 개수, 그전 사용일수 순서. 엑셀 표를 복사해 붙여넣어도 돼요.</p>
      <textarea rows={6} value={bulk} onChange={e=>setBulk(e.target.value)}
        placeholder={"홍길동, 보육교사, 2024-03-01, 15, 3"} />
      <button className="primary admin-save" onClick={saveBulk}>한 번에 등록</button>
    </AdminSection>
  </div>;
}
