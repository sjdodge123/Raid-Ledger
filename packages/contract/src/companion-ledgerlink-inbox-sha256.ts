// ============================================================
// ROK-2460 — a small synchronous SHA-256 for the LedgerLink inbox contract.
// `LedgerlinkInboxEntrySchema` checks `motdSha256` against `motd` inside a
// Zod refine, which must be synchronous and must run in every runtime that
// imports this package (the api on Node AND the web bundle in a browser).
// `node:crypto` is Node-only and Web Crypto's `subtle.digest` is async, so
// the hash is computed here in plain TypeScript (FIPS 180-4). The contract
// spec cross-checks it against `node:crypto` on many inputs.
// ============================================================

type State = [number, number, number, number, number, number, number, number];

const K: readonly number[] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const H0: State = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

/** UTF-8 bytes of `text` plus the 0x80 marker, zero fill and the 64-bit big-endian bit length. */
function padded(text: string): DataView {
    const bytes = new TextEncoder().encode(text);
    const total = Math.ceil((bytes.length + 9) / 64) * 64;
    const out = new Uint8Array(total);
    out.set(bytes);
    out[bytes.length] = 0x80;
    const view = new DataView(out.buffer);
    const bits = bytes.length * 8;
    view.setUint32(total - 8, Math.floor(bits / 0x100000000));
    view.setUint32(total - 4, bits >>> 0);
    return view;
}

/** The 64-word message schedule of the block at `offset`. */
function schedule(view: DataView, offset: number): number[] {
    const w: number[] = [];
    for (let i = 0; i < 16; i += 1) w.push(view.getUint32(offset + i * 4));
    for (let i = 16; i < 64; i += 1) {
        const a = w[i - 15] ?? 0;
        const b = w[i - 2] ?? 0;
        const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
        const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
        w.push(((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0);
    }
    return w;
}

function round(s: State, k: number, w: number): State {
    const [a, b, c, d, e, f, g, h] = s;
    const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + k + w) >>> 0;
    const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
    return [(t1 + t2) >>> 0, a, b, c, (d + t1) >>> 0, e, f, g];
}

function add(x: State, y: State): State {
    return [
        (x[0] + y[0]) >>> 0,
        (x[1] + y[1]) >>> 0,
        (x[2] + y[2]) >>> 0,
        (x[3] + y[3]) >>> 0,
        (x[4] + y[4]) >>> 0,
        (x[5] + y[5]) >>> 0,
        (x[6] + y[6]) >>> 0,
        (x[7] + y[7]) >>> 0,
    ];
}

/** Lower-case hex SHA-256 of `text` encoded as UTF-8 (the `motdSha256` rule). */
export function ledgerlinkInboxSha256Hex(text: string): string {
    const view = padded(text);
    let hash: State = H0;
    for (let offset = 0; offset < view.byteLength; offset += 64) {
        const w = schedule(view, offset);
        let s: State = hash;
        K.forEach((k, i) => {
            s = round(s, k, w[i] ?? 0);
        });
        hash = add(hash, s);
    }
    return hash.map((x) => x.toString(16).padStart(8, '0')).join('');
}
