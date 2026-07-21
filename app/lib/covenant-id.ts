// KIP-20 covenant genesis hashing from rusty-kaspa 98a4ccd. The hash is a
// keyed BLAKE2b-256 over the authorizing outpoint and every authorized output.
const IV = [
  0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
];
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
];
const MASK_64 = (1n << 64n) - 1n;

function hexBytes(hex: string) {
  const clean = hex.replace(/^0x/i, "");
  if (clean.length % 2 || !/^[0-9a-f]*$/i.test(clean)) throw new Error("KIP-20 哈希输入不是有效十六进制");
  return Uint8Array.from(clean.match(/../g)?.map((item) => Number.parseInt(item, 16)) ?? []);
}

function little(value: bigint, size: number) {
  const bytes = new Uint8Array(size);
  let remaining = value;
  for (let index = 0; index < size; index += 1) { bytes[index] = Number(remaining & 255n); remaining >>= 8n; }
  return bytes;
}

function concat(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

function compress(state: bigint[], block: Uint8Array, counter: bigint, last: boolean) {
  const words = new Array<bigint>(16);
  for (let index = 0; index < 16; index += 1) {
    let word = 0n;
    for (let byte = 7; byte >= 0; byte -= 1) word = (word << 8n) | BigInt(block[index * 8 + byte]);
    words[index] = word;
  }
  const values = state.concat(IV.slice());
  values[12] ^= counter & MASK_64;
  values[13] ^= counter >> 64n;
  if (last) values[14] ^= MASK_64;
  const rotate = (value: bigint, bits: bigint) => ((value >> bits) | (value << (64n - bits))) & MASK_64;
  const mix = (a: number, b: number, c: number, d: number, x: bigint, y: bigint) => {
    values[a] = (values[a] + values[b] + x) & MASK_64; values[d] = rotate(values[d] ^ values[a], 32n);
    values[c] = (values[c] + values[d]) & MASK_64; values[b] = rotate(values[b] ^ values[c], 24n);
    values[a] = (values[a] + values[b] + y) & MASK_64; values[d] = rotate(values[d] ^ values[a], 16n);
    values[c] = (values[c] + values[d]) & MASK_64; values[b] = rotate(values[b] ^ values[c], 63n);
  };
  for (let round = 0; round < 12; round += 1) {
    const order = SIGMA[round];
    mix(0, 4, 8, 12, words[order[0]], words[order[1]]); mix(1, 5, 9, 13, words[order[2]], words[order[3]]);
    mix(2, 6, 10, 14, words[order[4]], words[order[5]]); mix(3, 7, 11, 15, words[order[6]], words[order[7]]);
    mix(0, 5, 10, 15, words[order[8]], words[order[9]]); mix(1, 6, 11, 12, words[order[10]], words[order[11]]);
    mix(2, 7, 8, 13, words[order[12]], words[order[13]]); mix(3, 4, 9, 14, words[order[14]], words[order[15]]);
  }
  for (let index = 0; index < 8; index += 1) state[index] = (state[index] ^ values[index] ^ values[index + 8]) & MASK_64;
}

function keyedBlake2b256(input: Uint8Array, key: Uint8Array) {
  const state = IV.slice();
  state[0] ^= 0x01010000n ^ (BigInt(key.length) << 8n) ^ 32n;
  const keyBlock = new Uint8Array(128); keyBlock.set(key);
  compress(state, keyBlock, 128n, input.length === 0);
  let offset = 0;
  let counter = 128n;
  while (input.length - offset > 128) {
    compress(state, input.subarray(offset, offset + 128), counter + 128n, false);
    counter += 128n; offset += 128;
  }
  const finalBlock = new Uint8Array(128); finalBlock.set(input.subarray(offset));
  compress(state, finalBlock, counter + BigInt(input.length - offset), true);
  const result = new Uint8Array(32);
  for (let index = 0; index < 4; index += 1) {
    let word = state[index];
    for (let byte = 0; byte < 8; byte += 1) { result[index * 8 + byte] = Number(word & 255n); word >>= 8n; }
  }
  return result;
}

export type CovenantAuthorizedOutput = { index: number; value: number; scriptVersion: number; scriptHex: string };

export function kip20CovenantId(
  outpoint: { transactionId: string; index: number },
  outputs: CovenantAuthorizedOutput[],
) {
  if (!/^[0-9a-f]{64}$/i.test(outpoint.transactionId)) throw new Error("KIP-20 genesis 交易 ID 无效");
  const payload: Uint8Array[] = [
    hexBytes(outpoint.transactionId), little(BigInt(outpoint.index), 4), little(BigInt(outputs.length), 8),
  ];
  for (const output of outputs) {
    const script = hexBytes(output.scriptHex);
    payload.push(little(BigInt(output.index), 4), little(BigInt(output.value), 8), little(BigInt(output.scriptVersion), 2), little(BigInt(script.length), 8), script);
  }
  return [...keyedBlake2b256(concat(payload), new TextEncoder().encode("CovenantID"))]
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
