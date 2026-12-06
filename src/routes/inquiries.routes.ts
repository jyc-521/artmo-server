import { Router } from "express";
import { isAuthenticated, requireAdmin } from "../middleware/auth.middleware";
import * as controller from "../controllers/inquiries.controller";

// 문의하기: 남기기는 로그인 사용자, 읽기·처리 표시는 관리자만.
const router = Router();
router.post("/", isAuthenticated, controller.create);
router.get("/", isAuthenticated, requireAdmin, controller.list);
router.put("/:id", isAuthenticated, requireAdmin, controller.update);

export default router;
