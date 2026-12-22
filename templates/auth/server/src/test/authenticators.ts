/**
 * Template: the two things a user holds, as code: an authenticator app and a
 * passkey. Both speak the real protocol, so the checks of the library run.
 *
 * - `totpCode` reads the address the QR code would hold (RFC 6238, SHA-1, six
 *   digits, 30 seconds, as the plugin sets it up).
 * - `softwarePasskey` signs a WebAuthn assertion with a P-256 key. It says
 *   whether it has verified the user, which a real device decides by itself.
 *   The row of the passkey is written directly: the ceremony that registers
 *   one is tested in the browser (the journey), not here.
 *
 * SUBJECT: nothing. Reading: references/auth/testing.md
 */
import { createHash, createHmac, createSign, generateKeyPairSync, randomBytes } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function totpCode(totpUri: string, now = Date.now()): string {
  const secret = new URL(totpUri).searchParams.get("secret") ?? "";
  const bits = Array.from(secret, (c) => BASE32.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac.readUInt8(mac.length - 1) & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const sha256 = (data: string | Buffer): Buffer => createHash("sha256").update(data).digest();

const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;

export function softwarePasskey(origin: string) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x = "", y = "" } = publicKey.export({ format: "jwk" });
  const id = randomBytes(16).toString("base64url");
  // The public key as COSE: a CBOR map with the type EC2, ES256, P-256, x and y.
  const cose = Buffer.concat([
    Buffer.from("a5010203262001215820", "hex"),
    Buffer.from(x, "base64url"),
    Buffer.from("225820", "hex"),
    Buffer.from(y, "base64url"),
  ]);
  return {
    /** The columns that the registration would have written. */
    row: {
      credentialID: id,
      publicKey: cose.toString("base64"),
      counter: 0,
      deviceType: "multiDevice",
      backedUp: true,
    },
    assertion: (challenge: string, { userVerified }: { readonly userVerified: boolean }) => {
      const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin }));
      const flags = USER_PRESENT | (userVerified ? USER_VERIFIED : 0);
      const data = Buffer.concat([
        sha256(new URL(origin).hostname),
        Buffer.from([flags]),
        Buffer.alloc(4),
      ]);
      const signature = createSign("sha256").update(data).update(sha256(client)).sign(privateKey);
      return {
        id,
        rawId: id,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: client.toString("base64url"),
          authenticatorData: data.toString("base64url"),
          signature: signature.toString("base64url"),
        },
      };
    },
  };
}
