import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSessionFromRequest, hashPassword } from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';
import { minutesAfterMidnight } from '@/app/lib/local-time';

const DEFAULT_WORKING_HOURS = {
  0: null,
  1: { start: '09:00', end: '19:00' },
  2: { start: '09:00', end: '19:00' },
  3: { start: '09:00', end: '19:00' },
  4: { start: '09:00', end: '19:00' },
  5: { start: '09:00', end: '20:00' },
  6: { start: '08:30', end: '20:00' },
};
const MAX_BARBER_PHOTO_SIZE_BYTES = 2 * 1024 * 1024;

function isValidBarberPhoto(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^data:image\/(?:jpeg|png|webp|avif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[1].length % 4 !== 0) return false;

  const image = Buffer.from(match[1], 'base64');
  return image.length > 0 && image.length <= MAX_BARBER_PHOTO_SIZE_BYTES;
}

function isValidWorkingHours(value: unknown): value is Record<string, { start: string; lastAppointment: string } | null> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const workingHours = value as Record<string, unknown>;
  const days = ['0', '1', '2', '3', '4', '5', '6'];
  if (Object.keys(workingHours).length !== days.length || !days.every((day) => day in workingHours)) {
    return false;
  }

  return days.every((day) => {
    const config = workingHours[day];
    if (config === null) return true;
    if (!config || typeof config !== 'object' || Array.isArray(config)) return false;
    const hours = config as Record<string, unknown>;
    if (
      typeof hours.start !== 'string' ||
      typeof hours.lastAppointment !== 'string' ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hours.start) ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hours.lastAppointment)
    ) {
      return false;
    }

    const start = minutesAfterMidnight(hours.start);
    const lastAppointment = minutesAfterMidnight(hours.lastAppointment);
    return (
      start !== null &&
      lastAppointment !== null &&
      lastAppointment > start &&
      (lastAppointment - start) % 60 === 0
    );
  });
}

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }

    const result = await db.query(
      `SELECT "id", "name", "email", "photoUrl", "paymentPhone", "paymentNationalId", "paymentBank", "whatsappPhone", "isActive", "workingHours"
       FROM "Barber"
       WHERE "barbershopId" = $1 ${session.role === 'BARBER' ? 'AND "id" = $2' : ''}
       ORDER BY "name"`,
      session.role === 'BARBER' ? [session.shopId, session.barberId] : [session.shopId]
    );
    return NextResponse.json({ barbers: result.rows });
  } catch (error) {
    console.error('GET /api/admin/barbers error:', error);
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42703'
    ) {
      return NextResponse.json(
        { error: 'Faltan las columnas de datos de pago/WhatsApp. Ejecuta npm run db:apply-barber-payment-details-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'No se pudo cargar el equipo' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }
    if (session.role !== 'OWNER') {
      return NextResponse.json({ error: 'Solo el administrador puede agregar barberos' }, { status: 403 });
    }

    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'La solicitud no es válida' }, { status: 400 });
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const emailValue = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const email = emailValue || null;
    const password = typeof body.password === 'string' ? body.password : '';
    const photoUrl = body.photoUrl ?? null;

    if (
      !name ||
      (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
      password.length < 8 ||
      password.length > 128 ||
      (photoUrl !== null && !isValidBarberPhoto(photoUrl))
    ) {
      return NextResponse.json(
        { error: 'Ingresa datos válidos. La foto debe ser JPG, PNG, WebP o AVIF y no superar 2 MB.' },
        { status: 400 }
      );
    }

    const passwordHash = await hashPassword(password);
    const id = `barber-${crypto.randomUUID()}`;
    const result = await db.query(
      `INSERT INTO "Barber" (
        "id", "barbershopId", "name", "email", "passwordHash", "photoUrl", "isActive", "workingHours"
       )
       SELECT $1, shop."id", $2, $3, $4, $5, true, $6::jsonb
       FROM "Barbershop" shop
       WHERE shop."id" = $7
         AND ($3::text IS NULL OR lower(shop."ownerEmail") <> lower($3))
       RETURNING "id", "name", "email", "photoUrl", "paymentPhone", "paymentNationalId", "paymentBank", "whatsappPhone", "isActive"`,
      [
        id,
        name,
        email,
        passwordHash,
        photoUrl,
        JSON.stringify(DEFAULT_WORKING_HOURS),
        session.shopId,
      ]
    );

    if (result.rows.length === 0) {
      return NextResponse.json({ error: 'El correo del barbero debe ser distinto al del administrador' }, { status: 400 });
    }
    return NextResponse.json({ barber: result.rows[0] }, { status: 201 });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
      return NextResponse.json({ error: 'Ese correo ya tiene una cuenta' }, { status: 409 });
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error.code === '42703' || error.code === '42P01')
    ) {
      console.error('POST /api/admin/barbers missing database schema:', error);
      return NextResponse.json(
        { error: 'Falta actualizar la base de datos. Ejecuta npm run db:apply-admin-migration y npm run db:apply-barber-payment-details-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    console.error('POST /api/admin/barbers error:', error);
    return NextResponse.json({ error: 'No se pudo agregar el barbero' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }

    const body = await req.json();
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      typeof body.barberId !== 'string'
    ) {
      return NextResponse.json({ error: 'La solicitud no es válida' }, { status: 400 });
    }

    const paymentFields = new Set([
      'paymentPhone',
      'paymentNationalId',
      'paymentBank',
      'whatsappPhone',
    ]);
    const isBarberEditingOwnPaymentDetails =
      session.role === 'BARBER' &&
      session.barberId === body.barberId &&
      Object.keys(body).some((key) => paymentFields.has(key)) &&
      Object.keys(body).every((key) => key === 'barberId' || paymentFields.has(key));
    const isBarberEditingOwnSchedule =
      session.role === 'BARBER' &&
      session.barberId === body.barberId &&
      'workingHours' in body &&
      Object.keys(body).every((key) => key === 'barberId' || key === 'workingHours');
    if (session.role !== 'OWNER' && !isBarberEditingOwnPaymentDetails && !isBarberEditingOwnSchedule) {
      return NextResponse.json(
        { error: 'Los barberos solo pueden editar sus propios datos y horarios' },
        { status: 403 }
      );
    }

    if (isBarberEditingOwnSchedule) {
      if (!isValidWorkingHours(body.workingHours)) {
        return NextResponse.json({ error: 'El horario de trabajo no es válido' }, { status: 400 });
      }

      const result = await db.query(
        `UPDATE "Barber"
         SET "workingHours" = $1::jsonb
         WHERE "id" = $2 AND "barbershopId" = $3
         RETURNING "id", "name", "workingHours"`,
        [JSON.stringify(body.workingHours), body.barberId, session.shopId]
      );
      if (result.rows.length === 0) {
        return NextResponse.json({ error: 'No se encontró ese barbero en tu barbería' }, { status: 404 });
      }

      return NextResponse.json({ barber: result.rows[0] });
    }

    if (typeof body.isActive === 'boolean') {
      const result = await db.query(
        `UPDATE "Barber"
         SET "isActive" = $1
         WHERE "id" = $2 AND "barbershopId" = $3
         RETURNING "id", "name", "email", "photoUrl", "paymentPhone", "paymentNationalId", "paymentBank", "whatsappPhone", "isActive"`,
        [body.isActive, body.barberId, session.shopId]
      );
      if (result.rows.length === 0) {
        return NextResponse.json({ error: 'No se encontró ese barbero en tu barbería' }, { status: 404 });
      }

      return NextResponse.json({ barber: result.rows[0] });
    }

    if (
      'paymentPhone' in body ||
      'paymentNationalId' in body ||
      'paymentBank' in body ||
      'whatsappPhone' in body
    ) {
      const paymentPhone = typeof body.paymentPhone === 'string' ? body.paymentPhone.trim() : null;
      const paymentNationalId =
        typeof body.paymentNationalId === 'string' ? body.paymentNationalId.trim() : null;
      const paymentBank = typeof body.paymentBank === 'string' ? body.paymentBank.trim() : null;
      const whatsappPhone = typeof body.whatsappPhone === 'string' ? body.whatsappPhone.trim() : null;
      const whatsappDigits = whatsappPhone?.replace(/\D/g, '') ?? '';
      if (
        paymentPhone === null ||
        paymentNationalId === null ||
        paymentBank === null ||
        whatsappPhone === null ||
        paymentPhone.length > 40 ||
        paymentNationalId.length > 40 ||
        paymentBank.length > 80 ||
        whatsappPhone.length > 30 ||
        (whatsappPhone !== '' &&
          (!/^\+?[0-9\s().-]{7,30}$/.test(whatsappPhone) ||
            whatsappDigits.length < 8 ||
            whatsappDigits.length > 15))
      ) {
        return NextResponse.json({ error: 'Los datos de pago o el WhatsApp del barbero no son válidos' }, { status: 400 });
      }

      const result = await db.query(
        `UPDATE "Barber"
         SET "paymentPhone" = $1, "paymentNationalId" = $2, "paymentBank" = $3, "whatsappPhone" = $4
         WHERE "id" = $5 AND "barbershopId" = $6
         RETURNING "id", "name", "email", "photoUrl", "paymentPhone", "paymentNationalId", "paymentBank", "whatsappPhone", "isActive"`,
        [
          paymentPhone || null,
          paymentNationalId || null,
          paymentBank || null,
          whatsappPhone || null,
          body.barberId,
          session.shopId,
        ]
      );
      if (result.rows.length === 0) {
        return NextResponse.json({ error: 'No se encontró ese barbero en tu barbería' }, { status: 404 });
      }
      return NextResponse.json({ barber: result.rows[0] });
    }

    if (!('photoUrl' in body) || (body.photoUrl !== null && !isValidBarberPhoto(body.photoUrl))) {
      return NextResponse.json(
        { error: 'La foto debe ser JPG, PNG, WebP o AVIF y no superar 2 MB.' },
        { status: 400 }
      );
    }

    const result = await db.query(
      `UPDATE "Barber"
       SET "photoUrl" = $1
       WHERE "id" = $2 AND "barbershopId" = $3
       RETURNING "id", "name", "email", "photoUrl", "paymentPhone", "paymentNationalId", "paymentBank", "whatsappPhone", "isActive"`,
      [body.photoUrl, body.barberId, session.shopId]
    );
    if (result.rows.length === 0) {
      return NextResponse.json({ error: 'No se encontró ese barbero en tu barbería' }, { status: 404 });
    }

    return NextResponse.json({ barber: result.rows[0] });
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42703'
    ) {
      return NextResponse.json(
        { error: 'Faltan las columnas de datos de pago/WhatsApp. Ejecuta npm run db:apply-barber-payment-details-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    console.error('PATCH /api/admin/barbers error:', error);
    return NextResponse.json({ error: 'No se pudo actualizar el barbero' }, { status: 500 });
  }
}
