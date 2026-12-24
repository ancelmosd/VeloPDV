// Gerador vetorial SVG 100% offline de códigos de barras EAN-13, EAN-8 e CODE-128

const EAN_L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const EAN_G = ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
const EAN_R = ['1110010','1100110','1101100','1000010','1011100','1001110','1010000','1000100','1001000','1110100'];
const EAN13_PARITY = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];

// Tabela oficial CODE-128 (valores 0..106)
const CODE128_PATTERNS = [
  '11011001100','11001101100','11001100110','10010011000','10010001100','10001001100','10011001000','10011000100','10001100100','11001001000',
  '11001000100','11000100100','10110011100','10011011100','10011001110','10111001100','10011101100','10011100110','11001110010','11001011100',
  '11001001110','11011100100','11001110100','11101101110','11101001100','11100101100','11100100110','11101100100','11100110100','11100110010',
  '11011011000','11011000110','11000110110','10100011000','10001011000','10001000110','10110001000','10001101000','10001100010','11010001000',
  '11000101000','11000100010','10110111000','10110001110','10001101110','10111011000','10111000110','10001110110','11101110110','11010001110',
  '11000101110','11011101000','11011100010','11011101110','11101011000','11101000110','11100010110','11101101000','11101100010','11100011010',
  '11101111010','11001000010','11110001010','10100110000','10100001100','10010110000','10010000110','10000101100','10000100110','10110010000',
  '10110000100','10011010000','10011000010','10000110100','10000110010','11000010010','11001010000','11110111010','11000010100','10001111010',
  '10100111100','10010111100','10010011110','10111100100','10011110100','10011110010','11110100100','11110010100','11110010010','11011011110',
  '11011110110','11110110110','10101111000','10100011110','10001011110','10111101000','10111100010','11110101000','11110100010','10111011110',
  '10111101110','11101011110','11110101110','11010000100','11010010000','11010011100','1100011101011'
];

export function calcEan13Check(digits12) {
  const s = String(digits12).replace(/\D/g, '').padStart(12, '0').slice(0, 12);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(s[i]) * (i % 2 === 0 ? 1 : 3);
  return String((10 - (sum % 10)) % 10);
}

export function isValidEan13(code) {
  const s = String(code || '').trim();
  if (!/^\d{13}$/.test(s)) return false;
  return calcEan13Check(s.slice(0, 12)) === s[12];
}

function calcEan8Check(digits7) {
  const s = String(digits7).replace(/\D/g, '').padStart(7, '0').slice(0, 7);
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(s[i]) * (i % 2 === 0 ? 3 : 1);
  return String((10 - (sum % 10)) % 10);
}

function bitsToRects(bits, quietZone, barHeight, tallIndices = null) {
  let rects = '';
  let i = 0;
  while (i < bits.length) {
    if (bits[i] === '1') {
      const start = i;
      while (i < bits.length && bits[i] === '1') i++;
      const w = i - start;
      const h = (tallIndices && tallIndices(start)) ? barHeight + 5 : barHeight;
      rects += `<rect x="${quietZone + start}" y="0" width="${w}" height="${h}" fill="#000"/>`;
    } else {
      i++;
    }
  }
  return rects;
}

export function renderEan13Svg(rawCode, { height = 38, showText = true, fontSize = 11 } = {}) {
  let s = String(rawCode || '').replace(/\D/g, '');
  if (s.length === 12) s += calcEan13Check(s);
  if (s.length !== 13) return renderCode128Svg(rawCode || '0000', { height, showText, fontSize });

  const first = Number(s[0]);
  const parity = EAN13_PARITY[first];
  let bits = '101'; // left guard
  for (let i = 1; i <= 6; i++) {
    const d = Number(s[i]);
    bits += parity[i - 1] === 'L' ? EAN_L[d] : EAN_G[d];
  }
  bits += '01010'; // center guard
  for (let i = 7; i <= 12; i++) {
    bits += EAN_R[Number(s[i])];
  }
  bits += '101'; // right guard

  const qz = 9;
  const totalW = bits.length + qz * 2;
  const totalH = showText ? height + fontSize + 2 : height;
  const isGuard = idx => idx < 3 || (idx >= 45 && idx < 50) || idx >= 92;
  const rects = bitsToRects(bits, qz, height, showText ? isGuard : null);

  let textSvg = '';
  if (showText) {
    const ty = height + fontSize - 1;
    textSvg = `
      <text x="4" y="${ty}" font-family="ui-monospace, monospace" font-size="${fontSize}" text-anchor="middle" fill="#000" font-weight="600">${s[0]}</text>
      <text x="${qz + 24}" y="${ty}" font-family="ui-monospace, monospace" font-size="${fontSize}" text-anchor="middle" fill="#000" font-weight="600" letter-spacing="0.8">${s.slice(1, 7)}</text>
      <text x="${qz + 71}" y="${ty}" font-family="ui-monospace, monospace" font-size="${fontSize}" text-anchor="middle" fill="#000" font-weight="600" letter-spacing="0.8">${s.slice(7, 13)}</text>
    `;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" preserveAspectRatio="xMidYMid meet">${rects}${textSvg}</svg>`;
}

export function renderEan8Svg(rawCode, { height = 38, showText = true, fontSize = 11 } = {}) {
  let s = String(rawCode || '').replace(/\D/g, '');
  if (s.length === 7) s += calcEan8Check(s);
  if (s.length !== 8) return renderCode128Svg(rawCode || '0000', { height, showText, fontSize });
  let bits = '101';
  for (let i = 0; i < 4; i++) bits += EAN_L[Number(s[i])];
  bits += '01010';
  for (let i = 4; i < 8; i++) bits += EAN_R[Number(s[i])];
  bits += '101';
  const qz = 7;
  const totalW = bits.length + qz * 2;
  const totalH = showText ? height + fontSize + 2 : height;
  const isGuard = idx => idx < 3 || (idx >= 31 && idx < 36) || idx >= 64;
  const rects = bitsToRects(bits, qz, height, showText ? isGuard : null);
  let textSvg = '';
  if (showText) {
    const ty = height + fontSize - 1;
    textSvg = `
      <text x="${qz + 17}" y="${ty}" font-family="ui-monospace, monospace" font-size="${fontSize}" text-anchor="middle" fill="#000" font-weight="600">${s.slice(0, 4)}</text>
      <text x="${qz + 50}" y="${ty}" font-family="ui-monospace, monospace" font-size="${fontSize}" text-anchor="middle" fill="#000" font-weight="600">${s.slice(4, 8)}</text>
    `;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" preserveAspectRatio="xMidYMid meet">${rects}${textSvg}</svg>`;
}

export function renderCode128Svg(rawCode, { height = 38, showText = true, fontSize = 10.5 } = {}) {
  const str = String(rawCode || '0').replace(/[^\x20-\x7E]/g, '') || '0';
  const codes = [104]; // Start Code B
  let checksum = 104;
  for (let i = 0; i < str.length; i++) {
    const val = str.charCodeAt(i) - 32;
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop

  const bits = codes.map(c => CODE128_PATTERNS[c]).join('');
  const qz = 8;
  const totalW = bits.length + qz * 2;
  const totalH = showText ? height + fontSize + 2 : height;
  const rects = bitsToRects(bits, qz, height);
  const esc = str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const textSvg = showText
    ? `<text x="${totalW / 2}" y="${height + fontSize - 1}" font-family="ui-monospace, monospace" font-size="${fontSize}" text-anchor="middle" fill="#000" font-weight="600" letter-spacing="0.6">${esc}</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" preserveAspectRatio="xMidYMid meet">${rects}${textSvg}</svg>`;
}

export function renderBarcodeSvg(code, type = 'AUTO', opts = {}) {
  const s = String(code || '').trim();
  if (type === 'EAN13' || (type === 'AUTO' && isValidEan13(s))) {
    return renderEan13Svg(s, opts);
  }
  if (type === 'EAN8' || (type === 'AUTO' && /^\d{8}$/.test(s))) {
    return renderEan8Svg(s, opts);
  }
  return renderCode128Svg(s || '000000', opts);
}
