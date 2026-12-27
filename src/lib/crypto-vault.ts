import crypto from "node:crypto";
import { EraHttpError } from "./atomic-ledger.ts";

const KEY_VERSION = "v1";
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const SENSITIVE_KEY_PATTERN =
  /(secret|password|token|authorization|cookie|documentNumber|idNumber|totpSecret|recoveryCode|apiKey|rawKey|privateKey|ssn|passportNumber|nationalId)/i;

function getMasterKeyBytes(): Buffer {
  const raw = (process.env["ENCRYPTION_KEY"] || process.env["ERA_ENCRYPTION_KEY"] || "").trim();
  if (!raw) {
    throw new EraHttpError(
      503,
      "encryption_not_configured",
      "Server ENCRYPTION_KEY is not configured yet. Add a 32-byte secret to your environment to store or reveal encrypted identity documents and MFA secrets."
    );
  }
  // Accept 64-char hex, 44-char base64 (32 bytes), or derive a fixed 32-byte key from a strong passphrase.
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  if (raw.length < 16) {
    throw new EraHttpError(
      503,
      "encryption_key_too_weak",
      "Server ENCRYPTION_KEY must be at least 16 characters (32-byte hex recommended)."
    );
  }
  return crypto.createHash("sha256").update(`smartpay:master:${raw}`).digest();
}

export function isEncryptionConfigured(): boolean {
  const raw = (process.env["ENCRYPTION_KEY"] || process.env["ERA_ENCRYPTION_KEY"] || "").trim();
  return raw.length >= 16;
}

function deriveSubkey(purpose: string): Buffer {
  const master = getMasterKeyBytes();
  return crypto.createHmac("sha256", master).update(`smartpay:${purpose}:${KEY_VERSION}`).digest();
}

export interface EncryptedField {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
}

export function encryptSensitiveField(plaintext: string): EncryptedField {
  const key = deriveSubkey("aes-256-gcm");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion: KEY_VERSION,
  };
}

export function decryptSensitiveField(field: EncryptedField): string {
  if (!field.ciphertext || !field.iv || !field.authTag) {
    throw new EraHttpError(500, "corrupt_ciphertext", "Encrypted field metadata is incomplete.");
  }
  const key = deriveSubkey("aes-256-gcm");
  const iv = Buffer.from(field.iv, "base64");
  const authTag = Buffer.from(field.authTag, "base64");
  const ciphertext = Buffer.from(field.ciphertext, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function normalizeDocumentNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s]+/g, "");
}

export function computeBlindHash(namespace: string, value: string): string {
  const key = deriveSubkey("blind-index");
  const normalized = value.trim().toUpperCase().replace(/[\s-]+/g, "");
  return crypto.createHmac("sha256", key).update(`${namespace}:${normalized}`).digest("hex");
}

export function maskDocumentNumber(raw: string): string {
  const normalized = normalizeDocumentNumber(raw);
  if (normalized.length <= 4) {
    return `${"•".repeat(Math.max(2, normalized.length))}`;
  }
  const suffix = normalized.slice(-4);
  const prefixLen = Math.min(8, Math.max(4, normalized.length - 4));
  return `${"•".repeat(prefixLen)}${suffix}`;
}

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/* ------------------------------------------------------------------ */
/* RFC 6238 TOTP (Authenticator App MFA)                              */
/* ------------------------------------------------------------------ */

function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecretBase32(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildOtpAuthUri(params: {
  issuer: string;
  accountEmail: string;
  secretBase32: string;
}): string {
  const issuer = encodeURIComponent(params.issuer);
  const account = encodeURIComponent(params.accountEmail);
  return `otpauth://totp/${issuer}:${account}?secret=${params.secretBase32}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

function computeHotp(secretBytes: Buffer, counter: number): string {
  const buf = Buffer.alloc(8);
  let value = Math.floor(counter);
  for (let i = 7; i >= 0; i -= 1) {
    buf[i] = value & 0xff;
    value = Math.floor(value / 256);
  }
  const hmac = crypto.createHmac("sha1", secretBytes).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(codeInt % 1_000_000).padStart(6, "0");
}

export function verifyTotpCode(
  secretBase32: string,
  submittedCode: string,
  options?: { window?: number; lastCounterStep?: number | null }
): { valid: boolean; matchedStep: number | null } {
  const cleanCode = submittedCode.replace(/\D/g, "");
  if (cleanCode.length !== 6) return { valid: false, matchedStep: null };

  const secretBytes = base32Decode(secretBase32);
  const currentStep = Math.floor(Date.now() / 1000 / 30);
  const window = options?.window ?? 1;

  for (let delta = -window; delta <= window; delta += 1) {
    const step = currentStep + delta;
    if (options?.lastCounterStep !== null && options?.lastCounterStep !== undefined && step <= options.lastCounterStep) {
      continue;
    }
    const candidate = computeHotp(secretBytes, step);
    if (timingSafeEqualHex(candidate, cleanCode)) {
      return { valid: true, matchedStep: step };
    }
  }
  return { valid: false, matchedStep: null };
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const partA = crypto.randomBytes(2).toString("hex").toUpperCase();
    const partB = crypto.randomBytes(2).toString("hex").toUpperCase();
    codes.push(`${partA}-${partB}`);
  }
  return codes;
}

export function hashRecoveryCode(code: string): string {
  const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return sha256Hex(`smartpay:recovery:${normalized}`);
}

/* ------------------------------------------------------------------ */
/* IPv4 CIDR & Exact IP Allowlist Matching                            */
/* ------------------------------------------------------------------ */

function ipv4ToInt(ip: string): number | null {
  const clean = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  const parts = clean.split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const oct = Number(part);
    if (oct < 0 || oct > 255) return null;
    num = (num << 8) + oct;
  }
  return num >>> 0;
}

export function normalizeClientIp(rawIp: string | undefined): string {
  if (!rawIp) return "unknown";
  const first = rawIp.split(",")[0]?.trim() ?? rawIp.trim();
  return first.startsWith("::ffff:") ? first.slice(7) : first;
}

export function matchesCidrOrIp(clientIp: string, entry: string): boolean {
  const cleanClient = normalizeClientIp(clientIp);
  const cleanEntry = entry.trim();
  if (!cleanEntry) return false;
  if (cleanEntry === cleanClient) return true;

  if (cleanEntry.includes("/")) {
    const [baseIp, prefixStr] = cleanEntry.split("/");
    const prefix = Number(prefixStr);
    const clientInt = ipv4ToInt(cleanClient);
    const baseInt = ipv4ToInt(baseIp ?? "");
    if (clientInt === null || baseInt === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
      return false;
    }
    if (prefix === 0) return true;
    const mask = (~0 << (32 - prefix)) >>> 0;
    return (clientInt & mask) === (baseInt & mask);
  }
  return false;
}

export function isValidCidrOrIp(entry: string): boolean {
  const trimmed = entry.trim();
  if (!trimmed) return false;
  if (trimmed.includes("/")) {
    const [baseIp, prefixStr] = trimmed.split("/");
    const prefix = Number(prefixStr);
    return ipv4ToInt(baseIp ?? "") !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32;
  }
  if (ipv4ToInt(trimmed) !== null) return true;
  // Accept standard IPv6 loopback / addresses
  return /^[0-9a-fA-F:]{2,45}$/.test(trimmed) && trimmed.includes(":");
}

/* ------------------------------------------------------------------ */
/* Safe Redaction for Audit Snapshots & Exports                       */
/* ------------------------------------------------------------------ */

export function redactSensitiveValue(input: unknown, depth = 0): unknown {
  if (depth > 6) return "[truncated]";
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.slice(0, 50).map((item) => redactSensitiveValue(item, depth + 1));
  }
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[redacted]";
      } else {
        out[key] = redactSensitiveValue(value, depth + 1);
      }
    }
    return out;
  }
  if (typeof input === "string" && input.length > 500) {
    return `${input.slice(0, 500)}…`;
  }
  return input;
}
