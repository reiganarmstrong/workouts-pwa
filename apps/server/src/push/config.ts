export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/**
 * Parses VAPID configuration from environment variables.
 * Returns `null` when unset so the server runs gracefully with Web Push disabled.
 */
export function parseVapidConfigFromEnv(env: NodeJS.ProcessEnv): VapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim() || 'mailto:workouts@localhost';

  if (!publicKey || !privateKey) {
    return null;
  }

  return { publicKey, privateKey, subject };
}
