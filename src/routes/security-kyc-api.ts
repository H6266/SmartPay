import crypto from "node:crypto";
import { and, desc, eq, ilike, isNull, or } from "drizzle-orm";
import { Router, type NextFunction, type Response } from "express";
import { z, ZodError } from "zod";
import { db, isDatabaseUnavailableError } from "../db/index.ts";
import {
  apiAuditEvents,
  apiKeys,
  identityDocuments,
  identityVerifications,
  loginSecurityEvents,
  merchantIpAllowlist,
  merchants,
  userDeviceSessions,
  userMfaFactors,
  userRecoveryCodes,
  watchlistHashes,
} from "../db/schema.ts";
import { EraHttpError } from "../lib/atomic-ledger.ts";
import {
  appendAuditEvent,
  appendAuditEventInTx,
  buildTraceTimeline,
  verifyAuditChain,
} from "../lib/audit-chain.ts";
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
  normalizeDocumentNumber,
  sha256Hex,
  timingSafeEqualHex,
  verifyTotpCode,
} from "../lib/crypto-vault.ts";
import {
  ALLOWED_KYC_MIME_TYPES,
  getKycProviderStatus,
  getLimitsForTier,
  KYC_DOCUMENT_LABELS,
  KYC_TIER_DEFINITIONS,
  MAX_KYC_FILE_BYTES,
  type KycDocumentType,
  type KycTier,
} from "../lib/kyc-provider.ts";
import {
  issueStepUpProof,
  requireAndConsumeStepUpProof,
  userHasVerifiedMfa,
} from "../lib/transfer-guard.ts";
import { requireFirebaseAuth, requireScope, type AuthRequest } from "../middleware/auth.ts";

export const securityKycRouter: Router = Router();

function handleError(res: Response, err: unknown): void {
  if (err instanceof EraHttpError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: "validation_error",
      message: err.issues[0]?.message ?? "Request validation failed.",
    });
    return;
  }
  if (isDatabaseUnavailableError(err)) {
    res.status(503).json({
      error: "database_unavailable",
      message:
        "Database is not connected yet. Provision Cloud SQL from the integrations menu to enable live security, KYC, and audit records.",
    });
    return;
  }
  console.error("Security/KYC API error:", err);
  res.status(500).json({ error: "internal_error", message: "Security operation failed." });
}

function wrap(fn: (req: AuthRequest, res: Response) => Promise<void>) {
  return (req: AuthRequest, res: Response, _next: NextFunction) => {
    void fn(req, res).catch((err) => handleError(res, err));
  };
}

function readStepUpToken(req: AuthRequest): string | undefined {
  const headerVal = req.headers["x-step-up-token"];
  if (typeof headerVal === "string" && headerVal.trim()) return headerVal.trim();
  const bodyVal = (req.body as Record<string, unknown> | undefined)?.stepUpToken;
  return typeof bodyVal === "string" && bodyVal.trim() ? bodyVal.trim() : undefined;
}

function auditMetaFromReq(req: AuthRequest) {
  const ctx = req.eraAuth!;
  return {
    merchantId: ctx.selectedMerchantId,
    correlationId: ctx.correlationId,
    actorUid: ctx.firebaseUid,
    actorEmail: ctx.email,
    actorRole: ctx.selectedRole,
    actorIp: ctx.clientIp,
    userAgent: ctx.userAgent,
    sessionId: ctx.sessionId,
  };
}

async function ensureVerificationProfile(merchantId: string) {
  const [existing] = await db
    .select()
    .from(identityVerifications)
    .where(eq(identityVerifications.merchantId, merchantId))
    .limit(1);
  if (existing) return existing;

  const providerStatus = getKycProviderStatus();
  const [created] = await db
    .insert(identityVerifications)
    .values({
      id: `kyc_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      merchantId,
      tier: "unverified",
      status: "not_started",
      providerMode: providerStatus.activeMode,
    })
    .onConflictDoNothing()
    .returning();

  if (created) return created;
  const [reloaded] = await db
    .select()
    .from(identityVerifications)
    .where(eq(identityVerifications.merchantId, merchantId))
    .limit(1);
  return reloaded!;
}

function serializeDocument(row: typeof identityDocuments.$inferSelect) {
  const isExpired =
    row.expiryDate && !Number.isNaN(Date.parse(row.expiryDate))
      ? Date.parse(row.expiryDate) < Date.now()
      : false;
  const expiresSoon =
    row.expiryDate && !Number.isNaN(Date.parse(row.expiryDate))
      ? Date.parse(row.expiryDate) < Date.now() + 30 * 24 * 60 * 60 * 1000 && !isExpired
      : false;

  return {
    id: row.id,
    documentType: row.documentType as KycDocumentType,
    documentLabel: KYC_DOCUMENT_LABELS[row.documentType as KycDocumentType] ?? row.documentType,
    issuingCountry: row.issuingCountry,
    legalName: row.legalName,
    maskedNumber: row.maskedNumber,
    expiryDate: row.expiryDate,
    isExpired,
    expiresSoon,
    fileName: row.fileName,
    fileMimeType: row.fileMimeType,
    fileSizeBytes: row.fileSizeBytes,
    fileSha256: row.fileSha256,
    status: isExpired && row.status === "approved" ? "expired" : row.status,
    duplicateFlag: row.duplicateFlag,
    watchlistFlag: row.watchlistFlag,
    reviewReason: row.reviewReason,
    reviewedByEmail: row.reviewedByEmail,
    submittedByEmail: row.submittedByEmail,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function csvCell(value: unknown): string {
  const str = String(value ?? "");
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

/* ------------------------------------------------------------------ */
/* 1. Official Identity Verification (KYC / KYB) & Review Queue       */
/* ------------------------------------------------------------------ */

securityKycRouter.get(
  "/api/identity/status",
  requireFirebaseAuth,
  requireScope("identity:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const profile = await ensureVerificationProfile(ctx.selectedMerchantId);
    const [merchant] = await db
      .select()
      .from(merchants)
      .where(eq(merchants.id, ctx.selectedMerchantId))
      .limit(1);

    const docs = await db
      .select()
      .from(identityDocuments)
      .where(eq(identityDocuments.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(identityDocuments.createdAt));

    const tier = (merchant?.kycTier ?? profile.tier ?? "unverified") as KycTier;
    res.json({
      profile: {
        id: profile.id,
        tier,
        status: profile.status,
        providerMode: profile.providerMode,
        legalEntityName: profile.legalEntityName ?? merchant?.name ?? "",
        decisionNotes: profile.decisionNotes,
        reviewerEmail: profile.reviewerEmail,
        submittedAt: profile.submittedAt?.toISOString() ?? null,
        reviewedAt: profile.reviewedAt?.toISOString() ?? null,
      },
      limits: {
        USD: getLimitsForTier(tier, "USD"),
        GHS: getLimitsForTier(tier, "GHS"),
        EUR: getLimitsForTier(tier, "EUR"),
        GBP: getLimitsForTier(tier, "GBP"),
      },
      tiers: Object.values(KYC_TIER_DEFINITIONS),
      provider: getKycProviderStatus(),
      encryptionConfigured: isEncryptionConfigured(),
      documents: docs.map(serializeDocument),
      canReview: ctx.scopes.includes("identity:review"),
    });
  })
);

securityKycRouter.post(
  "/api/identity/documents",
  requireFirebaseAuth,
  requireScope("identity:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        documentType: z.enum([
          "national_id",
          "passport",
          "drivers_license",
          "business_registration",
          "tax_id",
        ]),
        issuingCountry: z.string().trim().min(2).max(2),
        legalName: z.string().trim().min(2).max(160),
        documentNumber: z.string().trim().min(4).max(64),
        expiryDate: z.string().trim().max(32).optional().nullable(),
        fileName: z.string().trim().max(200).optional().nullable(),
        fileMimeType: z.string().trim().max(80).optional().nullable(),
        fileSizeBytes: z.number().int().nonnegative().max(MAX_KYC_FILE_BYTES).optional().nullable(),
        fileSha256: z.string().trim().max(64).optional().nullable(),
      })
      .parse(req.body);

    if (body.fileMimeType && !ALLOWED_KYC_MIME_TYPES.has(body.fileMimeType)) {
      throw new EraHttpError(
        400,
        "unsupported_file_type",
        "Only PDF, PNG, JPEG, or WebP evidence files are accepted (max 10 MB)."
      );
    }

    if (body.expiryDate && !Number.isNaN(Date.parse(body.expiryDate))) {
      if (Date.parse(body.expiryDate) < Date.now()) {
        throw new EraHttpError(
          400,
          "document_expired",
          "Submitted identity document is already expired. Provide a valid unexpired document."
        );
      }
    }

    const normalized = normalizeDocumentNumber(body.documentNumber);
    const maskedNumber = maskDocumentNumber(normalized);
    const encrypted = encryptSensitiveField(normalized);
    const blindHash = computeBlindHash(`id:${body.issuingCountry.toUpperCase()}`, normalized);

    const profile = await ensureVerificationProfile(ctx.selectedMerchantId);

    // Check duplicate hash (across submissions) and watchlist hashes without exposing raw IDs.
    const [duplicateRows, watchlistRows] = await Promise.all([
      db
        .select({ id: identityDocuments.id })
        .from(identityDocuments)
        .where(eq(identityDocuments.blindHash, blindHash))
        .limit(1),
      db
        .select({ id: watchlistHashes.id })
        .from(watchlistHashes)
        .where(
          and(
            eq(watchlistHashes.merchantId, ctx.selectedMerchantId),
            eq(watchlistHashes.blindHash, blindHash)
          )
        )
        .limit(1),
    ]);

    const duplicateFlag = duplicateRows.length > 0;
    const watchlistFlag = watchlistRows.length > 0;
    const docId = `doc_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

    const created = await db.transaction(async (tx) => {
      const [doc] = await tx
        .insert(identityDocuments)
        .values({
          id: docId,
          merchantId: ctx.selectedMerchantId,
          verificationId: profile.id,
          submittedByUid: ctx.firebaseUid,
          submittedByEmail: ctx.email,
          documentType: body.documentType,
          issuingCountry: body.issuingCountry.toUpperCase(),
          legalName: body.legalName,
          numberCiphertext: encrypted.ciphertext,
          numberIv: encrypted.iv,
          numberAuthTag: encrypted.authTag,
          keyVersion: encrypted.keyVersion,
          maskedNumber,
          blindHash,
          expiryDate: body.expiryDate || null,
          fileName: body.fileName || null,
          fileMimeType: body.fileMimeType || null,
          fileSizeBytes: body.fileSizeBytes ?? null,
          fileSha256: body.fileSha256 || null,
          status: watchlistFlag ? "under_review" : "submitted",
          duplicateFlag,
          watchlistFlag,
        })
        .returning();

      await tx
        .update(identityVerifications)
        .set({
          status: watchlistFlag ? "under_review" : "submitted",
          legalEntityName: body.legalName,
          submittedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(identityVerifications.id, profile.id));

      await appendAuditEventInTx(tx, {
        ...auditMetaFromReq(req),
        action: "identity.document_submitted",
        resourceType: "identity_document",
        resourceId: doc.id,
        summary: `Submitted ${KYC_DOCUMENT_LABELS[body.documentType]} (${body.issuingCountry.toUpperCase()}, ${maskedNumber})${duplicateFlag ? " [duplicate alert]" : ""}${watchlistFlag ? " [watchlist alert]" : ""}.`,
        afterState: {
          documentType: body.documentType,
          issuingCountry: body.issuingCountry.toUpperCase(),
          maskedNumber,
          duplicateFlag,
          watchlistFlag,
          fileSha256: body.fileSha256 || null,
        },
      });

      return doc;
    });

    res.status(201).json({ document: serializeDocument(created) });
  })
);

securityKycRouter.get(
  "/api/identity/review-queue",
  requireFirebaseAuth,
  requireScope("identity:review"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const typeFilter = typeof req.query.documentType === "string" ? req.query.documentType.trim() : "";

    const rows = await db
      .select()
      .from(identityDocuments)
      .where(
        and(
          eq(identityDocuments.merchantId, ctx.selectedMerchantId),
          ...(statusFilter && statusFilter !== "all" ? [eq(identityDocuments.status, statusFilter)] : []),
          ...(typeFilter && typeFilter !== "all" ? [eq(identityDocuments.documentType, typeFilter)] : [])
        )
      )
      .orderBy(desc(identityDocuments.watchlistFlag), desc(identityDocuments.duplicateFlag), desc(identityDocuments.createdAt))
      .limit(100);

    res.json({ queue: rows.map(serializeDocument) });
  })
);

securityKycRouter.post(
  "/api/identity/documents/:id/reveal",
  requireFirebaseAuth,
  requireScope("identity:review"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const docId = String(req.params.id);
    const body = z
      .object({
        reason: z.string().trim().min(5, "Enter a clear compliance reason to reveal the full document number.").max(240),
        stepUpToken: z.string().trim().optional(),
      })
      .parse(req.body);

    await requireAndConsumeStepUpProof({
      userId: ctx.userId,
      merchantId: ctx.selectedMerchantId,
      actionType: "identity_reveal",
      targetId: docId,
      token: readStepUpToken(req),
    });

    const [doc] = await db
      .select()
      .from(identityDocuments)
      .where(
        and(
          eq(identityDocuments.id, docId),
          eq(identityDocuments.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);

    if (!doc) throw new EraHttpError(404, "document_not_found", "Identity document not found.");

    const plaintext = decryptSensitiveField({
      ciphertext: doc.numberCiphertext,
      iv: doc.numberIv,
      authTag: doc.numberAuthTag,
      keyVersion: doc.keyVersion,
    });

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "identity.document_revealed",
      resourceType: "identity_document",
      resourceId: doc.id,
      summary: `Compliance reveal of ${doc.documentType} (${doc.maskedNumber}). Reason: ${body.reason}`,
      metadata: { reason: body.reason },
    });

    res.json({
      documentId: doc.id,
      maskedNumber: doc.maskedNumber,
      revealedNumber: plaintext,
      revealedAt: new Date().toISOString(),
    });
  })
);

securityKycRouter.post(
  "/api/identity/documents/:id/review",
  requireFirebaseAuth,
  requireScope("identity:review"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const docId = String(req.params.id);
    const body = z
      .object({
        decision: z.enum(["approved", "additional_info_required", "rejected", "under_review"]),
        targetTier: z.enum(["basic", "verified_id", "full_business"]).optional(),
        reason: z.string().trim().min(2).max(320),
      })
      .parse(req.body);

    const updated = await db.transaction(async (tx) => {
      const [doc] = await tx
        .select()
        .from(identityDocuments)
        .where(
          and(
            eq(identityDocuments.id, docId),
            eq(identityDocuments.merchantId, ctx.selectedMerchantId)
          )
        )
        .limit(1);
      if (!doc) throw new EraHttpError(404, "document_not_found", "Identity document not found.");

      const [nextDoc] = await tx
        .update(identityDocuments)
        .set({
          status: body.decision,
          reviewReason: body.reason,
          reviewedByEmail: ctx.email,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(identityDocuments.id, doc.id))
        .returning();

      let appliedTier: KycTier | null = null;
      if (body.decision === "approved") {
        const isBusinessDoc =
          doc.documentType === "business_registration" || doc.documentType === "tax_id";
        appliedTier = body.targetTier ?? (isBusinessDoc ? "full_business" : "verified_id");
        await tx
          .update(merchants)
          .set({ kycTier: appliedTier })
          .where(eq(merchants.id, ctx.selectedMerchantId));
        await tx
          .update(identityVerifications)
          .set({
            tier: appliedTier,
            status: "approved",
            reviewerUid: ctx.firebaseUid,
            reviewerEmail: ctx.email,
            decisionNotes: body.reason,
            reviewedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(identityVerifications.id, doc.verificationId));
      } else {
        await tx
          .update(identityVerifications)
          .set({
            status: body.decision,
            reviewerUid: ctx.firebaseUid,
            reviewerEmail: ctx.email,
            decisionNotes: body.reason,
            reviewedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(identityVerifications.id, doc.verificationId));
      }

      await appendAuditEventInTx(tx, {
        ...auditMetaFromReq(req),
        action: `identity.document_${body.decision}`,
        resourceType: "identity_document",
        resourceId: doc.id,
        summary: `Marked ${doc.documentType} (${doc.maskedNumber}) as ${body.decision}${appliedTier ? ` → tier ${appliedTier}` : ""}.`,
        beforeState: { status: doc.status },
        afterState: { status: body.decision, appliedTier, reason: body.reason },
      });

      return { doc: nextDoc, appliedTier };
    });

    res.json({
      document: serializeDocument(updated.doc),
      appliedTier: updated.appliedTier,
    });
  })
);

securityKycRouter.get(
  "/api/identity/watchlist",
  requireFirebaseAuth,
  requireScope("identity:review"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(watchlistHashes)
      .where(eq(watchlistHashes.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(watchlistHashes.createdAt));

    res.json({
      entries: rows.map((r) => ({
        id: r.id,
        label: r.label,
        reason: r.reason,
        hashPreview: r.blindHash.slice(0, 12),
        addedByEmail: r.addedByEmail,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  })
);

securityKycRouter.post(
  "/api/identity/watchlist",
  requireFirebaseAuth,
  requireScope("identity:review"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        issuingCountry: z.string().trim().length(2),
        documentNumber: z.string().trim().min(4).max(64),
        label: z.string().trim().min(2).max(120),
        reason: z.string().trim().min(3).max(240),
      })
      .parse(req.body);

    const blindHash = computeBlindHash(
      `id:${body.issuingCountry.toUpperCase()}`,
      normalizeDocumentNumber(body.documentNumber)
    );
    const [created] = await db
      .insert(watchlistHashes)
      .values({
        id: `wl_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
        merchantId: ctx.selectedMerchantId,
        blindHash,
        label: body.label,
        reason: body.reason,
        addedByEmail: ctx.email,
      })
      .onConflictDoNothing()
      .returning();

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "identity.watchlist_added",
      resourceType: "watchlist",
      resourceId: created?.id ?? blindHash.slice(0, 12),
      summary: `Added blind-hashed ID entry "${body.label}" to compliance watchlist.`,
    });

    res.status(201).json({
      entry: created
        ? {
            id: created.id,
            label: created.label,
            reason: created.reason,
            hashPreview: created.blindHash.slice(0, 12),
            addedByEmail: created.addedByEmail,
            createdAt: created.createdAt.toISOString(),
          }
        : null,
    });
  })
);

/* ------------------------------------------------------------------ */
/* 2. Security Center: MFA, Sessions, Step-Up, IP Allowlist & Policies*/
/* ------------------------------------------------------------------ */

securityKycRouter.get(
  "/api/security/overview",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [merchant, mfaRows, sessionRows, allowlistRows, keyRows, recoveryRows] =
      await Promise.all([
        db
          .select()
          .from(merchants)
          .where(eq(merchants.id, ctx.selectedMerchantId))
          .limit(1)
          .then((r) => r[0]),
        db.select().from(userMfaFactors).where(eq(userMfaFactors.userId, ctx.userId)),
        db
          .select()
          .from(userDeviceSessions)
          .where(
            and(
              eq(userDeviceSessions.userId, ctx.userId),
              eq(userDeviceSessions.merchantId, ctx.selectedMerchantId),
              isNull(userDeviceSessions.revokedAt)
            )
          ),
        db
          .select()
          .from(merchantIpAllowlist)
          .where(eq(merchantIpAllowlist.merchantId, ctx.selectedMerchantId)),
        db
          .select()
          .from(apiKeys)
          .where(and(eq(apiKeys.merchantId, ctx.selectedMerchantId), eq(apiKeys.status, "active"))),
        db
          .select()
          .from(userRecoveryCodes)
          .where(and(eq(userRecoveryCodes.userId, ctx.userId), isNull(userRecoveryCodes.usedAt))),
      ]);

    const maxAgeDays = merchant?.apiKeyMaxAgeDays ?? 90;
    const staleKeys = keyRows.filter(
      (k) => Date.now() - k.createdAt.getTime() > maxAgeDays * 24 * 60 * 60 * 1000
    );

    res.json({
      mfaEnabled: mfaRows.some((m) => m.isVerified),
      verifiedMfaCount: mfaRows.filter((m) => m.isVerified).length,
      remainingRecoveryCodes: recoveryRows.length,
      activeSessionCount: sessionRows.length,
      currentSessionId: ctx.sessionId,
      currentIp: ctx.clientIp,
      ipAllowlistCount: allowlistRows.filter((r) => r.active).length,
      activeApiKeyCount: keyRows.length,
      staleApiKeyCount: staleKeys.length,
      encryptionConfigured: isEncryptionConfigured(),
      kycTier: merchant?.kycTier ?? "unverified",
      kycProvider: getKycProviderStatus(),
      policies: {
        requireIndependentApproval: merchant?.requireIndependentApproval ?? true,
        beneficiaryCoolingOffHours: merchant?.beneficiaryCoolingOffHours ?? 24,
        apiKeyMaxAgeDays: maxAgeDays,
      },
    });
  })
);

securityKycRouter.get(
  "/api/security/mfa/methods",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(userMfaFactors)
      .where(eq(userMfaFactors.userId, ctx.userId))
      .orderBy(desc(userMfaFactors.createdAt));
    res.json({
      methods: rows.map((m) => ({
        id: m.id,
        methodType: m.methodType as "totp" | "webauthn",
        name: m.name,
        isVerified: m.isVerified,
        isPrimary: m.isPrimary,
        lastUsedAt: m.lastUsedAt?.toISOString() ?? null,
      })),
    });
  })
);

securityKycRouter.post(
  "/api/security/mfa/totp/enroll",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({ name: z.string().trim().min(1).max(60).default("Authenticator app") })
      .parse(req.body ?? {});

    const secret = generateTotpSecretBase32();
    const encrypted = encryptSensitiveField(secret);
    const provisioningUri = buildOtpAuthUri({
      issuer: "SmartPay",
      accountEmail: ctx.email,
      secretBase32: secret,
    });

    const [created] = await db
      .insert(userMfaFactors)
      .values({
        id: `mfa_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        userId: ctx.userId,
        methodType: "totp",
        name: body.name,
        secretCiphertext: encrypted.ciphertext,
        secretIv: encrypted.iv,
        secretAuthTag: encrypted.authTag,
        keyVersion: encrypted.keyVersion,
        isVerified: false,
        isPrimary: false,
      })
      .returning();

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "mfa.enrollment_started",
      resourceType: "mfa_factor",
      resourceId: created.id,
      summary: `Started TOTP authenticator enrollment (${body.name}).`,
    });

    res.status(201).json({
      methodId: created.id,
      secret,
      provisioningUri,
    });
  })
);

securityKycRouter.post(
  "/api/security/mfa/totp/verify",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        methodId: z.string().trim().min(1),
        code: z.string().trim().regex(/^\d{6}$/, "Enter a valid 6-digit authenticator code."),
      })
      .parse(req.body);

    const [factor] = await db
      .select()
      .from(userMfaFactors)
      .where(and(eq(userMfaFactors.id, body.methodId), eq(userMfaFactors.userId, ctx.userId)))
      .limit(1);
    if (!factor) throw new EraHttpError(404, "mfa_not_found", "MFA method not found.");

    const secret = decryptSensitiveField({
      ciphertext: factor.secretCiphertext,
      iv: factor.secretIv,
      authTag: factor.secretAuthTag,
      keyVersion: factor.keyVersion,
    });
    const check = verifyTotpCode(secret, body.code, {
      window: 1,
      lastCounterStep: factor.lastCounterStep,
    });
    if (!check.valid) {
      throw new EraHttpError(400, "invalid_totp_code", "That authenticator code did not match. Try the current 6-digit code.");
    }

    await db
      .update(userMfaFactors)
      .set({
        isVerified: true,
        isPrimary: true,
        lastCounterStep: check.matchedStep,
        lastUsedAt: new Date(),
      })
      .where(eq(userMfaFactors.id, factor.id));

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "mfa.totp_verified",
      resourceType: "mfa_factor",
      resourceId: factor.id,
      summary: `Verified and activated authenticator app MFA (${factor.name}).`,
    });

    res.json({ verified: true, methodId: factor.id });
  })
);

securityKycRouter.post(
  "/api/security/mfa/recovery-codes",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z.object({ code: z.string().trim().min(6).max(16) }).parse(req.body);

    const factors = await db
      .select()
      .from(userMfaFactors)
      .where(and(eq(userMfaFactors.userId, ctx.userId), eq(userMfaFactors.isVerified, true)));
    const totp = factors.find((f) => f.methodType === "totp");
    if (!totp) {
      throw new EraHttpError(400, "mfa_required", "Verify an authenticator app before generating recovery codes.");
    }

    const secret = decryptSensitiveField({
      ciphertext: totp.secretCiphertext,
      iv: totp.secretIv,
      authTag: totp.secretAuthTag,
      keyVersion: totp.keyVersion,
    });
    const check = verifyTotpCode(secret, body.code, { window: 1 });
    if (!check.valid) {
      throw new EraHttpError(400, "invalid_totp_code", "Invalid authenticator code.");
    }

    const codes = generateRecoveryCodes(8);
    await db.transaction(async (tx) => {
      await tx.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, ctx.userId));
      await tx.insert(userRecoveryCodes).values(
        codes.map((code) => ({
          id: `rc_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          userId: ctx.userId,
          codeHash: hashRecoveryCode(code),
        }))
      );
      await appendAuditEventInTx(tx, {
        ...auditMetaFromReq(req),
        action: "mfa.recovery_codes_rotated",
        resourceType: "mfa_factor",
        resourceId: totp.id,
        summary: "Generated 8 new single-use MFA recovery codes (previous codes invalidated).",
      });
    });

    res.json({
      codes,
      message: "Store these recovery codes offline. Each code works once and will not be shown again.",
    });
  })
);

securityKycRouter.delete(
  "/api/security/mfa/methods/:id",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const methodId = String(req.params.id);
    const code =
      typeof req.query.code === "string"
        ? req.query.code
        : typeof (req.body as { code?: unknown } | undefined)?.code === "string"
          ? String((req.body as { code?: string }).code)
          : "";

    const [factor] = await db
      .select()
      .from(userMfaFactors)
      .where(and(eq(userMfaFactors.id, methodId), eq(userMfaFactors.userId, ctx.userId)))
      .limit(1);
    if (!factor) throw new EraHttpError(404, "mfa_not_found", "MFA method not found.");

    if (factor.isVerified && factor.methodType === "totp") {
      const secret = decryptSensitiveField({
        ciphertext: factor.secretCiphertext,
        iv: factor.secretIv,
        authTag: factor.secretAuthTag,
        keyVersion: factor.keyVersion,
      });
      if (!verifyTotpCode(secret, code, { window: 1 }).valid) {
        throw new EraHttpError(403, "invalid_totp_code", "Enter your current 6-digit authenticator code to remove MFA.");
      }
    }

    await db.delete(userMfaFactors).where(eq(userMfaFactors.id, factor.id));
    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "mfa.method_removed",
      resourceType: "mfa_factor",
      resourceId: factor.id,
      summary: `Removed MFA method (${factor.name}).`,
    });

    res.status(204).end();
  })
);

/* Step-Up Verification (issues 5-min single-use action-bound proof) */
securityKycRouter.post(
  "/api/security/step-up/verify",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        actionType: z.string().trim().min(2).max(60),
        targetId: z.string().trim().max(100).optional().nullable(),
        code: z.string().trim().max(32).optional(),
        confirmPhrase: z.string().trim().max(60).optional(),
      })
      .parse(req.body);

    const factors = await db
      .select()
      .from(userMfaFactors)
      .where(and(eq(userMfaFactors.userId, ctx.userId), eq(userMfaFactors.isVerified, true)));
    const totp = factors.find((f) => f.methodType === "totp");

    let verificationMethod = "mfa_totp";
    if (totp) {
      const submitted = (body.code ?? "").trim();
      if (!submitted) {
        throw new EraHttpError(400, "code_required", "Enter your 6-digit authenticator code or recovery code.");
      }
      const secret = decryptSensitiveField({
        ciphertext: totp.secretCiphertext,
        iv: totp.secretIv,
        authTag: totp.secretAuthTag,
        keyVersion: totp.keyVersion,
      });
      const check = verifyTotpCode(secret, submitted, {
        window: 1,
        lastCounterStep: totp.lastCounterStep,
      });

      if (check.valid) {
        await db
          .update(userMfaFactors)
          .set({ lastCounterStep: check.matchedStep, lastUsedAt: new Date() })
          .where(eq(userMfaFactors.id, totp.id));
      } else {
        // Fallback: accept an unused single-use recovery code
        const submittedHash = hashRecoveryCode(submitted);
        const unused = await db
          .select()
          .from(userRecoveryCodes)
          .where(and(eq(userRecoveryCodes.userId, ctx.userId), isNull(userRecoveryCodes.usedAt)));
        const matchedCode = unused.find((r) => timingSafeEqualHex(r.codeHash, submittedHash));
        if (!matchedCode) {
          await db.insert(loginSecurityEvents).values({
            id: `lse_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
            userId: ctx.userId,
            merchantId: ctx.selectedMerchantId,
            email: ctx.email,
            event: "step_up_denied",
            outcome: "denied",
            reasonCode: "invalid_mfa_or_recovery",
            ipAddress: ctx.clientIp,
            userAgent: ctx.userAgent,
            sessionId: ctx.sessionId,
            correlationId: ctx.correlationId,
          });
          throw new EraHttpError(403, "invalid_step_up_code", "Invalid authenticator or recovery code.");
        }
        await db
          .update(userRecoveryCodes)
          .set({ usedAt: new Date() })
          .where(eq(userRecoveryCodes.id, matchedCode.id));
        verificationMethod = "recovery_code";
      }
    } else {
      // Explicit re-confirmation when user has not enrolled MFA yet (still logs full audit record).
      if ((body.confirmPhrase ?? "").trim().toUpperCase() !== "CONFIRM") {
        throw new EraHttpError(
          400,
          "confirmation_required",
          'No authenticator app enrolled yet. Type CONFIRM to acknowledge this sensitive action (enrolling MFA is strongly recommended).'
        );
      }
      verificationMethod = "session_confirm_no_mfa";
    }

    const proof = await issueStepUpProof({
      userId: ctx.userId,
      merchantId: ctx.selectedMerchantId,
      sessionId: ctx.sessionId,
      actionType: body.actionType,
      targetId: body.targetId ?? null,
      ipAddress: ctx.clientIp,
    });

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "security.step_up_verified",
      resourceType: "step_up_proof",
      resourceId: body.targetId ?? body.actionType,
      summary: `Step-up verified for ${body.actionType} via ${verificationMethod}.`,
      metadata: { verificationMethod, actionType: body.actionType },
    });

    res.json({ ...proof, verificationMethod, mfaEnrolled: Boolean(totp) });
  })
);

/* Active Device Sessions */
securityKycRouter.get(
  "/api/security/sessions",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(userDeviceSessions)
      .where(
        and(
          eq(userDeviceSessions.userId, ctx.userId),
          eq(userDeviceSessions.merchantId, ctx.selectedMerchantId)
        )
      )
      .orderBy(desc(userDeviceSessions.lastSeenAt))
      .limit(40);

    res.json({
      sessions: rows.map((s) => ({
        id: s.id,
        merchantId: s.merchantId,
        authProvider: s.authProvider,
        deviceLabel: s.deviceLabel,
        ipAddress: s.ipAddress,
        userAgent: s.userAgent,
        isCurrent: s.id === ctx.sessionId,
        revokedAt: s.revokedAt?.toISOString() ?? null,
        revokeReason: s.revokeReason,
        lastSeenAt: s.lastSeenAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
      })),
    });
  })
);

securityKycRouter.post(
  "/api/security/sessions/:id/revoke",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const sessionId = String(req.params.id);
    const [updated] = await db
      .update(userDeviceSessions)
      .set({ revokedAt: new Date(), revokeReason: "user_revoked" })
      .where(
        and(
          eq(userDeviceSessions.id, sessionId),
          eq(userDeviceSessions.userId, ctx.userId),
          eq(userDeviceSessions.merchantId, ctx.selectedMerchantId)
        )
      )
      .returning();

    if (!updated) throw new EraHttpError(404, "session_not_found", "Session not found.");

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "security.session_revoked",
      resourceType: "device_session",
      resourceId: sessionId,
      summary: `Revoked device session (${updated.deviceLabel}, ${updated.ipAddress ?? "unknown IP"}).`,
    });

    res.json({ revoked: true, sessionId, wasCurrent: sessionId === ctx.sessionId });
  })
);

securityKycRouter.post(
  "/api/security/sessions/revoke-others",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(userDeviceSessions)
      .where(
        and(
          eq(userDeviceSessions.userId, ctx.userId),
          eq(userDeviceSessions.merchantId, ctx.selectedMerchantId),
          isNull(userDeviceSessions.revokedAt)
        )
      );

    let count = 0;
    for (const row of rows) {
      if (row.id === ctx.sessionId) continue;
      await db
        .update(userDeviceSessions)
        .set({ revokedAt: new Date(), revokeReason: "revoke_all_others" })
        .where(eq(userDeviceSessions.id, row.id));
      count += 1;
    }

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "security.sessions_revoked_others",
      resourceType: "device_session",
      resourceId: ctx.sessionId,
      summary: `Signed out ${count} other active device session(s).`,
    });

    res.json({ revokedCount: count });
  })
);

securityKycRouter.get(
  "/api/security/login-history",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(loginSecurityEvents)
      .where(eq(loginSecurityEvents.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(loginSecurityEvents.createdAt))
      .limit(100);

    res.json({
      events: rows.map((r) => ({
        id: r.id,
        email: r.email,
        event: r.event,
        outcome: r.outcome,
        reasonCode: r.reasonCode,
        ipAddress: r.ipAddress,
        userAgent: r.userAgent,
        sessionId: r.sessionId,
        correlationId: r.correlationId,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  })
);

/* Merchant IP Allowlist */
securityKycRouter.get(
  "/api/security/ip-allowlist",
  requireFirebaseAuth,
  requireScope("policies:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(merchantIpAllowlist)
      .where(eq(merchantIpAllowlist.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(merchantIpAllowlist.createdAt));

    res.json({
      currentIp: ctx.clientIp,
      entries: rows.map((r) => ({
        id: r.id,
        cidrOrIp: r.cidrOrIp,
        label: r.label,
        active: r.active,
        createdByEmail: r.createdByEmail,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  })
);

securityKycRouter.post(
  "/api/security/ip-allowlist",
  requireFirebaseAuth,
  requireScope("security:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        cidrOrIp: z.string().trim().min(3).max(64),
        label: z.string().trim().min(2).max(100),
      })
      .parse(req.body);

    if (!isValidCidrOrIp(body.cidrOrIp)) {
      throw new EraHttpError(
        400,
        "invalid_ip_or_cidr",
        "Enter a valid IPv4 address, IPv4 CIDR block (e.g., 196.201.4.0/24), or IPv6 address."
      );
    }

    const existing = await db
      .select()
      .from(merchantIpAllowlist)
      .where(
        and(
          eq(merchantIpAllowlist.merchantId, ctx.selectedMerchantId),
          eq(merchantIpAllowlist.active, true)
        )
      );

    // Lockout guard: the very first allowlist rule must permit the caller's current IP.
    if (existing.length === 0 && !matchesCidrOrIp(ctx.clientIp, body.cidrOrIp)) {
      throw new EraHttpError(
        400,
        "self_lockout_prevented",
        `Add your current IP (${ctx.clientIp}) first so you don't lock yourself out of this workspace.`
      );
    }

    const [created] = await db
      .insert(merchantIpAllowlist)
      .values({
        id: `ipa_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
        merchantId: ctx.selectedMerchantId,
        cidrOrIp: body.cidrOrIp,
        label: body.label,
        active: true,
        createdByEmail: ctx.email,
      })
      .returning();

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "security.ip_allowlist_added",
      resourceType: "ip_allowlist",
      resourceId: created.id,
      summary: `Added IP allowlist entry ${created.cidrOrIp} (${created.label}).`,
    });

    res.status(201).json({ entry: created });
  })
);

securityKycRouter.delete(
  "/api/security/ip-allowlist/:id",
  requireFirebaseAuth,
  requireScope("security:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const [removed] = await db
      .delete(merchantIpAllowlist)
      .where(
        and(
          eq(merchantIpAllowlist.id, id),
          eq(merchantIpAllowlist.merchantId, ctx.selectedMerchantId)
        )
      )
      .returning();

    if (removed) {
      await appendAuditEvent({
        ...auditMetaFromReq(req),
        action: "security.ip_allowlist_removed",
        resourceType: "ip_allowlist",
        resourceId: id,
        summary: `Removed IP allowlist entry ${removed.cidrOrIp} (${removed.label}).`,
      });
    }
    res.status(204).end();
  })
);

/* Protection Policies (dual-control, cooling-off hours, API key max age) */
securityKycRouter.patch(
  "/api/security/policies",
  requireFirebaseAuth,
  requireScope("security:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        requireIndependentApproval: z.boolean().optional(),
        beneficiaryCoolingOffHours: z.number().int().min(0).max(168).optional(),
        apiKeyMaxAgeDays: z.number().int().min(7).max(365).optional(),
        stepUpToken: z.string().trim().optional(),
      })
      .parse(req.body);

    const hasMfa = await userHasVerifiedMfa(ctx.userId);
    if (hasMfa || body.requireIndependentApproval === false) {
      await requireAndConsumeStepUpProof({
        userId: ctx.userId,
        merchantId: ctx.selectedMerchantId,
        actionType: "security_policy_update",
        token: readStepUpToken(req),
      });
    }

    const [before] = await db
      .select()
      .from(merchants)
      .where(eq(merchants.id, ctx.selectedMerchantId))
      .limit(1);

    if (!before) throw new EraHttpError(404, "merchant_not_found", "Merchant not found.");

    const next = {
      requireIndependentApproval:
        body.requireIndependentApproval ?? before.requireIndependentApproval,
      beneficiaryCoolingOffHours:
        body.beneficiaryCoolingOffHours ?? before.beneficiaryCoolingOffHours,
      apiKeyMaxAgeDays: body.apiKeyMaxAgeDays ?? before.apiKeyMaxAgeDays,
    };

    await db.transaction(async (tx) => {
      await tx.update(merchants).set(next).where(eq(merchants.id, ctx.selectedMerchantId));
      await appendAuditEventInTx(tx, {
        ...auditMetaFromReq(req),
        action: "security.policies_updated",
        resourceType: "merchant_policy",
        resourceId: ctx.selectedMerchantId,
        summary: `Updated protection policies (dual-control: ${next.requireIndependentApproval ? "strict" : "owner-override"}, cooling-off: ${next.beneficiaryCoolingOffHours}h, API key max age: ${next.apiKeyMaxAgeDays}d).`,
        beforeState: {
          requireIndependentApproval: before.requireIndependentApproval,
          beneficiaryCoolingOffHours: before.beneficiaryCoolingOffHours,
          apiKeyMaxAgeDays: before.apiKeyMaxAgeDays,
        },
        afterState: next,
      });
    });

    res.json({ policies: next });
  })
);

/* ------------------------------------------------------------------ */
/* 3. End-to-End Traceability & Tamper-Evident Chain Verification     */
/* ------------------------------------------------------------------ */

securityKycRouter.get(
  "/api/trace/timeline",
  requireFirebaseAuth,
  requireScope("trace:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const from = typeof req.query.from === "string" ? req.query.from : undefined;
    const to = typeof req.query.to === "string" ? req.query.to : undefined;
    const result = await buildTraceTimeline({
      merchantId: ctx.selectedMerchantId,
      query: q,
      from,
      to,
      limit: 30,
    });
    res.json(result);
  })
);

securityKycRouter.get(
  "/api/trace/events",
  requireFirebaseAuth,
  requireScope("trace:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const likeQ = q ? `%${q}%` : null;

    const rows = await db
      .select()
      .from(apiAuditEvents)
      .where(
        and(
          eq(apiAuditEvents.merchantId, ctx.selectedMerchantId),
          ...(likeQ
            ? [
                or(
                  ilike(apiAuditEvents.actorEmail, likeQ),
                  ilike(apiAuditEvents.actorIp, likeQ),
                  ilike(apiAuditEvents.correlationId, likeQ),
                  ilike(apiAuditEvents.action, likeQ),
                  ilike(apiAuditEvents.resourceId, likeQ),
                  ilike(apiAuditEvents.summary, likeQ)
                ),
              ]
            : [])
        )
      )
      .orderBy(desc(apiAuditEvents.createdAt))
      .limit(120);

    res.json({
      events: rows.map((r) => ({
        id: r.id,
        seq: r.seq,
        correlationId: r.correlationId,
        actorEmail: r.actorEmail,
        actorRole: r.actorRole,
        actorIp: r.actorIp,
        sessionId: r.sessionId,
        action: r.action,
        resourceType: r.resourceType,
        resourceId: r.resourceId,
        summary: r.summary,
        prevHash: r.prevHash,
        eventHash: r.eventHash,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  })
);

securityKycRouter.post(
  "/api/trace/verify-chain",
  requireFirebaseAuth,
  requireScope("trace:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const result = await verifyAuditChain(ctx.selectedMerchantId, 5000);
    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "trace.chain_verified",
      resourceType: "audit_chain",
      resourceId: ctx.selectedMerchantId,
      summary: result.verified
        ? `Audit chain integrity verified across ${result.totalChecked} chained event(s).`
        : `Audit chain anomaly detected at sequence #${result.firstBrokenSeq}.`,
      metadata: {
        verified: result.verified,
        totalChecked: result.totalChecked,
        firstBrokenSeq: result.firstBrokenSeq,
      },
    });
    res.json({ verification: result });
  })
);

securityKycRouter.get(
  "/api/trace/export",
  requireFirebaseAuth,
  requireScope("trace:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const format = req.query.format === "csv" ? "csv" : "json";
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const from = typeof req.query.from === "string" ? req.query.from : undefined;
    const to = typeof req.query.to === "string" ? req.query.to : undefined;

    const timeline = await buildTraceTimeline({
      merchantId: ctx.selectedMerchantId,
      query: q,
      from,
      to,
      limit: 50,
    });

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "trace.packet_exported",
      resourceType: "trace_export",
      resourceId: q || "all",
      summary: `Exported ${timeline.entries.length} traceability record(s) as ${format.toUpperCase()} (filter: "${q || "all"}").`,
    });

    if (format === "csv") {
      const header = [
        "timestamp",
        "category",
        "title",
        "status",
        "actor",
        "actor_ip",
        "correlation_id",
        "reference_id",
        "hash_preview",
        "summary",
      ].join(",");
      const lines = timeline.entries.map((entry) =>
        [
          csvCell(entry.timestamp),
          csvCell(entry.category),
          csvCell(entry.title),
          csvCell(entry.status),
          csvCell(entry.actor),
          csvCell(entry.actorIp),
          csvCell(entry.correlationId),
          csvCell(entry.referenceId),
          csvCell(entry.hashPreview),
          csvCell(entry.summary),
        ].join(",")
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="smartpay-trace-${Date.now()}.csv"`);
      res.send([header, ...lines].join("\n"));
      return;
    }

    res.setHeader("Content-Disposition", `attachment; filename="smartpay-trace-${Date.now()}.json"`);
    res.json({
      exportedAt: new Date().toISOString(),
      exportedBy: ctx.email,
      query: timeline.query,
      totalEntries: timeline.entries.length,
      entries: timeline.entries,
    });
  })
);
