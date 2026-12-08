// 규칙 버전: 모든 계산 결과에 함께 기록한다. 법령이 바뀌면 새 버전을 추가하고, 사람 승인 전까지 해당 게이트를 잠근다.
export const RULES = {
  version: "v1.0-2026-12",
  maxAnnualRate: 0.2, // 대부업법 시행령 최고이자율 연 20%
  lateRateMarkup: 0.03, // 연체이자: 약정금리 + 3%p (최고이자율 이내)
  daysInYear: 365,
  sources: {
    maxRate: "대부업법 제8조, 시행령 제5조",
    deemedInterest: "대부업법 제8조 제2항, 시행령 제5조 제4항 (담보권 설정비용·신용조회비용 제외)",
    lawyerFee: "대법원 2014다24785 (근저당 설정 법무사 보수는 담보권 설정비용)",
    lateRate: "대부업법 시행령 제5조 (연체이자 약정금리+3%p 이내)",
  },
} as const;
