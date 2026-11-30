import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSessionFromRequest } from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';

export async function POST(req: NextRequest) {
  let client;
  let transactionStarted = false;
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }
    if (session.role !== 'OWNER') {
      return NextResponse.json({ error: 'Solo el administrador puede verificar anticipos' }, { status: 403 });
    }

    const body = await req.json();
    const appointmentId =
      body && typeof body === 'object' && !Array.isArray(body) &&
      typeof body.appointmentId === 'string'
        ? body.appointmentId
        : '';
    if (!appointmentId) {
      return NextResponse.json({ error: 'Falta el identificador de la cita' }, { status: 400 });
    }

    client = await db.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    const payment = await client.query(
      `UPDATE "Payment" payment
       SET "verified" = true
       FROM "Appointment" appointment
       WHERE payment."appointmentId" = appointment."id"
         AND appointment."id" = $1
         AND appointment."barbershopId" = $2
         AND payment."verified" = false
         AND (
           (payment."method" = 'CASH' AND appointment."status" IN ('CONFIRMED', 'COMPLETED'))
           OR (payment."method" <> 'CASH' AND appointment."status" = 'PENDING_PAYMENT')
         )
       RETURNING payment."appointmentId", payment."method"`,
      [appointmentId, session.shopId]
    );
    if (payment.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json(
        { error: 'No se encontró un pago pendiente para esa cita' },
        { status: 404 }
      );
    }

    await client.query(
      `UPDATE "Appointment"
       SET "status" = 'CONFIRMED'
       WHERE "id" = $1 AND "barbershopId" = $2 AND "status" = 'PENDING_PAYMENT'`,
      [appointmentId, session.shopId]
    );
    const appointment = await client.query(
      `SELECT
         "id", "barbershopId", "barberId", "status",
         to_char("startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "startTime",
         to_char("endTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "endTime"
       FROM "Appointment"
       WHERE "id" = $1 AND "barbershopId" = $2`,
      [appointmentId, session.shopId]
    );
    if (appointment.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'No se encontró la cita asociada al pago' }, { status: 404 });
    }
    const updatedAppointment = appointment.rows[0];
    await client.query(
      `INSERT INTO "AppointmentEvent" (
        "id", "appointmentId", "barbershopId", "barberId", "eventType",
        "startTime", "endTime", "status"
       ) VALUES ($1, $2, $3, $4, 'PAYMENT_VERIFIED', $5::timestamp, $6::timestamp, $7)`,
      [
        `event-${crypto.randomUUID()}`,
        updatedAppointment.id,
        updatedAppointment.barbershopId,
        updatedAppointment.barberId,
        updatedAppointment.startTime.replace('T', ' '),
        updatedAppointment.endTime.replace('T', ' '),
        updatedAppointment.status,
      ]
    );
    await client.query('COMMIT');
    transactionStarted = false;
    return NextResponse.json({
      ok: true,
      status: payment.rows[0].method === 'CASH' ? 'PAYMENT_RECEIVED' : 'CONFIRMED',
    });
  } catch (error) {
    if (client && transactionStarted) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('POST /api/payments/verify rollback error:', rollbackError);
      });
    }
    console.error('POST /api/payments/verify error:', error);
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42P01'
    ) {
      return NextResponse.json(
        { error: 'Falta la tabla de notificaciones. Ejecuta npm run db:apply-appointment-events-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'No se pudo verificar el anticipo' }, { status: 500 });
  } finally {
    client?.release();
  }
}
