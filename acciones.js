#!/usr/bin/env node
// =====================================================================
//  BACKTEST EN ACCIONES / ETFs (VOO, QQQ, ...)
//  Las mismas estrategias y el mismo simulador que en cripto, con velas diarias
//  de Yahoo Finance ajustadas por dividendos. Configuración en `acciones` de config.js.
//
//  Uso:
//    npm run acciones                 -> los tickers de config.js
//    node acciones.js --ticker QQQ    -> otro ticker
// =====================================================================

const fs = require('fs');
const path = require('path');
const base = require('./config');
const { obtenerVelasAccion } = require('./src/datosAcciones');
const { backtest } = require('./src/backtest');
const { metricas, operacionesCSV, estadisticasBuyHold } = require('./src/reporte');
const { modosDe } = require('./src/estrategia');

const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null; };
const pct = (x) => (x * 100).toFixed(1) + '%';
const anual = (total, anios) => Math.pow(1 + total, 1 / anios) - 1;
const esCandidata = (m) => m.factorBeneficio > 1.3 && m.operaciones >= 30 && m.mitad1 > 0 && m.mitad2 > 0;
const num = (x) => (Number.isFinite(x) ? x.toFixed(2) : '-');

function filaAcc(est, modo, m, candidata) {
  return {
    Estrategia: est,
    Salida: modo,
    Ops: m.operaciones,
    Aciertos: pct(m.aciertos),
    'F.Benef': num(m.factorBeneficio),
    'Rend total': pct(m.rendimiento),
    Anual: pct(m.anual),
    'Max caída': pct(m.maxDrawdown),
    Sharpe: num(m.sharpe),
    Sortino: num(m.sortino),
    Calmar: num(m.calmar),
    'Meses +/−': `${Math.round(m.mesesGan * 100)}/${Math.round(m.mesesPer * 100)}`,
    'Peor mes': pct(m.peorMes),
    'Expos.': pct(m.exposicion),
    Candidata: candidata ? 'sí' : '',
  };
}

async function main() {
  const a = base.acciones;
  const cfg = { ...base, comision: a.comision, deslizamiento: a.deslizamiento };
  const tickers = arg('--ticker') ? [arg('--ticker')] : a.tickers;
  const dirRes = path.join(__dirname, 'resultados');
  fs.mkdirSync(dirRes, { recursive: true });

  console.log(`\nBacktest acciones: ${a.anios} años, velas diarias | capital ${cfg.capitalMXN} MXN | ` +
    `comisión ${(cfg.comision * 100).toFixed(2)}% + deslizamiento ${(cfg.deslizamiento * 100).toFixed(2)}% por lado\n`);

  for (const ticker of tickers) {
    const velas = await obtenerVelasAccion(ticker, a.anios);
    if (velas.length < cfg.emaLenta + 250) {
      console.log(`  ⚠ ${ticker}: muy poca historia (${velas.length} velas)`);
      continue;
    }
    // periodo realmente operable: desde que existen la EMA 200 y el filtro diario
    const i0 = cfg.emaLenta;
    const anios = (velas[velas.length - 1].time - velas[i0].time) / (365.25 * 864e5);

    const filas = [];
    for (const est of cfg.estrategias) {
      for (const modo of modosDe(est, cfg)) {
        const res = backtest(velas, cfg, modo, est);
        const m = metricas(res, velas, cfg);
        fs.writeFileSync(path.join(dirRes, `ACC_${ticker}_1d_${est}_${modo}.csv`), operacionesCSV(res.operaciones));
        filas.push(filaAcc(est, modo, m, esCandidata(m)));
      }
    }

    // Comprar y aguantar en el mismo periodo (con una compra y una venta de comisión)
    const bh = estadisticasBuyHold(velas, i0);
    const costoBH = (1 - cfg.comision - cfg.deslizamiento) ** 2;
    const bhNeto = (velas[velas.length - 1].close / velas[i0].close) * costoBH - 1;
    filas.push(filaAcc('COMPRAR Y AGUANTAR', '-', {
      operaciones: 1, aciertos: bhNeto > 0 ? 1 : 0, factorBeneficio: NaN, rendimiento: bhNeto,
      ...bh, anual: anual(bhNeto, anios), calmar: anual(bhNeto, anios) / bh.maxDrawdown, exposicion: 1,
    }, false));

    console.log(`\n================ ${ticker} — ${new Date(velas[i0].time).toISOString().slice(0, 10)} a ` +
      `${new Date(velas[velas.length - 1].time).toISOString().slice(0, 10)} (${anios.toFixed(1)} años) ================`);
    console.table(filas);
  }

  console.log(`
Cómo leer:
  Anual        rendimiento promedio por año (compuesto), ya con comisiones
  Max caída    peor caída de la cuenta desde un máximo
  Sharpe       ganancia por unidad de riesgo. ~0.5 normal, >1 muy bueno (mayor = mejor)
  Sortino      como Sharpe pero solo cuenta las caídas (mayor = mejor)
  Calmar       ganancia anual / peor caída (mayor = mejor)
  Meses +/−    % de meses que terminaron en ganancia / en pérdida (el resto, sin invertir)
  Expos.       % del tiempo con dinero invertido
  Compara cada estrategia contra COMPRAR Y AGUANTAR (última fila).`);
}

main().catch((e) => {
  console.error('Error:', e.message);
  process.exit(1);
});
