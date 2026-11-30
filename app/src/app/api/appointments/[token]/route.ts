import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { db } from '@/app/lib/db';
import {
  BUSINESS_TIME_ZONE,
  currentLocalDateTimeInTimeZone,
  isValidLocalDate,
  localDateTimeToWallClockMilliseconds,
  localDateTimeString,
  localDateTimeToMinutes,
  localWeekday,
  minutesAfterMidnight,
} from '@/app/lib/local-time';
import { isAppointmentStartAllowed, isWorkingDay } from '@/app/lib/slots';

const SLOT_INTERVAL_MINUTES = 60;

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const result = await db.query(
      `SELECT
         appointment."id",
         appointment."magicToken",
         appointment."status",
         appointment."rescheduleCount",
         to_char(appointment."startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "startTime",
         to_char(appointment."endTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "endTime",
         client."name" AS "clientName",
         client."phone" AS "clientPhone",
         shop."id" AS "barbershopId",
         shop."name" AS "shopName",
         shop."paymentInstructions",
         COALESCE(payment."depositPercentage", shop."depositPercentage") AS "depositPercentage",
         barber."id" AS "barberId",
         barber."name" AS "barberName",
         barber."paymentPhone",
         barber."paymentNationalId",
         barber."paymentBank",
         barber."workingHours",
         service."id" AS "serviceId",
         COALESCE(appointment."serviceName", service."name") AS "serviceName",
         COALESCE(appointment."serviceDurationMinutes", service."durationMinutes") AS "durationMinutes",
         COALESCE(appointment."servicePriceUsd", service."price") AS "servicePriceUsd",
         payment."amount" AS "depositAmount",
         payment."currency" AS "depositCurrency",
         payment."exchangeRate",
         payment."method" AS "paymentMethod",
         payment."verified" AS "paymentVerified",
         (payment."receiptUrl" IS NOT NULL) AS "hasReceipt"
       FROM "Appointment" appointment
       JOIN "Barbershop" shop ON shop."id" = appointment."barbershopId"
       JOIN "Barber" barber
         ON barber."id" = appointment."barberId"
        AND barber."barbershopId" = appointment."barbershopId"
       JOIN "Service" service
         ON service."id" = appointment."serviceId"
        AND service."barbershopId" = appointment."barbershopId"
       JOIN "Client" client
         ON client."id" = appointment."clientId"
        AND client."barbershopId" = appointment."barbershopId"
       LEFT JOIN "Payment" payment ON payment."appointmentId" = appointment."id"
       WHERE appointment."magicToken" = $1
       LIMIT 1`,
      [token]
    );
    if (result.rows.length === 0) {
      return NextResponse.json({ error: 'No se encontró la cita' }, { status: 404 });
    }

    const appointment = result.rows[0];
    return NextResponse.json({
      appointment: {
        ...appointment,
        depositAmount:
          appointment.depositAmount === null ? null : Number(appointment.depositAmount),
        durationMinutes: Number(appointment.durationMinutes),
        servicePriceUsd: Number(appointment.servicePriceUsd),
        depositPercentage: Number(appointment.depositPercentage),
        exchangeRate: Number(appointment.exchangeRate ?? 1),
        paymentInstructions:
          appointment.paymentInstructions ?? 'Paga el anticipo indicado para confirmar la cita.',
      },
    });
  } catch (error) {
    console.error('GET /api/appointments/[token] error:', error);
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42703'
    ) {
      return NextResponse.json(
        { error: 'Faltan migraciones de configuración. Ejecuta npm run db:apply-currency-migration, npm run db:apply-barber-payment-details-migration y npm run db:apply-payment-deposit-percentage-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'No se pudo cargar la cita' }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  let client;
  let transactionStarted = false;
  try {
    const { token } = await context.params;
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'La solicitud no es válida' }, { status: 400 });
    }
    const action = body.action;
    if (action !== 'cancel' && action !== 'reschedule') {
      return NextResponse.json({ error: 'La acción solicitada no es válida' }, { status: 400 });
    }

    client = await db.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    const appointmentResult = await client.query(
      `SELECT
         appointment."id",
         appointment."barbershopId",
         appointment."barberId",
         appointment."status",
         appointment."rescheduleCount",
         to_char(appointment."startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "currentStartTime",
         to_char(appointment."endTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "currentEndTime",
         COALESCE(appointment."serviceDurationMinutes", service."durationMinutes") AS "durationMinutes",
         barber."workingHours"
       FROM "Appointment" appointment
       JOIN "Service" service
         ON service."id" = appointment."serviceId"
        AND service."barbershopId" = appointment."barbershopId"
       JOIN "Barber" barber
         ON barber."id" = appointment."barberId"
        AND barber."barbershopId" = appointment."barbershopId"
       WHERE appointment."magicToken" = $1
       FOR UPDATE OF appointment`,
      [token]
    );
    if (appointmentResult.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'No se encontró la cita' }, { status: 404 });
    }
    const appointment = appointmentResult.rows[0];
    if (['CANCELLED', 'COMPLETED', 'NO_SHOW'].includes(appointment.status)) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json(
        { error: 'Esta cita ya no se puede modificar' },
        { status: 409 }
      );
    }

    if (action === 'cancel') {
      await client.query(
        `UPDATE "Appointment"
         SET "status" = 'CANCELLED'
         WHERE "id" = $1 AND "barbershopId" = $2`,
        [appointment.id, appointment.barbershopId]
      );
      await client.query(
        `INSERT INTO "AppointmentEvent" (
          "id", "appointmentId", "barbershopId", "barberId", "eventType",
          "startTime", "endTime", "status"
         ) VALUES ($1, $2, $3, $4, 'CANCELLED', $5::timestamp, $6::timestamp, 'CANCELLED')`,
        [
          `event-${crypto.randomUUID()}`,
          appointment.id,
          appointment.barbershopId,
          appointment.barberId,
          appointment.currentStartTime.replace('T', ' '),
          appointment.currentEndTime.replace('T', ' '),
        ]
      );
      await client.query('COMMIT');
      transactionStarted = false;
      return NextResponse.json({ ok: true, status: 'CANCELLED' });
    }

    if (appointment.rescheduleCount >= 1) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json(
        { error: 'Esta cita ya utilizó su único cambio permitido' },
        { status: 409 }
      );
    }

    const appointmentStart = localDateTimeToWallClockMilliseconds(
      appointment.currentStartTime
    );
    const currentTime = localDateTimeToWallClockMilliseconds(
      currentLocalDateTimeInTimeZone(BUSINESS_TIME_ZONE)
    );
    if (appointmentStart === null || currentTime === null) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json(
        { error: 'No se pudo verificar el horario límite de la cita' },
        { status: 500 }
      );
    }
    if (currentTime > appointmentStart - 60 * 60 * 1000) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json(
        { error: 'Solo puedes reprogramar hasta una hora antes de la cita' },
        { status: 409 }
      );
    }

    const date = typeof body.date === 'string' ? body.date : '';
    const time = typeof body.time === 'string' ? body.time : '';
    const slotMinute = minutesAfterMidnight(time);
    const weekday = localWeekday(date);
    const workingHours = appointment.workingHours as Record<string, unknown>;
    const workingDay = weekday === null ? null : workingHours[String(weekday)];
    if (!isValidLocalDate(date) || slotMinute === null || !isWorkingDay(workingDay)) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'La fecha o el horario no son válidos' }, { status: 400 });
    }

    const durationMinutes = Number(appointment.durationMinutes);
    if (
      !Number.isInteger(durationMinutes) ||
      durationMinutes <= 0 ||
      !isAppointmentStartAllowed(
        workingDay,
        slotMinute,
        durationMinutes,
        SLOT_INTERVAL_MINUTES
      )
    ) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json(
        { error: 'La hora elegida no coincide con los horarios disponibles' },
        { status: 400 }
      );
    }

    const startTime = localDateTimeString(date, slotMinute);
    const endTime = localDateTimeString(date, slotMinute + durationMinutes);
    const startMinutes = startTime ? localDateTimeToMinutes(startTime) : null;
    const endMinutes = endTime ? localDateTimeToMinutes(endTime) : null;
    if (!startTime || !endTime || startMinutes === null || endMinutes === null) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'No se pudo validar el horario seleccionado' }, { status: 400 });
    }
    const newStartTime = localDateTimeToWallClockMilliseconds(startTime);
    if (newStartTime === null || newStartTime < currentTime + 30 * 60 * 1000) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json(
        { error: 'El nuevo horario debe estar al menos 30 minutos en el futuro' },
        { status: 400 }
      );
    }
    if (startTime.replace(' ', 'T') === appointment.currentStartTime) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json(
        { error: 'Selecciona una hora diferente para reprogramar la cita' },
        { status: 400 }
      );
    }

    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [`flowbook-slot:${appointment.barberId}:${date}`]
    );
    const collision = await client.query(
      `SELECT otherAppointment."id"
       FROM "Appointment" otherAppointment
       WHERE otherAppointment."barberId" = $1
         AND otherAppointment."barbershopId" = $2
         AND otherAppointment."id" <> $3
         AND otherAppointment."status" <> 'CANCELLED'
         AND otherAppointment."startTime" < $5::timestamp
         AND otherAppointment."endTime" > $4::timestamp
       UNION ALL
       SELECT block."id"
       FROM "BarberBlock" block
       WHERE block."barberId" = $1
         AND block."startTime" < $5::timestamp
         AND block."endTime" > $4::timestamp
       LIMIT 1`,
      [appointment.barberId, appointment.barbershopId, appointment.id, startTime, endTime]
    );
    if (collision.rows.length > 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'Ese horario acaba de ser ocupado' }, { status: 409 });
    }

    const updated = await client.query(
      `UPDATE "Appointment"
       SET "startTime" = $1::timestamp,
           "endTime" = $2::timestamp,
           "rescheduleCount" = "rescheduleCount" + 1
       WHERE "id" = $3
         AND "barbershopId" = $4
         AND "rescheduleCount" = 0
         AND "status" IN ('PENDING_PAYMENT', 'CONFIRMED')
       RETURNING
         to_char("startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "startTime",
         to_char("endTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "endTime",
         "status"`,
      [startTime, endTime, appointment.id, appointment.barbershopId]
    );
    if (updated.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json(
        { error: 'La cita ya fue modificada. Actualiza la página e inténtalo de nuevo.' },
        { status: 409 }
      );
    }

    await client.query(
      `INSERT INTO "AppointmentEvent" (
        "id", "appointmentId", "barbershopId", "barberId", "eventType",
        "startTime", "endTime", "status"
       ) VALUES ($1, $2, $3, $4, 'RESCHEDULED', $5::timestamp, $6::timestamp, $7)`,
      [
        `event-${crypto.randomUUID()}`,
        appointment.id,
        appointment.barbershopId,
        appointment.barberId,
        updated.rows[0].startTime.replace('T', ' '),
        updated.rows[0].endTime.replace('T', ' '),
        updated.rows[0].status,
      ]
    );

    await client.query('COMMIT');
    transactionStarted = false;
    return NextResponse.json({ ok: true, startTime: updated.rows[0].startTime });
  } catch (error) {
    if (client && transactionStarted) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('PATCH /api/appointments/[token] rollback error:', rollbackError);
      });
    }
    console.error('PATCH /api/appointments/[token] error:', error);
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
