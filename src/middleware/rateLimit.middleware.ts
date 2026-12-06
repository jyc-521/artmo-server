import type { RequestHandler } from "express";
import HttpError from "../utils/httpError";

// 추천 하루 횟수 제한: 비로그인은 IP당, 로그인은 사용자당. 한국 시간 자정에 초기화.
// 메모리 저장이므로 서버가 재시작되면 초기화된다(단일 인스턴스 Render 무료 플랜 기준).
const counts = new Map<string, number>();
let currentDay = "";

export function kstDay(now = new Date()): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function limits() {
  return {
    anon: Number(process.env.DAILY_LIMIT_ANON) || 3,
    user: Number(process.env.DAILY_LIMIT_USER) || 10,
  };
}

// 비로그인 사용자를 구분할 IP. Render는 Cloudflare를 거쳐 들어와서 req.ip(trust proxy 1)가
// 여러 사용자가 함께 쓰는 중간 서버 주소가 될 수 있다(2026-12-06: 처음 들어온 사람이 바로 429).
// Cloudflare가 덮어쓰는 CF-Connecting-IP → True-Client-IP → X-Forwarded-For 맨 앞 → req.ip 순으로 쓴다.
// 헤더를 꾸며 횟수를 피할 수는 있지만, 이 제한은 남용 완화용이라 그 정도는 감수한다.
const IP_LIKE = /^[0-9a-fA-F:.]{3,45}$/;
function header(req: Parameters<RequestHandler>[0], name: string): string | undefined {
  const v = req.headers[name];
  const first = (Array.isArray(v) ? v[0] : v)?.split(",")[0]?.trim();
  return first && IP_LIKE.test(first) ? first : undefined;
}
export function clientIp(req: Parameters<RequestHandler>[0]): { ip: string; from: string } {
  const cf = header(req, "cf-connecting-ip");
  if (cf) return { ip: cf, from: "cf" };
  const tc = header(req, "true-client-ip");
  if (tc) return { ip: tc, from: "true-client-ip" };
  const xff = header(req, "x-forwarded-for");
  if (xff) return { ip: xff, from: "xff" };
  return { ip: req.ip ?? "unknown", from: "req.ip" };
}

export function resetDailyLimits(): void {
  counts.clear();
  currentDay = "";
}

export const dailyLimit: RequestHandler = (req, res, next) => {
  const day = kstDay();
  if (day !== currentDay) {
    counts.clear();
    currentDay = day;
  }
  const who = req.auth ? null : clientIp(req);
  const key = req.auth ? `user:${req.auth.id}` : `ip:${who!.ip}`;
  const max = req.auth ? limits().user : limits().anon;
  const used = counts.get(key) ?? 0;
  if (used >= max) {
    // IP 값은 남기지 않고, 어느 헤더로 구분했는지만 남긴다(원인 확인용).
    if (who) console.warn(`[limit] 비로그인 하루 한도 도달 (구분: ${who.from})`);
    return next(new HttpError(429, `오늘 추천 횟수(${max}회)를 모두 사용했어요. 내일 다시 시도해 주세요.`));
  }
  counts.set(key, used + 1);
  res.setHeader("X-Daily-Remaining", String(max - used - 1));
  next();
};
