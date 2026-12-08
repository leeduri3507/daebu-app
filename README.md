# 대부 채권 관리 웹앱 (베타)

설계 문서: 부동산 담보대출 대부업 사업·시스템 설계 (서비스 베타 운영 설계 섹션)

## 구조
- packages/engine — 이자·최고금리(20%)·간주이자·사후 조정 계산 엔진. 금액 계산은 전부 여기서만 한다.
- supabase/migrations — DB 스키마(온톨로지 v1.1, 16개 테이블)와 고객사별 행 단위 보안
- supabase/tests — 실제 Postgres(PGlite)로 데이터 분리·규제 게이트를 검증
- apps/web — Next.js PWA (예정)

## 테스트
cd packages/engine && npm install && npm test
cd supabase/tests && npm install && npm test
