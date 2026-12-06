import { fitSentences, INTERPRETATION_CARD_MAX } from "../src/services/ai.service";

describe("해석 길이 맞추기(공유 카드 5줄)", () => {
  test("짧으면 그대로 둔다", () => {
    expect(fitSentences("짧은 해석이에요.", INTERPRETATION_CARD_MAX)).toBe("짧은 해석이에요.");
  });

  test("길면 문장 끝에서 잘라 최대 길이 안에 맞춘다", () => {
    const a = "가".repeat(60) + "요.";
    const b = " " + "나".repeat(60) + "요.";
    const c = " " + "다".repeat(60) + "요.";
    const out = fitSentences(a + b + c, INTERPRETATION_CARD_MAX);
    expect(out).toBe((a + b).trim());
    expect(out.length).toBeLessThanOrEqual(INTERPRETATION_CARD_MAX);
  });

  test("첫 문장부터 넘치면 그대로 둔다(카드가 5줄에서 마감)", () => {
    const long = "라".repeat(160) + "요.";
    expect(fitSentences(long, INTERPRETATION_CARD_MAX)).toBe(long);
  });
});
