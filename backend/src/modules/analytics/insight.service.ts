import { AppError } from '../../shared/errors.js';
import { generateGeminiContent, GeminiUnavailableError } from '../../integrations/gemini/client.js';
// ⚠ Only TYPE imports from `@printsync/shared-types` — never a value import.
// The package is a type-only dependency: the backend declares no runtime
// dependency on it and does not resolve it, so importing a value compiles under
// `tsx` (which honours tsconfig paths) and then fails from `dist` at runtime.
//
// `InsightFeature` and `InsightReport` moved here when the insight history got
// a database table: the report is now stored by one side and rendered by two,
// so the contract package owns the shape, exactly as it does for
// `AuditLogRecord`. Re-exported below so this module's existing importers —
// and the route's `satisfies` check against `InsightContext` — keep working.
import type { InsightFeature, InsightReport } from '@printsync/shared-types';

export type { InsightFeature, InsightReport };

/**
 * Turns statistics the system has **already computed** into a short written
 * interpretation, using Gemini.
 *
 * ### The division of labour (the paper's, not a preference)
 *
 * §3.4 is explicit that the maths stays in the system — "an internal forecast of
 * demand and calculations of trends … performed through the use of a regression
 * analysis algorithm implemented in the system" — and that "the use of the AI is
 * **purely interpretive**". So this module never asks Gemini to calculate
 * anything. It is handed finished numbers and asked for prose. A model that
 * invented a figure would be a bug, not a feature, which is why the prompt below
 * forbids it in as many words.
 *
 * ### The B3 data rule — read this before adding a field
 *
 * The project uses the Gemini **free tier**, whose terms state that submitted
 * prompts and responses may be used to improve Google's products and may be read
 * by human reviewers. The rule adopted in response (decision **B3**) is that
 * **only derived aggregates leave the system** — never anything that identifies a
 * person or a customer.
 *
 * **May be sent:** computed totals and averages; product *names* as they appear in
 * the catalogue; date or period *labels*; derived figures (growth %, deltas).
 *
 * **Must never be sent:** customer names or contacts, raw transaction or order
 * rows, any `*_id` UUID, email addresses, user-typed free text (order notes,
 * remarks, addresses), or anything from `audit_logs`.
 *
 * The types below are the enforcement mechanism. `InsightContext` is a **narrow,
 * explicitly-typed object with no free-text or identifier field** — it cannot
 * hold a customer name, so one cannot leak in by spreading a database row into
 * it later. That is the same defensive shape as `AnalyticsSummary`, which is
 * purpose-built rather than a table dump, and the reason a caller must map
 * fields by hand rather than pass a row through.
 */

/**
 * The numbers one section may send, per the B3 rule above.
 *
 * Every field here is a figure or a catalogue label the backend computed. There
 * is deliberately no `customer`, no `notes`, no `id`, and no open
 * `Record<string, unknown>` — an index signature would defeat the whole purpose,
 * because it would let a caller pass a raw row and have it type-check.
 */
export type InsightContext =
  | {
      feature: 'sales';
      totalA: number;
      totalB: number;
      growth: number;
      selectionA: string;
      selectionB: string;
    }
  | {
      feature: 'trend';
      /*
       * Trend figures, not a snapshot's. The panel that sends this draws one
       * line per product across the window's whole periods, so the questions
       * are "what is the newest segment doing" and "what changed fairly" —
       * and the single-segment breakdown that used to sit here (totalUnits,
       * leadingProduct, leadingUnits, lowestProduct) answered a question the
       * panel no longer asks.
       *
       * The three percents are NULLABLE on purpose, and that is a deliberate
       * divergence from the `sales` variant's `growth ?? 0`: a 0 sent for "no
       * baseline to divide by" is a false statement the model would then
       * interpret. `null` says the figure does not exist, which is true. The
       * two mover NAMES are nullable for the same reason — with a single
       * complete segment there is no fair pair, so naming anyone the riser
       * would be an invention.
       */
      period: 'weekly' | 'monthly' | 'yearly';
      latestSegment: string;
      latestUnits: number;
      changeVsPrevious: number | null;
      productsTracked: number;
      leadingProduct: string;
      leadingUnits: number;
      biggestRiser: string | null;
      biggestRiserPercent: number | null;
      biggestFaller: string | null;
      biggestFallerPercent: number | null;
    }
  | {
      feature: 'forecast';
      /*
       * Units and counts, not money — and now the questions the panel
       * actually answers.
       *
       * The old shape carried five scalars and no item names, so a report
       * could say "310 units across 4 items" but never WHICH ones — the one
       * thing a manager can act on. It also could not say WHEN: the horizon
       * was a number of days with nothing about what runs out first. The
       * trend panel's report carries its riser/faller names; this is the
       * forecast's equivalent.
       *
       * `soonestStockout` is NULL when no item has computable cover (every
       * rate zero) — a figure that does not exist is null, the same honest
       * convention the trend variant uses for its movers and percents.
       * `topReorderItems` is capped at five, in the table's order (critical
       * first, then quantity), so the report names the same urgency the
       * screen shows.
       *
       * The old money projections and the fake `forecastConfidence`
       * (`100 - |delta| / forecast × 100`, a deviation in a statistical
       * name) are gone with the panel that showed them. Fit quality now
       * rides per item in the forecast payload itself as r2/thinHistory
       * rather than as one invented score.
       */
      horizonDays: number;
      /** What the trend line was fitted over — a period label, not a date. */
      windowLabel: string;
      totalForecastDemand: number;
      unitsToReorder: number;
      itemsToReorder: number;
      soonestStockout: { name: string; date: string } | null;
      topReorderItems: Array<{ name: string; status: 'critical' | 'warning' | 'healthy'; qty: number }>;
    };

/**
 * The JSON schema Gemini must answer with.
 *
 * Sent as `responseSchema` so the model is constrained to the report shape rather
 * than asked politely for it. Requesting structured output is more reliable than
 * parsing prose, and it means a malformed answer is a schema violation the API
 * catches rather than something this code has to guess at.
 */
const REPORT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    overview: { type: 'string' },
    keyFindings: { type: 'array', items: { type: 'string' } },
    riskWatchout: { type: 'string' },
    recommendedAction: { type: 'string' },
    confidence: { type: 'number' },
  },
  required: ['overview', 'keyFindings', 'riskWatchout', 'recommendedAction', 'confidence'],
};

/** One sentence per feature, naming the role the reader should adopt. */
const FEATURE_BRIEF: Record<InsightFeature, string> = {
  sales: 'You are interpreting a comparison of two sales periods for a small print shop.',
  trend: 'You are interpreting product-demand trends over time for a small print shop.',
  forecast: 'You are interpreting an inventory requirements forecast for a small print shop.',
};

/**
 * Build the prompt.
 *
 * Kept separate from the call so it can be asserted on directly in a test — the
 * B3 rule is a promise about what leaves the machine, and a promise worth making
 * is one worth checking.
 *
 * The numeric context is serialised rather than written into sentences so the
 * exact set of fields that leave the system is visible in one place: it is
 * whatever `InsightContext` holds, and nothing else.
 */
export function buildInsightPrompt(context: InsightContext): string {
  const { feature, ...figures } = context;

  return [
    FEATURE_BRIEF[feature],
    '',
    'Below are figures that have ALREADY been calculated by the system. Use only',
    'these numbers. Do not perform your own calculations and do not introduce any',
    'figure that is not listed — if something is not present, do not mention it.',
    '',
    JSON.stringify(figures, null, 2),
    '',
    'Write a short, plain-language interpretation a shop manager can act on.',
    'Avoid jargon, avoid restating every number, and never invent context about',
    'customers or the market that is not in the figures above.',
    '',
    'Provide: an "overview" of one or two sentences; exactly three "keyFindings"',
    'as short bullet strings; one "riskWatchout"; one "recommendedAction"; and a',
    '"confidence" between 0 and 100 reflecting how clear the figures are.',
  ].join('\n');
}

/** Narrow, hand-checked validation — a model's output is untrusted input. */
function parseReport(raw: string): InsightReport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError(502, 'AI_RESPONSE_INVALID', 'The AI service returned an unreadable report.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new AppError(502, 'AI_RESPONSE_INVALID', 'The AI service returned an unreadable report.');
  }

  const candidate = parsed as Record<string, unknown>;
  const overview = candidate.overview;
  const findings = candidate.keyFindings;
  const riskWatchout = candidate.riskWatchout;
  const recommendedAction = candidate.recommendedAction;
  const confidence = candidate.confidence;

  const isNonEmptyString = (value: unknown): value is string =>
    typeof value === 'string' && value.trim().length > 0;

  /*
   * Every field is checked, including the ones that "cannot" be wrong. The
   * response schema constrains a cooperative model, but the schema is a request,
   * not a guarantee — and a partially-formed report rendered into the panel
   * would show `undefined` to a manager rather than an honest failure.
   */
  if (
    !isNonEmptyString(overview) ||
    !isNonEmptyString(riskWatchout) ||
    !isNonEmptyString(recommendedAction) ||
    !Array.isArray(findings) ||
    findings.length < 3 ||
    !findings.slice(0, 3).every(isNonEmptyString) ||
    typeof confidence !== 'number' ||
    !Number.isFinite(confidence)
  ) {
    throw new AppError(502, 'AI_RESPONSE_INVALID', 'The AI service returned an incomplete report.');
  }

  /*
   * `findings` is narrowed by the guard above, but its elements are still typed
   * `unknown` — so they are re-read through the same predicate rather than cast.
   */
  const [first, second, third] = findings as unknown[];
  if (!isNonEmptyString(first) || !isNonEmptyString(second) || !isNonEmptyString(third)) {
    throw new AppError(502, 'AI_RESPONSE_INVALID', 'The AI service returned an incomplete report.');
  }

  return {
    overview: overview.trim(),
    // Exactly three, matching the panel's list — extra items are dropped rather
    // than overflowing a card laid out for three.
    keyFindings: [first.trim(), second.trim(), third.trim()],
    riskWatchout: riskWatchout.trim(),
    recommendedAction: recommendedAction.trim(),
    confidence: Math.max(0, Math.min(100, confidence)),
  };
}

/**
 * Generate one insight report.
 *
 * `deps` is injected so the failover and parsing behaviour can be tested without
 * a network or a key, mirroring how the rate limiter's predicate is exported for
 * its own test.
 */
export async function generateInsightReport(
  context: InsightContext,
  deps: { generate?: typeof generateGeminiContent } = {},
): Promise<InsightReport> {
  const generate = deps.generate ?? generateGeminiContent;

  try {
    const raw = await generate({
      prompt: buildInsightPrompt(context),
      responseSchema: REPORT_SCHEMA,
    });
    return parseReport(raw);
  } catch (error) {
    /*
     * A missing key is a configuration state, not a service outage, and it reads
     * differently to whoever has to fix it — so it keeps its own code while both
     * answer 503.
     */
    if (error instanceof GeminiUnavailableError) {
      if (error.reason === 'not_configured') {
        throw new AppError(
          503,
          'AI_NOT_CONFIGURED',
          'AI insights are not configured for this environment.',
        );
      }
      throw new AppError(503, 'AI_SERVICE_UNAVAILABLE', 'AI insights are temporarily unavailable.');
    }
    throw error;
  }
}
