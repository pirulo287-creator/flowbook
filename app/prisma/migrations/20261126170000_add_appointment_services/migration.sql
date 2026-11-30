CREATE TABLE IF NOT EXISTS "AppointmentService" (
  "appointmentId" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  "serviceName" TEXT NOT NULL,
  "durationMinutes" INTEGER NOT NULL,
  "priceUsd" DECIMAL(10, 2) NOT NULL,
  CONSTRAINT "AppointmentService_pkey" PRIMARY KEY ("appointmentId", "serviceId"),
  CONSTRAINT "AppointmentService_appointmentId_fkey"
    FOREIGN KEY ("appointmentId") REFERENCES "Appointment" ("id") ON DELETE CASCADE,
  CONSTRAINT "AppointmentService_serviceId_fkey"
    FOREIGN KEY ("serviceId") REFERENCES "Service" ("id")
);

CREATE INDEX IF NOT EXISTS "AppointmentService_serviceId_idx"
  ON "AppointmentService" ("serviceId");

INSERT INTO "AppointmentService" (
  "appointmentId", "serviceId", "serviceName", "durationMinutes", "priceUsd"
)
SELECT
  appointment."id",
  service."id",
  COALESCE(appointment."serviceName", service."name"),
  COALESCE(appointment."serviceDurationMinutes", service."durationMinutes"),
  COALESCE(appointment."servicePriceUsd", service."price")
FROM "Appointment" appointment
JOIN "Service" service ON service."id" = appointment."serviceId"
ON CONFLICT ("appointmentId", "serviceId") DO NOTHING;
