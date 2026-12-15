import type { ClientKeyModelUsage, ClientKeyUsage } from '@/services/api';
import type { PricingBucket, PricingTokens } from '@/services/api/clientKeyUsage';

// Standard USD per million tokens. OpenAI rates checked 2026-12-15:
// https://platform.claude.com/docs/en/about-claude/pricing
// https://developers.openai.com/api/docs/pricing
// https://developers.openai.com/api/docs/models/gpt-5.4
// Values are [uncached input, cache read, output].
const PRICES = {
  'claude-opus-5-5': [4, 0.2, 20],
  'claude-opus-5': [5, 0.5, 25],
  'claude-opus-4-8': [5, 0.5, 25],
  'claude-opus-4-7': [5, 0.5, 25],
  'claude-opus-4-6': [5, 0.5, 25],
  'claude-opus-4-5': [5, 0.5, 25],
  'claude-sonnet-5-5': [2, 0.1, 10],
  'claude-sonnet-5': [2, 0.2, 10],
  'claude-sonnet-4-6': [3, 0.3, 15],
  'claude-sonnet-4-5': [3, 0.3, 15],
  'claude-haiku-4-5': [1, 0.1, 5],
  'gpt-5': [1.25, 0.125, 10],
  'gpt-5.2-codex': [1.75, 0.175, 14],
  'gpt-5.5': [5, 0.5, 30],
  'gpt-5.3-codex': [1.75, 0.175, 14],
  'gpt-5.4': [2.5, 0.25, 15],
  'gpt-5.6-sol': [5, 0.5, 30],
  'gpt-5.6-terra': [2, 0.2, 12],
  'gpt-5.6-luna': [0.2, 0.02, 1.2],
  'gpt-6-astra': [10, 1, 50],
  'gpt-6-sol': [2, 0.2, 10],
  'gpt-6.1-sol': [2, 0.1, 10],
  'gpt-6.2-astra': [8, 0.4, 40],
  'gpt-6.3-astra': [8, 0.4, 40],
  'gpt-6.2-sol': [2, 0.1, 10],
  'gpt-6.1-terra': [1, 0.05, 5],
  'gpt-6-luna': [0.1, 0.01, 0.5],
} satisfies Record<string, readonly [number, number, number]>;

type Price = readonly [number, number, number];
type PremiumRates = Partial<Record<Exclude<PricingBucket, 'standard'>, Price>>;
const ASTRA_RATES = {
  long: [16, 0.8, 60],
  fast: [16, 0.8, 80],
  fast_long: [32, 1.6, 120],
} as const;
const SOL_RATES = { long: [4, 0.2, 15], fast: [4, 0.2, 20], fast_long: [8, 0.4, 30] } as const;
const PREMIUM_RATES: Partial<Record<keyof typeof PRICES, PremiumRates>> = {
  'gpt-6.3-astra': ASTRA_RATES,
  'gpt-6.2-astra': ASTRA_RATES,
  'gpt-6-astra': { long: [20, 2, 75], fast: [20, 2, 100], fast_long: [40, 4, 150] },
  'gpt-6.2-sol': SOL_RATES,
  'gpt-6.1-sol': SOL_RATES,
  'gpt-6-sol': { long: [4, 0.4, 15], fast: [4, 0.4, 20], fast_long: [8, 0.8, 30] },
  'gpt-6.1-terra': { long: [2, 0.1, 7.5], fast: [2, 0.1, 10], fast_long: [4, 0.2, 15] },
  'gpt-6-luna': { long: [0.2, 0.02, 0.75], fast: [0.2, 0.02, 1], fast_long: [0.4, 0.04, 1.5] },
  'gpt-5.6-sol': { long: [10, 1, 45], fast: [10, 1, 60], fast_long: [20, 2, 90] },
  'gpt-5.6-terra': { long: [4, 0.4, 18], fast: [4, 0.4, 24], fast_long: [8, 0.8, 36] },
  'gpt-5.6-luna': { long: [0.4, 0.04, 1.8], fast: [0.4, 0.04, 2.4], fast_long: [0.8, 0.08, 3.6] },
  'gpt-5.5': { long: [10, 1, 45], fast: [12.5, 1.25, 75] },
  'gpt-5.4': { long: [5, 0.5, 22.5], fast: [5, 0.5, 30] },
  'gpt-5.3-codex': { fast: [3.5, 0.35, 28] },
};

// Explicit estimates for unlisted Claude versions; never present these as exact rates.
const CLAUDE_FALLBACKS = {
  opus: 'claude-opus-5-5',
  sonnet: 'claude-sonnet-5-5',
  haiku: 'claude-haiku-4-5',
} as const;

export interface UsageCost {
  input: number;
  output: number;
  reasoning: number;
  cached: number;
  cacheWrite: number;
  cacheWriteTokens: number;
  total: number;
}

interface ModelUsageCost extends UsageCost {
  pricingModel: string;
  fallback: boolean;
  approximateTier?: true;
}

interface UsageCostEstimate extends UsageCost {
  fallbackModels: Array<{ model: string; pricingModel: string }>;
  unpricedModels: string[];
  approximateTier?: true;
}

export function estimateModelCost(usage: ClientKeyModelUsage): ModelUsageCost | null {
  const model = usage.model
    .trim()
    .toLowerCase()
    .replace(/\[1m\]$/, '')
    .replace(/-\d{8}$/, '');
  const family = /^claude-(opus|sonnet|haiku)-\d+(?:[.-]\d+)*(?:-latest)?$/.exec(model)?.[1];
  const pricingModel = Object.prototype.hasOwnProperty.call(PRICES, model)
    ? (model as keyof typeof PRICES)
    : family
      ? CLAUDE_FALLBACKS[family as keyof typeof CLAUDE_FALLBACKS]
      : null;
  if (!pricingModel) return null;
  const price = PRICES[pricingModel];
  const claude = model.startsWith('claude-');
  // The client-key endpoint retains raw counters: Claude cache reads are separate
  // from input; Codex cache reads are included. Both include reasoning in output.
  // Claude's remaining total is cache creation, whose TTL is not retained here.
  const cacheWriteTokens = claude
    ? Math.max(0, usage.totalTokens - usage.inputTokens - usage.outputTokens - usage.cachedTokens)
    : 0;
  const tokenCost = (tokens: PricingTokens, rates: Price): UsageCost => {
    const inputTokens = claude
      ? tokens.inputTokens
      : Math.max(0, tokens.inputTokens - tokens.cachedTokens);
    const input = (inputTokens * rates[0]) / 1e6;
    const cached = (tokens.cachedTokens * rates[1]) / 1e6;
    const output = (tokens.outputTokens * rates[2]) / 1e6;
    const reasoning = (Math.min(tokens.reasoningTokens, tokens.outputTokens) * rates[2]) / 1e6;
    const cacheWrite = (cacheWriteTokens * rates[0] * 1.25) / 1e6;
    return {
      input,
      cached,
      output,
      reasoning,
      cacheWrite,
      cacheWriteTokens,
      total: input + cached + output + cacheWrite,
    };
  };
  const remaining: PricingTokens = {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cachedTokens: usage.cachedTokens,
    reasoningTokens: usage.reasoningTokens,
  };
  const tokenKeys = Object.keys(remaining) as (keyof PricingTokens)[];
  const split =
    !claude && usage.pricing
      ? (Object.entries(usage.pricing) as [
          PricingBucket,
          NonNullable<NonNullable<ClientKeyModelUsage['pricing']>[PricingBucket]>,
        ][])
      : [];
  const valid = tokenKeys.every(
    (key) => split.reduce((sum, [, tokens]) => sum + tokens[key], 0) <= usage[key]
  );
  let approximateTier = !valid;
  const additional: UsageCost[] = [];
  if (valid) {
    for (const [bucket, tokens] of split) {
      for (const key of tokenKeys) remaining[key] -= tokens[key];
      const rates = bucket === 'standard' ? price : PREMIUM_RATES[pricingModel]?.[bucket];
      if (!rates || tokens.tierEstimated) approximateTier = true;
      additional.push(tokenCost(tokens, rates ?? price));
    }
  }
  const result: ModelUsageCost = {
    ...tokenCost(remaining, price),
    pricingModel,
    fallback: pricingModel !== model,
    ...(approximateTier ? { approximateTier: true } : {}),
  };
  for (const extra of additional) addCost(result, extra);
  return result;
}

function addCost(total: UsageCost, extra: UsageCost) {
  total.input += extra.input;
  total.cached += extra.cached;
  total.output += extra.output;
  total.reasoning += extra.reasoning;
  total.cacheWrite += extra.cacheWrite;
  total.cacheWriteTokens += extra.cacheWriteTokens;
  total.total += extra.total;
}

export function estimateUsageCost(usage: ClientKeyUsage): UsageCostEstimate | null {
  if (usage.models.length === 0) return null;
  const total: UsageCost = {
    input: 0,
    output: 0,
    reasoning: 0,
    cached: 0,
    cacheWrite: 0,
    cacheWriteTokens: 0,
    total: 0,
  };
  const fallbackModels: UsageCostEstimate['fallbackModels'] = [];
  const unpricedModels: string[] = [];
  let approximateTier = false;
  for (const model of usage.models) {
    const cost = estimateModelCost(model);
    if (!cost) {
      unpricedModels.push(model.model);
      continue;
    }
    if (cost.fallback) fallbackModels.push({ model: model.model, pricingModel: cost.pricingModel });
    if (cost.approximateTier) approximateTier = true;
    addCost(total, cost);
  }
  if (unpricedModels.length === usage.models.length) return null;
  return {
    ...total,
    fallbackModels,
    unpricedModels,
    ...(approximateTier ? { approximateTier: true } : {}),
  };
}

export const formatUsageCost = (value: number, locale = 'en') =>
  new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: value > 0 && value < 0.01 ? 4 : 2,
  }).format(value);
