import { RULES } from "./rules";

/**
 * 심사 단계 리스크 계산 (셀프 점검으로 추가된 규칙).
 * 출처가 확인된 값만 표로 넣고, 확인 안 된 구간은 null을 돌려 사람이 입력하게 한다.
 */

// ───────── 소액임차인 기준 (주택임대차보호법 시행령) ─────────
// 기준 시점은 임대차 계약일이 아니라 "최선순위 담보물권 설정일"이다.
export type RegionClass = "서울" | "과밀억제권역" | "광역시등" | "그밖";

interface SmallLesseeRow {
  from: string; // 이 날짜부터 설정된 최선순위 담보물권에 적용
  limits: Partial<Record<RegionClass, { maxDeposit: number; priority: number }>>;
}

// 확인된 값만 수록 (2026-12 웹 확인). 빈 지역은 확인 필요.
const SMALL_LESSEE_TABLE: SmallLesseeRow[] = [
  {
    from: "2023-02-21",
    limits: {
      서울: { maxDeposit: 165_000_000, priority: 55_000_000 },
      과밀억제권역: { maxDeposit: 145_000_000, priority: 48_000_000 },
      광역시등: { maxDeposit: 85_000_000, priority: 28_000_000 },
      그밖: { maxDeposit: 75_000_000, priority: 25_000_000 },
    },
  },
  {
    from: "2021-05-11",
    limits: {
      서울: { maxDeposit: 150_000_000, priority: 50_000_000 },
      과밀억제권역: { maxDeposit: 130_000_000, priority: 43_000_000 },
    },
  },
  {
    from: "2018-09-18",
    limits: {
      서울: { maxDeposit: 110_000_000, priority: 37_000_000 },
      과밀억제권역: { maxDeposit: 100_000_000, priority: 34_000_000 },
    },
  },
  {
    from: "2016-03-31",
    limits: { 서울: { maxDeposit: 100_000_000, priority: 34_000_000 } },
  },
];

/** 최선순위 담보물권 설정일과 지역으로 소액임차인 기준을 찾는다. 확인 안 된 구간이면 null. */
export function smallLesseeStandard(region: RegionClass, firstMortgageDate: string) {
  const row = SMALL_LESSEE_TABLE.find((r) => firstMortgageDate >= r.from);
  const limit = row?.limits[region];
  if (!row || !limit) return null;
  return { ...limit, basisFrom: row.from, source: "주택임대차보호법 시행령 제10조·제11조 (최선순위 담보물권 설정일 기준)" };
}

/** 후순위 대출 심사용: 앞으로 들어올 수 있는 소액임차인 최우선변제 최대치 (보수적 차감액). */
export function worstCaseSmallLesseeDeduction(p: {
  region: RegionClass;
  firstMortgageDate: string;
  expectedSalePrice: number;
  lesseeUnits?: number; // 임차 가능한 세대·호실 수 (아파트 한 채는 1)
}) {
  const std = smallLesseeStandard(p.region, p.firstMortgageDate);
  if (!std) return { amount: null as number | null, needsManualInput: true };
  const raw = std.priority * (p.lesseeUnits ?? 1);
  return { amount: Math.min(raw, Math.floor(p.expectedSalePrice / 2)), needsManualInput: false, standard: std };
}

// ───────── 무잉여 (민사집행법 제102조) ─────────
/**
 * 우리가 경매를 신청한 후순위 채권자일 때, 유찰로 최저매각가격이 내려가면
 * "최저매각가격으로 우선 부담 + 절차비용을 갚으면 남을 것이 없다"는 이유로 경매가 취소될 수 있다.
 * 통지받고 1주 안에 남는다는 증명이나 매수신청 + 보증을 내지 않으면 취소된다.
 */
export function surplusCheck(p: {
  appraisal: number; // 감정가 (1회차 최저매각가격)
  reductionRate: number; // 유찰 1회당 저감률 (법원마다 20~30%, 관할 법원 확인)
  priorBurdens: number; // 우리보다 앞서는 모든 부담 (선순위 채권최고액 기준, 최우선변제, 당해세 등)
  procedureCost: number; // 절차비용
  rounds?: number; // 몇 회차까지 볼지 (기본 6)
}) {
  const threshold = p.priorBurdens + p.procedureCost;
  const list = [];
  let min = p.appraisal;
  for (let i = 1; i <= (p.rounds ?? 6); i++) {
    list.push({ round: i, minimumPrice: Math.floor(min), surplus: Math.floor(min) - threshold, ok: Math.floor(min) > threshold });
    min *= 1 - p.reductionRate;
  }
  const firstFail = list.find((r) => !r.ok) ?? null;
  return {
    ruleVersion: RULES.version,
    threshold, // 이 가격을 넘어야 우리에게 남는다 → 매수신청 보증을 낼 때의 하한
    rounds: list,
    cancelRiskFromRound: firstFail?.round ?? null,
    note: firstFail
      ? `${firstFail.round}회차(최저가 ${firstFail.minimumPrice.toLocaleString()}원)부터 무잉여 취소 위험. 통지 후 1주 내 ${threshold.toLocaleString()}원 초과 가격으로 매수신청·보증을 내거나 선순위 신청 경매에 배당으로 참여하는 방안 검토`
      : "검토한 회차 안에서는 무잉여 위험 없음",
    source: "민사집행법 제102조, 민사집행규칙 제53조",
  };
}

// ───────── 대부중개수수료 상한 (대부업법 시행령, 2021 개정 기준) ─────────
/** 대부업자가 중개업자에게 줄 수 있는 수수료 상한: 500만원 이하 3%, 초과분은 15만원 + 초과금액의 2.25% */
export function brokerFeeCap(loanAmount: number): number {
  if (loanAmount <= 5_000_000) return Math.floor(loanAmount * 0.03);
  return Math.floor(150_000 + (loanAmount - 5_000_000) * 0.0225);
}

export function brokerFeeCheck(loanAmount: number, fee: number) {
  const cap = brokerFeeCap(loanAmount);
  return {
    cap,
    ok: fee <= cap,
    note:
      fee <= cap
        ? "상한 이내"
        : `상한 ${cap.toLocaleString()}원 초과: 대부업법 위반, 초과분은 세무상 비용(손금) 불인정 판례 있음`,
    source: "대부업법 제11조의2, 시행령 (2021 개정, 개정 여부 정기 확인)",
  };
}

// ───────── 예상 낙찰가 ─────────
/** 대항력 있는 선순위 임차인의 보증금은 낙찰자가 떠안으므로 입찰가가 그만큼 내려간다. */
export function expectedSalePrice(p: { marketPrice: number; bidRate: number; assumedDeposit?: number }) {
  return Math.max(0, Math.floor(p.marketPrice * p.bidRate) - (p.assumedDeposit ?? 0));
}
