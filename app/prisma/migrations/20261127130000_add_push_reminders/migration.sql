CREATE TABLE IF NOT EXISTS "PushSubscription" (
  "id" TEXT PRIMARY KEY,
  "endpoint" TEXT NOT NULL,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "role" TEXT NOT NULL CHECK ("role" IN ('CLIENT', 'BARBER')),
  "barbershopId" TEXT NOT NULL REFERENCES "Barbershop"("id") ON DELETE CASCADE,
  "barberId" TEXT REFERENCES "Barber"("id") ON DELETE CASCADE,
  "appointmentId" TEXT REFERENCES "Appointment"("id") ON DELETE CASCADE,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "PushSubscription_role_target_check" CHECK (
    ("role" = 'CLIENT' AND "appointmentId" IS NOT NULL AND "barberId" IS NULL)
    OR ("role" = 'BARBER' AND "barberId" IS NOT NULL AND "appointmentId" IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "PushSubscription_endpoint_appointmentId_key"
  ON "PushSubscription" ("endpoint", "appointmentId");
CREATE UNIQUE INDEX IF NOT EXISTS "PushSubscription_endpoint_barberId_key"
  ON "PushSubscription" ("endpoint", "barberId");
CREATE INDEX IF NOT EXISTS "PushSubscription_barberId_role_idx"
  ON "PushSubscription" ("barberId", "role");
CREATE INDEX IF NOT EXISTS "PushSubscription_appointmentId_role_idx"
  ON "PushSubscription" ("appointmentId", "role");

CREATE TABLE IF NOT EXISTS "AppointmentReminderDelivery" (
  "appointmentId" TEXT NOT NULL REFERENCES "Appointment"("id") ON DELETE CASCADE,
  "scheduledStartTime" TIMESTAMP(6) NOT NULL,
  "reminderType" TEXT NOT NULL CHECK ("reminderType" IN ('ONE_HOUR', 'AT_TIME')),
  "subscriptionId" TEXT NOT NULL REFERENCES "PushSubscription"("id") ON DELETE CASCADE,
  "sentAt" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY ("appointmentId", "scheduledStartTime", "reminderType", "subscriptionId")
);
