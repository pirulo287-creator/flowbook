import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import { Pool } from 'pg';

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { loadEnvConfig } = nextEnv;

async function applyAppointmentServicesMigration() {
  loadEnvConfig(projectDirectory);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL no está configurada en el entorno ni en .env');
  }

  const migrationPath = path.join(
    projectDirectory,
    'prisma',
    'migrations',
    '20261126170000_add_appointment_services',
    'migration.sql'
  );
  const migrationSql = await readFile(migrationPath, 'utf8');
  const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false },
  });

  try {
    await pool.query(migrationSql);
    console.log('Servicios múltiples por cita habilitados correctamente.');
  } finally {
    await pool.end();
  }
}

applyAppointmentServicesMigration().catch((error) => {
  console.error(
    'No se pudo aplicar la migración de servicios por cita:',
    error instanceof Error ? error.message : 'error desconocido'
  );
  process.exitCode = 1;
});
