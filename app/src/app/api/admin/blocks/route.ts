import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSessionFromRequest } from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';
import {
  isValidLocalDate,
  localDateTimeToMinutes,
  localDateTimeString,
  localWeekday,
  minutesAfterMidnight,
} from '@/app/lib/local-time';
import { isWorkingDay } from '@/app/lib/slots';

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }

    const date = req.nextUrl.searchParams.get('date') ?? '';
    const requestedBarberId = req.nextUrl.searchParams.get('barberId');
    if (!isValidLocalDate(date)) {
      return NextResponse.json({ error: 'La fecha no es válida' }, { status: 400 });
    }

    const barberId = session.role === 'BARBER' ? session.barberId : requestedBarberId;
    if (!barberId) {
      return NextResponse.json({ error: 'Selecciona un barbero' }, { status: 400 });
    }
    const values = [session.shopId];
    let barberFilter = '';
    if (barberId) {
      values.push(barberId);
      barberFilter = `AND block."barberId" = $${values.length}`;
    }
    values.push(date);
    const dateParameter = values.length;
    const result = await db.query(
      `SELECT
         block."id",
         block."barberId",
         barber."name" AS "barberName",
         to_char(block."startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "startTime",
         to_char(block."endTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "endTime",
         block."reason"
       FROM "BarberBlock" block
       JOIN "Barber" barber
         ON barber."id" = block."barberId"
        AND barber."barbershopId" = block."barbershopId"
       WHERE block."barbershopId" = $1
         ${barberFilter}
         AND block."startTime" < ($${dateParameter}::date + INTERVAL '1 day')
         AND block."endTime" > $${dateParameter}::date
       ORDER BY block."startTime"`,
      values
    );
    return NextResponse.json({ blocks: result.rows });
  } catch (error) {
    console.error('GET /api/admin/blocks error:', error);
    return NextResponse.json({ error: 'No se pudieron cargar los bloqueos' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  let client;
  let transactionStarted = false;
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }

    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'La solicitud no es válida' }, { status: 400 });
    }
    const date = typeof body.date === 'string' ? body.date : '';
    const start = typeof body.startTime === 'string' ? body.startTime : '';
    const end = typeof body.endTime === 'string' ? body.endTime : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 120) : '';
    const barberId =
      session.role === 'BARBER'
        ? session.barberId
        : typeof body.barberId === 'string'
          ? body.barberId
          : '';
    if (!barberId || !isValidLocalDate(date)) {
      return NextResponse.json({ error: 'Selecciona una fecha y un barbero válidos' }, { status: 400 });
    }

    const startMinute = minutesAfterMidnight(start);
    const endMinute = minutesAfterMidnight(end);
    if (startMinute === null || endMinute === null) {
      return NextResponse.json({ error: 'El horario de bloqueo no es válido' }, { status: 400 });
    }
    const startTime = localDateTimeString(date, startMinute);
    const endTime = localDateTimeString(date, endMinute);
    const startMinutes = startTime ? localDateTimeToMinutes(startTime) : null;
    const endMinutes = endTime ? localDateTimeToMinutes(endTime) : null;
    if (startMinutes === null || endMinutes === null || endMinutes <= startMinutes) {
      return NextResponse.json({ error: 'El horario de bloqueo no es válido' }, { status: 400 });
    }

    client = await db.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    const barberResult = await client.query(
      `SELECT "workingHours"
       FROM "Barber"
       WHERE "id" = $1 AND "barbershopId" = $2 AND "isActive" = true
       FOR UPDATE`,
      [barberId, session.shopId]
    );
    if (barberResult.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'No se encontró un barbero activo en esta barbería' }, { status: 404 });
    }

    const weekday = localWeekday(date);
    const schedule = barberResult.rows[0].workingHours as Record<string, unknown>;
    const workingDay = weekday === null ? null : schedule[String(weekday)];
    if (!isWorkingDay(workingDay)) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'Ese barbero no trabaja en la fecha seleccionada' }, { status: 409 });
    }
    const workStart = minutesAfterMidnight(workingDay.start);
    const workEnd = workingDay.lastAppointment
      ? (minutesAfterMidnight(workingDay.lastAppointment) ?? -60) + 60
      : workingDay.end
        ? minutesAfterMidnight(workingDay.end)
        : null;
    const startOfDay = startMinutes % 1440;
    const endOfDay = endMinutes % 1440;
    if (
      workStart === null ||
      workEnd === null ||
      startOfDay < workStart ||
      endOfDay > workEnd ||
      endOfDay <= startOfDay
    ) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'El bloqueo debe estar dentro del horario de trabajo' }, { status: 400 });
    }

    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [`flowbook-slot:${barberId}:${date}`]
    );
    const collision = await client.query(
      `SELECT appointment."id"
       FROM "Appointment" appointment
       WHERE appointment."barberId" = $1
         AND appointment."barbershopId" = $2
         AND appointment."status" <> 'CANCELLED'
         AND appointment."startTime" < $4::timestamp
         AND appointment."endTime" > $3::timestamp
       UNION ALL
       SELECT block."id"
       FROM "BarberBlock" block
       WHERE block."barberId" = $1
         AND block."startTime" < $4::timestamp
         AND block."endTime" > $3::timestamp
       LIMIT 1`,
      [barberId, session.shopId, startTime, endTime]
    );
    if (collision.rows.length > 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json(
        { error: 'Ese horario se cruza con una cita o con otro bloqueo' },
        { status: 409 }
      );
    }

    const result = await client.query(
      `INSERT INTO "BarberBlock" (
        "id", "barbershopId", "barberId", "startTime", "endTime", "reason"
       ) VALUES ($1, $2, $3, $4::timestamp, $5::timestamp, $6)
       RETURNING "id"`,
      [`block-${crypto.randomUUID()}`, session.shopId, barberId, startTime, endTime, reason || null]
    );
    await client.query('COMMIT');
    transactionStarted = false;
    return NextResponse.json({ ok: true, id: result.rows[0].id }, { status: 201 });
  } catch (error) {
    if (client && transactionStarted) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('POST /api/admin/blocks rollback error:', rollbackError);
      });
    }
    console.error('POST /api/admin/blocks error:', error);
    return NextResponse.json({ error: 'No se pudo guardar el bloqueo horario' }, { status: 500 });
  } finally {
    client?.release();
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.blockId !== 'string') {
      return NextResponse.json({ error: 'El bloqueo seleccionado no es válido' }, { status: 400 });
    }
    const values: string[] = [body.blockId, session.shopId];
    const barberFilter =
      session.role === 'BARBER' ? `AND "barberId" = $${values.push(session.barberId ?? '')}` : '';
    const result = await db.query(
      `DELETE FROM "BarberBlock"
       WHERE "id" = $1 AND "barbershopId" = $2 ${barberFilter}
       RETURNING "id"`,
      values
    );
    if (result.rows.length === 0) {
      return NextResponse.json({ error: 'No se encontró ese bloqueo' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('DELETE /api/admin/blocks error:', error);
    return NextResponse.json({ error: 'No se pudo eliminar el bloqueo' }, { status: 500 });
  }
}
