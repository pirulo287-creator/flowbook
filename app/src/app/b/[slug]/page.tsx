import { Suspense } from 'react';
import BarbershopBookingClient from './booking-client';

export default function BarbershopBookingPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-zinc-950 text-zinc-100 grid place-items-center">
          <p className="text-sm text-zinc-400">Cargando barbería...</p>
        </main>
      }
    >
      <BarbershopBookingClient />
    </Suspense>
  );
}
