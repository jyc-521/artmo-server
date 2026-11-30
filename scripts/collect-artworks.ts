// 작품 수집: 메트로폴리탄·시카고 미술관에서 이미지가 있는 퍼블릭 도메인 회화를 모아
// Gemini로 감정 태그·해설을 만들고, 자동 검증을 통과한 작품만 artworks에 저장한다.
//
//   npm run collect:artworks                 # 미술관별 250점, 총 500점 목표
//   npm run collect:artworks -- --per 20     # 미술관별 20점만
//   npm run collect:artworks -- --dry-run    # 저장하지 않고 결과만 출력
//   npm run collect:artworks -- --museums met --per 500   # 메트로폴리탄만 500점
//
// 실제 Supabase·Gemini·미술관 API를 부르므로 .env가 준비된 경우에만 실행한다.
import "dotenv/config";
import { getSupabase } from "../src/config/supabase";
import { tagArtwork, type ArtworkMeta } from "../src/services/ai.service";
import { taggingModel } from "../src/config/gemini";

const args = process.argv.slice(2);
const PER_MUSEUM = Number(args[args.indexOf("--per") + 1]) || 250;
const DRY_RUN = args.includes("--dry-run");
// 시카고 미술관 이미지 서버는 GitHub Actions 같은 데이터센터 IP를 403으로 막는다. 그런 환경에서는 --museums met로 돌린다.
// 감정 편향을 막는 수집 모드.
//   --focus balance : (기본 권장) DB의 감정별 작품 수를 보고, 적은 감정의 주제어부터 찾고,
//                     지금 평균보다 적은 감정이 하나라도 붙은 작품만 저장한다. 저장할 때마다 다시 계산한다.
//   --focus rare    : 분노·초조·자유·기쁨·희망만 보충(2026-11-24 1차 보충용)
const FOCUS = args.includes("--focus") ? args[args.indexOf("--focus") + 1] : "";
const FOCUS_RARE = FOCUS === "rare";
const FOCUS_BALANCE = FOCUS === "balance";
const TERMS_BY_TAG: Record<string, string[]> = {
  고독: ["solitary figure", "hermit", "lonely"], 쓸쓸함: ["autumn", "ruins", "winter evening"],
  그리움: ["letter", "farewell", "waiting"], 슬픔: ["mourning", "lamentation", "grief"],
  불안: ["storm at sea", "night", "eruption"], 초조: ["fire", "escape", "card players", "sudden shower", "evening shower"],
  혼란: ["battle", "crowd", "chaos"], 분노: ["fight", "revenge", "fury", "wrath", "actor as", "warrior", "battle", "brawl", "cain and abel", "rape of", "abduction"],
  지침: ["laborers", "harvest", "rest"], 나른함: ["siesta", "sleeping", "afternoon"],
  평온: ["pastoral", "landscape", "river"], 고요: ["still life", "interior", "moonlight"],
  따뜻함: ["family", "mother and child", "hearth"], 기쁨: ["dance", "festival", "celebration", "feast"],
  설렘: ["courtship", "garden party", "young woman"], 사랑: ["lovers", "kiss", "venus"],
  희망: ["sunrise", "rainbow", "spring", "dawn"], 벅참: ["triumph", "mountains", "waterfall"],
  자유: ["sailing", "horse race", "birds", "open sea", "great wave", "kite"], 경이: ["sublime", "glacier", "angels"],
  광활함: ["plains", "panorama", "desert", "mount fuji", "thirty-six views"], 향수: ["village", "childhood", "homestead"],
  차가움: ["winter", "snow", "ice"], 몽환: ["dream", "mythology", "nymphs"],
  허기: ["harvesters", "noonday", "beggar", "peasant family", "soup", "eating", "bread", "weary", "pilgrims", "poor", "meal"], 지루함: ["idle", "waiting", "boredom"],
  짜증: ["quarrel", "brawl", "tavern fight", "toothache", "operation", "smokers", "cardsharps", "drunken", "dispute"], 두려움: ["monster", "hell", "terror", "ghost", "demon", "skeleton spectre"],
  유쾌함: ["merry company", "jester", "tavern", "laughing", "cats", "comic", "festival"], 부끄러움: ["susanna", "bathsheba", "expulsion", "adam and eve", "nymph surprised", "bather", "modesty", "christ and the adulteress", "denial"],
  후회: ["prodigal son", "penitent", "repentance", "magdalen", "denial of saint peter", "remorse", "farewell"], 안도: ["return", "rescue", "homecoming"],
};
const RARE_TAGS = ["분노", "초조", "자유", "기쁨", "희망"];
const tagCounts = new Map<string, number>(Object.keys(TERMS_BY_TAG).map((t) => [t, 0]));
// 저장할 가치가 있는 감정: rare는 고정, balance는 지금 평균보다 적은 감정
// 저장할 가치가 있는 감정: rare는 고정, balance는 지금 가장 적은 감정 6개
// (평균 기준은 중간 감정까지 받아 줘서 고요·평온이 함께 계속 늘었다. 2026-11-25 실행 결과)
const BALANCE_LOWEST = 6;
// 감정 하나당 작품 수 상한(사용자 결정 2026-11-28). 새 작품에서 이미 상한에 닿은 감정 태그는 빼고 저장하고,
// 남는 감정이 없으면 저장하지 않는다. --cap N 으로 바꿀 수 있다.
const TAG_CAP = args.includes("--cap") ? Number(args[args.indexOf("--cap") + 1]) : 100;
function lowestTags(): string[] {
  return [...tagCounts].sort((x, y) => x[1] - y[1]).map(([t]) => t);
}
// 감정 하나당 최소 목표(사용자 결정 2026-11-30: 우선 30개씩). 목표 미달 감정이 있으면 그 감정들만 받는다.
const TAG_FLOOR = args.includes("--floor") ? Number(args[args.indexOf("--floor") + 1]) : 30;
function wantedTags(): Set<string> {
  if (FOCUS_RARE) return new Set(RARE_TAGS);
  if (!FOCUS_BALANCE) return new Set();
  const below = [...tagCounts].filter(([, n]) => n < TAG_FLOOR).map(([t]) => t);
  return new Set(below.length ? below : lowestTags().slice(0, BALANCE_LOWEST));
}
// 다음 검색 주제어: 지금 가장 적은 감정의 아직 안 쓴 주제어 (저장할 때마다 순위가 바뀌므로 매번 다시 고른다)
const usedTerms = new Set<string>();
function nextTerm(): string | undefined {
  const tags = FOCUS_RARE ? RARE_TAGS : lowestTags();
  for (const t of tags) for (const term of TERMS_BY_TAG[t] ?? []) if (!usedTerms.has(term)) return term;
  return undefined;
}

async function loadTagCounts(): Promise<void> {
  for (let from = 0; ; from += 1000) {
    const { data, error } = await getSupabase().from("artworks").select("emotion_tags").range(from, from + 999);
    if (error) throw new Error(`감정 분포 조회 실패: ${error.code ?? ""}`);
    for (const r of data as { emotion_tags: string[] }[]) for (const t of r.emotion_tags ?? []) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    if (data.length < 1000) break;
  }
}
const MUSEUMS = new Set((args.includes("--museums") ? args[args.indexOf("--museums") + 1] : "met,aic").split(",").map((v) => v.trim()));
const USER_AGENT = "ARTMO student project (Ajou University web service course)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Found {
  source: "met" | "aic";
  sourceId: string;
  meta: ArtworkMeta;
  imageUrl: string;
  sourceUrl: string;
  isPublicDomain: boolean;
}

// 네트워크가 잠깐 끊기거나 429·5xx가 오면 잠시 쉬었다가 최대 3번 다시 시도한다.
async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  let last: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(20_000),
        headers: { "User-Agent": USER_AGENT, "AIC-User-Agent": USER_AGENT, ...(init?.headers ?? {}) },
      });
      if (res.ok) return (await res.json()) as T;
      last = new Error(`HTTP ${res.status} ${new URL(url).hostname}`);
      // 403·429는 요청이 많다고 잠시 막은 경우가 많아 길게 쉬고, 그 밖의 4xx는 바로 포기한다.
      if (res.status === 403 || res.status === 429) { await sleep(30_000 * attempt); continue; }
      if (res.status < 500) break;
    } catch (e) {
      last = e;
    }
    await sleep(2000 * attempt);
  }
  throw last instanceof Error ? last : new Error(String(last));
}

// Gemini 오류를 짧은 이유로 바꾼다. 상태 코드와 앞부분만 남기고 키 같은 값은 담기지 않는다.
function geminiReason(e: unknown): string {
  const err = e as { status?: unknown; name?: unknown; message?: unknown };
  if (err?.name === "TimeoutError" || err?.name === "AbortError") return "시간 초과";
  const status = typeof err?.status === "number" ? String(err.status) : "";
  const msg = typeof err?.message === "string" ? err.message.replace(/AIza[\w-]+/g, "[key]").slice(0, 80) : String(e).slice(0, 80);
  return status ? `${status} ${msg}` : msg;
}

// 건너뛴 이유를 세어 마지막에 보여 준다(원인 파악용).
const reasons = new Map<string, number>();
const skip = (why: string) => reasons.set(why, (reasons.get(why) ?? 0) + 1);

const MET = "https://collectionapi.metmuseum.org/public/collection";
// 2026-11-30 사용자 결정: 일본 판화(우키요에)도 받는다(Met 아시아 미술 부서 6). --no-prints 로 끌 수 있다.
const JAPANESE_PRINTS = !args.includes("--no-prints");
// 판화 중 춘화 등 성적인 작품은 받지 않는다(제목·Met 태그로 거름).
const ADULT_TITLE = /shunga|erotic|pillow|makura|spring picture|lovers in|bath(ing)? house|nude/i;
const ADULT_TAG = /nude|erotic|sex|lovers|kiss/i;

// 메트로폴리탄 작품 ID 순서: 유럽 회화(11)·미국관(1)·근현대(21)의 대표작 먼저, 그다음 부서 전체 목록.
// v1/search는 2026-10-01에 종료되어 v1.1/search(offset·limit 페이지)와 v1/objects를 쓴다.
async function* metIds(): AsyncGenerator<number> {
  if (FOCUS_RARE || FOCUS_BALANCE) {
    for (let term = nextTerm(); term; term = nextTerm()) {
      usedTerms.add(term);
      console.log(`주제어 "${term}" 검색`);
      for (const dept of JAPANESE_PRINTS ? [11, 1, 21, 6] : [11, 1, 21]) {
        for (let offset = 0; offset < 300; offset += 100) {
          const { objectIDs } = await getJson<{ objectIDs: number[] | null }>(
            `${MET}/v1.1/search?q=${encodeURIComponent(term)}&departmentId=${dept}&hasImages=true&limit=100&offset=${offset}`,
          );
          if (!objectIDs?.length) break;
          yield* objectIDs;
        }
      }
    }
    return;
  }
  for (const dept of [11, 1, 21]) {
    for (let offset = 0; offset < 1000; offset += 100) {
      const { objectIDs } = await getJson<{ objectIDs: number[] | null }>(
        `${MET}/v1.1/search?q=painting&departmentId=${dept}&hasImages=true&isHighlight=true&limit=100&offset=${offset}`,
      );
      if (!objectIDs?.length) break;
      yield* objectIDs;
    }
  }
  for (const dept of [11, 1]) {
    const { objectIDs } = await getJson<{ objectIDs: number[] | null }>(`${MET}/v1/objects?departmentIds=${dept}`);
    yield* objectIDs ?? [];
  }
}

const existingTitles = new Set<string>();
async function loadExistingTitles(): Promise<void> {
  for (let from = 0; ; from += 1000) {
    const { data, error } = await getSupabase().from("artworks").select("title, artist").range(from, from + 999);
    if (error) throw new Error(`작품 제목 조회 실패: ${error.code ?? ""}`);
    for (const r of data as { title: string; artist: string }[]) existingTitles.add(`${r.title.trim().toLowerCase()}|${r.artist.trim().toLowerCase()}`);
    if (data.length < 1000) break;
  }
}

async function* metPaintings(existing: Set<string>): AsyncGenerator<Found> {
  const seen = new Set<number>();
  for await (const id of metIds()) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (existing.has(`met:${id}`)) continue; // 이미 저장한 작품은 상세 조회도 하지 않는다(다시 실행할 때 요청 수 절약)
    await sleep(300); // 공식 권장 초당 80회보다 훨씬 느리게
    const o = await getJson<Record<string, unknown>>(`${MET}/v1/objects/${id}`).catch(() => null);
    if (!o || o.isPublicDomain !== true || !o.primaryImageSmall) continue;
    const isPainting = o.classification === "Paintings";
    const isJapanesePrint = JAPANESE_PRINTS && o.department === "Asian Art" && o.culture === "Japan" && o.classification === "Prints";
    if (!isPainting && !isJapanesePrint) continue;
    const tagTerms = Array.isArray(o.tags) ? (o.tags as { term?: string }[]).map((t) => t.term ?? "").join(" ") : "";
    if (ADULT_TITLE.test(String(o.title)) || ADULT_TAG.test(tagTerms)) { skip("성인 주제 작품"); continue; }
    // 메이지 시대(1868~) 이후 일본 판화는 전쟁 선전화·외국인 희화화가 섞여 있어 받지 않는다(한국 사용자 서비스).
    if (isJapanesePrint && Number(o.objectBeginDate) >= 1868) { skip("메이지 이후 일본 판화"); continue; }
    // 같은 판화의 다른 인쇄본(제목·작가 같음)은 하나만
    // (회화는 제목·작가가 같아도 다른 그림일 수 있어 판화에만 적용)
    if (isJapanesePrint && /foreigner|barbarian|westerner/i.test(String(o.title))) { skip("외국인 희화화 판화"); continue; }
    const dupKey = `${String(o.title).trim().toLowerCase()}|${String(o.artistDisplayName ?? "").trim().toLowerCase()}`;
    if (isJapanesePrint && existingTitles.has(dupKey)) { skip("같은 작품의 다른 인쇄본"); continue; }
    if (isJapanesePrint) existingTitles.add(dupKey);
    yield {
      source: "met",
      sourceId: String(id),
      meta: { title: String(o.title), artist: String(o.artistDisplayName || "작자 미상"), year: String(o.objectDate ?? ""), medium: String(o.medium ?? "") },
      imageUrl: String(o.primaryImageSmall),
      sourceUrl: String(o.objectURL ?? ""),
      isPublicDomain: true,
    };
  }
}

// 시카고: 퍼블릭 도메인 회화, 대표작(is_boosted) 먼저
async function* aicPaintings(): AsyncGenerator<Found> {
  for (const boosted of [true, false]) {
    for (let page = 1; page <= 20; page++) {
      // artwork_type_title은 분석되는 텍스트 필드라 term("Painting")은 대소문자가 안 맞아 0건이 된다. match로 찾는다.
      const filter: unknown[] = [{ term: { is_public_domain: true } }, { exists: { field: "image_id" } }];
      if (boosted) filter.push({ term: { is_boosted: true } });
      const body = {
        query: { bool: { must: [{ match: { artwork_type_title: "Painting" } }], filter } },
        fields: ["id", "title", "artist_title", "date_display", "medium_display", "image_id", "is_public_domain"],
        limit: 50,
        page,
      };
      const res = await getJson<{ data: Record<string, unknown>[] }>("https://api.artic.edu/api/v1/artworks/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (page === 1) console.log(`시카고 검색(대표작=${boosted}): ${res.data.length}건부터 시작`);
      if (!res.data.length) break;
      for (const a of res.data) {
        if (a.is_public_domain !== true || !a.image_id) continue;
        yield {
          source: "aic",
          sourceId: String(a.id),
          meta: { title: String(a.title), artist: String(a.artist_title || "작자 미상"), year: String(a.date_display ?? ""), medium: String(a.medium_display ?? "") },
          imageUrl: `https://www.artic.edu/iiif/2/${a.image_id}/full/843,/0/default.jpg`,
          sourceUrl: `https://www.artic.edu/artworks/${a.id}`,
          isPublicDomain: true,
        };
      }
      await sleep(500);
    }
  }
}

// 자동 검증 1: 이미지 주소가 실제로 열리는 https 이미지인지
async function fetchImage(url: string): Promise<{ mimeType: string; data: string } | null> {
  if (!url.startsWith("https://")) { skip("이미지: https 아님"); return null; }
  try {
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(20_000) });
    if (res.status !== 200) { skip(`이미지: HTTP ${res.status} ${new URL(url).hostname}`); return null; }
    const mimeType = res.headers.get("content-type")?.split(";")[0] ?? "";
    if (!mimeType.startsWith("image/")) { skip(`이미지: 형식 ${mimeType || "없음"}`); return null; }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1000 || buf.length > 8_000_000) { skip("이미지: 크기 범위 밖"); return null; }
    return { mimeType, data: buf.toString("base64") };
  } catch {
    skip(`이미지: 네트워크 실패 ${new URL(url).hostname}`);
    return null;
  }
}

async function existingKeys(): Promise<Set<string>> {
  const keys = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await getSupabase().from("artworks").select("source, source_id").range(from, from + 999);
    if (error) throw new Error(`기존 작품 조회 실패: ${error.code ?? ""}`);
    for (const r of data) keys.add(`${r.source}:${r.source_id}`);
    if (data.length < 1000) break;
  }
  return keys;
}

// Gemini 태깅 + 429(한도)·500·503(혼잡)은 20초·40초·60초 쉬며 최대 3번 다시 시도
async function tagWithRetry(name: string, meta: ArtworkMeta, image: { mimeType: string; data: string }) {
  let failure = "";
  const onError = (e: unknown) => { failure = geminiReason(e); };
  let tagged = await tagArtwork(meta, image, onError);
  for (let retry = 1; !tagged && retry <= 3 && /^(429|500|503)\b/.test(failure); retry++) {
    console.warn(`${name}: Gemini ${failure.slice(0, 3)} → ${20 * retry}초 뒤 다시 시도`);
    await sleep(20_000 * retry);
    failure = "";
    tagged = await tagArtwork(meta, image, onError);
  }
  // 그래도 혼잡(503·500)이면 다른 모델로 한 번 더. 모델마다 혼잡도와 한도가 따로다.
  const fallback = process.env.GEMINI_MODEL_TAGGING_FALLBACK?.trim() || "gemini-3.5-flash";
  if (!tagged && /^(500|503)\b/.test(failure) && fallback !== taggingModel()) {
    console.warn(`${name}: 혼잡이 계속되어 ${fallback}로 시도`);
    failure = "";
    tagged = await tagArtwork(meta, image, onError, fallback);
  }
  return { tagged, failure };
}

// --retag: 예전 태깅 지시(고요·평온 쏠림)로 붙은 기존 작품의 태그·해설을 새 지시로 다시 붙인다.
// RETAG_BEFORE보다 updated_at이 이른 미술관 작품만 대상이라, 중간에 멈춰도 다시 실행하면 남은 것부터 이어서 한다.
const RETAG = args.includes("--retag");
const RETAG_BEFORE = "2026-11-26T16:30:00+09:00"; // 감정 8개 추가·태깅 지시 개선을 올린 시각 (이전 태그는 모두 다시)
async function retag(): Promise<number> {
  let done = 0;
  let failStreak = 0;
  const before: Record<string, number> = {};
  const after: Record<string, number> = {};
  let lastId = 0; // 이번 실행에서 실패한 작품을 다시 고르지 않도록 id 순서로만 앞으로 간다
  for (;;) {
    if (done >= PER_MUSEUM) break;
    const { data, error } = await getSupabase().from("artworks")
      .select("id, title, artist, year, medium, image_url, emotion_tags")
      .in("source", ["met", "aic"]).lt("updated_at", RETAG_BEFORE).gt("id", lastId).order("id").limit(50);
    if (error) throw new Error(`재태깅 대상 조회 실패: ${error.code ?? ""}`);
    const rows = (data ?? []) as { id: number; title: string; artist: string; year: string; medium: string; image_url: string; emotion_tags: string[] }[];
    if (!rows.length) { console.log("재태깅: 남은 작품 없음"); break; }
    for (const r of rows) {
      if (done >= PER_MUSEUM) break;
      lastId = r.id;
      const image = await fetchImage(r.image_url);
      if (!image) { skip("재태깅: 이미지 실패"); continue; } // 이미지가 안 열리면 기존 태그 유지
      const { tagged, failure } = await tagWithRetry("재태깅", { title: r.title, artist: r.artist, year: r.year, medium: r.medium }, image);
      if (!tagged) {
        skip(`Gemini: ${failure || "알 수 없음"}`);
        if (++failStreak >= 10) { console.warn(`재태깅: 10번 연속 실패로 중단. 마지막 이유: ${failure || "알 수 없음"}. 다시 실행하면 이어서 합니다.`); return done; }
        continue;
      }
      failStreak = 0;
      for (const t of r.emotion_tags ?? []) before[t] = (before[t] ?? 0) + 1;
      for (const t of tagged.emotionTags) after[t] = (after[t] ?? 0) + 1;
      if (DRY_RUN) {
        console.log(`[dry-run] ${r.id} ${r.title}: ${(r.emotion_tags ?? []).join(",")} → ${tagged.emotionTags.join(",")}`);
      } else {
        const { error: upErr } = await getSupabase().from("artworks").update({ emotion_tags: tagged.emotionTags, description: tagged.description }).eq("id", r.id);
        if (upErr) { console.warn(`재태깅 저장 실패 ${r.id}: ${upErr.code ?? ""}`); continue; }
      }
      done++;
      if (done % 25 === 0) console.log(`재태깅: ${done}/${PER_MUSEUM}`);
      await sleep(4000);
    }
    if (DRY_RUN) break; // dry-run은 한 묶음만 보여 준다
  }
  const fmt = (o: Record<string, number>) => Object.entries(o).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(", ");
  console.log(`재태깅 전 태그: ${fmt(before)}`);
  console.log(`재태깅 후 태그: ${fmt(after)}`);
  return done;
}

// --trim: 감정 하나당 TAG_CAP개를 넘은 감정을 줄인다(Gemini 안 씀). 그림은 지우지 않고,
// 그 감정이 가장 약하게(뒤 순위로) 붙은 그림부터 태그만 뗀다. 태그는 강한 순서로 저장돼 있다.
// 1차: 떼고 나서도 감정이 2개 이상 남는 그림만, 2차: 1개 이상 남는 그림까지.
const TRIM = args.includes("--trim");
async function trimOverCap(): Promise<number> {
  const rows: { id: number; emotion_tags: string[] }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await getSupabase().from("artworks").select("id, emotion_tags").order("id").range(from, from + 999);
    if (error) throw new Error(`작품 조회 실패: ${error.code ?? ""}`);
    rows.push(...(data as { id: number; emotion_tags: string[] }[]));
    if (data.length < 1000) break;
  }
  const count = new Map<string, number>();
  for (const r of rows) for (const t of r.emotion_tags ?? []) count.set(t, (count.get(t) ?? 0) + 1);
  const before = Object.fromEntries([...count].filter(([, n]) => n > TAG_CAP));
  const changed = new Map<number, string[]>();
  const tagsOf = (r: { id: number; emotion_tags: string[] }) => changed.get(r.id) ?? r.emotion_tags ?? [];
  for (const minLeft of [2, 1]) {
    for (const [tag] of [...count].filter(([, n]) => n > TAG_CAP).sort((x, y) => y[1] - x[1])) {
      // 그 감정이 뒤 순위에 있는 그림부터
      const holders = rows.filter((r) => tagsOf(r).includes(tag)).sort((a, b) => tagsOf(b).indexOf(tag) - tagsOf(a).indexOf(tag));
      for (const r of holders) {
        if ((count.get(tag) ?? 0) <= TAG_CAP) break;
        const tags = tagsOf(r);
        if (tags.length - 1 < minLeft) continue;
        changed.set(r.id, tags.filter((t) => t !== tag));
        count.set(tag, (count.get(tag) ?? 0) - 1);
      }
    }
  }
  const after = Object.fromEntries(Object.keys(before).map((t) => [t, count.get(t) ?? 0]));
  console.log(`상한 ${TAG_CAP} 넘은 감정(전): ${JSON.stringify(before)}`);
  console.log(`정리 후: ${JSON.stringify(after)}  · 태그가 바뀌는 그림 ${changed.size}점`);
  if (!DRY_RUN) {
    let n = 0;
    for (const [id, tags] of changed) {
      const { error } = await getSupabase().from("artworks").update({ emotion_tags: tags }).eq("id", id);
      if (error) console.warn(`정리 실패 ${id}: ${error.code ?? ""}`); else n++;
    }
    console.log(`저장: ${n}점`);
  }
  return changed.size;
}

// --cleanup: 이미 저장된 작품 중 메이지(1868~) 이후 일본 판화와 같은 작품의 중복 인쇄본을 숨긴다(is_visible=false, 지우지 않음).
const CLEANUP = args.includes("--cleanup");
async function cleanup(): Promise<number> {
  const rows: { id: number; title: string; artist: string; year: string; medium: string }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await getSupabase().from("artworks").select("id, title, artist, year, medium").eq("is_visible", true).order("id").range(from, from + 999);
    if (error) throw new Error(`작품 조회 실패: ${error.code ?? ""}`);
    rows.push(...(data as typeof rows));
    if (data.length < 1000) break;
  }
  const hide = new Map<number, string>();
  const seen = new Set<string>();
  for (const r of rows) {
    const isPrint = /woodblock/i.test(r.medium ?? "");
    const year = Number(/\d{4}/.exec(r.year ?? "")?.[0] ?? 0);
    if (!isPrint) continue; // 회화는 제목·작가가 같아도 다른 그림일 수 있다
    if (year >= 1868) { hide.set(r.id, `메이지 이후 판화 (${r.year})`); continue; }
    if (/foreigner|barbarian|westerner/i.test(r.title)) { hide.set(r.id, "외국인 희화화"); continue; }
    const key = `${r.title.trim().toLowerCase()}|${r.artist.trim().toLowerCase()}`;
    if (seen.has(key)) hide.set(r.id, "중복 인쇄본");
    seen.add(key);
  }
  for (const [id, why] of hide) {
    const r = rows.find((x) => x.id === id)!;
    console.log(`${DRY_RUN ? "[dry-run] " : ""}숨김 ${id} ${r.title.slice(0, 60)} — ${why}`);
    if (!DRY_RUN) {
      const { error } = await getSupabase().from("artworks").update({ is_visible: false }).eq("id", id);
      if (error) console.warn(`숨김 실패 ${id}: ${error.code ?? ""}`);
    }
  }
  return hide.size;
}

async function collect(name: string, source: AsyncGenerator<Found>, existing: Set<string>) {
  let saved = 0;
  let skipped = 0;
  let tagFailStreak = 0;
  try {
    for await (const art of source) {
      if (saved >= PER_MUSEUM) break;
      const key = `${art.source}:${art.sourceId}`;
      if (existing.has(key)) { skipped++; continue; } // 이미 저장된 작품은 건너뛴다
      if (!art.isPublicDomain) { skipped++; continue; } // 자동 검증 2: 퍼블릭 도메인
      const image = await fetchImage(art.imageUrl);
      if (!image) { skipped++; continue; }
      // 자동 검증 3: JSON 형식·허용 태그·해설 안전성
      const { tagged, failure } = await tagWithRetry(name, art.meta, image);
      if (!tagged) {
        skip(`Gemini: ${failure || "알 수 없음"}`);
        skipped++;
        // 연속 실패는 대개 Gemini 무료 등급 하루 한도 초과다. 계속 돌면 미술관 API만 낭비하므로 멈춘다. 다음 날 다시 실행하면 이어서 모은다.
        if (++tagFailStreak >= 10) { console.warn(`${name}: Gemini 태깅이 10번 연속 실패해 중단합니다. 마지막 이유: ${failure || "알 수 없음"}. 429면 하루 한도라 내일, 503이면 Gemini 혼잡이라 잠시 뒤 다시 실행하세요.`); break; }
        continue;
      }
      tagFailStreak = 0;
      const want = wantedTags();
      if (want.size && !tagged.emotionTags.some((t) => want.has(t))) { skip("이미 많은 감정만 나옴"); skipped++; continue; }
      const kept = tagged.emotionTags.filter((t) => (tagCounts.get(t) ?? 0) < TAG_CAP);
      if (!kept.length) { skip(`모든 감정이 ${TAG_CAP}개 상한`); skipped++; continue; }
      const row = {
        source: art.source, source_id: art.sourceId, title: art.meta.title.slice(0, 300), artist: art.meta.artist.slice(0, 200),
        year: art.meta.year.slice(0, 50), medium: art.meta.medium.slice(0, 200), image_url: art.imageUrl, source_url: art.sourceUrl,
        emotion_tags: kept, description: tagged.description, is_public_domain: true,
      };
      if (DRY_RUN) {
        console.log(`[dry-run] ${name} ${art.sourceId} ${row.title} → ${row.emotion_tags.join(", ")}`);
      } else {
        const { error } = await getSupabase().from("artworks").insert(row);
        if (error) { skipped++; console.warn(`저장 실패 ${key}: ${error.code ?? ""}`); continue; }
      }
      existing.add(key);
      for (const t of row.emotion_tags) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
      saved++;
      if (FOCUS_BALANCE && saved % 5 === 0) {
        const below = [...tagCounts].filter(([, n]) => n < TAG_FLOOR).sort((x, y) => x[1] - y[1]);
        console.log(`목표(${TAG_FLOOR}) 미달: ${below.map(([t, n]) => `${t} ${n}`).join(", ") || "없음"}`);
      }
      if (saved % 25 === 0) console.log(`${name}: ${saved}/${PER_MUSEUM}`);
      await sleep(4000); // Gemini 무료 등급 분당 요청 수(약 15회)를 넘지 않게
    }
  } catch (e) {
    // 한 미술관 API가 막혀도 다른 미술관 수집은 계속한다.
    console.warn(`${name}: 목록 조회 중단 (${e instanceof Error ? e.message : e})`);
  }
  console.log(`${name}: 저장 ${saved}점, 건너뜀 ${skipped}점`);
  return saved;
}

async function main() {
  if (CLEANUP) {
    const n = await cleanup();
    console.log(`완료: 숨김 ${n}점${DRY_RUN ? " (dry-run, 저장 안 함)" : ""}`);
    return;
  }
  if (TRIM) {
    const n = await trimOverCap();
    console.log(`완료: 상한 정리 ${n}점${DRY_RUN ? " (dry-run, 저장 안 함)" : ""}`);
    return;
  }
  if (RETAG) {
    const n = await retag();
    if (reasons.size) console.log("건너뛴 이유:", Object.fromEntries(reasons));
    console.log(`완료: 재태깅 ${n}점${DRY_RUN ? " (dry-run, 저장 안 함)" : ""}`);
    return;
  }
  const existing = DRY_RUN ? new Set<string>() : await existingKeys();
  await loadTagCounts(); // 감정별 상한·목표 확인에 필요(dry-run도 읽기만 함)
  await loadExistingTitles();
  const met = MUSEUMS.has("met") ? await collect("메트로폴리탄", metPaintings(existing), existing) : 0;
  const aic = MUSEUMS.has("aic") ? await collect("시카고", aicPaintings(), existing) : 0;
  if (reasons.size) console.log("건너뛴 이유:", Object.fromEntries(reasons));
  if (FOCUS_BALANCE || FOCUS_RARE) console.log("감정별 작품 수(이번 실행 반영):", Object.fromEntries([...tagCounts].sort((x, y) => x[1] - y[1])));
  console.log(`완료: 총 ${met + aic}점${DRY_RUN ? " (dry-run, 저장 안 함)" : ""}`);
}

main().catch((e) => {
  console.error("수집 중단:", e instanceof Error ? e.message : e);
  process.exit(1);
});
