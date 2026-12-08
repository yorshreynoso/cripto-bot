// Indicadores técnicos. Cada función regresa un arreglo del mismo tamaño
// que la entrada; las posiciones sin datos suficientes valen NaN.
// Todos usan SOLO datos del pasado y del presente (sin ver el futuro).

function sma(valores, periodo) {
  const out = new Array(valores.length).fill(NaN);
  let suma = 0;
  for (let i = 0; i < valores.length; i++) {
    suma += valores[i];
    if (i >= periodo) suma -= valores[i - periodo];
    if (i >= periodo - 1) out[i] = suma / periodo;
  }
  return out;
}

function ema(valores, periodo) {
  const out = new Array(valores.length).fill(NaN);
  if (valores.length < periodo) return out;
  const k = 2 / (periodo + 1);
  let prev = valores.slice(0, periodo).reduce((a, b) => a + b, 0) / periodo;
  out[periodo - 1] = prev;
  for (let i = periodo; i < valores.length; i++) {
    prev = valores[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

// RSI de Wilder (0 a 100). <30 sobreventa, >70 sobrecompra.
function rsi(cierres, periodo = 14) {
  const out = new Array(cierres.length).fill(NaN);
  if (cierres.length <= periodo) return out;
  let ganancia = 0, perdida = 0;
  for (let i = 1; i <= periodo; i++) {
    const d = cierres[i] - cierres[i - 1];
    if (d >= 0) ganancia += d; else perdida -= d;
  }
  ganancia /= periodo; perdida /= periodo;
  const calc = () => (perdida === 0 ? 100 : 100 - 100 / (1 + ganancia / perdida));
  out[periodo] = calc();
  for (let i = periodo + 1; i < cierres.length; i++) {
    const d = cierres[i] - cierres[i - 1];
    ganancia = (ganancia * (periodo - 1) + Math.max(d, 0)) / periodo;
    perdida = (perdida * (periodo - 1) + Math.max(-d, 0)) / periodo;
    out[i] = calc();
  }
  return out;
}

// ATR (Average True Range) de Wilder: cuánto se mueve el precio por vela, en promedio.
function atr(velas, periodo = 14) {
  const n = velas.length;
  const out = new Array(n).fill(NaN);
  if (n <= periodo) return out;
  const tr = velas.map((v, i) => {
    if (i === 0) return v.high - v.low;
    const cPrev = velas[i - 1].close;
    return Math.max(v.high - v.low, Math.abs(v.high - cPrev), Math.abs(v.low - cPrev));
  });
  let prev = tr.slice(1, periodo + 1).reduce((a, b) => a + b, 0) / periodo;
  out[periodo] = prev;
  for (let i = periodo + 1; i < n; i++) {
    prev = (prev * (periodo - 1) + tr[i]) / periodo;
    out[i] = prev;
  }
  return out;
}

// EMA que tolera NaN al inicio (empieza a calcular desde el primer valor válido).
function emaDesdeValido(valores, periodo) {
  const ini = valores.findIndex((x) => !Number.isNaN(x));
  const out = new Array(valores.length).fill(NaN);
  if (ini < 0) return out;
  const parcial = ema(valores.slice(ini), periodo);
  for (let i = 0; i < parcial.length; i++) out[ini + i] = parcial[i];
  return out;
}

// MACD: diferencia entre EMA rápida y EMA lenta, y su "línea de señal" (EMA del MACD).
// MACD > señal = el impulso alcista está ganando fuerza.
function macd(cierres, rapida = 12, lenta = 26, senal = 9) {
  const eR = ema(cierres, rapida);
  const eL = ema(cierres, lenta);
  const linea = cierres.map((_, i) => eR[i] - eL[i]);
  return { linea, senal: emaDesdeValido(linea, senal) };
}

// Canal de Donchian: el máximo y el mínimo de las N velas ANTERIORES (sin incluir la actual).
// Si el cierre actual supera el máximo anterior, el precio "rompió" hacia arriba.
function canal(velas, periodo) {
  const n = velas.length;
  const maximo = new Array(n).fill(NaN);
  const minimo = new Array(n).fill(NaN);
  for (let i = periodo; i < n; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let k = i - periodo; k < i; k++) {
      hi = Math.max(hi, velas[k].high);
      lo = Math.min(lo, velas[k].low);
    }
    maximo[i] = hi;
    minimo[i] = lo;
  }
  return { maximo, minimo };
}

module.exports = { sma, ema, rsi, atr, macd, canal };
