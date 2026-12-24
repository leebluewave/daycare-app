-- 충남경찰청어린이집 근태 웹앱: Supabase SQL Editor에 전체 붙여넣고 Run
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  center_name text not null default '충남경찰청어린이집',
  center_address text not null default '충청남도 예산군 삽교읍 청사로 201',
  final_approver_id uuid,
  operation_manager_id uuid,
  class_names text[] not null default array['봄','여름','가을','겨울'],
  class_sizes jsonb not null default '{"봄":10,"여름":11,"가을":8,"겨울":21}'::jsonb,
  airkorea_station text not null default '삽교읍',
  app_link text not null default 'https://daycare-app-swart.vercel.app',
  workday_hours numeric not null default 8,
  expense_rates jsonb not null default '{"localUnder4":10000,"localOver4":15000,"dailyDirector":20000,"dailyTeacher":15000,"dailyOther":15000,"mealDirector":8000,"mealTeacher":7000,"mealOther":7000,"lodging":40000,"car50":20000,"car90":30000,"car130":40000,"carOver130":50000}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict (id) do nothing;
alter table public.settings add column if not exists class_sizes jsonb not null default '{"봄":10,"여름":11,"가을":8,"겨울":21}'::jsonb;

create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  name text not null,
  position text not null check (position in ('보육교사','원장','보조연장교사','대체교사','미화원','보육도우미','사무원','조리사')),
  work_start_date date,
  leave_generated numeric not null default 0 check (leave_generated >= 0),
  leave_used_before numeric not null default 0 check (leave_used_before >= 0),
  permissions jsonb not null default '{"approve":false,"approvals":false,"attendance":false,"operation":false,"worklog":false,"ledger":false,"schedule":false,"staff":false}'::jsonb,
  stamp_image text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (leave_used_before <= leave_generated)
);
alter table public.settings drop constraint if exists settings_final_approver_fk;
alter table public.settings add constraint settings_final_approver_fk
  foreign key (final_approver_id) references public.employees(id) on delete set null;
alter table public.settings add column if not exists operation_manager_id uuid;
alter table public.settings add column if not exists admin_manager_id uuid;
alter table public.settings drop constraint if exists settings_operation_manager_fk;
alter table public.settings add constraint settings_operation_manager_fk
  foreign key (operation_manager_id) references public.employees(id) on delete set null;
alter table public.settings drop constraint if exists settings_admin_manager_fk;
alter table public.settings add constraint settings_admin_manager_fk
  foreign key (admin_manager_id) references public.employees(id) on delete set null;
-- 전 직원 대리 관리자 기본값: 이효숙 사무원(Lee) 한 명
update public.settings set admin_manager_id = (
  select id from public.employees where name = '이효숙' and position = '사무원' and active limit 1)
 where id = 1 and admin_manager_id is null;

create table if not exists public.employee_private (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  contact text not null default '',
  birth_date date
);

create table if not exists public.invite_codes (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  code_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.attendance (
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  status text not null check (status in ('present','late','unpaid','family_event','annual','am_half','pm_half','sick','official','maternity','trip')),
  primary key (employee_id, work_date)
);

create table if not exists public.duty_assignments (
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  slot text not null check (slot in ('morning','afternoon')),
  primary key (employee_id, work_date, slot)
);

create table if not exists public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  type text not null check (type in ('annual','am_half','pm_half','hourly','trip','unpaid','family_event','sick','official','maternity')),
  start_date date not null,
  end_date date not null,
  start_time text not null default '',
  end_time text not null default '',
  days numeric not null default 1,
  reason text not null default '',
  handover text not null default '',
  trip jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  decided_by uuid references public.employees(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table if not exists public.schedule_months (
  month text primary key check (month ~ '^\d{4}-\d{2}$'),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.operation_weeks (
  week_start date primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- helpers
create or replace function public.my_employee_id() returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select id from public.employees where auth_user_id = auth.uid() and active limit 1
$$;
create or replace function public.has_perm(p text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce((select (permissions ->> p)::boolean from public.employees
    where auth_user_id = auth.uid() and active limit 1), false)
$$;
-- 전 직원 대리 관리자는 지정된 한 명만. staff 권한이 있어도 다른 사람 것은 못 건드린다.
-- 지정이 비어 있으면 이효숙 사무원(Lee)이 기본 관리자다.
create or replace function public.is_admin_manager() returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (
    select 1 from public.settings s join public.employees e
      on e.id = coalesce(s.admin_manager_id,
           (select id from public.employees where name = '이효숙' and position = '사무원' and active limit 1))
    where s.id = 1 and e.auth_user_id = auth.uid() and e.active)
$$;
create or replace function public.is_final_approver() returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from public.settings s join public.employees e on e.id = s.final_approver_id
    where s.id = 1 and e.auth_user_id = auth.uid() and e.active)
$$;
-- 최종 결재는 최종 결재자(원장) 본인, 또는 급할 때 지정 관리자(Lee)가 대리로 할 수 있다.
-- 대리로 결재해도 도장은 원장 도장으로 찍히도록 decided_by에는 최종 결재자를 기록한다.
create or replace function public.can_final_decide() returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select public.is_final_approver() or public.is_admin_manager()
$$;
create or replace function public.final_approver_id() returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select final_approver_id from public.settings where id = 1
$$;

alter table public.settings enable row level security;
alter table public.employees enable row level security;
alter table public.employee_private enable row level security;
alter table public.invite_codes enable row level security;
alter table public.attendance enable row level security;
alter table public.duty_assignments enable row level security;
alter table public.leave_requests enable row level security;
alter table public.operation_weeks enable row level security;
alter table public.schedule_months enable row level security;

drop policy if exists settings_select on public.settings;
create policy settings_select on public.settings for select to authenticated
  using (public.my_employee_id() is not null);
drop policy if exists settings_update on public.settings;
create policy settings_update on public.settings for update to authenticated
  using (public.has_perm('staff')) with check (public.has_perm('staff'));

-- 관리자 지정 변경은 현재 관리자 본인만 (다른 staff가 자기를 관리자로 바꾸는 것 방지)
create or replace function public.guard_admin_manager_change() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if session_user in ('postgres', 'supabase_admin', 'service_role')
     or coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role' then
    return new;
  end if;
  if new.admin_manager_id is distinct from old.admin_manager_id
     and not public.is_admin_manager() then
    raise exception '관리자 변경은 현재 관리자만 할 수 있어요';
  end if;
  return new;
end $$;
drop trigger if exists guard_admin_manager_change on public.settings;
create trigger guard_admin_manager_change before update on public.settings
  for each row execute function public.guard_admin_manager_change();

-- 운영일지·근무상황부 조회는 연결된 누구나 가능하므로, 당직자·신청자 이름과
-- 도장을 표시할 수 있게 직원 목록 조회도 연결된 교직원에게 연다.
drop policy if exists employees_select on public.employees;
create policy employees_select on public.employees for select to authenticated using (
  auth_user_id = auth.uid() or public.my_employee_id() is not null);
drop policy if exists employees_insert on public.employees;
create policy employees_insert on public.employees for insert to authenticated
  with check (public.has_perm('staff'));
drop policy if exists employees_update on public.employees;
create policy employees_update on public.employees for update to authenticated
  using (public.has_perm('staff') or auth_user_id = auth.uid())
  with check (public.has_perm('staff') or auth_user_id = auth.uid());
drop policy if exists employees_delete on public.employees;
create policy employees_delete on public.employees for delete to authenticated
  using (public.has_perm('staff'));

-- 본인이 자기 도장만 바꿀 수 있게: 관리자 아니면 다른 칸 변경 차단
-- 단, SQL Editor(postgres 역할)와 service_role 서버 작업은 통과시킨다.
-- (security definer라 current_user는 항상 함수 소유자이므로 session_user와
--  JWT 역할로 구분한다. 일반 로그인 사용자는 session_user=authenticator,
--  JWT 역할=authenticated라 아래 조건에 걸리지 않는다.)
create or replace function public.guard_employee_self_update() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if session_user in ('postgres', 'supabase_admin', 'service_role')
     or coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role' then
    return new;
  end if;
  -- 초대 코드 연결(redeem_invite_code)은 아직 연결되지 않은 선생님 본인이 실행한다.
  -- 코드 검증은 그 함수에서 끝났으므로, 비어 있던 auth_user_id에 본인 계정을
  -- 채우는 변경만 허용한다. 다른 칸을 함께 바꾸는 경우는 아래에서 계속 막는다.
  if old.auth_user_id is null and new.auth_user_id = auth.uid()
     and new.name is not distinct from old.name
     and new.position is not distinct from old.position
     and new.work_start_date is not distinct from old.work_start_date
     and new.leave_generated is not distinct from old.leave_generated
     and new.leave_used_before is not distinct from old.leave_used_before
     and new.permissions is not distinct from old.permissions
     and new.active is not distinct from old.active then
    return new;
  end if;
  if not public.has_perm('staff') then
    if new.name is distinct from old.name or new.position is distinct from old.position
      or new.work_start_date is distinct from old.work_start_date
      or new.leave_generated is distinct from old.leave_generated
      or new.leave_used_before is distinct from old.leave_used_before
      or new.permissions is distinct from old.permissions
      or new.auth_user_id is distinct from old.auth_user_id
      or new.active is distinct from old.active then
      raise exception '관리자만 수정할 수 있어요';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_employee_self_update on public.employees;
create trigger guard_employee_self_update before update on public.employees
  for each row execute function public.guard_employee_self_update();

drop policy if exists private_select on public.employee_private;
create policy private_select on public.employee_private for select to authenticated using (
  employee_id = public.my_employee_id() or public.is_admin_manager() or public.is_final_approver());
drop policy if exists private_write on public.employee_private;
create policy private_write on public.employee_private for all to authenticated
  using (employee_id = public.my_employee_id() or public.is_admin_manager())
  with check (employee_id = public.my_employee_id() or public.is_admin_manager());

drop policy if exists attendance_select on public.attendance;
create policy attendance_select on public.attendance for select to authenticated using (
  employee_id = public.my_employee_id() or public.has_perm('attendance') or public.has_perm('staff')
  or public.has_perm('approvals') or public.is_admin_manager() or public.is_final_approver());
-- 출근 체크는 다음날 등 미래 날짜도 미리 할 수 있다 (연차 당일에 다시 체크하지 않도록).
drop policy if exists attendance_insert on public.attendance;
create policy attendance_insert on public.attendance for insert to authenticated with check (
  employee_id = public.my_employee_id() or public.is_admin_manager());
drop policy if exists attendance_update on public.attendance;
create policy attendance_update on public.attendance for update to authenticated
  using (employee_id = public.my_employee_id() or public.is_admin_manager())
  with check (employee_id = public.my_employee_id() or public.is_admin_manager());
drop policy if exists attendance_delete on public.attendance;
create policy attendance_delete on public.attendance for delete to authenticated
  using (employee_id = public.my_employee_id() or public.is_admin_manager());

drop policy if exists duty_select on public.duty_assignments;
create policy duty_select on public.duty_assignments for select to authenticated
  using (public.my_employee_id() is not null);
drop policy if exists duty_write on public.duty_assignments;
create policy duty_write on public.duty_assignments for all to authenticated
  using (employee_id = public.my_employee_id() or public.is_admin_manager())
  with check (employee_id = public.my_employee_id() or public.is_admin_manager());

drop policy if exists requests_select on public.leave_requests;
-- 승인관리 보기 권한자·지정 관리자·최종 결재자는 승인 대기 신청을 모아 볼 수 있다.
-- 근무상황부 조회는 누구나: 승인 완료 신청만 전 직원에게 연다.
-- 승인 대기·반려·취소 신청은 본인과 기존 권한자만 본다.
create policy requests_select on public.leave_requests for select to authenticated using (
  employee_id = public.my_employee_id()
  or (status = 'approved' and public.my_employee_id() is not null)
  or public.has_perm('approve') or public.has_perm('approvals')
  or public.has_perm('staff') or public.has_perm('worklog') or public.has_perm('attendance')
  or public.is_admin_manager() or public.is_final_approver());
-- 신청 작성: 본인은 승인 대기로만, 지정 관리자는 다른 직원 신청을 대신 작성하고
-- 승인 완료 상태로 바로 등록할 수도 있다.
drop policy if exists requests_insert on public.leave_requests;
create policy requests_insert on public.leave_requests for insert to authenticated
  with check ((employee_id = public.my_employee_id() and status = 'pending')
    or public.is_admin_manager());
-- 신청 수정: 지정 관리자는 누구 신청이든, 본인은 자기 승인 대기 신청만(상태 변경 불가).
drop policy if exists requests_update on public.leave_requests;
create policy requests_update on public.leave_requests for update to authenticated
  using (public.is_admin_manager()
    or (employee_id = public.my_employee_id() and status = 'pending'))
  with check (public.is_admin_manager()
    or (employee_id = public.my_employee_id() and status = 'pending'));
-- 신청 삭제: 지정 관리자만.
drop policy if exists requests_delete on public.leave_requests;
create policy requests_delete on public.leave_requests for delete to authenticated
  using (public.is_admin_manager());

drop policy if exists operation_select on public.operation_weeks;
create policy operation_select on public.operation_weeks for select to authenticated
  using (public.my_employee_id() is not null);
drop policy if exists operation_write on public.operation_weeks;
create policy operation_write on public.operation_weeks for all to authenticated
  using (public.has_perm('operation') or public.has_perm('staff'))
  with check (public.has_perm('operation') or public.has_perm('staff'));

-- 첫 관리자 등록: 연결된 직원이 아무도 없을 때만
create or replace function public.bootstrap_admin(p_name text, p_position text)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  if exists (select 1 from public.employees where auth_user_id is not null) then
    raise exception '이미 관리자가 등록돼 있어요. 초대 코드를 받아주세요';
  end if;
  insert into public.employees (auth_user_id, name, position, permissions)
  values (auth.uid(), p_name, p_position,
    '{"approve":true,"approvals":true,"attendance":true,"operation":true,"worklog":true,"ledger":true,"schedule":true,"staff":true}'::jsonb)
  returning id into v_id;
  insert into public.employee_private (employee_id) values (v_id) on conflict do nothing;
  return v_id;
end $$;

create or replace function public.issue_invite_code(p_employee_id uuid)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_code text;
begin
  if not public.has_perm('staff') then raise exception '관리자만 초대 코드를 발급할 수 있어요'; end if;
  v_code := upper(substr(md5(gen_random_uuid()::text), 1, 8));
  update public.employees set auth_user_id = null where id = p_employee_id;
  insert into public.invite_codes (employee_id, code_hash)
  values (p_employee_id, encode(extensions.digest(v_code, 'sha256'), 'hex'))
  on conflict (employee_id) do update set code_hash = excluded.code_hash, created_at = now();
  return v_code;
end $$;

create or replace function public.redeem_invite_code(p_code text)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_emp uuid;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  if public.my_employee_id() is not null then raise exception '이미 연결된 계정이에요'; end if;
  select employee_id into v_emp from public.invite_codes
   where code_hash = encode(extensions.digest(upper(trim(p_code)), 'sha256'), 'hex');
  if v_emp is null then raise exception '초대 코드가 맞지 않아요'; end if;
  update public.employees set auth_user_id = auth.uid() where id = v_emp and auth_user_id is null;
  if not found then raise exception '이미 사용된 초대 코드예요'; end if;
  delete from public.invite_codes where employee_id = v_emp;
  insert into public.employee_private (employee_id) values (v_emp) on conflict do nothing;
  return v_emp;
end $$;

create or replace function public.decide_request(p_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_approve and not public.can_final_decide() then
    raise exception '최종 결재자 또는 대리 관리자만 승인할 수 있어요';
  end if;
  if not p_approve and not (public.has_perm('approve') or public.can_final_decide()) then
    raise exception '반려 권한이 없어요';
  end if;
  update public.leave_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = coalesce(public.final_approver_id(), public.my_employee_id()),
         decided_at = now()
   where id = p_id and status = 'pending';
  if not found then raise exception '승인 대기 중인 신청이 아니에요'; end if;
end $$;

create or replace function public.cancel_request(p_id uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  update public.leave_requests set status = 'cancelled'
   where id = p_id and status in ('pending','approved')
     and (employee_id = public.my_employee_id() or public.is_admin_manager());
  if not found then raise exception '취소할 수 없는 신청이에요'; end if;
end $$;

grant execute on function public.bootstrap_admin(text, text) to authenticated;
grant execute on function public.issue_invite_code(uuid) to authenticated;
grant execute on function public.redeem_invite_code(text) to authenticated;
grant execute on function public.decide_request(uuid, boolean) to authenticated;
grant execute on function public.cancel_request(uuid) to authenticated;

-- 교사 근무시간 안내 조회는 별도 권한 없이 연결된 모든 교직원이 가능하다.
-- 수정·저장은 지정 관리자(Lee)와 '교사 근무시간 안내 수정'(schedule)
-- 권한을 배분받은 담당 교사만 가능하다.
drop policy if exists schedule_select on public.schedule_months;
create policy schedule_select on public.schedule_months for select to authenticated
  using (public.my_employee_id() is not null);
drop policy if exists schedule_write on public.schedule_months;
create policy schedule_write on public.schedule_months for all to authenticated
  using (public.has_perm('schedule') or public.is_admin_manager())
  with check (public.has_perm('schedule') or public.is_admin_manager());

-- 연차 휴가 관리대장: 직원별 연차 발생 기간 행
create table if not exists public.leave_periods (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  generated numeric not null default 0 check (generated >= 0),
  used_before numeric not null default 0 check (used_before >= 0),
  history jsonb not null default '[]'::jsonb,
  manual_override boolean not null default false,
  created_at timestamptz not null default now(),
  unique (employee_id, period_start),
  check (period_end >= period_start)
);
alter table public.leave_periods enable row level security;
-- '내 연차대장 보기'(ledger) 권한은 본인 행만 읽는 아래 본인 조건으로 충분하다.
-- ledger·staff·worklog 권한을 정책에 넣으면 전 직원 대장이 열리므로 넣지 않는다.
-- 전 직원 연차대장은 지정 관리자(Lee)와 최종 결재자(원장)만 읽을 수 있다.
drop policy if exists leave_periods_select on public.leave_periods;
create policy leave_periods_select on public.leave_periods for select to authenticated
  using (employee_id = public.my_employee_id() or public.is_admin_manager()
    or public.is_final_approver());
drop policy if exists leave_periods_write on public.leave_periods;
create policy leave_periods_write on public.leave_periods for all to authenticated
  using (public.is_admin_manager()) with check (public.is_admin_manager());

-- 운영일지 주간 결재: 담당이 올리고 최종 결재자(원장)가 승인/반려
alter table public.operation_weeks add column if not exists status text not null default 'draft'
  check (status in ('draft','pending','approved','rejected'));
alter table public.operation_weeks add column if not exists submitted_by uuid;
alter table public.operation_weeks add column if not exists submitted_at timestamptz;
alter table public.operation_weeks add column if not exists decided_by uuid;
alter table public.operation_weeks add column if not exists decided_at timestamptz;
alter table public.operation_weeks drop constraint if exists operation_weeks_submitted_by_fk;
alter table public.operation_weeks add constraint operation_weeks_submitted_by_fk
  foreign key (submitted_by) references public.employees(id) on delete set null;
alter table public.operation_weeks drop constraint if exists operation_weeks_decided_by_fk;
alter table public.operation_weeks add constraint operation_weeks_decided_by_fk
  foreign key (decided_by) references public.employees(id) on delete set null;

-- 운영일지 담당: 설정 지정이 없으면 이효숙 사무원(Lee)이 기본 담당이다.
create or replace function public.is_operation_manager() returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (
    select 1 from public.settings s join public.employees e
      on e.id = coalesce(s.operation_manager_id,
           (select id from public.employees where name = '이효숙' and position = '사무원' and active limit 1))
    where s.id = 1 and e.auth_user_id = auth.uid() and e.active)
$$;

-- 운영일지 조회는 연결된 누구나 가능하다. 작성·수정은 아래 operation_write의
-- 기존 권한자(운영일지 작성·직원/설정 관리·운영일지 담당·지정 관리자)만 가능하다.
drop policy if exists operation_select on public.operation_weeks;
create policy operation_select on public.operation_weeks for select to authenticated
  using (public.my_employee_id() is not null);
drop policy if exists operation_write on public.operation_weeks;
create policy operation_write on public.operation_weeks for all to authenticated
  using (public.has_perm('operation') or public.has_perm('staff')
    or public.is_operation_manager() or public.is_admin_manager())
  with check (public.has_perm('operation') or public.has_perm('staff')
    or public.is_operation_manager() or public.is_admin_manager());

-- 결재 상태는 아래 결재 함수로만 바꾸고, 결재 대기·승인 완료 주는 내용을 고칠 수 없다.
-- (미세먼지 자동 채우기 같은 service_role 서버 작업과 SQL Editor는 통과)
create or replace function public.guard_operation_week() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if session_user in ('postgres', 'supabase_admin', 'service_role')
     or coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role'
     or coalesce(current_setting('app.operation_approval', true), '') = '1' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception '결재 상태는 결재 버튼으로만 바꿀 수 있어요';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status in ('pending', 'approved') then
      raise exception '결재 대기·승인 완료된 운영일지는 삭제할 수 없어요';
    end if;
    return old;
  end if;
  if new.status is distinct from old.status
     or new.submitted_by is distinct from old.submitted_by
     or new.submitted_at is distinct from old.submitted_at
     or new.decided_by is distinct from old.decided_by
     or new.decided_at is distinct from old.decided_at then
    raise exception '결재 상태는 결재 버튼으로만 바꿀 수 있어요';
  end if;
  if old.status in ('pending', 'approved')
     and (new.data is distinct from old.data or new.week_start is distinct from old.week_start) then
    raise exception '결재 대기·승인 완료된 운영일지는 수정할 수 없어요. 승인 후 수정은 관리자만 잠금을 해제할 수 있어요';
  end if;
  return new;
end $$;
drop trigger if exists guard_operation_week on public.operation_weeks;
create trigger guard_operation_week before insert or update or delete on public.operation_weeks
  for each row execute function public.guard_operation_week();

create or replace function public.submit_operation_week(p_week_start date)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not (public.is_operation_manager() or public.is_admin_manager()) then
    raise exception '운영일지 담당만 결재 올릴 수 있어요';
  end if;
  perform set_config('app.operation_approval', '1', true);
  insert into public.operation_weeks (week_start) values (p_week_start)
    on conflict (week_start) do nothing;
  update public.operation_weeks
     set status = 'pending', submitted_by = public.my_employee_id(), submitted_at = now(),
         decided_by = null, decided_at = null, updated_at = now()
   where week_start = p_week_start and status in ('draft', 'rejected');
  if not found then raise exception '작성 중이거나 반려된 주만 결재 올릴 수 있어요'; end if;
end $$;

create or replace function public.withdraw_operation_week(p_week_start date)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not (public.is_operation_manager() or public.is_admin_manager()) then
    raise exception '운영일지 담당만 결재 올리기를 취소할 수 있어요';
  end if;
  perform set_config('app.operation_approval', '1', true);
  update public.operation_weeks
     set status = 'draft', submitted_by = null, submitted_at = null, updated_at = now()
   where week_start = p_week_start and status = 'pending';
  if not found then raise exception '결재 대기 중인 주가 아니에요'; end if;
end $$;

create or replace function public.decide_operation_week(p_week_start date, p_approve boolean)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.can_final_decide() then
    raise exception '최종 결재자 또는 대리 관리자만 승인·반려할 수 있어요';
  end if;
  perform set_config('app.operation_approval', '1', true);
  update public.operation_weeks
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = coalesce(public.final_approver_id(), public.my_employee_id()),
         decided_at = now(), updated_at = now()
   where week_start = p_week_start and status = 'pending';
  if not found then raise exception '결재 대기 중인 주가 아니에요'; end if;
end $$;

-- 승인 후 수정 잠금 해제는 지정 관리자(이효숙)만. 작성 중으로 돌아간다.
create or replace function public.unlock_operation_week(p_week_start date)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_admin_manager() then
    raise exception '관리자만 수정 잠금을 해제할 수 있어요';
  end if;
  perform set_config('app.operation_approval', '1', true);
  update public.operation_weeks
     set status = 'draft', submitted_by = null, submitted_at = null,
         decided_by = null, decided_at = null, updated_at = now()
   where week_start = p_week_start and status = 'approved';
  if not found then raise exception '승인 완료된 주가 아니에요'; end if;
end $$;

grant execute on function public.submit_operation_week(date) to authenticated;
grant execute on function public.withdraw_operation_week(date) to authenticated;
grant execute on function public.decide_operation_week(date, boolean) to authenticated;
grant execute on function public.unlock_operation_week(date) to authenticated;

-- 월별 출근부·근무상황부 월 단위 결재: 담당(이효숙)이 올리고 최종 결재자(원장)가 승인/반려
create table if not exists public.document_approvals (
  doc_type text not null check (doc_type in ('monthly_attendance', 'work_log')),
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status text not null default 'draft' check (status in ('draft','pending','approved','rejected')),
  submitted_by uuid references public.employees(id) on delete set null,
  submitted_at timestamptz,
  decided_by uuid references public.employees(id) on delete set null,
  decided_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (doc_type, month)
);
alter table public.document_approvals enable row level security;
drop policy if exists document_approvals_select on public.document_approvals;
-- 근무상황부 결재 상태·원장 도장 표시를 누구나 조회할 수 있게 연다.
-- 상태 변경은 기존 결재 함수로만 가능하다.
create policy document_approvals_select on public.document_approvals for select to authenticated
  using (public.my_employee_id() is not null);
-- 직접 쓰기 정책은 두지 않는다. 상태 변경은 아래 결재 함수로만 한다.

create or replace function public.document_month_locked(p_doc_type text, p_month text)
returns boolean language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from public.document_approvals
    where doc_type = p_doc_type and month = p_month and status in ('pending', 'approved'))
$$;

-- 결재 대기·승인 완료된 월의 출근 기록은 고칠 수 없다.
create or replace function public.guard_attendance_document_lock() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if session_user in ('postgres', 'supabase_admin', 'service_role')
     or coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op <> 'INSERT'
     and public.document_month_locked('monthly_attendance', to_char(old.work_date, 'YYYY-MM')) then
    raise exception '결재 대기·승인 완료된 월의 출근 기록은 수정할 수 없어요. 승인 후 수정은 관리자만 잠금을 해제할 수 있어요';
  end if;
  if tg_op <> 'DELETE'
     and public.document_month_locked('monthly_attendance', to_char(new.work_date, 'YYYY-MM')) then
    raise exception '결재 대기·승인 완료된 월의 출근 기록은 수정할 수 없어요. 승인 후 수정은 관리자만 잠금을 해제할 수 있어요';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists guard_attendance_document_lock on public.attendance;
create trigger guard_attendance_document_lock before insert or update or delete on public.attendance
  for each row execute function public.guard_attendance_document_lock();

-- 승인된 휴가·출장은 월별 출근부(겹치는 달)와 근무상황부(시작 달)에 찍히므로,
-- 그 달 서류가 결재 대기·승인 완료면 승인/수정/취소/삭제로 내용을 바꿀 수 없다.
-- (대기·반려·취소 신청 자체는 서류에 찍히지 않으니 막지 않는다. 승인하는 순간 막힌다.)
create or replace function public.guard_leave_request_document_lock() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_old_locked boolean := false;
  v_new_locked boolean := false;
begin
  if session_user in ('postgres', 'supabase_admin', 'service_role')
     or coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op <> 'INSERT' and old.status = 'approved' then
    v_old_locked :=
      exists (select 1 from public.document_approvals
        where doc_type = 'monthly_attendance' and status in ('pending', 'approved')
          and month between to_char(old.start_date, 'YYYY-MM') and to_char(old.end_date, 'YYYY-MM'))
      or public.document_month_locked('work_log', to_char(old.start_date, 'YYYY-MM'));
  end if;
  if tg_op <> 'DELETE' and new.status = 'approved' then
    v_new_locked :=
      exists (select 1 from public.document_approvals
        where doc_type = 'monthly_attendance' and status in ('pending', 'approved')
          and month between to_char(new.start_date, 'YYYY-MM') and to_char(new.end_date, 'YYYY-MM'))
      or public.document_month_locked('work_log', to_char(new.start_date, 'YYYY-MM'));
  end if;
  if v_old_locked or v_new_locked then
    raise exception '결재 대기·승인 완료된 월의 서류에 반영되는 신청은 수정할 수 없어요. 승인 후 수정은 관리자만 잠금을 해제할 수 있어요';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists guard_leave_request_document_lock on public.leave_requests;
create trigger guard_leave_request_document_lock before insert or update or delete on public.leave_requests
  for each row execute function public.guard_leave_request_document_lock();

-- 같은 사람 같은 날짜 연차 중복 방지: 연차·반차·시간연차는 같은 사람의
-- 승인 대기/승인 완료 신청이 같은 날짜에 이미 있으면(신청서를 두 번 써도)
-- 새로 만들거나 그 날짜로 옮기거나 승인할 수 없다. 다른 선생님과 같은
-- 날짜인 건 괜찮다(하루 한 명만 연차가 아니다). 반려·취소는 막지 않는다.
create or replace function public.guard_leave_request_same_date() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if new.type in ('annual','am_half','pm_half','hourly')
     and new.status in ('pending','approved') then
    -- 같은 사람의 동시 신청만 직렬화한다 (다른 선생님 신청은 서로 안 막음).
    perform pg_advisory_xact_lock(hashtext('leave_requests_same_date:' || new.employee_id::text));
    if exists (select 1 from public.leave_requests r
        where r.id <> new.id
          and r.employee_id = new.employee_id
          and r.type in ('annual','am_half','pm_half','hourly')
          and r.status in ('pending','approved')
          and r.start_date <= new.end_date
          and r.end_date >= new.start_date) then
      raise exception '같은 날짜에 이미 연차 신청이 있어요. 같은 날짜에는 연차를 또 신청할 수 없어요';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_leave_request_same_date on public.leave_requests;
create trigger guard_leave_request_same_date before insert or update on public.leave_requests
  for each row execute function public.guard_leave_request_same_date();

create or replace function public.submit_document_approval(p_doc_type text, p_month text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_admin_manager() then
    raise exception '담당(이효숙)만 결재 올릴 수 있어요';
  end if;
  insert into public.document_approvals (doc_type, month) values (p_doc_type, p_month)
    on conflict (doc_type, month) do nothing;
  update public.document_approvals
     set status = 'pending', submitted_by = public.my_employee_id(), submitted_at = now(),
         decided_by = null, decided_at = null, updated_at = now()
   where doc_type = p_doc_type and month = p_month and status in ('draft', 'rejected');
  if not found then raise exception '작성 중이거나 반려된 서류만 결재 올릴 수 있어요'; end if;
end $$;

create or replace function public.withdraw_document_approval(p_doc_type text, p_month text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_admin_manager() then
    raise exception '담당(이효숙)만 결재 올리기를 취소할 수 있어요';
  end if;
  update public.document_approvals
     set status = 'draft', submitted_by = null, submitted_at = null, updated_at = now()
   where doc_type = p_doc_type and month = p_month and status = 'pending';
  if not found then raise exception '결재 대기 중인 서류가 아니에요'; end if;
end $$;

create or replace function public.decide_document_approval(p_doc_type text, p_month text, p_approve boolean)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.can_final_decide() then
    raise exception '최종 결재자 또는 대리 관리자만 승인·반려할 수 있어요';
  end if;
  update public.document_approvals
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = coalesce(public.final_approver_id(), public.my_employee_id()),
         decided_at = now(), updated_at = now()
   where doc_type = p_doc_type and month = p_month and status = 'pending';
  if not found then raise exception '결재 대기 중인 서류가 아니에요'; end if;
end $$;

-- 승인 후 수정 잠금 해제는 지정 관리자(이효숙)만. 작성 중으로 돌아간다.
create or replace function public.unlock_document_approval(p_doc_type text, p_month text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_admin_manager() then
    raise exception '관리자만 수정 잠금을 해제할 수 있어요';
  end if;
  update public.document_approvals
     set status = 'draft', submitted_by = null, submitted_at = null,
         decided_by = null, decided_at = null, updated_at = now()
   where doc_type = p_doc_type and month = p_month and status = 'approved';
  if not found then raise exception '승인 완료된 서류가 아니에요'; end if;
end $$;

grant execute on function public.submit_document_approval(text, text) to authenticated;
grant execute on function public.withdraw_document_approval(text, text) to authenticated;
grant execute on function public.decide_document_approval(text, text, boolean) to authenticated;
grant execute on function public.unlock_document_approval(text, text) to authenticated;

-- 출장 증빙서류 첨부: 파일은 비공개 Storage 버킷, 정보는 request_attachments 표
-- 볼 수 있는 사람: 신청 본인·지정 관리자·최종 결재자·승인관리 보기 권한자만.
-- 올리기·삭제: 본인(승인 대기 신청만) 또는 지정 관리자.
create table if not exists public.request_attachments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.leave_requests(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  uploaded_by uuid references public.employees(id) on delete set null,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0 check (size_bytes >= 0 and size_bytes <= 10485760),
  created_at timestamptz not null default now(),
  check (storage_path like request_id::text || '/%')
);
create index if not exists request_attachments_request_idx
  on public.request_attachments (request_id);

-- 신청 1건당 최대 5개 (화면에서도 막지만 서버에서도 강제)
create or replace function public.guard_attachment_count() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if (select count(*) from public.request_attachments where request_id = new.request_id) >= 5 then
    raise exception '증빙서류는 신청 1건당 최대 5개까지예요';
  end if;
  return new;
end $$;
drop trigger if exists guard_attachment_count on public.request_attachments;
create trigger guard_attachment_count before insert on public.request_attachments
  for each row execute function public.guard_attachment_count();

alter table public.request_attachments enable row level security;
drop policy if exists attachments_select on public.request_attachments;
create policy attachments_select on public.request_attachments for select to authenticated using (
  employee_id = public.my_employee_id() or public.is_admin_manager()
  or public.is_final_approver() or public.has_perm('approvals'));
drop policy if exists attachments_insert on public.request_attachments;
create policy attachments_insert on public.request_attachments for insert to authenticated
  with check (
    uploaded_by = public.my_employee_id()
    and exists (select 1 from public.leave_requests r
      where r.id = request_id and r.type = 'trip' and r.employee_id = employee_id
        and (public.is_admin_manager()
          or (r.employee_id = public.my_employee_id() and r.status = 'pending'))));
drop policy if exists attachments_delete on public.request_attachments;
create policy attachments_delete on public.request_attachments for delete to authenticated
  using (public.is_admin_manager()
    or (employee_id = public.my_employee_id()
      and exists (select 1 from public.leave_requests r
        where r.id = request_id and r.status = 'pending')));

-- 비공개 버킷: 공개 링크 없음, 파일 1개 10MB, 사진·PDF·한글·오피스 형식만
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-evidence', 'trip-evidence', false, 10485760, array[
  'image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf',
  'application/x-hwp','application/haansofthwp','application/vnd.hancom.hwp',
  'application/vnd.hancom.hwpx','application/octet-stream',
  'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false, file_size_limit = 10485760,
  allowed_mime_types = excluded.allowed_mime_types;

-- 파일 경로 첫 폴더가 신청 id다. 그 신청을 기준으로 접근 권한을 판정한다.
create or replace function public.can_read_trip_evidence(p_name text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (
    select 1 from public.leave_requests r
    where (storage.foldername(p_name))[1] ~ '^[0-9a-fA-F-]{36}$'
      and r.id = (storage.foldername(p_name))[1]::uuid
      and (r.employee_id = public.my_employee_id() or public.is_admin_manager()
        or public.is_final_approver() or public.has_perm('approvals')))
$$;
create or replace function public.can_write_trip_evidence(p_name text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (
    select 1 from public.leave_requests r
    where (storage.foldername(p_name))[1] ~ '^[0-9a-fA-F-]{36}$'
      and r.id = (storage.foldername(p_name))[1]::uuid
      and r.type = 'trip'
      and (public.is_admin_manager()
        or (r.employee_id = public.my_employee_id() and r.status = 'pending')))
$$;

drop policy if exists trip_evidence_select on storage.objects;
create policy trip_evidence_select on storage.objects for select to authenticated
  using (bucket_id = 'trip-evidence' and public.can_read_trip_evidence(name));
drop policy if exists trip_evidence_insert on storage.objects;
create policy trip_evidence_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-evidence' and public.can_write_trip_evidence(name));
drop policy if exists trip_evidence_delete on storage.objects;
create policy trip_evidence_delete on storage.objects for delete to authenticated
  using (bucket_id = 'trip-evidence' and public.can_write_trip_evidence(name));

-- 초과근무 계획 및 내역서: 직원별·월별 한 행, 날짜별 내역은 data.entries(jsonb)
create table if not exists public.overtime_months (
  employee_id uuid not null references public.employees(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  data jsonb not null default '{"entries":{}}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (employee_id, month)
);
alter table public.overtime_months enable row level security;
-- 조회: 본인·지정 관리자(검토 사무원)·최종 결재자(확인 원장)만
drop policy if exists overtime_select on public.overtime_months;
create policy overtime_select on public.overtime_months for select to authenticated
  using (employee_id = public.my_employee_id() or public.is_admin_manager()
    or public.is_final_approver());
-- 작성·수정·삭제: 본인과 지정 관리자(대리 작성)만. 원장 확인 도장은 아래 함수로만.
drop policy if exists overtime_write on public.overtime_months;
create policy overtime_write on public.overtime_months for all to authenticated
  using (employee_id = public.my_employee_id() or public.is_admin_manager())
  with check (employee_id = public.my_employee_id() or public.is_admin_manager());

-- 확인(원장) 도장: 최종 결재자 또는 대리 관리자(Lee), 해당 날짜의 confirmed 값만 바꾼다
create or replace function public.set_overtime_confirmed(
  p_employee_id uuid, p_month text, p_date text, p_confirmed boolean)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare
  v_data jsonb;
  v_entries jsonb;
  v_entry jsonb;
begin
  if not public.can_final_decide() then
    raise exception '확인 도장은 최종 결재자 또는 대리 관리자만 찍을 수 있어요';
  end if;
  if p_date !~ '^\d{4}-\d{2}-\d{2}$' or left(p_date, 7) <> p_month then
    raise exception '날짜가 올바르지 않아요';
  end if;
  select data into v_data from public.overtime_months
   where employee_id = p_employee_id and month = p_month;
  v_entries := coalesce(v_data -> 'entries', '{}'::jsonb);
  v_entry := coalesce(v_entries -> p_date, '{}'::jsonb);
  v_entry := jsonb_set(v_entry, '{confirmed}', to_jsonb(p_confirmed), true);
  v_entries := jsonb_set(v_entries, array[p_date], v_entry, true);
  insert into public.overtime_months (employee_id, month, data)
  values (p_employee_id, p_month, jsonb_build_object('entries', v_entries))
  on conflict (employee_id, month) do update
    set data = excluded.data, updated_at = now();
end $$;
grant execute on function public.set_overtime_confirmed(uuid, text, text, boolean) to authenticated;

-- 초과근무 최종 확인(원장 도장)은 한 번에 전체: 검토(Lee)가 끝난 줄만 모두 확인 처리
create or replace function public.set_overtime_confirmed_all(
  p_employee_id uuid, p_month text)
returns integer language plpgsql security definer set search_path = public, extensions as $$
declare
  v_entries jsonb;
  v_key text;
  v_entry jsonb;
  v_count integer := 0;
begin
  if not public.can_final_decide() then
    raise exception '최종 확인 도장은 최종 결재자 또는 대리 관리자만 찍을 수 있어요';
  end if;
  select coalesce(data -> 'entries', '{}'::jsonb) into v_entries
    from public.overtime_months
   where employee_id = p_employee_id and month = p_month;
  if v_entries is null then
    raise exception '초과근무 내역이 없어요';
  end if;
  for v_key, v_entry in select * from jsonb_each(v_entries) loop
    if coalesce((v_entry ->> 'reviewed')::boolean, false)
       and not coalesce((v_entry ->> 'confirmed')::boolean, false) then
      v_entries := jsonb_set(v_entries, array[v_key],
        jsonb_set(v_entry, '{confirmed}', 'true'::jsonb, true), true);
      v_count := v_count + 1;
    end if;
  end loop;
  update public.overtime_months
     set data = jsonb_build_object('entries', v_entries), updated_at = now()
   where employee_id = p_employee_id and month = p_month;
  return v_count;
end $$;
grant execute on function public.set_overtime_confirmed_all(uuid, text) to authenticated;

-- 도장은 완전 끝났을 때: 내용이 바뀐 줄은 검토·확인 도장을 자동으로 지운다 (앱에서도 같은 규칙 적용)
create or replace function public.clear_overtime_stamps_on_edit()
returns trigger language plpgsql set search_path = public, extensions as $$
declare
  v_key text;
  v_entry jsonb;
  v_old jsonb;
  v_field text;
  v_changed boolean;
begin
  for v_key, v_entry in
    select * from jsonb_each(coalesce(new.data -> 'entries', '{}'::jsonb)) loop
    v_old := coalesce(old.data -> 'entries', '{}'::jsonb) -> v_key;
    if v_old is null then continue; end if;
    v_changed := false;
    foreach v_field in array array['clockIn','planStart','planEnd','planContent',
      'recogStart','recogEnd','content','actualHours','note'] loop
      if coalesce(v_old ->> v_field, '') <> coalesce(v_entry ->> v_field, '') then
        v_changed := true; exit;
      end if;
    end loop;
    if v_changed then
      v_entry := jsonb_set(jsonb_set(v_entry, '{reviewed}', 'false'::jsonb, true),
        '{confirmed}', 'false'::jsonb, true);
      new.data := jsonb_set(new.data, array['entries', v_key], v_entry, true);
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists overtime_clear_stamps_on_edit on public.overtime_months;
create trigger overtime_clear_stamps_on_edit
  before update on public.overtime_months
  for each row execute function public.clear_overtime_stamps_on_edit();

-- 승인관리 승인 취소: 승인 완료된 서류를 승인 대기(초과근무는 확인 대기)로 되돌린다.
-- 최종 결재자(원장) 본인 또는 대리 관리자(Lee)만 가능하다.
create or replace function public.undo_request_approval(p_id uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.can_final_decide() then
    raise exception '최종 결재자 또는 대리 관리자만 승인을 취소할 수 있어요';
  end if;
  update public.leave_requests
     set status = 'pending', decided_by = null, decided_at = null
   where id = p_id and status = 'approved';
  if not found then raise exception '승인 완료된 신청이 아니에요'; end if;
end $$;
grant execute on function public.undo_request_approval(uuid) to authenticated;

create or replace function public.undo_operation_week_approval(p_week_start date)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.can_final_decide() then
    raise exception '최종 결재자 또는 대리 관리자만 승인을 취소할 수 있어요';
  end if;
  perform set_config('app.operation_approval', '1', true);
  update public.operation_weeks
     set status = 'pending', decided_by = null, decided_at = null, updated_at = now()
   where week_start = p_week_start and status = 'approved';
  if not found then raise exception '승인 완료된 주가 아니에요'; end if;
end $$;
grant execute on function public.undo_operation_week_approval(date) to authenticated;

create or replace function public.undo_document_approval(p_doc_type text, p_month text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.can_final_decide() then
    raise exception '최종 결재자 또는 대리 관리자만 승인을 취소할 수 있어요';
  end if;
  update public.document_approvals
     set status = 'pending', decided_by = null, decided_at = null, updated_at = now()
   where doc_type = p_doc_type and month = p_month and status = 'approved';
  if not found then raise exception '승인 완료된 서류가 아니에요'; end if;
end $$;
grant execute on function public.undo_document_approval(text, text) to authenticated;

-- 초과근무 확인 취소: 확인(원장) 도장이 찍힌 줄을 한 번에 모두 확인 대기로 되돌린다.
-- 검토(Lee) 도장은 그대로 둔다.
create or replace function public.unset_overtime_confirmed_all(
  p_employee_id uuid, p_month text)
returns integer language plpgsql security definer set search_path = public, extensions as $$
declare
  v_entries jsonb;
  v_key text;
  v_entry jsonb;
  v_count integer := 0;
begin
  if not public.can_final_decide() then
    raise exception '확인 취소는 최종 결재자 또는 대리 관리자만 할 수 있어요';
  end if;
  select coalesce(data -> 'entries', '{}'::jsonb) into v_entries
    from public.overtime_months
   where employee_id = p_employee_id and month = p_month;
  if v_entries is null then
    raise exception '초과근무 내역이 없어요';
  end if;
  for v_key, v_entry in select * from jsonb_each(v_entries) loop
    if coalesce((v_entry ->> 'confirmed')::boolean, false) then
      v_entries := jsonb_set(v_entries, array[v_key],
        jsonb_set(v_entry, '{confirmed}', 'false'::jsonb, true), true);
      v_count := v_count + 1;
    end if;
  end loop;
  if v_count = 0 then
    raise exception '확인 완료된 초과근무가 없어요';
  end if;
  update public.overtime_months
     set data = jsonb_build_object('entries', v_entries), updated_at = now()
   where employee_id = p_employee_id and month = p_month;
  return v_count;
end $$;
grant execute on function public.unset_overtime_confirmed_all(uuid, text) to authenticated;

-- 급여명세서: 직원·달마다 한 행. 지급/공제/퇴직금 내역은 data(jsonb)에 담는다.
-- 각자 본인 것만 보고, 지정 관리자(Lee)만 전 직원 것을 본다.
-- 원장·직원·설정 관리/승인관리 등 다른 권한이 있어도 남의 급여는 열리지 않는다.
create table if not exists public.payroll_months (
  employee_id uuid not null references public.employees(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (employee_id, month)
);
alter table public.payroll_months enable row level security;

drop policy if exists payroll_select on public.payroll_months;
create policy payroll_select on public.payroll_months for select to authenticated
  using (employee_id = public.my_employee_id() or public.is_admin_manager());

-- 앱에서는 입력·수정·삭제를 하지 않는다 (자료는 매달 명세서로 SQL 입력).
drop policy if exists payroll_write on public.payroll_months;

-- 급여명세서 사진: 이름 밑 사진(또는 PDF) 올리기. 올리기·삭제는 지정 관리자(Lee)만,
-- 보기는 각자 본인과 Lee만. 파일은 비공개 버킷(payroll-photos), 목록은 payroll_photos 표.
create table if not exists public.payroll_photos (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  uploaded_by uuid references public.employees(id) on delete set null,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0 check (size_bytes >= 0 and size_bytes <= 10485760),
  created_at timestamptz not null default now(),
  check (storage_path like employee_id::text || '/' || month || '/%')
);
create index if not exists payroll_photos_employee_month_idx
  on public.payroll_photos (employee_id, month);

-- 직원·달마다 최대 5개 (화면에서도 막지만 서버에서도 강제)
create or replace function public.guard_payroll_photo_count() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if (select count(*) from public.payroll_photos
       where employee_id = new.employee_id and month = new.month) >= 5 then
    raise exception '사진 명세서는 한 달에 최대 5개까지예요';
  end if;
  return new;
end $$;
drop trigger if exists guard_payroll_photo_count on public.payroll_photos;
create trigger guard_payroll_photo_count before insert on public.payroll_photos
  for each row execute function public.guard_payroll_photo_count();

alter table public.payroll_photos enable row level security;

drop policy if exists payroll_photos_select on public.payroll_photos;
create policy payroll_photos_select on public.payroll_photos for select to authenticated
  using (employee_id = public.my_employee_id() or public.is_admin_manager());

drop policy if exists payroll_photos_insert on public.payroll_photos;
create policy payroll_photos_insert on public.payroll_photos for insert to authenticated
  with check (public.is_admin_manager() and uploaded_by = public.my_employee_id());

drop policy if exists payroll_photos_delete on public.payroll_photos;
create policy payroll_photos_delete on public.payroll_photos for delete to authenticated
  using (public.is_admin_manager());

-- 비공개 버킷: 공개 링크 없음, 파일 1개 10MB, 사진·PDF 형식만
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payroll-photos', 'payroll-photos', false, 10485760, array[
  'image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 10485760,
  allowed_mime_types = excluded.allowed_mime_types;

-- 파일 경로 첫 폴더가 직원 id다. 그 직원을 기준으로 접근 권한을 판정한다.
create or replace function public.can_read_payroll_photo(p_name text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select (storage.foldername(p_name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and ((storage.foldername(p_name))[1]::uuid = public.my_employee_id()
      or public.is_admin_manager())
$$;

drop policy if exists payroll_photos_storage_select on storage.objects;
create policy payroll_photos_storage_select on storage.objects for select to authenticated
  using (bucket_id = 'payroll-photos' and public.can_read_payroll_photo(name));
drop policy if exists payroll_photos_storage_insert on storage.objects;
create policy payroll_photos_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'payroll-photos' and public.is_admin_manager()
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$');
drop policy if exists payroll_photos_storage_delete on storage.objects;
create policy payroll_photos_storage_delete on storage.objects for delete to authenticated
  using (bucket_id = 'payroll-photos' and public.is_admin_manager());
