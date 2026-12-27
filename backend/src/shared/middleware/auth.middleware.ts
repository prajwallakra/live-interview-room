import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

import { getJwtSecret } from "../config/jwt.js";

declare global {
  namespace Express {
    interface Request {
      authUserId?: string;
    }
  }
}

const unauthorized = (res: Response): void => {
  res.status(401).json({
    success: false,
    message: "Authentication required.",
  });
};

export const requireAuth = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  const authorization = req.headers.authorization;
  const match = typeof authorization === "string"
    ? /^Bearer ([^\s]+)$/i.exec(authorization)
    : null;

  if (!match?.[1]) {
    unauthorized(res);
    return;
  }

  let secret: string;
  try {
    secret = getJwtSecret();
  } catch {
    res.status(500).json({
      success: false,
      message: "Authentication is not configured.",
    });
    return;
  }

  try {
    const decoded = jwt.verify(match[1], secret, { algorithms: ["HS256"] });
    if (
      typeof decoded !== "object" ||
      typeof decoded.sub !== "string" ||
      !/^[a-f\d]{24}$/i.test(decoded.sub)
    ) {
      unauthorized(res);
      return;
    }

    req.authUserId = decoded.sub;
    next();
  } catch {
    unauthorized(res);
  }
};

// Public invitations allow anonymous visitors, but supplied credentials must verify.
export function optionalAuth(req: Request, res: Response, next: NextFunction): void {
  if (req.headers.authorization === undefined) next();
  else requireAuth(req, res, next);
}
