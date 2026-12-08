import { randomBytes } from "crypto";

/** Unguessable share token: 24 bytes -> 32 url-safe chars. */
export function generateShareToken(): string {
  return randomBytes(24).toString("base64url");
}

export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,43}$/;
