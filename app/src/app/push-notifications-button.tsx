'use client';

import { useState } from 'react';
import { BellRing } from 'lucide-react';

interface PushNotificationsButtonProps {
  role: 'CLIENT' | 'BARBER';
  appointmentToken?: string;
}

function decodeApplicationServerKey(value: string): ArrayBuffer {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    bytes[index] = raw.charCodeAt(index);
  }
  return bytes.buffer;
}

export default function PushNotificationsButton({
  role,
  appointmentToken,
}: PushNotificationsButtonProps) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function enableNotifications() {
    setBusy(true);
    setNotice(null);
    try {
      if (
        !window.isSecureContext ||
        !('serviceWorker' in navigator) ||
        !('PushManager' in window) ||
        !('Notification' in window)
      ) {
        throw new Error('Este dispositivo o navegador no admite notificaciones push.');
      }
      if (role === 'CLIENT' && !appointmentToken) {
        throw new Error('No se pudo asociar la notificación a tu cita.');
      }

      const permission =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission();
      if (permission !== 'granted') {
        throw new Error('Permite las notificaciones en el navegador para recibir recordatorios.');
      }

      const keyResponse = await fetch('/api/push/public-key');
      const keyData = await keyResponse.json();
      if (!keyResponse.ok) {
        throw new Error(keyData.error ?? 'No se pudo configurar la notificación.');
      }

      await navigator.serviceWorker.register('/sw.js');
      const registration = await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeApplicationServerKey(keyData.publicKey),
        }));

      const response = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role,
          appointmentToken,
          subscription: subscription.toJSON(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'No se pudo guardar la suscripción.');

      setNotice('Recordatorios activados en este dispositivo.');
    } catch (cause) {
      setNotice(
        cause instanceof Error ? cause.message : 'No se pudieron activar las notificaciones.'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => void enableNotifications()}
        disabled={busy}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-amber-500/60 bg-amber-500/10 px-4 py-2.5 text-sm font-semibold text-amber-200 transition hover:bg-amber-500/20 disabled:cursor-wait disabled:opacity-60"
      >
        <BellRing className="h-4 w-4" />
        {busy ? 'Activando...' : 'Activar recordatorios'}
      </button>
      {notice && (
        <p role="status" className="text-center text-xs text-zinc-400">
          {notice}
        </p>
      )}
    </div>
  );
}
