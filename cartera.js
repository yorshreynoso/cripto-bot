#!/usr/bin/env node
// =====================================================================
//  CARTERA Y MOMENTUM
//  1) Cartera: tortugas / ruptura sobre ~20 monedas compartiendo el capital.
//  2) Momentum: cada mes, quedarse con las monedas que más subieron.
//  Todo se compara contra comprar y aguantar en el MISMO periodo.
//
//  Uso:
//    npm run cartera                     -> cripto (config.cartera y config.momentum)
//    npm run cartera -- --acciones       -> Global Equities Momentum con ETFs (Yahoo)
//    npm run cartera -- --sin-descarga   -> usar solo datos ya guardados
// =====================================================================

const fs = require('fs');
const path = require('path');
const base = require('./config');
const { obtenerVelas } = require('./src/datos');
const { obtenerVelasAccion } = require('./src/datosAcciones');
const { carteraSenales, rotacion, momentumTop, gem, partesIguales, calendario } = require('./src/cartera');
const { estadisticasCurva, maxCaida } = require('./src/reporte');

const DIA = 864e5;
const pct = (x) => (Number.isFinite(x) ? (x * 100).toFixed(1) + '%' : '-');
const num = (x) => (Number.isFinite(x) ? x.toFixed(2) : '-');
const fecha = (t) => new Date(t).toISOString().slice(0, 10);

// primer día del mes siguiente a t (UTC)
const inicioMesSiguiente = (t) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };

function resumen(nombre, res, desde) {
  const curva = res.curva.filter((p) => p.time >= desde);
  const est = estadisticasCurva(curva);
  const dd = maxCaida(curva);
  const ops = res.operaciones;
  const g = ops.filter((o) => o.pnlUSDT > 0).reduce((a, o) => a + o.pnlUSDT, 0);
  const p = -ops.filter((o) => o.pnlUSDT <= 0).reduce((a, o) => a + o.pnlUSDT, 0);
  const medio = curva[Math.floor(curva.length / 2)];
  const ini = curva[0], fin = curva[curva.length - 1];
  return {
    Estrategia: nombre,
    Ops: ops.length,
    Aciertos: ops.length ? pct(ops.filter((o) => o.pnlUSDT > 0).length / ops.length) : '-',
    'F.Benef': p > 0 ? num(g / p) : '-',
    'Rend total': pct(fin.valor / ini.valor - 1),
    Anual: pct(est.anual),
    'Max caída': pct(dd),
    Sharpe: num(est.sharpe),
    Sortino: num(est.sortino),
    Calmar: num(dd > 0 ? est.anual / dd : NaN),
    'Meses +/−': `${Math.round(est.mesesGan * 100)}/${Math.round(est.mesesPer * 100)}`,
    'Peor mes': pct(est.peorMes),
    'Expos.': pct(curva.reduce((a, x) => a + x.invertido, 0) / curva.length),
    '1a mitad': pct(medio.valor / ini.valor - 1),
    '2a mitad': pct(fin.valor / medio.valor - 1),
  };
}

function rendimientoPorAnio(curva, desde) {
  const r = {};
  for (const p of curva) {
    if (p.time < desde) continue;
    const y = new Date(p.time).getUTCFullYear();
    if (!r[y]) r[y] = [p.valor, p.valor];
    r[y][1] = p.valor;
  }
  return Object.fromEntries(Object.entries(r).map(([y, [a, b]]) => [y, pct(b / a - 1)]));
}

function guardarCSV(nombre, ops) {
  const dir = path.join(__dirname, 'resultados');
  fs.mkdirSync(dir, { recursive: true });
  const filas = ops.map((o) => [o.moneda + (o.lado === 'corto' ? ' (corto)' : ''), fecha(o.entradaTiempo), fecha(o.salidaTiempo), o.entrada.toPrecision(8),
    o.salida.toPrecision(8), o.pnlUSDT.toFixed(4), (o.pnlPct * 100).toFixed(2), o.motivo].join(','));
  fs.writeFileSync(path.join(dir, `CARTERA_${nombre}.csv`),
    ['moneda,entrada,salida,precio_entrada,precio_salida,pnl_usdt,pnl_pct,motivo', ...filas].join('\n'));
}

async function cripto(soloCache) {
  const cfg = base;
  const c = base.cartera;
  const mo = base.momentum;
  console.log(`\nCartera cripto: ${c.universo.length} monedas, velas diarias, ${c.dias} días | capital ${cfg.capitalMXN} MXN | ` +
    `comisión ${cfg.comision * 100}% + deslizamiento ${cfg.deslizamiento * 100}% por lado\n`);

  const series = {};
  for (const b of c.universo) {
    const moneda = `${b}/USDT`;
    try {
      const velas = await obtenerVelas(moneda, '1d', c.dias, { exchangeId: cfg.exchange, soloCache });
      if (velas.length < 100) { console.log(`  ⚠ ${moneda}: muy poca historia, se omite`); continue; }
      series[moneda] = velas;
    } catch (e) {
      console.log(`  ⚠ ${moneda}: ${e.message}`);
    }
  }
  if (!series['BTC/USDT']) throw new Error('Se necesita BTC/USDT');

  const tiempos = calendario(series);
  // el primer año es "calentamiento" (momentum de 12 meses, EMA 200); todo se evalúa desde aquí
  const desde = inicioMesSiguiente(tiempos[0] + 370 * DIA);
  const anios = (tiempos[tiempos.length - 1] - desde) / (365.25 * DIA);
  console.log(`\n  Periodo evaluado: ${fecha(desde)} a ${fecha(tiempos[tiempos.length - 1])} (${anios.toFixed(1)} años), ` +
    `${Object.keys(series).length} monedas\n`);

  const filas = [];
  const ejecutar = (nombre, res) => { guardarCSV(nombre, res.operaciones); filas.push(resumen(nombre, res, desde)); };

  const porAnio = []; // rendimiento año por año (¿ayudan los cortos en los años malos?)
  for (const e of c.estrategias) {
    for (const modo of e.modos) {
      for (const cortos of [false, true]) {
        const nombre = (modo === 'propia' ? `cartera ${e.nombre}` : `cartera ${e.nombre}-${modo}`) + (cortos ? ' +cortos' : '');
        const res = carteraSenales(series, cfg, e.nombre, modo,
          { desde, maxPosiciones: c.maxPosiciones, maxPorPosicion: c.maxPorPosicion, cortos });
        ejecutar(nombre.replace(/ \+?/g, '_'), res);
        const f = filas[filas.length - 1];
        f.Estrategia = nombre;
        if (cortos) {
          const cs = res.operaciones.filter((o) => o.lado === 'corto');
          f.Cortos = `${cs.length} ops, ${cs.reduce((a, o) => a + o.pnlUSDT, 0) >= 0 ? '+' : ''}${pct(cs.reduce((a, o) => a + o.pnlUSDT, 0) / res.capitalInicial)}`;
        }
        porAnio.push({ Estrategia: nombre, ...rendimientoPorAnio(res.curva, desde) });
      }
    }
  }
  for (const meses of [mo.meses, ...mo.mesesExtra]) {
    const nombre = `momentum top${mo.top} ${meses}m${meses === mo.meses ? ' (libro)' : ''}`;
    ejecutar(`momentum_top${mo.top}_${meses}m`, rotacion(series, cfg, momentumTop(series, meses, mo.top), { desde }));
    filas[filas.length - 1].Estrategia = nombre;
  }
  const bhBTC = rotacion(series, cfg, () => ({ 'BTC/USDT': 1 }), { desde });
  ejecutar('BH_BTC', bhBTC);
  filas[filas.length - 1].Estrategia = 'COMPRAR Y AGUANTAR BTC';
  porAnio.push({ Estrategia: 'COMPRAR Y AGUANTAR BTC', ...rendimientoPorAnio(bhBTC.curva, desde) });
  ejecutar('BH_todas', rotacion(series, cfg, partesIguales(series), { desde }));
  filas[filas.length - 1].Estrategia = 'COMPRAR Y AGUANTAR todas';

  console.table(filas);
  console.log('\n  Rendimiento por año calendario:');
  console.table(porAnio);

  // ¿Conviene limitar cuántos cortos hay abiertos a la vez?
  const topes = [];
  for (const modo of cfg.modosSalida) {
    for (const tope of [0, ...c.topesCortos, c.maxPosiciones]) {
      const res = carteraSenales(series, cfg, 'ruptura', modo,
        { desde, maxPosiciones: c.maxPosiciones, maxPorPosicion: c.maxPorPosicion, cortos: true, maxCortos: tope });
      const f = resumen(`ruptura-${modo}`, res, desde);
      topes.push({
        Estrategia: f.Estrategia,
        'Máx. cortos': tope === 0 ? 'sin cortos' : tope === c.maxPosiciones ? `${tope} (sin tope)` : tope,
        Ops: f.Ops, 'F.Benef': f['F.Benef'], Anual: f.Anual, 'Max caída': f['Max caída'], Sharpe: f.Sharpe, Calmar: f.Calmar,
        'Peor mes': f['Peor mes'], '1a mitad': f['1a mitad'], '2a mitad': f['2a mitad'], ...rendimientoPorAnio(res.curva, desde),
      });
    }
  }
  console.log('\n  Tope de cortos simultáneos:');
  console.table(topes);
  explicar();
}

async function acciones() {
  const a = base.acciones;
  const g = base.momentum.gem;
  const cfg = { ...base, comision: a.comision, deslizamiento: a.deslizamiento };
  const tickers = [g.acciones, g.internacional, g.bonos, g.efectivo];
  const series = {};
  for (const t of tickers) series[t] = await obtenerVelasAccion(t, g.anios);

  const tiempos = calendario(series);
  const inicioComun = Math.max(...tickers.map((t) => series[t][0].time));
  const desde = inicioMesSiguiente(inicioComun + 370 * DIA);
  const anios = (tiempos[tiempos.length - 1] - desde) / (365.25 * DIA);
  console.log(`\nGlobal Equities Momentum (Antonacci): ${g.acciones} (EE. UU.) vs ${g.internacional} (internacional), ` +
    `si no ${g.bonos} (bonos)\n  Periodo evaluado: ${fecha(desde)} a ${fecha(tiempos[tiempos.length - 1])} (${anios.toFixed(1)} años) | ` +
    `comisión ${(cfg.comision * 100).toFixed(2)}% por lado\n`);

  const filas = [];
  for (const meses of [12, 6, 3]) {
    const res = rotacion(series, cfg, gem(series, g, meses), { desde });
    guardarCSV(`GEM_${meses}m`, res.operaciones);
    filas.push({ ...resumen(`GEM ${meses}m${meses === 12 ? ' (libro)' : ''}`, res, desde), Cambios: res.rebalanceos });
  }
  for (const t of [g.acciones, g.internacional, g.bonos]) {
    const res = rotacion(series, cfg, () => ({ [t]: 1 }), { desde });
    filas.push({ ...resumen(`COMPRAR Y AGUANTAR ${t}`, res, desde), Cambios: res.rebalanceos });
  }
  const sesenta = rotacion(series, cfg, () => ({ [g.acciones]: 0.6, [g.bonos]: 0.4 }), { desde });
  filas.push({ ...resumen(`60% ${g.acciones} / 40% ${g.bonos}`, sesenta, desde), Cambios: sesenta.rebalanceos });
  console.table(filas);
  explicar();
}

function explicar() {
  console.log(`
Cómo leer:
  cartera ...      la estrategia en TODAS las monedas a la vez, con un solo capital; cada operación arriesga 1% del total
  momentum ...     cada inicio de mes: las ${base.momentum.top} que más subieron (y que subieron), en partes iguales
  (libro)          el parámetro publicado; los otros solo muestran si el resultado depende de ese número
  Anual            rendimiento compuesto por año, ya con comisiones
  Max caída        peor caída de la cuenta desde un máximo
  Sharpe/Sortino   ganancia por unidad de riesgo (mayor = mejor; >1 muy bueno)
  Calmar           ganancia anual / peor caída
  Expos.           % promedio del capital invertido
  1a/2a mitad      rendimiento en cada mitad del periodo (¿funciona siempre o solo en una época?)
Operaciones en resultados/CARTERA_*.csv`);
}

const soloCache = process.argv.includes('--sin-descarga');
(process.argv.includes('--acciones') ? acciones() : cripto(soloCache)).catch((e) => {
  console.error('Error:', e.message);
  process.exit(1);
});
