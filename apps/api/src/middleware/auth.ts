import type { NextFunction, Request, Response } from "express";
import type { DatabaseSync } from "node:sqlite";
import type { UserProfile } from "../types/domain.js";
import { verifyToken } from "../utils/crypto.js";
import { AppError } from "../utils/errors.js";
import { getUserProfileById } from "../services/userService.js";

declare global {
  namespace Express {
    interface Request {
      user?: UserProfile;
    }
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) return null;
  return token.trim();
}

export function createAuthMiddleware(db: DatabaseSync) {
  function requireAuth(req: Request, _res: Response, next: NextFunction) {
    const token = extractBearerToken(req);
    if (!token) {
      return next(
        new AppError(401, "UNAUTHORIZED", "Missing Bearer authentication token.")
      );
    }
    const payload = verifyToken(token);
    if (!payload) {
      return next(
        new AppError(401, "UNAUTHORIZED", "Invalid or expired Bearer token.")
      );
    }
    try {
      req.user = getUserProfileById(db, payload.sub);
      return next();
    } catch {
      return next(
        new AppError(401, "UNAUTHORIZED", "User account no longer exists.")
      );
    }
  }

  function optionalAuth(req: Request, _res: Response, next: NextFunction) {
    const token = extractBearerToken(req);
    if (!token) return next();
    const payload = verifyToken(token);
    if (!payload) return next();
    try {
      req.user = getUserProfileById(db, payload.sub);
    } catch {
      // Ignore stale tokens on optional-auth routes
    }
    return next();
  }

  return { requireAuth, optionalAuth };
}
