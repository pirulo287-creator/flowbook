import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';
import { isValidLocalDate } from '@/app/lib/local-time';

export async function GET(req: NextRequest) {
  const session = getSessionFromRequest(req);
  const params = new URL(req.url).searchParams;
  try {
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }

    const date = params.get('date');
    const startDate = params.get('startDate');
    const endDate = params.get('endDate');
    const isRange = Boolean(startDate || endDate);
    if (
      (isRange && (!startDate || !endDate || !isValidLocalDate(startDate) || !isValidLocalDate(endDate))) ||
      (!isRange && (!date || !isValidLocalDate(date))) ||
      (isRange && startDate! >= endDate!)
    ) {
      return NextResponse.json({ error: 'La fecha o el rango no son válidos' }, { status: 400 });
    }

    const values: string[] = [session.shopId];
    let dateFilter: string;
    if (isRange) {
      values.push(startDate!, endDate!);
      dateFilter = `appointment."startTime" >= $2::date AND appointment."startTime" < $3::date`;
    } else {
      values.push(date!);
      dateFilter = `appointment."startTime" >= $2::date AND appointment."startTime" < ($2::date + INTERVAL '1 day')`;
    }
    let barberFilter = '';
    if (session.role === 'BARBER') {
      values.push(session.barberId!);
      barberFilter = `AND appointment."barberId" = $${values.length}`;
    } else {
      const barberId = params.get('barberId');
      if (barberId) {
        values.push(barberId);
        barberFilter = `AND appointment."barberId" = $${values.length}`;
      }
    }

    const result = await db.query(
      `SELECT
         appointment."id",
         to_char(appointment."startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "startTime",
         to_char(appointment."endTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "endTime",
         appointment."status",
         client."name" AS "clientName",
         client."phone" AS "clientPhone",
         barber."id" AS "barberId",
         barber."name" AS "barberName",
         barber."whatsappPhone" AS "barberWhatsappPhone",
         COALESCE(appointment."serviceName", service."name") AS "serviceName",
         COALESCE(appointment."serviceDurationMinutes", service."durationMinutes") AS "durationMinutes",
         COALESCE(appointment."servicePriceUsd", service."price") AS "servicePriceUsd",
         payment."amount" AS "depositAmount",
         payment."currency" AS "depositCurrency",
         payment."exchangeRate",
         payment."method" AS "paymentMethod",
         payment."depositPercentage",
         payment."verified" AS "paymentVerified",
         (payment."receiptUrl" IS NOT NULL) AS "hasReceipt"
       FROM "Appointment" appointment
       JOIN "Client" client ON client."id" = appointment."clientId"
       JOIN "Barber" barber ON barber."id" = appointment."barberId"
       JOIN "Service" service ON service."id" = appointment."serviceId"
       LEFT JOIN "Payment" payment ON payment."appointmentId" = appointment."id"
       WHERE appointment."barbershopId" = $1
         AND ${dateFilter}
         ${barberFilter}
       ORDER BY appointment."startTime"`,
      values
    );

    return NextResponse.json({
      appointments: result.rows.map((appointment) => ({
        ...appointment,
        depositAmount: appointment.depositAmount === null ? null : Number(appointment.depositAmount),
        depositPercentage:
          appointment.depositPercentage === null ? null : Number(appointment.depositPercentage),
        servicePriceUsd: Number(appointment.servicePriceUsd),
        exchangeRate: Number(appointment.exchangeRate ?? 1),
        depositCurrency: appointment.depositCurrency === 'VES' ? 'VES' : 'USD',
        hasReceipt:
          appointment.hasReceipt &&
          (session.role === 'OWNER' || appointment.barberId === session.barberId),
      })),
    });
  } catch (error) {
    console.error('GET /api/admin/appointments error:', error);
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
    return NextResponse.json({ error: 'No se pudieron cargar las citas' }, { status: 500 });
  }
}
