'use client';

import React, { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import {
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  DollarSign,
  Ban,
  LogOut,
  MapPin,
  MapPinned,
  MessageCircle,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { formatTime12Hour } from '../../lib/slots';
import {
  convertUsdToCurrency,
  formatCurrency,
  type CurrencyCode,
} from '../../lib/currency';
import {
  localDateTimeToMinutes,
  localWeekday,
  minutesAfterMidnight,
} from '../../lib/local-time';
import PushNotificationsButton from '../../push-notifications-button';
import type { Coordinates } from './location-picker-map';

const LocationPickerMap = dynamic(() => import('./location-picker-map'), {
  ssr: false,
});

interface Appointment {
  id: string;
  startTime: string;
  endTime: string;
  status: string;
  clientName: string;
  clientPhone: string;
  barberId: string;
  barberName: string;
  serviceName: string;
  durationMinutes: number;
  depositAmount: number | null;
  depositCurrency: CurrencyCode;
  paymentMethod: string | null;
  depositPercentage: number | null;
  paymentVerified: boolean | null;
  hasReceipt: boolean;
  servicePriceUsd: number;
  exchangeRate: number;
  barberWhatsappPhone: string | null;
}

function getReceiptAmounts(receipt: ReceiptDetails) {
  const total = convertUsdToCurrency(
    receipt.servicePriceUsd,
    receipt.depositCurrency,
    receipt.exchangeRate
  );
  const paid = receipt.paymentVerified ? receipt.depositAmount ?? 0 : 0;
  const amountAppliedToBalance =
    receipt.paymentMethod === 'CASH' ? paid : receipt.depositAmount ?? 0;
  const balance = Math.max(
    0,
    Math.round((total - amountAppliedToBalance + Number.EPSILON) * 100) / 100
  );
  return { total, paid, balance };
}

function whatsappReceiptUrl(receipt: ReceiptDetails, shopName: string): string | null {
  const receiver = receipt.barberWhatsappPhone?.replace(/\D/g, '');
  if (!receiver || receiver.length < 8 || receiver.length > 15) return null;

  const { total, paid, balance } = getReceiptAmounts(receipt);
  const isCash = receipt.paymentMethod === 'CASH';
  const pendingAdvance =
    !isCash && !receipt.paymentVerified && receipt.depositAmount !== null;
  const paymentLine = isCash
    ? receipt.paymentVerified
      ? `Efectivo recibido: ${formatCurrency(paid, receipt.depositCurrency)}`
      : `Efectivo por cobrar: ${formatCurrency(balance, receipt.depositCurrency)}`
    : pendingAdvance
      ? `Anticipo pendiente de verificar (${receipt.depositPercentage ?? 50}%): ${formatCurrency(receipt.depositAmount ?? 0, receipt.depositCurrency)}`
      : `Anticipo recibido: ${formatCurrency(paid, receipt.depositCurrency)}`;
  const balanceLabel =
    !isCash && !receipt.paymentVerified
      ? 'Saldo tras el anticipo (pendiente de verificar)'
      : 'Saldo restante';
  const lines = [
    `Comprobante de cita - ${shopName}`,
    `Folio: ${receipt.id.slice(-8)}`,
    `Cliente: ${receipt.clientName}`,
    `Teléfono: ${receipt.clientPhone}`,
    `Servicio: ${receipt.serviceName}`,
    `Fecha y hora: ${receipt.startTime.replace('T', ' ')}`,
    `Método de pago: ${isCash ? 'Efectivo al llegar' : 'Transferencia'}`,
    `Total del servicio: ${formatCurrency(total, receipt.depositCurrency)}`,
    paymentLine,
    `${balanceLabel}: ${formatCurrency(balance, receipt.depositCurrency)}`,
    receipt.hasReceipt ? 'Comprobante del cliente: adjunto en FlowBook' : 'Comprobante del cliente: no adjuntado',
  ];
  return `https://wa.me/${receiver}?text=${encodeURIComponent(lines.join('\n'))}`;
}

interface Barber {
  id: string;
  name: string;
  email: string | null;
  photoUrl: string | null;
  paymentPhone: string | null;
  paymentNationalId: string | null;
  paymentBank: string | null;
  whatsappPhone: string | null;
  isActive: boolean;
  workingHours: Record<
    string,
    { start: string; end?: string; lastAppointment?: string } | null
  >;
}

interface BarberBlock {
  id: string;
  barberId: string;
  barberName: string;
  startTime: string;
  endTime: string;
  reason: string | null;
}

interface AppointmentNotification {
  eventId: string;
  eventType: 'BOOKED' | 'RESCHEDULED' | 'CANCELLED' | 'STATUS_CHANGED' | 'PAYMENT_VERIFIED';
  statusAtEvent: string;
  id: string;
  startTime: string;
  clientName: string;
  serviceName: string;
  depositAmount: number | null;
  depositCurrency: CurrencyCode;
  paymentMethod: string | null;
  depositPercentage: number | null;
  paymentVerified: boolean | null;
  clientPhone: string;
  durationMinutes: number;
  servicePriceUsd: number;
  exchangeRate: number;
  barberWhatsappPhone: string | null;
  hasReceipt: boolean;
}

interface AdminService {
  id: string;
  name: string;
  description: string | null;
  price: number;
  durationMinutes: number;
  isActive: boolean;
}

interface ServiceDraft {
  name: string;
  description: string;
  price: string;
  durationMinutes: string;
}

interface CurrencySettings {
  paymentCurrency: CurrencyCode;
  exchangeRate: string;
  depositPercentage: string;
  address: string;
  latitude: string;
  longitude: string;
}

interface BarberPaymentDraft {
  paymentPhone: string;
  paymentNationalId: string;
  paymentBank: string;
  whatsappPhone: string;
}

type BarberScheduleDraft = Record<
  string,
  { start: string; lastAppointment: string } | null
>;

const WEEKDAYS = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
];

function formatTimeFromMinutes(minutes: number): string {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(
    normalized % 60
  ).padStart(2, '0')}`;
}

function scheduleAppointmentOptions(start: string): string[] {
  const startMinute = minutesAfterMidnight(start);
  if (startMinute === null) return [];

  const options: string[] = [];
  for (let minute = startMinute + 60; minute < 1440; minute += 60) {
    options.push(formatTimeFromMinutes(minute));
  }
  return options;
}

function createBarberScheduleDraft(
  workingHours: Barber['workingHours']
): BarberScheduleDraft {
  return Object.fromEntries(
    WEEKDAYS.map((_, day) => {
      const workingDay = workingHours[String(day)];
      if (!workingDay) return [String(day), null];

      const start = minutesAfterMidnight(workingDay.start);
      const lastAppointment = workingDay.lastAppointment
        ? minutesAfterMidnight(workingDay.lastAppointment)
        : workingDay.end
          ? minutesAfterMidnight(workingDay.end)
          : null;
      if (start === null || lastAppointment === null) return [String(day), null];

      const defaultLastAppointment =
        workingDay.lastAppointment !== undefined
          ? lastAppointment
          : start +
            Math.max(0, Math.floor((lastAppointment - 60 - start) / 60)) * 60;
      return [
        String(day),
        {
          start: workingDay.start,
          lastAppointment: formatTimeFromMinutes(defaultLastAppointment),
        },
      ];
    })
  );
}

interface ReceiptDetails {
  id: string;
  clientName: string;
  clientPhone: string;
  serviceName: string;
  startTime: string;
  depositAmount: number | null;
  depositCurrency: CurrencyCode;
  paymentMethod: string | null;
  depositPercentage: number | null;
  paymentVerified: boolean | null;
  servicePriceUsd: number;
  exchangeRate: number;
  barberWhatsappPhone: string | null;
  hasReceipt: boolean;
}

interface SessionInfo {
  role: 'OWNER' | 'BARBER';
  shopName: string;
  barberName: string | null;
  slug: string;
  devBypass: boolean;
}

function localDateString(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

function addLocalDays(dateString: string, days: number): string {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(year, month - 1, day + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

function getWeekBounds(dateString: string): { startDate: string; endDate: string } {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  const offsetFromMonday = (date.getDay() + 6) % 7;
  const startDate = addLocalDays(dateString, -offsetFromMonday);
  return { startDate, endDate: addLocalDays(startDate, 7) };
}

function displayTime(dateTime: string): string {
  const time = dateTime.split('T')[1]?.slice(0, 5);
  return time ? formatTime12Hour(time) : dateTime;
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    PENDING_PAYMENT: 'Pendiente de pago',
    CONFIRMED: 'Confirmada',
    COMPLETED: 'Completada',
    CANCELLED: 'Cancelada',
    NO_SHOW: 'No asistió',
  };
  return labels[status] ?? status;
}

function appointmentEventLabel(eventType: AppointmentNotification['eventType']): string {
  const labels: Record<AppointmentNotification['eventType'], string> = {
    BOOKED: 'Nueva cita',
    RESCHEDULED: 'Cita reprogramada',
    CANCELLED: 'Cita cancelada',
    STATUS_CHANGED: 'Cita actualizada',
    PAYMENT_VERIFIED: 'Pago verificado',
  };
  return labels[eventType];
}

const BLOCK_TIME_OPTIONS = Array.from({ length: 29 }, (_, index) => {
  const totalMinutes = 8 * 60 + index * 30;
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(
    totalMinutes % 60
  ).padStart(2, '0')}`;
});
const MAX_BARBER_PHOTO_SIZE_BYTES = 2 * 1024 * 1024;
const BARBER_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);

function readBarberPhoto(file: File): Promise<string> {
  if (!BARBER_PHOTO_TYPES.has(file.type)) {
    throw new Error('La foto debe estar en formato JPG, PNG, WebP o AVIF.');
  }
  if (file.size > MAX_BARBER_PHOTO_SIZE_BYTES) {
    throw new Error('La foto no puede superar los 2 MB.');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('No se pudo leer el archivo de imagen.'));
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'));
    reader.readAsDataURL(file);
  });
}

export default function AdminDashboardPage() {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [notifications, setNotifications] = useState<AppointmentNotification[]>([]);
  const [barbers, setBarbers] = useState<Barber[]>([]);
  const [barberPaymentDrafts, setBarberPaymentDrafts] = useState<Record<string, BarberPaymentDraft>>({});
  const [barberScheduleDrafts, setBarberScheduleDrafts] = useState<
    Record<string, BarberScheduleDraft>
  >({});
  const [services, setServices] = useState<AdminService[]>([]);
  const [serviceDrafts, setServiceDrafts] = useState<Record<string, ServiceDraft>>({});
  const [blocks, setBlocks] = useState<BarberBlock[]>([]);
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>({
    paymentCurrency: 'USD',
    exchangeRate: '1',
    depositPercentage: '50',
    address: '',
    latitude: '',
    longitude: '',
  });
  const [isLocationMapOpen, setIsLocationMapOpen] = useState(false);
  const [locationPickerDraft, setLocationPickerDraft] = useState<Coordinates | null>(null);
  const [newService, setNewService] = useState({
    name: '',
    description: '',
    price: '',
    durationMinutes: '30',
  });
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedBarberId, setSelectedBarberId] = useState('');
  const [viewMode, setViewMode] = useState<'day' | 'week'>('day');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [savingBarberId, setSavingBarberId] = useState<string | null>(null);
  const [savingServiceId, setSavingServiceId] = useState<string | null>(null);
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [savingCurrencySettings, setSavingCurrencySettings] = useState(false);
  const [creatingService, setCreatingService] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newBarber, setNewBarber] = useState({ name: '', email: '', password: '' });
  const [newBarberPhoto, setNewBarberPhoto] = useState<File | null>(null);
  const [newBlock, setNewBlock] = useState({ barberId: '', startTime: '12:00', endTime: '13:00', reason: '' });
  const notificationCursorRef = useRef<string | null>(null);

  const loadAppointments = useCallback(async (
    date: string,
    barberId: string,
    mode: 'day' | 'week' = viewMode
  ) => {
    if (!date) return;
    const query =
      mode === 'week'
        ? new URLSearchParams(getWeekBounds(date))
        : new URLSearchParams({ date });
    if (barberId) query.set('barberId', barberId);
    const response = await fetch(`/api/admin/appointments?${query.toString()}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'No se pudieron cargar las citas');
    setAppointments(data.appointments);
  }, [viewMode]);

  const loadBarbers = useCallback(async () => {
    const response = await fetch('/api/admin/barbers');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'No se pudo cargar el equipo');
    setBarbers(data.barbers);
    setBarberPaymentDrafts(
      Object.fromEntries(
        data.barbers.map((barber: Barber) => [
          barber.id,
          {
            paymentPhone: barber.paymentPhone ?? '',
            paymentNationalId: barber.paymentNationalId ?? '',
            paymentBank: barber.paymentBank ?? '',
            whatsappPhone: barber.whatsappPhone ?? '',
          },
        ])
      )
    );
    setBarberScheduleDrafts(
      Object.fromEntries(
        data.barbers.map((barber: Barber) => [
          barber.id,
          createBarberScheduleDraft(barber.workingHours),
        ])
      )
    );
  }, []);

  const loadServices = useCallback(async () => {
    const response = await fetch('/api/admin/services');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'No se pudieron cargar los servicios');
    setServices(data.services);
    setServiceDrafts(
      Object.fromEntries(
        data.services.map((service: AdminService) => [
          service.id,
          {
            name: service.name,
            description: service.description ?? '',
            price: String(service.price),
            durationMinutes: String(service.durationMinutes),
          },
        ])
      )
    );
  }, []);

  const loadCurrencySettings = useCallback(async () => {
    const response = await fetch('/api/admin/settings');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'No se pudo cargar la moneda');
    setCurrencySettings({
      paymentCurrency: data.paymentCurrency === 'VES' ? 'VES' : 'USD',
      exchangeRate: String(data.exchangeRate),
      depositPercentage: String(data.depositPercentage),
      address: data.address ?? '',
      latitude: data.latitude == null ? '' : String(data.latitude),
      longitude: data.longitude == null ? '' : String(data.longitude),
    });
  }, []);

  const loadBlocks = useCallback(async (date: string, barberId: string) => {
    if (!date) return;
    const query = new URLSearchParams({ date });
    if (barberId) query.set('barberId', barberId);
    const response = await fetch(`/api/admin/blocks?${query.toString()}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'No se pudieron cargar los bloqueos');
    setBlocks(data.blocks);
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        const response = await fetch('/api/admin/session');
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'No se pudo validar la sesión');
        if (!data.authenticated) {
          router.replace('/admin');
          return;
        }
        if (pathname === '/barbero' && data.role !== 'BARBER') {
          router.replace('/admin/dashboard');
          return;
        }
        if (pathname !== '/barbero' && data.role === 'BARBER') {
          router.replace('/barbero');
          return;
        }

        const date = localDateString();
        if (!active) return;
        setSession({
          role: data.role,
          shopName: data.shopName,
          barberName: data.barberName,
          slug: data.slug,
          devBypass: data.devBypass === true,
        });
        setSelectedDate(date);
        await Promise.all([
          loadAppointments(date, '', 'day'),
          loadBlocks(date, ''),
          loadBarbers(),
          data.role === 'OWNER'
            ? Promise.all([loadServices(), loadCurrencySettings()])
            : Promise.resolve(),
        ]);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Error al cargar el panel');
      } finally {
        if (active) setLoading(false);
      }
    }

    initialize();
    return () => {
      active = false;
    };
  }, [loadAppointments, loadBarbers, loadBlocks, loadCurrencySettings, loadServices, pathname, router]);

  useEffect(() => {
    if (session?.role !== 'BARBER') return;

    let active = true;
    let checking = false;
    async function checkForAppointments() {
      if (checking) return;
      checking = true;
      try {
        const since = notificationCursorRef.current ?? new Date().toISOString();
        notificationCursorRef.current = since;
        const query = new URLSearchParams({ since });
        const response = await fetch(`/api/admin/notifications?${query.toString()}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'No se pudieron consultar las notificaciones');
        if (!active) return;

        notificationCursorRef.current = data.nextCursor;
        if (data.notifications.length > 0) {
          setNotifications((current) => {
            const knownIds = new Set(current.map((item) => item.eventId));
            const fresh = data.notifications.filter(
              (item: AppointmentNotification) => !knownIds.has(item.eventId)
            );
            return [...fresh, ...current].slice(0, 25);
          });
        }
      } catch (cause) {
        if (active) {
          setError(cause instanceof Error ? cause.message : 'No se pudieron consultar las notificaciones');
        }
      } finally {
        checking = false;
      }
    }

    void checkForAppointments();
    const intervalId = window.setInterval(() => void checkForAppointments(), 30_000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [session?.role]);

  const summary = useMemo(() => {
    const pending = appointments.filter(
      (appointment) =>
        appointment.status === 'PENDING_PAYMENT' ||
        (appointment.paymentMethod === 'CASH' &&
          !appointment.paymentVerified &&
          appointment.status !== 'CANCELLED')
    ).length;
    const confirmed = appointments.filter((appointment) => appointment.status === 'CONFIRMED').length;
    const collected = appointments
      .filter((appointment) => appointment.paymentVerified && appointment.depositAmount !== null)
      .reduce(
        (total, appointment) => {
          total[appointment.depositCurrency] += appointment.depositAmount ?? 0;
          return total;
        },
        { USD: 0, VES: 0 }
      );
    const collectedLabel = (Object.entries(collected) as [CurrencyCode, number][])
      .filter(([, amount]) => amount > 0)
      .map(([currency, amount]) => formatCurrency(amount, currency))
      .join(' · ') || formatCurrency(0, currencySettings.paymentCurrency);
    return { total: appointments.length, pending, confirmed, collectedLabel };
  }, [appointments, currencySettings.paymentCurrency]);

  const availabilityByBarber = useMemo(() => {
    if (!selectedDate) return [];
    const weekday = localWeekday(selectedDate);
    const localDayStart = localDateTimeToMinutes(`${selectedDate} 00:00:00`);
    if (weekday === null || localDayStart === null) return [];
    const ownerView = session?.role === 'OWNER';
    const availableBarbers = barbers.filter(
      (barber) =>
        barber.isActive &&
        (!ownerView || !selectedBarberId || barber.id === selectedBarberId)
    );

    return availableBarbers.map((barber) => {
      const workingDay = barber.workingHours[String(weekday)];
      const start = workingDay ? minutesAfterMidnight(workingDay.start) : null;
      const configuredLastAppointment = workingDay?.lastAppointment
        ? minutesAfterMidnight(workingDay.lastAppointment)
        : null;
      const legacyClosingTime = workingDay?.end
        ? minutesAfterMidnight(workingDay.end)
        : null;
      const lastAppointmentStart =
        configuredLastAppointment ??
        (legacyClosingTime === null ? null : legacyClosingTime - 60);
      if (
        start === null ||
        lastAppointmentStart === null ||
        lastAppointmentStart < start
      ) {
        return { barber, slots: [] };
      }

      const dayAppointments = appointments.filter(
        (appointment) =>
          appointment.barberId === barber.id &&
          appointment.startTime.slice(0, 10) === selectedDate &&
          appointment.status !== 'CANCELLED'
      );
      const dayBlocks = blocks.filter((block) => block.barberId === barber.id);
      const slots = [];
      for (let minute = start; minute <= lastAppointmentStart; minute += 60) {
        const slotStart = localDayStart + minute;
        const slotEnd = slotStart + 60;
        const occupiedByAppointment = dayAppointments.some((appointment) => {
          const appointmentStart = localDateTimeToMinutes(appointment.startTime);
          const appointmentEnd = localDateTimeToMinutes(appointment.endTime);
          return (
            appointmentStart !== null &&
            appointmentEnd !== null &&
            slotStart < appointmentEnd &&
            slotEnd > appointmentStart
          );
        });
        const occupiedByBlock = dayBlocks.some((block) => {
          const blockStart = localDateTimeToMinutes(block.startTime);
          const blockEnd = localDateTimeToMinutes(block.endTime);
          return (
            blockStart !== null &&
            blockEnd !== null &&
            slotStart < blockEnd &&
            slotEnd > blockStart
          );
        });
        slots.push({ minute, occupied: occupiedByAppointment || occupiedByBlock });
      }
      return { barber, slots };
    });
  }, [appointments, barbers, blocks, selectedBarberId, selectedDate, session?.role]);

  async function refreshAppointments(
    date = selectedDate,
    barberId = selectedBarberId,
    mode = viewMode
  ) {
    try {
      await loadAppointments(date, barberId, mode);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudieron cargar las citas');
    }
  }

  async function saveCurrencySettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingCurrencySettings(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentCurrency: currencySettings.paymentCurrency,
          exchangeRate: Number(currencySettings.exchangeRate),
          depositPercentage: Number(currencySettings.depositPercentage),
          address: currencySettings.address,
          latitude: currencySettings.latitude === '' ? null : Number(currencySettings.latitude),
          longitude: currencySettings.longitude === '' ? null : Number(currencySettings.longitude),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo guardar la moneda');
      setCurrencySettings({
        paymentCurrency: data.paymentCurrency,
        exchangeRate: String(data.exchangeRate),
        depositPercentage: String(data.depositPercentage),
        address: data.address ?? '',
        latitude: data.latitude == null ? '' : String(data.latitude),
        longitude: data.longitude == null ? '' : String(data.longitude),
      });
      setNotice('La moneda, la tasa y el porcentaje de anticipo se guardaron para las próximas reservas.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar la moneda');
    } finally {
      setSavingCurrencySettings(false);
    }
  }

  async function addService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreatingService(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...newService,
          price: Number(newService.price),
          durationMinutes: Number(newService.durationMinutes),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo crear el servicio');
      setNewService({ name: '', description: '', price: '', durationMinutes: '30' });
      setNotice('Servicio creado con precio base en USD.');
      await loadServices();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo crear el servicio');
    } finally {
      setCreatingService(false);
    }
  }

  async function saveService(service: AdminService) {
    setSavingServiceId(service.id);
    setError(null);
    setNotice(null);
    try {
      const draft = serviceDrafts[service.id];
      const response = await fetch('/api/admin/services', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId: service.id,
          name: draft.name,
          description: draft.description,
          price: Number(draft.price),
          durationMinutes: Number(draft.durationMinutes),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo actualizar el servicio');
      setNotice(`Servicio "${data.service.name}" actualizado.`);
      setEditingServiceId(null);
      await loadServices();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar el servicio');
    } finally {
      setSavingServiceId(null);
    }
  }

  async function setServiceActive(service: AdminService) {
    const nextActive = !service.isActive;
    const confirmation = nextActive
      ? `¿Reactivar el servicio "${service.name}"?`
      : `¿Eliminar "${service.name}" del catálogo? Se conservará en las citas anteriores.`;
    if (!window.confirm(confirmation)) return;

    setSavingServiceId(service.id);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/services', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceId: service.id, isActive: nextActive }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo actualizar el servicio');
      setNotice(
        nextActive
          ? `Servicio "${service.name}" reactivado.`
          : `Servicio "${service.name}" eliminado del catálogo; el historial se conservó.`
      );
      await loadServices();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar el servicio');
    } finally {
      setSavingServiceId(null);
    }
  }

  function cancelServiceEdit(service: AdminService) {
    setServiceDrafts((current) => ({
      ...current,
      [service.id]: {
        name: service.name,
        description: service.description ?? '',
        price: String(service.price),
        durationMinutes: String(service.durationMinutes),
      },
    }));
    setEditingServiceId(null);
  }

  async function addBlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/blocks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: selectedDate,
          barberId: session.role === 'BARBER' ? undefined : newBlock.barberId || selectedBarberId,
          startTime: newBlock.startTime,
          endTime: newBlock.endTime,
          reason: newBlock.reason,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo guardar el bloqueo');
      setNewBlock((current) => ({ ...current, reason: '' }));
      setNotice('El horario se bloqueó correctamente.');
      await loadBlocks(selectedDate, selectedBarberId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el bloqueo');
    } finally {
      setSubmitting(false);
    }
  }

  async function removeBlock(blockId: string) {
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/blocks', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blockId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo eliminar el bloqueo');
      setNotice('Se liberó el horario.');
      await loadBlocks(selectedDate, selectedBarberId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo eliminar el bloqueo');
    }
  }

  async function updateAppointment(id: string, payload: { status?: string; verified?: boolean }) {
    setError(null);
    setNotice(null);
    try {
      const response = payload.verified
        ? await fetch('/api/payments/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ appointmentId: id }),
          })
        : await fetch(`/api/admin/appointments/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo actualizar la cita');
      if (payload.verified) {
        setNotifications((current) =>
          current.map((notification) =>
            notification.id === id ? { ...notification, paymentVerified: true } : notification
          )
        );
      }
      setNotice('El cambio se guardó correctamente.');
      await refreshAppointments();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar la cita');
    }
  }

  async function addBarber(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/barbers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...newBarber,
          photoUrl: newBarberPhoto ? await readBarberPhoto(newBarberPhoto) : null,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo agregar el barbero');
      setNewBarber({ name: '', email: '', password: '' });
      setNewBarberPhoto(null);
      setNotice('Se creó el acceso del barbero. Comparte sus credenciales de forma segura.');
      await loadBarbers();
      await refreshAppointments();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo agregar el barbero');
    } finally {
      setSubmitting(false);
    }
  }

  async function setBarberActive(barber: Barber) {
    const nextActive = !barber.isActive;
    const confirmation = nextActive
      ? `¿Reactivar a ${barber.name}?`
      : `¿Eliminar a ${barber.name} del equipo? Sus citas y su historial se conservarán.`;
    if (!window.confirm(confirmation)) return;

    setSavingBarberId(barber.id);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/barbers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barberId: barber.id, isActive: nextActive }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo actualizar el barbero');
      setNotice(
        barber.isActive
          ? 'Barbero eliminado del equipo. Sus citas anteriores se conservaron.'
          : 'Barbero reactivado.'
      );
      await loadBarbers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar el barbero');
    } finally {
      setSavingBarberId(null);
    }
  }

  async function updateBarberPhoto(barberId: string, file: File | null) {
    setSavingBarberId(barberId);
    setError(null);
    setNotice(null);
    try {
      const photoUrl = file ? await readBarberPhoto(file) : null;
      const response = await fetch('/api/admin/barbers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barberId, photoUrl }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo guardar la foto');
      setNotice(file ? 'Foto del barbero actualizada.' : 'Foto del barbero eliminada.');
      await loadBarbers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar la foto');
    } finally {
      setSavingBarberId(null);
    }
  }

  async function saveBarberPaymentDetails(event: FormEvent<HTMLFormElement>, barberId: string) {
    event.preventDefault();
    const details = barberPaymentDrafts[barberId];
    if (!details) return;
    setSavingBarberId(barberId);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/barbers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barberId, ...details }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudieron guardar los datos de pago');
      setNotice(`Datos de pago de ${data.barber.name} actualizados.`);
      await loadBarbers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudieron guardar los datos de pago');
    } finally {
      setSavingBarberId(null);
    }
  }

  async function saveBarberSchedule(event: FormEvent<HTMLFormElement>, barberId: string) {
    event.preventDefault();
    const workingHours = barberScheduleDrafts[barberId];
    if (!workingHours) return;
    setSavingBarberId(barberId);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/barbers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barberId, workingHours }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo guardar el horario');
      setNotice('Tu horario semanal fue actualizado.');
      await loadBarbers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el horario');
    } finally {
      setSavingBarberId(null);
    }
  }

  async function logout() {
    await fetch('/api/admin/session', { method: 'DELETE' });
    router.replace('/admin');
  }

  if (loading || !session) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100 grid place-items-center p-4">
        <p className="text-sm text-zinc-400">{error ?? 'Cargando panel...'}</p>
      </main>
    );
  }

  const isOwner = session.role === 'OWNER';

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-5">
          <div>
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
            <h1 className="mt-2 text-2xl font-bold">{session.shopName}</h1>
            <p className="mt-1 text-sm text-zinc-400">
              {isOwner ? 'Panel de administración' : `Agenda de ${session.barberName ?? 'barbero'}`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {session.slug && (
              <Link
                href={`/b/${encodeURIComponent(session.slug)}`}
                target="_blank"
                rel="noreferrer"
                className="rounded-xl border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-900"
              >
                Ver reservas
              </Link>
            )}
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-900"
            >
              <LogOut className="h-4 w-4" /> {session.devBypass ? 'Cambiar de cuenta' : 'Salir'}
            </button>
          </div>
        </header>

        {session.role === 'BARBER' && (
          <section className="mt-5 max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
            <p className="mb-2 text-sm font-semibold">Recordatorios de tu agenda</p>
            <p className="mb-3 text-xs text-zinc-400">
              Recibe avisos una hora antes y al comenzar cada cita en este dispositivo.
            </p>
            <PushNotificationsButton role="BARBER" />
          </section>
        )}

        <section className="mt-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">Agenda de citas</h2>
            <p className="mt-1 text-sm text-zinc-400">
              {viewMode === 'day' ? 'Consulta las reservas del día.' : 'Consulta las reservas de la semana seleccionada.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="flex rounded-xl border border-zinc-700 bg-zinc-900 p-1">
              {(['day', 'week'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setViewMode(mode);
                    void refreshAppointments(selectedDate, selectedBarberId, mode);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    viewMode === mode
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {mode === 'day' ? 'Día' : 'Semana'}
                </button>
              ))}
            </div>
            {isOwner && (
              <select
                value={selectedBarberId}
                onChange={(event) => {
                  setSelectedBarberId(event.target.value);
                  void refreshAppointments(selectedDate, event.target.value);
                  void loadBlocks(selectedDate, event.target.value);
                }}
                className="rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm"
              >
                <option value="">Todo el equipo</option>
                {barbers.map((barber) => (
                  <option key={barber.id} value={barber.id}>{barber.name}</option>
                ))}
              </select>
            )}
            <label className="flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2">
              <CalendarDays className="h-4 w-4 text-amber-400" />
              <input
                type="date"
                value={selectedDate}
                onChange={(event) => {
                  setSelectedDate(event.target.value);
                  void refreshAppointments(event.target.value);
                  void loadBlocks(event.target.value, selectedBarberId);
                }}
                className="bg-transparent text-sm text-zinc-200 outline-none"
              />
            </label>
          </div>
        </section>

        {error && (
          <p role="alert" className="mt-4 rounded-xl border border-red-800/60 bg-red-950/40 p-3 text-sm text-red-300">
            {error}
          </p>
        )}
        {notice && (
          <p className="mt-4 rounded-xl border border-emerald-800/60 bg-emerald-950/30 p-3 text-sm text-emerald-300">
            {notice}
          </p>
        )}

        {notifications.length > 0 && (
          <section
            aria-live="polite"
            className="mt-5 rounded-2xl border border-amber-700/50 bg-amber-950/20 p-4"
          >
            <h2 className="font-semibold text-amber-200">Notificaciones de citas</h2>
            <div className="mt-3 space-y-2">
              {notifications.map((notification) => {
                const amounts = getReceiptAmounts(notification);
                const whatsappUrl = whatsappReceiptUrl(notification, session?.shopName ?? 'FlowBook');
                return (
                  <article
                    key={notification.eventId}
                    className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-zinc-100">
                          {notification.clientName} · {notification.clientPhone}
                        </p>
                        <p className="mt-1 text-xs text-zinc-400">
                          {notification.serviceName} · {notification.durationMinutes} min · {notification.startTime.slice(0, 10)} · {displayTime(notification.startTime)}
                        </p>
                      </div>
                      <span className="rounded-full bg-amber-950/50 px-2.5 py-1 text-[10px] font-semibold text-amber-200">
                        {appointmentEventLabel(notification.eventType)} · #{notification.id.slice(-8)}
                      </span>
                    </div>
                    <div className="mt-3 grid gap-1 border-t border-zinc-800 pt-3 text-xs text-zinc-300 sm:grid-cols-2">
                      <p>Método: {notification.paymentMethod === 'CASH' ? 'Efectivo al llegar' : 'Transferencia'}</p>
                      <p>Total: {formatCurrency(amounts.total, notification.depositCurrency)}</p>
                      {notification.paymentMethod === 'CASH' ? (
                        <p>{notification.paymentVerified ? 'Efectivo recibido' : 'Efectivo por cobrar'}: {formatCurrency(amounts.total, notification.depositCurrency)}</p>
                      ) : (
                        <p>
                          {notification.paymentVerified ? 'Anticipo recibido' : `Anticipo pendiente de verificar (${notification.depositPercentage ?? 50}%)`}:{' '}
                          {formatCurrency(notification.depositAmount ?? 0, notification.depositCurrency)}
                        </p>
                      )}
                      <p className="font-semibold text-amber-200">
                        {notification.paymentMethod !== 'CASH' && !notification.paymentVerified
                          ? 'Saldo tras el anticipo'
                          : 'Saldo restante'}: {formatCurrency(amounts.balance, notification.depositCurrency)}
                      </p>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {notification.hasReceipt && (
                        <a
                          href={`/api/admin/receipts/${encodeURIComponent(notification.id)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-lg border border-amber-700/60 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-950/50"
                        >
                          Ver comprobante adjunto
                        </a>
                      )}
                      {whatsappUrl ? (
                        <a
                          href={whatsappUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-600"
                        >
                          <MessageCircle className="h-3.5 w-3.5" /> Abrir WhatsApp para enviar
                        </a>
                      ) : (
                        <span className="self-center text-xs text-zinc-500">
                        Configura el WhatsApp del barbero en Equipo para preparar el mensaje.
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        <section className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: viewMode === 'day' ? 'Citas del día' : 'Citas de la semana', value: summary.total, icon: CalendarDays },
            { label: 'Pendientes de pago', value: summary.pending, icon: Clock3 },
            { label: 'Confirmadas', value: summary.confirmed, icon: CheckCircle2 },
            { label: 'Anticipos verificados', value: summary.collectedLabel, icon: DollarSign },
          ].map(({ label, value, icon: Icon }) => (
            <div key={label} className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="flex items-center justify-between text-zinc-400">
                <span className="text-xs">{label}</span>
                <Icon className="h-4 w-4 text-amber-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-zinc-100">{value}</div>
            </div>
          ))}
        </section>

        <section className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">Turnos ocupados y disponibles</h2>
            <p className="text-xs text-zinc-500">{selectedDate} · bloques de 60 minutos</p>
          </div>
          {availabilityByBarber.length === 0 ? (
            <p className="mt-3 text-sm text-zinc-500">Selecciona un barbero activo para consultar su disponibilidad.</p>
          ) : (
            <div className="mt-4 space-y-4">
              {availabilityByBarber.map(({ barber, slots }) => (
                <div key={barber.id}>
                  {(isOwner || availabilityByBarber.length > 1) && (
                    <h3 className="mb-2 text-sm font-medium text-zinc-300">{barber.name}</h3>
                  )}
                  {slots.length === 0 ? (
                    <p className="text-xs text-zinc-500">No trabaja en esta fecha o no tiene turnos de una hora.</p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                      {slots.map((slot) => {
                        const start = `${String(Math.floor(slot.minute / 60)).padStart(2, '0')}:${String(slot.minute % 60).padStart(2, '0')}`;
                        const endMinute = slot.minute + 60;
                        const end = `${String(Math.floor(endMinute / 60)).padStart(2, '0')}:${String(endMinute % 60).padStart(2, '0')}`;
                        return (
                          <div
                            key={`${barber.id}-${slot.minute}`}
                            className={`rounded-lg border px-3 py-2 ${
                              slot.occupied
                                ? 'border-red-900/60 bg-red-950/30 text-red-200'
                                : 'border-emerald-900/60 bg-emerald-950/30 text-emerald-200'
                            }`}
                          >
                            <p className="text-xs font-semibold">{formatTime12Hour(start)}–{formatTime12Hour(end)}</p>
                            <p className="mt-0.5 text-[10px]">{slot.occupied ? 'Ocupado' : 'Disponible'}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="mt-6 space-y-3">
          {appointments.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-700 bg-zinc-900/40 px-5 py-12 text-center">
              <CalendarDays className="mx-auto h-8 w-8 text-zinc-600" />
              <p className="mt-3 font-semibold">
                {viewMode === 'day' ? 'No hay citas para este día' : 'No hay citas esta semana'}
              </p>
              <p className="mt-1 text-sm text-zinc-500">Prueba con otra fecha o revisa más tarde.</p>
            </div>
          ) : (
            appointments.map((appointment) => {
              const amounts = getReceiptAmounts(appointment);
              const whatsappUrl = whatsappReceiptUrl(appointment, session?.shopName ?? 'FlowBook');
              return (
                <article
                  key={appointment.id}
                  className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 sm:p-5"
                >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-[88px] rounded-xl bg-zinc-950 px-3 py-2 text-center">
                      {viewMode === 'week' && (
                        <div className="mb-1 text-[10px] text-zinc-500">{appointment.startTime.slice(0, 10)}</div>
                      )}
                      <div className="text-sm font-bold text-amber-300">{displayTime(appointment.startTime)}</div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">{appointment.durationMinutes} min</div>
                    </div>
                    <div>
                      <h3 className="font-semibold">{appointment.clientName}</h3>
                      <p className="mt-0.5 text-[10px] uppercase tracking-wide text-zinc-500">
                        Comprobante · #{appointment.id.slice(-8)}
                      </p>
                      <a
                        href={`tel:${appointment.clientPhone}`}
                        className="mt-0.5 inline-block text-xs text-zinc-400 hover:text-amber-300"
                      >
                        {appointment.clientPhone}
                      </a>
                      <p className="mt-1 text-sm text-zinc-300">{appointment.serviceName}</p>
                      {isOwner && (
                        <p className="mt-1 inline-flex items-center gap-1 text-xs text-zinc-500">
                          <UserRound className="h-3 w-3" /> {appointment.barberName}
                        </p>
                      )}
                    </div>
                  </div>
                  <span
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                      appointment.status === 'CONFIRMED' || appointment.status === 'COMPLETED'
                        ? 'border-emerald-700/60 bg-emerald-950/40 text-emerald-300'
                        : appointment.status === 'PENDING_PAYMENT'
                        ? 'border-amber-700/60 bg-amber-950/30 text-amber-300'
                        : 'border-zinc-700 bg-zinc-950 text-zinc-400'
                    }`}
                  >
                    {statusLabel(appointment.status)}
                  </span>
                </div>

                <div className="mt-4 grid gap-1 border-t border-zinc-800 pt-3 text-xs text-zinc-300 sm:grid-cols-2">
                  <p>Método de pago: {appointment.paymentMethod === 'CASH' ? 'Efectivo al llegar' : 'Transferencia'}</p>
                  <p>Total del servicio: {formatCurrency(amounts.total, appointment.depositCurrency)}</p>
                  {appointment.paymentMethod === 'CASH' ? (
                    <p>
                      {appointment.paymentVerified ? 'Efectivo recibido' : 'Efectivo por cobrar'}:{' '}
                      {formatCurrency(amounts.total, appointment.depositCurrency)}
                    </p>
                  ) : (
                    <p>
                      {appointment.paymentVerified
                        ? 'Anticipo recibido'
                        : `Anticipo pendiente de verificar (${appointment.depositPercentage ?? 50}%)`}:{' '}
                      {formatCurrency(appointment.depositAmount ?? 0, appointment.depositCurrency)}
                    </p>
                  )}
                  <p className="font-semibold text-amber-200">
                    {appointment.paymentMethod !== 'CASH' && !appointment.paymentVerified
                      ? 'Saldo tras el anticipo'
                      : 'Saldo restante'}: {formatCurrency(amounts.balance, appointment.depositCurrency)}
                  </p>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-3">
                  <div className="text-xs text-zinc-400">
                    <span>
                      {appointment.paymentMethod === 'CASH'
                        ? 'Pago en efectivo: '
                        : `Anticipo${appointment.depositPercentage ? ` (${appointment.depositPercentage}%)` : ''}: `}
                    </span>
                    <strong className="text-zinc-200">
                      {appointment.depositAmount === null
                        ? '—'
                        : formatCurrency(appointment.depositAmount, appointment.depositCurrency)}
                    </strong>
                    {isOwner && (
                      <span className={appointment.paymentVerified ? 'ml-2 text-emerald-400' : 'ml-2 text-amber-400'}>
                        {appointment.paymentVerified
                          ? 'Pago recibido'
                          : appointment.paymentMethod === 'CASH'
                            ? 'Pendiente al llegar'
                            : 'Pago por verificar'}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {appointment.hasReceipt && (
                      <a
                        href={`/api/admin/receipts/${encodeURIComponent(appointment.id)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
                      >
                        Ver comprobante
                      </a>
                    )}
                    {whatsappUrl && (
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700/70 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-950/40"
                      >
                        <MessageCircle className="h-3.5 w-3.5" /> Abrir WhatsApp para enviar
                      </a>
                    )}
                    {isOwner && !appointment.paymentVerified && appointment.depositAmount !== null && appointment.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        onClick={() => void updateAppointment(appointment.id, { verified: true })}
                        className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-zinc-950 hover:bg-amber-400"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {appointment.paymentMethod === 'CASH' ? 'Marcar efectivo recibido' : 'Verificar anticipo'}
                      </button>
                    )}
                    {!isOwner && appointment.status === 'CONFIRMED' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void updateAppointment(appointment.id, { status: 'COMPLETED' })}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold hover:bg-emerald-600"
                        >
                          <Check className="h-3.5 w-3.5" /> Completar
                        </button>
                        <button
                          type="button"
                          onClick={() => void updateAppointment(appointment.id, { status: 'NO_SHOW' })}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
                        >
                          <X className="h-3.5 w-3.5" /> No asistió
                        </button>
                      </>
                    )}
                    {isOwner && appointment.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        onClick={() => void updateAppointment(appointment.id, { status: 'CANCELLED' })}
                        className="rounded-lg border border-red-900/70 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-950/50"
                      >
                        Cancelar cita
                      </button>
                    )}
                  </div>
                </div>
                </article>
              );
            })
          )}
        </section>

        <section className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
          <h2 className="flex items-center gap-2 font-semibold">
            <Ban className="h-4 w-4 text-amber-400" /> Disponibilidad y bloqueos
          </h2>
          <p className="mt-1 text-xs text-zinc-500">
            Bloqueos para {selectedDate || 'la fecha seleccionada'}. Los horarios ocupados por citas no se pueden bloquear.
          </p>
          <form onSubmit={addBlock} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {isOwner && (
              <select
                required
                value={newBlock.barberId || selectedBarberId}
                onChange={(event) => setNewBlock({ ...newBlock, barberId: event.target.value })}
                className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-200"
              >
                <option value="">Selecciona un barbero</option>
                {barbers.filter((barber) => barber.isActive).map((barber) => (
                  <option key={barber.id} value={barber.id}>{barber.name}</option>
                ))}
              </select>
            )}
            <select
              value={newBlock.startTime}
              onChange={(event) => setNewBlock({ ...newBlock, startTime: event.target.value })}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-200"
            >
              {BLOCK_TIME_OPTIONS.map((time) => (
                <option key={time} value={time}>{formatTime12Hour(time)}</option>
              ))}
            </select>
            <select
              value={newBlock.endTime}
              onChange={(event) => setNewBlock({ ...newBlock, endTime: event.target.value })}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-200"
            >
              {BLOCK_TIME_OPTIONS.map((time) => (
                <option key={time} value={time}>{formatTime12Hour(time)}</option>
              ))}
            </select>
            <input
              maxLength={120}
              value={newBlock.reason}
              onChange={(event) => setNewBlock({ ...newBlock, reason: event.target.value })}
              placeholder="Motivo (opcional)"
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm outline-none focus:border-amber-400"
            />
            <button
              type="submit"
              disabled={submitting || (isOwner && !newBlock.barberId && !selectedBarberId)}
              className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-zinc-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Guardando...' : 'Bloquear horario'}
            </button>
          </form>

          <div className="mt-4 divide-y divide-zinc-800">
            {blocks.length === 0 ? (
              <p className="py-3 text-xs text-zinc-500">No hay bloqueos para esta fecha.</p>
            ) : (
              blocks.map((block) => (
                <div key={block.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="text-sm">
                    {isOwner && <span className="mr-2 text-zinc-300">{block.barberName}</span>}
                    <span className="font-semibold text-amber-200">
                      {displayTime(block.startTime)} – {displayTime(block.endTime)}
                    </span>
                    {block.reason && <span className="ml-2 text-xs text-zinc-500">{block.reason}</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => void removeBlock(block.id)}
                    className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:border-red-800 hover:text-red-300"
                  >
                    Liberar horario
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {!isOwner && barbers[0] && (
          <section className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
            <h2 className="font-semibold">Mi horario semanal</h2>
            <p className="mt-1 text-xs text-zinc-500">
              Elige por día la primera y la última hora de inicio de una cita. El servicio puede terminar después de la última hora seleccionada.
            </p>
            <form
              onSubmit={(event) => void saveBarberSchedule(event, barbers[0].id)}
              className="mt-4 space-y-3"
            >
              {WEEKDAYS.map((dayName, dayIndex) => {
                const dayKey = String(dayIndex);
                const schedule = barberScheduleDrafts[barbers[0].id]?.[dayKey] ?? null;
                const lastAppointmentOptions = schedule
                  ? scheduleAppointmentOptions(schedule.start)
                  : [];
                return (
                  <div
                    key={dayKey}
                    className="grid gap-3 rounded-xl border border-zinc-800 p-3 sm:grid-cols-[1fr_1fr_1fr]"
                  >
                    <label className="flex items-center gap-2 text-sm font-medium text-zinc-200">
                      <input
                        type="checkbox"
                        checked={schedule !== null}
                        onChange={(event) =>
                          setBarberScheduleDrafts((current) => ({
                            ...current,
                            [barbers[0].id]: {
                              ...current[barbers[0].id],
                              [dayKey]: event.target.checked
                                ? { start: '09:00', lastAppointment: '17:00' }
                                : null,
                            },
                          }))
                        }
                        className="accent-amber-400"
                      />
                      {dayName}
                    </label>
                    {schedule ? (
                      <>
                        <label className="space-y-1">
                          <span className="block text-xs text-zinc-400">Primera cita</span>
                          <input
                            required
                            type="time"
                            step={1800}
                            max="22:30"
                            value={schedule.start}
                            onChange={(event) => {
                              const start = event.target.value;
                              const appointmentOptions = scheduleAppointmentOptions(start);
                              setBarberScheduleDrafts((current) => ({
                                ...current,
                                [barbers[0].id]: {
                                  ...current[barbers[0].id],
                                  [dayKey]: {
                                    ...schedule,
                                    start,
                                    lastAppointment: appointmentOptions.includes(schedule.lastAppointment)
                                      ? schedule.lastAppointment
                                      : appointmentOptions[0] ?? '',
                                  },
                                },
                              }));
                            }}
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-200"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="block text-xs text-zinc-400">Última cita</span>
                          <select
                            required
                            value={schedule.lastAppointment}
                            onChange={(event) =>
                              setBarberScheduleDrafts((current) => ({
                                ...current,
                                [barbers[0].id]: {
                                  ...current[barbers[0].id],
                                  [dayKey]: {
                                    ...schedule,
                                    lastAppointment: event.target.value,
                                  },
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-200"
                          >
                            {lastAppointmentOptions.map((time) => (
                              <option key={time} value={time}>{time}</option>
                            ))}
                          </select>
                        </label>
                      </>
                    ) : (
                      <p className="self-center text-xs text-zinc-500 sm:col-span-2">
                        No trabajas este día.
                      </p>
                    )}
                  </div>
                );
              })}
              <button
                type="submit"
                disabled={savingBarberId === barbers[0].id}
                className="rounded-lg border border-amber-700/60 px-3 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-950/40 disabled:opacity-50"
              >
                {savingBarberId === barbers[0].id ? 'Guardando...' : 'Guardar mi horario'}
              </button>
            </form>
          </section>
        )}

        {!isOwner && barbers[0] && (
          <section className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
            <h2 className="font-semibold">Mis datos de pago</h2>
            <p className="mt-1 text-xs text-zinc-500">
              Estos datos se mostrarán al cliente cuando te seleccione para reservar.
            </p>
            <form
              onSubmit={(event) => void saveBarberPaymentDetails(event, barbers[0].id)}
              className="mt-4 grid gap-3 sm:grid-cols-2"
            >
              {([
                ['paymentPhone', 'Teléfono de pago'],
                ['paymentNationalId', 'Cédula'],
                ['paymentBank', 'Banco'],
                ['whatsappPhone', 'WhatsApp del barbero'],
              ] as const).map(([field, label]) => (
                <label key={field} className="space-y-1">
                  <span className="text-xs text-zinc-400">{label}</span>
                  <input
                    type={field === 'whatsappPhone' ? 'tel' : 'text'}
                    maxLength={field === 'paymentBank' ? 80 : field === 'whatsappPhone' ? 30 : 40}
                    value={barberPaymentDrafts[barbers[0].id]?.[field] ?? ''}
                    onChange={(event) =>
                      setBarberPaymentDrafts((current) => ({
                        ...current,
                        [barbers[0].id]: {
                          ...current[barbers[0].id],
                          [field]: event.target.value,
                        },
                      }))
                    }
                    placeholder={field === 'whatsappPhone' ? '+584140000000' : label}
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 outline-none focus:border-amber-400"
                  />
                </label>
              ))}
              <button
                type="submit"
                disabled={savingBarberId === barbers[0].id}
                className="rounded-lg border border-amber-700/60 px-3 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-950/40 disabled:opacity-50 sm:col-span-2"
              >
                {savingBarberId === barbers[0].id ? 'Guardando...' : 'Guardar mis datos de pago'}
              </button>
            </form>
          </section>
        )}

        {isOwner && (
          <section className="mt-8 space-y-5">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
              <h2 className="font-semibold">Dirección, moneda, tasa y anticipo</h2>
              <p className="mt-1 text-xs text-zinc-500">
                La dirección aparece en la página de reservas y abre Google Maps al pulsarla.
              </p>
              <form onSubmit={saveCurrencySettings} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end">
                <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
                  <label htmlFor="shop-address" className="block text-xs font-medium text-zinc-300">
                    Dirección de la barbería
                  </label>
                  <div className="relative">
                    <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-amber-400" />
                    <input
                      id="shop-address"
                      required
                      type="text"
                      value={currencySettings.address}
                      onChange={(event) =>
                        setCurrencySettings((current) => ({
                          ...current,
                          address: event.target.value,
                        }))
                      }
                      placeholder="Av. Principal, Local 4"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-10 pr-3 text-sm"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const latitude = Number(currencySettings.latitude);
                      const longitude = Number(currencySettings.longitude);
                      setLocationPickerDraft(
                        currencySettings.latitude !== '' &&
                          currencySettings.longitude !== '' &&
                          Number.isFinite(latitude) &&
                          Number.isFinite(longitude)
                          ? { latitude, longitude }
                          : null
                      );
                      setIsLocationMapOpen(true);
                    }}
                    className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-200 transition hover:border-amber-400 hover:text-amber-300"
                  >
                    <MapPinned className="h-4 w-4" />
                    Elegir punto exacto en el mapa
                  </button>
                  {currencySettings.latitude && currencySettings.longitude ? (
                    <p className="text-xs text-emerald-400">
                      Punto guardado: {Number(currencySettings.latitude).toFixed(6)}, {Number(currencySettings.longitude).toFixed(6)}
                    </p>
                  ) : (
                    <p className="text-xs text-zinc-500">Aún no se ha marcado un punto exacto.</p>
                  )}
                </div>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-zinc-300">Moneda para cobrar</span>
                  <select
                    value={currencySettings.paymentCurrency}
                    onChange={(event) =>
                      setCurrencySettings((current) => ({
                        ...current,
                        paymentCurrency: event.target.value as CurrencyCode,
                      }))
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm"
                  >
                    <option value="USD">Dólares (USD)</option>
                    <option value="VES">Bolívares (Bs.)</option>
                  </select>
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-zinc-300">Tasa (Bs. por US$ 1)</span>
                  <input
                    required
                    type="number"
                    min="0.0001"
                    step="0.0001"
                    value={currencySettings.exchangeRate}
                    onChange={(event) =>
                      setCurrencySettings((current) => ({
                        ...current,
                        exchangeRate: event.target.value,
                      }))
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-zinc-300">Porcentaje predeterminado para clientes</span>
                  <select
                    value={currencySettings.depositPercentage}
                    onChange={(event) =>
                      setCurrencySettings((current) => ({
                        ...current,
                        depositPercentage: event.target.value,
                      }))
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm"
                  >
                    {[50, 60, 70, 80, 90, 100].map((percentage) => (
                      <option key={percentage} value={percentage}>{percentage}%</option>
                    ))}
                  </select>
                </label>
                <button
                  type="submit"
                  disabled={savingCurrencySettings}
                  className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {savingCurrencySettings ? 'Guardando...' : 'Guardar configuración'}
                </button>
              </form>
              {isLocationMapOpen && (
                <div
                  className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/80 p-4"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="location-picker-title"
                >
                  <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl">
                    <div className="flex items-start justify-between gap-4 p-4">
                      <div>
                        <h3 id="location-picker-title" className="font-semibold">Marca la ubicación exacta</h3>
                        <p className="mt-1 text-xs text-zinc-400">
                          Pulsa el mapa para colocar el marcador o arrástralo hasta la entrada.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsLocationMapOpen(false)}
                        aria-label="Cerrar mapa"
                        className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                      >
                        <X className="h-5 w-5" />
                      </button>
                    </div>
                    <div className="h-[55vh] min-h-72 w-full bg-zinc-800">
                      <LocationPickerMap
                        initialLocation={locationPickerDraft}
                        onLocationChange={setLocationPickerDraft}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <p className="text-xs text-zinc-400">
                        {locationPickerDraft
                          ? `${locationPickerDraft.latitude.toFixed(6)}, ${locationPickerDraft.longitude.toFixed(6)}`
                          : 'Selecciona un punto en el mapa.'}
                      </p>
                      <button
                        type="button"
                        disabled={!locationPickerDraft}
                        onClick={() => {
                          if (!locationPickerDraft) return;
                          setCurrencySettings((current) => ({
                            ...current,
                            latitude: String(locationPickerDraft.latitude),
                            longitude: String(locationPickerDraft.longitude),
                          }));
                          setIsLocationMapOpen(false);
                        }}
                        className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-zinc-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Usar esta ubicación
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
              <h2 className="font-semibold">Servicios y precios</h2>
              <p className="mt-1 text-xs text-zinc-500">
                Configura los precios base en USD. El monto en bolívares se calcula con la tasa guardada.
              </p>
              <form onSubmit={addService} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <input
                  required
                  maxLength={100}
                  value={newService.name}
                  onChange={(event) => setNewService((current) => ({ ...current, name: event.target.value }))}
                  placeholder="Nombre del servicio"
                  className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm outline-none focus:border-amber-400"
                />
                <input
                  maxLength={500}
                  value={newService.description}
                  onChange={(event) =>
                    setNewService((current) => ({ ...current, description: event.target.value }))
                  }
                  placeholder="Descripción (opcional)"
                  className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm outline-none focus:border-amber-400"
                />
                <label className="relative">
                  <span className="sr-only">Precio base en USD</span>
                  <span className="pointer-events-none absolute left-3 top-2.5 text-sm text-zinc-500">US$</span>
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={newService.price}
                    onChange={(event) => setNewService((current) => ({ ...current, price: event.target.value }))}
                    placeholder="Precio base"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-12 pr-3 text-sm outline-none focus:border-amber-400"
                  />
                </label>
                <label className="relative">
                  <span className="sr-only">Duración en minutos</span>
                  <input
                    required
                    type="number"
                    min="5"
                    max="600"
                    step="5"
                    value={newService.durationMinutes}
                    onChange={(event) =>
                      setNewService((current) => ({ ...current, durationMinutes: event.target.value }))
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 pr-16 text-sm outline-none focus:border-amber-400"
                  />
                  <span className="pointer-events-none absolute right-3 top-2.5 text-xs text-zinc-500">min</span>
                </label>
                <button
                  type="submit"
                  disabled={creatingService}
                  className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {creatingService ? 'Creando...' : 'Agregar servicio'}
                </button>
              </form>

              <div className="mt-5 divide-y divide-zinc-800">
                {services.length === 0 ? (
                  <p className="py-3 text-xs text-zinc-500">Todavía no hay servicios configurados.</p>
                ) : (
                  services.map((service) => (
                    <div key={service.id} className="py-3 first:pt-0 last:pb-0">
                      {editingServiceId === service.id ? (
                        <form
                          onSubmit={(event) => {
                            event.preventDefault();
                            void saveService(service);
                          }}
                          className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1.15fr_1.7fr_0.75fr_0.65fr_auto]"
                        >
                          <label>
                            <span className="sr-only">Nombre del servicio</span>
                            <input
                              required
                              maxLength={100}
                              value={serviceDrafts[service.id]?.name ?? service.name}
                              onChange={(event) =>
                                setServiceDrafts((current) => ({
                                  ...current,
                                  [service.id]: {
                                    ...current[service.id],
                                    name: event.target.value,
                                  },
                                }))
                              }
                              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm"
                            />
                          </label>
                          <label>
                            <span className="sr-only">Descripción del servicio</span>
                            <input
                              maxLength={500}
                              value={serviceDrafts[service.id]?.description ?? service.description ?? ''}
                              onChange={(event) =>
                                setServiceDrafts((current) => ({
                                  ...current,
                                  [service.id]: {
                                    ...current[service.id],
                                    description: event.target.value,
                                  },
                                }))
                              }
                              placeholder="Descripción"
                              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm"
                            />
                          </label>
                          <label className="relative">
                            <span className="sr-only">Precio base en USD</span>
                            <span className="pointer-events-none absolute left-2.5 top-2 text-xs text-zinc-500">US$</span>
                            <input
                              required
                              type="number"
                              min="0.01"
                              step="0.01"
                              value={serviceDrafts[service.id]?.price ?? String(service.price)}
                              onChange={(event) =>
                                setServiceDrafts((current) => ({
                                  ...current,
                                  [service.id]: {
                                    ...current[service.id],
                                    price: event.target.value,
                                  },
                                }))
                              }
                              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-2 pl-10 pr-2 text-sm"
                            />
                          </label>
                          <label className="relative">
                            <span className="sr-only">Duración en minutos</span>
                            <input
                              required
                              type="number"
                              min="5"
                              max="600"
                              step="5"
                              value={
                                serviceDrafts[service.id]?.durationMinutes ??
                                String(service.durationMinutes)
                              }
                              onChange={(event) =>
                                setServiceDrafts((current) => ({
                                  ...current,
                                  [service.id]: {
                                    ...current[service.id],
                                    durationMinutes: event.target.value,
                                  },
                                }))
                              }
                              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 pr-10 text-sm"
                            />
                            <span className="pointer-events-none absolute right-2 top-2 text-[10px] text-zinc-500">
                              min
                            </span>
                          </label>
                          <div className="flex gap-2">
                            <button
                              type="submit"
                              disabled={savingServiceId === service.id}
                              className="rounded-lg border border-amber-500 px-3 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/10 disabled:opacity-50"
                            >
                              {savingServiceId === service.id ? 'Guardando...' : 'Guardar'}
                            </button>
                            <button
                              type="button"
                              disabled={savingServiceId === service.id}
                              onClick={() => cancelServiceEdit(service)}
                              className="rounded-lg border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                            >
                              Cancelar
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <p className="text-sm font-semibold">{service.name}</p>
                            <p className="text-xs text-zinc-500">
                              {service.durationMinutes} min
                              {service.description ? ` · ${service.description}` : ''}
                            </p>
                            <p className="mt-1 text-[10px] text-zinc-500">
                              Base {formatCurrency(service.price, 'USD')}
                              {' · Cobro: '}
                              {formatCurrency(
                                convertUsdToCurrency(
                                  service.price,
                                  currencySettings.paymentCurrency,
                                  Number(currencySettings.exchangeRate) || 1
                                ),
                                currencySettings.paymentCurrency
                              )}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={editingServiceId !== null || savingServiceId === service.id}
                              onClick={() => setEditingServiceId(service.id)}
                              className="self-start rounded-lg border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-200 hover:border-amber-400/60 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              disabled={editingServiceId !== null || savingServiceId === service.id}
                              onClick={() => void setServiceActive(service)}
                              className="self-start rounded-lg border border-red-900/70 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-950/40 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {savingServiceId === service.id
                                ? 'Guardando...'
                                : service.isActive
                                  ? 'Eliminar'
                                  : 'Reactivar'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        )}

        {isOwner && (
          <section className="mt-8 grid gap-5 lg:grid-cols-[1fr_1.2fr]">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
              <h2 className="flex items-center gap-2 font-semibold">
                <Users className="h-4 w-4 text-amber-400" /> Agregar barbero
              </h2>
              <p className="mt-1 text-xs text-zinc-500">El barbero ingresará con el nombre y la contraseña que definas.</p>
              <form onSubmit={addBarber} className="mt-4 space-y-3">
                <input
                  required
                  value={newBarber.name}
                  onChange={(event) => setNewBarber({ ...newBarber, name: event.target.value })}
                  placeholder="Nombre (usuario para iniciar sesión)"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm outline-none focus:border-amber-400"
                />
                <input
                  type="email"
                  value={newBarber.email}
                  onChange={(event) => setNewBarber({ ...newBarber, email: event.target.value })}
                  placeholder="Correo (opcional)"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm outline-none focus:border-amber-400"
                />
                <input
                  required
                  type="password"
                  minLength={8}
                  value={newBarber.password}
                  onChange={(event) => setNewBarber({ ...newBarber, password: event.target.value })}
                  placeholder="Contraseña inicial (mín. 8 caracteres)"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm outline-none focus:border-amber-400"
                />
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-zinc-300">Foto del barbero (opcional, máx. 2 MB)</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/avif"
                    onChange={(event) => setNewBarberPhoto(event.target.files?.[0] ?? null)}
                    className="block w-full text-xs text-zinc-400 file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-800 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-zinc-200 hover:file:bg-zinc-700"
                  />
                </label>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {submitting ? 'Creando acceso...' : 'Crear acceso'}
                </button>
              </form>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
              <h2 className="flex items-center gap-2 font-semibold">
                <Users className="h-4 w-4 text-amber-400" /> Equipo
              </h2>
              <div className="mt-4 divide-y divide-zinc-800">
                {barbers.map((barber) => (
                  <div key={barber.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex min-w-0 items-center gap-3">
                        <Image
                          src={barber.photoUrl ?? '/barbers/luis.jpg'}
                          alt=""
                          width={48}
                          height={48}
                          unoptimized
                          className="h-12 w-12 shrink-0 rounded-full border border-zinc-700 object-cover"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{barber.name}</p>
                          <p className="mt-0.5 truncate text-xs text-zinc-500">{barber.email ?? 'Acceso con su nombre'}</p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            <label className="cursor-pointer text-xs font-semibold text-amber-300 hover:text-amber-200">
                              {savingBarberId === barber.id ? 'Guardando...' : 'Cambiar foto'}
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp,image/avif"
                                disabled={savingBarberId === barber.id}
                                aria-label={`Seleccionar foto de ${barber.name}`}
                                onChange={(event) => {
                                  const file = event.target.files?.[0] ?? null;
                                  event.currentTarget.value = '';
                                  if (file) void updateBarberPhoto(barber.id, file);
                                }}
                                className="sr-only"
                              />
                            </label>
                            {barber.photoUrl && (
                              <button
                                type="button"
                                disabled={savingBarberId === barber.id}
                                onClick={() => void updateBarberPhoto(barber.id, null)}
                                className="text-xs text-zinc-500 hover:text-red-300 disabled:opacity-50"
                              >
                                Quitar
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 sm:shrink-0">
                        <span
                          className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                            barber.isActive
                              ? 'bg-emerald-950/40 text-emerald-300'
                              : 'bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          {barber.isActive ? 'Activo' : 'Inactivo'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void setBarberActive(barber)}
                          disabled={savingBarberId === barber.id}
                          className="rounded-lg border border-zinc-700 px-2.5 py-1.5 text-[10px] font-semibold text-zinc-300 transition hover:border-amber-400/60 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {savingBarberId === barber.id
                            ? 'Guardando...'
                            : barber.isActive
                              ? 'Eliminar'
                              : 'Reactivar'}
                        </button>
                      </div>
                    </div>
                    <form
                      onSubmit={(event) => void saveBarberPaymentDetails(event, barber.id)}
                      className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1fr_auto]"
                    >
                      {([
                        ['paymentPhone', 'Teléfono de pago'],
                        ['paymentNationalId', 'Cédula'],
                        ['paymentBank', 'Banco'],
                        ['whatsappPhone', 'WhatsApp del barbero'],
                      ] as const).map(([field, label]) => (
                        <label key={field} className="space-y-1">
                          <span className="text-[11px] text-zinc-400">{label}</span>
                          <input
                            type={field === 'whatsappPhone' ? 'tel' : 'text'}
                            maxLength={field === 'paymentBank' ? 80 : field === 'whatsappPhone' ? 30 : 40}
                            value={barberPaymentDrafts[barber.id]?.[field] ?? ''}
                            onChange={(event) =>
                              setBarberPaymentDrafts((current) => ({
                                ...current,
                                [barber.id]: {
                                  ...current[barber.id],
                                  [field]: event.target.value,
                                },
                              }))
                            }
                            placeholder={field === 'whatsappPhone' ? '+584140000000' : label}
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 outline-none focus:border-amber-400"
                          />
                        </label>
                      ))}
                      <button
                        type="submit"
                        disabled={savingBarberId === barber.id}
                        className="self-end rounded-lg border border-amber-700/60 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-950/40 disabled:opacity-50"
                      >
                        {savingBarberId === barber.id ? 'Guardando...' : 'Guardar datos de pago'}
                      </button>
                    </form>
                    <p className="mt-1 text-[10px] text-zinc-500">
                      Para WhatsApp, incluye el código de país (por ejemplo, +58). Al enviar, se abrirá el chat con el mensaje listo para confirmar.
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        <footer className="mt-8 border-t border-zinc-800 pt-4 text-center text-xs text-zinc-600">
          {isOwner ? 'Las acciones administrativas quedan registradas en la base de datos.' : 'Tu agenda muestra solo tus citas.'}
        </footer>
      </div>
    </main>
  );
}
