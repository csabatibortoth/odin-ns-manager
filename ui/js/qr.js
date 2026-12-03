// From Samverk (samverk-ui public/js/qr.js, reviewed there; same author), for the setup of two-factor sign-in (AES-19).
// A QR code made in the page itself: nothing is sent anywhere (the setup key of the second factor must never leave this browser). Byte mode, error correction level M,
// versions 1 to 10 (up to 213 bytes: the setup address of the second factor is about 110). The method is the one of the QR standard (ISO/IEC 18004): Reed-Solomon
// over GF(256), the function patterns, eight masks and the choice of the mask with the lowest penalty. The result is an SVG made of one path: no image file, no inline style.

const ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];  // level M, versions 1..10
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
export const MAX_BYTES = 213;

const rawModules = (ver) => {
  let n = (16 * ver + 128) * ver + 64;
  if (ver >= 2) { const a = Math.floor(ver / 7) + 2; n -= (25 * a - 10) * a - 55; if (ver >= 7) n -= 36; }
  return n;
};
const dataCodewords = (ver) => Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[ver] * BLOCKS[ver];
const alignPositions = (ver) => {
  if (ver === 1) return [];
  const count = Math.floor(ver / 7) + 2; const size = ver * 4 + 17;
  const step = Math.ceil((ver * 4 + 4) / (count * 2 - 2)) * 2;
  const out = [6]; for (let pos = size - 7; out.length < count; pos -= step) out.splice(1, 0, pos);
  return out;
};

// ---- Reed-Solomon over GF(256) with x^8 + x^4 + x^3 + x^2 + 1 ----
const mul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z & 0xFF; };
const divisor = (degree) => {
  const r = new Array(degree).fill(0); r[degree - 1] = 1; let root = 1;
  for (let i = 0; i < degree; i++) { for (let j = 0; j < degree; j++) { r[j] = mul(r[j], root); if (j + 1 < degree) r[j] ^= r[j + 1]; } root = mul(root, 2); }
  return r;
};
const remainder = (data, div) => {
  const r = new Array(div.length).fill(0);
  for (const b of data) { const factor = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= mul(c, factor); }); }
  return r;
};

/** The bytes of the text (UTF-8) as data codewords of the smallest version that holds them: { ver, codewords }. */
function encode(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  if (bytes.length > MAX_BYTES) throw new RangeError(`the text is too long for this QR code (${bytes.length} of ${MAX_BYTES} bytes)`);
  let ver = 1; while (4 + (ver < 10 ? 8 : 16) + 8 * bytes.length > dataCodewords(ver) * 8) ver++;
  const bits = [];
  const put = (value, count) => { for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  put(0b0100, 4); put(bytes.length, ver < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  const capacity = dataCodewords(ver) * 8;
  put(0, Math.min(4, capacity - bits.length)); put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xEC; bits.length < capacity; pad ^= 0xEC ^ 0x11) put(pad, 8);
  const codewords = []; for (let i = 0; i < bits.length; i += 8) codewords.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  return { ver, codewords };
}

/** The data codewords with their error correction, in the order they are placed in the symbol. */
function withEcc(ver, data) {
  const blocks = BLOCKS[ver]; const eccLen = ECC_PER_BLOCK[ver]; const raw = Math.floor(rawModules(ver) / 8);
  const shortBlocks = blocks - (raw % blocks); const shortLen = Math.floor(raw / blocks); const div = divisor(eccLen);
  const list = []; let k = 0;
  for (let i = 0; i < blocks; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < shortBlocks ? 0 : 1)); k += dat.length;
    const ecc = remainder(dat, div); if (i < shortBlocks) dat.push(0);
    list.push(dat.concat(ecc));
  }
  const out = [];
  for (let i = 0; i < list[0].length; i++) list.forEach((b, j) => { if (i !== shortLen - eccLen || j >= shortBlocks) out.push(b[i]); });
  return out;
}

const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];

function penalty(m, size) {
  let score = 0;
  const line = (get) => {
    let run = 1;
    for (let i = 1; i < size; i++) { if (get(i) === get(i - 1)) run++; else { if (run >= 5) score += 3 + (run - 5); run = 1; } }
    if (run >= 5) score += 3 + (run - 5);
    const s = []; for (let i = 0; i < size; i++) s.push(get(i) ? 1 : 0);
    for (let i = 0; i + 11 <= size; i++) {
      const w = s.slice(i, i + 11).join('');
      if (w === '10111010000' || w === '00001011101') score += 40;
    }
  };
  for (let y = 0; y < size; y++) line((i) => m[y][i]);
  for (let x = 0; x < size; x++) line((i) => m[i][x]);
  let dark = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { if (m[y][x]) dark++; if (x && y && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x] && m[y][x] === m[y - 1][x - 1]) score += 3; }
  return score + 10 * (Math.ceil(Math.abs(dark * 20 - size * size * 10) / (size * size)) - 1);
}

/** The modules of the QR code of a text: { size, modules } with modules[y][x] true for dark. Throws a RangeError when the text is too long. */
export function qrMatrix(text) {
  const { ver, codewords } = encode(text); const size = ver * 4 + 17; const all = withEcc(ver, codewords);
  const modules = Array.from({ length: size }, () => new Array(size).fill(false)); const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const setFn = (x, y, dark) => { if (x >= 0 && y >= 0 && x < size && y < size) { modules[y][x] = dark; fixed[y][x] = true; } };
  for (let i = 0; i < size; i++) { setFn(6, i, i % 2 === 0); setFn(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); setFn(cx + dx, cy + dy, d !== 2 && d !== 4); } };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const pos = alignPositions(ver); const n = pos.length;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFn(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const formatBits = (mask) => { // level M is 0
    const data = (0 << 3) | mask; let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  };
  const drawFormat = (mask) => {
    const bits = formatBits(mask); const bit = (i) => ((bits >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) setFn(8, i, bit(i));
    setFn(8, 7, bit(6)); setFn(8, 8, bit(7)); setFn(7, 8, bit(8));
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, bit(i));
    setFn(8, size - 8, true);
  };
  drawFormat(0);
  if (ver >= 7) {
    let rem = ver; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    const bits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) { const dark = ((bits >>> i) & 1) !== 0; const a = size - 11 + (i % 3); const b = Math.floor(i / 3); setFn(a, b, dark); setFn(b, a, dark); }
  }
  let i = 0; // the data, in the zigzag of the standard
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j; const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
      if (!fixed[y][x] && i < all.length * 8) { modules[y][x] = ((all[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0; i++; }
    }
  }
  const apply = (mask) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) modules[y][x] = !modules[y][x]; };
  let best = 0; let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) { apply(mask); drawFormat(mask); const p = penalty(modules, size); if (p < bestScore) { bestScore = p; best = mask; } apply(mask); }
  apply(best); drawFormat(best);
  return { size, modules };
}

/** The QR code as an SVG element (black on white with the quiet zone of 4 modules). */
export function qrSvg(text, { label = 'QR code', quiet = 4 } = {}) {
  const { size, modules } = qrMatrix(text); const NS = 'http://www.w3.org/2000/svg'; const total = size + quiet * 2;
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: `0 0 ${total} ${total}`, role: 'img', 'aria-label': label, class: 'qr-code', 'shape-rendering': 'crispEdges' })) svg.setAttribute(k, v);
  const back = document.createElementNS(NS, 'rect'); for (const [k, v] of Object.entries({ width: total, height: total, fill: '#fff' })) back.setAttribute(k, String(v));
  const path = document.createElementNS(NS, 'path'); let d = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (modules[y][x]) d += `M${x + quiet},${y + quiet}h1v1h-1z`;
  path.setAttribute('d', d); path.setAttribute('fill', '#000');
  svg.append(back, path);
  return svg;
}
