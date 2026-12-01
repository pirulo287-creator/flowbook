import { randomBytes, scryptSync } from 'node:crypto';
import { Pool } from 'pg';

async function bootstrapAdmin() {
  if (process.env.FLOWBOOK_ADMIN_BOOTSTRAP_TARGET !== 'production') {
    throw new Error('Define FLOWBOOK_ADMIN_BOOTSTRAP_TARGET=production para continuar.');
  }
  if (process.env.FLOWBOOK_ADMIN_REPLACE_OWNER !== 'true') {
    throw new Error('Define FLOWBOOK_ADMIN_REPLACE_OWNER=true para confirmar el reemplazo.');
  }

  const email = process.env.FLOWBOOK_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Define FLOWBOOK_ADMIN_EMAIL con un correo válido.');
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('Vercel no proporcionó DATABASE_URL para el entorno de producción.');
  }

  const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false },
  });

  try {
    await pool.query('BEGIN');
    const shops = await pool.query(
      `SELECT "id", "ownerEmail"
       FROM "Barbershop"
       ORDER BY "createdAt"
       LIMIT 2
       FOR UPDATE`
    );
    if (shops.rows.length !== 1) {
      throw new Error(
        `Se esperaba exactamente una barbería y se encontraron ${shops.rows.length > 1 ? 'varias' : 'ninguna'}. No se hicieron cambios.`
      );
    }

    const barberEmail = await pool.query(
      `SELECT EXISTS (
         SELECT 1 FROM "Barber" WHERE lower("email") = $1
       ) AS "exists"`,
      [email]
    );
    if (barberEmail.rows[0].exists) {
      throw new Error('Ese correo ya pertenece a un barbero. No se hicieron cambios.');
    }

    const password = randomBytes(24).toString('base64url');
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 64).toString('hex');
    const passwordHash = `scrypt$${salt}$${hash}`;

    await pool.query(
      `UPDATE "Barbershop"
       SET "ownerEmail" = $1, "passwordHash" = $2
       WHERE "id" = $3`,
      [email, passwordHash, shops.rows[0].id]
    );
    await pool.query('COMMIT');

    console.log('Acceso de administrador configurado. Guarda esta contraseña:');
    console.log(`Correo: ${email}`);
    console.log(`Contraseña: ${password}`);
  } catch (error) {
    await pool.query('ROLLBACK');
    throw error;
  } finally {
    await pool.end();
  }
}

bootstrapAdmin().catch((error) => {
  console.error(
    'No se pudo configurar el administrador:',
    error instanceof Error ? error.message : 'error desconocido'
  );
  process.exitCode = 1;
});
