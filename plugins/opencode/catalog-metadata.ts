import type { Model } from "@opencode/plugin/effect"

const efforts = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const

export function reasoningEfforts(value: unknown) {
  if (typeof value !== "string") return []
  const configured = new Set(value.toLowerCase().split(/[,，\n]+/).map(level => level.trim()))
  // “supported” is descriptive; it does not promise an effort API.
  return efforts.filter(effort => configured.has(effort))
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function nonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
}

function decodeRate(value: unknown, cnyPerUSD: number): Model.Cost | undefined {
  if (!object(value) || !nonnegative(value.input) || !nonnegative(value.output) || !nonnegative(value.cache)) return
  const input = value.input / cnyPerUSD
  const output = value.output / cnyPerUSD
  const cacheRead = value.cache / cnyPerUSD
  if (![input, output, cacheRead].every(Number.isFinite)) return
  // The OpenCode schema brands these finite numbers as USD per million tokens.
  // Tokenboo's three-rate quote discounts cache reads, not uncached writes.
  const inputPrice = input as Model.Cost["input"]
  return {
    input: inputPrice, output: output as Model.Cost["output"],
    cache: { read: cacheRead as Model.Cost["cache"]["read"], write: inputPrice },
  }
}

export function runeCost(snapshot: unknown): Model.Cost[] {
  if (!object(snapshot) || !nonnegative(snapshot.cny_per_usd) || snapshot.cny_per_usd <= 0) return []
  const rate = snapshot.cny_per_usd
  if (snapshot.rates !== undefined) {
    if (snapshot.tiers !== undefined) return []
    const cost = decodeRate(snapshot.rates, rate)
    return cost ? [cost] : []
  }
  if (!Array.isArray(snapshot.tiers) || snapshot.tiers.length === 0) return []
  const costs: Model.Cost[] = []
  let lower = 0
  for (const [index, tier] of snapshot.tiers.entries()) {
    if (!object(tier)) return []
    const cost = decodeRate(tier.rates, rate)
    if (!cost) return []
    // Tokenboo chooses the next tier when context >= lower. OpenCode uses
    // context > tier.size, so the native threshold is lower minus one.
    costs.push(index === 0 ? cost : { ...cost, tier: { type: "context", size: lower - 1 } })
    if (index === snapshot.tiers.length - 1) {
      if (tier.upper_bound !== undefined) return []
    } else {
      const upper = tier.upper_bound
      if (typeof upper !== "number" || !Number.isSafeInteger(upper) || upper <= lower) return []
      lower = upper
    }
  }
  return costs
}
