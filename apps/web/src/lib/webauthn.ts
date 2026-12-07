import {
  browserSupportsWebAuthn,
  WebAuthnError,
} from '@simplewebauthn/browser';
import { ApiClientError } from './api';

export function isWebAuthnSupported(): boolean {
  try {
    return browserSupportsWebAuthn();
  } catch {
    return false;
  }
}

export function suggestPasskeyLabel(): string {
  if (typeof navigator === 'undefined') return 'My passkey';
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Macintosh/i.test(ua)) return 'Mac';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/i.test(ua)) return 'Windows PC';
  return 'My passkey';
}

export function formatWebAuthnError(err: unknown, flow: 'register' | 'login'): string {
  if (err instanceof ApiClientError) {
    return err.message;
  }

  if (err instanceof WebAuthnError) {
    if (err.code === 'ERROR_CEREMONY_ABORTED' || err.name === 'NotAllowedError') {
      return flow === 'register'
        ? 'Passkey setup was cancelled.'
        : 'Passkey sign-in was cancelled.';
    }
    if (err.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' || err.name === 'InvalidStateError') {
      return 'This device already has a passkey registered for your account.';
    }
    if (err.code === 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY' && err.cause instanceof Error) {
      if (err.cause.name === 'NotAllowedError' || err.cause.name === 'AbortError') {
        return flow === 'register'
          ? 'Passkey setup was cancelled.'
          : 'Passkey sign-in was cancelled.';
      }
    }
  }

  if (err instanceof Error) {
    if (err.name === 'NotAllowedError' || err.name === 'AbortError') {
      return flow === 'register'
        ? 'Passkey setup was cancelled.'
        : 'Passkey sign-in was cancelled.';
    }
    if (err.name === 'InvalidStateError') {
      return 'This device already has a passkey registered for your account.';
    }
    if (err.name === 'SecurityError') {
      return 'Passkeys require HTTPS (or localhost) matching the server domain.';
    }
  }

  return flow === 'register'
    ? 'Unable to register passkey. Please try again.'
    : 'Unable to sign in with passkey. You can use your password instead.';
}
