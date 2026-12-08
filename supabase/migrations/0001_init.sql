-- 대부 채권 관리 베타 스키마 v1 (온톨로지 v1.1 기반)
-- 원칙: 모든 업무 테이블은 tenant_id를 갖고, 행 단위 보안(RLS)으로 다른 고객사 행은 아예 보이지 않는다.
-- 금액은 원 단위 bigint, 금리는 numeric(6,5) (0.18 = 연 18%).

-- gen_random_uuid()는 Postgres 13+ 기본 내장

-- ───────── 고객사·사용자 ─────────
create table tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,                        -- 상호 ("대부" 포함)
  registration_no text,                      -- 대부업 등록번호
  registered_region text,                    -- 등록 지자체
  plan text not null default 'beta_free' check (plan in ('beta_free','free','paid')),
  created_at timestamptz not null default now()
);

create table members (
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid not null,                     -- auth.users.id
  role text not null check (role in ('대표','동업자','직원')),
  biometric_enrolled boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

-- 현재 로그인 사용자가 속한 고객사
create or replace function app_tenant_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select tenant_id from members where user_id = auth.uid()
$$;

-- 실명·연락처를 볼 수 있는 역할(대표·동업자)인 고객사
create or replace function app_pii_tenant_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select tenant_id from members where user_id = auth.uid() and role in ('대표','동업자')
$$;

-- ───────── 당사자 ─────────
create table parties (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  label text not null,                       -- 가명 표시명 (예: 차주A) — LLM에는 이것만 전달
  created_at timestamptz not null default now()
);

-- 실명·연락처는 분리 테이블. LLM·직원 역할은 접근 불가.
create table party_pii (
  party_id uuid primary key references parties(id) on delete cascade,
  tenant_id uuid not null references tenants(id),
  real_name text not null,
  phone text,
  rrn_encrypted bytea,                       -- 주민번호는 앱 서버 키로 암호화된 값만 저장
  address text
);

-- ───────── 물건·대출 ─────────
create table properties (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  address text not null,
  bjd_code text,                             -- 법정동 코드 (실거래가 API 조회 키)
  complex_name text,
  exclusive_area numeric(8,2),
  kind text check (kind in ('아파트','오피스텔','다세대','연립','단독','기타'))
);

create table loans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  property_id uuid references properties(id),
  principal bigint not null check (principal > 0),
  agreed_rate numeric(6,5) not null check (agreed_rate > 0 and agreed_rate <= 0.20),  -- 최고금리 하드 게이트
  prepay_fee_rate numeric(6,5) not null default 0 check (prepay_fee_rate >= 0),
  executed_on date,
  matures_on date,
  status text not null default '심사중'
    check (status in ('심사중','실행','정상','연체','기한이익상실','종결')),
  broker text,                               -- 중개업체
  rule_version text not null,                -- 실행 당시 규칙 버전
  created_at timestamptz not null default now(),
  check (matures_on is null or executed_on is null or matures_on > executed_on)
);

create table loan_parties (
  loan_id uuid not null references loans(id) on delete cascade,
  party_id uuid not null references parties(id),
  tenant_id uuid not null references tenants(id),
  role text not null check (role in ('채무자','소유자','공유자','담보제공자','보증인')),
  share numeric(5,4),                        -- 공유 지분
  primary key (loan_id, party_id, role)
);

-- ───────── 사실 블록 (덮어쓰기 없이 새 행으로 쌓음) ─────────
create table registry_rights (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  property_id uuid not null references properties(id),
  kind text not null,                        -- 근저당, 전세권, 가압류, 압류, 가처분 등
  received_on date,                          -- 접수일
  max_claim bigint,                          -- 채권최고액
  actual_balance bigint,                     -- 실잔액
  viewed_on date not null,                   -- 열람일
  is_ours boolean not null default false
);

create table lessees (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  property_id uuid not null references properties(id),
  moved_in_on date,                          -- 전입일
  fixed_date_on date,                        -- 확정일자
  deposit bigint,
  source text not null default '전입세대열람',
  viewed_on date not null
);

create table price_snapshots (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  property_id uuid not null references properties(id),
  trade_count int not null,                  -- 실거래 표본 수 (해제·직거래 제외)
  trade_median bigint,
  trade_min bigint,
  ask_low bigint,                            -- 호가 하단 (반자동 입력)
  gap_rate numeric(6,4),                     -- 괴리율
  queried_at timestamptz not null default now()
);

create table evidences (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  loan_id uuid references loans(id),
  party_id uuid references parties(id),
  kind text not null,                        -- 등기부, 주민등록등본, 소득금액증명, 건보 자격득실 등
  issued_on date,
  doc_check_no text,                         -- 문서확인번호
  authenticity text not null default '미확인' check (authenticity in ('미확인','진본','불일치')),
  storage_path text not null,                -- 암호화 Storage 위치 (원본은 DB에 넣지 않음)
  created_at timestamptz not null default now()
);

-- ───────── 돈 ─────────
create table cost_ledger (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  loan_id uuid not null references loans(id),
  item text not null,                        -- 엔진의 CostItem과 동일
  amount bigint not null check (amount >= 0),
  payer text not null check (payer in ('차주','대부업자')),
  payee text,
  is_deemed_interest boolean not null,       -- 엔진 판정 결과
  confirmed_on date not null,                -- 사후 확인일 (사후 조정의 기준)
  rule_version text not null,
  created_at timestamptz not null default now()
);

create table interest_schedule (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  loan_id uuid not null references loans(id),
  seq int not null,
  due_on date not null,
  billed bigint not null check (billed >= 0),
  cap bigint not null,                       -- 엔진이 계산한 이 회차 상한
  adjust_reason text,
  rule_version text not null,
  check (billed <= cap),                     -- 상한 초과 청구는 DB가 거부
  unique (loan_id, seq, rule_version)
);

create table deposits (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  loan_id uuid references loans(id),
  deposited_on date not null,
  amount bigint not null,
  depositor text,
  match_status text not null default '미매칭' check (match_status in ('미매칭','매칭','확인필요')),
  source_file text
);

create table messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  loan_id uuid not null references loans(id),
  template text not null,                    -- 고정 템플릿 ID
  body text not null,
  approved_by uuid,                          -- 승인자 (없으면 발송 불가)
  scheduled_at timestamptz not null,
  sent_at timestamptz,
  result text,
  -- 채권추심법: 21시~08시 연락 금지 → 발송 예정 시각은 서울 기준 08:00~20:59만 허용
  check (extract(hour from scheduled_at at time zone 'Asia/Seoul') between 8 and 20),
  check (sent_at is null or approved_by is not null)
);

-- ───────── 규칙·감사 ─────────
create table rule_versions (
  version text primary key,
  rule text not null,
  legal_basis text not null,
  effective_on date not null,
  approved_by uuid,
  locked boolean not null default false      -- 법령 개정 감지 시 true → 해당 게이트 사용 중지
);

create table audit_log (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references tenants(id),
  actor uuid,
  at timestamptz not null default now(),
  action text not null,
  tool text,
  target text,
  detail jsonb
);

-- 감사 로그는 수정·삭제 불가 (정정은 새 행으로)
create or replace function block_audit_change() returns trigger language plpgsql as $$
begin
  raise exception '감사 로그는 수정하거나 삭제할 수 없습니다';
end $$;
create trigger audit_log_immutable before update or delete on audit_log
  for each row execute function block_audit_change();

-- ───────── 행 단위 보안 ─────────
do $$
declare t text;
begin
  foreach t in array array['parties','properties','loans','loan_parties','registry_rights','lessees',
    'price_snapshots','evidences','cost_ledger','interest_schedule','deposits','messages'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant_rw on %I for all to authenticated
      using (tenant_id in (select app_tenant_ids()))
      with check (tenant_id in (select app_tenant_ids()))', t);
  end loop;
end $$;

alter table tenants enable row level security;
create policy tenant_read on tenants for select to authenticated using (id in (select app_tenant_ids()));

alter table members enable row level security;
create policy member_read on members for select to authenticated using (tenant_id in (select app_tenant_ids()));

alter table party_pii enable row level security;
create policy pii_rw on party_pii for all to authenticated
  using (tenant_id in (select app_pii_tenant_ids()))
  with check (tenant_id in (select app_pii_tenant_ids()));

alter table audit_log enable row level security;
create policy audit_read on audit_log for select to authenticated using (tenant_id in (select app_tenant_ids()));
create policy audit_insert on audit_log for insert to authenticated with check (tenant_id in (select app_tenant_ids()));

alter table rule_versions enable row level security;
create policy rules_read on rule_versions for select to authenticated using (true);

-- 앱 사용자에게는 감사 로그 수정·삭제 권한 자체를 주지 않는다 (트리거는 관리자 키까지 막는 2차 방어)
revoke update, delete, truncate on audit_log from authenticated;
