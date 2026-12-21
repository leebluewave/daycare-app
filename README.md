# 충남경찰청어린이집 근태 웹앱

교직원 16명용 출근 체크·휴가/출장 신청·승인·운영일지 웹앱. Next.js + Supabase + Vercel.

## 배포 순서

### 1. Supabase 테이블 만들기
1. Supabase 대시보드에서 프로젝트 `blue wave` 열기
2. 왼쪽 **SQL Editor** → New query
3. `supabase/migration.sql` 파일 내용을 전부 붙여넣고 **Run**
4. Project Settings → API 에서 Project URL과 publishable(anon) key, secret(service_role) key 확인
   (secret key는 채팅·코드에 넣지 말고 Vercel 환경변수에만)

### 2. GitHub에 코드 올리기
이 폴더를 GitHub 저장소로 올린다 (`.env` 파일은 올리지 않음).

### 3. Vercel 배포
1. Vercel → Add New → Project → GitHub 저장소 선택
2. Environment Variables에 아래 5개 입력 (`.env.example` 참고)
   - `NEXT_PUBLIC_SUPABASE_URL` = https://nxljmfubxaetkplrabew.supabase.co
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = publishable/anon key
   - `SUPABASE_SERVICE_ROLE_KEY` = secret/service_role key
   - `AIRKOREA_SERVICE_KEY` = 공공데이터포털 일반 인증키
   - `CRON_SECRET` = 아무도 모르는 긴 문자열
3. Deploy → 나온 링크가 앱 주소

### 4. 첫 사용
1. 앱 링크 열고 가입 → "처음 만드는 관리자라면"에서 이름·직급 넣고 관리자로 시작
2. 관리자 탭에서 직원 16명 등록(근무시작일·연차 생성 개수·그전 사용일수·권한), 최종 결재자 1명 지정
3. 어린이집 설정에 앱 링크를 넣어두면 초대 문구에 자동으로 들어감
4. 직원마다 초대 코드 발급 → 초대 문구 복사해서 전송
5. 선생님은 링크 열고 가입 → 초대 코드 입력 → 연결 완료. 홈 화면에 추가하면 앱처럼 사용

## 기능
- 출근 여부만 체크(시간 없음), 지각, 지난 날짜 수정, 오전/오후 당직
- 연차·오전/오후반차·시간연차·출장·무급·경조·병가·공가·산전산후 신청 팝업, 최종 결재자 1명 승인
- 남은 연차 = 생성 개수 − 그전 사용일수 − 승인된 연차/반차/시간연차
- 월별 출근부 A4 가로, 휴가신청서·출장신청서·근무상황부·운영일지 인쇄/PDF(인쇄 창에서 PDF로 저장)
- 에어코리아 삽교읍 미세먼지 10시/16시 자동 채우기(11:10·17:10 크론 + 운영일지 열 때, 손으로 고친 값 유지)
- 출장여비 내규 자동계산(금액 기준은 관리자 설정에서 변경), 출장지 주소 거리 자동계산
- 도장: 이름 자동 생성 또는 이미지 업로드
- 다크모드여도 흰 종이로 인쇄

## 보안
- 로그인 없이는 데이터 접근 불가, RLS로 본인/권한자만 조회
- 근무시작일·연차 생성·그전 사용일수는 관리자만 수정
- service role 키·에어코리아 키는 서버 환경변수에만 존재
