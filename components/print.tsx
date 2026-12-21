"use client";
import { Employee, LeaveRequest, Settings, TYPE_LABEL, won, weekday, eachDate, ATT_LABEL } from "@/lib/logic";

export function Stamp({ emp }: { emp?: Employee | null }) {
  if (!emp) return null;
  if (emp.stamp_image) return <span className="stamp"><img src={emp.stamp_image} alt="도장" /></span>;
  return <span className="stamp">{emp.name}</span>;
}
const blue = { background: "#dcebf7" } as const;

export function LeaveForm({ req, emp, approver, settings, priv }: any) {
  const kinds: [string, string[]][] = [["연가",["annual","am_half","pm_half","hourly"]],["경조휴가",["family_event"]],
    ["병가",["sick"]],["공가",["official"]],["산전산후휴가",["maternity"]],["기타",["unpaid"]]];
  return <div>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
      <h1 style={{letterSpacing:12}}>휴 가 신 청 서</h1>
      <table className="sheet" style={{width:170}}><tbody>
        <tr><th rowSpan={2} style={{width:34}}>결재</th><th>담당</th><th>원장</th></tr>
        <tr><td style={{height:58}}><Stamp emp={emp}/></td>
        <td>{req.status==="approved" ? <Stamp emp={approver}/> : ""}</td></tr>
      </tbody></table>
    </div>
    <table className="sheet"><tbody>
      <tr><th style={blue}>소속</th><td className="l">{settings.center_name}</td><th style={blue}>연락처</th><td>{priv?.contact||""}</td></tr>
      <tr><th style={blue}>직위</th><td>{emp?.position}</td><th style={blue}>성명</th><td>{emp?.name}</td></tr>
      <tr><th style={blue}>생년월일</th><td colSpan={3} className="l">{priv?.birth_date||""}</td></tr>
      <tr><th style={blue}>휴가종류</th><td colSpan={3} className="l">
        {kinds.map(([label,types])=>`${label}(${types.includes(req.type)?"○":" "})`).join("  ")}
        {req.type==="unpaid" ? `  ${TYPE_LABEL[req.type]}` : ""}
        {["am_half","pm_half","hourly"].includes(req.type) ? `  ${TYPE_LABEL[req.type]}` : ""}
      </td></tr>
      <tr><th style={blue}>휴가사유</th><td colSpan={3} className="l" style={{height:56}}>{req.reason}</td></tr>
      <tr><th style={blue}>인수인계</th><td colSpan={3} className="l" style={{height:56}}>{req.handover}</td></tr>
      <tr><th style={blue}>휴가기간</th><td colSpan={3} className="l">
        {req.start_date}({weekday(req.start_date)}) ~ {req.end_date}({weekday(req.end_date)})
        {req.start_time ? ` ${req.start_time}~${req.end_time}` : ""} (총 {req.days}일)
      </td></tr>
    </tbody></table>
    <p style={{marginTop:36}}>상기와 같이 휴가를 신청하오니 허락하여 주시기 바랍니다.</p>
    <p style={{textAlign:"right",marginTop:36}}>{req.created_at?.slice(0,10)}<br/>
      신청인 {emp?.name} <Stamp emp={emp}/></p>
  </div>;
}

export function TripForm({ req, emp, approver, settings }: any) {
  const t = req.trip || {}; const c = t.calc || {};
  return <div>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
      <h2>개인출장신청 및 여비정산신청서</h2>
      <table className="sheet" style={{width:190}}><tbody>
        <tr><th rowSpan={2} style={{width:34}}>결재</th><th>담당자</th><th>원장</th></tr>
        <tr><td style={{height:58}}><Stamp emp={emp}/></td>
        <td>{req.status==="approved" ? <Stamp emp={approver}/> : ""}</td></tr>
      </tbody></table>
    </div>
    <table className="sheet"><tbody>
      <tr><th>직급</th><th>성명</th><th>출장지</th><th>출장목적</th><th>서명</th></tr>
      <tr><td>{emp?.position}</td><td>{emp?.name}</td><td className="l">{t.destination}</td>
        <td className="l">{req.reason}</td><td><Stamp emp={emp}/></td></tr>
      <tr><th colSpan={5}>여비정산신청내역 및 출장복명내용</th></tr>
      <tr><th>출장복명서</th><td colSpan={4} className="l">
        일시 및 장소: {req.start_date} ~ {req.end_date}, {t.destination}<br/>수행사항: {t.report||req.handover||""}</td></tr>
    </tbody></table>
    <table className="sheet" style={{marginTop:12}}><tbody>
      <tr><th>일자</th><th>교통편</th><th>출발지</th><th>도착지</th><th>등급</th><th>금액</th></tr>
      <tr><td>{req.start_date}</td><td>{t.transportMode==="car"?"자가":"대중교통"}</td>
        <td className="l">{settings.center_name}</td><td className="l">{t.destination}</td>
        <td>{t.distanceKm?`${t.distanceKm}km`:""}</td><td>{won(c.transport||0)}</td></tr>
      <tr><td colSpan={5} className="l">교통비 {won(c.transport||0)} · 일비 {won(c.daily||0)} · 식비 {won(c.meal||0)} · 숙박비 {won(c.lodging||0)}</td>
        <td><b>합계 {won(c.total||0)}</b></td></tr>
    </tbody></table>
    <p style={{marginTop:28}}>「공무원여비규정」제16조 제1항 및 제2항에 따라 위와 같이 여비를 신청합니다.</p>
    <p style={{textAlign:"right",marginTop:28}}>{req.created_at?.slice(0,10)}<br/>신청인 {emp?.name} <Stamp emp={emp}/></p>
  </div>;
}

export function MonthlySheet({ month, employees, attendance, requests, settings }: any) {
  const [y,m] = month.split("-").map(Number);
  const days = eachDate(`${month}-01`, `${month}-${String(new Date(y,m,0).getDate()).padStart(2,"0")}`);
  const mark = (empId:string, date:string) => {
    const req = requests.find((r:LeaveRequest)=>r.employee_id===empId && r.status==="approved"
      && r.start_date<=date && r.end_date>=date);
    if (req) {
      if (req.type==="trip") return <span style={{border:"1px solid #000",borderRadius:"50%",padding:"1px 3px"}}>출</span>;
      const map:Record<string,string>={annual:"-",am_half:"오전반차",pm_half:"오후반차",hourly:"시간연차",
        unpaid:"무급",family_event:"경조",sick:"병가",official:"공가",maternity:"산전산후"};
      return map[req.type]||"";
    }
    const a = attendance.find((x:any)=>x.employee_id===empId && x.work_date===date);
    return a ? ATT_LABEL[a.status]||"" : "";
  };
  return <div>
    <style>{`@media print { @page { size: A4 landscape; margin: 8mm; } }`}</style>
    <h2 style={{textAlign:"center"}}>{settings.center_name} {y}년 {m}월 출근부</h2>
    <table className="sheet" style={{fontSize:10}}><thead>
      <tr><th>직급</th><th>성명</th>{days.map(d=><th key={d} style={{color:[0,6].includes(new Date(d+"T00:00:00").getDay())?"#c0392b":"#000"}}>
        {Number(d.slice(8))}<br/>{weekday(d)}</th>)}</tr></thead>
      <tbody>{employees.map((e:Employee)=><tr key={e.id}><td>{e.position}</td><td>{e.name}</td>
        {days.map(d=><td key={d}>{mark(e.id,d)}</td>)}</tr>)}</tbody>
    </table>
    <p className="muted">○ 출근 · △ 지각 · - 연차 · 오전/오후반차 · 무급 · 경조 · 병가 · 공가 · 산전산후 · 동그라미 안 출: 출장</p>
  </div>;
}

export function WorkLog({ month, requests, employees, approver }: any) {
  const rows = requests.filter((r:LeaveRequest)=>r.status==="approved" && r.start_date.startsWith(month))
    .sort((a:LeaveRequest,b:LeaveRequest)=>a.start_date.localeCompare(b.start_date));
  const empOf = (id:string)=>employees.find((e:Employee)=>e.id===id);
  return <div>
    <h2 style={{textAlign:"center"}}>근 무 상 황 부 ({month})</h2>
    <table className="sheet"><thead><tr>
      <th style={{width:"13%"}}>종별</th><th style={{width:"27%"}}>일시</th>
      <th>사유 또는 용무</th><th style={{width:"11%"}}>본인</th><th style={{width:"11%"}}>원장</th></tr></thead>
      <tbody>{rows.map((r:LeaveRequest)=><tr key={r.id}>
        <td>{TYPE_LABEL[r.type]}</td>
        <td>{r.start_date}{r.end_date!==r.start_date?`~${r.end_date}`:""}
          {r.start_time?` (${r.start_time}~${r.end_time})`:""} / {r.days}일</td>
        <td className="l">{r.type==="trip" ? `${r.trip?.destination||""} ${r.reason}`.trim() : r.reason}</td>
        <td><Stamp emp={empOf(r.employee_id)}/></td><td><Stamp emp={approver}/></td></tr>)}
        {rows.length===0 && <tr><td colSpan={5}>기록이 없어요</td></tr>}
      </tbody></table>
    <p className="muted">※ ‘종별’은 휴가(연가, 병가, 공가, 특별휴가), 지참, 조퇴, 외출, 출장, 결근 등을 기록.</p>
  </div>;
}

export function OperationLog({ weekStart, data, settings, duty, employees }: any) {
  const days = Array.from({length:6},(_,i)=>{
    const d=new Date(weekStart+"T00:00:00"); d.setDate(d.getDate()+i);
    return d.toISOString().slice(0,10).replace(/T.*/,"") && `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  });
  const day = (d:string)=>data.days?.[d]||{};
  const dutyNames = (d:string,slot:string)=>duty.filter((x:any)=>x.work_date===d&&x.slot===slot)
    .map((x:any)=>employees.find((e:Employee)=>e.id===x.employee_id)).filter(Boolean);
  return <div>
    <style>{`@media print { @page { size: A4 landscape; margin: 8mm; } }`}</style>
    <div style={{display:"flex",justifyContent:"space-between"}}>
      <h2>{settings.center_name} 운영일지 ({days[0]} ~ {days[5]})</h2>
      <table className="sheet" style={{width:160}}><tbody>
        <tr><th rowSpan={2}>결재</th><th>담당</th><th>원장</th></tr><tr><td style={{height:44}}></td><td></td></tr>
      </tbody></table>
    </div>
    <p>입소 영유아 성명(반명): {data.enrolled||""}　퇴소 영유아 성명(반명): {data.withdrawn||""}</p>
    <table className="sheet" style={{fontSize:11}}><thead><tr><th>구분</th>
      {days.map(d=><th key={d}>{d.slice(5)}({weekday(d)})</th>)}</tr></thead><tbody>
      <tr><th>미세먼지 10:00</th>{days.map(d=><td key={d}>{day(d).pm10_10||""}</td>)}</tr>
      <tr><th>초미세먼지 10:00</th>{days.map(d=><td key={d}>{day(d).pm25_10||""}</td>)}</tr>
      <tr><th>미세먼지 16:00</th>{days.map(d=><td key={d}>{day(d).pm10_16||""}</td>)}</tr>
      <tr><th>초미세먼지 16:00</th>{days.map(d=><td key={d}>{day(d).pm25_16||""}</td>)}</tr>
      <tr><th>행사 및 특이사항</th>{days.map(d=><td key={d} className="l">{day(d).events||""}</td>)}</tr>
      {(settings.class_names||[]).map((c:string)=><tr key={c}><th style={{whiteSpace:"nowrap"}}>{c} 현원/결석/출석</th>
        {days.map(d=>{const v=day(d).classes?.[c]||{};return <td key={d}>{v.present??""}/{v.absent??""}/{v.attend??""}</td>;})}</tr>)}
      <tr><th>영양관리</th><td colSpan={6}>급간식 운영일지 별도작성</td></tr>
      <tr><th>실습교사·자원봉사자</th>{days.map(d=><td key={d} className="l">{day(d).trainees||""}</td>)}</tr>
      <tr><th>보육교직원 관리·회의</th>{days.map(d=><td key={d} className="l">{day(d).meeting||""}</td>)}</tr>
      <tr><th>부모와의 협력</th>{days.map(d=><td key={d} className="l">{day(d).parents||""}</td>)}</tr>
      <tr><th>방문자</th>{days.map(d=><td key={d} className="l">{day(d).visitors||""}</td>)}</tr>
      <tr><th>오전 당직</th>{days.map(d=><td key={d}>{dutyNames(d,"morning").map((e:any)=>
        <span key={e.id}>{e.name}(인) <Stamp emp={e}/></span>)}</td>)}</tr>
      <tr><th>오후 당직</th>{days.map(d=><td key={d}>{dutyNames(d,"afternoon").map((e:any)=>
        <span key={e.id}>{e.name}(인) <Stamp emp={e}/></span>)}</td>)}</tr>
    </tbody></table>
    <p className="muted">미세먼지·초미세먼지 출처: {data.dustSource||"한국환경공단 에어코리아"}</p>
  </div>;
}

export function OperationLogDay({ date, data, settings, duty, employees }: any) {
  const day = data.days?.[date] || {};
  const dutyNames = (slot:string)=>duty.filter((x:any)=>x.work_date===date&&x.slot===slot)
    .map((x:any)=>employees.find((e:Employee)=>e.id===x.employee_id)).filter(Boolean);
  const classes: string[] = settings.class_names || [];
  const sum = (k:string)=>classes.reduce((s,c)=>s+(Number(day.classes?.[c]?.[k])||0),0);
  const row = (label:string, value:any, height?:number) =>
    <tr><th style={{width:"28%",whiteSpace:"nowrap"}}>{label}</th>
      <td className="l" style={height?{height}:{}}>{value}</td></tr>;
  return <div>
    <style>{`@media print { @page { size: A4 portrait; margin: 10mm; } }`}</style>
    <div style={{display:"flex",justifyContent:"space-between"}}>
      <h2>{settings.center_name} 운영일지</h2>
      <table className="sheet" style={{width:160}}><tbody>
        <tr><th rowSpan={2}>결재</th><th>담당</th><th>원장</th></tr><tr><td style={{height:44}}></td><td></td></tr>
      </tbody></table>
    </div>
    <table className="sheet" style={{fontSize:12}}><tbody>
      {row("일시", `${date} (${weekday(date)}요일)`)}
      {row("입소 영유아 성명(반명)", data.enrolled||"")}
      {row("퇴소 영유아 성명(반명)", data.withdrawn||"")}
      {row("미세먼지 10:00", day.pm10_10||"")}
      {row("초미세먼지 10:00", day.pm25_10||"")}
      {row("미세먼지 16:00", day.pm10_16||"")}
      {row("초미세먼지 16:00", day.pm25_16||"")}
      {row("행사 및 특이사항", day.events||"", 72)}
      {classes.map(c=>{const v=day.classes?.[c]||{};
        return <tr key={c}><th style={{whiteSpace:"nowrap"}}>{c} 현원/결석/출석</th>
          <td className="l">{v.present??""} / {v.absent??""} / {v.attend??""}</td></tr>;})}
      {classes.length>0 && row("합계 현원/결석/출석", `${sum("present")} / ${sum("absent")} / ${sum("attend")}`)}
      {row("영양관리", "급간식 운영일지 별도작성")}
      {row("실습교사·자원봉사자", day.trainees||"", 40)}
      {row("보육교직원 관리·회의", day.meeting||"", 56)}
      {row("부모와의 협력", day.parents||"", 40)}
      {row("방문자", day.visitors||"", 40)}
      {row("오전 당직", dutyNames("morning").map((e:any)=>
        <span key={e.id} style={{marginRight:12}}>{e.name}(인) <Stamp emp={e}/></span>))}
      {row("오후 당직", dutyNames("afternoon").map((e:any)=>
        <span key={e.id} style={{marginRight:12}}>{e.name}(인) <Stamp emp={e}/></span>))}
    </tbody></table>
    <p className="muted">미세먼지·초미세먼지 출처: {data.dustSource||"한국환경공단 에어코리아"}</p>
  </div>;
}
