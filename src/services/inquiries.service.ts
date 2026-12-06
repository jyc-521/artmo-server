import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { InquiryRow } from "../types/database.types";
import HttpError from "../utils/httpError";

type InquiryWithUser = InquiryRow & { profiles?: { name: string | null; email: string | null } | null };

export function toInquiry(row: InquiryWithUser) {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.profiles?.name ?? "",
    userEmail: row.profiles?.email ?? "",
    message: row.message,
    status: row.status,
    createdAt: row.created_at,
  };
}
export type Inquiry = ReturnType<typeof toInquiry>;

// 요청자 ID는 컨트롤러가 req.auth에서만 넘긴다.
export async function createInquiry(userId: string, message: string): Promise<Inquiry> {
  const { data, error } = await getSupabase().from("inquiries").insert({ user_id: userId, message }).select("*").single();
  if (error) throwDatabaseError(error);
  return toInquiry(data as InquiryRow);
}

export async function listAll(): Promise<Inquiry[]> {
  const { data, error } = await getSupabase()
    .from("inquiries").select("*, profiles(name, email)").order("created_at", { ascending: false }).limit(200);
  if (error) throwDatabaseError(error);
  return (data as InquiryWithUser[]).map(toInquiry);
}

export async function setStatus(id: number, status: InquiryRow["status"]): Promise<Inquiry> {
  const { data, error } = await getSupabase()
    .from("inquiries").update({ status }).eq("id", id).select("*, profiles(name, email)").maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "문의를 찾을 수 없습니다.");
  return toInquiry(data as InquiryWithUser);
}
