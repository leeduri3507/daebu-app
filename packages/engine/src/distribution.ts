import { accruedInterest, daysBetween, deemedInterestTotal, lateRate, legalInterestCap, type Cost } from "./index";
import { RULES } from "./rules";

/**
 * 경매 배당 시뮬레이터.
 * 순서: 경매(집행)비용 → 최우선변제(소액임차인 최우선변제액, 최우선 임금채권) → 당해세
 *       → 순위대로(근저당·확정일자 임차인·전세권·법정기일 조세 등, 날짜순) → 잉여
 * 각 권리는 자기 청구액(근저당은 채권최고액 한도) 이상 받지 못한다.
 */

/** 선순위 근저당의 배당기일 기준 청구액: 실잔액 + 연체 시작일부터 배당기일까지 연체이자, 채권최고액 한도. */
export function seniorMortgageClaim(p: {
  balance: number | null; // 실잔액. 모르면 null → 채권최고액 전액으로 보수적으로 잡음
  maxClaim: number; // 채권최고액
  lateAnnualRate: number; // 선순위의 연체이율 (은행은 보통 약정+3%p)
  defaultDate: string; // 이자 연체 시작일 (이 날까지 이자는 낸 것으로 봄)
  distributionDate: string; // 배당기일
}): { claim: number; conservative: boolean; lateInterest: number } {
  if (p.balance == null) return { claim: p.maxClaim, conservative: true, lateInterest: 0 };
  const days = Math.max(0, daysBetween(p.defaultDate, p.distributionDate));
  const lateInterest = accruedInterest(p.balance, p.lateAnnualRate, days);
  return { claim: Math.min(p.maxClaim, p.balance + lateInterest), conservative: false, lateInterest };
}

/** 내 채권계산서 금액 (배당기일 기준). 최고금리·채권최고액 한도를 모두 적용한다. */
export function claimStatement(p: {
  principal: number; // 원본 충당 반영 후 원금
  agreedRate: number;
  executedOn: string; // 실행일
  accelerationDate: string; // 기한이익상실일 (이 날까지 약정이자, 다음 날부터 연체이자)
  maturesOn: string; // 원래 만기일 (원금 5천만원 미만이면 만기 전까지 원금엔 연체가산이자 금지)
  distributionDate: string; // 배당기일
  interestPaid: number; // 이미 받은 이자
  costs: Cost[]; // 비용 원장 (간주이자 재검증용)
  maxClaim: number; // 내 채권최고액
  originalPrincipal?: number; // 최초 약정 대출원금 (개인채무자보호법 금액 기준은 계좌별 최초 원금으로 안내됨). 없으면 principal
  executionCost?: number; // 내가 예납한 집행비용 (경매비용으로 먼저 배당되므로 따로 표시)
}) {
  const normalDays = daysBetween(p.executedOn, p.accelerationDate);
  const lateDays = Math.max(0, daysBetween(p.accelerationDate, p.distributionDate));
  const totalDays = normalDays + lateDays;

  const interest = Math.max(0, accruedInterest(p.principal, p.agreedRate, normalDays) - p.interestPaid);
  // 개인채무자보호법: 원금 5천만원 미만이면 원래 만기 전까지는 원금에 약정이율만, 만기 후부터 연체이율
  const limited = (p.originalPrincipal ?? p.principal) < RULES.lateMarkupLimitPrincipal;
  const markupFrom = limited && p.maturesOn > p.accelerationDate ? p.maturesOn : p.accelerationDate;
  const daysAgreed = Math.max(0, Math.min(lateDays, daysBetween(p.accelerationDate, markupFrom)));
  const daysLate = lateDays - daysAgreed;
  const lateRequested =
    accruedInterest(p.principal, p.agreedRate, daysAgreed) + accruedInterest(p.principal, lateRate(p.agreedRate), daysLate);

  // 간주이자 재검증: 실행일~배당기일 전체 기간 이자성 합계가 연 20% 상한을 넘으면 넘는 만큼 청구하지 않는다
  const deemed = deemedInterestTotal(p.costs);
  const room = Math.max(0, legalInterestCap(p.principal, totalDays) - p.interestPaid - deemed);
  const interestDue = Math.min(interest, room);
  const lateDue = Math.min(lateRequested, room - interestDue);
  const legalCut = interest + lateRequested - interestDue - lateDue;

  const beforeMax = p.principal + interestDue + lateDue;
  const claim = Math.min(p.maxClaim, beforeMax);
  return {
    ruleVersion: RULES.version,
    principal: p.principal,
    interest: interestDue,
    lateInterest: lateDue,
    legalCut, // 최고금리 때문에 청구에서 뺀 금액
    overMaxClaim: beforeMax - claim, // 채권최고액을 넘어 우선배당 못 받는 금액
    claim, // 배당에서 우선변제 받을 수 있는 금액
    executionCost: p.executionCost ?? 0,
    lateDays,
    markupLimited: limited && daysAgreed > 0, // 연체가산이자 제한이 적용됐는지
  };
}

export interface SmallLessee {
  label: string;
  deposit: number; // 보증금
  priorityAmount: number; // 지역·기준시점별 최우선변제액 (지역 페이지 규칙에서 가져옴)
  rankDate?: string; // 확정일자가 있으면 max(전입 다음 날, 확정일자). 나머지 보증금이 이 순위로 들어감
}

export interface RankedRight {
  label: string;
  kind: "근저당" | "확정일자임차인" | "전세권" | "조세" | "가압류" | "기타";
  rankDate: string; // 접수일·대항요건일·법정기일
  claim: number; // 배당기일 기준 청구액 (근저당은 채권최고액 한도 적용 후)
  isOurs?: boolean;
}

export interface DistributionInput {
  salePrice: number; // 낙찰가 (매각대금)
  auctionCost: number; // 경매(집행)비용
  smallLessees?: SmallLessee[];
  priorityWages?: number; // 최우선 임금채권 (최종 3개월 임금 등)
  currentYearTax?: number; // 당해세
  ranked: RankedRight[]; // 같은 날짜면 배열 순서(접수번호 순)대로
}

export interface PayoutLine {
  step: string;
  label: string;
  claim: number;
  paid: number;
  isOurs: boolean;
}

export function simulateDistribution(input: DistributionInput) {
  let left = input.salePrice;
  const lines: PayoutLine[] = [];
  const pay = (step: string, label: string, claim: number, isOurs = false) => {
    const paid = Math.max(0, Math.min(claim, left));
    left -= paid;
    lines.push({ step, label, claim, paid, isOurs });
    return paid;
  };

  pay("경매비용", "경매(집행)비용", input.auctionCost);

  // 최우선변제: 소액임차인 최우선변제액 합계는 주택가액(매각대금)의 1/2까지만
  const lessees = input.smallLessees ?? [];
  const wantedPriority = lessees.reduce((s, l) => s + Math.min(l.priorityAmount, l.deposit), 0);
  const priorityPool = Math.min(wantedPriority, Math.floor(input.salePrice / 2));
  const ratio = wantedPriority > 0 ? priorityPool / wantedPriority : 0;
  const remainderRights: RankedRight[] = [];
  for (const l of lessees) {
    const want = Math.floor(Math.min(l.priorityAmount, l.deposit) * ratio);
    const got = pay("최우선변제", `${l.label} (소액임차인)`, want);
    if (l.rankDate && l.deposit > got) {
      remainderRights.push({ label: `${l.label} 나머지 보증금`, kind: "확정일자임차인", rankDate: l.rankDate, claim: l.deposit - got });
    }
  }
  if (input.priorityWages) pay("최우선변제", "최우선 임금채권", input.priorityWages);
  if (input.currentYearTax) pay("당해세", "당해세", input.currentYearTax);

  const ranked = [...input.ranked, ...remainderRights]
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r.rankDate === b.r.rankDate ? a.i - b.i : a.r.rankDate < b.r.rankDate ? -1 : 1))
    .map((x) => x.r);
  for (const r of ranked) pay("순위배당", `${r.label} (${r.kind}, ${r.rankDate})`, r.claim, !!r.isOurs);

  const ours = lines.filter((l) => l.isOurs);
  const ourClaim = ours.reduce((s, l) => s + l.claim, 0);
  const ourPaid = ours.reduce((s, l) => s + l.paid, 0);
  return {
    ruleVersion: RULES.version,
    lines,
    surplus: left, // 소유자 잉여
    ourClaim,
    ourPaid,
    ourShortfall: ourClaim - ourPaid,
    recoveryRate: ourClaim > 0 ? ourPaid / ourClaim : 1,
  };
}

/** 가격 하락 시나리오별 회수액 (심사용): 기준 낙찰가에 0%, -10%, -20%를 적용 */
export function distributionScenarios(input: DistributionInput, drops = [0, 0.1, 0.2]) {
  return drops.map((d) => {
    const salePrice = Math.floor(input.salePrice * (1 - d));
    const r = simulateDistribution({ ...input, salePrice });
    return { drop: d, salePrice, ourPaid: r.ourPaid, ourShortfall: r.ourShortfall, recoveryRate: r.recoveryRate };
  });
}

/** 경매를 신청할 수 있는 가장 빠른 날. 보호 대상 거주주택이면 사유 발생일 + 6개월. */
export function earliestAuctionFiling(p: {
  triggerDate: string; // 경매신청 사유 발생일 (기한이익상실일 등)
  debtorResides: boolean; // 채무자 전입신고 + 실거주
  marketPrice: number; // 시가
}) {
  const protectedHousing = p.debtorResides && p.marketPrice <= RULES.protectedHousingMaxPrice;
  if (!protectedHousing) return { date: p.triggerDate, protectedHousing, noticeDays: RULES.auctionNoticeBusinessDays };
  const d = new Date(p.triggerDate + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + RULES.protectedHousingDelayMonths);
  d.setUTCDate(d.getUTCDate() + 1); // "6개월이 지난 날 이후"
  return { date: d.toISOString().slice(0, 10), protectedHousing, noticeDays: RULES.auctionNoticeBusinessDays };
}

/**
 * 엑시트 비교: 경매 후 배당 vs 지금 채권 매각(NPL).
 * 경매 회수액은 배당까지 걸리는 기간만큼 재투자 수익률로 할인해 "지금 받는 돈"으로 바꿔 비교한다.
 */
export function exitComparison(p: {
  distribution: DistributionInput; // 기준 낙찰가 시나리오
  scenarioWeights?: { drop: number; weight: number }[]; // 기본: 0% 50%, -10% 30%, -20% 20%
  monthsToDistribution: number; // 오늘부터 배당까지 개월 (유예 6개월 + 경매 진행 기간)
  reinvestRate: number; // 회수한 돈을 다시 빌려줄 때 기대 수익률 (예: 0.18)
  extraAuctionCost?: number; // 배당으로 돌려받지 못하는 내 부담 비용 (법무 비용 등)
  nplOffer?: number; // 받은 매각 제안가 (없으면 손익분기 가격만 계산)
  insolvency?: {
    procedure: InsolvencyProcedure; // 차주가 개인회생·파산을 신청했거나 신청이 예상될 때
    monthsFilingToConfirmation?: number; // 개인회생 신청~인가 (경매 정지 기간, 초기값 6개월)
    rehabRepaymentRate?: number;
    claimTotal?: number; // 채권최고액 초과분까지 포함한 내 전체 채권 (없으면 배당 청구액)
  };
}) {
  const weights = p.scenarioWeights ?? [
    { drop: 0, weight: 0.5 },
    { drop: 0.1, weight: 0.3 },
    { drop: 0.2, weight: 0.2 },
  ];
  const sum = weights.reduce((s, w) => s + w.weight, 0);
  const scenarios = distributionScenarios(p.distribution, weights.map((w) => w.drop));
  const ins = p.insolvency;
  const months = p.monthsToDistribution + (ins ? insolvencyDelayMonths(ins.procedure, ins.monthsFilingToConfirmation) : 0);
  const discount = Math.pow(1 + p.reinvestRate, months / 12);
  const ourClaim = simulateDistribution(p.distribution).ourClaim;
  const rows = scenarios.map((s, i) => {
    const collateralPV = Math.floor((s.ourPaid - (p.extraAuctionCost ?? 0)) / discount);
    // 별제권 부족액: 도산 절차가 있으면 그 절차의 변제율로, 없으면 심사에서는 0으로 본다
    const shortfallPV = ins
      ? insolvencyRecovery({
          procedure: ins.procedure,
          claimTotal: ins.claimTotal ?? ourClaim,
          collateralPaid: s.ourPaid,
          monthsToDistribution: months,
          reinvestRate: p.reinvestRate,
          rehabRepaymentRate: ins.rehabRepaymentRate,
        }).shortfallPV
      : 0;
    return { ...s, weight: weights[i].weight / sum, collateralPV, shortfallPV, presentValue: collateralPV + shortfallPV };
  });
  const expectedPV = Math.floor(rows.reduce((s, r) => s + r.presentValue * r.weight, 0));
  const worstPV = Math.min(...rows.map((r) => r.presentValue));
  const breakevenNplPrice = expectedPV; // 이 가격 이상이면 지금 매각이 기대값상 유리
  let recommendation: "경매" | "NPL 매각" | "판단 보류";
  if (p.nplOffer == null) recommendation = "판단 보류";
  else recommendation = p.nplOffer >= expectedPV ? "NPL 매각" : "경매";
  return {
    ruleVersion: RULES.version,
    monthsToDistribution: months,
    rows,
    expectedPV,
    worstPV,
    breakevenNplPrice,
    nplOffer: p.nplOffer ?? null,
    recommendation,
    cautions: [
      "개인 대부업자의 대부채권은 금융위 등록 대부업자·여신금융기관 등 법이 정한 상대방에게만 양도할 수 있다",
      "채권 양도 전에도 채무자 통지 의무가 있고, 원금 3천만원 미만 등은 양도 제한·장래이자 면제 규정을 확인해야 한다",
      "임의매각 협의가 되면 경매·NPL보다 빠르고 회수액이 클 수 있으니 먼저 검토한다",
    ],
  };
}

export type InsolvencyProcedure = "없음" | "개인회생" | "파산";

/**
 * 별제권 시나리오: 차주가 개인회생·파산을 신청했을 때 담보권자(우리)의 회수.
 * - 별제권: 근저당은 도산절차 밖에서 경매로 회수한다(파산 제411·412조, 개인회생 제586조 준용).
 * - 개인회생은 개시결정부터 인가결정(또는 폐지결정 확정) 중 빠른 날까지 담보권 실행이 금지된다(제600조 제2항).
 *   신청 단계의 중지·금지명령(제593조)으로 더 일찍 멈출 수 있다 → 경매 지연으로 반영.
 * - 파산선고는 별제권 실행을 막지 않는다 → 지연 없음.
 * - 별제권으로 못 받은 부족액(채권최고액 초과분 포함)만 일반채권이 된다(제413조, 제586조).
 *   개인회생: 변제계획 변제율로 일부 회수. 파산: 면책되면 추심 불가(제625조). 둘 다 담보권 자체는 남는다.
 */
export function insolvencyRecovery(p: {
  procedure: InsolvencyProcedure;
  claimTotal: number; // 채권최고액 한도 전 내 전체 채권 (claimStatement의 claim + overMaxClaim)
  collateralPaid: number; // 별제권(배당)으로 받는 금액 (simulateDistribution의 ourPaid, 지연 반영된 배당기일 기준)
  monthsToDistribution: number; // 지연 반영한 배당까지 개월
  reinvestRate: number;
  rehabRepaymentRate?: number; // 개인회생 변제계획상 일반채권 변제율 (초기값 가정 0.2, 사건별로 입력)
  rehabPlanMonths?: number; // 변제기간 (기본 36개월)
  bankruptcyDividendRate?: number; // 파산재단 배당률 (기본 0)
}) {
  const shortfall = Math.max(0, p.claimTotal - p.collateralPaid);
  const disc = (months: number) => Math.pow(1 + p.reinvestRate, months / 12);
  const collateralPV = Math.floor(p.collateralPaid / disc(p.monthsToDistribution));

  let shortfallNominal = 0;
  let shortfallPV = 0;
  if (p.procedure === "개인회생") {
    const rate = p.rehabRepaymentRate ?? 0.2;
    const months = p.rehabPlanMonths ?? 36;
    shortfallNominal = Math.floor(shortfall * rate);
    const monthly = shortfallNominal / months;
    for (let m = 1; m <= months; m++) shortfallPV += monthly / disc(m);
    shortfallPV = Math.floor(shortfallPV);
  } else if (p.procedure === "파산") {
    shortfallNominal = Math.floor(shortfall * (p.bankruptcyDividendRate ?? 0));
    shortfallPV = shortfallNominal; // 보수적으로 즉시 배당 가정
  } else {
    shortfallNominal = shortfall; // 도산 없음: 부족액은 일반 채권으로 남음(회수 가능성은 별도 판단)
    shortfallPV = 0; // 심사에서는 보수적으로 0으로 본다
  }

  return {
    ruleVersion: RULES.version,
    procedure: p.procedure,
    collateralPaid: p.collateralPaid,
    collateralPV,
    shortfall,
    shortfallNominal,
    shortfallPV,
    totalPV: collateralPV + shortfallPV,
    notes:
      p.procedure === "개인회생"
        ? ["개시결정~인가결정 동안 경매 신청·진행 금지: 배당 지연분을 반영했는지 확인", "부족액은 개인회생채권으로 신고(별제권부 채권은 예상 부족액 기재)", "면책 확정 후에는 부족액을 청구할 수 없고 담보권만 실행 가능"]
        : p.procedure === "파산"
          ? ["파산선고와 무관하게 임의경매 진행 가능(별제권)", "부족액만 파산채권으로 신고, 면책되면 추심 불가"]
          : [],
  };
}

/** 도산 절차에 따라 배당까지 늘어나는 개월 수 (개인회생: 중지·금지명령 ~ 인가까지 경매 정지). */
export function insolvencyDelayMonths(procedure: InsolvencyProcedure, monthsFilingToConfirmation = 6): number {
  return procedure === "개인회생" ? monthsFilingToConfirmation : 0;
}
