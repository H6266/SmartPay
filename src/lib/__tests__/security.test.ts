import assert from "node:assert/strict";
import crypto from "node:crypto";
import { afterEach, describe, it } from "node:test";
import { EraHttpError } from "../atomic-ledger.ts";
import {
  buildOtpAuthUri,
  computeBlindHash,
  decryptSensitiveField,
  encryptSensitiveField,
  generateRecoveryCodes,
  generateTotpSecretBase32,
  hashRecoveryCode,
  isEncryptionConfigured,
  isValidCidrOrIp,
  maskDocumentNumber,
  matchesCidrOrIp,
  normalizeClientIp,
  normalizeDocumentNumber,
  redactSensitiveValue,
  sha256Hex,
  timingSafeEqualHex,
  verifyTotpCode,
} from "../crypto-vault.ts";
import {
  ALLOWED_KYC_MIME_TYPES,
  convertCurrencyMinorToUsdMinor,
  convertUsdMinorToCurrencyMinor,
  getKycProviderStatus,
  getLimitsForTier,
  KYC_TIER_DEFINITIONS,
  MAX_KYC_FILE_BYTES,
} from "../kyc-provider.ts";
import { getScopesForRole, ROLE_SCOPES } from "../roles.ts";

const ENV_BACKUP: Record<string, string | undefined> = {};
const ENV_KEYS = [
  "ENCRYPTION_KEY",
  "ERA_ENCRYPTION_KEY",
  "SMILE_ID_PARTNER_ID",
  "SMILE_ID_API_KEY",
  "DOJAH_APP_ID",
  "DOJAH_SECRET_KEY",
  "PERSONA_API_KEY",
  "ONFIDO_API_TOKEN",
];

function snapshotEnv() {
  for (const key of ENV_KEYS) {
    ENV_BACKUP[key] = process.env[key];
  }
}

function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (ENV_BACKUP[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = ENV_BACKUP[key];
    }
  }
}

function base32ToBuffer(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function computeTotpForStep(secretBase32: string, step: number): string {
  const buf = Buffer.alloc(8);
  let val = Math.floor(step);
  for (let i = 7; i >= 0; i -= 1) {
    buf[i] = val & 0xff;
    val = Math.floor(val / 256);
  }
  const hmac = crypto.createHmac("sha1", base32ToBuffer(secretBase32)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

snapshotEnv();

describe("crypto-vault", () => {
  afterEach(() => {
    restoreEnv();
  });

  it("reports encryption unconfigured when missing or weak", () => {
    delete process.env.ENCRYPTION_KEY;
    delete process.env.ERA_ENCRYPTION_KEY;
    assert.equal(isEncryptionConfigured(), false);

    process.env.ENCRYPTION_KEY = "too-short";
    assert.equal(isEncryptionConfigured(), false);

    assert.throws(
      () => encryptSensitiveField("GHA-123456789-0"),
      (err: unknown) => err instanceof EraHttpError && err.status === 503
    );
  });

  it("encrypts and decrypts with AES-256-GCM using unique IVs and detects tampering", () => {
    process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
    assert.equal(isEncryptionConfigured(), true);

    const plaintext = "GHA-712345678-9";
    const encA = encryptSensitiveField(plaintext);
    const encB = encryptSensitiveField(plaintext);

    assert.notEqual(encA.iv, encB.iv);
    assert.notEqual(encA.ciphertext, encB.ciphertext);
    assert.equal(decryptSensitiveField(encA), plaintext);
    assert.equal(decryptSensitiveField(encB), plaintext);

    // Flip a byte in the auth tag to verify integrity enforcement
    const badTag = Buffer.from(encA.authTag, "base64");
    badTag[0] ^= 0xff;
    assert.throws(() =>
      decryptSensitiveField({
        ...encA,
        authTag: badTag.toString("base64"),
      })
    );
  });

  it("supports passphrase ENCRYPTION_KEY derivation", () => {
    process.env.ENCRYPTION_KEY = "strong-test-passphrase-for-era-vault";
    const secret = "PASSPORT-A1234567";
    const encrypted = encryptSensitiveField(secret);
    assert.equal(decryptSensitiveField(encrypted), secret);
  });

  it("computes deterministic, namespace-isolated blind index hashes", () => {
    process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
    const h1 = computeBlindHash("national_id", " gha-712345678-9 ");
    const h2 = computeBlindHash("national_id", "GHA7123456789");
    const h3 = computeBlindHash("passport", "GHA7123456789");

    assert.equal(h1.length, 64);
    assert.equal(h1, h2);
    assert.notEqual(h1, h3);
  });

  it("masks and normalizes document numbers without leaking full IDs", () => {
    assert.equal(normalizeDocumentNumber("  gha 1234-5678 "), "GHA1234-5678");
    const masked = maskDocumentNumber("GHA-712345678-9");
    assert.ok(masked.endsWith("78-9"));
    assert.ok(!masked.includes("71234"));
    assert.equal(maskDocumentNumber("1234"), "••••");
  });

  it("compares hex strings safely and generates deterministic SHA-256", () => {
    const hash = sha256Hex("era-audit-event");
    assert.equal(hash.length, 64);
    assert.equal(timingSafeEqualHex(hash, hash), true);
    assert.equal(timingSafeEqualHex(hash, "0".repeat(64)), false);
    assert.equal(timingSafeEqualHex("abc", "abcd"), false);
  });

  it("verifies RFC 6238 TOTP codes and prevents replay of the same counter step", () => {
    const secret = generateTotpSecretBase32();
    const uri = buildOtpAuthUri({
      issuer: "ERA SmartPay",
      accountEmail: "admin@example.com",
      secretBase32: secret,
    });
    assert.ok(uri.startsWith("otpauth://totp/"));
    assert.ok(uri.includes(secret));

    const currentStep = Math.floor(Date.now() / 1000 / 30);
    const validCode = computeTotpForStep(secret, currentStep);
    const first = verifyTotpCode(secret, validCode, { window: 1 });
    assert.equal(first.valid, true);
    assert.equal(first.matchedStep, currentStep);

    // Replaying the same step must be rejected
    const replay = verifyTotpCode(secret, validCode, {
      window: 1,
      lastCounterStep: first.matchedStep,
    });
    assert.equal(replay.valid, false);

    // Invalid code rejected
    const wrong = validCode === "000000" ? "111111" : "000000";
    assert.equal(verifyTotpCode(secret, wrong).valid, false);
  });

  it("generates unique recovery codes and normalizes hashes", () => {
    const codes = generateRecoveryCodes(8);
    assert.equal(codes.length, 8);
    assert.equal(new Set(codes).size, 8);
    assert.match(codes[0], /^[0-9A-F]{4}-[0-9A-F]{4}$/);
    assert.equal(hashRecoveryCode(codes[0]), hashRecoveryCode(codes[0].toLowerCase().replace("-", " ")));
  });

  it("validates and matches IPv4, CIDR ranges, and IPv4-mapped IPv6 addresses", () => {
    assert.equal(normalizeClientIp("::ffff:192.168.1.5, 10.0.0.1"), "192.168.1.5");
    assert.equal(isValidCidrOrIp("10.20.30.0/24"), true);
    assert.equal(isValidCidrOrIp("192.168.1.10"), true);
    assert.equal(isValidCidrOrIp("::1"), true);
    assert.equal(isValidCidrOrIp("999.1.1.1"), false);
    assert.equal(isValidCidrOrIp("10.0.0.0/33"), false);

    assert.equal(matchesCidrOrIp("10.20.30.42", "10.20.30.0/24"), true);
    assert.equal(matchesCidrOrIp("::ffff:10.20.30.42", "10.20.30.0/24"), true);
    assert.equal(matchesCidrOrIp("10.20.31.1", "10.20.30.0/24"), false);
    assert.equal(matchesCidrOrIp("203.0.113.5", "203.0.113.5/32"), true);
    assert.equal(matchesCidrOrIp("203.0.113.6", "203.0.113.5/32"), false);
    assert.equal(matchesCidrOrIp("198.51.100.7", "0.0.0.0/0"), true);
  });

  it("deeply redacts sensitive keys inside audit snapshots", () => {
    const redacted = redactSensitiveValue({
      actor: "admin@example.com",
      documentNumber: "GHA-712345678-9",
      nested: {
        apiKey: "sk_live_secret",
        totpSecret: "BASE32SECRET",
        note: "safe text",
      },
      items: [{ password: "pw", ok: true }],
    }) as Record<string, unknown>;

    assert.equal(redacted.actor, "admin@example.com");
    assert.equal(redacted.documentNumber, "[redacted]");
    assert.deepEqual(redacted.nested, {
      apiKey: "[redacted]",
      totpSecret: "[redacted]",
      note: "safe text",
    });
    assert.deepEqual(redacted.items, [{ password: "[redacted]", ok: true }]);
  });
});

describe("kyc-provider", () => {
  afterEach(() => {
    restoreEnv();
  });

  it("enforces strictly increasing limits across KYC tiers and defaults safely", () => {
    const unverified = KYC_TIER_DEFINITIONS.unverified.perTransactionUsdMinor;
    const basic = KYC_TIER_DEFINITIONS.basic.perTransactionUsdMinor;
    const verifiedId = KYC_TIER_DEFINITIONS.verified_id.perTransactionUsdMinor;
    const fullBiz = KYC_TIER_DEFINITIONS.full_business.perTransactionUsdMinor;

    assert.ok(unverified < basic);
    assert.ok(basic < verifiedId);
    assert.ok(verifiedId < fullBiz);

    const fallback = getLimitsForTier("unknown_tier", "USD");
    assert.equal(fallback.tier, "unverified");
    assert.equal(fallback.perTransactionMinor, unverified);
  });

  it("converts limits between USD and local currencies consistently", () => {
    const usdMinor = 100_00;
    const ghsMinor = convertUsdMinorToCurrencyMinor(usdMinor, "GHS");
    assert.ok(ghsMinor > usdMinor);
    const backToUsd = convertCurrencyMinorToUsdMinor(ghsMinor, "GHS");
    assert.ok(Math.abs(backToUsd - usdMinor) <= 20);
  });

  it("restricts KYC evidence uploads to safe document/image MIME types and 10MB max", () => {
    assert.equal(MAX_KYC_FILE_BYTES, 10 * 1024 * 1024);
    assert.equal(ALLOWED_KYC_MIME_TYPES.has("application/pdf"), true);
    assert.equal(ALLOWED_KYC_MIME_TYPES.has("image/png"), true);
    assert.equal(ALLOWED_KYC_MIME_TYPES.has("text/html"), false);
    assert.equal(ALLOWED_KYC_MIME_TYPES.has("application/javascript"), false);
  });

  it("reports manual_review when no KYC provider keys exist and switches when configured", () => {
    delete process.env.SMILE_ID_PARTNER_ID;
    delete process.env.SMILE_ID_API_KEY;
    delete process.env.DOJAH_APP_ID;
    delete process.env.DOJAH_SECRET_KEY;
    delete process.env.PERSONA_API_KEY;
    delete process.env.ONFIDO_API_TOKEN;

    const off = getKycProviderStatus();
    assert.equal(off.activeMode, "manual_review");
    assert.equal(off.liveGovernmentDbLookup, false);

    process.env.SMILE_ID_PARTNER_ID = "partner_test";
    process.env.SMILE_ID_API_KEY = "key_test";
    const on = getKycProviderStatus();
    assert.equal(on.activeMode, "external_provider");
    assert.equal(on.configuredProvider, "Smile ID");
    assert.equal(on.liveGovernmentDbLookup, true);
  });
});

describe("roles and least-privilege scopes", () => {
  it("grants identity review and security write only to owners and admins", () => {
    assert.equal(ROLE_SCOPES.owner.includes("identity:review"), true);
    assert.equal(ROLE_SCOPES.admin.includes("identity:review"), true);
    assert.equal(ROLE_SCOPES.owner.includes("security:write"), true);
    assert.equal(ROLE_SCOPES.admin.includes("security:write"), true);

    for (const role of ["finance", "operator", "developer", "auditor", "viewer"] as const) {
      assert.equal(ROLE_SCOPES[role].includes("identity:review"), false);
      assert.equal(ROLE_SCOPES[role].includes("security:write"), false);
    }
  });

  it("gives auditors read-only trace access without write permissions", () => {
    const auditor = getScopesForRole("auditor");
    assert.equal(auditor.includes("trace:read"), true);
    assert.equal(auditor.includes("transfers:write"), false);
    assert.equal(auditor.includes("api_keys:write"), false);
    assert.equal(auditor.includes("policies:write"), false);
  });

  it("falls back to viewer scopes for unknown role names", () => {
    assert.deepEqual(getScopesForRole("super_hacker"), ROLE_SCOPES.viewer);
  });
});
