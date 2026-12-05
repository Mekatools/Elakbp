import { webcrypto } from "node:crypto";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const ITERATIONS = 100000; // Maximum PBKDF2 iterations supported by Cloudflare Workers

function toBase64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

async function hashPassword(password) {
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const key = await webcrypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await webcrypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    key,
    256
  );
  return `pbkdf2-sha256$${ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(new Uint8Array(bits))}`;
}

const rl = readline.createInterface({ input, output });
try {
  const pw = await rl.question("Enter password (min 12 chars): ");
  if (pw.length < 12) {
    console.error("Error: Password must be at least 12 characters.");
    process.exit(1);
  }
  const hash = await hashPassword(pw);
  console.log("\nGenerated PBKDF2-SHA-256 hash:\n" + hash);
} finally {
  rl.close();
}
