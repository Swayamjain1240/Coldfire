import { hash, verify, Algorithm } from "@node-rs/argon2";

// Argon2id with OWASP-recommended minimum settings (19 MiB, 2 passes).
const OPTIONS = Object.freeze({
  algorithm: Algorithm.Argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
});

export async function hashPassword(password) {
  return hash(password, OPTIONS);
}

export async function verifyPassword(storedHash, password) {
  try {
    return await verify(storedHash, password);
  } catch {
    return false;
  }
}

let dummyPromise = null;

// Verify against this when the user does not exist, so response time stays similar.
export function getDummyHash() {
  if (!dummyPromise) {
    dummyPromise = hashPassword("coldfire-timing-equalizer");
  }
  return dummyPromise;
}
