import type { NextFunction, Request, Response } from 'express';
import { verifyToken, type TokenPayload } from '../services/crypto.ts';
import { store } from '../services/store.ts';

export interface AuthenticatedRequest extends Request {
  auth?: TokenPayload;
  userPermissions?: string[];
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }

  const session = await store.getSessionByJti(payload.jti);
  if (!session || session.revokedAt || new Date(session.expiresAt).getTime() < Date.now()) {
    res.status(401).json({ error: 'Session has been revoked or expired' });
    return;
  }

  const user = await store.getUserById(payload.sub);
  if (!user || user.status !== 'active') {
    res.status(403).json({ error: 'User account is suspended or inactive' });
    return;
  }

  await store.touchSession(session.id, user.id);
  req.auth = payload;
  const role = await store.getRoleById(user.roleId);
  req.userPermissions = role?.permissions ?? [];
  next();
}

export async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireAuth(req, res, async () => {
    if (!req.auth?.isAdmin || (req.auth.role !== 'super_admin' && req.auth.role !== 'support_admin')) {
      res.status(403).json({ error: 'Administrator privileges required' });
      return;
    }
    const session = await store.getSessionByJti(req.auth.jti);
    if (!session || !session.isAdminSession) {
      res.status(403).json({ error: 'Admin-authenticated session required' });
      return;
    }
    next();
  });
}

export function requirePermission(permission: string) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.userPermissions?.includes(permission) && req.auth?.role !== 'super_admin') {
      res.status(403).json({ error: `Missing required permission: ${permission}` });
      return;
    }
    next();
  };
}
