'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { useParams } from 'next/navigation';
import { addDays, format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  User,
  Scissors,
  CheckCircle2,
  Clipboard,
  Copy,
  Download,
} from 'lucide-react';
import { DEMO_BARBERSHOP, type DemoBarbershop } from '../../lib/demo-data';
import { convertUsdToCurrency, formatCurrency, type CurrencyCode } from '../../lib/currency';
import { formatTime12Hour, getLastAppointmentStart } from '../../lib/slots';
import OpenAppointmentForm from '../../open-appointment-form';
import PushNotificationsButton from '../../push-notifications-button';
import {
  BUSINESS_TIME_ZONE,
  currentLocalDateTimeInTimeZone,
  localDateTimeString,
  localDateTimeToMinutes,
  localDateTimeToWallClockMilliseconds,
  localWeekday,
  minutesAfterMidnight,
} from '../../lib/local-time';

interface TimeRange {
  start: number;
  end: number;
  type: 'APPOINTMENT' | 'BLOCK';
}

interface BookedConfirmation {
  barber: string;
  service: string;
  date: string;
  time: string;
  deposit: number;
  depositPercentage: number;
  currency: CurrencyCode;
  paymentMethod: 'TRANSFER' | 'CASH';
  magicToken: string;
  clientName: string;
}

export default function BarbershopBookingClient() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? DEMO_BARBERSHOP.slug;
  const [shop, setShop] = useState<DemoBarbershop>(DEMO_BARBERSHOP);
  const [shopLoading, setShopLoading] = useState(true);
  const [shopLoadError, setShopLoadError] = useState<string | null>(null);
  const barberCarouselRef = useRef<HTMLDivElement>(null);

  const [selectedBarberId, setSelectedBarberId] = useState<string>(shop.barbers[0].id);
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);

  const days = useMemo(() => {
    const today = currentLocalDateTimeInTimeZone(BUSINESS_TIME_ZONE).slice(0, 10);
    const startDate = parseISO(today);
    return Array.from({ length: 7 }, (_, i) => addDays(startDate, i));
  }, []);

  const [selectedDateStr, setSelectedDateStr] = useState<string>(format(days[0], 'yyyy-MM-dd'));
  const [busyIntervals, setBusyIntervals] = useState<TimeRange[]>([]);
  const [nowLocalMilliseconds, setNowLocalMilliseconds] = useState<number | null>(null);
  const [availabilityLoaded, setAvailabilityLoaded] = useState(false);
  const [availabilityLoading, setAvailabilityLoading] = useState(true);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  const [availabilityRefresh, setAvailabilityRefresh] = useState(0);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);

  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [paymentReceipt, setPaymentReceipt] = useState<File | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'TRANSFER' | 'CASH'>('TRANSFER');
  const [selectedDepositPercentage, setSelectedDepositPercentage] = useState(shop.depositPercentage);
  const [showPaymentDetails, setShowPaymentDetails] = useState(false);
  const [paymentCopyNotice, setPaymentCopyNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bookedSummary, setBookedSummary] = useState<BookedConfirmation | null>(null);
  const [managementLinkNotice, setManagementLinkNotice] = useState<string | null>(null);
  const [managementCodeNotice, setManagementCodeNotice] = useState<string | null>(null);

  useEffect(() => {
    function updateLocalNow() {
      const current = currentLocalDateTimeInTimeZone(BUSINESS_TIME_ZONE);
      setNowLocalMilliseconds(localDateTimeToWallClockMilliseconds(current));
    }

    updateLocalNow();
    const intervalId = window.setInterval(updateLocalNow, 1_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    let active = true;
    async function loadShop() {
      setShopLoading(true);
      setShopLoadError(null);
      try {
        const res = await fetch(`/api/public/shop?slug=${encodeURIComponent(slug)}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? 'No se pudo cargar la barbería');
        if (!data.barbers?.length || !data.services?.length) {
          throw new Error('Esta barbería todavía no tiene barberos o servicios activos.');
        }
        if (!active) return;
        setShop(data);
        setSelectedDepositPercentage(Number(data.depositPercentage));
        setSelectedBarberId(data.barbers[0].id);
        setSelectedServiceIds([]);
      } catch (cause) {
        if (active) {
          setShopLoadError(cause instanceof Error ? cause.message : 'No se pudo cargar la barbería');
        }
      } finally {
        if (active) setShopLoading(false);
      }
    }
    loadShop();
    return () => {
      active = false;
    };
  }, [slug]);

  const selectedBarber = useMemo(
    () => shop.barbers.find((b) => b.id === selectedBarberId) ?? shop.barbers[0],
    [shop.barbers, selectedBarberId]
  );

  const selectedServices = useMemo(
    () => selectedServiceIds
      .map((id) => shop.services.find((service) => service.id === id))
      .filter((service): service is DemoBarbershop['services'][number] => Boolean(service)),
    [shop.services, selectedServiceIds]
  );
  const totalServiceDuration = selectedServices.reduce(
    (total, service) => total + service.durationMinutes,
    0
  );
  const totalServicePriceUsd = selectedServices.reduce(
    (total, service) => total + service.price,
    0
  );

  function scrollBarbers(direction: -1 | 1) {
    const carousel = barberCarouselRef.current;
    if (carousel) {
      carousel.scrollBy({ left: direction * carousel.clientWidth * 0.8, behavior: 'smooth' });
    }
  }

  useEffect(() => {
    let active = true;
    async function loadBusySlots() {
      if (shopLoading || shopLoadError) return;
      setAvailabilityLoading(true);
      setAvailabilityLoaded(false);
      setAvailabilityError(null);
      setBusyIntervals([]);
      try {
        const res = await fetch(
          `/api/bookings?barberId=${encodeURIComponent(selectedBarber.id)}&date=${encodeURIComponent(selectedDateStr)}`
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? 'No se pudieron consultar los horarios');
        if (!active) return;

        const mapped: TimeRange[] = (data.busy ?? [])
          .map((row: { startTime: string; endTime: string; type: TimeRange['type'] }) => ({
            start: localDateTimeToMinutes(row.startTime),
            end: localDateTimeToMinutes(row.endTime),
            type: row.type,
          }))
          .filter(
            (
              range: { start: number | null; end: number | null; type: TimeRange['type'] }
            ): range is TimeRange =>
              range.start !== null &&
              range.end !== null &&
              (range.type === 'APPOINTMENT' || range.type === 'BLOCK')
          );
        setBusyIntervals(mapped);
        setAvailabilityLoaded(true);
      } catch (cause) {
        if (active) {
          setAvailabilityError(
            cause instanceof Error ? cause.message : 'No se pudieron consultar los horarios'
          );
        }
      } finally {
        if (active) setAvailabilityLoading(false);
      }
    }
    void loadBusySlots();
    return () => {
      active = false;
    };
  }, [
    selectedBarber.id,
    selectedDateStr,
    bookedSummary,
    shopLoading,
    shopLoadError,
    availabilityRefresh,
  ]);

  useEffect(() => {
    const refreshAvailability = () => {
      if (document.visibilityState === 'visible') {
        setAvailabilityRefresh((value) => value + 1);
      }
    };
    const intervalId = window.setInterval(refreshAvailability, 30_000);
    window.addEventListener('focus', refreshAvailability);
    document.addEventListener('visibilitychange', refreshAvailability);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshAvailability);
      document.removeEventListener('visibilitychange', refreshAvailability);
    };
  }, []);

  // Generar todo el horario del día y marcar cuáles bloques están ocupados
  const allDaySlots = useMemo(() => {
    if (!selectedServices.length) return [];
    const dayOfWeek = localWeekday(selectedDateStr);
    if (dayOfWeek === null) return [];
    const hoursConfig = selectedBarber.workingHours[dayOfWeek];
    if (!hoursConfig) return [];

    const startTotalMin = minutesAfterMidnight(hoursConfig.start);
    const lastAppointmentStart = getLastAppointmentStart(
      hoursConfig,
      totalServiceDuration
    );
    if (startTotalMin === null || lastAppointmentStart === null) return [];
    const stepMin = 60;
    const durationMin = totalServiceDuration;
    const localDayStart = localDateTimeToMinutes(`${selectedDateStr} 00:00:00`);
    if (localDayStart === null) return [];

    const list: { time: string; isBusy: boolean; isPast: boolean }[] = [];

    for (let mins = startTotalMin; mins <= lastAppointmentStart; mins += stepMin) {
      const h = Math.floor(mins / 60);
      const min = mins % 60;
      const label = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;

      const slotStart = localDayStart + mins;
      const slotEnd = slotStart + durationMin;
      const slotDateTime = localDateTimeString(selectedDateStr, mins);
      const slotStartMilliseconds = slotDateTime
        ? localDateTimeToWallClockMilliseconds(slotDateTime)
        : null;

      const isBusy = busyIntervals.some((busy) =>
        busy.type === 'BLOCK'
          ? slotStart < busy.end && slotEnd > busy.start
          : slotStart >= busy.start && slotStart < busy.end
      );
      const isPast =
        nowLocalMilliseconds === null ||
        slotStartMilliseconds === null ||
        slotStartMilliseconds <= nowLocalMilliseconds;

      list.push({ time: label, isBusy, isPast });
    }

    return list;
  }, [
    selectedDateStr,
    selectedBarber,
    selectedServices.length,
    totalServiceDuration,
    busyIntervals,
    nowLocalMilliseconds,
  ]);

  const selectedSlotAvailable = Boolean(
    availabilityLoaded &&
      nowLocalMilliseconds !== null &&
      selectedSlot &&
      allDaySlots.some(
        (slot) => slot.time === selectedSlot && !slot.isBusy && !slot.isPast
      )
  );

  const depositAmount = useMemo(() => {
    return convertUsdToCurrency(
      (totalServicePriceUsd * selectedDepositPercentage) / 100,
      shop.paymentCurrency,
      shop.exchangeRate
    );
  }, [
    totalServicePriceUsd,
    selectedDepositPercentage,
    shop.paymentCurrency,
    shop.exchangeRate,
  ]);
  const fullAmount = useMemo(
    () => convertUsdToCurrency(totalServicePriceUsd, shop.paymentCurrency, shop.exchangeRate),
    [totalServicePriceUsd, shop.paymentCurrency, shop.exchangeRate]
  );

  async function copyPaymentDetail(label: string, value: string | null | undefined) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setPaymentCopyNotice(`${label} copiado`);
    } catch {
      setErrorMsg('No se pudo copiar. Selecciona y copia el dato manualmente.');
    }
  }

  if (shopLoading) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100 grid place-items-center p-4">
        <p className="text-sm text-zinc-400">Cargando barbería...</p>
      </main>
    );
  }

  if (shopLoadError) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100 grid place-items-center p-4">
        <p role="alert" className="max-w-md rounded-xl border border-red-800/60 bg-red-950/40 p-4 text-sm text-red-300">
          {shopLoadError}
        </p>
      </main>
    );
  }

  async function copyAppointmentManagementLink() {
    if (!bookedSummary) return;
    const url = new URL(
      `/cita/${encodeURIComponent(bookedSummary.magicToken)}`,
      window.location.origin
    ).toString();
    try {
      await navigator.clipboard.writeText(url);
      setManagementLinkNotice('Enlace privado copiado. Guárdalo para volver a gestionar tu cita.');
    } catch {
      setManagementLinkNotice(
        'No se pudo copiar automáticamente. Abre la gestión de la cita y guarda el enlace de esa página.'
      );
    }
  }

  async function copyAppointmentCode() {
    if (!bookedSummary) return;
    try {
      await navigator.clipboard.writeText(bookedSummary.magicToken);
      setManagementCodeNotice('Código copiado. Pégalo en “¿Ya tienes una cita?” para volver a abrirla.');
    } catch {
      setManagementCodeNotice(
        'No se pudo copiar automáticamente. Selecciona y copia el código que aparece en el resumen.'
      );
    }
  }

  function downloadAppointmentDetails() {
    if (!bookedSummary) return;
    const managementUrl = new URL(
      `/cita/${encodeURIComponent(bookedSummary.magicToken)}`,
      window.location.origin
    ).toString();
    const content = [
      'FlowBook - Datos para gestionar tu cita',
      '',
      `Código privado: ${bookedSummary.magicToken}`,
      `Enlace privado: ${managementUrl}`,
      `Barbería: ${shop.name}`,
      `Cliente: ${bookedSummary.clientName}`,
      `Barbero: ${bookedSummary.barber}`,
      `Servicio: ${bookedSummary.service}`,
      `Fecha y hora: ${bookedSummary.date} · ${formatTime12Hour(bookedSummary.time)}`,
      '',
      'Puedes reprogramar una vez hasta una hora antes de la cita.',
      'Guarda este archivo y no compartas el código ni el enlace con otras personas.',
    ].join('\n');
    const file = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const downloadUrl = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = `FlowBook-cita-${bookedSummary.date}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1_000);
    setManagementCodeNotice('Archivo de la cita descargado.');
  }

  async function handleConfirmBooking(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    if (paymentMethod === 'TRANSFER' && !paymentReceipt) {
      setErrorMsg('Sube el comprobante de pago antes de reservar el turno.');
      return;
    }

    if (
      !selectedServices.length ||
      !selectedSlotAvailable ||
      !selectedSlot ||
      !clientName.trim() ||
      !clientPhone.trim()
    ) {
      setErrorMsg('Selecciona al menos un servicio, completa tu nombre y WhatsApp, y elige una hora libre.');
      return;
    }

    const slotMeta = allDaySlots.find((s) => s.time === selectedSlot);
    if (!slotMeta || slotMeta.isBusy || slotMeta.isPast) {
      setErrorMsg('Esa hora ya no está disponible.');
      setSelectedSlot(null);
      return;
    }

    const [hours, minutes] = selectedSlot.split(':').map(Number);
    const startMinutes = localDateTimeToMinutes(
      `${selectedDateStr} ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`
    );
    if (startMinutes === null) {
      setErrorMsg('La fecha u hora seleccionada no es válida.');
      return;
    }
    const startTime = localDateTimeString(selectedDateStr, hours * 60 + minutes);
    const endTime = localDateTimeString(
      selectedDateStr,
      hours * 60 + minutes + totalServiceDuration
    );
    if (!startTime || !endTime) {
      setErrorMsg('No se pudo preparar la fecha de la reserva.');
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('slug', slug);
      formData.append('barberId', selectedBarber.id);
      formData.append('serviceId', selectedServices[0].id);
      selectedServices.forEach((service) => formData.append('serviceIds', service.id));
      formData.append('startTime', startTime);
      formData.append('endTime', endTime);
      formData.append('clientName', clientName.trim());
      formData.append('clientPhone', clientPhone.trim());
      formData.append('paymentMethod', paymentMethod);
      formData.append('depositPercentage', String(selectedDepositPercentage));
      if (paymentMethod === 'TRANSFER' && paymentReceipt) {
        formData.append('receipt', paymentReceipt);
      }

      const res = await fetch('/api/bookings', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error ?? 'No se pudo registrar la reserva.');
        return;
      }

      setBookedSummary({
        barber: selectedBarber.name,
        service: selectedServices.map((service) => service.name).join(', '),
        date: selectedDateStr,
        time: selectedSlot,
        deposit: Number(data.depositAmount ?? depositAmount),
        depositPercentage: Number(data.depositPercentage ?? selectedDepositPercentage),
        currency: data.currency === 'VES' ? 'VES' : 'USD',
        paymentMethod,
        magicToken: data.magicToken,
        clientName: clientName.trim(),
      });
    } catch {
      setErrorMsg('Error de conexión al guardar tu reserva.');
    } finally {
      setSubmitting(false);
    }
  }

  if (bookedSummary) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100 p-4 flex items-center justify-center">
        <div className="max-w-md w-full rounded-2xl bg-zinc-900 border border-amber-400/50 p-6 space-y-4">
          <div className="flex items-center gap-2.5 text-amber-400">
            <CheckCircle2 className="w-6 h-6" />
            <h1 className="text-lg font-bold">
              {bookedSummary.paymentMethod === 'CASH' ? '¡Reserva confirmada!' : '¡Turno apartado!'} en {shop.name}
            </h1>
          </div>

          <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-zinc-400">Código:</span>
              <span className="min-w-0 break-all text-right font-mono font-bold text-amber-400">
                {bookedSummary.magicToken}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Cliente:</span>
              <span className="font-semibold">{bookedSummary.clientName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Barbero:</span>
              <span className="font-semibold">{bookedSummary.barber}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Servicio:</span>
              <span className="font-semibold">{bookedSummary.service}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Fecha y hora:</span>
              <span className="font-semibold">
                {bookedSummary.date} · {formatTime12Hour(bookedSummary.time)}
              </span>
            </div>
            <div className="flex justify-between pt-2 border-t border-zinc-800">
              <span className="text-zinc-400">
                {bookedSummary.paymentMethod === 'CASH'
                  ? 'Total a pagar en efectivo:'
                  : `Anticipo (${bookedSummary.depositPercentage}%):`}
              </span>
              <span className="font-bold text-amber-400">
                {formatCurrency(bookedSummary.deposit, bookedSummary.currency)}
              </span>
            </div>
          </div>

          <p className="text-xs text-zinc-400">
            {bookedSummary.paymentMethod === 'CASH'
              ? 'Tu cita está confirmada. Paga el total del servicio en efectivo al llegar.'
              : shop.paymentInfo}
          </p>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <p className="mb-2 text-center text-xs text-zinc-400">
              Recibe un recordatorio una hora antes y al comenzar la cita en este dispositivo.
            </p>
            <PushNotificationsButton
              role="CLIENT"
              appointmentToken={bookedSummary.magicToken}
            />
          </div>

          <a
            href={`/cita/${encodeURIComponent(bookedSummary.magicToken)}`}
            className="block text-center w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-sm transition"
          >
            Abrir / Reprogramar mi cita
          </a>
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void copyAppointmentCode()}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-700 py-2.5 text-sm font-semibold text-zinc-200 transition hover:border-amber-400/70 hover:text-amber-200"
            >
              <Copy className="h-4 w-4" /> Copiar código
            </button>
            <button
              type="button"
              onClick={downloadAppointmentDetails}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-700 py-2.5 text-sm font-semibold text-zinc-200 transition hover:border-amber-400/70 hover:text-amber-200"
            >
              <Download className="h-4 w-4" /> Descargar datos
            </button>
          </div>
          <p role="status" className="text-center text-xs text-zinc-500">
            {managementCodeNotice ??
              'Guarda el código o descarga el archivo. Luego podrás pegarlo en “¿Ya tienes una cita?”.'}
          </p>
          <button
            type="button"
            onClick={() => void copyAppointmentManagementLink()}
            className="w-full rounded-xl border border-zinc-700 py-2.5 text-sm font-semibold text-zinc-200 transition hover:border-amber-400/70 hover:text-amber-200"
          >
            Copiar enlace privado
          </button>
          {managementLinkNotice && (
            <p role="status" className="text-center text-xs text-zinc-500">
              {managementLinkNotice}
            </p>
          )}

          <button
            type="button"
            onClick={() => {
              setBookedSummary(null);
              setSelectedSlot(null);
            }}
            className="w-full py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium text-sm transition"
          >
            Hacer otra reserva
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 pb-12">
      <div className="max-w-2xl mx-auto px-4 pt-6 space-y-7">
        <header className="flex items-center justify-between gap-4 border-b border-zinc-800 pb-4">
          <div>
            <p className="text-[11px] uppercase tracking-[0.2em] text-amber-400 font-semibold">
              RESERVA EN LÍNEA · SIN ESPERAS
            </p>
            <h1 className="text-2xl font-bold mt-1">{shop.name}</h1>
            {shop.address ? (
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
                  shop.latitude !== null && shop.longitude !== null
                    ? `${shop.latitude},${shop.longitude}`
                    : shop.address
                )}`}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-flex max-w-full items-center gap-1.5 text-xs text-zinc-400 underline decoration-zinc-700 underline-offset-4 transition hover:text-amber-400"
              >
                <span aria-hidden="true">⌖</span>
                <span className="truncate">{shop.address}</span>
              </a>
            ) : null}
          </div>
          <Image
            src="/flowbook-logo.png"
            alt="FlowBook"
            width={125}
            height={36}
            priority
            className="h-6 w-auto shrink-0"
          />
        </header>

        <OpenAppointmentForm />

        {/* 1. Barbero */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold flex items-center gap-2 text-zinc-200">
              <User className="w-4 h-4 text-amber-400" /> 1. Elige tu barbero
            </h2>
            {shop.barbers.length > 1 && (
              <div className="flex shrink-0 gap-1.5">
                <button
                  type="button"
                  aria-label="Ver barberos anteriores"
                  onClick={() => scrollBarbers(-1)}
                  className="grid h-8 w-8 place-items-center rounded-lg border border-zinc-800 text-zinc-300 hover:border-amber-400/60 hover:text-amber-300"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Ver más barberos"
                  onClick={() => scrollBarbers(1)}
                  className="grid h-8 w-8 place-items-center rounded-lg border border-zinc-800 text-zinc-300 hover:border-amber-400/60 hover:text-amber-300"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
          <div
            ref={barberCarouselRef}
            role="region"
            aria-label="Barberos disponibles"
            className="flex snap-x snap-mandatory gap-3.5 overflow-x-auto scroll-smooth pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {shop.barbers.map((b) => {
              const active = b.id === selectedBarberId;
              return (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedBarberId(b.id);
                    setSelectedSlot(null);
                  }}
                  className={`group w-[calc((100%_-_0.875rem)/2)] shrink-0 snap-start text-left rounded-2xl border overflow-hidden transition flex flex-col sm:w-[calc((100%_-_1.75rem)/3)] ${
                    active
                      ? 'bg-zinc-900 border-amber-400 ring-1 ring-amber-400/60'
                      : 'bg-zinc-900/60 border-zinc-800 hover:border-zinc-700'
                  }`}
                >
                  <div className="relative w-full aspect-[3/3.4] bg-zinc-950 overflow-hidden">
                    <img
                      src={b.photoUrl}
                      alt={b.name}
                      className="w-full h-full object-cover object-top transition duration-300 group-hover:scale-[1.02]"
                    />
                    <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-zinc-950/90 to-transparent" />
                  </div>
                  <div className="p-3">
                    <div className="font-bold text-base text-zinc-100">{b.name}</div>
                    <div className="text-xs text-zinc-400 mt-0.5 leading-snug">{b.role}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. Servicio */}
        <section className="space-y-2.5">
          <h2 className="text-sm font-semibold flex items-center gap-2 text-zinc-200">
            <Scissors className="w-4 h-4 text-amber-400" /> 2. Selecciona el servicio
          </h2>
          <div className="space-y-2.5">
            {shop.services.map((srv) => {
              const active = selectedServiceIds.includes(srv.id);
              return (
                <button
                  key={srv.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    if (
                      !active &&
                      selectedServiceIds.length === 1 &&
                      !window.confirm(
                        'Vas a reservar más de un servicio. ¿Deseas continuar?'
                      )
                    ) {
                      return;
                    }
                    setSelectedServiceIds((current) =>
                      active
                        ? current.filter((id) => id !== srv.id)
                        : [...current, srv.id]
                    );
                    setSelectedSlot(null);
                  }}
                  className={`w-full text-left rounded-2xl border p-4 transition flex items-center justify-between gap-4 ${
                    active
                      ? 'bg-zinc-900 border-amber-400 ring-1 ring-amber-400/50'
                      : 'bg-zinc-900/60 border-zinc-800 hover:border-zinc-700'
                  }`}
                >
                  <div>
                    <div className="font-bold text-sm text-zinc-100">{srv.name}</div>
                    <div className="text-xs text-zinc-400 mt-0.5">{srv.description}</div>
                    <div className="text-xs text-zinc-500 mt-1">{srv.durationMinutes} min</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-lg font-extrabold text-amber-400">
                      {formatCurrency(
                        convertUsdToCurrency(srv.price, shop.paymentCurrency, shop.exchangeRate),
                        shop.paymentCurrency
                      )}
                    </div>
                    {shop.paymentCurrency === 'VES' && (
                      <div className="mt-0.5 text-[10px] text-zinc-500">
                        Base {formatCurrency(srv.price, 'USD')}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 text-sm">
            <div>
              <p className="font-semibold text-zinc-200">
                Total de {selectedServices.length} servicio{selectedServices.length === 1 ? '' : 's'}
              </p>
              <p className="text-xs text-zinc-500">{totalServiceDuration} min en total</p>
            </div>
            <p className="font-bold text-amber-400">
              {formatCurrency(
                convertUsdToCurrency(totalServicePriceUsd, shop.paymentCurrency, shop.exchangeRate),
                shop.paymentCurrency
              )}
            </p>
          </div>
        </section>

        {/* 3. Día y horario completo */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold flex items-center gap-2 text-zinc-200">
            <Calendar className="w-4 h-4 text-amber-400" /> 3. Día y hora disponible
          </h2>

          <div className="grid grid-cols-7 gap-2">
            {days.map((dayObj) => {
              const iso = format(dayObj, 'yyyy-MM-dd');
              const active = iso === selectedDateStr;
              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => {
                    setSelectedDateStr(iso);
                    setSelectedSlot(null);
                  }}
                  className={`py-2.5 rounded-xl border text-center transition ${
                    active
                      ? 'bg-amber-400 text-zinc-950 border-amber-400 font-bold'
                      : 'bg-zinc-900/70 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  <div className="text-[10px] uppercase font-semibold opacity-80">
                    {format(dayObj, 'EEE', { locale: es }).replace('.', '')}
                  </div>
                  <div className="text-sm font-bold mt-0.5">{format(dayObj, 'dd')}</div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between text-xs text-zinc-400 pt-1">
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              Horario del día ({totalServiceDuration} min)
            </span>
            <span className="flex items-center gap-3">
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-zinc-400 inline-block" /> Libre
              </span>
              <span className="flex items-center gap-1 text-red-400">
                <span className="w-2 h-2 rounded-full bg-red-500 inline-block" /> Ocupado
              </span>
              <span className="flex items-center gap-1 text-zinc-500">
                <span className="w-2 h-2 rounded-full bg-zinc-600 inline-block" /> Pasada
              </span>
            </span>
          </div>

          {!selectedServices.length ? (
            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4 text-xs text-zinc-400">
              Selecciona un servicio para consultar los horarios disponibles.
            </div>
          ) : availabilityLoading ? (
            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4 text-xs text-zinc-400">
              Consultando disponibilidad...
            </div>
          ) : availabilityError ? (
            <div role="alert" className="rounded-xl border border-red-800/60 bg-red-950/40 p-4 text-xs text-red-300">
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
            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4 text-xs text-zinc-400">
              No se pudo verificar la disponibilidad. Intenta de nuevo.
            </div>
          ) : allDaySlots.length === 0 ? (
            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4 text-xs text-zinc-400">
              No hay horario laboral configurado para este día.
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2">
              {allDaySlots.map(({ time, isBusy, isPast }) => {
                const active = !isBusy && !isPast && selectedSlot === time;

                if (isPast) {
                  return (
                    <button
                      key={time}
                      type="button"
                      disabled
                      aria-disabled="true"
                      title="Horario pasado"
                      className="py-2.5 rounded-xl border border-zinc-800 bg-zinc-900/40 text-zinc-600 text-xs font-semibold cursor-not-allowed select-none"
                    >
                      {formatTime12Hour(time)}
                    </button>
                  );
                }

                if (isBusy) {
                  return (
                    <button
                      key={time}
                      type="button"
                      disabled
                      aria-disabled="true"
                      title="Horario ocupado"
                      className="py-2.5 rounded-xl border border-red-500/60 bg-red-950/50 text-red-300 text-xs font-semibold cursor-not-allowed select-none"
                    >
                      {formatTime12Hour(time)}
                    </button>
                  );
                }

                return (
                  <button
                    key={time}
                    type="button"
                    disabled={
                      !availabilityLoaded ||
                      availabilityLoading ||
                      nowLocalMilliseconds === null
                    }
                    onClick={() => {
                      setSelectedSlot(time);
                      setErrorMsg(null);
                    }}
                    className={`py-2.5 rounded-xl border text-xs font-semibold transition ${
                      active
                        ? 'bg-amber-400 text-zinc-950 border-amber-400 font-bold'
                        : 'bg-zinc-900/70 border-zinc-800 text-zinc-200 hover:border-zinc-700'
                    } disabled:cursor-not-allowed disabled:opacity-50`}
                  >
                    {formatTime12Hour(time)}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 4. Datos y confirmación */}
        <form
          onSubmit={handleConfirmBooking}
          className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-3"
        >
          <h2 className="text-sm font-semibold text-zinc-200">4. Tus datos para confirmar</h2>

          <input
            type="text"
            placeholder="Tu nombre"
            value={clientName}
            onChange={(e) => setClientName(e.target.value)}
            className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
          />

          <input
            type="tel"
            placeholder="WhatsApp (ej. 0414-0000000)"
            value={clientPhone}
            onChange={(e) => setClientPhone(e.target.value)}
            className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
          />

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-zinc-300">Forma de pago</legend>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={paymentMethod === 'TRANSFER'}
                onClick={() => {
                  setPaymentMethod('TRANSFER');
                  setPaymentCopyNotice(null);
                }}
                className={`rounded-xl border px-3 py-2.5 text-sm font-semibold ${
                  paymentMethod === 'TRANSFER'
                    ? 'border-amber-400 bg-amber-400/10 text-amber-200'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-300'
                }`}
              >
                Transferencia
              </button>
              <button
                type="button"
                aria-pressed={paymentMethod === 'CASH'}
                onClick={() => {
                  setPaymentMethod('CASH');
                  setPaymentReceipt(null);
                  setShowPaymentDetails(false);
                }}
                className={`rounded-xl border px-3 py-2.5 text-sm font-semibold ${
                  paymentMethod === 'CASH'
                    ? 'border-amber-400 bg-amber-400/10 text-amber-200'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-300'
                }`}
              >
                Efectivo
              </button>
            </div>
          </fieldset>

          {paymentMethod === 'TRANSFER' ? (
            <div className="space-y-3">
              <label className="block space-y-1.5 text-sm">
                <span className="text-zinc-300">Porcentaje de anticipo</span>
                <select
                  value={selectedDepositPercentage}
                  onChange={(event) => setSelectedDepositPercentage(Number(event.target.value))}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none"
                >
                  {[50, 60, 70, 80, 90, 100].map((percentage) => (
                    <option key={percentage} value={percentage}>{percentage}%</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => {
                  setShowPaymentDetails((visible) => !visible);
                  setPaymentCopyNotice(null);
                }}
                className="w-full rounded-xl border border-amber-700/60 bg-amber-950/20 px-3.5 py-2.5 text-left text-sm font-semibold text-amber-200 hover:bg-amber-950/40"
              >
                {showPaymentDetails ? 'Ocultar' : 'Ver'} datos de pago de {selectedBarber.name}
              </button>
              {showPaymentDetails && (
                <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950 p-3">
                  {([
                    ['Teléfono', selectedBarber.paymentPhone],
                    ['Cédula', selectedBarber.paymentNationalId],
                    ['Banco', selectedBarber.paymentBank],
                  ] as const).map(([label, value]) => (
                    <div key={label} className="flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0 break-all text-zinc-300">
                        <span className="text-zinc-500">{label}: </span>{value || 'No suministrado'}
                      </span>
                      {value && (
                        <button
                          type="button"
                          onClick={() => void copyPaymentDetail(label, value)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-700 px-2 py-1 text-xs text-zinc-200 hover:border-amber-400/60"
                        >
                          <Clipboard className="h-3 w-3" /> Copiar
                        </button>
                      )}
                    </div>
                  ))}
                  {paymentCopyNotice && <p role="status" className="text-xs text-emerald-300">{paymentCopyNotice}</p>}
                </div>
              )}
              <label className="block space-y-1.5 text-sm">
                <span className="text-zinc-300">Comprobante de pago (obligatorio)</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  required
                  onChange={(e) => setPaymentReceipt(e.target.files?.[0] ?? null)}
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-xs text-zinc-300 file:mr-3 file:rounded-lg file:border-0 file:bg-amber-500 file:px-3 file:py-1.5 file:font-semibold file:text-zinc-950"
                />
                <span className="block text-xs text-zinc-500">
                  {paymentReceipt
                    ? `Comprobante seleccionado: ${paymentReceipt.name}`
                    : 'Debes adjuntar una imagen o PDF (máximo 5 MB) para habilitar la reserva.'}
                </span>
              </label>
            </div>
          ) : (
            <p className="rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-3 text-xs text-zinc-400">
              No necesitas anticipo ni comprobante. El total se paga en efectivo al llegar.
            </p>
          )}

          <div className="flex items-center justify-between pt-1 text-sm">
            <span className="text-zinc-400">
              {paymentMethod === 'CASH' ? 'Total en efectivo al llegar:' : `Anticipo (${selectedDepositPercentage}%):`}
            </span>
            <span className="text-lg font-extrabold text-amber-400">
              {formatCurrency(paymentMethod === 'CASH' ? fullAmount : depositAmount, shop.paymentCurrency)}
            </span>
          </div>

          {errorMsg && (
            <p className="text-xs text-red-400 bg-red-950/40 border border-red-800/50 rounded-lg p-2.5">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={
              !selectedSlotAvailable ||
              submitting ||
              (paymentMethod === 'TRANSFER' && !paymentReceipt)
            }
            className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-amber-900/50 disabled:text-zinc-500 text-zinc-950 font-bold text-sm transition"
          >
            {submitting
              ? 'Guardando reserva...'
              : selectedSlot
              ? `Apartar turno · ${formatTime12Hour(selectedSlot)}`
              : 'Selecciona una hora arriba'}
          </button>
        </form>
      </div>
    </main>
  );
}