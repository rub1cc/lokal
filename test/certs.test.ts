import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import forge from "node-forge";
import { describe, expect, it } from "vitest";
import { CertificateAuthority } from "../src/main/certs";

const PRINTABLE = /^[A-Za-z0-9 '()+,\-./:=?]*$/;

/** Every PrintableString in a certificate, wherever it sits in the ASN.1 tree. */
function printableStrings(pem: string): string[] {
  const der = forge.pem.decode(pem)[0].body;
  const found: string[] = [];
  const walk = (node: forge.asn1.Asn1) => {
    if (node.tagClass === forge.asn1.Class.UNIVERSAL && node.type === forge.asn1.Type.PRINTABLESTRING) {
      found.push(String(node.value));
    }
    if (Array.isArray(node.value)) node.value.forEach(walk);
  };
  walk(forge.asn1.fromDer(der));
  return found;
}

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "lokal-certs-"));
}

describe("certificate encoding", () => {
  it("never writes characters a PrintableString cannot hold (Chrome: ERR_SSL_SERVER_CERT_BAD_FORMAT)", () => {
    const ca = new CertificateAuthority(tmpDir());
    for (const pem of [ca.caPemText, ca.leafPem("artifact.lokal"), ca.leafPem("my_app.test")]) {
      for (const value of printableStrings(pem)) expect(value).toMatch(PRINTABLE);
    }
    expect(ca.caCommonName).toContain("@");
  });

  it("replaces a CA written with an invalid PrintableString and remembers to untrust it", () => {
    const dir = tmpDir();
    // Build a CA the way Lokal 0.1.0 did: forge's default PrintableString with "@" in it.
    const keys = forge.pki.rsa.generateKeyPair(1024);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = "01";
    cert.validity.notBefore = new Date();
    cert.validity.notAfter = new Date(Date.now() + 365 * 86400_000);
    const attrs = [{ name: "commonName", value: "Lokal Development CA (me@host)" }];
    cert.setSubject(attrs);
    cert.setIssuer(attrs);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    const oldPem = forge.pki.certificateToPem(cert);
    fs.writeFileSync(path.join(dir, "ca.pem"), oldPem);
    fs.writeFileSync(path.join(dir, "ca-key.pem"), forge.pki.privateKeyToPem(keys.privateKey));
    expect(printableStrings(oldPem).some((v) => !PRINTABLE.test(v))).toBe(true);

    const ca = new CertificateAuthority(dir);
    expect(ca.caPemText).not.toBe(oldPem);
    expect(printableStrings(ca.caPemText).every((v) => PRINTABLE.test(v))).toBe(true);
    expect(ca.retiredSha1s).toHaveLength(1);
    expect(ca.retiredSha1s[0]).not.toBe(ca.caSha1);

    // A healthy CA is kept on the next start.
    const again = new CertificateAuthority(dir);
    expect(again.caPemText).toBe(ca.caPemText);
  });
});
