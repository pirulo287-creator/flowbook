import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSessionFromRequest } from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';

const OWNER_STATUSES = new Set(['PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']);
const BARBER_STATUSES = new Set(['COMPLETED', 'NO_SHOW']);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  let client;
  let transactionStarted = false;
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'La solicitud no es válida' }, { status: 400 });
    }

    if (typeof body.verified === 'boolean') {
      if (session.role !== 'OWNER') {
        return NextResponse.json({ error: 'Solo el administrador puede verificar pagos' }, { status: 403 });
      }

      const transactionClient = await db.connect();
      client = transactionClient;
      await transactionClient.query('BEGIN');
      transactionStarted = true;
      const result = await transactionClient.query(
        `UPDATE "Payment" payment
         SET "verified" = $1
         FROM "Appointment" appointment
         WHERE payment."appointmentId" = appointment."id"
           AND appointment."id" = $2
           AND appointment."barbershopId" = $3
         RETURNING payment."appointmentId"`,
        [body.verified, id, session.shopId]
      );
      if (result.rows.length === 0) {
        await transactionClient.query('ROLLBACK');
        transactionStarted = false;
        return NextResponse.json({ error: 'No se encontró el pago de esta cita' }, { status: 404 });
      }

      if (body.verified) {
        await transactionClient.query(
          `UPDATE "Appointment"
           SET "status" = 'CONFIRMED'
           WHERE "id" = $1 AND "barbershopId" = $2 AND "status" = 'PENDING_PAYMENT'`,
          [id, session.shopId]
        );
        const appointment = await transactionClient.query(
          `SELECT
             "id", "barbershopId", "barberId", "status",
             to_char("startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "startTime",
             to_char("endTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "endTime"
           FROM "Appointment"
           WHERE "id" = $1 AND "barbershopId" = $2`,
          [id, session.shopId]
        );
        if (appointment.rows.length === 0) {
          await transactionClient.query('ROLLBACK');
          transactionStarted = false;
          return NextResponse.json({ error: 'No se encontró la cita asociada al pago' }, { status: 404 });
        }
        const updatedAppointment = appointment.rows[0];
        await transactionClient.query(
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
      }
      await transactionClient.query('COMMIT');
      transactionStarted = false;
      return NextResponse.json({ ok: true });
    }

    const status = typeof body.status === 'string' ? body.status : '';
    const allowedStatuses = session.role === 'OWNER' ? OWNER_STATUSES : BARBER_STATUSES;
    if (!allowedStatuses.has(status)) {
      return NextResponse.json({ error: 'Ese cambio de estado no está permitido' }, { status: 400 });
    }

    const values: string[] = [status, id, session.shopId];
    const barberCondition =
      session.role === 'BARBER' ? `AND "barberId" = $${values.push(session.barberId!)}` : '';
    const statusClient = await db.connect();
    client = statusClient;
    await statusClient.query('BEGIN');
    transactionStarted = true;
    const result = await statusClient.query(
      `UPDATE "Appointment"
       SET "status" = $1
       WHERE "id" = $2 AND "barbershopId" = $3 ${barberCondition}
       RETURNING
         "id",
         "barbershopId",
         "barberId",
         to_char("startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "startTime",
         to_char("endTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "endTime",
         "status"`,
      values
    );
    if (result.rows.length === 0) {
      await statusClient.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'No se encontró la cita' }, { status: 404 });
    }

    const appointment = result.rows[0];
    await statusClient.query(
      `INSERT INTO "AppointmentEvent" (
        "id", "appointmentId", "barbershopId", "barberId", "eventType",
        "startTime", "endTime", "status"
       ) VALUES ($1, $2, $3, $4, $5, $6::timestamp, $7::timestamp, $8)`,
      [
        `event-${crypto.randomUUID()}`,
        appointment.id,
        appointment.barbershopId,
        appointment.barberId,
        status === 'CANCELLED' ? 'CANCELLED' : 'STATUS_CHANGED',
        appointment.startTime.replace('T', ' '),
        appointment.endTime.replace('T', ' '),
        appointment.status,
      ]
    );

    await statusClient.query('COMMIT');
    transactionStarted = false;
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (client && transactionStarted) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('PATCH /api/admin/appointments rollback error:', rollbackError);
      });
    }
    console.error('PATCH /api/admin/appointments error:', error);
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
    return NextResponse.json({ error: 'No se pudo actualizar la cita' }, { status: 500 });
  } finally {
    client?.release();
  }
}
