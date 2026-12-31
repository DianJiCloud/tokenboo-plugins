import { expect, test } from "bun:test"
import { accountLabel } from "./account.ts"

test("OpenCode labels use a masked phone and never an account ID or raw phone", () => {
  expect(accountLabel({ maskedPhone: "138****1234" })).toBe("138****1234")
  expect(accountLabel({ accountID: "9007199254740993" })).toBe("Tokenboo")
  expect(accountLabel({ maskedPhone: "13800001234" })).toBe("Tokenboo")
  expect(accountLabel(undefined)).toBe("Tokenboo")
})
