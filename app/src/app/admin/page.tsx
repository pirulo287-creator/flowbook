'use client';

import React, { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck } from 'lucide-react';

export default function AdminAccessPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [devBypassAvailable, setDevBypassAvailable] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/session')
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'No se pudo consultar la sesión');
        if (!active) return;
        if (data.authenticated) {
          router.replace(data.role === 'BARBER' ? '/barbero' : '/admin/dashboard');
        } else if (data.setupRequired) {
          setError('No hay una cuenta configurada. Contacta al administrador para habilitar el acceso.');
        } else {
          setDevBypassAvailable(data.devBypassAvailable === true);
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'No se pudo consultar la sesión');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [router]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo iniciar sesión');
      router.replace(data.role === 'BARBER' ? '/barbero' : '/admin/dashboard');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Error de conexión');
    } finally {
      setSubmitting(false);
    }
  }

  async function enterDevelopmentAdmin() {
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch('/api/admin/session', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo abrir el acceso local');
      router.replace('/admin/dashboard');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo abrir el acceso local');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100 grid place-items-center">
        <p className="text-sm text-zinc-400">Verificando acceso...</p>
      </main>
    );
  }

  return (
    <main className="relative min-h-screen overflow-hidden bg-zinc-950 text-zinc-100">
      <div className="pointer-events-none absolute -left-40 -top-32 h-96 w-96 rounded-full bg-amber-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-48 -right-32 h-[28rem] w-[28rem] rounded-full bg-orange-700/10 blur-3xl" />

      <div className="relative mx-auto grid min-h-screen max-w-6xl items-center gap-12 px-5 py-10 lg:grid-cols-[1fr_0.85fr] lg:px-8">
        <section className="hidden lg:block">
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
          <p className="mt-14 text-xs font-bold uppercase tracking-[0.24em] text-amber-400">
            Controla tu barbería
          </p>
          <h1 className="mt-4 max-w-xl text-5xl font-extrabold leading-tight">
            Tu equipo y tus citas, en orden.
          </h1>
          <p className="mt-5 max-w-lg text-base leading-relaxed text-zinc-400">
            Revisa reservas, valida anticipos y organiza el trabajo diario desde un solo panel.
          </p>
          <div className="mt-9 flex items-center gap-3 text-sm text-zinc-300">
            <span className="grid h-10 w-10 place-items-center rounded-xl border border-amber-400/20 bg-amber-400/10 text-amber-300">
              <ShieldCheck className="h-5 w-5" />
            </span>
            Acceso privado para administradores y barberos
          </div>
        </section>

        <section className="mx-auto w-full max-w-md">
          <div className="mb-7 lg:hidden">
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
          </div>

          <div className="rounded-3xl border border-zinc-800 bg-zinc-900/90 p-6 shadow-2xl shadow-black/30 sm:p-8">
            <div className="mb-7">
              <span className="grid h-11 w-11 place-items-center rounded-2xl bg-amber-400 text-zinc-950">
                <LockKeyhole className="h-5 w-5" />
              </span>
              <h2 className="mt-5 text-2xl font-bold">Bienvenido de nuevo</h2>
              <p className="mt-1 text-sm text-zinc-400">Los barberos ingresan con su nombre y contraseña; el administrador, con su correo y contraseña.</p>
            </div>

            <form onSubmit={handleLogin} className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-zinc-300">Nombre del barbero o correo del administrador</span>
                <input
                  required
                  type="text"
                  autoComplete="username"
                  value={identifier}
                  onChange={(event) => setIdentifier(event.target.value)}
                  placeholder="Nombre o correo"
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm outline-none transition placeholder:text-zinc-600 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/10"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-zinc-300">Contraseña</span>
                <span className="relative block">
                  <input
                    required
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Tu contraseña"
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 pr-12 text-sm outline-none transition placeholder:text-zinc-600 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="absolute inset-y-0 right-0 grid w-11 place-items-center text-zinc-500 hover:text-zinc-200"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </span>
              </label>

              {error && (
                <p role="alert" className="rounded-xl border border-red-800/60 bg-red-950/40 p-3 text-sm text-red-300">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-3 text-sm font-bold text-zinc-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? 'Ingresando...' : 'Iniciar sesión'}
                {!submitting && <ArrowRight className="h-4 w-4" />}
              </button>
            </form>

            {devBypassAvailable && (
              <button
                type="button"
                onClick={() => void enterDevelopmentAdmin()}
                disabled={submitting}
                className="mt-4 w-full rounded-xl border border-amber-700/60 py-3 text-sm font-semibold text-amber-200 transition hover:bg-amber-950/40 disabled:opacity-50"
              >
                Entrar a la barbería existente en este equipo
              </button>
            )}

          </div>

          <p className="mt-6 text-center text-xs text-zinc-600">
            <Link href="/" className="transition hover:text-zinc-300">Volver a FlowBook</Link>
          </p>
        </section>
      </div>
    </main>
  );
}
