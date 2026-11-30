'use client';

import React, { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';

export default function OpenAppointmentForm() {
  const router = useRouter();
  const [appointmentReference, setAppointmentReference] = useState('');
  const [error, setError] = useState<string | null>(null);

  function openAppointment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const reference = appointmentReference.trim();
    if (!reference) {
      setError('Ingresa el código o enlace privado de tu cita.');
      return;
    }

    let token = reference;
    if (reference.includes('/cita/')) {
      try {
        const url = new URL(reference, window.location.origin);
        const match = /^\/cita\/([^/]+)\/?$/.exec(url.pathname);
        if (!match) throw new Error('Invalid appointment URL');
        token = decodeURIComponent(match[1]);
      } catch {
        setError('El enlace de la cita no es válido.');
        return;
      }
    }

    if (!token || token.includes('/')) {
      setError('El código o enlace de la cita no es válido.');
      return;
    }

    router.push(`/cita/${encodeURIComponent(token)}`);
  }

  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 sm:flex sm:items-center sm:justify-between sm:gap-6">
      <div>
        <h2 className="font-semibold text-zinc-100">¿Ya tienes una cita?</h2>
        <p className="mt-1 text-xs leading-relaxed text-zinc-400">
          Abre la gestión con el código o enlace privado que recibiste al reservar.
        </p>
      </div>
      <div className="mt-4 sm:mt-0 sm:w-full sm:max-w-md">
        <form onSubmit={openAppointment} className="flex gap-2">
          <input
            value={appointmentReference}
            onChange={(event) => setAppointmentReference(event.target.value)}
            aria-label="Código o enlace privado de la cita"
            placeholder="Código o enlace de gestión"
            className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-amber-400"
          />
          <button
            type="submit"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2.5 text-sm font-bold text-zinc-950 transition hover:bg-amber-400"
          >
            Abrir <ArrowRight className="h-4 w-4" />
          </button>
        </form>
        {error && (
          <p role="alert" className="mt-2 text-xs text-red-300">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
