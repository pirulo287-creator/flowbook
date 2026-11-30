import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import { Pool } from 'pg';

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { loadEnvConfig } = nextEnv;

async function applyAdminMigration() {
  loadEnvConfig(projectDirectory);

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL no está configurada en el entorno ni en .env');
  }

  const migrationPath = path.join(
    projectDirectory,
    'prisma',
    'migrations',
    '20261125120000_add_barber_auth',
    'migration.sql'
  );
  const migrationSql = await readFile(migrationPath, 'utf8');
  const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false },
  });

  try {
    await pool.query(migrationSql);
    console.log('Migración aplicada correctamente. Ya puedes recargar /admin.');
  } finally {
    await pool.end();
  }
}

applyAdminMigration().catch((error) => {
  console.error(
    'No se pudo aplicar la migración:',
    error instanceof Error ? error.message : 'error desconocido'
  );
  process.exitCode = 1;
});
