import { replay } from "../../session-replay/controllers/replay.controller.js";
import { Router } from "express";

import privateNotes from "../../private-notes/routes/private-note.routes.js";
import { requireAuth } from "../../../shared/middleware/auth.middleware.js";
import {
  cancel,
  create,
  detail,
  editProblemStatement,
  invite,
  lifecycle,
  list,
  regenerate,
  remove,
} from "../controllers/interview.controller.js";

const router = Router();

router.use(["/:id/notes", "/:id/replay"], (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.use(requireAuth);
router.get("/:id/replay", replay);
router.use("/:id/notes", privateNotes);
router.post("/", create);
router.get("/", list);
router.get("/:id", detail);
router.delete("/:id", remove);
router.post("/:id/send-invitation", invite);
router.post("/:id/regenerate-invitation", regenerate);
router.patch("/:id/problem-statement", editProblemStatement);
router.patch("/:id/start", lifecycle("start"));
router.patch("/:id/end", lifecycle("end"));
router.patch("/:id/cancel", cancel);

export default router;
