import { expect, it } from "vitest";
import { passwordError, mobileNumber, validAmount, needsMobile } from "./validation";

it.each(["Abcdefg!", "lowercase!", "Capital123", "Capital  ", "A!" + "a".repeat(71)])("rejects an invalid new password", password => {
  expect(passwordError(password)).toBeTruthy();
});
it("requires a long passphrase for new credentials", () => {
  expect(passwordError("Abcdefgh!")).toBeTruthy();
  expect(passwordError("Orange clouds drift!")).toBeNull();
});
it.each(["", "123456789", "12345678901", "1234A567890", "123.4567890", "-1234567890", "1234567890-", "919876543210"])("rejects malformed mobile %s", value => {
  expect(mobileNumber(value)).toBeNull();
});
it("normalizes Indian formatting and local digits", () => {
  expect(mobileNumber("+91 98765-43210")).toBe("9876543210");
  expect(mobileNumber("\u096f\u096e76543210")).toBe("9876543210");
});
it("allows anonymous paid bills only", () => {
  expect(needsMobile("cash", "", "")).toBe(false);
  expect(needsMobile("upi", "", "")).toBe(false);
  expect(needsMobile("credit", "", "")).toBe(true);
  expect(needsMobile("cash", "Customer", "")).toBe(true);
});
it("restricts amounts to the database precision and allows advances only when requested", () => {
  for (const value of ["1.2.3", "1e3", "-1", "12.345", "Infinity", "10000000000"]) expect(validAmount(value)).toBe(false);
  expect(validAmount("-45.50", true)).toBe(true);
  expect(validAmount("0")).toBe(true);
});
