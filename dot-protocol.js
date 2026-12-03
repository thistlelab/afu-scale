// TIMEMORE v1.0.3. All multibyte fields, including the MODBUS checksum, are big-endian.
export const READ = 2, WRITE = 3;
export const CMD = { weight: 1, battery: 5, unit: 6, active: 8, tare: 13 };

export function crc16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xa001 : 0);
  }
  return crc;
}

export function buildFrame(op, cmd, payload = []) {
  const frame = new Uint8Array(8 + payload.length);
  frame.set([0xa5, 0x5a, op, cmd, payload.length >> 8, payload.length & 255]);
  frame.set(payload, 6);
  new DataView(frame.buffer).setUint16(frame.length - 2, crc16(frame.subarray(0, -2)));
  return frame;
}

function decode(frame) {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.length);
  const [op, cmd] = frame.subarray(2);
  const size = frame.length - 8;
  const tail = view.getUint16(frame.length - 2);
  if (tail && tail !== crc16(frame.subarray(0, -2))) return { type: 'invalid', reason: 'CRC' };
  if (op === 1 && cmd === CMD.weight && size === 9) {
    return { type: 'weight', raw: view.getInt32(6), overload: frame[14] !== 0 };
  }
  if (op === 1 || op === READ) {
    if (cmd === CMD.battery && size === 2 && frame[7] <= 100)
      return { type: 'battery', bars: frame[6], percent: frame[7] };
    if (cmd === CMD.unit && size === 1 && frame[6] <= 1)
      return { type: 'unit', unit: frame[6] ? 'oz' : 'g' };
  }
  if (op === WRITE && size === 1) return { type: 'ack', cmd, ok: frame[6] === 1 };
  return { type: 'other', op, cmd };
}

// One GATT notification can contain multiple frames or only part of a frame.
export function parseFrames(bytes) {
  const frames = [];
  let i = 0;
  while (i < bytes.length) {
    if (bytes[i] !== 0xa5 || (i + 1 < bytes.length && bytes[i+1] !== 0x5a)) { i++; continue; }
    if (i + 6 > bytes.length) break;
    let size = bytes[i+4] * 256 + bytes[i+5];
    // Some DOT weight notifications have length 0000 but still carry all nine bytes.
    if (size === 0 && bytes[i+2] === 1 && bytes[i+3] === CMD.weight) size = 9;
    if (size > 64) { i++; continue; }
    const end = i + 8 + size;
    if (end > bytes.length) break;
    const frame = bytes.subarray(i, end);
    frames.push({ frame, event: decode(frame) });
    i = end;
  }
  return { frames, rest: bytes.slice(i) };
}

export function toGrams(raw, unit) {
  if (unit === 'g') return raw / 10;
  if (unit === 'oz') return raw * 28.349523125 / 100;
  return null;
}

export const GAP_MS = 500; // Expected period is 100 ms. Silence breaks the stability window.
export function sampleWindow(previous, at, grams) {
  const start = at - 1500;
  const samples = at - (previous.at(-1)?.at ?? -Infinity) > GAP_MS ? [] : previous.slice();
  // Retain the single observation at/before the window boundary.
  while (samples.length >= 2 && samples[1].at <= start) samples.shift();
  samples.push({ at, grams });
  const values = samples.map(s => s.grams);
  const spread = Math.max(...values) - Math.min(...values);
  const stable = samples[0].at <= start && spread <= 0.5 + 1e-9;
  return { samples, stable };
}
