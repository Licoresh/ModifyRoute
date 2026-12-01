import crypto from "node:crypto";
import type { UserRole } from "../types/index.js";

function deriveAesKey(secret: string): Buffer {
  return crypto.createHash("sha256").update(secret).digest();
}

/** Encrypt upstream provider API keys at rest using AES-256-GCM. */
export function encryptSecret(plaintext: string, encryptionKey: string): string {
  if (!plaintext) return "";
  const key = deriveAesKey(encryptionKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

/** Decrypt AES-256-GCM provider secret. */
export function decryptSecret(ciphertext: string, encryptionKey: string): string {
  if (!ciphertext) return "";
  const parts = ciphertext.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted secret format");
  }
  const key = deriveAesKey(encryptionKey);
  const iv = Buffer.from(parts[1], "base64url");
  const tag = Buffer.from(parts[2], "base64url");
  const data = Buffer.from(parts[3], "base64url");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

/** Hash a user password using Node's built-in scrypt with a random 16-byte salt. */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

/** Constant-time verification of a password against a stored scrypt hash. */
export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/** Generate a new ModifyRoute gateway API key (`mr_live_<32 hex chars>`). */
export function generateGatewayApiKey(): { rawKey: string; keyPrefix: string; keyHash: string } {
  const randomPart = crypto.randomBytes(24).toString("base64url");
  const rawKey = `mr_live_${randomPart}`;
  const keyPrefix = `${rawKey.slice(0, 14)}...`;
  const keyHash = hashApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

/** SHA-256 hash of a gateway API key for constant-time / indexed lookup. */
export function hashApiKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey).digest("hex");
}

export interface SessionPayload {
  userId: string;
  username: string;
  role: UserRole;
  exp: number;
}

/** Create an HMAC-SHA256 signed session token (zero external JWT deps). */
export function signSessionToken(payload: Omit<SessionPayload, "exp">, secret: string, ttlSeconds = 86400 * 7): string {
  const full: SessionPayload = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const body = Buffer.from(JSON.stringify(full)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string, secret: string): SessionPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** In-memory sliding-window RPM rate limiter (O(1) amortized). */
export class SlidingWindowRateLimiter {
  private buckets = new Map<string, number[]>();

  check(key: string, limitPerMinute: number): { allowed: boolean; remaining: number; resetMs: number } {
    if (limitPerMinute <= 0) return { allowed: true, remaining: 9999, resetMs: 0 };
    const now = Date.now();
    const cutoff = now - 60_000;
    const timestamps = (this.buckets.get(key) || []).filter((t) => t > cutoff);
    if (timestamps.length >= limitPerMinute) {
      this.buckets.set(key, timestamps);
      return { allowed: false, remaining: 0, resetMs: Math.max(0, timestamps[0] + 60_000 - now) };
    }
    timestamps.push(now);
    this.buckets.set(key, timestamps);
    return { allowed: true, remaining: limitPerMinute - timestamps.length, resetMs: 60_000 };
  }
}

/** Redact sensitive tokens or Bearer headers from error messages before logging. */
export function redactSecrets(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, "Bearer [REDACTED]")
    .replace(/(sk-|mr_live_|AIza|gsk_|xai-)[A-Za-z0-9_\-]{8,}/g, "$1[REDACTED]");
}
