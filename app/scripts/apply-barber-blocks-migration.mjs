import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import { Pool } from 'pg';

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { loadEnvConfig } = nextEnv;

async function applyBarberBlocksMigration() {
  loadEnvConfig(projectDirectory);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL no está configurada en el entorno ni en .env');
  }

  const migrationPath = path.join(
    projectDirectory,
    'prisma',
    'migrations',
    '20261126120000_add_barber_blocks',
    'migration.sql'
  );
  const migrationSql = await readFile(migrationPath, 'utf8');
  const pool = new Pool({ connectionString, ssl: { rejectUnauthorized: false } });

  try {
    await pool.query(migrationSql);
    console.log('Migración de bloqueos de barberos aplicada correctamente.');
  } finally {
    await pool.end();
  }
}

applyBarberBlocksMigration().catch((error) => {
  console.error(
    'No se pudo aplicar la migración de bloqueos:',
    error instanceof Error ? error.message : 'error desconocido'
  );
  process.exitCode = 1;
});
