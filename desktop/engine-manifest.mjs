// The light update's manifest signature and dependency hash, with Node's own modules only: the app checks with them
// (update-engine.mjs) and the workflow that publishes the package signs with them (engine-package.mjs), without installing the app.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`
  : JSON.stringify(v));
const signedBytes = (manifest) => { const { signature, ...rest } = manifest; return Buffer.from(canonical(rest)); };

// The `x` of the key's JWK (base64url): what engine-keys.mjs lists.
export const publicKeyOf = (secret) => createPublicKey(secret).export({ format: "jwk" }).x;
export function signManifest(manifest, secretPem) {
  const { signature, ...rest } = manifest;
  return { ...rest, signature: sign(null, signedBytes(rest), createPrivateKey(secretPem)).toString("base64") };
}
export function signedBy(manifest, keys) {
  const sig = Buffer.from(String(manifest.signature ?? ""), "base64");
  if (sig.length !== 64) return false;
  return keys.some((x) => { try { return verify(null, signedBytes(manifest), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" }), sig); } catch { return false; } });
}

// The lockfile's packages, without the root entry (its version changes with every engine release, the dependencies do not).
export function dependencyHash(lockText) {
  const { "": _root, ...packages } = JSON.parse(String(lockText)).packages ?? {};
  return createHash("sha256").update(canonical(packages)).digest("hex");
}
