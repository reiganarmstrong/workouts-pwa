import type { Context } from 'hono';
import type { z } from 'zod';
import { jsonError } from './errors.js';

export type ParseJsonResult<T> =
  { success: true; data: T } | { success: false; response: Response };

/**
 * Reads the JSON body and validates it against `schema`. On a missing/invalid body or a
 * schema failure, returns a ready 400 VALIDATION_ERROR response carrying `message`.
 * `emptyBody` stands in for a missing or unparseable body (e.g. `{}` for all-optional payloads).
 */
export async function parseJson<S extends z.ZodTypeAny>(
  c: Context,
  schema: S,
  message: string,
  options: { emptyBody?: unknown } = {},
): Promise<ParseJsonResult<z.output<S>>> {
  const fallback = options.emptyBody ?? null;
  const rawBody: unknown = await c.req.json().catch(() => fallback);
  return validate(c, schema, rawBody ?? fallback, message);
}

/** Validates an already-read value (query params, etc.) with the same 400 response shape. */
export function validate<S extends z.ZodTypeAny>(
  c: Context,
  schema: S,
  value: unknown,
  message: string,
): ParseJsonResult<z.output<S>> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    return {
      success: false,
      response: jsonError(c, 400, 'VALIDATION_ERROR', message, parsed.error.flatten()),
    };
  }
  return { success: true, data: parsed.data };
}
