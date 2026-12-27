import { Router } from "express";

import { getMe, googleLogin, login, register, resendOtp, verifyOtp } from "../controllers/auth.controller.js";
import { requireAuth } from "../../../shared/middleware/auth.middleware.js";

const router = Router();

router.post("/register", register);
router.post("/login", login);
router.post("/google", googleLogin);
router.get("/me", requireAuth, getMe);
router.post("/verify-otp", verifyOtp);
router.post("/resend-otp", resendOtp);

export default router;
