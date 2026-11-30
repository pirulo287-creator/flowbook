import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'crypto';
import type { NextRequest, NextResponse } from 'next/server';

const SESSION_COOKIE = 'flowbook_session';
const SESSION_DURATION_SECONDS = 60 * 60 * 8;

export interface AdminSession {
  userId: string;
  shopId: string;
  role: 'OWNER' | 'BARBER';
  barberId?: string;
  expiresAt: number;
}

export function isLocalDevelopmentAdminBypass(req: NextRequest): boolean {
  const hostname = req.nextUrl.hostname.toLowerCase();
  return (
    process.env.NODE_ENV === 'development' &&
    process.env.FLOWBOOK_DEV_ADMIN_BYPASS === 'true' &&
    ['localhost', '127.0.0.1', '::1'].includes(hostname)
  );
}

function getSessionSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('AUTH_SECRET must be configured with at least 32 characters');
  }
  return secret;
}

function deriveKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, 64, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const hash = await deriveKey(password, salt);
  return `scrypt$${salt}$${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [algorithm, salt, expectedHash] = storedHash.split('$');
  if (algorithm !== 'scrypt' || !salt || !expectedHash || !/^[a-f0-9]{128}$/i.test(expectedHash)) {
    return false;
  }

  const actualHash = await deriveKey(password, salt);
  const expectedBuffer = Buffer.from(expectedHash, 'hex');
  return timingSafeEqual(actualHash, expectedBuffer);
}

function signature(payload: string): Buffer {
  return createHmac('sha256', getSessionSecret()).update(payload).digest();
}

export function createSessionToken(session: Omit<AdminSession, 'expiresAt'>): string {
  const payload = Buffer.from(
    JSON.stringify({
      ...session,
      expiresAt: Math.floor(Date.now() / 1000) + SESSION_DURATION_SECONDS,
    })
  ).toString('base64url');
  return `${payload}.${signature(payload).toString('base64url')}`;
}

export function getSessionFromRequest(req: NextRequest): AdminSession | null {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payload, encodedSignature] = parts;

  const receivedSignature = Buffer.from(encodedSignature, 'base64url');
  const expectedSignature = signature(payload);
  if (
    receivedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(receivedSignature, expectedSignature)
  ) {
    return null;
  }

  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AdminSession;
    if (
      typeof session.userId !== 'string' ||
      typeof session.shopId !== 'string' ||
      !['OWNER', 'BARBER'].includes(session.role) ||
      typeof session.expiresAt !== 'number' ||
      session.expiresAt <= Math.floor(Date.now() / 1000) ||
      (session.role === 'BARBER' && typeof session.barberId !== 'string')
    ) {
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function setSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DURATION_SECONDS,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}
