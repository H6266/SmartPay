import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import { fraudRules, transactions } from "../db/schema.ts";

export type FraudDecisionValue = "approve" | "review" | "decline";

export interface FraudInput {
  merchantId: string;
  amountMinor: number;
  currency: string;
  paymentMethod: string;
  customerEmail?: string | null;
  customerCountry?: string | null;
}

export interface TriggeredRule {
  ruleId: string;
  name: string;
  ruleType: string;
  weight: number;
  actionOverride: string | null;
  reason: string;
}

export interface FraudEvaluationResult {
  score: number;
  decision: FraudDecisionValue;
  triggeredRules: TriggeredRule[];
  inputSnapshot: {
    amountMinor: number;
    currency: string;
    paymentMethod: string;
    customerEmail: string | null;
    customerCountry: string | null;
    velocity1hCount: number;
    dailyVolumeMinor: number;
    customerDailyVolumeMinor: number;
    customerPriorTxnCount: number;
    recentFailures30m: number;
  };
}

export async function evaluateFraudRules(
  input: FraudInput
): Promise<FraudEvaluationResult> {
  const email = input.customerEmail?.trim().toLowerCase() ?? null;
  const country = input.customerCountry?.trim().toUpperCase() ?? null;
  const currency = input.currency.trim().toUpperCase();

  const rules = await db
    .select()
    .from(fraudRules)
    .where(
      and(eq(fraudRules.merchantId, input.merchantId), eq(fraudRules.active, true))
    );

  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000);
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  let velocity1hCount = 0;
  let recentFailures30m = 0;
  let customerDailyVolumeMinor = 0;
  let customerPriorTxnCount = 0;

  if (email) {
    const [velRow, failRow, custDailyRow, priorRow] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(transactions)
        .where(
          and(
            eq(transactions.merchantId, input.merchantId),
            eq(transactions.customerEmail, email),
            gte(transactions.createdAt, oneHourAgo)
          )
        ),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(transactions)
        .where(
          and(
            eq(transactions.merchantId, input.merchantId),
            eq(transactions.customerEmail, email),
            eq(transactions.status, "failed"),
            gte(transactions.createdAt, thirtyMinutesAgo)
          )
        ),
      db
        .select({
          total: sql<number>`coalesce(sum(${transactions.amountMinor}), 0)::bigint`,
        })
        .from(transactions)
        .where(
          and(
            eq(transactions.merchantId, input.merchantId),
            eq(transactions.customerEmail, email),
            eq(transactions.currency, currency),
            gte(transactions.createdAt, oneDayAgo)
          )
        ),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(transactions)
        .where(
          and(
            eq(transactions.merchantId, input.merchantId),
            eq(transactions.customerEmail, email)
          )
        ),
    ]);
    velocity1hCount = Number(velRow[0]?.count ?? 0);
    recentFailures30m = Number(failRow[0]?.count ?? 0);
    customerDailyVolumeMinor = Number(custDailyRow[0]?.total ?? 0);
    customerPriorTxnCount = Number(priorRow[0]?.count ?? 0);
  }

  const [dailyRow] = await db
    .select({
      total: sql<number>`coalesce(sum(${transactions.amountMinor}), 0)::bigint`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.merchantId, input.merchantId),
        eq(transactions.currency, currency),
        gte(transactions.createdAt, oneDayAgo)
      )
    );
  const dailyVolumeMinor = Number(dailyRow?.total ?? 0);

  const triggeredRules: TriggeredRule[] = [];
  let score = 0;
  let forcedDecision: FraudDecisionValue | null = null;

  for (const rule of rules) {
    if (rule.currency && rule.currency.toUpperCase() !== currency) {
      continue;
    }

    let matched = false;
    let reason = "";
    const rawValue = rule.valueText.trim();
    const numericThreshold = Number(rawValue);

    switch (rule.ruleType) {
      case "amount_gt": {
        if (Number.isFinite(numericThreshold) && input.amountMinor > numericThreshold) {
          matched = true;
          reason = `Amount ${input.amountMinor} exceeds threshold ${numericThreshold} ${currency}`;
        }
        break;
      }
      case "amount_gte": {
        if (Number.isFinite(numericThreshold) && input.amountMinor >= numericThreshold) {
          matched = true;
          reason = `Amount ${input.amountMinor} is at or above threshold ${numericThreshold} ${currency}`;
        }
        break;
      }
      case "country_blocked": {
        const list = rawValue
          .split(",")
          .map((item) => item.trim().toUpperCase())
          .filter(Boolean);
        if (country && list.includes(country)) {
          matched = true;
          reason = `Customer country ${country} is on the blocked list`;
        }
        break;
      }
      case "email_blocked": {
        const patterns = rawValue
          .split(",")
          .map((item) => item.trim().toLowerCase())
          .filter(Boolean);
        if (email && patterns.some((p) => email.includes(p))) {
          matched = true;
          reason = `Customer email matches blocked pattern`;
        }
        break;
      }
      case "velocity_1h_count": {
        if (
          email &&
          Number.isFinite(numericThreshold) &&
          velocity1hCount + 1 > numericThreshold
        ) {
          matched = true;
          reason = `Customer submitted ${velocity1hCount + 1} payments in 1 hour (limit ${numericThreshold})`;
        }
        break;
      }
      case "daily_volume_gt": {
        if (
          Number.isFinite(numericThreshold) &&
          dailyVolumeMinor + input.amountMinor > numericThreshold
        ) {
          matched = true;
          reason = `24-hour volume ${dailyVolumeMinor + input.amountMinor} exceeds ${numericThreshold} ${currency}`;
        }
        break;
      }
      case "recent_failures_gt": {
        if (
          email &&
          Number.isFinite(numericThreshold) &&
          recentFailures30m >= numericThreshold
        ) {
          matched = true;
          reason = `${recentFailures30m} failed attempts by this customer in 30 minutes`;
        }
        break;
      }
      case "daily_customer_volume_gt": {
        if (
          email &&
          Number.isFinite(numericThreshold) &&
          customerDailyVolumeMinor + input.amountMinor > numericThreshold
        ) {
          matched = true;
          reason = `Customer 24-hour volume ${customerDailyVolumeMinor + input.amountMinor} exceeds ${numericThreshold} ${currency}`;
        }
        break;
      }
      case "new_email_high_amount": {
        if (
          email &&
          customerPriorTxnCount === 0 &&
          Number.isFinite(numericThreshold) &&
          input.amountMinor > numericThreshold
        ) {
          matched = true;
          reason = `First-time customer email attempting ${input.amountMinor} (above ${numericThreshold} ${currency})`;
        }
        break;
      }
      case "rail_risk": {
        const rails = rawValue
          .split(",")
          .map((item) => item.trim().toLowerCase())
          .filter(Boolean);
        if (rails.includes(input.paymentMethod.toLowerCase())) {
          matched = true;
          reason = `Payment rail ${input.paymentMethod} flagged for extra scrutiny`;
        }
        break;
      }
      default:
        break;
    }

    if (matched) {
      score += Math.max(0, rule.weight);
      triggeredRules.push({
        ruleId: rule.id,
        name: rule.name,
        ruleType: rule.ruleType,
        weight: rule.weight,
        actionOverride: rule.actionOverride,
        reason,
      });

      if (rule.actionOverride === "decline") {
        forcedDecision = "decline";
      } else if (rule.actionOverride === "review" && forcedDecision !== "decline") {
        forcedDecision = "review";
      } else if (
        rule.actionOverride === "approve" &&
        forcedDecision === null
      ) {
        forcedDecision = "approve";
      }
    }
  }

  const clampedScore = Math.min(100, Math.max(0, score));
  let decision: FraudDecisionValue = "approve";
  if (forcedDecision) {
    decision = forcedDecision;
  } else if (clampedScore >= 75) {
    decision = "decline";
  } else if (clampedScore >= 40) {
    decision = "review";
  }

  return {
    score: clampedScore,
    decision,
    triggeredRules,
    inputSnapshot: {
      amountMinor: input.amountMinor,
      currency,
      paymentMethod: input.paymentMethod,
      customerEmail: email,
      customerCountry: country,
      velocity1hCount,
      dailyVolumeMinor,
      customerDailyVolumeMinor,
      customerPriorTxnCount,
      recentFailures30m,
    },
  };
}
