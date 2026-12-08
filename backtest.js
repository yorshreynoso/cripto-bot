#!/usr/bin/env node
// =====================================================================
//  FASE 1 — BACKTEST
//  Uso:
//    node backtest.js                      -> todas las monedas y temporalidades de config.js
//    node backtest.js --moneda BTC/USDT    -> solo una moneda
//    node backtest.js --tf 1d              -> solo una temporalidad
//    node backtest.js --estrategia macd    -> solo una estrategia
//    node backtest.js --sin-descarga       -> usar solo datos ya guardados en data/
//    node backtest.js --detalle            -> imprimir también la tabla de cada moneda
// =====================================================================

const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { obtenerVelas, DIR: DIR_DATOS } = require('./src/datos');
const { monedasTop } = require('./src/mercado');
const { backtest } = require('./src/backtest');
const { modosDe } = require('./src/estrategia');
const { metricas, fila, operacionesCSV } = require('./src/reporte');

function arg(nombre) {
  const i = process.argv.indexOf(nombre);
  return i > -1 ? process.argv[i + 1] : null;
}

// Criterios del README para considerar una combinación "candidata"
const esCandidata = (m) => m.factorBeneficio > 1.3 && m.operaciones >= 30 && m.mitad1 > 0 && m.mitad2 > 0;

async function listaMonedas(soloCache) {
  if (arg('--moneda')) return [arg('--moneda')];
  if (Array.isArray(cfg.monedas)) return cfg.monedas;

  let top;
  if (soloCache) {
    // sin internet: usar las monedas que ya estén descargadas
    const sufijo = `_${cfg.diasHistoria}d.json`;
    const archivos = fs.existsSync(DIR_DATOS) ? fs.readdirSync(DIR_DATOS).filter((f) => f.endsWith(sufijo)) : [];
    top = [...new Set(archivos.map((f) => f.split('_')[0].replace('-', '/')))];
  } else {
    process.stdout.write(`  Buscando las ${cfg.topMonedas} monedas con más volumen en ${cfg.exchange}...`);
    top = await monedasTop(cfg.exchange, cfg.topMonedas, cfg.excluirMonedas);
    console.log(' listo');
  }
  // las originales siempre se incluyen, para poder comparar
  return [...new Set([...cfg.monedasOriginales, ...top])];
}

// Junta los resultados de varias monedas en una sola fila
function resumirGrupo(nombre, tf, est, modo, items) {
  const conOps = items.filter((x) => x.m.operaciones > 0);
  const ops = conOps.flatMap((x) => x.res.operaciones.map((o) => o.pnlUSDT / x.res.capitalInicial));
  const g = ops.filter((p) => p > 0).reduce((a, p) => a + p, 0);
  const p = -ops.filter((p) => p <= 0).reduce((a, p) => a + p, 0);
  const rend = conOps.map((x) => x.m.rendimiento);
  const fb = p > 0 ? g / p : (g > 0 ? Infinity : 0);
  return {
    Grupo: nombre,
    TF: tf,
    Estrategia: est,
    Salida: modo,
    Monedas: conOps.length,
    'Ganan dinero': conOps.length ? `${conOps.filter((x) => x.m.rendimiento > 0).length} de ${conOps.length}` : '-',
    Ops: ops.length,
    'F.Benef total': Number.isFinite(fb) ? fb.toFixed(2) : '∞',
    'Rend promedio': rend.length ? ((rend.reduce((a, r) => a + r, 0) / rend.length) * 100).toFixed(1) + '%' : '-',
    Candidatas: conOps.filter((x) => esCandidata(x.m)).length,
  };
}

async function main() {
  const soloCache = process.argv.includes('--sin-descarga');
  const tfs = arg('--tf') ? [arg('--tf')] : cfg.temporalidades;
  const estrategias = arg('--estrategia') ? [arg('--estrategia')] : cfg.estrategias;
  const dirRes = path.join(__dirname, 'resultados');
  fs.mkdirSync(dirRes, { recursive: true });

  console.log(`\nBacktest: ${cfg.diasHistoria} días | capital ${cfg.capitalMXN} MXN | comisión ${cfg.comision * 100}% + deslizamiento ${cfg.deslizamiento * 100}% por lado\n`);
  const monedas = await listaMonedas(soloCache);
  console.log(`  ${monedas.length} monedas: ${monedas.map((m) => m.split('/')[0]).join(', ')}\n`);

  const originales = new Set(cfg.monedasOriginales);
  const todos = []; // { moneda, tf, modo, m, res }
  for (const moneda of monedas) {
    for (const tf of tfs) {
      let velas;
      try {
        velas = await obtenerVelas(moneda, tf, cfg.diasHistoria, { exchangeId: cfg.exchange, soloCache });
      } catch (e) {
        console.log(`  ⚠ ${moneda} ${tf}: ${e.message}`);
        continue;
      }
      if (velas.length < cfg.emaLenta + 50) {
        console.log(`  ⚠ ${moneda} ${tf}: muy poca historia (${velas.length} velas), se omite`);
        continue;
      }
      for (const est of estrategias) {
        for (const modo of modosDe(est, cfg)) {
          const res = backtest(velas, cfg, modo, est);
          const m = metricas(res, velas, cfg);
          todos.push({ moneda, tf, est, modo, m, res });
          fs.writeFileSync(
            path.join(dirRes, `${moneda.replace('/', '-')}_${tf}_${est}_${modo}.csv`),
            operacionesCSV(res.operaciones),
          );
        }
      }
    }
  }

  const filaDe = (x) => fila(x.moneda, x.tf, x.modo, x.m, x.est);
  const tabla = todos.map((x) => ({ ...filaDe(x), Original: originales.has(x.moneda) }));
  fs.writeFileSync(path.join(dirRes, 'resumen.json'), JSON.stringify(tabla, null, 2));

  // Con una lista corta de monedas se muestra todo; con 'top' solo el resumen por grupo
  const listaCorta = monedas.length <= 6;
  if (listaCorta || process.argv.includes('--detalle')) {
    console.log('\n=========================== RESULTADOS ===========================');
    console.table(todos.map(filaDe));
  }

  if (!listaCorta) {
    const grupos = [];
    for (const tf of tfs) {
      for (const est of estrategias) {
        for (const modo of modosDe(est, cfg)) {
          const sel = todos.filter((x) => x.tf === tf && x.est === est && x.modo === modo);
          grupos.push(resumirGrupo('Originales', tf, est, modo, sel.filter((x) => originales.has(x.moneda))));
          grupos.push(resumirGrupo('Fuera de muestra', tf, est, modo, sel.filter((x) => !originales.has(x.moneda))));
        }
      }
    }
    console.log('\n========================= RESUMEN POR GRUPO =========================');
    console.table(grupos);
  }

  const candidatas = todos.filter((x) => esCandidata(x.m));
  console.log(`\n=================== CANDIDATAS (${candidatas.length} de ${todos.length}) ===================`);
  if (candidatas.length) {
    console.table(candidatas
      .sort((a, b) => b.m.factorBeneficio - a.m.factorBeneficio)
      .map((x) => ({ ...filaDe(x), Original: originales.has(x.moneda) ? 'sí' : 'no' })));
  } else console.log('  Ninguna combinación cumple todos los criterios.');

  console.log(`
Cómo leer el resumen:
  Fuera de muestra  monedas que NO se usaron para diseñar la estrategia: es la prueba real.
  Ganan dinero      cuántas monedas terminaron con ganancia (ya con comisiones).
  F.Benef total     ganancias / pérdidas sumando todas las operaciones del grupo. >1.3 es interesante; <1 pierde.
  Rend promedio     rendimiento promedio por moneda.
  Candidatas        monedas con F.Benef > 1.3, al menos 30 operaciones y que ganan en las dos mitades.

Tabla completa en resultados/resumen.json (o corre con --detalle). Operaciones en resultados/*.csv`);
}

main().catch((e) => {
  console.error('Error:', e.message);
  process.exit(1);
});
