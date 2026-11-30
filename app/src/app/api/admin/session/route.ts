import { NextRequest, NextResponse } from 'next/server';
import {
  clearSessionCookie,
  createSessionToken,
  getSessionFromRequest,
  isLocalDevelopmentAdminBypass,
  setSessionCookie,
} from '@/app/lib/admin-auth';
import { db } from '@/app/lib/db';

const DEV_ADMIN_LOGIN_REQUIRED_COOKIE = 'flowbook_dev_admin_login_required';
const DEV_ADMIN_LOGIN_REQUIRED_SECONDS = 60 * 60 * 8;

export async function GET(req: NextRequest) {
  try {
    let session = getSessionFromRequest(req);
    let developmentToken: string | null = null;
    const developmentLoginRequired =
      req.cookies.get(DEV_ADMIN_LOGIN_REQUIRED_COOKIE)?.value === 'true';
    const developmentBypass =
      !developmentLoginRequired && isLocalDevelopmentAdminBypass(req);

    if (!session && developmentBypass) {
      const configuredShopId = process.env.FLOWBOOK_DEV_ADMIN_SHOP_ID?.trim();
      const shops = configuredShopId
        ? await db.query(
            `SELECT "id" FROM "Barbershop" WHERE "id" = $1`,
            [configuredShopId]
          )
        : await db.query(
            `SELECT "id" FROM "Barbershop" ORDER BY "createdAt" LIMIT 2`
          );

      if (!configuredShopId && shops.rows.length > 1) {
        return NextResponse.json(
          {
            error:
              'Hay varias barberías. Configura FLOWBOOK_DEV_ADMIN_SHOP_ID con el ID de la barbería que quieres abrir.',
          },
          { status: 409 }
        );
      }

      if (shops.rows.length > 0) {
        const shopId = shops.rows[0].id;
        session = {
          userId: shopId,
          shopId,
          role: 'OWNER',
          expiresAt: 0,
        };
        developmentToken = createSessionToken({
          userId: shopId,
          shopId,
          role: 'OWNER',
        });
      }
    }

    if (!session) {
      const shops = await db.query('SELECT EXISTS (SELECT 1 FROM "Barbershop") AS "configured"');
      return NextResponse.json({
        authenticated: false,
        setupRequired: !shops.rows[0].configured,
        devBypassAvailable: isLocalDevelopmentAdminBypass(req),
      });
    }

    const result = await db.query(
      `SELECT shop."name" AS "shopName", shop."slug", barber."name" AS "barberName"
       FROM "Barbershop" shop
       LEFT JOIN "Barber" barber ON barber."id" = $2 AND barber."barbershopId" = shop."id"
       WHERE shop."id" = $1`,
      [session.shopId, session.barberId ?? null]
    );

    if (result.rows.length === 0) {
      const response = NextResponse.json({ authenticated: false, setupRequired: false });
      clearSessionCookie(response);
      return response;
    }

    const response = NextResponse.json({
      authenticated: true,
      role: session.role,
      shopName: result.rows[0].shopName,
      barberName: result.rows[0].barberName,
      slug: result.rows[0].slug,
      devBypass: developmentBypass,
    });
    if (developmentToken) setSessionCookie(response, developmentToken);
    return response;
  } catch (error) {
    console.error('GET /api/admin/session error:', error);
    return NextResponse.json({ error: 'No se pudo consultar la sesión' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isLocalDevelopmentAdminBypass(req)) {
    return NextResponse.json(
      { error: 'El acceso de desarrollo solo está disponible en este equipo y entorno local' },
      { status: 403 }
    );
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(DEV_ADMIN_LOGIN_REQUIRED_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return response;
}

export async function DELETE(req: NextRequest) {
  const response = NextResponse.json({ ok: true });
  clearSessionCookie(response);
  if (isLocalDevelopmentAdminBypass(req)) {
    response.cookies.set(DEV_ADMIN_LOGIN_REQUIRED_COOKIE, 'true', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: DEV_ADMIN_LOGIN_REQUIRED_SECONDS,
    });
  }
  return response;
}
