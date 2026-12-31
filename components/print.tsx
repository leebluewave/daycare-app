"use client";
import { Employee, LeaveRequest, Settings, TYPE_LABEL, won, weekday, eachDate, ATT_LABEL, effectiveClass, operationManager, adminManager, sortEmployees, SINGLE_DAY_TYPES, formatDust} from "@/lib/logic";

export function Stamp({ emp, small}: { emp?: Employee | null; small?: boolean}) {
if (!emp) return null;
const cls = small? "stamp stamp-sm": "stamp";
if (emp.stamp_image) return <span className={`${cls} stamp-img`}><img src={emp.stamp_image} alt="도장" /></span>;
return <span className={cls}>{emp.name}</span>;
}

const blue = { background: "#dbe5f1"} as const; // 휴가신청서·근무상황부 라벨 (연파랑)
const peach = { background: "#f6c39a"} as const; // 운영일지 라벨 (살구)
const peachLight = { background: "#fbe0cb"} as const;
const grayBand = { background: "#eeeeee"} as const; // 출장신청서 띠 (기준 양식 연회색)

export function Approval({ emp, approver, approved, label = "담당", headStyle, nameText, compact, hideApproverStamp}: any) {
return <table className={`sheet approval${compact? " approval-sm": ""}`}><colgroup><col style={{ width: 26 }} /><col /><col /></colgroup><tbody>
<tr><th rowSpan={2} style={headStyle}>결<br/>재</th>
<th style={headStyle}>{label}</th><th style={headStyle}>원장</th></tr>
<tr><td className="approval-cell">{nameText? (emp?.name || ""): <Stamp emp={emp} small />}</td>
<td className="approval-cell">{approved && !hideApproverStamp? <Stamp emp={approver} small />: ""}</td></tr>
</tbody></table>;
}
const fmtDate = (d?: string) => {
if (!d) return "";
const [y, m, day] = d.slice(0, 10).split("-").map(Number);
return `${y}년 ${m}월 ${day}일`;
};

export function LeaveForm({ req, emp, approver, settings, priv}: any) {
const kinds: [string, string[]][] = [["연가", ["annual", "am_half", "pm_half", "hourly"]], ["경조휴가", ["family_event"]],
["병가", ["sick"]], ["공가", ["official"]], ["산전산후휴가", ["maternity"]], ["기타", ["unpaid"]]];
const extra = req.type === "unpaid"? TYPE_LABEL[req.type]
: ["am_half", "pm_half", "hourly"].includes(req.type)? TYPE_LABEL[req.type]: "";
return <div className="form-page leave-page">
<div className="form-head">
<h1 className="form-title" style={{ letterSpacing: 14}}>휴 가 신 청 서</h1>
<Approval emp={emp} approver={approver} approved={req.status === "approved"} headStyle={blue} />
</div>
<table className="sheet form-table"><colgroup>
<col style={{ width: "16%"}} /><col style={{ width: "17%"}} /><col style={{ width: "16%"}} />
<col style={{ width: "17%"}} /><col style={{ width: "16%"}} /><col style={{ width: "18%"}} /></colgroup><tbody>
<tr><th style={blue}>소 속</th><td colSpan={2}>{settings.center_name}</td>
<th style={blue}>연락처</th><td colSpan={2}>{priv?.contact || ""}</td></tr>
<tr><th style={blue}>직 위</th><td>{emp?.position}</td><th style={blue}>성 명</th><td>{emp?.name}</td>
<th style={blue}>생년월일</th><td>{priv?.birth_date || ""}</td></tr>
<tr><th style={blue}>휴가종류</th><td colSpan={5} className="leave-kinds">
{kinds.map(([label, types]) =>
<span key={label} className="leave-kind">{label} ( {types.includes(req.type)? "○": "　"})</span>)}
{extra && <span className="leave-kind">{extra}</span>}
</td></tr>
<tr><th style={blue}>휴가사유</th><td colSpan={5} style={{ height: 150}}>{req.reason}</td></tr>
<tr><th style={blue}>인수인계</th><td colSpan={5} style={{ height: 150}}>{req.handover}</td></tr>
<tr><th style={blue}>휴가기간</th><td colSpan={5}>
{fmtDate(req.start_date)}({weekday(req.start_date)}){req.end_date !== req.start_date ? ` ~ ${fmtDate(req.end_date)}(${weekday(req.end_date)})` : ""}
{req.start_time? ` ${req.start_time}~${req.end_time}`: ""}　총 ( {req.days})일간
</td></tr>
<tr><td colSpan={6} className="form-foot">
<p>상기와 같이 휴가를 신청하오니 허락하여 주시기 바랍니다.</p>
<p>{fmtDate(req.created_at?.slice(0, 10))}</p>
<p className="sign-line">신 청 인:　{emp?.name} {emp? <Stamp emp={emp} small />: "(인)"}</p>
</td></tr>
</tbody></table>
</div>;
}

export function TripForm({ req, emp, approver, settings}: any) {
const t = req.trip || {}; const c = t.calc || {};
const amounts: [string, number][] = [["교통비", c.transport || 0], ["일비", c.daily || 0],
["식비", c.meal || 0], ["숙박비", c.lodging || 0]];
return <div className="form-page trip-page">
<div className="form-head trip-head">
<h1 className="form-title trip-title">개인출장신청 및 여비정산신청서</h1>
<Approval emp={emp} approver={approver} approved={req.status === "approved"} label="담당자" nameText hideApproverStamp />
</div>
<table className="sheet form-table trip-table"><colgroup>
<col style={{ width: "9.2%"}} /><col style={{ width: "10.5%"}} /><col style={{ width: "7.1%"}} />
<col style={{ width: "10.5%"}} /><col style={{ width: "10.4%"}} /><col style={{ width: "9.8%"}} />
<col style={{ width: "10.5%"}} /><col style={{ width: "24.2%"}} /><col style={{ width: "7.8%"}} />
</colgroup><tbody>
<tr className="trip-r-band"><td colSpan={9} className="l" style={grayBand}><b>【출장신청】</b>　다음과 같이 출장을 명함.</td></tr>
<tr className="trip-r-head"><th>직　급</th><th>성　명</th><th colSpan={2}>출장지</th><th colSpan={4}>출장목적</th><th>서　명</th></tr>
<tr className="trip-r-data"><td>{emp?.position}</td><td>{emp?.name}</td><td colSpan={2}>{t.destination}</td>
<td colSpan={4}>{req.reason}</td><td>{emp?.position === "원장" ? "" : <Stamp emp={emp} small />}</td></tr>
<tr className="trip-r-band"><th colSpan={9} style={grayBand}>여비정산신청내역 및 출장복명내용</th></tr>
<tr className="trip-r-when"><th rowSpan={2} className="trip-vlabel">출<br/>장<br/>복<br/>명<br/>서</th><th colSpan={2}>일시 및 장소</th>
<td colSpan={6} className="l top trip-content">
{fmtDate(req.start_date)}({weekday(req.start_date)}){t.startTime? ` ${t.startTime}`: ""}
{req.end_date!== req.start_date? ` ~ ${fmtDate(req.end_date)}(${weekday(req.end_date)})${t.endTime? ` ${t.endTime}`: ""}`: (t.endTime? ` ~ ${t.endTime}`: "")}
<br />{t.address || t.destination || ""}</td></tr>
<tr className="trip-r-report"><th colSpan={2}>수행사항</th><td colSpan={6} className="l top trip-content">{t.report || req.handover || ""}</td></tr>
<tr className="trip-r-fare-head"><th rowSpan={6} className="trip-vlabel"><u>운　임</u></th><th colSpan={2}><u>일　자</u></th><th><u>교통편</u></th><th><u>출발지</u></th>
<th><u>도착지</u></th><th><u>등　급</u></th><th colSpan={2}><u>금　액</u></th></tr>
{amounts.map(([label, amt], i) =>
<tr key={label} className="trip-r-fare">
<td colSpan={2}>{i === 0? <>{Number(req.start_date.slice(5, 7))}월{Number(req.start_date.slice(8))}일{req.end_date !== req.start_date ? <><br />~{Number(req.end_date.slice(5, 7))}월{Number(req.end_date.slice(8))}일</> : ""}</> : ""}</td>
<td>{i === 0? (t.transportMode === "car"? "자가": "대중교통"): ""}</td>
<td>{i === 0? settings.center_name: ""}</td>
<td>{i === 0? (t.destination || ""): ""}</td>
<td>{i === 0 && t.distanceKm? `${t.distanceKm}km`: ""}</td>
<td colSpan={2}>{label}{label === "교통비"? "": " "}{won(amt)}</td></tr>)}
<tr className="trip-r-fare"><td colSpan={6}></td><td colSpan={2}>합계 {won(c.total || 0)}</td></tr>
<tr className="trip-r-foot"><td colSpan={9} className="form-foot trip-foot">
<p className="l">「공무원여비규정」제16조 제1항 및 <u>제2항</u>의 규정에 의하여 관계서류를 첨부하여 위와 같이<br />여비의 정산을 신청합니다.</p>
<p className="trip-foot-date">{fmtDate((()=>{const d=new Date(req.start_date+"T00:00:00");d.setDate(d.getDate()-1);while(d.getDay()===0||d.getDay()===6)d.setDate(d.getDate()-1);return d.toISOString().slice(0,10);})())}</p>
<p className="sign-line">신청인 성명　{emp?.name} {emp && emp.position !== "원장"? <Stamp emp={emp} small />: ""}</p>
</td></tr>
</tbody></table>
</div>;
}

export function MonthlySheet({ month, employees, attendance, requests, settings, approver, approval}: any) {
const [y, m] = month.split("-").map(Number);
const days = eachDate(`${month}-01`, `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`);
const dow = (d: string) => new Date(d + "T00:00:00").getDay();
// 공휴일(쉬는 날)과 이름: 고정 공휴일 + 설날·추석·부처님오신날·대체공휴일(2025~2027)
// 노동절(5/1)·제헌절(7/17)은 2026년부터 공휴일
const FIXED_HOLIDAYS: Record<string, string> = { "01-01": "신정", "03-01": "삼일절", "05-05": "어린이날",
"06-06": "현충일", "08-15": "광복절", "10-03": "개천절", "10-09": "한글날", "12-25": "크리스마스" };
const FIXED_HOLIDAYS_2026: Record<string, string> = { "05-01": "노동절", "07-17": "제헌절" };
const DATED_HOLIDAYS: Record<string, string> = {
"2025-01-28": "설날 연휴", "2025-01-29": "설날", "2025-01-30": "설날 연휴", "2025-03-03": "대체공휴일",
"2025-05-05": "어린이날·부처님오신날", "2025-05-06": "대체공휴일",
"2025-10-05": "추석 연휴", "2025-10-06": "추석", "2025-10-07": "추석 연휴", "2025-10-08": "대체공휴일",
"2026-02-16": "설날 연휴", "2026-02-17": "설날", "2026-02-18": "설날 연휴", "2026-03-02": "대체공휴일",
"2026-05-24": "부처님오신날", "2026-05-25": "대체공휴일", "2026-08-17": "대체공휴일",
"2026-09-24": "추석 연휴", "2026-09-25": "추석", "2026-09-26": "추석 연휴", "2026-10-05": "대체공휴일",
"2027-02-06": "설날 연휴", "2027-02-07": "설날", "2027-02-08": "설날 연휴", "2027-02-09": "대체공휴일",
"2027-05-03": "대체공휴일", "2027-05-13": "부처님오신날", "2027-07-19": "대체공휴일",
"2027-08-16": "대체공휴일", "2027-09-14": "추석 연휴", "2027-09-15": "추석", "2027-09-16": "추석 연휴",
"2027-10-04": "대체공휴일", "2027-10-11": "대체공휴일", "2027-12-27": "대체공휴일" };
const holidayName = (d: string) => DATED_HOLIDAYS[d] || FIXED_HOLIDAYS[d.slice(5)]
|| (d >= "2026-01-01" ? FIXED_HOLIDAYS_2026[d.slice(5)] : "") || "";
const isHoliday = (d: string) => !!holidayName(d);
// 주말·공휴일 열은 머리글부터 아래 칸까지 쭈욱 같은 색 (일·공휴일 연분홍, 토 연파랑)
const weekendCls = (d: string) => dow(d) === 0 || isHoliday(d)? " ms-sun": dow(d) === 6? " ms-sat": "";
const clsOf = (type: string) => ({
present: "ms-present", late: "ms-late", annual: "ms-annual",
am_half: "ms-half", pm_half: "ms-half", hourly: "ms-half", trip: "ms-trip",
unpaid: "ms-unpaid", family_event: "ms-family", sick: "ms-sick",
official: "ms-official", maternity: "ms-family",
} as Record<string, string>)[type] || "";
const labelOf = (type: string) => ({
annual: "-", am_half: "오전\n반차", pm_half: "오후\n반차", hourly: "시간\n연차",
unpaid: "무급", family_event: "경조", sick: "병가", official: "공가", maternity: "산전\n산후",
} as Record<string, string>)[type] ?? ATT_LABEL[type] ?? "";
const mark = (empId: string, date: string): { label: string; cls: string; trip?: boolean } => {
const req = requests.find((r: LeaveRequest) => r.employee_id === empId && r.status === "approved"
&& r.start_date <= date && r.end_date >= date
// 종일 휴가 기간에 낀 일요일은 차감일수에서 빠지므로 출근부에도 표시하지 않는다.
&& !(dow(date) === 0 && !SINGLE_DAY_TYPES.has(r.type) && r.type !== "trip"));
if (req) return req.type === "trip"
? { label: "출", cls: clsOf("trip"), trip: true}
: { label: labelOf(req.type), cls: clsOf(req.type)};
const a = attendance.find((x: any) => x.employee_id === empId && x.work_date === date);
return a? { label: labelOf(a.status), cls: clsOf(a.status)}: { label: "", cls: ""};
};
const emps = sortEmployees(employees);
// 공휴일 열은 세로로 합쳐 공휴일 이름을 세로 글씨로 적는다.
// 그날 출근·휴가 표시가 있는 사람이 있으면 표시를 가리지 않게 합치지 않고 머리글에 이름을 적는다
const mergedHoliday = (d: string) => !!holidayName(d) && !emps.some((e: Employee) => mark(e.id, d).label);
const legend: [string, string][] = [["○ 출근", "ms-present"], ["△ 지각", "ms-late"], ["- 연차", "ms-annual"],
["오전/오후반차", "ms-half"], ["무급", "ms-unpaid"], ["경조", "ms-family"], ["병가", "ms-sick"],
["공가", "ms-official"], ["산전산후", "ms-family"], ["동그라미 안 출: 출장", "ms-trip"],
["토요일", "ms-sat"], ["일요일·공휴일", "ms-sun"]];
return <div className="form-page monthly-sheet">
<div className="form-head doc-head">
<h2 className="monthly-title">{settings.center_name} {y}년 {m}월 출근부</h2>
<Approval emp={adminManager(settings || ({} as Settings), employees)} approver={approval?.approver || approver} approved={approval?.status === "approved"} headStyle={{ background: "#fff"}} />
</div>
<table className="sheet monthly-table"><colgroup>
<col className="ms-col-pos" /><col className="ms-col-name" />
{days.map(d => <col key={d} />)}</colgroup><thead>
<tr><th className="ms-head">직급</th><th className="ms-head">성명</th>
{days.map(d => <th key={d} className={`ms-head${weekendCls(d)}`}>
{Number(d.slice(8))}<br />{weekday(d)}
{holidayName(d) && !mergedHoliday(d)
? <><br /><span className="ms-holiday-head">{holidayName(d)}</span></> : ""}</th>)}</tr></thead>
<tbody>{emps.map((e: Employee, row: number) => <tr key={e.id}>
<td className="ms-pos">{e.position}</td><td className="ms-name">{e.name}</td>
{days.map(d => {
if (mergedHoliday(d)) return row === 0
? <td key={d} rowSpan={emps.length} className={`ms-holiday-cell${weekendCls(d)}`}>
<span className="ms-holiday-name">{holidayName(d)}</span></td>
: null;
const mk = mark(e.id, d);
return <td key={d} className={`${mk.cls}${weekendCls(d)}`}>
{mk.trip? <span className="ms-trip-mark">출</span>: mk.label}</td>; })}</tr>)}</tbody>
</table>
<p className="monthly-legend">{legend.map(([label, cls]) =>
<span key={label} className={`ms-legend-item ${cls}`}>{label}</span>)}</p>
</div>;
}

export function WorkLog({ month, requests, employees, approver, settings, approval}: any) {
const rows = requests.filter((r: LeaveRequest) => r.status === "approved" && r.start_date.startsWith(month))
.sort((a: LeaveRequest, b: LeaveRequest) => a.start_date.localeCompare(b.start_date));
const empOf = (id: string) => employees.find((e: Employee) => e.id === id);
const pad = Math.max(0, 15 - rows.length);
return <div className="form-page worklog-page">
<div className="form-head doc-head">
<h1 className="form-title" style={{ letterSpacing: 16}}>근 무 상 황 부</h1>
<Approval emp={adminManager(settings || ({} as Settings), employees)} approver={approval?.approver || approver} approved={approval?.status === "approved"} headStyle={blue} />
</div>
<table className="sheet form-table worklog"><colgroup>
<col style={{ width: "9%"}} /><col style={{ width: "23%"}} /><col style={{ width: "9%"}} />
<col style={{ width: "37%"}} /><col style={{ width: "11%"}} /><col style={{ width: "11%"}} /></colgroup>
<thead>
<tr><th rowSpan={2} style={{...blue, color: "#1f3864"}}>종별</th>
<th colSpan={2} style={blue}>일시</th>
<th rowSpan={2} style={blue}>사유 또는 용무</th>
<th colSpan={2} style={blue}>결 재</th></tr>
<tr><th style={blue}>일자<br />(시작시간 ~ 종료시간)</th><th style={blue}>일수<br />(시간)</th>
<th style={blue}>본인</th><th style={blue}>원장</th></tr>
</thead>
<tbody>
{rows.map((r: LeaveRequest) => <tr key={r.id}>
<td>{r.type === "unpaid"? <>무급<br />휴가</>: r.type === "family_event"? <>경조<br />휴가</>: TYPE_LABEL[r.type]}</td>
<td>{r.start_date}{r.end_date!== r.start_date? <><br />~ {r.end_date}</>: ""}
{r.start_time? <><br />({r.start_time} ~ {r.end_time})</>: ""}</td>
<td>{r.days}</td>
<td>{r.type === "trip"? `${r.trip?.destination || ""} ${r.reason}`.trim(): r.reason}</td>
<td><Stamp emp={empOf(r.employee_id)} small /></td><td>{approval?.status === "approved"? <Stamp emp={approval?.approver || approver} small />: ""}</td></tr>)}
{Array.from({ length: pad}, (_, i) => <tr key={`pad${i}`}><td></td><td></td><td></td><td></td><td></td><td></td></tr>)}
</tbody></table>
<p className="worklog-note">※ ‘종별’은 <u>휴가(연가, 병가, 공가, 특별휴가), 지참, 조퇴, 외출, 출장, 결근</u> 등을 기록</p>
</div>;
}

function opDays(weekStart: string) {
return Array.from({ length: 6}, (_, i) => {
const d = new Date(weekStart + "T00:00:00"); d.setDate(d.getDate() + i);
return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
});
}
const md = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일`;
const mdShort = (d: string) => `${Number(d.slice(5, 7))}.${Number(d.slice(8))}`;

export function OperationLog({ weekStart, data, settings, duty, employees, approval}: any) {
const days = opDays(weekStart);
const day = (d: string) => data.days?.[d] || {};
const classes: string[] = settings.class_names?.length? settings.class_names: ["봄", "여름", "가을", "겨울"];
const subCols = ["계",...classes];
const dutyOf = (d: string, slot: string) => sortEmployees(duty.filter((x: any) => x.work_date === d && x.slot === slot)
.map((x: any) => employees.find((e: Employee) => e.id === x.employee_id)).filter(Boolean));
const classVal = (d: string, sub: string, k: "present" | "absent" | "attend") => {
if (sub!== "계") return effectiveClass(day(d), sub, settings, d)[k];
const vals = classes.map(c => effectiveClass(day(d), c, settings, d)[k]).filter((v: any) => v!== undefined && v!== "" && v!== null);
return vals.length? vals.reduce((s: number, v: any) => s + (Number(v) || 0), 0): "";
};
const thu = days[3]; // 목요일이 든 달 기준으로 몇째 주인지 센다 (12/28 주는 12월 5주)
const weekNo = Math.ceil(Number(thu.slice(8)) / 7);
const dutyCell = (d: string, emp: any, showIn: boolean) =>
<td key={d} colSpan={subCols.length} className="duty-cell">{emp? <>{emp.name} <Stamp emp={emp} small /></>: showIn? "(인)": ""}</td>;
return <div className="form-page op-week">
<div className="form-head">
<h1 className="form-title" style={{ fontSize: 21, marginLeft: "12%"}}>
어린이집 운영일지　({md(days[0])} ~ {md(days[5])})　{Number(thu.slice(5, 7))}월 {weekNo}주</h1>
<Approval emp={operationManager(settings, employees)} approver={approval?.approver} approved={approval?.status === "approved"} label="담당" headStyle={peach} />
</div>
<table className="sheet op-table"><colgroup>
<col style={{ width: "3.5%" }} /><col style={{ width: "3.5%" }} />
{days.flatMap(d => subCols.map(s => <col key={d + s} />))}
</colgroup><tbody>
<tr><th colSpan={2} style={peach}>영유아<br />입/퇴소</th>
<th colSpan={subCols.length * 3} style={peach}>입소 영유아 성명 (반명)</th>
<th colSpan={subCols.length * 3} style={peach}>퇴소 영유아 성명 (반명)</th></tr>
<tr><th colSpan={2} style={peach}></th>
<td colSpan={subCols.length * 3} className="l">{data.enrolled || ""}</td>
<td colSpan={subCols.length * 3} className="l">{data.withdrawn || ""}</td></tr>
<tr><th colSpan={2} style={peach}>일시</th>
{days.map(d => <th key={d} colSpan={subCols.length} style={peach}>{weekday(d)} ({mdShort(d)})</th>)}</tr>
<tr><th colSpan={2} style={peach}>미세먼지<br />초미세먼지</th>
{days.map(d => <td key={d} colSpan={subCols.length} className="dust-cell">
<span>10:00: {formatDust(day(d).pm10_10)}</span><span>16:00: {formatDust(day(d).pm10_16)}</span>
<span>10:00: {formatDust(day(d).pm25_10)}</span><span>16:00: {formatDust(day(d).pm25_16)}</span>
</td>)}</tr>
<tr className="op-tall"><th colSpan={2} style={peach}>행사 및<br />특이사항</th>
{days.map(d => <td key={d} colSpan={subCols.length} className="l top">{day(d).events || ""}</td>)}</tr>
<tr><th colSpan={2} style={peach}>반</th>
{days.flatMap(d => subCols.map(s => <th key={d + s} style={{...peach, fontSize: 9, whiteSpace: "nowrap"}}>{s}</th>))}</tr>
{([["현원", "present"], ["결석", "absent"], ["출석", "attend"]] as const).map(([label, k]) =>
<tr key={k} className="op-class-row"><th colSpan={2} style={peach}>{label}</th>
{days.flatMap(d => subCols.map(s => <td key={d + s}>{classVal(d, s, k)}</td>))}</tr>)}
<tr><th colSpan={2} style={peach}>영양관리</th>
<td colSpan={subCols.length * 6} style={peachLight}>급간식 운영일지 별도작성</td></tr>
<tr><th colSpan={2} style={peach}>실습교사·<br />자원봉사자</th>
<td colSpan={subCols.length * 6} className="l">
{days.map(d => day(d).trainees).filter(Boolean).join("　")}</td></tr>
<tr className="op-tall"><th colSpan={2} style={peach}>보육교직원<br />관리·회의</th>
{days.map(d => <td key={d} colSpan={subCols.length} className="l top">{day(d).meeting || ""}</td>)}</tr>
<tr className="op-tall"><th colSpan={2} style={peach}>부모와의<br />협력</th>
{days.map(d => <td key={d} colSpan={subCols.length} className="l top">{day(d).parents || ""}</td>)}</tr>
<tr className="op-tall"><th colSpan={2} style={peach}>방문자</th>
{days.map(d => <td key={d} colSpan={subCols.length} className="l top">{day(d).visitors || ""}</td>)}</tr>
<tr><th rowSpan={4} style={{...peach, width: "3.5%"}}>당<br />직</th>
<th style={peach}>오전</th>
{days.map((d, i) => dutyCell(d, dutyOf(d, "morning")[0], i < 5))}</tr>
{[0, 1, 2].map(r =>
<tr key={r}>{r === 0 && <th rowSpan={3} style={peach}>오후</th>}
{days.map((d, i) => dutyCell(d, dutyOf(d, "afternoon")[r], i < 5))}</tr>)}
</tbody></table>
<p className="op-source">미세먼지·초미세먼지 출처: {data.dustSource || "한국환경공단 에어코리아"}</p>
</div>;
}

export function OperationLogDay({ date, data, settings, duty, employees, approval}: any) {
const day = data.days?.[date] || {};
const classes: string[] = settings.class_names?.length? settings.class_names: ["봄", "여름", "가을", "겨울"];
const dutyOf = (slot: string) => sortEmployees(duty.filter((x: any) => x.work_date === date && x.slot === slot)
.map((x: any) => employees.find((e: Employee) => e.id === x.employee_id)).filter(Boolean));
const sum = (k: "present" | "absent" | "attend") => {
const vals = classes.map(c => effectiveClass(day, c, settings, date)[k]).filter((v: any) => v!== undefined && v!== "" && v!== null);
return vals.length? vals.reduce((s: number, v: any) => s + (Number(v) || 0), 0): "";
};
const afternoon = dutyOf("afternoon");
return <div className="form-page op-day">
<div className="form-head">
<h1 className="form-title" style={{ fontSize: 21, marginLeft: "18%"}}>
어린이집 운영일지　({md(date)} {weekday(date)}요일)</h1>
<Approval emp={operationManager(settings, employees)} approver={approval?.approver} approved={approval?.status === "approved"} label="담당" headStyle={peach} />
</div>
<table className="sheet op-table"><colgroup>
<col style={{ width: "20%"}} /><col /><col /><col /><col /><col />
</colgroup><tbody>
<tr><th style={peach}>영유아 입/퇴소</th>
<th colSpan={2} style={peach}>입소 영유아 성명 (반명)</th>
<th colSpan={3} style={peach}>퇴소 영유아 성명 (반명)</th></tr>
<tr><th style={peach}></th>
<td colSpan={2} className="l">{data.enrolled || ""}</td>
<td colSpan={3} className="l">{data.withdrawn || ""}</td></tr>
<tr><th style={peach}>일시</th><td colSpan={5}>{fmtDate(date)} ({weekday(date)}요일)</td></tr>
<tr><th style={peach}>미세먼지<br />초미세먼지</th>
<td colSpan={5} className="dust-cell day">
<span>미세먼지 10:00: {formatDust(day.pm10_10)}</span><span>16:00: {formatDust(day.pm10_16)}</span>
<span>초미세먼지 10:00: {formatDust(day.pm25_10)}</span><span>16:00: {formatDust(day.pm25_16)}</span>
</td></tr>
<tr className="op-tall"><th style={peach}>행사 및 특이사항</th>
<td colSpan={5} className="l top">{day.events || ""}</td></tr>
<tr><th style={peach}>반</th><th style={peach}>계</th>
{classes.map(c => <th key={c} style={{...peach, whiteSpace: "nowrap"}}>{c}</th>)}</tr>
{([["현원", "present"], ["결석", "absent"], ["출석", "attend"]] as const).map(([label, k]) =>
<tr key={k}><th style={peach}>{label}</th><td>{sum(k)}</td>
{classes.map(c => <td key={c}>{effectiveClass(day, c, settings, date)[k]}</td>)}</tr>)}
<tr><th style={peach}>영양관리</th><td colSpan={5} style={peachLight}>급간식 운영일지 별도작성</td></tr>
<tr><th style={peach}>실습교사·자원봉사자</th><td colSpan={5} className="l">{day.trainees || ""}</td></tr>
<tr className="op-tall"><th style={peach}>보육교직원 관리·회의</th>
<td colSpan={5} className="l top">{day.meeting || ""}</td></tr>
<tr className="op-tall"><th style={peach}>부모와의 협력</th>
<td colSpan={5} className="l top">{day.parents || ""}</td></tr>
<tr className="op-tall"><th style={peach}>방문자</th>
<td colSpan={5} className="l top">{day.visitors || ""}</td></tr>
<tr><th rowSpan={4} style={peach}>당직</th>
<td colSpan={5} className="duty-cell">오전　{dutyOf("morning")[0]
? <>{dutyOf("morning")[0].name} <Stamp emp={dutyOf("morning")[0]} small /></>: "(인)"}</td></tr>
{Array.from({ length: Math.max(3, afternoon.length) }, (_, r) => r).map(r =>
<tr key={r}><td colSpan={5} className="duty-cell">{r === 0? "오후　": "　　　"}
{afternoon[r]? <>{afternoon[r].name} <Stamp emp={afternoon[r]} small /></>: "(인)"}</td></tr>)}
</tbody></table>
<p className="op-source">미세먼지·초미세먼지 출처: {data.dustSource || "한국환경공단 에어코리아"}</p>
</div>;
}

// 출장여비명세서 (여비 집합금): 한 사람 출장들을 한 장에 모아 소계·합계
export function TripExpenseSheet({ emp, reqs }: any) {
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  const sorted = [...reqs].sort((a: any, b: any) => a.start_date.localeCompare(b.start_date));
  const sum = (k: string) => sorted.reduce((s: number, r: any) => s + Number(r.trip?.calc?.[k] || 0), 0);
  const totalDays = sorted.reduce((s: number, r: any) => {
    const a = Date.parse(r.start_date), b = Date.parse(r.end_date);
    return s + Math.max(1, Math.round((b - a) / 86400000) + 1);
  }, 0);
  const empty = Math.max(0, 10 - sorted.length);
  const num = (n: number) => n ? n.toLocaleString() : "-";
  return <div className="form-page expense-page">
    <h1 className="form-title" style={{ letterSpacing: 14, textAlign: "center" }}>출 장 여 비 명 세 서</h1>
    <table className="sheet form-table"><colgroup>
      <col style={{ width: "7%" }} /><col style={{ width: "34%" }} /><col style={{ width: "11%" }} />
      <col style={{ width: "7%" }} /><col style={{ width: "7%" }} /><col style={{ width: "7%" }} />
      <col style={{ width: "9%" }} /><col style={{ width: "9%" }} /><col style={{ width: "4%" }} />
      <col style={{ width: "5%" }} /></colgroup><tbody>
      <tr style={{ background: "#e2efda" }}><th rowSpan={2}>월일</th><th rowSpan={2}>출장명<br />(장소)</th><th rowSpan={2}>일비</th>
        <th rowSpan={2}>식비</th><th rowSpan={2}>숙박비</th><th colSpan={3}>거리와 요금</th>
        <th rowSpan={2}>일수</th><th rowSpan={2}>비고</th></tr>
      <tr style={{ background: "#e2efda" }}><th>종별</th><th>거리(km)</th><th>요금</th></tr>
      {sorted.map((r: any) => { const t = r.trip || {}; const c = t.calc || {};
        const days = Math.max(1, Math.round((Date.parse(r.end_date) - Date.parse(r.start_date)) / 86400000) + 1);
        return <tr key={r.id}>
          <td style={{ whiteSpace: "nowrap" }}>{md(r.start_date)}{r.end_date !== r.start_date ? <><br />~{md(r.end_date)}</> : ""}</td>
          <td>{r.reason}{t.destination ? <><br />({t.destination})</> : ""}</td>
          <td>{num(c.daily || 0)}</td><td>{num(c.meal || 0)}</td><td>{num(c.lodging || 0)}</td>
          <td>{t.transportMode === "car" ? "자가" : "대중교통"}</td>
          <td>{t.distanceKm ? `${t.distanceKm}km` : "-"}</td>
          <td>{num(c.transport || 0)}</td><td>{days}</td>
          <td>{t.scope === "local" ? "관내" : "관외"}</td></tr>; })}
      {Array.from({ length: empty }).map((_, i) =>
        <tr key={`e${i}`} style={{ height: 30 }}>{Array.from({ length: 10 }).map((__, j) =>
          <td key={j}></td>)}</tr>)}
      <tr style={{ background: "#e2efda" }}><td colSpan={2}>소 계</td><td>{num(sum("daily"))}</td><td>{num(sum("meal"))}</td>
        <td>{num(sum("lodging"))}</td><td colSpan={2}></td><td>{num(sum("transport"))}</td>
        <td>{totalDays}</td><td></td></tr>
      <tr style={{ background: "#e2efda" }}><td colSpan={2}>합 계</td><td colSpan={8} style={{ textAlign: "right", paddingRight: 12 }}>
        <b>{sum("total").toLocaleString()}</b></td></tr>
      <tr><td colSpan={7}>청구금액이외에는포기함.</td>
        <td colSpan={3}>{emp?.name} (인)</td></tr>
    </tbody></table>
  </div>;
}
