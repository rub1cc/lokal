import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as tls from "node:tls";
import forge from "node-forge";

const CA_VALID_YEARS = 10;
/** Apple rejects TLS leaf certificates valid for more than 398 days. */
const LEAF_VALID_DAYS = 365;
const LEAF_RENEW_BEFORE_DAYS = 30;

function generateRsaKey(): forge.pki.rsa.PrivateKey {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
  });
  return forge.pki.privateKeyFromPem(privateKey);
}

function randomSerial(): string {
  // Positive 128-bit serial: clear the top bit so DER does not read it as negative.
  const bytes = crypto.randomBytes(16);
  bytes[0] &= 0x7f;
  return bytes.toString("hex");
}

/** Characters allowed in an ASN.1 PrintableString (X.680). Chrome rejects anything else. */
const PRINTABLE = /^[A-Za-z0-9 '()+,\-./:=?]*$/;

/**
 * Name attributes encoded as UTF8String, as OpenSSL does. node-forge defaults to
 * PrintableString, which cannot hold characters such as "@" or "_".
 */
function utf8Name(attrs: { name: string; value: string }[]): forge.pki.CertificateField[] {
  // @types/node-forge declares valueTagClass as an asn1.Class; at runtime it is the string tag type.
  return attrs.map((a) => ({ ...a, valueTagClass: forge.asn1.Type.UTF8 }) as unknown as forge.pki.CertificateField);
}

/** True when a name holds a PrintableString with characters that type does not allow. */
export function hasInvalidPrintableString(cert: forge.pki.Certificate): boolean {
  return [...cert.subject.attributes, ...cert.issuer.attributes].some(
    (a) => Number(a.valueTagClass) === forge.asn1.Type.PRINTABLESTRING && !PRINTABLE.test(String(a.value))
  );
}

function writePrivate(file: string, content: string): void {
  fs.writeFileSync(file, content, { mode: 0o600 });
}

export class CertificateAuthority {
  readonly dir: string;
  readonly caCertPath: string;
  private caKeyPath: string;
  private leafKeyPath: string;
  private caCert!: forge.pki.Certificate;
  private caKey!: forge.pki.rsa.PrivateKey;
  private caPem!: string;
  private leafKey!: forge.pki.rsa.PrivateKey;
  private leafKeyPem!: string;
  private contexts = new Map<string, tls.SecureContext>();

  constructor(dir: string) {
    this.dir = dir;
    this.caCertPath = path.join(dir, "ca.pem");
    this.caKeyPath = path.join(dir, "ca-key.pem");
    this.leafKeyPath = path.join(dir, "leaf-key.pem");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.loadOrCreateCa();
    this.loadOrCreateLeafKey();
  }

  get caPemText(): string {
    return this.caPem;
  }

  /** SHA-1 fingerprint of the CA, as hex without separators (what OS trust tools print). */
  get caSha1(): string {
    const der = forge.asn1.toDer(forge.pki.certificateToAsn1(this.caCert)).getBytes();
    return forge.md.sha1.create().update(der).digest().toHex().toUpperCase();
  }

  get caCommonName(): string {
    return String(this.caCert.subject.getField("CN")?.value ?? "");
  }

  private loadOrCreateCa(): void {
    if (fs.existsSync(this.caCertPath) && fs.existsSync(this.caKeyPath)) {
      try {
        this.caPem = fs.readFileSync(this.caCertPath, "utf8");
        this.caCert = forge.pki.certificateFromPem(this.caPem);
        this.caKey = forge.pki.privateKeyFromPem(fs.readFileSync(this.caKeyPath, "utf8"));
        const valid = this.caCert.validity.notAfter.getTime() > Date.now() + 86400_000;
        // Lokal 0.1.0 wrote "user@host" as a PrintableString, which Chrome refuses to parse
        // (ERR_SSL_SERVER_CERT_BAD_FORMAT). Replace such a CA and remember to untrust it.
        if (valid && !hasInvalidPrintableString(this.caCert)) return;
        this.retire();
      } catch {
        // Fall through and regenerate a broken CA.
      }
    }

    const key = generateRsaKey();
    const cert = forge.pki.createCertificate();
    cert.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
    cert.serialNumber = randomSerial();
    cert.validity.notBefore = new Date(Date.now() - 86400_000);
    cert.validity.notAfter = new Date();
    cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + CA_VALID_YEARS);

    const owner = `${os.userInfo().username}@${os.hostname()}`.slice(0, 32);
    const attrs = utf8Name([
      { name: "commonName", value: `Lokal Development CA (${owner})` },
      { name: "organizationName", value: "Lokal" },
      { name: "organizationalUnitName", value: owner },
    ]);
    cert.setSubject(attrs);
    cert.setIssuer(attrs);
    cert.setExtensions([
      { name: "basicConstraints", cA: true, pathLenConstraint: 0, critical: true },
      { name: "keyUsage", keyCertSign: true, cRLSign: true, digitalSignature: true, critical: true },
      { name: "subjectKeyIdentifier" },
    ]);
    cert.sign(key, forge.md.sha256.create());

    this.caCert = cert;
    this.caKey = key;
    this.caPem = forge.pki.certificateToPem(cert);
    writePrivate(this.caKeyPath, forge.pki.privateKeyToPem(key));
    fs.writeFileSync(this.caCertPath, this.caPem);
    // A new CA invalidates every cached leaf.
    fs.rmSync(path.join(this.dir, "hosts"), { recursive: true, force: true });
  }

  private get retiredDir(): string {
    return path.join(this.dir, "retired");
  }

  /** CAs that Lokal replaced and that may still sit in the OS trust store. */
  get retired(): { sha1: string; pemPath: string }[] {
    try {
      return fs
        .readdirSync(this.retiredDir)
        .filter((f) => f.endsWith(".pem"))
        .map((f) => ({ sha1: f.slice(0, -4), pemPath: path.join(this.retiredDir, f) }));
    } catch {
      return [];
    }
  }

  clearRetired(): void {
    fs.rmSync(this.retiredDir, { recursive: true, force: true });
  }

  /** Keep the current CA certificate (never its key) so it can be untrusted later. */
  private retire(): void {
    fs.mkdirSync(this.retiredDir, { recursive: true });
    fs.writeFileSync(path.join(this.retiredDir, `${this.caSha1}.pem`), this.caPem);
  }

  /**
   * Delete the CA key and every issued certificate, then create a fresh CA that
   * nothing trusts yet. Call after removing the old CA from the trust store.
   */
  reset(): void {
    for (const file of [this.caCertPath, this.caKeyPath, this.leafKeyPath]) fs.rmSync(file, { force: true });
    fs.rmSync(path.join(this.dir, "hosts"), { recursive: true, force: true });
    this.clearRetired();
    this.contexts.clear();
    this.loadOrCreateCa();
    this.loadOrCreateLeafKey();
  }

  private loadOrCreateLeafKey(): void {
    try {
      this.leafKeyPem = fs.readFileSync(this.leafKeyPath, "utf8");
      this.leafKey = forge.pki.privateKeyFromPem(this.leafKeyPem);
      return;
    } catch {
      this.leafKey = generateRsaKey();
      this.leafKeyPem = forge.pki.privateKeyToPem(this.leafKey);
      writePrivate(this.leafKeyPath, this.leafKeyPem);
    }
  }

  private leafPath(hostname: string): string {
    return path.join(this.dir, "hosts", `${hostname}.pem`);
  }

  private issueLeaf(hostname: string): string {
    const cert = forge.pki.createCertificate();
    cert.publicKey = forge.pki.setRsaPublicKey(this.leafKey.n, this.leafKey.e);
    cert.serialNumber = randomSerial();
    cert.validity.notBefore = new Date(Date.now() - 86400_000);
    cert.validity.notAfter = new Date(Date.now() + LEAF_VALID_DAYS * 86400_000);
    cert.setSubject(utf8Name([{ name: "commonName", value: hostname }]));
    cert.setIssuer(this.caCert.subject.attributes);
    cert.setExtensions([
      { name: "basicConstraints", cA: false, critical: true },
      { name: "keyUsage", digitalSignature: true, keyEncipherment: true, critical: true },
      { name: "extKeyUsage", serverAuth: true },
      { name: "subjectAltName", altNames: [{ type: 2, value: hostname }] },
      { name: "subjectKeyIdentifier" },
      {
        name: "authorityKeyIdentifier",
        keyIdentifier: this.caCert.generateSubjectKeyIdentifier().getBytes(),
      },
    ]);
    cert.sign(this.caKey, forge.md.sha256.create());
    return forge.pki.certificateToPem(cert);
  }

  /** Leaf certificate PEM for a hostname, issued on first use and cached on disk. */
  leafPem(hostname: string): string {
    const file = this.leafPath(hostname);
    try {
      const pem = fs.readFileSync(file, "utf8");
      const cert = forge.pki.certificateFromPem(pem);
      const renewAt = cert.validity.notAfter.getTime() - LEAF_RENEW_BEFORE_DAYS * 86400_000;
      if (renewAt > Date.now() && !hasInvalidPrintableString(cert) && this.caCert.verify(cert)) return pem;
    } catch {
      // Missing or unreadable: issue a new one.
    }
    const pem = this.issueLeaf(hostname);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, pem);
    return pem;
  }

  /** Key and certificate chain (leaf + CA) for a hostname. */
  credentials(hostname: string): { key: string; cert: string } {
    return { key: this.leafKeyPem, cert: this.leafPem(hostname) + this.caPem };
  }

  secureContext(hostname: string): tls.SecureContext {
    let ctx = this.contexts.get(hostname);
    if (!ctx) {
      ctx = tls.createSecureContext(this.credentials(hostname));
      this.contexts.set(hostname, ctx);
    }
    return ctx;
  }
}
