import { describe, expect, it } from "vitest";
import {
  deemedInterestTotal,
  isDeemedInterest,
  lateRate,
  payoffQuote,
  preExecutionCheck,
  RULES,
} from "../src/index";

const P = 30_000_000;

describe("간주이자 판정", () => {
  it("차주가 낸 담보권 설정비용(법무사 설정 보수 포함)과 신용조회비용은 제외", () => {
    expect(isDeemedInterest({ item: "근저당설정_법무사보수", amount: 400_000, payer: "차주" })).toBe(false);
    expect(isDeemedInterest({ item: "등록면허세", amount: 72_000, payer: "차주" })).toBe(false);
    expect(isDeemedInterest({ item: "신용조회비용", amount: 5_000, payer: "차주" })).toBe(false);
  });
  it("차주가 낸 공증료·중개수수료는 간주이자", () => {
    expect(isDeemedInterest({ item: "공증료", amount: 300_000, payer: "차주" })).toBe(true);
    expect(isDeemedInterest({ item: "중개수수료", amount: 600_000, payer: "차주" })).toBe(true);
  });
  it("대부업자가 낸 비용은 간주이자가 아님", () => {
    expect(isDeemedInterest({ item: "중개수수료", amount: 600_000, payer: "대부업자" })).toBe(false);
  });
  it("합계", () => {
    expect(
      deemedInterestTotal([
        { item: "공증료", amount: 300_000, payer: "차주" },
        { item: "근저당설정_법무사보수", amount: 400_000, payer: "차주" },
        { item: "기타", amount: 50_000, payer: "차주" },
      ]),
    ).toBe(350_000);
  });
});

describe("실행 전 점검 (3천만원, 연 18%)", () => {
  it("1년: 간주이자 허용 한도 60만원", () => {
    const r = preExecutionCheck({ principal: P, agreedRate: 0.18, termDays: 365, expectedDeemed: 500_000 });
    expect(r.cap).toBe(6_000_000);
    expect(r.maxDeemedAllowed).toBe(600_000);
    expect(r.pass).toBe(true);
  });
  it("90일: 한도가 약 14.8만원으로 줄어 50만원이면 불통과", () => {
    const r = preExecutionCheck({ principal: P, agreedRate: 0.18, termDays: 90, expectedDeemed: 500_000 });
    expect(r.maxDeemedAllowed).toBe(147_946);
    expect(r.pass).toBe(false);
  });
});

describe("상환 시점 사후 조정", () => {
  it("31일 만에 중도상환, 공증료 30만원 사후 확인 → 이자 감액, 수수료 0원, 실질금리 20% 이내", () => {
    const q = payoffQuote({
      principal: P,
      agreedRate: 0.18,
      startDate: "2027-03-01",
      payoffDate: "2027-04-01",
      interestPaid: 0,
      costs: [{ item: "공증료", amount: 300_000, payer: "차주" }],
      prepayFeeRate: 0.02,
    });
    expect(q.days).toBe(31);
    expect(q.cap).toBe(509_589);
    expect(q.interestDue).toBe(209_589);
    expect(q.prepayFeeDue).toBe(0);
    expect(q.principalDue).toBe(P);
    expect(q.effectiveRate).toBeLessThanOrEqual(RULES.maxAnnualRate);
    expect(q.adjusted).toBe(true);
  });

  it("20일 만에 상환, 간주이자 60만원 → 상한 초과분 원금에서 차감", () => {
    const q = payoffQuote({
      principal: P,
      agreedRate: 0.18,
      startDate: "2027-03-01",
      payoffDate: "2027-03-21",
      interestPaid: 0,
      costs: [{ item: "중개수수료", amount: 600_000, payer: "차주" }],
      prepayFeeRate: 0.02,
    });
    expect(q.cap).toBe(328_767);
    expect(q.excessAppliedToPrincipal).toBe(271_233);
    expect(q.principalDue).toBe(29_728_767);
    expect(q.interestDue).toBe(0);
    expect(q.effectiveRate).toBeLessThanOrEqual(RULES.maxAnnualRate);
  });

  it("간주이자 없고 1년 만기 상환 → 감액 없음", () => {
    const q = payoffQuote({
      principal: P,
      agreedRate: 0.18,
      startDate: "2027-03-01",
      payoffDate: "2028-02-29",
      interestPaid: 4_950_000,
      costs: [],
    });
    expect(q.adjusted).toBe(false);
    expect(q.interestDue).toBe(450_000);
  });

  it("어떤 조합에서도 실질금리는 20%를 넘지 않는다", () => {
    for (const days of [1, 7, 30, 37, 90, 180, 300, 365]) {
      for (const deemed of [0, 100_000, 500_000, 1_500_000]) {
        for (const fee of [0, 0.01, 0.02, 0.03]) {
          const end = new Date(Date.UTC(2027, 2, 1) + days * 86_400_000).toISOString().slice(0, 10);
          const q = payoffQuote({
            principal: P,
            agreedRate: 0.19,
            startDate: "2027-03-01",
            payoffDate: end,
            interestPaid: 0,
            costs: [{ item: "기타", amount: deemed, payer: "차주" }],
            prepayFeeRate: fee,
          });
          expect(q.effectiveRate).toBeLessThanOrEqual(RULES.maxAnnualRate + 1e-9);
        }
      }
    }
  });
});

describe("연체이자율", () => {
  it("약정 + 3%p, 20% 상한", () => {
    expect(lateRate(0.15)).toBeCloseTo(0.18);
    expect(lateRate(0.18)).toBe(0.2);
  });
});
