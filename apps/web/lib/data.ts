import { accruedInterest, type Cost } from "@daebu/engine";
import { demoLoans } from "./demo";
import { supabaseConfigured, supabaseServer } from "./supabase/server";

export type LoanStatus = "심사중" | "실행" | "정상" | "연체" | "기한이익상실" | "종결";

export interface LoanView {
  id: string;
  borrowerLabel: string; // 가명 표시명만 사용
  address: string;
  principal: number;
  agreedRate: number;
  prepayFeeRate: number;
  executedOn: string;
  maturesOn: string;
  status: LoanStatus;
  broker: string | null;
  interestPaid: number;
  costs: Cost[];
}

export interface Task {
  loanId: string;
  title: string;
  detail: string;
  tone: "urgent" | "normal";
}

export type DataSource = "demo" | "live" | "login-required";

/** 오늘 날짜 (서울 기준, YYYY-MM-DD) */
export function todaySeoul(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
}

/** 실행일과 같은 날짜를 매월 납입일로 보고 다음 납입일을 구한다. */
export function nextDueDate(executedOn: string, today: string): string {
  const day = Number(executedOn.slice(8, 10));
  const [y, m] = today.split("-").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const candidate = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), Math.min(day, last)))
      .toISOString()
      .slice(0, 10);
    if (candidate >= today) return candidate;
  }
  return today;
}

function daysUntil(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

const ACTIVE: LoanStatus[] = ["실행", "정상", "연체", "기한이익상실"];

export function summarize(loans: LoanView[], today: string) {
  const active = loans.filter((l) => ACTIVE.includes(l.status));
  const balance = active.reduce((s, l) => s + l.principal, 0);
  const monthlyInterest = active.reduce((s, l) => s + accruedInterest(l.principal, l.agreedRate, 30), 0);
  const overdue = active.filter((l) => l.status === "연체" || l.status === "기한이익상실").length;

  const tasks: Task[] = [];
  for (const l of active) {
    if (l.status === "연체") {
      tasks.push({ loanId: l.id, title: `${l.borrowerLabel} 연체 확인`, detail: "연락 전 채무조정 요청 여부 확인", tone: "urgent" });
      continue;
    }
    const due = nextDueDate(l.executedOn, today);
    const d = daysUntil(today, due);
    if (d <= 3) {
      tasks.push({
        loanId: l.id,
        title: `${l.borrowerLabel} 납입 안내 문자 승인`,
        detail: d === 0 ? "오늘 납입일" : `납입일 D-${d} (${due.slice(5).replace("-", "/")})`,
        tone: d === 0 ? "urgent" : "normal",
      });
    }
    const left = daysUntil(today, l.maturesOn);
    if (left >= 0 && left <= 60) {
      tasks.push({ loanId: l.id, title: `${l.borrowerLabel} 만기 ${left}일 전`, detail: "연장·상환 의사 확인", tone: "normal" });
    }
  }
  return { balance, monthlyInterest, overdue, activeCount: active.length, tasks };
}

/** Supabase가 연결돼 있으면 로그인 사용자의 고객사 데이터, 아니면 예시 데이터. */
export async function loadLoans(): Promise<{ source: DataSource; loans: LoanView[] }> {
  if (!supabaseConfigured) return { source: "demo", loans: demoLoans };

  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) return { source: "login-required", loans: [] };

  const { data, error } = await sb
    .from("loans")
    .select(
      `id, principal, agreed_rate, prepay_fee_rate, executed_on, matures_on, status, broker,
       properties(address),
       loan_parties(role, parties(label)),
       cost_ledger(item, amount, payer),
       deposits(amount, match_status)`,
    )
    .order("executed_on", { ascending: false });
  if (error) throw new Error(`대출 목록을 불러오지 못했습니다: ${error.message}`);

  type Row = {
    id: string;
    principal: number;
    agreed_rate: number;
    prepay_fee_rate: number;
    executed_on: string | null;
    matures_on: string | null;
    status: LoanStatus;
    broker: string | null;
    properties: { address: string } | null;
    loan_parties: { role: string; parties: { label: string } | null }[];
    cost_ledger: { item: Cost["item"]; amount: number; payer: Cost["payer"] }[];
    deposits: { amount: number; match_status: string }[];
  };

  const loans = ((data ?? []) as unknown as Row[]).map<LoanView>((r) => ({
    id: r.id,
    borrowerLabel: r.loan_parties.find((p) => p.role === "채무자")?.parties?.label ?? "채무자 미지정",
    address: r.properties?.address ?? "담보물 미등록",
    principal: Number(r.principal),
    agreedRate: Number(r.agreed_rate),
    prepayFeeRate: Number(r.prepay_fee_rate),
    executedOn: r.executed_on ?? todaySeoul(),
    maturesOn: r.matures_on ?? todaySeoul(),
    status: r.status,
    broker: r.broker,
    // 베타: 만기 일시상환 구조라 매칭된 입금은 이자 납입으로 본다
    interestPaid: r.deposits.filter((d) => d.match_status === "매칭").reduce((s, d) => s + Number(d.amount), 0),
    costs: r.cost_ledger.map((c) => ({ item: c.item, amount: Number(c.amount), payer: c.payer })),
  }));
  return { source: "live", loans };
}

export async function loadLoan(id: string) {
  const { source, loans } = await loadLoans();
  return { source, loan: loans.find((l) => l.id === id) ?? null };
}

export const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;
export const man = (n: number) =>
  n >= 100_000_000 ? `${(n / 100_000_000).toFixed(n % 100_000_000 ? 2 : 0)}억` : `${Math.round(n / 10_000).toLocaleString("ko-KR")}만`;
export const pct = (r: number) => `${(r * 100).toFixed(r * 100 % 1 ? 2 : 0)}%`;
