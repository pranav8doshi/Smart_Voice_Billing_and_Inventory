import { devanagariDigitsToAscii } from "./text/normalize";

export const PASSWORD_HINT = "Use 15 or more characters with an uppercase letter and a symbol. Choose a unique passphrase.";
export const MOBILE_HINT = "Enter a 10-digit mobile number.";

export function passwordError(password: string) {
  if (Array.from(password.trim()).length < 15 || !/\p{Lu}/u.test(password) || !/[\p{P}\p{S}]/u.test(password)) {
    return PASSWORD_HINT;
  }
  if (new TextEncoder().encode(password).length > 72) return "Password must be at most 72 bytes.";
  return null;
}

export function mobileNumber(input: string): string | null {
  const local = devanagariDigitsToAscii(input.trim()).replace(/^\+91[\s-]?/, "");
  return /^\d(?:[\s-]?\d){9}$/.test(local) ? local.replace(/[\s-]/g, "") : null;
}

export function needsMobile(payment: string, name: string, address: string) {
  return payment === "credit" || !!name.trim() || !!address.trim();
}

/** Matches numeric(12,2) totals or numeric(10,2) unit prices. */
export function validAmount(value: string, signed = false, wholeDigits = 10) {
  const text = signed ? value.replace(/^-/, "") : value;
  return /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text) && Number(text) < 10 ** wholeDigits;
}
