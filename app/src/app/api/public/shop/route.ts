import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/app/lib/db';

export async function GET(req: NextRequest) {
  const slug = new URL(req.url).searchParams.get('slug');
  if (!slug) {
    return NextResponse.json({ error: 'Falta el enlace de la barbería' }, { status: 400 });
  }

  try {
    const shopResult = await db.query(
      `SELECT "id", "name", "slug", "address", "latitude", "longitude", "depositPercentage", "paymentInstructions",
              "paymentCurrency", "exchangeRate"
       FROM "Barbershop"
       WHERE "slug" = $1
       LIMIT 1`,
      [slug]
    );
    if (shopResult.rows.length === 0) {
      return NextResponse.json({ error: 'No se encontró esta barbería' }, { status: 404 });
    }
    const shop = shopResult.rows[0];

    const [barbersResult, servicesResult] = await Promise.all([
      db.query(
        `SELECT "id", "name", "photoUrl", "paymentPhone", "paymentNationalId", "paymentBank", "workingHours"
         FROM "Barber"
         WHERE "barbershopId" = $1 AND "isActive" = true
         ORDER BY "name"`,
        [shop.id]
      ),
      db.query(
        `SELECT "id", "name", "description", "price", "durationMinutes"
         FROM "Service"
         WHERE "barbershopId" = $1 AND "isActive" = true
         ORDER BY "name"`,
        [shop.id]
      ),
    ]);

    return NextResponse.json({
      name: shop.name,
      slug: shop.slug,
      address: shop.address ?? '',
      latitude: shop.latitude === null ? null : Number(shop.latitude),
      longitude: shop.longitude === null ? null : Number(shop.longitude),
      depositPercentage: Number(shop.depositPercentage),
      paymentCurrency: shop.paymentCurrency,
      exchangeRate: Number(shop.exchangeRate),
      paymentInfo: shop.paymentInstructions ?? 'Paga tu anticipo para confirmar la cita.',
      barbers: barbersResult.rows.map((barber) => ({
        ...barber,
        role: 'Barbero',
        photoUrl: barber.photoUrl ?? '/barbers/luis.jpg',
      })),
      services: servicesResult.rows.map((service) => ({
        ...service,
        price: Number(service.price),
        durationMinutes: Number(service.durationMinutes),
        description: service.description ?? '',
      })),
    });
  } catch (error) {
    console.error('GET /api/public/shop error:', error);
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '42703'
    ) {
      return NextResponse.json(
        { error: 'Faltan migraciones de configuración. Ejecuta npm run db:apply-currency-migration, npm run db:apply-map-location-migration y npm run db:apply-barber-payment-details-migration desde la carpeta app.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'No se pudo cargar la información de la barbería' }, { status: 500 });
  }
}
