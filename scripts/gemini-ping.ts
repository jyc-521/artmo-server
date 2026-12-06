// Gemini 연결 점검: 추천 모델로 짧은 요청 1번을 보내 상태만 출력한다(키 값·문장은 출력하지 않음).
import { getGemini, recommendModel } from "../src/config/gemini";

async function main() {
  const model = recommendModel();
  const t0 = Date.now();
  try {
    const r = await getGemini().models.generateContent({ model, contents: "ping", config: { abortSignal: AbortSignal.timeout(20_000) } });
    console.log(`OK ${model} ${Date.now() - t0}ms: ${String(r.text ?? "").slice(0, 20)}`);
  } catch (e) {
    const err = e as { status?: number; name?: string; message?: string };
    console.log(`FAIL ${model} ${Date.now() - t0}ms status=${err.status ?? "-"} name=${err.name ?? "-"} msg=${String(err.message ?? e).replace(/AIza[\w-]+/g, "[key]").slice(0, 300)}`);
  }
}
main();
