# ARTMO Server · 기분 문장 → 명화 추천 API

[ARTMO](https://artmo-client.vercel.app)의 API 서버입니다. 사용자가 쓴 기분 한 문장을 받아 **퍼블릭 도메인 명화 한 점과 짧은 해석**을 골라 주고, 로그인·기록·저장·문의·협찬·관리자 기능의 권한을 지킵니다.

- **서비스:** https://artmo-client.vercel.app
- **API:** https://artmo-server-us.onrender.com (`/health`)
- **클라이언트:** [jyc-521/artmo-client](https://github.com/jyc-521/artmo-client)
- **스택:** Node 24 · Express 5 · TypeScript 5.9 · `@supabase/supabase-js` · `@google/genai` · Jest + Supertest · PGlite, Render 배포

## 구조

```mermaid
flowchart LR
  C["클라이언트<br/>(Vercel)"] -->|"Bearer 토큰"| R
  subgraph API["Express API (Render)"]
    direction TB
    R["routes"] --> MW["middleware<br/>optionalAuth · isAuthenticated · requireAdmin"]
    MW --> CT["controllers<br/>입력 검사"] --> SV["services"]
  end
  SV --> DB[("Supabase PostgreSQL<br/>6개 표 · RLS · RPC")]
  SV --> AU["Supabase Auth<br/>토큰 검증"]
  SV --> GM["Gemini API"]
  SC["scripts/collect-artworks.ts"] -->|"Met Open Access API"| DB
```

- `server.ts` → `src/app.ts`의 `createApp()`: CORS 허용 목록, `express.json({ limit: "100kb" })`, `/health`, 라우터, `notFound` → `errorHandler`
- 코드: `src/routes`(auth · users · artworks · recommendations · sponsorships · inquiries) → `src/middleware` → `src/controllers` → `src/services`
- DB: `supabase/schema.sql`(여러 번 실행해도 같은 결과인 표·트리거·RPC·RLS), 운영 DB 변경분은 `supabase/migrations/`

## AI 추천 처리

AI가 아무 작품이나 지어내지 못하도록, **서버가 고른 후보 안에서만** 고르게 합니다.

| 단계 | 하는 일 | 실패하면 |
| --- | --- | --- |
| 1. 입력 검사 | 앞뒤 공백 제거 후 5–100자 | `400` |
| 2. 감정 분석 (Gemini) | 문장은 지시가 아닌 **데이터**로 전달, JSON 스키마로 감정 태그 3–5개 · 표현 충분 여부 · 힌트 | 모호하면 `needsMoreDetail` + 힌트(기록 안 함) |
| 3. 후보 검색 (DB RPC) | 감정 태그가 많이 겹치는 작품 10점. 무거운 제목은 제외 | — |
| 4. 선택·해석 (Gemini) | 후보 ID 중 1점 + 해석 1–2문장 120자 이내 | 15초 넘으면 중단, 500·503은 한 번 재시도 |
| 5. 서버 검증 | 고른 ID가 후보에 있는지, 형식 확인. 해석이 140자를 넘으면 문장 단위로 자름(공유 카드 5줄) | 점수 1위 작품 + 기본 해설 |

- 문장은 글자 그대로가 아니라 **말하는 사람의 상태**(기운·급함·예민함·엄살)로 읽습니다. 예: “배고파 죽겠다” → 허기·지침, “별도 따줄 수 있을 것 같아” → 사랑·설렘·벅참.
- 모델: 추천 `gemini-3.1-flash-lite`, 작품 태깅 `gemini-3.5-flash`. 실패 로그에는 단계·상태 코드만 남기고 문장·키는 남기지 않습니다.
- 시험: `tests/fixtures/emotion-cases.json`(문장 13개 정답 목록), 주입 시험 문장 14개(`.agents/skills/ai-boundary-check`).

## 작품 데이터

| 항목 | 값 |
| --- | --- |
| 작품 수 | 685점 (2026-12-03 기준, 숨김 4점) |
| 출처 | 메트로폴리탄 미술관 Open Access API — 회화 + 일본 판화(우키요에), 퍼블릭 도메인(CC0)만 |
| 감정 태그 | 32개 (경이 · 고독 · 고요 · 광활함 · 그리움 · 기쁨 · 나른함 · 두려움 · 따뜻함 · 몽환 · 벅참 · 부끄러움 · 분노 · 불안 · 사랑 · 설렘 · 슬픔 · 쓸쓸함 · 안도 · 유쾌함 · 자유 · 지루함 · 지침 · 짜증 · 차가움 · 초조 · 평온 · 향수 · 허기 · 혼란 · 후회 · 희망) |
| 균형 | 감정당 최대 100점, 목표 최소 30점 (미달: 허기 21 · 짜증 15 · 부끄러움 7) |
| 수집 방법 | `scripts/collect-artworks.ts`: Gemini가 그림과 작품 정보로 강한 감정부터 태그 → 형식·이미지 주소·퍼블릭 도메인 자동 검증 → 저장. 성인 작품·중복 판화 제외 |

## 보안

**원칙: 화면에서 버튼을 숨기는 건 안내일 뿐, 모든 권한은 서버가 요청마다 다시 확인한다.**

| 위협 | 대응 |
| --- | --- |
| 키 유출 | `SUPABASE_SECRET_KEY`·`GEMINI_API_KEY`·OAuth Client Secret은 Render 환경 변수에만. 응답·로그·테스트에 넣지 않음. `.env*`는 `.gitignore`, AI 도구는 `.claude/settings.json` 훅·`.geminiignore`로 읽기 차단 |
| DB 직접 접근 | 6개 표 모두 RLS. `anon`·`authenticated`의 권한을 모두 회수하고 `service_role`(서버)에만 허용. 함수는 `set search_path=''` |
| 신원 위조 | Bearer 토큰을 `auth.getUser`로 검증하고 활성 프로필을 확인. 요청자 ID·역할은 `req.auth`에서만 읽고 본문·쿼리 값은 무시 |
| 권한 우회 | `isAuthenticated` → `requireAdmin` 순서. 토큰 없음·무효 `401`, 비활성·권한 없음 `403`, 남의 기록 `403`, 마지막 관리자 강등·탈퇴 `409` |
| 다른 사이트의 호출 | `CLIENT_URL` 허용 목록 CORS, 와일드카드 금지, `credentials: false` |
| 프롬프트 주입 | 문장은 데이터로 분리, 결과는 JSON 스키마·후보 ID일 때만 사용 |
| 개인정보 | 기분 문장·비밀번호·토큰 원문은 로그에 남기지 않음. 회원 탈퇴는 **실제 삭제**(Auth 계정 삭제 → 프로필·기록·저장·문의 cascade). 승인된 협찬 작품만 연락처를 비우고 남김 |
| 협찬 승인 | 한 트랜잭션의 멱등 RPC(`approve_artmo_sponsorship`): 두 번 눌러도 작품은 한 번만 추가 |

## API와 권한표

전체 표: [`.agents/skills/server-auth-route-check/references/role-matrix.md`](.agents/skills/server-auth-route-check/references/role-matrix.md). 새 API마다 비로그인·일반 사용자·관리자 세 경우를 `tests/api.test.ts`에 넣습니다.

| 요청 | 비로그인 | 일반 사용자 | 관리자 |
| --- | --- | --- | --- |
| `POST /api/recommendations` 추천 | 허용 (횟수 제한 없음) | 허용 + 기록 저장 | 허용 + 기록 저장 |
| `GET /api/recommendations/:id` · `POST /:id/share` | 허용 | 허용 | 허용 |
| `GET /api/recommendations/me` · `DELETE /api/recommendations/:id` | 401 | 본인 것만 (남의 것 403) | 본인 것만 |
| `GET /api/artworks` · `/popular` · `/tags` · `/:id` | 허용 | 허용 | 허용 |
| `GET /api/artworks/saved` · `POST·DELETE /:id/save` | 401 | 허용 | 허용 |
| `POST·PUT·DELETE /api/artworks` | 401 | 403 | 허용 |
| `POST /api/sponsorships` · `GET /me` | 401 | 허용 | 허용 |
| `GET /api/sponsorships` · `POST /:id/approve` · `PUT /:id` | 401 | 403 | 허용 |
| `POST /api/inquiries` 문의 | 401 | 허용 | 허용 |
| `GET /api/inquiries` · `PUT /:id` 문의 처리 | 401 | 403 | 허용 |
| `GET /api/auth/me` · `GET·PUT /api/users/profile` · `DELETE /api/users/account`(탈퇴) | 401 | 본인만 | 본인만 (마지막 관리자 409) |
| `GET /api/users/all` · `PUT /api/users/:userId/type` | 401 | 403 | 허용 (마지막 관리자 409) |

응답 형식: 작품·추천·협찬·문의 `{ data }`, 사용자 `{ success: true, data }`, 삭제 `204`, 오류 `{ success: false, message, error: { message } }`.

## 테스트

| 검사 | 개수 | 내용 |
| --- | --- | --- |
| `npm test` (Jest + Supertest) | 151 | 권한표 전 경로 × 세 역할, 입력 검사, AI 경계(Gemini는 항상 모의 객체), 소유권, 탈퇴 |
| `npm run test:sql` (PGlite) | 13 | 스키마·RLS·브라우저 역할 거절·마지막 관리자·협찬 승인 멱등·탈퇴 cascade |
| `verify-route-guards.mjs` | 21 | 라우트별 미들웨어 순서·횟수 제한 없음 |
| `verify-ai-boundary.mjs` | 14 | 문장 분리·JSON 스키마·후보 ID 검증·대체 경로 |

```bash
npm run typecheck
npm test
npm run test:sql
npm run build
node .agents/skills/server-auth-route-check/scripts/verify-route-guards.mjs
node .agents/skills/ai-boundary-check/scripts/verify-ai-boundary.mjs
```

## 처음 설정

1. **Supabase 프로젝트 만들기** → SQL Editor에서 `supabase/schema.sql` 실행 → `supabase/seed.sql` 실행(기본 작품 3점)
2. **`.env` 만들기**: `.env.example`을 복사해 `.env`로 저장하고 값을 채운다. `.env`는 GitHub에 올리지 않는다.
   - `SUPABASE_URL`, `SUPABASE_SECRET_KEY`: Supabase › Project Settings › API
   - `GEMINI_API_KEY`: Google AI Studio › Get API key
   - `CLIENT_URL`: 클라이언트 주소(쉼표로 여러 개, 로컬은 기본값 그대로)
   - `AUTH_PROVIDERS`: 켜 둘 소셜 로그인(예: `google,naver`)
3. 설치와 실행

```bash
npm ci
npm run db:check          # 표 6개와 추천 함수 확인
npm run dev               # http://localhost:3000/health → {"status":"ok"}
```

4. **작품 채우기** (Gemini 무료 등급 기준 한두 시간)

```bash
npm run collect:artworks -- --per 5 --dry-run   # 저장 없이 5점씩 시험
npm run collect:artworks -- --museums met       # 메트로폴리탄 수집
```

   GitHub Actions의 “Collect artworks” 워크플로로도 돌릴 수 있다(감정 균형 맞추기·재태깅 모드).

5. **첫 관리자 지정**: 사이트에서 가입한 뒤 Supabase SQL Editor에서
   `update public.profiles set user_type='admin' where email='내 이메일';`

## Render 배포

- New › Web Service › 이 저장소 연결, 지역은 **Gemini가 허용하는 지역**(예: Oregon). 싱가포르에서는 Gemini가 “User location is not supported”로 거절했다.
- Build Command `npm ci --include=dev && npm run build` · Start Command `npm start`
- Environment: `NODE_ENV`, `NODE_VERSION`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY`, `CLIENT_URL`, `AUTH_PROVIDERS`
- 배포 후 `https://<서비스>.onrender.com/health` 확인. 무료 플랜은 15분 동안 요청이 없으면 잠들어 첫 요청이 50초쯤 걸린다.
