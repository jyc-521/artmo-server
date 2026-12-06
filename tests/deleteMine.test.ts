import HttpError from "../src/utils/httpError";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const recId = "33333333-3333-4333-8333-333333333333";
let row: { user_id: string | null } | null;
const del = { eq: jest.fn() };
jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
      delete: () => del,
    }),
  }),
}));
import { deleteMine } from "../src/services/recommendations.service";

beforeEach(() => {
  del.eq.mockReset();
  del.eq.mockReturnValueOnce(del).mockResolvedValueOnce({ error: null });
});

test("내 기록이면 지운다", async () => {
  row = { user_id: owner };
  await deleteMine(recId, owner);
  expect(del.eq).toHaveBeenCalledWith("user_id", owner);
});
test("다른 사람 기록은 403, 지우지 않는다", async () => {
  row = { user_id: other };
  await expect(deleteMine(recId, owner)).rejects.toMatchObject({ statusCode: 403 });
  expect(del.eq).not.toHaveBeenCalled();
});
test("비로그인으로 만든 기록(user_id 없음)도 403", async () => {
  row = { user_id: null };
  await expect(deleteMine(recId, owner)).rejects.toBeInstanceOf(HttpError);
});
test("없으면 404", async () => {
  row = null;
  await expect(deleteMine(recId, owner)).rejects.toMatchObject({ statusCode: 404 });
});
