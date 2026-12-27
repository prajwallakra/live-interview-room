import { Router } from "express";

import { requireAuth } from "../../../shared/middleware/auth.middleware.js";
import {
  cancel,
  create,
  detail,
  invite,
  list,
  regenerate,
} from "../controllers/interview.controller.js";

const router = Router();

router.use(requireAuth);
router.post("/", create);
router.get("/", list);
router.get("/:id", detail);
router.post("/:id/send-invitation", invite);
router.post("/:id/regenerate-invitation", regenerate);
router.patch("/:id/cancel", cancel);

export default router;
