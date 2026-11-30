import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import { Pool } from 'pg';

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { loadEnvConfig } = nextEnv;

async function applyPaymentDepositPercentageMigration() {
  loadEnvConfig(projectDirectory);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL no está configurada en el entorno ni en .env');
  }

  const migrationPath = path.join(
    projectDirectory,
    'prisma',
    'migrations',
    '20261126160000_add_payment_deposit_percentage',
    'migration.sql'
  );
  const migrationSql = await readFile(migrationPath, 'utf8');
  const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false },
  });

  try {
    await pool.query(migrationSql);
    console.log('Porcentaje de anticipo por cita habilitado correctamente.');
  } finally {
    await pool.end();
  }
}

applyPaymentDepositPercentageMigration().catch((error) => {
  console.error(
    'No se pudo aplicar la migración del porcentaje de anticipo:',
    error instanceof Error ? error.message : 'error desconocido'
  );
  process.exitCode = 1;
});
