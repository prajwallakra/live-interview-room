import type { Request, Response } from "express";

export const getHealth = (_req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    message: "Live Interview Room API is running",
  });
};