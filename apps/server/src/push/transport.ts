import * as webpush from 'web-push';
import type { VapidConfig } from './config.js';

export interface PushSubscriptionRecord {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  timerId: string;
  url: string;
}

export interface PushSendResult {
  ok: boolean;
  statusCode?: number;
  gone?: boolean;
  error?: string;
}

export interface PushTransport {
  send(
    subscription: PushSubscriptionRecord,
    payload: PushNotificationPayload,
  ): Promise<PushSendResult>;
}

/**
 * Production Web Push transport backed by `web-push` with VAPID authentication.
 * Marks HTTP 404/410 responses as `gone: true` so the scheduler prunes stale subscriptions.
 */
export class WebPushTransport implements PushTransport {
  private readonly vapid: VapidConfig;

  constructor(vapid: VapidConfig) {
    this.vapid = vapid;
  }

  async send(
    subscription: PushSubscriptionRecord,
    payload: PushNotificationPayload,
  ): Promise<PushSendResult> {
    try {
      const response = await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: {
            p256dh: subscription.p256dh,
            auth: subscription.auth,
          },
        },
        JSON.stringify(payload),
        {
          vapidDetails: {
            subject: this.vapid.subject,
            publicKey: this.vapid.publicKey,
            privateKey: this.vapid.privateKey,
          },
          TTL: 60,
          urgency: 'high',
        },
      );
      return { ok: true, statusCode: response.statusCode };
    } catch (err) {
      const statusCode =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number((err as { statusCode?: unknown }).statusCode)
          : undefined;
      const gone = statusCode === 404 || statusCode === 410;
      return {
        ok: false,
        statusCode: Number.isFinite(statusCode) ? statusCode : undefined,
        gone,
        error: err instanceof Error ? err.message : 'Web Push delivery failed',
      };
    }
  }
}

/**
 * No-op transport used when VAPID keys are not configured.
 */
export class DisabledPushTransport implements PushTransport {
  async send(): Promise<PushSendResult> {
    return {
      ok: false,
      error: 'Web Push VAPID keys are not configured',
    };
  }
}
