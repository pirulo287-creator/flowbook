import { setVapidDetails } from 'web-push';

let configured = false;

export function getVapidPublicKey(): string {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  if (!publicKey) throw new Error('VAPID_PUBLIC_KEY no está configurada');
  return publicKey;
}

export function configureWebPush(): void {
  if (configured) return;
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  if (!privateKey || !subject) {
    throw new Error('Configura VAPID_PRIVATE_KEY y VAPID_SUBJECT');
  }
  setVapidDetails(subject, getVapidPublicKey(), privateKey);
  configured = true;
}
