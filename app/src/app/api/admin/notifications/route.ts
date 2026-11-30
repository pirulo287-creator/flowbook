import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }
    if (session.role !== 'BARBER' || !session.barberId) {
      return NextResponse.json(
        { error: 'Las notificaciones de citas están disponibles para barberos' },
        { status: 403 }
      );
    }

    const sinceValue = req.nextUrl.searchParams.get('since') ?? '';
    const cursorParts = sinceValue.split('|');
    const sinceTimestamp = cursorParts[0];
    const sinceEventId = cursorParts[1] ?? '';
    const sinceTime = Date.parse(sinceTimestamp);
    if (
      Number.isNaN(sinceTime) ||
      sinceTime > Date.now() ||
      cursorParts.length > 2
    ) {
      return NextResponse.json({ error: 'El cursor de notificaciones no es válido' }, { status: 400 });
    }

    const cursorResult = await db.query(
      `SELECT to_char(
         clock_timestamp() AT TIME ZONE 'UTC',
         'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
       ) AS "cursor"`
    );
    const cursor = cursorResult.rows[0].cursor as string;
    const result = await db.query(
      `SELECT
         event."id" AS "eventId",
         event."eventType",
         event."status" AS "statusAtEvent",
         to_char(event."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "eventCursor",
         appointment."id",
         to_char(event."startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "startTime",
         client."name" AS "clientName",
         client."phone" AS "clientPhone",
         COALESCE(appointment."serviceName", service."name") AS "serviceName",
         COALESCE(appointment."serviceDurationMinutes", service."durationMinutes") AS "durationMinutes",
         COALESCE(appointment."servicePriceUsd", service."price") AS "servicePriceUsd",
         barber."whatsappPhone" AS "barberWhatsappPhone",
         payment."amount" AS "depositAmount",
         payment."currency" AS "depositCurrency",
         payment."exchangeRate",
         payment."method" AS "paymentMethod",
         payment."depositPercentage",
         payment."verified" AS "paymentVerified",
         (payment."receiptUrl" IS NOT NULL) AS "hasReceipt"
       FROM "Appointment" appointment
       JOIN "AppointmentEvent" event
         ON event."appointmentId" = appointment."id"
        AND event."barbershopId" = appointment."barbershopId"
       JOIN "Client" client ON client."id" = appointment."clientId"
       JOIN "Barber" barber
         ON barber."id" = appointment."barberId"
        AND barber."barbershopId" = appointment."barbershopId"
       JOIN "Service" service ON service."id" = appointment."serviceId"
       LEFT JOIN "Payment" payment ON payment."appointmentId" = appointment."id"
       WHERE event."barbershopId" = $1
         AND event."barberId" = $2
         AND (
           event."createdAt" > $3::timestamptz
           OR (event."createdAt" = $3::timestamptz AND event."id" > $4)
         )
         AND event."createdAt" <= $5::timestamptz
       ORDER BY event."createdAt", event."id"
       LIMIT 50`,
      [session.shopId, session.barberId, sinceTimestamp, sinceEventId, cursor]
    );

    const lastEvent = result.rows[result.rows.length - 1];
    const nextCursor =
      result.rows.length === 50 && lastEvent
        ? `${lastEvent.eventCursor}|${lastEvent.eventId}`
        : `${cursor}|`;
    return NextResponse.json({
      notifications: result.rows.map((appointment) => ({
        ...appointment,
        depositAmount:
          appointment.depositAmount === null ? null : Number(appointment.depositAmount),
        depositCurrency: appointment.depositCurrency === 'VES' ? 'VES' : 'USD',
        depositPercentage:
          appointment.depositPercentage === null ? null : Number(appointment.depositPercentage),
        servicePriceUsd: Number(appointment.servicePriceUsd),
        exchangeRate: Number(appointment.exchangeRate ?? 1),
      })),
      nextCursor,
    });
  } catch (error) {
    console.error('GET /api/admin/notifications error:', error);
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42703'
    ) {
      return NextResponse.json(
        { error: 'Faltan columnas de configuración. Ejecuta npm run db:apply-barber-payment-details-migration y npm run db:apply-payment-deposit-percentage-migration desde la carpeta app.' },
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
        { error: 'Falta la tabla de notificaciones. Ejecuta npm run db:apply-appointment-events-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'No se pudieron consultar las notificaciones' }, { status: 500 });
  }
}
