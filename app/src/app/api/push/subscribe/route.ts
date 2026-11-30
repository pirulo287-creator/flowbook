import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSessionFromRequest } from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';

interface SubscriptionPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

function parseSubscription(value: unknown): SubscriptionPayload | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const subscription = value as Record<string, unknown>;
  const keys = subscription.keys;
  if (!subscription.endpoint || typeof subscription.endpoint !== 'string' || !keys ||
      typeof keys !== 'object' || Array.isArray(keys)) {
    return null;
  }
  const endpoint = subscription.endpoint;
  const keyValues = keys as Record<string, unknown>;
  try {
    if (new URL(endpoint).protocol !== 'https:') return null;
  } catch {
    return null;
  }
  if (
    typeof keyValues.p256dh !== 'string' ||
    typeof keyValues.auth !== 'string' ||
    !keyValues.p256dh ||
    !keyValues.auth
  ) {
    return null;
  }
  return {
    endpoint,
    keys: { p256dh: keyValues.p256dh, auth: keyValues.auth },
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const subscription = parseSubscription(body?.subscription);
    const role = body?.role;
    if (!subscription || (role !== 'CLIENT' && role !== 'BARBER')) {
      return NextResponse.json({ error: 'La suscripción no es válida' }, { status: 400 });
    }

    if (role === 'BARBER') {
      const session = getSessionFromRequest(req);
      if (!session || session.role !== 'BARBER' || !session.barberId) {
        return NextResponse.json({ error: 'Inicia sesión como barbero para activar avisos' }, { status: 401 });
      }
      await db.query(
        `INSERT INTO "PushSubscription" (
           "id", "endpoint", "p256dh", "auth", "role", "barbershopId", "barberId"
         ) VALUES ($1, $2, $3, $4, 'BARBER', $5, $6)
         ON CONFLICT ("endpoint", "barberId")
         DO UPDATE SET "p256dh" = EXCLUDED."p256dh",
                       "auth" = EXCLUDED."auth",
                       "barbershopId" = EXCLUDED."barbershopId",
                       "role" = 'BARBER',
                       "appointmentId" = NULL`,
        [
          `push-${crypto.randomUUID()}`,
          subscription.endpoint,
          subscription.keys.p256dh,
          subscription.keys.auth,
          session.shopId,
          session.barberId,
        ]
      );
      return NextResponse.json({ ok: true });
    }

    const appointmentToken =
      typeof body.appointmentToken === 'string' ? body.appointmentToken : '';
    if (!appointmentToken) {
      return NextResponse.json({ error: 'No se encontró la cita asociada' }, { status: 400 });
    }
    const appointment = await db.query(
      `SELECT "id", "barbershopId"
       FROM "Appointment"
       WHERE "magicToken" = $1 AND "status" NOT IN ('CANCELLED', 'COMPLETED', 'NO_SHOW')
       LIMIT 1`,
      [appointmentToken]
    );
    if (appointment.rows.length === 0) {
      return NextResponse.json({ error: 'No se encontró una cita activa' }, { status: 404 });
    }
    await db.query(
      `INSERT INTO "PushSubscription" (
         "id", "endpoint", "p256dh", "auth", "role", "barbershopId", "appointmentId"
       ) VALUES ($1, $2, $3, $4, 'CLIENT', $5, $6)
       ON CONFLICT ("endpoint", "appointmentId")
       DO UPDATE SET "p256dh" = EXCLUDED."p256dh",
                     "auth" = EXCLUDED."auth",
                     "barbershopId" = EXCLUDED."barbershopId",
                     "role" = 'CLIENT',
                     "barberId" = NULL`,
      [
        `push-${crypto.randomUUID()}`,
        subscription.endpoint,
        subscription.keys.p256dh,
        subscription.keys.auth,
        appointment.rows[0].barbershopId,
        appointment.rows[0].id,
      ]
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('POST /api/push/subscribe error:', error);
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '42P01') {
      return NextResponse.json(
        { error: 'Primero aplica la migración de notificaciones push' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'No se pudo activar la notificación' }, { status: 500 });
  }
}
