import { api } from './api';

const PUSH_ENABLED_KEY = 'workouts:push-enabled';

export interface PushEnvironmentStatus {
  supported: boolean;
  secureContext: boolean;
  isIos: boolean;
  isStandalone: boolean;
  permission: NotificationPermission | 'unsupported';
  reason: string | null;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true
  );
}

export function getPushEnvironmentStatus(): PushEnvironmentStatus {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      supported: false,
      secureContext: false,
      isIos: false,
      isStandalone: false,
      permission: 'unsupported',
      reason: 'Notifications are unavailable in this environment.',
    };
  }

  const secureContext = window.isSecureContext;
  const isIos = isIosDevice();
  const isStandalone = isStandalonePwa();

  if (!secureContext) {
    return {
      supported: false,
      secureContext: false,
      isIos,
      isStandalone,
      permission: 'Notification' in window ? Notification.permission : 'unsupported',
      reason: 'Web Push requires HTTPS (for example, your Tailscale *.ts.net URL).',
    };
  }

  if (isIos && !isStandalone) {
    return {
      supported: false,
      secureContext: true,
      isIos: true,
      isStandalone: false,
      permission: 'Notification' in window ? Notification.permission : 'unsupported',
      reason: 'Add Workouts to your Home Screen first (iOS 16.4+) to enable lock-screen rest alerts.',
    };
  }

  const hasApis =
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  if (!hasApis) {
    return {
      supported: false,
      secureContext: true,
      isIos,
      isStandalone,
      permission: 'unsupported',
      reason: 'This browser does not support Web Push notifications.',
    };
  }

  return {
    supported: true,
    secureContext: true,
    isIos,
    isStandalone,
    permission: Notification.permission,
    reason: null,
  };
}

export function isPushEnabledLocally(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PUSH_ENABLED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setPushEnabledLocally(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PUSH_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function enablePushNotifications(vapidPublicKey: string): Promise<PushSubscription> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    setPushEnabledLocally(false);
    throw new Error(
      permission === 'denied'
        ? 'Notification permission was denied. Enable it in iOS Settings → Notifications → Workouts.'
        : 'Notification permission was dismissed.',
    );
  }

  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });
  }

  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!subscription.endpoint || !p256dh || !auth) {
    throw new Error('Browser push subscription is missing encryption keys.');
  }

  await api.savePushSubscription({
    endpoint: subscription.endpoint,
    keys: { p256dh, auth },
    userAgent: navigator.userAgent.slice(0, 512),
  });

  setPushEnabledLocally(true);
  return subscription;
}

export async function disablePushNotifications(): Promise<void> {
  const subscription = await getCurrentPushSubscription();
  if (subscription) {
    const endpoint = subscription.endpoint;
    try {
      await api.deletePushSubscription({ endpoint });
    } catch {
      // Best-effort server cleanup even if offline
    }
    try {
      await subscription.unsubscribe();
    } catch {
      // ignore local unsubscribe failure
    }
  }
  setPushEnabledLocally(false);
}
