// Leitor de Código de Barras pela Câmera (Android, iOS Safari, Firefox & Desktop)
// Motor duplo 100% offline: BarcodeDetector nativo + decodificador JS (EAN-13, EAN-8, CODE-128)

import { esc, icon, openModal, toast } from './utils.js';

// ===== TABELAS PARA DECODIFICAÇÃO 1D =====
const EAN_L_PAT = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const EAN_G_PAT = ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
const EAN_R_PAT = ['1110010','1100110','1101100','1000010','1011100','1001110','1010000','1000100','1001000','1110100'];
const EAN13_PARITY = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];

function patternToRuns(pat) {
  const runs = [];
  let cur = pat[0], len = 1;
  for (let i = 1; i < pat.length; i++) {
    if (pat[i] === cur) len++;
    else { runs.push(len); cur = pat[i]; len = 1; }
  }
  runs.push(len);
  return runs;
}

const L_RUNS = EAN_L_PAT.map(patternToRuns);
const G_RUNS = EAN_G_PAT.map(patternToRuns);
const R_RUNS = EAN_R_PAT.map(patternToRuns);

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
const CODE128_RUNS = CODE128_PATTERNS.slice(0, 106).map(patternToRuns);
const CODE128_STOP_RUNS = patternToRuns(CODE128_PATTERNS[106]);

function ean13CheckValid(code) {
  if (!/^\d{13}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(code[i]) * (i % 2 === 0 ? 1 : 3);
  return ((10 - (sum % 10)) % 10) === Number(code[12]);
}

function ean8CheckValid(code) {
  if (!/^\d{8}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(code[i]) * (i % 2 === 0 ? 3 : 1);
  return ((10 - (sum % 10)) % 10) === Number(code[7]);
}

function matchPattern(runs, start, table, totalModules, maxAvgErr = 0.25, maxSingleErr = 0.72) {
  const len = table[0].length;
  let total = 0;
  for (let i = 0; i < len; i++) total += runs[start + i];
  if (total <= 0) return null;
  const unit = total / totalModules;

  let bestIdx = -1;
  let bestErr = maxAvgErr;

  for (let k = 0; k < table.length; k++) {
    const pat = table[k];
    let err = 0;
    let ok = true;
    for (let i = 0; i < len; i++) {
      const d = Math.abs(runs[start + i] / unit - pat[i]);
      if (d > maxSingleErr) { ok = false; break; }
      err += d;
    }
    if (!ok) continue;
    const avg = err / len;
    if (avg < bestErr) { bestErr = avg; bestIdx = k; }
  }
  return bestIdx === -1 ? null : { index: bestIdx, error: bestErr };
}

function isEanGuard3(runs, idx) {
  const a = runs[idx], b = runs[idx + 1], c = runs[idx + 2];
  if (!a || !b || !c) return false;
  const unit = (a + b + c) / 3;
  return Math.abs(a / unit - 1) < 0.55 && Math.abs(b / unit - 1) < 0.55 && Math.abs(c / unit - 1) < 0.55;
}

function decodeEan13FromRuns(runs, isBarAt) {
  // EAN-13 tem 59 runs (3 guarda esq + 24 esq + 5 guarda centro + 24 dir + 3 guarda dir)
  for (let start = 0; start <= runs.length - 59; start++) {
    if (!isBarAt(start)) continue;
    if (!isEanGuard3(runs, start)) continue;
    if (!isEanGuard3(runs, start + 56)) continue;

    // Valida guarda central (5 runs: espaço-barra-espaço-barra-espaço)
    const cSum = runs[start + 27] + runs[start + 28] + runs[start + 29] + runs[start + 30] + runs[start + 31];
    const cUnit = cSum / 5;
    let centerOk = true;
    for (let i = 0; i < 5; i++) {
      if (Math.abs(runs[start + 27 + i] / cUnit - 1) > 0.65) { centerOk = false; break; }
    }
    if (!centerOk) continue;

    let parity = '';
    const leftDigits = [];
    let ok = true;
    for (let d = 0; d < 6; d++) {
      const off = start + 3 + d * 4;
      const mL = matchPattern(runs, off, L_RUNS, 7, 0.28, 0.78);
      const mG = matchPattern(runs, off, G_RUNS, 7, 0.28, 0.78);
      if (!mL && !mG) { ok = false; break; }
      if (mL && (!mG || mL.error <= mG.error)) {
        parity += 'L'; leftDigits.push(mL.index);
      } else {
        parity += 'G'; leftDigits.push(mG.index);
      }
    }
    if (!ok) continue;

    const firstDigit = EAN13_PARITY.indexOf(parity);
    if (firstDigit === -1) continue;

    const rightDigits = [];
    for (let d = 0; d < 6; d++) {
      const off = start + 32 + d * 4;
      const mR = matchPattern(runs, off, R_RUNS, 7, 0.28, 0.78);
      if (!mR) { ok = false; break; }
      rightDigits.push(mR.index);
    }
    if (!ok) continue;

    const code = String(firstDigit) + leftDigits.join('') + rightDigits.join('');
    if (ean13CheckValid(code)) return { format: 'ean_13', value: code };
  }
  return null;
}

function decodeEan8FromRuns(runs, isBarAt) {
  // EAN-8 tem 43 runs (3 + 16 + 5 + 16 + 3)
  for (let start = 0; start <= runs.length - 43; start++) {
    if (!isBarAt(start)) continue;
    if (!isEanGuard3(runs, start) || !isEanGuard3(runs, start + 40)) continue;
    const left = [];
    let ok = true;
    for (let d = 0; d < 4; d++) {
      const m = matchPattern(runs, start + 3 + d * 4, L_RUNS, 7, 0.26, 0.75);
      if (!m) { ok = false; break; }
      left.push(m.index);
    }
    if (!ok) continue;
    const right = [];
    for (let d = 0; d < 4; d++) {
      const m = matchPattern(runs, start + 24 + d * 4, R_RUNS, 7, 0.26, 0.75);
      if (!m) { ok = false; break; }
      right.push(m.index);
    }
    if (!ok) continue;
    const code = left.join('') + right.join('');
    if (ean8CheckValid(code)) return { format: 'ean_8', value: code };
  }
  return null;
}

function decodeCode128FromRuns(runs, isBarAt) {
  for (let start = 0; start <= runs.length - 19; start++) {
    if (!isBarAt(start)) continue;
    const sMatch = matchPattern(runs, start, CODE128_RUNS, 11, 0.22, 0.65);
    if (!sMatch || (sMatch.index !== 103 && sMatch.index !== 104 && sMatch.index !== 105)) continue;

    let set = sMatch.index === 103 ? 'A' : sMatch.index === 104 ? 'B' : 'C';
    const symbols = [sMatch.index];
    let pos = start + 6;
    let foundStop = false;

    while (pos + 6 <= runs.length) {
      if (pos + 7 <= runs.length) {
        const stopTotal = runs[pos] + runs[pos+1] + runs[pos+2] + runs[pos+3] + runs[pos+4] + runs[pos+5] + runs[pos+6];
        const unit = stopTotal / 13;
        let stopErr = 0;
        let stopOk = true;
        for (let i = 0; i < 7; i++) {
          const d = Math.abs(runs[pos + i] / unit - CODE128_STOP_RUNS[i]);
          if (d > 0.7) { stopOk = false; break; }
          stopErr += d;
        }
        if (stopOk && stopErr / 7 < 0.28) { foundStop = true; break; }
      }
      const m = matchPattern(runs, pos, CODE128_RUNS, 11, 0.26, 0.72);
      if (!m) break;
      symbols.push(m.index);
      pos += 6;
      if (symbols.length > 60) break;
    }

    if (!foundStop || symbols.length < 3) continue;
    const check = symbols[symbols.length - 1];
    const dataSyms = symbols.slice(1, -1);
    let sum = symbols[0];
    for (let i = 0; i < dataSyms.length; i++) sum += dataSyms[i] * (i + 1);
    if (sum % 103 !== check) continue;

    let out = '';
    for (const sym of dataSyms) {
      if (sym === 99) { set = 'C'; continue; }
      if (sym === 100) { set = 'B'; continue; }
      if (sym === 101) { set = 'A'; continue; }
      if (sym >= 96) continue;
      if (set === 'C') out += String(sym).padStart(2, '0');
      else if (set === 'B') out += String.fromCharCode(sym + 32);
      else out += sym < 64 ? String.fromCharCode(sym + 32) : String.fromCharCode(sym - 64);
    }
    if (out.length >= 2) return { format: 'code_128', value: out };
  }
  return null;
}

function scanRowToRuns(gray, width, rowOffset, winSize = 25, bias = 8) {
  // Integral 1D para threshold adaptativo super rápido
  const prefix = new Int32Array(width + 1);
  for (let x = 0; x < width; x++) prefix[x + 1] = prefix[x] + gray[rowOffset + x];

  const half = winSize >> 1;
  const runs = [];
  let firstIsBar = false;
  let curIsBar = false;
  let curLen = 0;

  for (let x = 0; x < width; x++) {
    const l = Math.max(0, x - half);
    const r = Math.min(width - 1, x + half);
    const mean = (prefix[r + 1] - prefix[l]) / (r - l + 1);
    const isBar = gray[rowOffset + x] < (mean - bias);
    if (x === 0) {
      firstIsBar = isBar;
      curIsBar = isBar;
      curLen = 1;
    } else if (isBar === curIsBar) {
      curLen++;
    } else {
      runs.push(curLen);
      curIsBar = isBar;
      curLen = 1;
    }
  }
  runs.push(curLen);
  return { runs, firstIsBar };
}

function tryDecodeRuns(runs, firstIsBar) {
  const isBar = idx => (idx % 2 === 0 ? firstIsBar : !firstIsBar);
  return decodeEan13FromRuns(runs, isBar)
    || decodeEan8FromRuns(runs, isBar)
    || decodeCode128FromRuns(runs, isBar);
}

/**
 * Decodifica código de barras 1D (EAN-13, EAN-8, CODE-128) a partir de um ImageData RGBA.
 */
export function decodeImageDataBarcode(imageData, { fullHeight = false } = {}) {
  const { data, width, height } = imageData;
  if (!width || !height) return null;

  const yStart = fullHeight ? Math.floor(height * 0.08) : Math.floor(height * 0.25);
  const yEnd = fullHeight ? Math.floor(height * 0.92) : Math.floor(height * 0.75);
  const steps = fullHeight ? 28 : 13;
  const yStep = Math.max(1, Math.floor((yEnd - yStart) / steps));

  const gray = new Uint8Array(width * height);
  for (let y = yStart; y <= yEnd; y += yStep) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const i = (rowOff + x) * 4;
      gray[rowOff + x] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    }
    for (const [win, bias] of [[Math.max(17, Math.floor(width / 18)), 7], [Math.max(31, Math.floor(width / 8)), 10]]) {
      const { runs, firstIsBar } = scanRowToRuns(gray, width, rowOff, win, bias);
      if (runs.length < 19) continue;
      // Normal: esquerda -> direita
      let hit = tryDecodeRuns(runs, firstIsBar);
      if (hit) return hit;
      // Invertido (código de cabeça para baixo)
      const revRuns = runs.slice().reverse();
      const lastIsBar = (runs.length - 1) % 2 === 0 ? firstIsBar : !firstIsBar;
      hit = tryDecodeRuns(revRuns, lastIsBar);
      if (hit) return hit;
    }
  }
  return null;
}

// ===== ÁUDIO (BEEP DE CAIXA) & VIBRAÇÃO =====
let audioCtx = null;
function playBeep(ok = true) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = ok ? 'sine' : 'triangle';
    osc.frequency.value = ok ? 1040 : 320;
    gain.gain.setValueAtTime(0.14, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + (ok ? 0.11 : 0.18));
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + (ok ? 0.12 : 0.19));
  } catch {}
}

function vibrate(ms = 70) {
  try { navigator.vibrate && navigator.vibrate(ms); } catch {}
}

async function decodeImageFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
    });

    if ('BarcodeDetector' in window) {
      try {
        const detector = new window.BarcodeDetector({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code']
        });
        const found = await detector.detect(img);
        if (found && found.length) {
          return { format: found[0].format, value: found[0].rawValue };
        }
      } catch {}
    }

    const canvas = document.createElement('canvas');
    const maxW = 1280;
    const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return decodeImageDataBarcode(imageData, { fullHeight: true });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Abre o modal do leitor de código de barras pela câmera.
 * @param {Object} opts
 * @param {string} opts.title - Título do modal
 * @param {boolean} opts.continuous - Se true, mantém câmera aberta para bipar vários itens
 * @param {function} opts.onScan - Callback (code, helpers) => string | void (pode retornar texto de feedback)
 */
export function openCameraScanner({
  title = 'Leitor pela Câmera',
  continuous = false,
  allowContinuousToggle = true,
  onScan
}) {
  let stream = null;
  let rafId = 0;
  let stopped = false;
  let torchOn = false;
  let soundOn = localStorage.getItem('velopdv_scan_sound') !== '0';
  let isContinuous = continuous;
  let devices = [];
  let deviceIdx = -1;
  let facingMode = 'environment';
  let lastCode = '';
  let lastTime = 0;
  let candidateCode = '';
  let candidateCount = 0;
  let useNative = 'BarcodeDetector' in window;
  let detector = null;
  let isDetecting = false;
  let scanCount = 0;

  if (useNative) {
    try {
      detector = new window.BarcodeDetector({
        formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code']
      });
    } catch {
      useNative = false;
    }
  }

  const isSecure = window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const hasMediaDevices = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  const canvas = document.createElement('canvas');
  const ctx2d = canvas.getContext('2d', { willReadFrequently: true });

  openModal({
    title: `${icon('camera', 18)} ${esc(title)}`,
    size: 'md',
    bodyHtml: `
      <div class="scanner-wrap">
        <div class="scanner-stage" id="sc-stage">
          <video id="sc-video" playsinline muted autoplay></video>
          <div class="scanner-overlay">
            <div class="scanner-reticle" id="sc-reticle">
              <span class="c-tl"></span><span class="c-tr"></span><span class="c-bl"></span><span class="c-br"></span>
              <div class="scanner-laser"></div>
            </div>
            <div class="scanner-hint" id="sc-hint">Aponte a câmera para o código de barras</div>
          </div>
          <div class="scanner-flash" id="sc-flash"></div>
        </div>

        <div id="sc-error-box" style="display:none" class="scanner-alert"></div>

        <div class="scanner-last" id="sc-last" style="display:none">
          <span class="badge badge-success">${icon('check', 13)} Lido</span>
          <strong class="mono" id="sc-last-code"></strong>
          <span id="sc-last-label" class="text-muted" style="font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span>
        </div>

        <div class="scanner-controls">
          <button type="button" class="btn btn-outline btn-sm" id="sc-btn-switch" title="Trocar câmera">${icon('refresh', 14)} Câmera</button>
          <button type="button" class="btn btn-outline btn-sm" id="sc-btn-torch" style="display:none" title="Lanterna">${icon('flash', 14)} Luz</button>
          <button type="button" class="btn ${soundOn ? 'btn-primary' : 'btn-outline'} btn-sm" id="sc-btn-sound" title="Som ao bipar">${icon('volume', 14)} Som</button>
          ${allowContinuousToggle ? `<label class="checkbox-label" style="margin-left:auto"><input type="checkbox" id="sc-chk-cont" ${isContinuous ? 'checked' : ''} /> Contínuo</label>` : ''}
        </div>

        <div class="scanner-footer-bar">
          <span class="text-muted" style="font-size:11.5px">Motor: <strong>${useNative ? 'BarcodeDetector Nativo' : 'Decodificador JS Offline'}</strong> • EAN-13 / EAN-8 / CODE-128</span>
          <label class="btn btn-outline btn-sm" style="cursor:pointer;margin:0">
            ${icon('camera', 14)} Tirar foto
            <input type="file" id="sc-photo-input" accept="image/*" capture="environment" style="display:none" />
          </label>
        </div>
      </div>
    `,
    footerHtml: `<button type="button" class="btn btn-outline" data-modal-close>Fechar</button>`,
    onClose: () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      stopStream();
    },
    onMount: async (el, close) => {
      const video = el.querySelector('#sc-video');
      const errorBox = el.querySelector('#sc-error-box');
      const stage = el.querySelector('#sc-stage');
      const hint = el.querySelector('#sc-hint');
      const flash = el.querySelector('#sc-flash');
      const lastBox = el.querySelector('#sc-last');
      const lastCodeEl = el.querySelector('#sc-last-code');
      const lastLabelEl = el.querySelector('#sc-last-label');
      const btnTorch = el.querySelector('#sc-btn-torch');
      const btnSwitch = el.querySelector('#sc-btn-switch');
      const btnSound = el.querySelector('#sc-btn-sound');
      const chkCont = el.querySelector('#sc-chk-cont');
      const photoInp = el.querySelector('#sc-photo-input');

      if (chkCont) {
        chkCont.onchange = () => { isContinuous = chkCont.checked; };
      }

      btnSound.onclick = () => {
        soundOn = !soundOn;
        localStorage.setItem('velopdv_scan_sound', soundOn ? '1' : '0');
        btnSound.classList.toggle('btn-primary', soundOn);
        btnSound.classList.toggle('btn-outline', !soundOn);
      };

      const showError = (html) => {
        errorBox.innerHTML = html;
        errorBox.style.display = 'block';
        stage.style.display = 'none';
        btnSwitch.disabled = true;
        btnTorch.style.display = 'none';
      };

      const handleDecoded = (rawCode, fromPhoto = false) => {
        const code = String(rawCode || '').trim();
        if (!code) return;
        const now = Date.now();
        if (!fromPhoto && code === lastCode && now - lastTime < 1600) return;

        lastCode = code;
        lastTime = now;
        scanCount++;

        if (soundOn) playBeep(true);
        vibrate(70);

        flash.classList.remove('active');
        void flash.offsetWidth;
        flash.classList.add('active');

        const feedback = onScan ? onScan(code, { count: scanCount, close }) : '';
        lastCodeEl.textContent = code;
        lastLabelEl.textContent = typeof feedback === 'string' && feedback ? `— ${feedback}` : '';
        lastBox.style.display = 'flex';
        hint.textContent = `Código lido: ${code}`;

        if (!isContinuous) {
          setTimeout(() => close(), 180);
        }
      };

      photoInp.onchange = async () => {
        const file = photoInp.files[0];
        if (!file) return;
        try {
          toast('Analisando foto...', 'info', 1400);
          const hit = await decodeImageFile(file);
          if (hit && hit.value) {
            handleDecoded(hit.value, true);
          } else {
            if (soundOn) playBeep(false);
            toast('Não encontrei código de barras nítido na foto. Tente aproximar mais.', 'warning');
          }
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          photoInp.value = '';
        }
      };

      if (!hasMediaDevices || !isSecure) {
        const httpsUrl = `https://${location.hostname}:3443`;
        showError(`
          <strong>Câmera ao vivo indisponível neste endereço.</strong>
          <div style="margin-top:6px">
            ${!isSecure
              ? `Celulares exigem conexão <strong>HTTPS</strong> para liberar a câmera pela rede Wi-Fi.<br/>
                 Tente abrir: <a href="${esc(httpsUrl)}" class="mono fw-700">${esc(httpsUrl)}</a> (aceite o certificado local na primeira vez) — ou use o botão <strong>"Tirar foto"</strong> abaixo!`
              : 'Seu navegador não suporta acesso direto à câmera. Use o botão <strong>"Tirar foto"</strong> abaixo.'}
          </div>
        `);
        return;
      }

      const startCamera = async () => {
        stopStream();
        torchOn = false;
        btnTorch.classList.remove('btn-warning');

        const constraints = {
          audio: false,
          video: deviceIdx >= 0 && devices[deviceIdx]
            ? { deviceId: { exact: devices[deviceIdx].deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } }
        };

        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          video.srcObject = stream;
          await video.play();
          stage.style.display = 'block';
          errorBox.style.display = 'none';

          // Atualiza lista de câmeras após permissão concedida
          try {
            const all = await navigator.mediaDevices.enumerateDevices();
            devices = all.filter(d => d.kind === 'videoinput');
            btnSwitch.style.display = devices.length > 1 ? 'inline-flex' : 'none';
          } catch {}

          // Verifica suporte à lanterna (torch)
          const track = stream.getVideoTracks()[0];
          const caps = track && track.getCapabilities ? track.getCapabilities() : {};
          if (caps && caps.torch) {
            btnTorch.style.display = 'inline-flex';
            btnTorch.onclick = async () => {
              try {
                torchOn = !torchOn;
                await track.applyConstraints({ advanced: [{ torch: torchOn }] });
                btnTorch.classList.toggle('btn-warning', torchOn);
                btnTorch.classList.toggle('btn-outline', !torchOn);
              } catch {
                toast('Lanterna não suportada nesta câmera.', 'warning');
              }
            };
          } else {
            btnTorch.style.display = 'none';
          }

          loop();
        } catch (err) {
          let msg = err.message || 'Erro ao acessar a câmera.';
          if (err.name === 'NotAllowedError') msg = 'Permissão de câmera negada. Libere o acesso à câmera nas configurações do navegador.';
          if (err.name === 'NotFoundError') msg = 'Nenhuma câmera encontrada neste dispositivo.';
          showError(`<strong>Não foi possível abrir a câmera:</strong><div style="margin-top:4px">${esc(msg)}</div><div style="margin-top:6px">Você ainda pode usar o botão <strong>"Tirar foto"</strong> abaixo.</div>`);
        }
      };

      btnSwitch.onclick = () => {
        if (devices.length > 1) {
          deviceIdx = (deviceIdx + 1) % devices.length;
        } else {
          facingMode = facingMode === 'environment' ? 'user' : 'environment';
        }
        startCamera();
      };

      let lastScanFrame = 0;
      const loop = () => {
        if (stopped) return;
        rafId = requestAnimationFrame(loop);

        const now = performance.now();
        if (now - lastScanFrame < 110 || isDetecting) return;
        if (!video.videoWidth || !video.videoHeight) return;
        lastScanFrame = now;

        const vw = video.videoWidth;
        const vh = video.videoHeight;
        // Recorta faixa central para decodificação rápida e precisa
        const cropW = Math.min(vw, 960);
        const cropH = Math.round(vh * 0.48);
        const sx = Math.floor((vw - cropW) / 2);
        const sy = Math.floor((vh - cropH) / 2);

        isDetecting = true;
        const run = async () => {
          try {
            if (useNative && detector) {
              const found = await detector.detect(video);
              if (found && found.length && found[0].rawValue) {
                handleDecoded(found[0].rawValue);
                return;
              }
            }
            // Fallback JS (sempre usado no iOS/Firefox e como reforço no desktop)
            const tw = Math.min(cropW, 800);
            const th = Math.round(cropH * (tw / cropW));
            if (canvas.width !== tw || canvas.height !== th) {
              canvas.width = tw;
              canvas.height = th;
            }
            ctx2d.drawImage(video, sx, sy, cropW, cropH, 0, 0, tw, th);
            const imageData = ctx2d.getImageData(0, 0, tw, th);
            const hit = decodeImageDataBarcode(imageData);
            if (hit && hit.value) {
              if (hit.value === candidateCode) {
                candidateCount++;
              } else {
                candidateCode = hit.value;
                candidateCount = 1;
              }
              if (candidateCount >= 2 || useNative) {
                candidateCode = '';
                candidateCount = 0;
                handleDecoded(hit.value);
              }
            } else {
              candidateCount = 0;
            }
          } catch {} finally {
            isDetecting = false;
          }
        };
        run();
      };

      await startCamera();
    }
  });

  function stopStream() {
    if (stream) {
      stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
      stream = null;
    }
  }
}
