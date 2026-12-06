import { getSupabase, throwDatabaseError } from "../config/supabase";
import { profileResponse, type AppUser } from "../types/auth.types";
import type { ProfileRow } from "../types/database.types";
import HttpError from "../utils/httpError";

export async function getProfile(id: string): Promise<AppUser> {
  const { data, error } = await getSupabase().from("profiles").select("*").eq("id", id).maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "사용자를 찾을 수 없습니다.");
  return profileResponse(data as ProfileRow);
}

export async function updateProfile(id: string, patch: { name?: string; avatar?: string }): Promise<AppUser> {
  const { data, error } = await getSupabase().from("profiles").update(patch).eq("id", id).select("*").maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "사용자를 찾을 수 없습니다.");
  return profileResponse(data as ProfileRow);
}

// 회원 탈퇴: 마지막 관리자 확인·협찬 정리(RPC) 뒤 Auth 계정을 지운다.
// 프로필·추천 기록·저장·문의는 DB의 cascade로 함께 지워지고, 승인된 협찬 작품은 남는다.
export async function withdraw(id: string): Promise<void> {
  const db = getSupabase();
  const { error } = await db.rpc("prepare_artmo_withdrawal", { p_user_id: id });
  if (error) throwDatabaseError(error);
  const { error: authError } = await db.auth.admin.deleteUser(id);
  if (authError) {
    console.error("[auth] 탈퇴 계정 삭제 실패", authError.status ?? "");
    throw new HttpError(503, "탈퇴를 마치지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
}

export async function deactivate(id: string): Promise<void> {
  const { error } = await getSupabase().rpc("deactivate_artmo_account", { p_user_id: id });
  if (error) throwDatabaseError(error);
}

export async function listAll(): Promise<AppUser[]> {
  const { data, error } = await getSupabase().from("profiles").select("*").order("created_at", { ascending: false });
  if (error) throwDatabaseError(error);
  return (data as ProfileRow[]).map(profileResponse);
}

export async function changeType(userId: string, userType: "user" | "admin"): Promise<AppUser> {
  const { data, error } = await getSupabase().rpc("set_artmo_user_type", { p_user_id: userId, p_user_type: userType });
  if (error) throwDatabaseError(error);
  const row = (data as ProfileRow[])[0];
  if (!row) throw new HttpError(404, "사용자를 찾을 수 없습니다.");
  return profileResponse(row);
}
