import { RULES } from "./rules";

export { RULES };

/** 비용 항목. 지급자가 차주인지, 어떤 항목인지로 간주이자 여부를 판정한다. */
export type CostItem =
  | "등록면허세"
  | "지방교육세"
  | "국민주택채권"
  | "근저당설정_법무사보수"
  | "신용조회비용"
  | "공증료"
  | "중개수수료"
  | "기타";

export interface Cost {
  item: CostItem;
  amount: number; // 원
  payer: "차주" | "대부업자";
  note?: string;
}

/** 담보권 설정비용과 신용조회비용만 간주이자에서 제외된다. */
const EXCLUDED: ReadonlySet<CostItem> = new Set([
  "등록면허세",
  "지방교육세",
  "국민주택채권",
  "근저당설정_법무사보수",
  "신용조회비용",
]);

export function isDeemedInterest(cost: Cost): boolean {
  if (cost.payer === "대부업자") return false;
  return !EXCLUDED.has(cost.item);
}

export function deemedInterestTotal(costs: Cost[]): number {
  return costs.filter(isDeemedInterest).reduce((s, c) => s + c.amount, 0);
}

export function daysBetween(from: string, to: string): number {
  const ms = Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z");
  if (Number.isNaN(ms)) throw new Error(`잘못된 날짜: ${from} ~ ${to}`);
  return Math.round(ms / 86_400_000);
}

/** 기간 동안 받을 수 있는 이자성 금액(이자 + 간주이자)의 법정 상한. 원 단위 내림. */
export function legalInterestCap(principal: number, days: number): number {
  return Math.floor((principal * RULES.maxAnnualRate * days) / RULES.daysInYear);
}

/** 약정금리로 일할 계산한 이자. 원 단위 내림. */
export function accruedInterest(principal: number, annualRate: number, days: number): number {
  return Math.floor((principal * annualRate * days) / RULES.daysInYear);
}

/** 실질 연이율 = (이자 + 간주이자) / 원금 / 기간(년) */
export function effectiveAnnualRate(principal: number, interestLike: number, days: number): number {
  if (days <= 0) throw new Error("기간은 1일 이상이어야 합니다");
  return (interestLike / principal) * (RULES.daysInYear / days);
}

export function lateRate(agreedRate: number): number {
  return Math.min(agreedRate + RULES.lateRateMarkup, RULES.maxAnnualRate);
}

export interface PayoffInput {
  principal: number;
  agreedRate: number;
  startDate: string; // 실행일
  payoffDate: string; // 상환일
  interestPaid: number; // 지금까지 받은 이자
  costs: Cost[]; // 비용 원장 (사후 확인분 포함)
  prepayFeeRate?: number; // 중도상환수수료율 (원금 대비)
}

export interface PayoffQuote {
  ruleVersion: string;
  days: number;
  cap: number; // 기간 전체 이자성 금액 상한
  deemed: number; // 간주이자 합계
  accruedUnpaid: number; // 약정대로라면 받을 미수이자
  prepayFeeRequested: number;
  interestDue: number; // 실제 청구 가능한 이자
  prepayFeeDue: number; // 실제 청구 가능한 중도상환수수료
  principalDue: number; // 초과분 원본 충당 후 원금
  excessAppliedToPrincipal: number;
  effectiveRate: number; // 청구액 기준 실질 연이율
  adjusted: boolean; // 상한 때문에 깎였는지
  notes: string[];
}

/**
 * 상환(중도·만기) 시점 청구액 계산 = 사후 조정 엔진의 핵심.
 * 이미 받은 이자 + 간주이자 + 이번에 받을 이자·수수료가 기간 상한을 넘지 않게 깎고,
 * 이미 넘었다면 넘친 만큼을 원금에서 뺀다(원본 충당).
 */
export function payoffQuote(input: PayoffInput): PayoffQuote {
  const { principal, agreedRate, interestPaid, costs } = input;
  const days = daysBetween(input.startDate, input.payoffDate);
  if (days <= 0) throw new Error("상환일은 실행일 이후여야 합니다");

  const cap = legalInterestCap(principal, days);
  const deemed = deemedInterestTotal(costs);
  const accruedUnpaid = Math.max(0, accruedInterest(principal, agreedRate, days) - interestPaid);
  const prepayFeeRequested = Math.floor(principal * (input.prepayFeeRate ?? 0));

  const room = cap - interestPaid - deemed; // 이번에 더 받을 수 있는 이자성 금액
  const notes: string[] = [];
  let interestDue = 0;
  let prepayFeeDue = 0;
  let excess = 0;

  if (room < 0) {
    excess = -room;
    notes.push(`이미 받은 이자와 간주이자가 상한을 ${excess.toLocaleString()}원 초과: 원금에서 차감(원본 충당)`);
  } else {
    interestDue = Math.min(accruedUnpaid, room);
    prepayFeeDue = Math.min(prepayFeeRequested, room - interestDue);
  }
  const adjusted = excess > 0 || interestDue < accruedUnpaid || prepayFeeDue < prepayFeeRequested;
  if (interestDue < accruedUnpaid) notes.push(`미수이자 ${(accruedUnpaid - interestDue).toLocaleString()}원 감액`);
  if (prepayFeeDue < prepayFeeRequested)
    notes.push(`중도상환수수료 ${(prepayFeeRequested - prepayFeeDue).toLocaleString()}원 감액`);

  const totalInterestLike = interestPaid + deemed + interestDue + prepayFeeDue - excess;
  return {
    ruleVersion: RULES.version,
    days,
    cap,
    deemed,
    accruedUnpaid,
    prepayFeeRequested,
    interestDue,
    prepayFeeDue,
    principalDue: principal - excess,
    excessAppliedToPrincipal: excess,
    effectiveRate: effectiveAnnualRate(principal, totalInterestLike, days),
    adjusted,
    notes,
  };
}

/** 실행 전 점검: 예상 간주이자 X를 넣었을 때 만기까지 상한 안에 드는지, 남는 여유는 얼마인지. */
export function preExecutionCheck(p: {
  principal: number;
  agreedRate: number;
  termDays: number;
  expectedDeemed: number;
}) {
  const cap = legalInterestCap(p.principal, p.termDays);
  const interest = accruedInterest(p.principal, p.agreedRate, p.termDays);
  const buffer = cap - interest - p.expectedDeemed;
  return {
    ruleVersion: RULES.version,
    pass: buffer >= 0,
    cap,
    interest,
    maxDeemedAllowed: cap - interest,
    buffer,
  };
}

export * from "./distribution";
export * from "./screening";
