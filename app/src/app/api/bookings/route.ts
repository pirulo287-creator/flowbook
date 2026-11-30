import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { db } from '@/app/lib/db';
import { convertUsdToCurrency, isCurrencyCode } from '@/app/lib/currency';
import {
  BUSINESS_TIME_ZONE,
  currentLocalDateTimeInTimeZone,
  isValidLocalDate,
  localDateTimeString,
  localDateTimeToMinutes,
  localDateTimeToWallClockMilliseconds,
  localWeekday,
} from '@/app/lib/local-time';
import { isAppointmentStartAllowed, isWorkingDay } from '@/app/lib/slots';

const MAX_RECEIPT_SIZE_BYTES = 5 * 1024 * 1024;
const ALLOWED_RECEIPT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
const SLOT_INTERVAL_MINUTES = 60;

function normalizeLocalDateTime(value: string): string {
  return value.replace('T', ' ');
}

export async function GET(req: NextRequest) {
  const barberId = req.nextUrl.searchParams.get('barberId');
  const date = req.nextUrl.searchParams.get('date');
  const magicToken = req.nextUrl.searchParams.get('token');
  if (!barberId || !date || !isValidLocalDate(date)) {
    return NextResponse.json({ error: 'El barbero o la fecha no son válidos' }, { status: 400 });
  }

  try {
    const result = await db.query(
      `SELECT
         'APPOINTMENT' AS "type",
         to_char(appointment."startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "startTime",
         to_char(appointment."endTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "endTime"
       FROM "Appointment" appointment
       JOIN "Barber" barber
         ON barber."id" = appointment."barberId"
        AND barber."barbershopId" = appointment."barbershopId"
       WHERE appointment."barberId" = $1
         AND barber."isActive" = true
         AND appointment."status" <> 'CANCELLED'
         AND (
           $3::text IS NULL OR appointment."id" <> (
             SELECT currentAppointment."id"
             FROM "Appointment" currentAppointment
             WHERE currentAppointment."magicToken" = $3
               AND currentAppointment."barberId" = $1
             LIMIT 1
           )
         )
         AND appointment."startTime" < ($2::date + INTERVAL '1 day')
         AND appointment."endTime" > $2::date
       UNION ALL
       SELECT
         'BLOCK' AS "type",
         to_char(block."startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "startTime",
         to_char(block."endTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "endTime"
       FROM "BarberBlock" block
       WHERE block."barberId" = $1
         AND block."startTime" < ($2::date + INTERVAL '1 day')
         AND block."endTime" > $2::date`,
      [barberId, date, magicToken]
    );

    return NextResponse.json({ busy: result.rows });
  } catch (error) {
    console.error('GET /api/bookings error:', error);
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42P01'
    ) {
      return NextResponse.json(
        { error: 'Faltan tablas necesarias para reservar o notificar. Ejecuta npm run db:apply-barber-blocks-migration, npm run db:apply-appointment-services-migration y npm run db:apply-appointment-events-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42703'
    ) {
      return NextResponse.json(
        { error: 'Faltan migraciones de configuración. Ejecuta npm run db:apply-currency-migration y npm run db:apply-payment-deposit-percentage-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'No se pudieron consultar los horarios' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  let client;
  let transactionStarted = false;
  try {
    const isMultipart = req.headers.get('content-type')?.includes('multipart/form-data') ?? false;
    const body = isMultipart ? await req.formData() : await req.json();
    const getString = (key: string): string | null => {
      const value = isMultipart
        ? (body as FormData).get(key)
        : (body as Record<string, unknown>)[key];
      return typeof value === 'string' ? value : null;
    };

    const slug = getString('slug') || 'barberia-imperio';
    const barberId = getString('barberId');
    const rawServiceIds = isMultipart
      ? (body as FormData).getAll('serviceIds')
      : Array.isArray((body as Record<string, unknown>).serviceIds)
        ? (body as Record<string, unknown>).serviceIds as unknown[]
        : [];
    const serviceIds = rawServiceIds.length > 0 ? rawServiceIds : [getString('serviceId')];
    const startValue = getString('startTime');
    const endValue = getString('endTime');
    const clientName = getString('clientName')?.trim() ?? '';
    const clientPhone = getString('clientPhone')?.trim() ?? '';
    const paymentMethod = getString('paymentMethod') ?? 'TRANSFER';
    const receiptEntry = isMultipart ? (body as FormData).get('receipt') : null;

    if (paymentMethod !== 'TRANSFER' && paymentMethod !== 'CASH') {
      return NextResponse.json({ error: 'Selecciona transferencia o pago en efectivo' }, { status: 400 });
    }
    if (receiptEntry !== null && !(receiptEntry instanceof File)) {
      return NextResponse.json({ error: 'El comprobante no es válido' }, { status: 400 });
    }

    const receipt = receiptEntry instanceof File ? receiptEntry : null;
    if (paymentMethod === 'CASH' && receipt) {
      return NextResponse.json({ error: 'El pago en efectivo no requiere comprobante' }, { status: 400 });
    }
    if (receipt && receipt.size > MAX_RECEIPT_SIZE_BYTES) {
      return NextResponse.json({ error: 'El comprobante no puede superar los 5 MB' }, { status: 413 });
    }
    if (receipt && !ALLOWED_RECEIPT_TYPES.has(receipt.type)) {
      return NextResponse.json(
        { error: 'El comprobante debe ser una imagen JPG, PNG, WEBP o un PDF' },
        { status: 415 }
      );
    }

    if (
      !barberId ||
      !serviceIds.length ||
      serviceIds.some((id) => typeof id !== 'string' || !id.trim()) ||
      new Set(serviceIds).size !== serviceIds.length ||
      !startValue ||
      !endValue ||
      !clientName ||
      !clientPhone
    ) {
      return NextResponse.json({ error: 'Todos los campos de reserva son obligatorios' }, { status: 400 });
    }
    const requestedServiceIds = serviceIds as string[];

    const startTime = normalizeLocalDateTime(startValue);
    const endTime = normalizeLocalDateTime(endValue);
    const startMinutes = localDateTimeToMinutes(startTime);
    const suppliedEndMinutes = localDateTimeToMinutes(endTime);
    const date = startTime.slice(0, 10);
    if (
      startMinutes === null ||
      suppliedEndMinutes === null ||
      !isValidLocalDate(date) ||
      suppliedEndMinutes <= startMinutes
    ) {
      return NextResponse.json({ error: 'La fecha u hora de la reserva no son válidas' }, { status: 400 });
    }
    const requestedStartMilliseconds = localDateTimeToWallClockMilliseconds(startTime);
    const currentTimeMilliseconds = localDateTimeToWallClockMilliseconds(
      currentLocalDateTimeInTimeZone(BUSINESS_TIME_ZONE)
    );
    if (requestedStartMilliseconds === null || currentTimeMilliseconds === null) {
      return NextResponse.json({ error: 'No se pudo validar la hora actual de la barbería' }, { status: 500 });
    }
    if (requestedStartMilliseconds <= currentTimeMilliseconds) {
      return NextResponse.json({ error: 'No se pueden reservar horarios que ya pasaron' }, { status: 409 });
    }

    client = await db.connect();
    await client.query('BEGIN');
    transactionStarted = true;

    const shopResult = await client.query(
      `SELECT "id", "depositPercentage", "paymentCurrency", "exchangeRate"
       FROM "Barbershop"
       WHERE "slug" = $1
       LIMIT 1`,
      [slug]
    );
    if (shopResult.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'Barbería no encontrada' }, { status: 404 });
    }
    const shop = shopResult.rows[0];
    const depositPercentageValue = getString('depositPercentage');
    const depositPercentage = depositPercentageValue === null
      ? Number(shop.depositPercentage)
      : Number(depositPercentageValue);
    if (
      paymentMethod === 'TRANSFER' &&
      ![50, 60, 70, 80, 90, 100].includes(depositPercentage)
    ) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'El anticipo debe ser 50%, 60%, 70%, 80%, 90% o 100%' }, { status: 400 });
    }

    const barberResult = await client.query(
      `SELECT "id", "workingHours"
       FROM "Barber"
       WHERE "id" = $1 AND "barbershopId" = $2 AND "isActive" = true
       LIMIT 1`,
      [barberId, shop.id]
    );
    if (barberResult.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'Barbero no encontrado' }, { status: 404 });
    }

    const serviceResult = await client.query(
      `SELECT "id", "name", "price", "durationMinutes"
       FROM "Service"
       WHERE "id" = ANY($1::text[]) AND "barbershopId" = $2 AND "isActive" = true`,
      [requestedServiceIds, shop.id]
    );
    if (serviceResult.rows.length !== requestedServiceIds.length) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'Uno o más servicios no están disponibles' }, { status: 404 });
    }
    const serviceById = new Map(
      serviceResult.rows.map((service) => [service.id as string, service])
    );
    const services = requestedServiceIds
      .map((id) => serviceById.get(id))
      .filter((service): service is (typeof serviceResult.rows)[number] => service !== undefined);
    if (services.length !== requestedServiceIds.length) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'Uno o más servicios no están disponibles' }, { status: 404 });
    }
    const totalDurationMinutes = services.reduce(
      (total, service) => total + Number(service.durationMinutes),
      0
    );
    const totalPriceUsd = services.reduce((total, service) => total + Number(service.price), 0);
    if (
      !Number.isInteger(totalDurationMinutes) ||
      totalDurationMinutes <= 0 ||
      !Number.isFinite(totalPriceUsd) ||
      totalPriceUsd <= 0
    ) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'No se pudieron validar los servicios seleccionados' }, { status: 400 });
    }

    const weekday = localWeekday(date);
    const workingHours = barberResult.rows[0].workingHours as Record<string, unknown>;
    const day = weekday === null ? null : workingHours[String(weekday)];
    if (!isWorkingDay(day)) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'El barbero no trabaja ese día' }, { status: 409 });
    }

    const slotMinute = ((startMinutes % 1440) + 1440) % 1440;
    if (
      !isAppointmentStartAllowed(
        day,
        slotMinute,
        totalDurationMinutes,
        SLOT_INTERVAL_MINUTES
      ) ||
      suppliedEndMinutes !== startMinutes + totalDurationMinutes
    ) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'La hora no coincide con el horario de trabajo disponible' }, { status: 400 });
    }

    const calculatedEndTime = localDateTimeString(
      date,
      slotMinute + totalDurationMinutes
    );
    if (!calculatedEndTime) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'No se pudo validar la hora final' }, { status: 400 });
    }

    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`flowbook-slot:${barberId}:${date}`]);
    const overlap = await client.query(
      `SELECT appointment."id"
       FROM "Appointment" appointment
       WHERE appointment."barberId" = $1
         AND appointment."barbershopId" = $2
         AND appointment."status" <> 'CANCELLED'
         AND appointment."startTime" <= $3::timestamp
         AND appointment."endTime" > $3::timestamp
       UNION ALL
       SELECT block."id"
       FROM "BarberBlock" block
       WHERE block."barberId" = $1
         AND block."startTime" < $4::timestamp
         AND block."endTime" > $3::timestamp
       LIMIT 1`,
      [barberId, shop.id, startTime, calculatedEndTime]
    );
    if (overlap.rows.length > 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'Ese horario ya no está disponible' }, { status: 409 });
    }

    const clientResult = await client.query(
      `INSERT INTO "Client" ("id", "barbershopId", "name", "phone")
       VALUES ($1, $2, $3, $4)
       ON CONFLICT ("barbershopId", "phone")
       DO UPDATE SET "name" = EXCLUDED."name"
       RETURNING "id"`,
      [`cli-${crypto.randomUUID()}`, shop.id, clientName, clientPhone]
    );

    const appointmentId = `apt-${crypto.randomUUID()}`;
    const magicToken = crypto.randomBytes(16).toString('base64url');
    const paymentCurrency = isCurrencyCode(shop.paymentCurrency) ? shop.paymentCurrency : 'USD';
    const exchangeRate = Number(shop.exchangeRate);
    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return NextResponse.json({ error: 'La tasa de cambio de la barbería no es válida' }, { status: 503 });
    }
    const appointmentStatus = paymentMethod === 'CASH' ? 'CONFIRMED' : 'PENDING_PAYMENT';
    await client.query(
      `INSERT INTO "Appointment" (
        "id", "barbershopId", "barberId", "clientId", "serviceId",
        "startTime", "endTime", "status", "magicToken",
        "serviceName", "serviceDurationMinutes", "servicePriceUsd"
      ) VALUES ($1, $2, $3, $4, $5, $6::timestamp, $7::timestamp, $8, $9, $10, $11, $12)`,
      [
        appointmentId,
        shop.id,
        barberId,
        clientResult.rows[0].id,
        services[0].id,
        startTime,
        calculatedEndTime,
        appointmentStatus,
        magicToken,
        services.map((service) => service.name).join(', '),
        totalDurationMinutes,
        totalPriceUsd,
      ]
    );
    for (const service of services) {
      await client.query(
        `INSERT INTO "AppointmentService" (
          "appointmentId", "serviceId", "serviceName", "durationMinutes", "priceUsd"
        ) VALUES ($1, $2, $3, $4, $5)`,
        [
          appointmentId,
          service.id,
          service.name,
          Number(service.durationMinutes),
          Number(service.price),
        ]
      );
    }

    const totalAmount = convertUsdToCurrency(
      totalPriceUsd,
      paymentCurrency,
      exchangeRate
    );
    const depositAmount = paymentMethod === 'CASH'
      ? totalAmount
      : convertUsdToCurrency(
          (totalPriceUsd * depositPercentage) / 100,
          paymentCurrency,
          exchangeRate
        );
    const receiptUrl = receipt
      ? `data:${receipt.type};base64,${Buffer.from(await receipt.arrayBuffer()).toString('base64')}`
      : null;
    await client.query(
      `INSERT INTO "Payment" (
        "id", "appointmentId", "amount", "currency", "exchangeRate", "method",
        "depositPercentage", "verified", "receiptUrl"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8)`,
      [
        `pay-${crypto.randomUUID()}`,
        appointmentId,
        depositAmount,
        paymentCurrency,
        exchangeRate,
        paymentMethod,
        paymentMethod === 'CASH' ? null : depositPercentage,
        receiptUrl,
      ]
    );
    await client.query(
      `INSERT INTO "AppointmentEvent" (
        "id", "appointmentId", "barbershopId", "barberId", "eventType",
        "startTime", "endTime", "status"
       ) VALUES ($1, $2, $3, $4, 'BOOKED', $5::timestamp, $6::timestamp, $7)`,
      [
        `event-${crypto.randomUUID()}`,
        appointmentId,
        shop.id,
        barberId,
        startTime,
        calculatedEndTime,
        appointmentStatus,
      ]
    );

    await client.query('COMMIT');
    transactionStarted = false;
    return NextResponse.json(
      {
        ok: true,
        appointmentId,
        magicToken,
        depositAmount,
        currency: paymentCurrency,
        exchangeRate,
        paymentMethod,
        depositPercentage: paymentMethod === 'CASH' ? null : depositPercentage,
        status: appointmentStatus,
      },
      { status: 201 }
    );
  } catch (error) {
    if (client && transactionStarted) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('POST /api/bookings rollback error:', rollbackError);
      });
    }
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
      return NextResponse.json({ error: 'No se pudo guardar la reserva por un dato duplicado' }, { status: 409 });
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42703'
    ) {
      return NextResponse.json(
        { error: 'Falta actualizar la configuración de moneda. Ejecuta npm run db:apply-currency-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42P01'
    ) {
      return NextResponse.json(
        { error: 'Falta crear la tabla de disponibilidad. Ejecuta npm run db:apply-barber-blocks-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    console.error('POST /api/bookings error:', error);
    return NextResponse.json({ error: 'Error al guardar la reserva' }, { status: 500 });
  } finally {
    client?.release();
  }
}
