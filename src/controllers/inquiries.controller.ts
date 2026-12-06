import asyncHandler from "../utils/asyncHandler";
import HttpError from "../utils/httpError";
import { numericId, objectBody, textField } from "../utils/input";
import * as inquiries from "../services/inquiries.service";

export const create = asyncHandler(async (req, res) => {
  const body = objectBody(req.body);
  const message = textField(body.message, "문의 내용", { required: true, max: 1000 });
  res.status(201).json({ data: await inquiries.createInquiry(req.auth!.id, message) });
});

export const list = asyncHandler(async (_req, res) => {
  res.json({ data: await inquiries.listAll() });
});

export const update = asyncHandler(async (req, res) => {
  const status = objectBody(req.body).status;
  if (status !== "open" && status !== "done") throw new HttpError(400, "status는 open 또는 done이어야 합니다.");
  res.json({ data: await inquiries.setStatus(numericId(String(req.params.id)), status) });
});
