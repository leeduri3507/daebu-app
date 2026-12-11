import { describe, expect, it } from "vitest";
import { brokerFeeCap, brokerFeeCheck, expectedSalePrice, smallLesseeStandard, surplusCheck, worstCaseSmallLesseeDeduction } from "../src/index";

describe("소액임차인 기준 (최선순위 담보물권 설정일 기준)", () => {
  it("2023-02-21 이후 서울은 1억6,500만원 이하, 5,500만원", () => {
    expect(smallLesseeStandard("서울", "2024-05-01")).toMatchObject({ maxDeposit: 165_000_000, priority: 55_000_000 });
  });
  it("선순위 근저당이 2019년이면 그때 기준(서울 3,700만원)", () => {
    expect(smallLesseeStandard("서울", "2019-03-01")?.priority).toBe(37_000_000);
  });
  it("확인 안 된 구간은 null → 사람이 입력", () => {
    expect(smallLesseeStandard("그밖", "2019-03-01")).toBeNull();
    expect(worstCaseSmallLesseeDeduction({ region: "그밖", firstMortgageDate: "2019-03-01", expectedSalePrice: 2e8 }).needsManualInput).toBe(true);
  });
  it("최우선변제 차감은 예상 낙찰가의 1/2까지", () => {
    expect(worstCaseSmallLesseeDeduction({ region: "서울", firstMortgageDate: "2024-01-01", expectedSalePrice: 80_000_000, lesseeUnits: 2 }).amount).toBe(40_000_000);
  });
});

describe("무잉여 (민사집행법 제102조)", () => {
  it("감정 4억, 저감 20%, 선순위 2.4억 + 비용 500만 → 3회차(2.56억)는 잉여, 4회차(2.048억)부터 취소 위험", () => {
    const r = surplusCheck({ appraisal: 400_000_000, reductionRate: 0.2, priorBurdens: 240_000_000, procedureCost: 5_000_000 });
    expect(r.rounds[2]).toMatchObject({ round: 3, minimumPrice: 256_000_000, ok: true });
    expect(r.cancelRiskFromRound).toBe(4);
    expect(r.threshold).toBe(245_000_000);
  });
});

describe("대부중개수수료 상한", () => {
  it("3천만원: 15만 + 2,500만 × 2.25% = 712,500원", () => {
    expect(brokerFeeCap(30_000_000)).toBe(712_500);
    expect(brokerFeeCheck(30_000_000, 600_000).ok).toBe(true); // 2%
    expect(brokerFeeCheck(30_000_000, 900_000).ok).toBe(false); // 3%
  });
  it("500만원 이하는 3%", () => {
    expect(brokerFeeCap(3_000_000)).toBe(90_000);
  });
});

describe("예상 낙찰가", () => {
  it("대항력 있는 선순위 임차보증금만큼 내려간다", () => {
    expect(expectedSalePrice({ marketPrice: 400_000_000, bidRate: 0.85, assumedDeposit: 50_000_000 })).toBe(290_000_000);
  });
});
