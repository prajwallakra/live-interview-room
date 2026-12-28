import { Router } from "express";
import { privateNotes } from "../controllers/private-note.controller.js";

const router = Router({ mergeParams: true });
router.route("/").get(privateNotes).post(privateNotes);
router.route("/:noteId").put(privateNotes).delete(privateNotes);
router.all("/", (_req, res) => {
  res.set("Allow", "GET, HEAD, POST").status(405).json({
    success: false, message: "Whole-timeline changes are not supported. Refresh and select an entry.",
  });
});

export default router;
