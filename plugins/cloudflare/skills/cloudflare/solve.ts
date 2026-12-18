import { createHash } from "node:crypto";

const [seed, k, g] = [Bun.argv[2], Number(Bun.argv[3]), Number(Bun.argv[4])];
if (
  !seed ||
  !Number.isSafeInteger(k) ||
  !Number.isSafeInteger(g) ||
  k < 1 ||
  g < 1
) {
  console.error("usage: bun solve.ts <seed> <k> <g>");
  process.exit(2);
}
const proof = Buffer.alloc((k + 1) * 32);
let hash = createHash("sha256").update(Buffer.from(seed, "base64url")).digest();
hash.copy(proof, 0);
for (let checkpoint = 1; checkpoint <= k; checkpoint++) {
  for (let round = 0; round < g; round++)
    hash = createHash("sha256").update(hash).digest();
  hash.copy(proof, checkpoint * 32);
}
console.log(proof.toString("base64"));
