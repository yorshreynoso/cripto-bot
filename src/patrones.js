// Patrones de gráfico: doble suelo / doble techo, triángulos y banderas.
//
// Cada detector busca solo la versión ALCISTA (ruptura hacia arriba). La bajista se
// obtiene con el mismo código sobre el gráfico "de cabeza" (precios con signo contrario):
// doble suelo -> doble techo, triángulo ascendente -> descendente, bandera alcista -> bajista.
//
// Sin datos del futuro: la señal de la vela i usa solo velas <= i. Un pivote (máximo o
// mínimo local) necesita `pivote` velas a cada lado, así que se conoce `pivote` velas después.
//
// Las distancias se miden en ATR para que las reglas sirvan igual en BTC que en DOGE.

const voltear = (velas) => velas.map((v) => ({ ...v, open: -v.open, high: -v.low, low: -v.high, close: -v.close }));

// Índices de los máximos y mínimos locales, en orden
function pivotes(velas, w) {
  const altos = [], bajos = [];
  for (let k = w; k < velas.length - w; k++) {
    let alto = true, bajo = true;
    for (let j = k - w; j <= k + w; j++) {
      if (j === k) continue;
      // en un empate cuenta solo la primera vela
      if (j < k ? velas[j].high >= velas[k].high : velas[j].high > velas[k].high) alto = false;
      if (j < k ? velas[j].low <= velas[k].low : velas[j].low < velas[k].low) bajo = false;
    }
    if (alto) altos.push(k);
    if (bajo) bajos.push(k);
  }
  return { altos, bajos };
}

// máximo de high / mínimo de low entre las velas a y b (incluidas)
const maxHigh = (velas, a, b) => { let m = -Infinity; for (let k = a; k <= b; k++) m = Math.max(m, velas[k].high); return m; };
const minLow = (velas, a, b) => { let m = Infinity; for (let k = a; k <= b; k++) m = Math.min(m, velas[k].low); return m; };

// Doble suelo: el precio viene cayendo, hace dos mínimos parecidos y cierra por primera
// vez arriba del máximo que quedó entre los dos (la "línea de cuello").
// bajos: pivotes ya confirmados al cierre de la vela i
function dobleSuelo(velas, atr, i, bajos, p) {
  const b2 = bajos[bajos.length - 1];
  if (b2 === undefined || i - b2 > p.maxVelas) return false;
  for (let k = bajos.length - 2; k >= 0; k--) {
    const b1 = bajos[k];
    if (b2 - b1 > p.maxVelas) break;
    if (b2 - b1 < p.dobleMinSeparacion || b1 < p.tendenciaPrevia) continue;
    if (Math.abs(velas[b1].low - velas[b2].low) > p.toleranciaATR * atr[i]) continue;
    const suelo = Math.min(velas[b1].low, velas[b2].low);
    if (minLow(velas, b1, i) < suelo) continue; // hubo un mínimo más bajo: ya no es doble suelo
    const cuello = maxHigh(velas, b1 + 1, b2 - 1);
    if (cuello - suelo < p.dobleAlturaATR * atr[i]) continue;
    if (maxHigh(velas, b1 - p.tendenciaPrevia, b1 - 1) < cuello) continue; // no venía de más arriba
    if (velas[i].close <= cuello) continue;
    let primera = true;
    for (let j = b2; j < i; j++) if (velas[j].close > cuello) { primera = false; break; }
    if (primera) return true;
  }
  return false;
}

// Triángulo: una línea por los 2 últimos máximos y otra por los 2 últimos mínimos, que se
// van juntando. Ascendente = techo plano y mínimos subiendo; simétrico = techo bajando y
// mínimos subiendo. Señal: cierra arriba de la línea del techo.
function triangulo(velas, atr, i, altos, bajos, p) {
  if (altos.length < 2 || bajos.length < 2) return false;
  const [a1, a2] = altos.slice(-2);
  const [b1, b2] = bajos.slice(-2);
  const ini = Math.min(a1, b1);
  if (i - ini > p.maxVelas || i - ini < p.trianguloMinVelas) return false;
  const mA = (velas[a2].high - velas[a1].high) / (a2 - a1);
  const mB = (velas[b2].low - velas[b1].low) / (b2 - b1);
  const techo = (k) => velas[a1].high + mA * (k - a1);
  const piso = (k) => velas[b1].low + mB * (k - b1);

  const tol = p.toleranciaATR * atr[i];
  const largo = i - ini;
  if (mB * largo < tol) return false; // los mínimos tienen que subir
  if (mA * largo > tol) return false; // el techo tiene que ser plano o bajar
  const anchoIni = techo(ini) - piso(ini);
  const anchoFin = techo(i) - piso(i);
  if (anchoIni < p.trianguloAlturaATR * atr[i]) return false;
  if (anchoFin <= 0 || anchoFin > p.trianguloCierre * anchoIni) return false;

  if (velas[i].close <= techo(i)) return false;
  // hasta la vela anterior, todos los cierres estaban dentro del triángulo
  for (let k = ini; k < i; k++) if (velas[k].close > techo(k) || velas[k].close < piso(k)) return false;
  return true;
}

// Bandera: subida fuerte y rápida (el "mástil"), pausa corta que baja o va de lado sin
// devolver más de la mitad, y cierre arriba del máximo de la pausa.
function bandera(velas, atr, i, p) {
  for (let largo = p.banderaMinVelas; largo <= p.banderaMaxVelas; largo++) {
    const punta = i - largo - 1; // la pausa son las velas punta+1 ... i-1
    const desde = punta - p.mastilMaxVelas;
    if (desde < 0) break;
    let base = desde;
    for (let k = desde; k <= punta; k++) if (velas[k].low < velas[base].low) base = k;
    // ATR de ANTES de la subida (si no, la propia subida lo infla)
    const mastil = velas[punta].high - velas[base].low;
    if (Number.isNaN(atr[base]) || base === punta || mastil < p.mastilATR * atr[base]) continue;
    if (maxHigh(velas, desde, i - 1) > velas[punta].high) continue; // la punta es el máximo
    if (minLow(velas, punta + 1, i - 1) < velas[punta].high - p.banderaRetroceso * mastil) continue;
    if (velas[i - 1].close > velas[punta + 1].close) continue; // la pausa no debe ir subiendo
    if (velas[i].close > maxHigh(velas, punta + 1, i - 1)) return true;
  }
  return false;
}

function alcistas(velas, atr, p) {
  const n = velas.length;
  const r = { dobles: new Array(n).fill(false), triangulos: new Array(n).fill(false), banderas: new Array(n).fill(false) };
  const todos = pivotes(velas, p.pivote);
  const altos = [], bajos = []; // solo los ya confirmados al cierre de la vela i
  let ka = 0, kb = 0;
  for (let i = 0; i < n; i++) {
    while (ka < todos.altos.length && todos.altos[ka] + p.pivote <= i) altos.push(todos.altos[ka++]);
    while (kb < todos.bajos.length && todos.bajos[kb] + p.pivote <= i) bajos.push(todos.bajos[kb++]);
    if (Number.isNaN(atr[i])) continue;
    r.dobles[i] = dobleSuelo(velas, atr, i, bajos, p);
    r.triangulos[i] = triangulo(velas, atr, i, altos, bajos, p);
    r.banderas[i] = bandera(velas, atr, i, p);
  }
  return r;
}

// Regresa { alcista, bajista }, cada uno con { dobles, triangulos, banderas }: un
// verdadero/falso por vela. alcista.dobles = doble suelo; bajista.dobles = doble techo.
function detectarPatrones(velas, atr, p) {
  return { alcista: alcistas(velas, atr, p), bajista: alcistas(voltear(velas), atr, p) };
}

module.exports = { detectarPatrones, pivotes, voltear };
