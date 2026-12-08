// Patrones de velas japonesas.
// Cada vela: { time, open, high, low, close, volume }

const cuerpo = (v) => Math.abs(v.close - v.open);
const rango = (v) => v.high - v.low;
const esVerde = (v) => v.close > v.open;
const esRoja = (v) => v.close < v.open;

// Envolvente alcista: vela roja seguida de una verde cuyo cuerpo "envuelve" al de la roja.
function envolventeAlcista(prev, v) {
  return esRoja(prev) && esVerde(v) && v.close >= prev.open && v.open <= prev.close && cuerpo(v) > cuerpo(prev);
}

// Envolvente bajista: lo contrario. Señal de posible reversa a la baja.
function envolventeBajista(prev, v) {
  return esVerde(prev) && esRoja(v) && v.open >= prev.close && v.close <= prev.open && cuerpo(v) > cuerpo(prev);
}

// Martillo: cuerpo pequeño arriba y mecha inferior larga (el mercado rechazó precios bajos).
function martillo(v) {
  const r = rango(v);
  if (r === 0) return false;
  const mechaInf = Math.min(v.open, v.close) - v.low;
  const mechaSup = v.high - Math.max(v.open, v.close);
  return mechaInf >= 2 * cuerpo(v) && mechaSup <= 0.3 * r && cuerpo(v) > 0;
}

module.exports = { envolventeAlcista, envolventeBajista, martillo, esVerde, esRoja };
