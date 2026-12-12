/**
 * Maintainable, local-only blocklist of well-known throwaway/disposable email domains (SEC-04).
 * Does not include legitimate consumer, business, or educational providers.
 */
export const DEFAULT_DISPOSABLE_EMAIL_DOMAINS: readonly string[] = [
  "10minutemail.com",
  "10minutemail.net",
  "20minutemail.com",
  "burnermail.io",
  "discard.email",
  "dispostable.com",
  "dropmail.me",
  "emailondeck.com",
  "fakeinbox.com",
  "fakemailgenerator.com",
  "getairmail.com",
  "getnada.com",
  "guerrillamail.biz",
  "guerrillamail.com",
  "guerrillamail.de",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamailblock.com",
  "harakirimail.com",
  "inboxbear.com",
  "jetable.org",
  "mailcatch.com",
  "maildrop.cc",
  "mailinator.com",
  "mailinator.net",
  "mailnesia.com",
  "mintemail.com",
  "mohmal.com",
  "mytemp.email",
  "sharklasers.com",
  "spam4.me",
  "spamgourmet.com",
  "temp-mail.io",
  "temp-mail.org",
  "tempail.com",
  "tempinbox.com",
  "tempmail.com",
  "tempmail.net",
  "tempmailo.com",
  "throwawaymail.com",
  "trashmail.com",
  "trashmail.de",
  "trashmail.me",
  "trashmail.net",
  "yopmail.com",
  "yopmail.fr",
  "yopmail.net"
];

const DEFAULT_BLOCKLIST_SET = new Set<string>(DEFAULT_DISPOSABLE_EMAIL_DOMAINS);

function normalizeDomain(raw: string): string {
  return raw.trim().toLowerCase().replace(/^\.+|\.+$/g, "");
}

/**
 * Checks whether an email address belongs to a disposable domain or any subdomain thereof.
 */
export function isDisposableEmail(
  email: string,
  extraBlockedDomains: readonly string[] = []
): boolean {
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex === -1 || atIndex === trimmed.length - 1) {
    return false;
  }

  const domain = normalizeDomain(trimmed.slice(atIndex + 1));
  if (!domain) {
    return false;
  }

  const extraSet =
    extraBlockedDomains.length > 0
      ? new Set(extraBlockedDomains.map(normalizeDomain).filter(Boolean))
      : null;

  const isBlockedExact = (candidate: string): boolean =>
    DEFAULT_BLOCKLIST_SET.has(candidate) || (extraSet ? extraSet.has(candidate) : false);

  if (isBlockedExact(domain)) {
    return true;
  }

  // Check parent domains to block subdomains like user@sub.mailinator.com
  const labels = domain.split(".");
  for (let i = 1; i <= labels.length - 2; i += 1) {
    const parent = labels.slice(i).join(".");
    if (isBlockedExact(parent)) {
      return true;
    }
  }

  return false;
}
