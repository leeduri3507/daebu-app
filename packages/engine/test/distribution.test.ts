import { describe, expect, it } from "vitest";
import { accruedInterest, claimStatement, distributionScenarios, earliestAuctionFiling, exitComparison, seniorMortgageClaim, simulateDistribution } from "../src/index";

// 예시: 시세 4억 아파트, 1순위 은행 근저당(최고액 2.4억, 실잔액 2억, 연체이율 8%), 2순위 내 근저당(원금 3천만, 최고액 3,900만, 연 18%)
// 은행·내 대출 모두 2027-03-01부터 연체, 2027-06-01 기한이익상실, 배당기일 2028-03-01
const bank = seniorMortgageClaim({
  balance: 200_000_000,
  maxClaim: 240_000_000,
  lateAnnualRate: 0.08,
  defaultDate: "2027-03-01",
  distributionDate: "2028-03-01",
});
const mine = claimStatement({
  principal: 30_000_000,
  agreedRate: 0.18,
  executedOn: "2026-09-01",
  accelerationDate: "2027-06-01",
  maturesOn: "2027-09-01",
  distributionDate: "2028-03-01",
  interestPaid: 2_700_000, // 2027-03-01까지 6개월분 납입
  costs: [],
  maxClaim: 39_000_000,
});

const base = (salePrice: number) => ({
  salePrice,
  auctionCost: 4_000_000,
  ranked: [
    { label: "○○은행", kind: "근저당" as const, rankDate: "2021-05-10", claim: bank.claim },
    { label: "내 근저당", kind: "근저당" as const, rankDate: "2026-09-01", claim: mine.claim, isOurs: true },
  ],
});

describe("선순위 청구액", () => {
  it("실잔액 + 1년치 연체이자 (채권최고액 이내)", () => {
    expect(bank.lateInterest).toBe(16_043_835); // 366일 (2028년 윤년 포함)
    expect(bank.claim).toBe(216_043_835);
  });
  it("실잔액을 모르면 채권최고액 전액으로 잡는다", () => {
    expect(seniorMortgageClaim({ balance: null, maxClaim: 240_000_000, lateAnnualRate: 0.08, defaultDate: "2027-03-01", distributionDate: "2028-03-01" }).claim).toBe(240_000_000);
  });
  it("연체가 길어도 채권최고액을 넘지 않는다", () => {
    expect(seniorMortgageClaim({ balance: 230_000_000, maxClaim: 240_000_000, lateAnnualRate: 0.08, defaultDate: "2025-01-01", distributionDate: "2028-03-01" }).claim).toBe(240_000_000);
  });
});

describe("내 채권계산서", () => {
  it("미수 약정이자 + 연체이자, 전체 기간 실질금리 20% 이내", () => {
    expect(mine.lateDays).toBe(274);
    expect(mine.interest).toBe(1_338_904); // 실행일~상실일 273일분 약정이자 4,038,904 − 납입 2,700,000
    // 원금 5천만원 미만 → 원래 만기(2027-09-01)까지 92일은 약정 18%, 그 뒤 182일만 연체 20%
    expect(mine.markupLimited).toBe(true);
    expect(mine.lateInterest).toBe(accruedInterest(30_000_000, 0.18, 92) + accruedInterest(30_000_000, 0.2, 182));
    expect(mine.claim).toBe(30_000_000 + 1_338_904 + mine.lateInterest);
    expect(mine.overMaxClaim).toBe(0);
  });
  it("채권최고액을 넘는 부분은 우선배당에서 빠진다", () => {
    const s = claimStatement({ principal: 30_000_000, agreedRate: 0.18, executedOn: "2026-09-01", accelerationDate: "2027-06-01", maturesOn: "2027-09-01", distributionDate: "2030-06-01", interestPaid: 0, costs: [], maxClaim: 39_000_000 });
    expect(s.claim).toBe(39_000_000);
    expect(s.overMaxClaim).toBeGreaterThan(0);
  });
  it("간주이자가 크면 연체이자를 깎아 20%를 지킨다", () => {
    const s = claimStatement({ principal: 30_000_000, agreedRate: 0.19, executedOn: "2027-01-01", accelerationDate: "2027-02-01", maturesOn: "2027-12-31", distributionDate: "2027-03-01", interestPaid: 0, costs: [{ item: "중개수수료", amount: 800_000, payer: "차주" }], maxClaim: 39_000_000 });
    expect(s.legalCut).toBeGreaterThan(0);
    expect(s.interest + s.lateInterest + 800_000).toBeLessThanOrEqual(Math.floor((30_000_000 * 0.2 * 59) / 365));
  });
});

describe("배당", () => {
  it("낙찰 4억: 경매비용 → 은행 → 나, 전액 회수하고 잉여는 소유자", () => {
    const r = simulateDistribution(base(400_000_000));
    expect(r.ourPaid).toBe(mine.claim);
    expect(r.surplus).toBe(400_000_000 - 4_000_000 - bank.claim - mine.claim);
  });
  it("낙찰 2.5억: 은행이 연체이자까지 먼저 가져가고 나는 남은 금액만", () => {
    const r = simulateDistribution(base(250_000_000));
    expect(r.ourPaid).toBe(250_000_000 - 4_000_000 - bank.claim);
    expect(r.ourShortfall).toBe(mine.claim - r.ourPaid);
    expect(r.surplus).toBe(0);
  });
  it("소액임차인 최우선변제는 매각대금의 1/2까지, 나머지 보증금은 확정일자 순위로", () => {
    const r = simulateDistribution({
      salePrice: 100_000_000,
      auctionCost: 0,
      smallLessees: [{ label: "임차인", deposit: 70_000_000, priorityAmount: 55_000_000, rankDate: "2027-01-10" }],
      ranked: [{ label: "내 근저당", kind: "근저당", rankDate: "2026-09-01", claim: 36_000_000, isOurs: true }],
    });
    expect(r.lines[1].paid).toBe(50_000_000);
    expect(r.ourPaid).toBe(36_000_000); // 내 근저당이 임차인 확정일자보다 앞섬
    expect(r.lines.at(-1)!.paid).toBe(14_000_000); // 임차인 나머지 보증금
  });
  it("당해세는 근저당보다 먼저", () => {
    const r = simulateDistribution({ ...base(250_000_000), currentYearTax: 10_000_000 });
    expect(r.ourPaid).toBe(250_000_000 - 4_000_000 - 10_000_000 - bank.claim);
  });
  it("하락 시나리오: 낙찰가가 내려갈수록 회수율이 떨어진다", () => {
    const s = distributionScenarios(base(280_000_000));
    expect(s.map((x) => x.drop)).toEqual([0, 0.1, 0.2]);
    expect(s[0].recoveryRate).toBe(1);
    expect(s[1].recoveryRate).toBeLessThan(1);
    expect(s[2].ourPaid).toBe(Math.max(0, 224_000_000 - 4_000_000 - bank.claim));
  });
});

describe("개인채무자보호법", () => {
  it("원금 5천만원 이상이면 기한이익상실 다음 날부터 바로 연체이율", () => {
    const s = claimStatement({ principal: 60_000_000, agreedRate: 0.18, executedOn: "2026-09-01", accelerationDate: "2027-06-01", maturesOn: "2027-09-01", distributionDate: "2028-03-01", interestPaid: 5_400_000, costs: [], maxClaim: 78_000_000 });
    expect(s.markupLimited).toBe(false);
    expect(s.lateInterest).toBe(accruedInterest(60_000_000, 0.2, 274));
  });
  it("실거주 6억 이하 주택은 사유 발생일부터 6개월 지나야 경매 신청", () => {
    expect(earliestAuctionFiling({ triggerDate: "2027-06-01", debtorResides: true, marketPrice: 400_000_000 })).toMatchObject({ date: "2027-12-02", protectedHousing: true });
    expect(earliestAuctionFiling({ triggerDate: "2027-06-01", debtorResides: true, marketPrice: 700_000_000 }).date).toBe("2027-06-01");
    expect(earliestAuctionFiling({ triggerDate: "2027-06-01", debtorResides: false, marketPrice: 400_000_000 }).date).toBe("2027-06-01");
  });
});

describe("엑시트 비교: 경매 vs NPL 매각", () => {
  it("배당까지 오래 걸리면 기대 회수액을 할인한 값이 손익분기 매각가", () => {
    const r = exitComparison({ distribution: base(400_000_000), monthsToDistribution: 18, reinvestRate: 0.18 });
    const pv = Math.floor(mine.claim / Math.pow(1.18, 1.5));
    expect(r.breakevenNplPrice).toBe(pv); // 4억이면 모든 시나리오 전액 회수
    expect(r.recommendation).toBe("판단 보류");
  });
  it("제안가가 손익분기보다 높으면 매각, 낮으면 경매", () => {
    const hi = exitComparison({ distribution: base(260_000_000), monthsToDistribution: 18, reinvestRate: 0.18, nplOffer: 25_000_000 });
    const lo = exitComparison({ distribution: base(400_000_000), monthsToDistribution: 18, reinvestRate: 0.18, nplOffer: 25_000_000 });
    expect(hi.recommendation).toBe("NPL 매각");
    expect(lo.recommendation).toBe("경매");
    expect(hi.worstPV).toBeLessThan(hi.expectedPV);
  });
});

import { insolvencyDelayMonths, insolvencyRecovery } from "../src/index";

describe("별제권: 차주 개인회생·파산", () => {
  const claimTotal = 36_000_000;
  it("파산: 경매는 지연 없이 진행, 부족액은 면책으로 0", () => {
    expect(insolvencyDelayMonths("파산")).toBe(0);
    const r = insolvencyRecovery({ procedure: "파산", claimTotal, collateralPaid: 30_000_000, monthsToDistribution: 12, reinvestRate: 0.18 });
    expect(r.shortfall).toBe(6_000_000);
    expect(r.shortfallPV).toBe(0);
    expect(r.collateralPV).toBe(Math.floor(30_000_000 / 1.18));
  });
  it("개인회생: 인가까지 경매가 멈춰 배당이 늦어지고, 부족액은 변제율만큼 3년에 나눠 회수", () => {
    const months = 12 + insolvencyDelayMonths("개인회생", 6);
    const r = insolvencyRecovery({ procedure: "개인회생", claimTotal, collateralPaid: 30_000_000, monthsToDistribution: months, reinvestRate: 0.18, rehabRepaymentRate: 0.2 });
    expect(r.shortfallNominal).toBe(1_200_000);
    expect(r.shortfallPV).toBeLessThan(1_200_000);
    expect(r.collateralPV).toBeLessThan(Math.floor(30_000_000 / 1.18)); // 지연 때문에 현재가치 감소
  });
  it("담보로 전액 회수되면 도산 절차와 무관하게 부족액 없음", () => {
    const r = insolvencyRecovery({ procedure: "개인회생", claimTotal, collateralPaid: claimTotal, monthsToDistribution: 18, reinvestRate: 0.18 });
    expect(r.shortfall).toBe(0);
    expect(r.shortfallPV).toBe(0);
  });
});

describe("엑시트 비교 + 별제권", () => {
  it("차주가 개인회생을 신청하면 담보 회수분은 늦어져 가치가 줄고, 부족액 일부는 변제계획으로 들어온다", () => {
    const base0 = exitComparison({ distribution: base(260_000_000), monthsToDistribution: 18, reinvestRate: 0.18 });
    const rehab = exitComparison({ distribution: base(260_000_000), monthsToDistribution: 18, reinvestRate: 0.18, insolvency: { procedure: "개인회생", monthsFilingToConfirmation: 6, rehabRepaymentRate: 0.2 } });
    expect(rehab.monthsToDistribution).toBe(24);
    rehab.rows.forEach((r, i) => expect(r.collateralPV).toBeLessThanOrEqual(base0.rows[i].collateralPV));
    expect(rehab.rows[0].collateralPV).toBeLessThan(base0.rows[0].collateralPV);
    expect(rehab.rows[2].shortfallPV).toBeGreaterThan(0); // -20% 시나리오의 부족액 일부를 변제계획으로 회수
  });
  it("파산은 경매 지연이 없다", () => {
    const b = exitComparison({ distribution: base(260_000_000), monthsToDistribution: 18, reinvestRate: 0.18, insolvency: { procedure: "파산" } });
    expect(b.monthsToDistribution).toBe(18);
  });
});

describe("개인채무자보호법 금액 기준은 최초 약정 원금", () => {
  it("최초 6천만원 대출이 부분상환으로 4천만원이 돼도 연체가산이자 제한 대상 아님", () => {
    const s = claimStatement({ principal: 40_000_000, originalPrincipal: 60_000_000, agreedRate: 0.18, executedOn: "2026-09-01", accelerationDate: "2027-06-01", maturesOn: "2027-09-01", distributionDate: "2028-03-01", interestPaid: 0, costs: [], maxClaim: 78_000_000 });
    expect(s.markupLimited).toBe(false);
  });
});
