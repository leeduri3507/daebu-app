// 규칙 버전: 모든 계산 결과에 함께 기록한다. 법령이 바뀌면 새 버전을 추가하고, 사람 승인 전까지 해당 게이트를 잠근다.
export const RULES = {
  version: "v1.1-2026-12",
  maxAnnualRate: 0.2, // 대부업법 시행령 최고이자율 연 20%
  lateRateMarkup: 0.03, // 연체이자: 약정금리 + 3%p (최고이자율 이내)
  daysInYear: 365,
  // 개인채무자보호법
  lateMarkupLimitPrincipal: 50_000_000, // 원금 5천만원 미만: 기한이익상실 후에도 기한 미도래 부분엔 연체가산이자 금지 (법 제7조, 시행령 제4조)
  protectedHousingMaxPrice: 600_000_000, // 전입신고+실거주 시가 6억원 이하 주택
  protectedHousingDelayMonths: 6, // 경매신청 사유 발생일부터 6개월 지난 뒤 신청 (법 제8조, 시행령 제7조)
  auctionNoticeBusinessDays: 10, // 경매신청 예정일 10영업일 전 통지
  sources: {
    maxRate: "대부업법 제8조, 시행령 제5조",
    deemedInterest: "대부업법 제8조 제2항, 시행령 제5조 제4항 (담보권 설정비용·신용조회비용 제외)",
    lawyerFee: "대법원 2014다24785 (근저당 설정 법무사 보수는 담보권 설정비용)",
    lateRate: "대부업법 시행령 제5조 (연체이자 약정금리+3%p 이내)",
    lateMarkupLimit: "개인채무자보호법 제7조, 시행령 제4조 (원금 5천만원 미만 연체이자 제한)",
    housingDelay: "개인채무자보호법 제8조, 시행령 제7조 (거주주택 경매 6개월 유예, 10영업일 전 통지)",
    transferLimit: "대부업법 제9조의4, 대부업등 감독규정 (대부채권 양도 가능 상대방 제한), 개인채무자보호법 제9조·제10조",
  },
} as const;
