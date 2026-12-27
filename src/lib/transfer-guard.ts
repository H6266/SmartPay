import crypto from "node:crypto";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  merchants,
  stepUpProofs,
  userMfaFactors,
  walletBeneficiaries,
  walletTransfers,
} from "../db/schema.ts";
import { EraHttpError } from "./atomic-ledger.ts";
import { sha256Hex } from "./crypto-vault.ts";
import { evaluateFraudRules } from "./fraud-engine.ts";
import {
  convertCurrencyMinorToUsdMinor,
  getLimitsForTier,
} from "./kyc-provider.ts";

export interface StepUpConsumeParams {
  userId: string;
  merchantId: string;
  actionType: string;
  targetId?: string | null;
  token?: string | null;
}

export async function issueStepUpProof(params: {
  userId: string;
  merchantId: string;
  sessionId?: string | null;
  actionType: string;
  targetId?: string | null;
  ipAddress?: string | null;
}): Promise<{ proofToken: string; expiresAt: string; actionType: string; targetId: string | null }> {
  const proofToken = `stp_${crypto.randomBytes(24).toString("hex")}`;
  const tokenHash = sha256Hex(proofToken);
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5-minute action-bound window

  await db.insert(stepUpProofs).values({
    id: `spf_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
    userId: params.userId,
    merchantId: params.merchantId,
    sessionId: params.sessionId ?? null,
    actionType: params.actionType,
    targetId: params.targetId ?? null,
    tokenHash,
    ipAddress: params.ipAddress ?? null,
    expiresAt,
  });

  return {
    proofToken,
    expiresAt: expiresAt.toISOString(),
    actionType: params.actionType,
    targetId: params.targetId ?? null,
  };
}

export async function requireAndConsumeStepUpProof(
  params: StepUpConsumeParams
): Promise<void> {
  const rawToken = params.token?.trim();
  if (!rawToken) {
    throw new EraHttpError(
      403,
      "step_up_required",
      "Fresh step-up verification is required before completing this sensitive action."
    );
  }

  const tokenHash = sha256Hex(rawToken);
  const [proof] = await db
    .select()
    .from(stepUpProofs)
    .where(
      and(
        eq(stepUpProofs.tokenHash, tokenHash),
        eq(stepUpProofs.userId, params.userId),
        eq(stepUpProofs.merchantId, params.merchantId),
        isNull(stepUpProofs.consumedAt)
      )
    )
    .limit(1);

  if (!proof) {
    throw new EraHttpError(
      403,
      "invalid_step_up_token",
      "Step-up verification proof is invalid or has already been used."
    );
  }
  if (proof.expiresAt.getTime() < Date.now()) {
    throw new EraHttpError(
      403,
      "step_up_expired",
      "Step-up verification expired. Please verify again to continue."
    );
  }
  if (proof.actionType !== params.actionType && proof.actionType !== "*") {
    throw new EraHttpError(
      403,
      "step_up_scope_mismatch",
      `Step-up verification was issued for ${proof.actionType}, not ${params.actionType}.`
    );
  }
  if (proof.targetId && params.targetId && proof.targetId !== params.targetId) {
    throw new EraHttpError(
      403,
      "step_up_target_mismatch",
      "Step-up verification does not match the requested resource."
    );
  }

  const [consumed] = await db
    .update(stepUpProofs)
    .set({ consumedAt: new Date() })
    .where(and(eq(stepUpProofs.id, proof.id), isNull(stepUpProofs.consumedAt)))
    .returning();

  if (!consumed) {
    throw new EraHttpError(
      403,
      "invalid_step_up_token",
      "Step-up verification proof was already consumed."
    );
  }
}

export async function userHasVerifiedMfa(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: userMfaFactors.id })
    .from(userMfaFactors)
    .where(and(eq(userMfaFactors.userId, userId), eq(userMfaFactors.isVerified, true)))
    .limit(1);
  return Boolean(row);
}

export async function evaluateTransferDefenseInDepth(params: {
  merchantId: string;
  userId: string;
  amountMinor: number;
  currency: string;
  paymentMethod: string;
  actorEmail: string;
  beneficiaryId?: string | null;
  stepUpToken?: string | null;
  actionType:
    | "wallet_transfer"
    | "wallet_payout"
    | "fx_conversion"
    | "wallet_bulk_transfer"
    | "wallet_request_pay";
}): Promise<{
  tier: string;
  fraudScore: number;
  fraudDecision: string;
  coolingOffOverrideUsed: boolean;
}> {
  const [merchant] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.id, params.merchantId))
    .limit(1);

  const tier = merchant?.kycTier ?? "unverified";
  const limits = getLimitsForTier(tier, params.currency);

  // 1. Per-transaction KYC tier cap
  if (params.amountMinor > limits.perTransactionMinor) {
    throw new EraHttpError(
      403,
      "kyc_per_tx_limit_exceeded",
      `Amount exceeds the ${limits.label} per-transaction limit (${limits.perTransactionMinor} ${params.currency} minor units). Verify an official National ID, Passport, or Business KYB to increase limits.`
    );
  }

  // 2. Rolling 24-hour outbound volume limit across wallet transfers/payouts (USD-normalized across currencies)
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const recentRows = await db
    .select({
      amountMinor: walletTransfers.amountMinor,
      currency: walletTransfers.currency,
    })
    .from(walletTransfers)
    .where(
      and(
        eq(walletTransfers.merchantId, params.merchantId),
        gte(walletTransfers.createdAt, oneDayAgo),
        sql`${walletTransfers.status} NOT IN ('cancelled', 'failed')`
      )
    );

  let rollingUsdMinor = 0;
  for (const row of recentRows) {
    rollingUsdMinor += convertCurrencyMinorToUsdMinor(Number(row.amountMinor), row.currency);
  }
  const incomingUsdMinor = convertCurrencyMinorToUsdMinor(params.amountMinor, params.currency);
  if (rollingUsdMinor + incomingUsdMinor > limits.dailyOutboundUsdMinor) {
    throw new EraHttpError(
      403,
      "kyc_daily_limit_exceeded",
      `This transfer would exceed your 24-hour ${limits.label} outbound limit (~${limits.dailyOutboundMinor} USD minor equivalent). Complete higher verification to raise limits.`
    );
  }

  // 3. Beneficiary trust & cooling-off check
  let coolingOffOverrideUsed = false;
  if (params.beneficiaryId) {
    const [ben] = await db
      .select()
      .from(walletBeneficiaries)
      .where(
        and(
          eq(walletBeneficiaries.id, params.beneficiaryId),
          eq(walletBeneficiaries.merchantId, params.merchantId)
        )
      )
      .limit(1);

    if (ben) {
      if (ben.trustStatus === "blocked") {
        throw new EraHttpError(
          403,
          "beneficiary_blocked",
          "Transfers to this beneficiary are blocked by workspace policy."
        );
      }
      const coolingHours = merchant?.beneficiaryCoolingOffHours ?? 24;
      const ageMs = Date.now() - ben.createdAt.getTime();
      const stillCooling =
        ben.trustStatus === "cooling_off" && ageMs < coolingHours * 60 * 60 * 1000;

      if (stillCooling && incomingUsdMinor > limits.stepUpThresholdUsdMinor) {
        await requireAndConsumeStepUpProof({
          userId: params.userId,
          merchantId: params.merchantId,
          actionType: params.actionType,
          targetId: params.beneficiaryId,
          token: params.stepUpToken,
        });
        coolingOffOverrideUsed = true;
      }
    }
  }

  // 4. Unified fraud & velocity evaluation on ALL transfer/payout rails
  const fraud = await evaluateFraudRules({
    merchantId: params.merchantId,
    amountMinor: params.amountMinor,
    currency: params.currency,
    paymentMethod: params.paymentMethod,
    customerEmail: params.actorEmail,
    customerCountry: merchant?.country ?? "GH",
  });

  if (fraud.decision === "decline") {
    throw new EraHttpError(
      422,
      "risk_declined",
      `Transfer blocked by risk rules (score ${fraud.score}/100).`
    );
  }

  // 5. Require step-up verification when MFA is active and amount exceeds tier step-up threshold
  const hasMfa = await userHasVerifiedMfa(params.userId);
  if (
    hasMfa &&
    !coolingOffOverrideUsed &&
    incomingUsdMinor >= limits.stepUpThresholdUsdMinor
  ) {
    await requireAndConsumeStepUpProof({
      userId: params.userId,
      merchantId: params.merchantId,
      actionType: params.actionType,
      token: params.stepUpToken,
    });
  }

  return {
    tier,
    fraudScore: fraud.score,
    fraudDecision: fraud.decision,
    coolingOffOverrideUsed,
  };
}
