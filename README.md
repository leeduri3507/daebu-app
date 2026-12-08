# 대부 채권 관리 웹앱 (베타)

설계 문서: 부동산 담보대출 대부업 사업·시스템 설계 (서비스 베타 운영 설계 섹션)

## 구조
- packages/engine — 이자·최고금리(20%)·간주이자·사후 조정 계산 엔진. 금액 계산은 전부 여기서만 한다(LLM은 호출만).
- apps/web — Next.js PWA (예정)
- supabase/ — DB 스키마·행 단위 보안 (예정)

## 엔진 테스트
cd packages/engine && npm install && npx vitest run
