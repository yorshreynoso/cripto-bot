// Velas diarias de acciones y ETFs (VOO, QQQ, MSFT...) desde Yahoo Finance.
// Datos públicos, sin cuenta ni clave. Precios AJUSTADOS por dividendos y splits,
// para que "comprar y aguantar" incluya los dividendos (si no, saldría injustamente peor).

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'data');

async function obtenerVelasAccion(ticker, anios, { maxEdadHoras = 24 } = {}) {
  const ruta = path.join(DIR, `ACC_${ticker}_1d_${anios}y.json`);
  if (fs.existsSync(ruta) && (Date.now() - fs.statSync(ruta).mtimeMs) / 3.6e6 < maxEdadHoras) {
    return JSON.parse(fs.readFileSync(ruta, 'utf8'));
  }

  const hasta = Math.floor(Date.now() / 1000);
  const desde = hasta - Math.floor(anios * 365.25 * 86400);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}` +
    `?period1=${desde}&period2=${hasta}&interval=1d&events=div%2Csplits`;
  process.stdout.write(`  Descargando ${ticker} 1d (${anios} años)...`);
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`Yahoo respondió ${r.status} para ${ticker}`);
  const j = await r.json();
  const res = j.chart && j.chart.result && j.chart.result[0];
  if (!res || !res.timestamp) throw new Error(`Sin datos para ${ticker}: ${JSON.stringify(j.chart && j.chart.error)}`);

  const q = res.indicators.quote[0];
  const adj = res.indicators.adjclose ? res.indicators.adjclose[0].adjclose : null;
  const velas = [];
  for (let i = 0; i < res.timestamp.length; i++) {
    const [o, h, l, c, v] = [q.open[i], q.high[i], q.low[i], q.close[i], q.volume[i]];
    if ([o, h, l, c].some((x) => x == null || !(x > 0))) continue;
    const f = adj && adj[i] ? adj[i] / c : 1; // factor de ajuste por dividendos/splits
    velas.push({ time: res.timestamp[i] * 1000, open: o * f, high: h * f, low: l * f, close: c * f, volume: v || 0 });
  }
  // La vela de hoy puede seguir abierta (la sesión dura 6.5 h desde la apertura): se quita
  if (velas.length && Date.now() - velas[velas.length - 1].time < 7 * 3.6e6) velas.pop();
  console.log(` ${velas.length} velas`);

  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(ruta, JSON.stringify(velas));
  return velas;
}

module.exports = { obtenerVelasAccion };
