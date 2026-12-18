const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/** TLDs reserved for local or test use: they never resolve on the internet. */
const SAFE_TLDS = ["test", "localhost", "internal", "example", "invalid", "home.arpa"];

/** TLDs on the HSTS preload list: browsers refuse plain HTTP for them. */
const HSTS_TLDS = ["dev", "app", "page", "new", "day", "foo", "zip", "mov", "bank", "insurance"];

export function normalizeDomain(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/:?#].*$/, "")
    .replace(/\.$/, "");
}

/** Returns an error message, or null when the hostname is valid. */
export function validateDomain(domain: string): string | null {
  if (!domain) return "Domain is empty";
  if (domain.length > 253) return "Domain is too long";
  if (domain === "localhost") return "Use a name such as myapp.localhost, not localhost itself";
  const labels = domain.split(".");
  if (labels.length < 2) return `"${domain}" needs a dot, such as ${domain}.test`;
  for (const label of labels) {
    if (!LABEL.test(label)) return `"${domain}" has an invalid label "${label}"`;
  }
  if (/^\d+$/.test(labels[labels.length - 1])) return "IP addresses are not supported";
  return null;
}

function tldOf(domain: string): string {
  if (domain.endsWith(".home.arpa")) return "home.arpa";
  return domain.slice(domain.lastIndexOf(".") + 1);
}

/** Non-blocking advice about a hostname choice. */
export function domainWarning(domain: string, tls: boolean): string | null {
  const tld = tldOf(domain);
  if (tld === "local") {
    return ".local is used by mDNS/Bonjour and can make lookups slow. Prefer .test.";
  }
  if (!tls && HSTS_TLDS.includes(tld)) {
    return `.${tld} is HSTS-preloaded: browsers require HTTPS for it, so turn HTTPS on.`;
  }
  if (!SAFE_TLDS.includes(tld)) {
    return `.${tld} is a public TLD. While Lokal routes ${domain}, the real site is unreachable from this machine.`;
  }
  return null;
}

/** True when the OS resolves the name to loopback without a hosts entry. */
export function resolvesWithoutHosts(domain: string): boolean {
  return domain === "localhost" || domain.endsWith(".localhost");
}
