import { WorkingDay } from './slots';
import type { CurrencyCode } from './currency';

export interface DemoService {
  id: string;
  name: string;
  description: string;
  price: number;
  durationMinutes: number;
}

export interface DemoBarber {
  id: string;
  name: string;
  role: string;
  photoUrl: string;
  paymentPhone?: string | null;
  paymentNationalId?: string | null;
  paymentBank?: string | null;
  workingHours: Record<number, WorkingDay | null>;
}

export interface DemoBarbershop {
  name: string;
  slug: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  depositPercentage: number;
  paymentCurrency: CurrencyCode;
  exchangeRate: number;
  paymentInfo: string;
  barbers: DemoBarber[];
  services: DemoService[];
}

const defaultWeek: Record<number, WorkingDay | null> = {
  0: null,
  1: { start: '09:00', end: '19:00' },
  2: { start: '09:00', end: '19:00' },
  3: { start: '09:00', end: '19:00' },
  4: { start: '09:00', end: '19:00' },
  5: { start: '09:00', end: '20:00' },
  6: { start: '08:30', end: '20:00' },
};

export const DEMO_BARBERSHOP: DemoBarbershop = {
  name: 'Barbería Imperio',
  slug: 'barberia-imperio',
  address: 'Av. Principal, Local 4',
  latitude: null,
  longitude: null,
  depositPercentage: 50,
  paymentCurrency: 'USD',
  exchangeRate: 1,
  paymentInfo: 'Pago Móvil / Transferencia / Efectivo al llegar',
  barbers: [
    {
      id: 'barber-1',
      name: 'Luis',
      role: 'Master Barber · Degradados',
      photoUrl: '/barbers/luis.jpg',
      workingHours: defaultWeek,
    },
    {
      id: 'barber-2',
      name: 'José',
      role: 'Especialista · Barba & Clásico',
      photoUrl: '/barbers/jose.jpg',
      workingHours: defaultWeek,
    },
    {
      id: 'barber-3',
      name: 'Juan',
      role: 'Especialista · Barba & Clásico',
      photoUrl: '/barbers/juan.jpg',
      workingHours: defaultWeek,
    },
  ],
  services: [
    {
      id: 'srv-1',
      name: 'Corte Degradado (Fade)',
      description: 'Degradado limpio, acabado con navaja y peinado.',
      price: 10,
      durationMinutes: 45,
    },
    {
      id: 'srv-2',
      name: 'Corte + Perfilado de Barba',
      description: 'Corte completo, barba definida y toalla caliente.',
      price: 15,
      durationMinutes: 60,
    },
    {
      id: 'srv-3',
      name: 'Arreglo de Barba y Cejas',
      description: 'Perfilado, rebaje y cuidado de barba.',
      price: 7,
      durationMinutes: 30,
    },
  ],
};