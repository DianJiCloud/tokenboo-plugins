import { expect, test } from "bun:test"
import { reasoningEfforts, runeCost } from "./catalog-metadata.ts"

test("offers only explicitly named efforts", () => {
  expect(reasoningEfforts("supported")).toEqual([])
  expect(reasoningEfforts("high, 冒充档位，LOW,high,max\nmedium")).toEqual(["low", "medium", "high", "max"])
  expect(reasoningEfforts(undefined)).toEqual([])
})

test("converts the current CNY quote to native USD per million", () => {
  expect(runeCost({ cny_per_usd: 8, rates: { input: 8, output: 16, cache: 2 } })).toEqual([
    { input: 1, output: 2, cache: { read: 0.25, write: 1 } },
  ])
  expect(runeCost({ cny_per_usd: 8, rates: { input: 0, output: 0, cache: 0 } })).toEqual([
    { input: 0, output: 0, cache: { read: 0, write: 0 } },
  ])
})

test("translates exclusive tier bounds into OpenCode thresholds", () => {
  expect(runeCost({
    cny_per_usd: 8,
    tiers: [
      { upper_bound: 32768, rates: { input: 8, output: 16, cache: 2 } },
      { upper_bound: 128000, rates: { input: 16, output: 32, cache: 4 } },
      { rates: { input: 24, output: 48, cache: 6 } },
    ],
  })).toEqual([
    { input: 1, output: 2, cache: { read: 0.25, write: 1 } },
    { tier: { type: "context", size: 32767 }, input: 2, output: 4, cache: { read: 0.5, write: 2 } },
    { tier: { type: "context", size: 127999 }, input: 3, output: 6, cache: { read: 0.75, write: 3 } },
  ])
})

test("does not turn missing or invalid quotes into free rates", () => {
  expect(runeCost(undefined)).toEqual([])
  expect(runeCost({ cny_per_usd: 0, rates: { input: 8, output: 16, cache: 2 } })).toEqual([])
  expect(runeCost({ cny_per_usd: 8, rates: { input: null, output: 1, cache: 0 } })).toEqual([])
  expect(runeCost({ cny_per_usd: 8, rates: { input: 1, output: -1, cache: 0 } })).toEqual([])
  expect(runeCost({ cny_per_usd: 8, tiers: [{ upper_bound: 32000, rates: { input: 8, output: 8, cache: 8 } }] })).toEqual([])
})
