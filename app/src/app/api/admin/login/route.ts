import { NextRequest, NextResponse } from 'next/server';
import { createSessionToken, setSessionCookie, verifyPassword } from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'La solicitud no es válida' }, { status: 400 });
    }
    const identifier =
      typeof body.identifier === 'string'
        ? body.identifier.trim()
        : typeof body.email === 'string'
          ? body.email.trim()
          : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!identifier || !password) {
      return NextResponse.json({ error: 'Ingresa tu nombre o correo y contraseña' }, { status: 400 });
    }

    const ownerResult = await db.query(
      `SELECT "id" AS "userId", "id" AS "shopId", "passwordHash"
       FROM "Barbershop"
       WHERE lower("ownerEmail") = lower($1)
       LIMIT 1`,
      [identifier]
    );

    if (ownerResult.rows.length > 0) {
      const owner = ownerResult.rows[0];
      if (owner.passwordHash && await verifyPassword(password, owner.passwordHash)) {
        const token = createSessionToken({
          userId: owner.userId,
          shopId: owner.shopId,
          role: 'OWNER',
        });
        const response = NextResponse.json({ ok: true, role: 'OWNER' });
        setSessionCookie(response, token);
        return response;
      }
    }

    const barberResult = await db.query(
      `SELECT "id" AS "userId", "barbershopId" AS "shopId", "id" AS "barberId", "passwordHash"
       FROM "Barber"
       WHERE (lower("name") = lower($1) OR lower("email") = lower($1))
         AND "isActive" = true
       LIMIT 20`,
      [identifier]
    );

    const matchingBarbers = [];
    for (const barber of barberResult.rows) {
      if (barber.passwordHash && await verifyPassword(password, barber.passwordHash)) {
        matchingBarbers.push(barber);
      }
    }
    if (matchingBarbers.length === 1) {
      const barber = matchingBarbers[0];
      const token = createSessionToken({
        userId: barber.userId,
        shopId: barber.shopId,
        barberId: barber.barberId,
        role: 'BARBER',
      });
      const response = NextResponse.json({ ok: true, role: 'BARBER' });
      setSessionCookie(response, token);
      return response;
    }

    return NextResponse.json(
      { error: 'Nombre/correo o contraseña incorrectos. Si hay nombres repetidos, contacta al administrador.' },
      { status: 401 }
    );
  } catch (error) {
    console.error('POST /api/admin/login error:', error);
    return NextResponse.json({ error: 'No se pudo iniciar sesión' }, { status: 500 });
  }
}
