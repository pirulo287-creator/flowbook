import { NextRequest, NextResponse } from 'next/server';
import { sendNotification, type PushSubscription as WebPushSubscription } from 'web-push';
import { db } from '@/app/lib/db';
import { configureWebPush } from '@/app/lib/web-push';

interface ReminderRow {
  appointmentId: string;
  startTime: string;
  reminderType: 'ONE_HOUR' | 'AT_TIME';
  magicToken: string;
  clientName: string;
  barberName: string;
  serviceName: string;
  shopName: string;
  subscriptionId: string;
  role: 'CLIENT' | 'BARBER';
  endpoint: string;
  p256dh: string;
  auth: string;
}

function isExpiredSubscriptionError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'statusCode' in error &&
    (error.statusCode === 404 || error.statusCode === 410)
  );
}

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET no está configurado' }, { status: 503 });
  }
  if (req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  let client;
  let lockAcquired = false;
  try {
    configureWebPush();
    client = await db.connect();
    const lock = await client.query(
      'SELECT pg_try_advisory_lock(728194260) AS "acquired"'
    );
    lockAcquired = lock.rows[0].acquired === true;
    if (!lockAcquired) return NextResponse.json({ ok: true, skipped: true });

    const due = await client.query<ReminderRow>(
      `WITH local_clock AS (
         SELECT timezone('America/Caracas', clock_timestamp()) AS "now"
       ),
       due_appointments AS (
         SELECT
           appointment."id",
           appointment."startTime",
           appointment."magicToken",
           appointment."clientId",
           appointment."barberId",
           appointment."barbershopId",
           appointment."serviceId",
           appointment."serviceName",
           CASE
             WHEN appointment."startTime" <= local_clock."now"
               THEN 'AT_TIME'
             ELSE 'ONE_HOUR'
           END AS "reminderType"
         FROM "Appointment" appointment
         CROSS JOIN local_clock
         WHERE appointment."status" IN ('CONFIRMED', 'PENDING_PAYMENT')
           AND (
             (
               appointment."startTime" > local_clock."now" + INTERVAL '58 minutes'
               AND appointment."startTime" <= local_clock."now" + INTERVAL '61 minutes'
             )
             OR (
               appointment."startTime" <= local_clock."now"
               AND appointment."startTime" > local_clock."now" - INTERVAL '10 minutes'
             )
           )
       )
       SELECT
         appointment."id" AS "appointmentId",
         to_char(appointment."startTime", 'YYYY-MM-DD"T"HH24:MI:SS') AS "startTime",
         appointment."reminderType",
         appointment."magicToken",
         client."name" AS "clientName",
         barber."name" AS "barberName",
         COALESCE(appointment."serviceName", service."name") AS "serviceName",
         shop."name" AS "shopName",
         subscription."id" AS "subscriptionId",
         subscription."role",
         subscription."endpoint",
         subscription."p256dh",
         subscription."auth"
       FROM due_appointments appointment
       JOIN "Client" client
         ON client."id" = appointment."clientId"
        AND client."barbershopId" = appointment."barbershopId"
       JOIN "Barber" barber
         ON barber."id" = appointment."barberId"
        AND barber."barbershopId" = appointment."barbershopId"
       JOIN "Service" service ON service."id" = appointment."serviceId"
       JOIN "Barbershop" shop ON shop."id" = appointment."barbershopId"
       JOIN "PushSubscription" subscription
         ON subscription."barbershopId" = appointment."barbershopId"
        AND (
          (subscription."role" = 'CLIENT' AND subscription."appointmentId" = appointment."id")
          OR (subscription."role" = 'BARBER' AND subscription."barberId" = appointment."barberId")
        )
       WHERE NOT EXISTS (
         SELECT 1
         FROM "AppointmentReminderDelivery" delivery
         WHERE delivery."appointmentId" = appointment."id"
           AND delivery."scheduledStartTime" = appointment."startTime"
           AND delivery."reminderType" = appointment."reminderType"
           AND delivery."subscriptionId" = subscription."id"
       )
       ORDER BY appointment."startTime", subscription."role"`
    );

    let sent = 0;
    let failed = 0;
    for (const reminder of due.rows) {
      const startLabel = reminder.startTime.replace('T', ' ').slice(0, 16);
      const isAtTime = reminder.reminderType === 'AT_TIME';
      const body =
        reminder.role === 'CLIENT'
          ? isAtTime
            ? `Tu cita con ${reminder.barberName} en ${reminder.shopName} es ahora. Servicio: ${reminder.serviceName}.`
            : `Tu cita con ${reminder.barberName} es en 1 hora (${startLabel}). Servicio: ${reminder.serviceName}.`
          : isAtTime
            ? `Tu siguiente cita es ahora: ${reminder.clientName}, ${reminder.serviceName}.`
            : `En 1 hora: ${reminder.clientName}, ${reminder.serviceName} (${startLabel}).`;
      const payload = JSON.stringify({
        title: isAtTime ? 'Tu cita es ahora' : 'Recordatorio de cita',
        body,
        tag: `${reminder.appointmentId}-${reminder.reminderType}`,
        url:
          reminder.role === 'CLIENT'
            ? `/cita/${encodeURIComponent(reminder.magicToken)}`
            : '/barbero',
      });
      const subscription: WebPushSubscription = {
        endpoint: reminder.endpoint,
        keys: { p256dh: reminder.p256dh, auth: reminder.auth },
      };

      try {
        await sendNotification(subscription, payload, { TTL: 300, urgency: 'high' });
        await client.query(
          `INSERT INTO "AppointmentReminderDelivery" (
             "appointmentId", "scheduledStartTime", "reminderType", "subscriptionId"
           ) VALUES ($1, $2::timestamp, $3, $4)
           ON CONFLICT DO NOTHING`,
          [
            reminder.appointmentId,
            reminder.startTime.replace('T', ' '),
            reminder.reminderType,
            reminder.subscriptionId,
          ]
        );
        sent += 1;
      } catch (error) {
        if (isExpiredSubscriptionError(error)) {
          await client.query(
            `DELETE FROM "PushSubscription" WHERE "id" = $1`,
            [reminder.subscriptionId]
          );
        } else {
          failed += 1;
          console.error('Appointment push delivery failed:', {
            appointmentId: reminder.appointmentId,
            reminderType: reminder.reminderType,
            role: reminder.role,
            error,
          });
        }
      }
    }

    return NextResponse.json({ ok: failed === 0, sent, failed });
  } catch (error) {
    console.error('GET /api/cron/appointment-reminders error:', error);
    return NextResponse.json({ error: 'No se pudieron enviar los recordatorios' }, { status: 500 });
  } finally {
    if (client && lockAcquired) {
      await client.query('SELECT pg_advisory_unlock(728194260)').catch((error: unknown) => {
        console.error('Could not release reminder lock:', error);
      });
    }
    client?.release();
  }
}
