import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';
import { isCurrencyCode } from '@/app/lib/currency';

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }
    if (session.role !== 'OWNER') {
      return NextResponse.json({ error: 'Solo el administrador puede ver esta configuración' }, { status: 403 });
    }

    const result = await db.query(
      `SELECT "paymentCurrency", "exchangeRate", "depositPercentage", "address", "latitude", "longitude"
       FROM "Barbershop"
       WHERE "id" = $1`,
      [session.shopId]
    );
    if (result.rows.length === 0) {
      return NextResponse.json({ error: 'No se encontró la barbería' }, { status: 404 });
    }

    return NextResponse.json({
      paymentCurrency: result.rows[0].paymentCurrency,
      exchangeRate: Number(result.rows[0].exchangeRate),
      depositPercentage: Number(result.rows[0].depositPercentage),
      address: result.rows[0].address ?? '',
      latitude: result.rows[0].latitude === null ? null : Number(result.rows[0].latitude),
      longitude: result.rows[0].longitude === null ? null : Number(result.rows[0].longitude),
    });
  } catch (error) {
    console.error('GET /api/admin/settings error:', error);
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42703'
    ) {
      return NextResponse.json(
        { error: 'Falta ejecutar npm run db:apply-currency-migration y npm run db:apply-map-location-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'No se pudo cargar la configuración de moneda' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }
    if (session.role !== 'OWNER') {
      return NextResponse.json({ error: 'Solo el administrador puede cambiar la moneda' }, { status: 403 });
    }

    const body = await req.json();
    const paymentCurrency = body?.paymentCurrency;
    const exchangeRate = Number(body?.exchangeRate);
    const depositPercentage = Number(body?.depositPercentage);
    const address = typeof body?.address === 'string' ? body.address.trim() : '';
    const latitudeValue = body?.latitude;
    const longitudeValue = body?.longitude;
    const latitude =
      latitudeValue === undefined || latitudeValue === null ? null : Number(latitudeValue);
    const longitude =
      longitudeValue === undefined || longitudeValue === null ? null : Number(longitudeValue);
    const hasValidCoordinates =
      (latitude === null && longitude === null) ||
      (latitude !== null &&
        longitude !== null &&
        Number.isFinite(latitude) &&
        latitude >= -90 &&
        latitude <= 90 &&
        Number.isFinite(longitude) &&
        longitude >= -180 &&
        longitude <= 180);
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      !address ||
      !hasValidCoordinates ||
      !isCurrencyCode(paymentCurrency) ||
      !Number.isFinite(exchangeRate) ||
      exchangeRate <= 0 ||
      exchangeRate > 9999999999 ||
      ![50, 60, 70, 80, 90, 100].includes(depositPercentage)
    ) {
      return NextResponse.json(
        { error: 'Completa la dirección, verifica el punto del mapa y selecciona moneda, tasa y porcentaje de anticipo válidos.' },
        { status: 400 }
      );
    }

    const normalizedRate = Math.round(exchangeRate * 10000) / 10000;
    if (normalizedRate <= 0) {
      return NextResponse.json({ error: 'La tasa debe ser de al menos 0.0001 Bs. por USD.' }, { status: 400 });
    }
    const result = await db.query(
      `UPDATE "Barbershop"
       SET "paymentCurrency" = $1, "exchangeRate" = $2, "depositPercentage" = $3,
           "address" = $4, "latitude" = $5, "longitude" = $6
       WHERE "id" = $7
       RETURNING "paymentCurrency", "exchangeRate", "depositPercentage", "address", "latitude", "longitude"`,
      [paymentCurrency, normalizedRate, depositPercentage, address, latitude, longitude, session.shopId]
    );
    if (result.rows.length === 0) {
      return NextResponse.json({ error: 'No se encontró la barbería' }, { status: 404 });
    }

    return NextResponse.json({
      paymentCurrency: result.rows[0].paymentCurrency,
      exchangeRate: Number(result.rows[0].exchangeRate),
      depositPercentage: Number(result.rows[0].depositPercentage),
      address: result.rows[0].address ?? '',
      latitude: result.rows[0].latitude === null ? null : Number(result.rows[0].latitude),
      longitude: result.rows[0].longitude === null ? null : Number(result.rows[0].longitude),
    });
  } catch (error) {
    console.error('PATCH /api/admin/settings error:', error);
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42703'
    ) {
      return NextResponse.json(
        { error: 'Falta ejecutar npm run db:apply-currency-migration y npm run db:apply-map-location-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'No se pudo guardar la configuración de moneda' }, { status: 500 });
  }
}
