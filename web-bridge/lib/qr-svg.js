'use strict';

/**
 * Dependency-free QR Code (Byte mode, ECC Level L, Versions 1..6) SVG generator
 * for rendering scannable local LAN URLs (up to 134 bytes) directly inside the
 * offline Bridge Control Center GUI.
 */

// GF(256) log/exp tables with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGalois() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecCount) {
  let poly = [1];
  for (let i = 0; i < ecCount; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

// Single-block ECC-L parameters for Versions 1..6 (covers up to 134 UTF-8 bytes)
const VERSION_SPECS = [
  null,
  { size: 21, totalCodewords: 26, dataCodewords: 19, ecCodewords: 7, blocks: 1, align: [] },
  { size: 25, totalCodewords: 44, dataCodewords: 34, ecCodewords: 10, blocks: 1, align: [6, 18] },
  { size: 29, totalCodewords: 70, dataCodewords: 55, ecCodewords: 15, blocks: 1, align: [6, 22] },
  { size: 33, totalCodewords: 100, dataCodewords: 80, ecCodewords: 20, blocks: 1, align: [6, 26] },
  { size: 37, totalCodewords: 134, dataCodewords: 108, ecCodewords: 26, blocks: 1, align: [6, 30] },
  { size: 41, totalCodewords: 172, dataCodewords: 136, ecCodewords: 18, blocks: 2, align: [6, 34] }
];

// Precomputed 15-bit BCH format info strings for ECC-L (01) and masks 0..7
const FORMAT_BITS_L = [
  0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976
];

function encodeQrMatrix(text) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  let version = -1;
  for (let v = 1; v < VERSION_SPECS.length; v++) {
    // 4-bit mode + 8-bit count + bytes*8 + 4-bit terminator -> max byte capacity is dataCodewords - 2
    if (bytes.length <= VERSION_SPECS[v].dataCodewords - 2) {
      version = v;
      break;
    }
  }
  if (version === -1) {
    throw new Error('QR payload exceeds maximum length (134 bytes)');
  }

  const spec = VERSION_SPECS[version];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Byte mode (0100), 8-bit length (valid for versions 1..9)
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const maxDataBits = spec.dataCodewords * 8;
  const termLen = Math.min(4, maxDataBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataCodewords);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    data[byteIdx++] = v;
  }
  const padBytes = [0xec, 0x11];
  let padToggle = 0;
  while (byteIdx < spec.dataCodewords) {
    data[byteIdx++] = padBytes[padToggle++ & 1];
  }

  // Split into RS blocks and interleave
  const blockDataLen = Math.floor(spec.dataCodewords / spec.blocks);
  const dataBlocks = [];
  const eccBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = data.subarray(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    eccBlocks.push(rsComputeEcc(slice, spec.ecCodewords));
  }

  const codewords = [];
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) codewords.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecCodewords; i++) {
    for (let b = 0; b < spec.blocks; b++) codewords.push(eccBlocks[b][i]);
  }

  const size = spec.size;
  const grid = Array.from({ length: size }, () => new Uint8Array(size));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setFixed = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    grid[r][c] = dark ? 1 : 0;
    reserved[r][c] = 1;
  };

  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark = inOuter && (
          dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
          (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
        );
        setFixed(r, c, dark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFixed(6, i, (i & 1) === 0);
    setFixed(i, 6, (i & 1) === 0);
  }

  // Alignment pattern (version 2..6 has one non-overlapping center at [align[1], align[1]])
  if (spec.align.length >= 2) {
    const center = spec.align[1];
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
        setFixed(center + dr, center + dc, dark);
      }
    }
  }

  // Dark module & reserve format areas
  setFixed(size - 8, 8, true);
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
  }
  for (let i = size - 8; i < size; i++) {
    reserved[8][i] = 1;
    reserved[i][8] = 1;
  }

  // Place data bits in upward/downward 2-column zigzag
  const bitStream = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) bitStream.push((cw >>> i) & 1);
  }

  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = upward ? (size - 1 - step) : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (reserved[r][c]) continue;
        grid[r][c] = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
      }
    }
    upward = !upward;
  }

  // Apply mask 0 ((r + c) % 2 === 0) — clean & standard; evaluate masks 0..7 and pick lowest penalty
  const maskFns = [
    (r, c) => ((r + c) % 2) === 0,
    (r) => (r % 2) === 0,
    (_r, c) => (c % 3) === 0,
    (r, c) => ((r + c) % 3) === 0,
    (r, c) => ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
    (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
    (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0
  ];

  const applyFormat = (mat, maskId) => {
    const fmt = FORMAT_BITS_L[maskId];
    const bit = (i) => (fmt >>> i) & 1;
    const coordsA = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    const coordsB = [
      [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
      [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
    ];
    for (let i = 0; i < 15; i++) {
      const val = bit(14 - i);
      mat[coordsA[i][0]][coordsA[i][1]] = val;
      mat[coordsB[i][0]][coordsB[i][1]] = val;
    }
  };

  let bestMat = null;
  let bestScore = Infinity;

  for (let m = 0; m < 8; m++) {
    const cand = grid.map((row, r) => {
      const copy = Uint8Array.from(row);
      for (let c = 0; c < size; c++) {
        if (!reserved[r][c] && maskFns[m](r, c)) copy[c] ^= 1;
      }
      return copy;
    });
    applyFormat(cand, m);

    // Simple penalty score (adjacent runs + balance)
    let score = 0;
    let darkCount = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 0; c < size; c++) {
        darkCount += cand[r][c];
        if (c > 0) {
          if (cand[r][c] === cand[r][c - 1]) {
            run++;
            if (run === 5) score += 3;
            else if (run > 5) score += 1;
          } else {
            run = 1;
          }
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (cand[r][c] === cand[r - 1][c]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else {
          run = 1;
        }
      }
    }
    score += Math.abs(Math.round((darkCount * 100) / (size * size)) - 50) * 2;
    if (score < bestScore) {
      bestScore = score;
      bestMat = cand;
    }
  }

  return bestMat;
}

function generateQrSvg(text, options = {}) {
  const mat = encodeQrMatrix(text);
  const quiet = options.quiet !== undefined ? options.quiet : 3;
  const fg = options.fg || '#060B10';
  const bg = options.bg || '#E6F6FF';
  const size = mat.length;
  const total = size + quiet * 2;

  const rects = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (mat[r][c]) {
        rects.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${rects.join('')}" fill="${fg}"/></svg>`;
}

module.exports = { encodeQrMatrix, generateQrSvg };
