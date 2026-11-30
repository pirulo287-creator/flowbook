ALTER TABLE "Barbershop"
  ADD COLUMN IF NOT EXISTS "paymentCurrency" TEXT NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS "exchangeRate" DECIMAL(14, 4) NOT NULL DEFAULT 1;

ALTER TABLE "Appointment"
  ADD COLUMN IF NOT EXISTS "serviceName" TEXT,
  ADD COLUMN IF NOT EXISTS "serviceDurationMinutes" INTEGER,
  ADD COLUMN IF NOT EXISTS "servicePriceUsd" DECIMAL(10, 2);

UPDATE "Appointment" appointment
SET
  "serviceName" = COALESCE(appointment."serviceName", service."name"),
  "serviceDurationMinutes" = COALESCE(appointment."serviceDurationMinutes", service."durationMinutes"),
  "servicePriceUsd" = COALESCE(appointment."servicePriceUsd", service."price")
FROM "Service" service
WHERE appointment."serviceId" = service."id"
  AND (
    appointment."serviceName" IS NULL
    OR appointment."serviceDurationMinutes" IS NULL
    OR appointment."servicePriceUsd" IS NULL
  );

ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS "exchangeRate" DECIMAL(14, 4) NOT NULL DEFAULT 1;
