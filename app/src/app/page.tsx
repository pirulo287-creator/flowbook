import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight, CalendarCheck2, ShieldCheck, Users } from 'lucide-react';
import OpenAppointmentForm from './open-appointment-form';

const highlights = [
  { icon: CalendarCheck2, label: 'Agenda de citas y estados de reserva' },
  { icon: ShieldCheck, label: 'Revisión de pagos y comprobantes' },
  { icon: Users, label: 'Acceso individual para cada barbero' },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-5 py-6 sm:px-8">
        <header className="flex items-center justify-between">
          <Link href="/" className="inline-flex items-center">
            <Image
              src="/flowbook-logo.png"
              alt="FlowBook"
              width={166}
              height={47}
              priority
              className="h-9 w-auto"
            />
          </Link>
          <Link
            href="/admin"
            className="rounded-xl border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-200 transition hover:border-amber-400 hover:text-amber-300"
          >
            Acceso al panel
          </Link>
        </header>

        <section className="grid flex-1 items-center gap-12 py-16 lg:grid-cols-[1.1fr_0.9fr]">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-amber-400">
              Gestión para barberías
            </p>
            <h1 className="mt-4 max-w-2xl text-4xl font-extrabold leading-tight sm:text-5xl">
              Tu barbería, organizada en un solo lugar.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-zinc-400">
              Administra las citas, revisa comprobantes y mantén al equipo al día desde un panel sencillo.
            </p>
            <Link
              href="/admin"
              className="mt-8 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-bold text-zinc-950 transition hover:bg-amber-400"
            >
              Entrar al panel <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="rounded-3xl border border-zinc-800 bg-zinc-900/70 p-6 sm:p-8">
            <p className="text-sm font-semibold text-zinc-200">Herramientas del panel</p>
            <div className="mt-5 space-y-4">
              {highlights.map(({ icon: Icon, label }) => (
                <div key={label} className="flex items-center gap-3 rounded-xl bg-zinc-950/70 p-4">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber-400/10 text-amber-400">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="text-sm text-zinc-300">{label}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <OpenAppointmentForm />

        <footer className="border-t border-zinc-800 pt-4 text-xs text-zinc-600">
          FlowBook · Reservas y gestión para barberías
        </footer>
      </div>
    </main>
  );
}
