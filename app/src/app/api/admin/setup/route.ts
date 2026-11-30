import { NextResponse } from 'next/server';

export async function POST() {
  return NextResponse.json(
    { error: 'El registro público está deshabilitado. Contacta al administrador.' },
    { status: 410 }
  );
}
