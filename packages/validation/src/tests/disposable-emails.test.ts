import { describe, expect, it } from "vitest";
import { isDisposableEmail } from "../disposable-emails.js";

describe("SEC-04: Disposable email domain detection", () => {
  it("blocks known disposable domains with case and whitespace normalization", () => {
    expect(isDisposableEmail("user@mailinator.com")).toBe(true);
    expect(isDisposableEmail("  USER@Mailinator.COM  ")).toBe(true);
    expect(isDisposableEmail("test@YOPMAIL.net")).toBe(true);
    expect(isDisposableEmail("foo@10minutemail.com")).toBe(true);
  });

  it("blocks subdomains of disposable domains", () => {
    expect(isDisposableEmail("user@sub.mailinator.com")).toBe(true);
    expect(isDisposableEmail("user@a.b.yopmail.com")).toBe(true);
  });

  it("supports configurable extra blocked domains", () => {
    expect(isDisposableEmail("user@custom-throwaway.test")).toBe(false);
    expect(isDisposableEmail("user@custom-throwaway.test", ["custom-throwaway.test"])).toBe(true);
    expect(isDisposableEmail("user@sub.custom-throwaway.test", ["CUSTOM-THROWAWAY.TEST"])).toBe(
      true
    );
  });

  it("allows legitimate consumer, business, and educational email domains", () => {
    expect(isDisposableEmail("student@mit.edu")).toBe(false);
    expect(isDisposableEmail("alice@gmail.com")).toBe(false);
    expect(isDisposableEmail("founder@acme.co.in")).toBe(false);
    expect(isDisposableEmail("support@notmailinator.com")).toBe(false);
  });
});
