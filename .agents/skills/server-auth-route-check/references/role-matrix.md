# ARTMO Role & Endpoint Matrix

Source of truth: `docs/PRD.md` section 5-3. Update both together.

| Method & Path | Guard | Anonymous | User | Admin | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET /health` | none | `200` | `200` | `200` | `{ status: "ok" }` |
| `GET /api/auth/providers` | none | `200` | `200` | `200` | `Cache-Control: no-store` |
| `GET /api/auth/me` | isAuthenticated | `401` | `200` | `200` | `{ success: true, data }` |
| `GET /api/users/profile` | isAuthenticated | `401` | `200` | `200` | own profile |
| `PUT /api/users/profile` | isAuthenticated | `401` | `200` | `200` | `name`, `avatar` only |
| `DELETE /api/users/account` | isAuthenticated | `401` | `204` | `204` | 회원 탈퇴(진짜 삭제, 본인만). `409` on `LAST_ADMIN` |
| `GET /api/users/all` | isAuthenticated → requireAdmin | `401` | `403` | `200` | |
| `PUT /api/users/:userId/type` | isAuthenticated → requireAdmin | `401` | `403` | `200` | `409` on `LAST_ADMIN` |
| `POST /api/recommendations` | optionalAuth (no daily limit since 2026-12-06) | `201` | `201` | `201` | `400` bad sentence; `200 { data: { needsMoreDetail, hint } }` when vague |
| `GET /api/recommendations/:id` | optionalAuth | `200` | `200` | `200` | input sentence only to owner or via share link |
| `GET /api/recommendations/me` | isAuthenticated | `401` | `200` own | `200` own | |
| `DELETE /api/recommendations/:id` | isAuthenticated | `401` | `204` own | `204` own | 다른 사람 기록 `403`, 없으면 `404` |
| `POST /api/recommendations/:id/share` | none | `204` | `204` | `204` | increments `shared_count` |
| `GET /api/artworks` · `/popular` · `/tags` · `/:id` | none | `200` | `200` | `200` | visible artworks only; `/tags` = allowed emotion tags |
| `GET /api/artworks/:id/image` | none | `200` | `200` | `200` | share-card image proxy; host allowlist (Met, AIC, Supabase), redirects (≤3) only within allowlist, image/* ≤8MB; `404` outside allowlist, `502` upstream failure |
| `GET /api/artworks/saved` | isAuthenticated | `401` | `200` own | `200` own | saved artworks of `req.auth` |
| `POST /api/artworks` | isAuthenticated → requireAdmin | `401` | `403` | `201` | |
| `PUT /api/artworks/:id` | isAuthenticated → requireAdmin | `401` | `403` | `200` | |
| `DELETE /api/artworks/:id` | isAuthenticated → requireAdmin | `401` | `403` | `204` | |
| `POST /api/artworks/:id/save` | isAuthenticated | `401` | `201` | `201` | once per user |
| `DELETE /api/artworks/:id/save` | isAuthenticated | `401` | `204` | `204` | |
| `POST /api/sponsorships` | isAuthenticated | `401` | `201` | `201` | `400` without `license_agreed` |
| `GET /api/sponsorships/me` | isAuthenticated | `401` | `200` own | `200` own | |
| `GET /api/sponsorships` | isAuthenticated → requireAdmin | `401` | `403` | `200` | optional `status` filter |
| `POST /api/sponsorships/:id/approve` | isAuthenticated → requireAdmin | `401` | `403` | `200` | idempotent RPC |
| `PUT /api/sponsorships/:id` | isAuthenticated → requireAdmin | `401` | `403` | `200` | reject |
| `POST /api/inquiries` | isAuthenticated | `401` | `201` | `201` | `message` 1–1000자, 작성자는 `req.auth` |
| `GET /api/inquiries` | isAuthenticated → requireAdmin | `401` | `403` | `200` | 최근 200건, 작성자 이름·이메일 포함 |
| `PUT /api/inquiries/:id` | isAuthenticated → requireAdmin | `401` | `403` | `200` | `status`: `open`·`done` |

Middleware contract: invalid token `401` (also under `optionalAuth`), missing or inactive profile `403`, Auth outage `503`. `notFound` then `errorHandler` are mounted last.
