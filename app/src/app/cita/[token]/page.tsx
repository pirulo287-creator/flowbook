import { Suspense } from 'react';
import ManageAppointmentClient from './appointment-client';

export default function ManageAppointmentPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-zinc-950 text-zinc-100 grid place-items-center">
          <p className="text-sm text-zinc-400">Cargando cita...</p>
        </main>
      }
    >
      <ManageAppointmentClient />
    </Suspense>
  );
}
