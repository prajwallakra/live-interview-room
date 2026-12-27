import { Router } from "express";
import { optionalAuth } from "../../../shared/middleware/auth.middleware.js";
import { admit, resolve } from "../controllers/admission.controller.js";

const router = Router();
router.post("/resolve", optionalAuth, resolve);
router.post("/join", optionalAuth, admit);
export default router;
