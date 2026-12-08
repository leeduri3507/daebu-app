import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";

// Supabase의 auth.uid()와 authenticated 역할을 흉내 내고 마이그레이션을 그대로 실행한다.
const SUPABASE_STUB = `
create role authenticated nologin;
create schema auth;
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated;
`;

const A = "00000000-0000-0000-0000-00000000000a"; // 고객사 A
const B = "00000000-0000-0000-0000-00000000000b"; // 고객사 B
const OWNER_A = "10000000-0000-0000-0000-00000000000a";
const STAFF_A = "20000000-0000-0000-0000-00000000000a";
const OWNER_B = "10000000-0000-0000-0000-00000000000b";

let db: PGlite;

async function as<T>(user: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${user}', false);`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role;`);
  }
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SUPABASE_STUB);
  await db.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
  await db.exec(`grant usage on schema public to authenticated;
    grant select, insert, update, delete on all tables in schema public to authenticated;
    grant usage on all sequences in schema public to authenticated;
    revoke update, delete, truncate on audit_log from authenticated;`);
  await db.exec(`
    insert into tenants (id, name) values ('${A}', '가나대부'), ('${B}', '다라대부');
    insert into members values
      ('${A}', '${OWNER_A}', '대표', true, now()),
      ('${A}', '${STAFF_A}', '직원', false, now()),
      ('${B}', '${OWNER_B}', '대표', true, now());
    insert into parties (id, tenant_id, label) values
      ('30000000-0000-0000-0000-00000000000a', '${A}', '차주A'),
      ('30000000-0000-0000-0000-00000000000b', '${B}', '차주B');
    insert into party_pii (party_id, tenant_id, real_name) values
      ('30000000-0000-0000-0000-00000000000a', '${A}', '홍길동'),
      ('30000000-0000-0000-0000-00000000000b', '${B}', '김철수');
    insert into loans (id, tenant_id, principal, agreed_rate, rule_version) values
      ('40000000-0000-0000-0000-00000000000a', '${A}', 30000000, 0.18, 'v1.0-2026-12'),
      ('40000000-0000-0000-0000-00000000000b', '${B}', 50000000, 0.19, 'v1.0-2026-12');
  `);
});

describe("고객사 데이터 분리", () => {
  it("A 대표는 A의 대출만 본다", async () => {
    const r = await as(OWNER_A, () => db.query<{ tenant_id: string }>("select tenant_id from loans"));
    expect(r.rows.map((x) => x.tenant_id)).toEqual([A]);
  });
  it("B 대표는 B의 대출만 본다", async () => {
    const r = await as(OWNER_B, () => db.query<{ tenant_id: string }>("select tenant_id from loans"));
    expect(r.rows.map((x) => x.tenant_id)).toEqual([B]);
  });
  it("A 사용자는 B 고객사로 행을 만들 수 없다", async () => {
    await expect(
      as(OWNER_A, () =>
        db.query(`insert into loans (tenant_id, principal, agreed_rate, rule_version) values ('${B}', 1000000, 0.1, 'v1')`),
      ),
    ).rejects.toThrow();
  });
  it("로그인하지 않으면 아무것도 안 보인다", async () => {
    const r = await as("", () => db.query("select * from loans"));
    expect(r.rows).toHaveLength(0);
  });
});

describe("실명 정보 접근", () => {
  it("대표는 자기 고객사 차주 실명만 본다", async () => {
    const r = await as(OWNER_A, () => db.query<{ real_name: string }>("select real_name from party_pii"));
    expect(r.rows.map((x) => x.real_name)).toEqual(["홍길동"]);
  });
  it("직원은 실명을 볼 수 없다 (가명 표시명은 볼 수 있음)", async () => {
    const pii = await as(STAFF_A, () => db.query("select * from party_pii"));
    expect(pii.rows).toHaveLength(0);
    const parties = await as(STAFF_A, () => db.query<{ label: string }>("select label from parties"));
    expect(parties.rows.map((x) => x.label)).toEqual(["차주A"]);
  });
});

describe("규제 하드 게이트 (DB 단계)", () => {
  it("약정금리 20% 초과 대출은 저장 거부", async () => {
    await expect(
      as(OWNER_A, () =>
        db.query(`insert into loans (tenant_id, principal, agreed_rate, rule_version) values ('${A}', 1000000, 0.21, 'v1')`),
      ),
    ).rejects.toThrow(/check/);
  });
  it("회차 청구액이 상한을 넘으면 저장 거부", async () => {
    await expect(
      as(OWNER_A, () =>
        db.query(`insert into interest_schedule (tenant_id, loan_id, seq, due_on, billed, cap, rule_version)
          values ('${A}', '40000000-0000-0000-0000-00000000000a', 1, '2027-04-01', 500000, 450000, 'v1')`),
      ),
    ).rejects.toThrow(/check/);
  });
  it("밤 9시(서울) 문자 예약은 거부, 오후 8시 59분은 허용", async () => {
    const ins = (t: string) =>
      as(OWNER_A, () =>
        db.query(`insert into messages (tenant_id, loan_id, template, body, scheduled_at)
          values ('${A}', '40000000-0000-0000-0000-00000000000a', 'due_d3', '납입 안내', '${t}')`),
      );
    await expect(ins("2027-04-01 21:00:00+09")).rejects.toThrow(/check/);
    await expect(ins("2027-04-02 07:59:00+09")).rejects.toThrow(/check/);
    await expect(ins("2027-04-01 20:59:00+09")).resolves.toBeDefined();
  });
  it("승인자 없이 발송 완료로 기록할 수 없다", async () => {
    await expect(
      as(OWNER_A, () =>
        db.query(`insert into messages (tenant_id, loan_id, template, body, scheduled_at, sent_at)
          values ('${A}', '40000000-0000-0000-0000-00000000000a', 'due_d3', '납입 안내', '2027-04-01 10:00+09', now())`),
      ),
    ).rejects.toThrow(/check/);
  });
});

describe("감사 로그", () => {
  it("기록은 되지만 수정·삭제는 안 된다", async () => {
    await as(OWNER_A, () =>
      db.query(`insert into audit_log (tenant_id, actor, action) values ('${A}', '${OWNER_A}', '대출 조회')`),
    );
    await expect(as(OWNER_A, () => db.query(`update audit_log set action = '조작'`))).rejects.toThrow(/permission/);
    await expect(as(OWNER_A, () => db.query(`delete from audit_log`))).rejects.toThrow(/permission/);
    // 관리자 권한(서비스 키)으로도 트리거가 막는다
    await expect(db.query(`update audit_log set action = '조작'`)).rejects.toThrow(/수정/);
    await expect(db.query(`delete from audit_log`)).rejects.toThrow(/삭제/);
  });
});
