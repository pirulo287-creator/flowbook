'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Clipboard,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import {
  formatTime12Hour,
  getAvailableSlots,
  type BusyInterval,
  type WorkingDay,
} from '../../lib/slots';
import {
  BUSINESS_TIME_ZONE,
  currentLocalDateTimeInTimeZone,
  localDateTimeToMinutes,
  localDateTimeToWallClockMilliseconds,
  localWeekday,
} from '../../lib/local-time';
import { convertUsdToCurrency, formatCurrency, type CurrencyCode } from '../../lib/currency';

interface AppointmentDetails {
  id: string;
  magicToken: string;
  status: string;
  rescheduleCount: number;
  startTime: string;
  endTime: string;
  clientName: string;
  shopName: string;
  paymentInstructions: string;
  paymentMethod: string | null;
  paymentPhone: string | null;
  paymentNationalId: string | null;
  paymentBank: string | null;
  depositPercentage: number;
  barberId: string;
  barberName: string;
  workingHours: Record<string, WorkingDay | null>;
  serviceName: string;
  durationMinutes: number;
  servicePriceUsd: number;
  depositAmount: number | null;
  depositCurrency: CurrencyCode;
  exchangeRate: number;
  paymentVerified: boolean | null;
  hasReceipt: boolean;
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    PENDING_PAYMENT: 'Pendiente de pago',
    CONFIRMED: 'Confirmada',
    CANCELLED: 'Cancelada',
    COMPLETED: 'Completada',
    NO_SHOW: 'No asistió',
  };
  return labels[status] ?? status;
}

export default function ManageAppointmentClient() {
  const params = useParams<{ token: string }>();
  const token = params.token;
  const [appointment, setAppointment] = useState<AppointmentDetails | null>(null);
  const [selectedDate, setSelectedDate] = useState('');
  const [busyIntervals, setBusyIntervals] = useState<BusyInterval[]>([]);
  const [newSlot, setNewSlot] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [availabilityLoaded, setAvailabilityLoaded] = useState(false);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  const [availabilityRefresh, setAvailabilityRefresh] = useState(0);
  const [nowLocalDateTime, setNowLocalDateTime] = useState<string | null>(null);
  const [nowLocalMinutes, setNowLocalMinutes] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [paymentCopyNotice, setPaymentCopyNotice] = useState<string | null>(null);

  const loadAppointment = useCallback(async () => {
    const response = await fetch(`/api/appointments/${encodeURIComponent(token)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'No se pudo cargar la cita');
    const details = {
      ...data.appointment,
      depositCurrency: data.appointment.depositCurrency === 'VES' ? 'VES' : 'USD',
    } as AppointmentDetails;
    setAppointment(details);
    setSelectedDate(details.startTime.slice(0, 10));
  }, [token]);

  useEffect(() => {
    function updateLocalNow() {
      const current = currentLocalDateTimeInTimeZone(BUSINESS_TIME_ZONE);
      setNowLocalDateTime(current);
      const currentMinute = localDateTimeToMinutes(`${current.slice(0, 16)}:00`);
      setNowLocalMinutes((previous) =>
        previous === currentMinute ? previous : currentMinute
      );
    }

    updateLocalNow();
    const intervalId = window.setInterval(updateLocalNow, 1_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        const response = await fetch(`/api/appointments/${encodeURIComponent(token)}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'No se pudo cargar la cita');
        if (!active) return;
        const details = {
          ...data.appointment,
          depositCurrency: data.appointment.depositCurrency === 'VES' ? 'VES' : 'USD',
        } as AppointmentDetails;
        setAppointment(details);
        setSelectedDate(details.startTime.slice(0, 10));
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'No se pudo cargar la cita');
      } finally {
        if (active) setLoading(false);
      }
    }

    void initialize();
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (!appointment || !selectedDate) return;
    let active = true;
    async function loadAvailability() {
      setLoadingSlots(true);
      setAvailabilityLoaded(false);
      setAvailabilityError(null);
      setBusyIntervals([]);
      setNewSlot(null);
      try {
        const query = new URLSearchParams({
          barberId: appointment!.barberId,
          date: selectedDate,
          token,
        });
        const response = await fetch(`/api/bookings?${query.toString()}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'No se pudo consultar la disponibilidad');
        if (!active) return;
        setBusyIntervals(
          (data.busy as Array<{ startTime: string; endTime: string }>).map((range) => ({
            startTime: localDateTimeToMinutes(range.startTime) ?? Number.NaN,
            endTime: localDateTimeToMinutes(range.endTime) ?? Number.NaN,
          }))
        );
        setAvailabilityLoaded(true);
      } catch (cause) {
        if (active) {
          setAvailabilityError(
            cause instanceof Error ? cause.message : 'No se pudo consultar la disponibilidad'
          );
        }
      } finally {
        if (active) setLoadingSlots(false);
      }
    }

    void loadAvailability();
    return () => {
      active = false;
    };
  }, [appointment, availabilityRefresh, selectedDate, token]);

  const slots = useMemo(() => {
    if (!appointment || !selectedDate || nowLocalMinutes === null) return [];
    const weekday = localWeekday(selectedDate);
    if (weekday === null) return [];
    const workingDay = appointment.workingHours[String(weekday)] ?? null;
    return getAvailableSlots(
      selectedDate,
      workingDay,
      appointment.durationMinutes,
      busyIntervals,
      60,
      nowLocalMinutes
    ).filter(
      (slot) =>
        selectedDate !== appointment.startTime.slice(0, 10) ||
        slot !== appointment.startTime.slice(11, 16)
    );
  }, [appointment, busyIntervals, nowLocalMinutes, selectedDate]);

  async function updateAppointment(action: 'cancel' | 'reschedule') {
    if (action === 'reschedule' && !newSlot) return;
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const response = await fetch(`/api/appointments/${encodeURIComponent(token)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          action === 'cancel'
            ? { action }
            : { action, date: selectedDate, time: newSlot }
        ),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo actualizar la cita');
      await loadAppointment();
      setNotice(
        action === 'cancel'
          ? 'Tu cita fue cancelada.'
          : 'Tu cita fue reprogramada correctamente.'
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar la cita');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <main className="grid min-h-screen place-items-center bg-zinc-950 text-zinc-100">
        <p className="text-sm text-zinc-400">Cargando cita...</p>
      </main>
    );
  }

  if (!appointment) {
    return (
      <main className="grid min-h-screen place-items-center bg-zinc-950 px-4 text-zinc-100">
        <p role="alert" className="max-w-md rounded-xl border border-red-800/60 bg-red-950/40 p-4 text-sm text-red-300">
          {error ?? 'No se encontró la cita.'}
        </p>
      </main>
    );
  }

  const canManage = ['PENDING_PAYMENT', 'CONFIRMED'].includes(appointment.status);
  const appointmentStartMilliseconds = localDateTimeToWallClockMilliseconds(
    appointment.startTime
  );
  const currentWallClockMilliseconds = nowLocalDateTime
    ? localDateTimeToWallClockMilliseconds(nowLocalDateTime)
    : null;
  const reschedulingDeadline =
    appointmentStartMilliseconds === null
      ? null
      : appointmentStartMilliseconds - 60 * 60 * 1000;
  const canReschedule =
    canManage &&
    appointment.rescheduleCount < 1 &&
    currentWallClockMilliseconds !== null &&
    reschedulingDeadline !== null &&
    currentWallClockMilliseconds <= reschedulingDeadline;
  const reschedulingWindowClosed =
    canManage &&
    appointment.rescheduleCount < 1 &&
    currentWallClockMilliseconds !== null &&
    reschedulingDeadline !== null &&
    currentWallClockMilliseconds > reschedulingDeadline;
  const appointmentDate = appointment.startTime.slice(0, 10);
  const appointmentTime = appointment.startTime.slice(11, 16);
  const isCashPayment = appointment.paymentMethod === 'CASH';
  const currentAppointment = appointment;
  async function copyBarberPaymentDetails() {
    const details = [
      ['Teléfono', currentAppointment.paymentPhone],
      ['Cédula', currentAppointment.paymentNationalId],
      ['Banco', currentAppointment.paymentBank],
    ].filter((entry): entry is [string, string] => Boolean(entry[1]));
    if (details.length === 0) return;
    try {
      await navigator.clipboard.writeText(details.map(([label, value]) => `${label}: ${value}`).join('\n'));
      setPaymentCopyNotice('Datos de pago copiados.');
    } catch {
      setError('No se pudieron copiar los datos. Puedes seleccionarlos manualmente.');
    }
  }
  const cancelAppointment = () => {
    if (window.confirm('¿Seguro que quieres cancelar esta cita?')) {
      void updateAppointment('cancel');
    }
  };

  return (
    <main className="min-h-screen bg-zinc-950 px-4 py-8 text-zinc-100">
      <div className="mx-auto max-w-xl space-y-5">
        <header className="border-b border-zinc-800 pb-4">
          <Link href="/" className="inline-flex items-center">
            <Image
              src="/flowbook-logo.png"
              alt="FlowBook"
              width={166}
              height={47}
              priority
              className="h-7 w-auto"
            />
          </Link>
          <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-amber-400">
            Gestión de cita · {appointment.shopName}
          </p>
          <h1 className="mt-1 text-2xl font-bold">Hola, {appointment.clientName}</h1>
          <p className="mt-1 text-xs text-zinc-500">Código: {appointment.magicToken}</p>
          {canReschedule && (
            <Link
              href="#reschedule"
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-zinc-950 transition hover:bg-amber-400"
            >
              <RefreshCw className="h-4 w-4" /> Reprogramar cita
            </Link>
          )}
          {canManage && appointment.rescheduleCount >= 1 && (
            <p className="mt-3 text-xs text-zinc-500">
              Ya utilizaste el único cambio permitido para esta cita.
            </p>
          )}
          {reschedulingWindowClosed && (
            <p className="mt-3 text-xs text-zinc-500">
              El plazo para reprogramar terminó. Puedes cambiar la cita hasta una hora antes de su inicio.
            </p>
          )}
        </header>

        <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-zinc-400">Estado de la cita</span>
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                appointment.status === 'CONFIRMED'
                  ? 'border-emerald-700/60 bg-emerald-950/40 text-emerald-300'
                  : appointment.status === 'PENDING_PAYMENT'
                    ? 'border-amber-700/60 bg-amber-950/30 text-amber-300'
                    : 'border-zinc-700 bg-zinc-950 text-zinc-400'
              }`}
            >
              {statusLabel(appointment.status)}
            </span>
          </div>
          <Detail label="Barbero" value={appointment.barberName} />
          <Detail label="Servicio" value={appointment.serviceName} />
          <Detail
            label="Precio del servicio"
            value={formatCurrency(
              convertUsdToCurrency(
                appointment.servicePriceUsd,
                appointment.depositCurrency,
                appointment.exchangeRate
              ),
              appointment.depositCurrency
            )}
          />
          <Detail label="Fecha" value={appointmentDate} />
          <Detail label="Hora" value={formatTime12Hour(appointmentTime)} highlight />
          <div className="border-t border-zinc-800 pt-3">
            <Detail
                label={isCashPayment ? 'Total en efectivo al llegar' : `Anticipo (${appointment.depositPercentage}%)`}
              value={
                appointment.depositAmount === null
                  ? 'No registrado'
                  : formatCurrency(appointment.depositAmount, appointment.depositCurrency)
              }
              highlight
            />
            <p className={`mt-2 text-xs ${appointment.paymentVerified ? 'text-emerald-400' : 'text-amber-300'}`}>
                {appointment.paymentVerified
                  ? 'Pago recibido'
                  : isCashPayment
                    ? 'Paga en efectivo al llegar'
                    : 'Anticipo pendiente de verificación'}
            </p>
              {isCashPayment ? (
                <p className="mt-3 text-xs leading-relaxed text-zinc-400">
                  Tu cita está confirmada. Paga el total del servicio en efectivo al llegar.
                </p>
              ) : (
                <>
                  <p className="mt-3 whitespace-pre-wrap text-xs leading-relaxed text-zinc-400">
                    {appointment.paymentInstructions}
                  </p>
                  <div className="mt-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3">
                    <p className="text-xs font-semibold text-zinc-200">Datos de pago de {appointment.barberName}</p>
                    {[
                      ['Teléfono', appointment.paymentPhone],
                      ['Cédula', appointment.paymentNationalId],
                      ['Banco', appointment.paymentBank],
                    ].map(([label, value]) => (
                      <p key={label} className="mt-1 text-xs text-zinc-400">
                        {label}: {value || 'No suministrado'}
                      </p>
                    ))}
                    {(appointment.paymentPhone || appointment.paymentNationalId || appointment.paymentBank) && (
                      <button
                        type="button"
                        onClick={() => void copyBarberPaymentDetails()}
                        className="mt-2 inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-200 hover:border-amber-400/60"
                      >
                        <Clipboard className="h-3 w-3" /> Copiar datos
                      </button>
                    )}
                    {paymentCopyNotice && <p role="status" className="mt-2 text-xs text-emerald-300">{paymentCopyNotice}</p>}
                  </div>
                </>
              )}
            {appointment.hasReceipt && (
              <a
                href={`/api/appointments/${encodeURIComponent(token)}/receipt`}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex rounded-lg border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-200 hover:border-amber-400/60 hover:text-amber-200"
              >
                Ver comprobante enviado
              </a>
            )}
          </div>
          <p className="flex items-center justify-between border-t border-zinc-800 pt-3 text-xs">
            <span className="text-zinc-400">Cambios utilizados</span>
            <span className="font-semibold">{appointment.rescheduleCount} / 1</span>
          </p>
        </section>

        {error && (
          <p role="alert" className="rounded-xl border border-red-800/60 bg-red-950/40 p-3 text-sm text-red-300">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="rounded-xl border border-emerald-800/60 bg-emerald-950/30 p-3 text-sm text-emerald-300">
            {notice}
          </p>
        )}

        {canReschedule ? (
          <section
            id="reschedule"
            className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-4"
          >
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <RefreshCw className="h-4 w-4 text-amber-400" /> Reprogramar cita (un cambio disponible)
            </h2>
            <label className="flex items-center gap-2 text-xs text-zinc-400">
              <Calendar className="h-4 w-4 text-amber-400" />
              <input
                type="date"
                value={selectedDate}
                onChange={(event) => {
                  setSelectedDate(event.target.value);
                  setNewSlot(null);
                  setError(null);
                }}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-zinc-200"
              />
            </label>
            <p className="flex items-center gap-1.5 text-xs text-zinc-400">
              <Clock className="h-3.5 w-3.5 text-amber-400" /> Horas disponibles:
            </p>
            {loadingSlots ? (
              <p className="text-xs text-zinc-500">Consultando disponibilidad...</p>
            ) : availabilityError ? (
              <div role="alert" className="text-xs text-red-300">
                <p>{availabilityError}</p>
                <button
                  type="button"
                  onClick={() => setAvailabilityRefresh((value) => value + 1)}
                  className="mt-2 font-semibold underline underline-offset-2"
                >
                  Intentar de nuevo
                </button>
              </div>
            ) : !availabilityLoaded ? (
              <p className="text-xs text-zinc-500">No se pudo verificar la disponibilidad.</p>
            ) : slots.length > 0 ? (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {slots.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    disabled={loadingSlots || !availabilityLoaded}
                    onClick={() => setNewSlot(slot)}
                    className={`rounded-lg border py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
                      newSlot === slot
                        ? 'border-amber-500 bg-amber-500 font-bold text-zinc-950'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-200 hover:border-amber-500/60'
                    }`}
                  >
                    {formatTime12Hour(slot)}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-zinc-500">No hay horarios disponibles para esta fecha.</p>
            )}
            <button
              type="button"
              disabled={!newSlot || loadingSlots || !availabilityLoaded || submitting}
              onClick={() => void updateAppointment('reschedule')}
              className="w-full rounded-xl bg-amber-500 py-3 text-sm font-bold text-zinc-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting
                ? 'Guardando cambio...'
                : newSlot
                  ? `Confirmar ${selectedDate} a las ${formatTime12Hour(newSlot)}`
                  : 'Selecciona una hora disponible'}
            </button>
          </section>
        ) : canManage && appointment.rescheduleCount >= 1 ? (
          <p className="flex items-start gap-2 rounded-xl border border-amber-700/50 bg-amber-950/30 p-4 text-sm text-amber-200">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />
            Ya utilizaste el único cambio permitido para esta cita.
          </p>
        ) : null}

        {canManage && (
          <button
            type="button"
            onClick={cancelAppointment}
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-900/70 py-3 text-sm font-semibold text-red-300 hover:bg-red-950/40 disabled:opacity-50"
          >
            <XCircle className="h-4 w-4" /> Cancelar cita
          </button>
        )}
        {!canManage && appointment.status === 'CANCELLED' && (
          <p className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-sm text-zinc-400">
            <CheckCircle2 className="h-5 w-5 text-zinc-500" /> Esta cita fue cancelada.
          </p>
        )}
      </div>
    </main>
  );
}

function Detail({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-zinc-400">{label}</span>
      <span className={highlight ? 'font-bold text-amber-300' : 'font-semibold text-zinc-100'}>
        {value}
      </span>
    </div>
  );
}
