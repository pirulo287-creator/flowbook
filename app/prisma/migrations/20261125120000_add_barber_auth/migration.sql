ALTER TABLE "Barber"
  ADD COLUMN IF NOT EXISTS "email" TEXT,
  ADD COLUMN IF NOT EXISTS "passwordHash" TEXT;

ALTER TABLE "Barbershop"
  ADD COLUMN IF NOT EXISTS "passwordHash" TEXT,
  ADD COLUMN IF NOT EXISTS "managementSetupComplete" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS "Barber_email_key"
  ON "Barber" ("email");
