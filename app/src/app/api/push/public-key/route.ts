import { NextResponse } from 'next/server';
import { getVapidPublicKey } from '@/app/lib/web-push';

export async function GET() {
  if (!process.env.VAPID_PUBLIC_KEY?.trim()) {
    return NextResponse.json(
      { error: 'Las notificaciones push todavía no están configuradas' },
      { status: 503 }
    );
  }
  return NextResponse.json({ publicKey: getVapidPublicKey() });
}
