CREATE TABLE IF NOT EXISTS "BarberBlock" (
  "id" TEXT PRIMARY KEY,
  "barbershopId" TEXT NOT NULL REFERENCES "Barbershop"("id") ON DELETE CASCADE,
  "barberId" TEXT NOT NULL REFERENCES "Barber"("id") ON DELETE CASCADE,
  "startTime" TIMESTAMP(3) NOT NULL,
  "endTime" TIMESTAMP(3) NOT NULL,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BarberBlock_startTime_before_endTime" CHECK ("startTime" < "endTime")
);

CREATE INDEX IF NOT EXISTS "BarberBlock_barberId_startTime_endTime_idx"
  ON "BarberBlock" ("barberId", "startTime", "endTime");
