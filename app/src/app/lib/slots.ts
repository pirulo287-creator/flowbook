import { localDateTimeToMinutes, minutesAfterMidnight } from './local-time';

export interface WorkingDay {
  start: string;
  end?: string;
  lastAppointment?: string;
}

export interface BusyInterval {
  startTime: number;
  endTime: number;
}

export function isWorkingDay(value: unknown): value is WorkingDay {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const day = value as Record<string, unknown>;
  const start = typeof day.start === 'string' ? minutesAfterMidnight(day.start) : null;
  const end = typeof day.end === 'string' ? minutesAfterMidnight(day.end) : null;
  const lastAppointment =
    typeof day.lastAppointment === 'string'
      ? minutesAfterMidnight(day.lastAppointment)
      : null;

  return (
    start !== null &&
    ((lastAppointment !== null && lastAppointment > start) ||
      (end !== null && end > start))
  );
}

export function getLastAppointmentStart(
  workingDay: WorkingDay,
  serviceDurationMinutes: number
): number | null {
  const start = minutesAfterMidnight(workingDay.start);
  if (start === null) return null;

  if (workingDay.lastAppointment !== undefined) {
    const lastAppointment = minutesAfterMidnight(workingDay.lastAppointment);
    return lastAppointment !== null && lastAppointment >= start ? lastAppointment : null;
  }

  const end = workingDay.end ? minutesAfterMidnight(workingDay.end) : null;
  return end === null ? null : end - serviceDurationMinutes;
}

export function isAppointmentStartAllowed(
  workingDay: WorkingDay,
  slotMinute: number,
  serviceDurationMinutes: number,
  slotIntervalMinutes: number = 60
): boolean {
  const start = minutesAfterMidnight(workingDay.start);
  const latestStart = getLastAppointmentStart(workingDay, serviceDurationMinutes);
  return (
    start !== null &&
    latestStart !== null &&
    Number.isInteger(serviceDurationMinutes) &&
    serviceDurationMinutes > 0 &&
    Number.isInteger(slotIntervalMinutes) &&
    slotIntervalMinutes > 0 &&
    slotMinute >= start &&
    slotMinute <= latestStart &&
    (slotMinute - start) % slotIntervalMinutes === 0
  );
}

export function formatTime12Hour(time: string): string {
  const [hours, minutes] = time.split(':').map(Number);
  const period = hours < 12 ? 'A.M.' : 'P.M.';
  const displayHours = hours % 12 || 12;

  return `${String(displayHours).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${period}`;
}

export function getAvailableSlots(
  dateStr: string,
  workingDay: WorkingDay | null,
  serviceDurationMinutes: number,
  busyAppointments: BusyInterval[],
  slotIntervalMinutes: number = 60,
  nowLocalMinutes: number = Number.NEGATIVE_INFINITY
): string[] {
  if (!workingDay) return [];

  const availableSlots: string[] = [];
  const startMinute = minutesAfterMidnight(workingDay.start);
  const lastAppointmentStart = getLastAppointmentStart(
    workingDay,
    serviceDurationMinutes
  );
  const dayStart = localDateTimeToMinutes(`${dateStr} 00:00:00`);

  if (
    startMinute === null ||
    lastAppointmentStart === null ||
    dayStart === null ||
    !Number.isInteger(serviceDurationMinutes) ||
    serviceDurationMinutes <= 0 ||
    !Number.isInteger(slotIntervalMinutes) ||
    slotIntervalMinutes <= 0
  ) {
    return [];
  }

  for (
    let slotMinute = startMinute;
    slotMinute <= lastAppointmentStart;
    slotMinute += slotIntervalMinutes
  ) {
    const slotStart = dayStart + slotMinute;
    const slotEnd = slotStart + serviceDurationMinutes;
    const isPast = slotStart < nowLocalMinutes + 30;
    const hasCollision = busyAppointments.some(
      (appointment) =>
        slotStart < appointment.endTime && slotEnd > appointment.startTime
    );

    if (!isPast && !hasCollision) {
      const hours = Math.floor(slotMinute / 60);
      const minutes = slotMinute % 60;
      availableSlots.push(
        `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
      );
    }
  }

  return availableSlots;
}