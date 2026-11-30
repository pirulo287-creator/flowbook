CREATE TABLE IF NOT EXISTS "AppointmentEvent" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "barbershopId" TEXT NOT NULL,
  "barberId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL CHECK ("eventType" IN (
    'BOOKED', 'RESCHEDULED', 'CANCELLED', 'STATUS_CHANGED', 'PAYMENT_VERIFIED'
  )),
  "startTime" TIMESTAMP(6) NOT NULL,
  "endTime" TIMESTAMP(6) NOT NULL,
  "status" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "AppointmentEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AppointmentEvent_appointmentId_fkey"
    FOREIGN KEY ("appointmentId") REFERENCES "Appointment" ("id") ON DELETE CASCADE,
  CONSTRAINT "AppointmentEvent_barbershopId_fkey"
    FOREIGN KEY ("barbershopId") REFERENCES "Barbershop" ("id") ON DELETE CASCADE,
  CONSTRAINT "AppointmentEvent_barberId_fkey"
    FOREIGN KEY ("barberId") REFERENCES "Barber" ("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "AppointmentEvent_barberId_createdAt_idx"
  ON "AppointmentEvent" ("barberId", "createdAt");
