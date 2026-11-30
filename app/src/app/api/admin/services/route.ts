import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSessionFromRequest } from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';

function isValidServiceDetails(body: Record<string, unknown>) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const price = Number(body.price);
  const durationMinutes = Number(body.durationMinutes);
  return (
    name.length > 0 &&
    name.length <= 100 &&
    description.length <= 500 &&
    Number.isFinite(price) &&
    price > 0 &&
    price <= 99999999.99 &&
    Number.isInteger(durationMinutes) &&
    durationMinutes >= 5 &&
    durationMinutes <= 600
  );
}

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }
    if (session.role !== 'OWNER') {
      return NextResponse.json({ error: 'Solo el administrador puede gestionar servicios' }, { status: 403 });
    }

    const result = await db.query(
      `SELECT "id", "name", "description", "price", "durationMinutes", "isActive"
       FROM "Service"
       WHERE "barbershopId" = $1
       ORDER BY "name"`,
      [session.shopId]
    );
    return NextResponse.json({
      services: result.rows.map((service) => ({
        ...service,
        price: Number(service.price),
        durationMinutes: Number(service.durationMinutes),
      })),
    });
  } catch (error) {
    console.error('GET /api/admin/services error:', error);
    return NextResponse.json({ error: 'No se pudieron cargar los servicios' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }
    if (session.role !== 'OWNER') {
      return NextResponse.json({ error: 'Solo el administrador puede agregar servicios' }, { status: 403 });
    }

    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body) || !isValidServiceDetails(body)) {
      return NextResponse.json(
        { error: 'Ingresa nombre, precio en USD y duración válidos para el servicio.' },
        { status: 400 }
      );
    }

    const name = body.name.trim();
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const price = Math.round(Number(body.price) * 100) / 100;
    const durationMinutes = Number(body.durationMinutes);
    const result = await db.query(
      `INSERT INTO "Service" (
        "id", "barbershopId", "name", "description", "price", "durationMinutes", "isActive"
       ) VALUES ($1, $2, $3, $4, $5, $6, true)
       RETURNING "id", "name", "description", "price", "durationMinutes", "isActive"`,
      [
        `srv-${crypto.randomUUID()}`,
        session.shopId,
        name,
        description || null,
        price,
        durationMinutes,
      ]
    );

    return NextResponse.json(
      { service: { ...result.rows[0], price: Number(result.rows[0].price) } },
      { status: 201 }
    );
  } catch (error) {
    console.error('POST /api/admin/services error:', error);
    return NextResponse.json({ error: 'No se pudo crear el servicio' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }
    if (session.role !== 'OWNER') {
      return NextResponse.json({ error: 'Solo el administrador puede editar servicios' }, { status: 403 });
    }

    const body = await req.json();
    const serviceId = typeof body?.serviceId === 'string' ? body.serviceId : '';
    if (!body || typeof body !== 'object' || Array.isArray(body) || !serviceId) {
      return NextResponse.json({ error: 'El servicio indicado no es válido' }, { status: 400 });
    }

    if (typeof body.isActive === 'boolean') {
      const result = await db.query(
        `UPDATE "Service"
         SET "isActive" = $1
         WHERE "id" = $2 AND "barbershopId" = $3
         RETURNING "id", "name", "description", "price", "durationMinutes", "isActive"`,
        [body.isActive, serviceId, session.shopId]
      );
      if (result.rows.length === 0) {
        return NextResponse.json({ error: 'No se encontró ese servicio en tu barbería' }, { status: 404 });
      }
      return NextResponse.json({
        service: {
          ...result.rows[0],
          price: Number(result.rows[0].price),
          durationMinutes: Number(result.rows[0].durationMinutes),
        },
      });
    }

    if (!isValidServiceDetails(body)) {
      return NextResponse.json(
        { error: 'Ingresa nombre, descripción, precio y duración válidos para el servicio.' },
        { status: 400 }
      );
    }

    const name = body.name.trim();
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const price = Math.round(Number(body.price) * 100) / 100;
    const durationMinutes = Number(body.durationMinutes);
    const result = await db.query(
      `UPDATE "Service"
       SET "name" = $1, "description" = $2, "price" = $3, "durationMinutes" = $4
       WHERE "id" = $5 AND "barbershopId" = $6
       RETURNING "id", "name", "description", "price", "durationMinutes", "isActive"`,
      [name, description || null, price, durationMinutes, serviceId, session.shopId]
    );
    if (result.rows.length === 0) {
      return NextResponse.json({ error: 'No se encontró ese servicio en tu barbería' }, { status: 404 });
    }

    return NextResponse.json({
      service: {
        ...result.rows[0],
        price: Number(result.rows[0].price),
        durationMinutes: Number(result.rows[0].durationMinutes),
      },
    });
  } catch (error) {
    console.error('PATCH /api/admin/services error:', error);
    return NextResponse.json({ error: 'No se pudo actualizar el precio' }, { status: 500 });
  }
}
