import { Router } from "express";
import { isAuthenticated, optionalAuth } from "../middleware/auth.middleware";
import * as controller from "../controllers/recommendations.controller";

const router = Router();
// 하루 횟수 제한 없음(2026-12-06 사용자 결정). 기록·저장·마이페이지만 로그인 필요.
router.post("/", optionalAuth, controller.create);
router.get("/me", isAuthenticated, controller.mine);
router.get("/:id", optionalAuth, controller.get);
router.post("/:id/share", controller.share);
router.delete("/:id", isAuthenticated, controller.remove);

export default router;
