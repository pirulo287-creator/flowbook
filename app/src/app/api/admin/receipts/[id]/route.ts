import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';

const ALLOWED_RECEIPT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 });
    }
    const { id } = await context.params;
    const result = await db.query(
      `SELECT payment."receiptUrl"
       FROM "Payment" payment
       JOIN "Appointment" appointment ON appointment."id" = payment."appointmentId"
       WHERE appointment."id" = $1
         AND appointment."barbershopId" = $2
         AND ($3::text IS NULL OR appointment."barberId" = $3)
       LIMIT 1`,
      [id, session.shopId, session.role === 'BARBER' ? session.barberId : null]
    );
    if (result.rows.length === 0 || !result.rows[0].receiptUrl) {
      return NextResponse.json({ error: 'No se encontró el comprobante' }, { status: 404 });
    }

    const match = /^data:([^;]+);base64,([A-Za-z0-9+/=]+)$/.exec(result.rows[0].receiptUrl);
    if (!match || !ALLOWED_RECEIPT_TYPES.has(match[1])) {
      return NextResponse.json({ error: 'El comprobante guardado no es válido' }, { status: 415 });
    }

    return new NextResponse(Buffer.from(match[2], 'base64'), {
      headers: {
        'Content-Type': match[1],
        'Content-Disposition': 'inline',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    console.error('GET /api/admin/receipts error:', error);
    return NextResponse.json({ error: 'No se pudo cargar el comprobante' }, { status: 500 });
  }
}
