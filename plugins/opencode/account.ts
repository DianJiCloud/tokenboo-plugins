// OpenCode persists this label separately from the private OAuth credential.
export function accountLabel(metadata?: Readonly<Record<string, unknown>>) {
  const phone = metadata?.maskedPhone
  return typeof phone === "string" && /^1\d{2}\*{4}\d{4}$/.test(phone) ? phone : "Tokenboo"
}
