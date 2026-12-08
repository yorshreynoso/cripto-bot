#!/usr/bin/env node
// =====================================================================
//  FASE 2 — PAPER TRADING (dinero ficticio, precios reales)
//
//  Cada vez que corre:
//   1. Descarga las velas cerradas más recientes de Binance.
//   2. Simula, con el MISMO motor del backtest, todo lo que habría pasado desde
//      la fecha de inicio (compras, stops, objetivos, salidas por reversa).
//      Si la PC estuvo apagada unos días, se pone al día sola.
//   3. Escribe paper/reporte.txt y agrega una línea por cuenta a paper/historial.csv.
//
//  Uso:
//    node paper.js                     -> corre normal (la 1a vez fija la fecha de inicio = hoy)
//    node paper.js --desde 2026-06-01  -> solo PRUEBA: simula como si hubieras empezado esa fecha
//                                         (no cambia la fecha de inicio ni escribe historial)
//    node paper.js --reiniciar         -> borra el inicio y empieza de cero hoy
// =====================================================================

const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { obtenerVelas } = require('./src/datos');
const { backtest } = require('./src/backtest');
const { ESTRATEGIAS } = require('./src/estrategia');
const { carteraSenales } = require('./src/cartera');
const telegram = require('./src/telegram');

const DIR = path.join(__dirname, 'paper');
const ARCH_AVISOS = path.join(DIR, 'avisos.json'); // qué ya se avisó, para no repetir
const ARCH_INICIO = path.join(DIR, 'inicio.json');
const ARCH_REPORTE = path.join(DIR, 'reporte.txt');
const ARCH_HISTORIAL = path.join(DIR, 'historial.csv');

const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null; };
const fecha = (t) => new Date(t).toISOString().slice(0, 10);
const usd = (x) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: x < 10 ? 6 : 2 });
const pct = (x) => (x >= 0 ? '+' : '') + (x * 100).toFixed(2) + '%';

function fechaInicio() {
  const prueba = arg('--desde');
  if (prueba) return { inicio: Date.parse(prueba + 'T00:00:00Z'), esPrueba: true };

  fs.mkdirSync(DIR, { recursive: true });
  if (process.argv.includes('--reiniciar') && fs.existsSync(ARCH_INICIO)) {
    fs.unlinkSync(ARCH_INICIO);
    if (fs.existsSync(ARCH_HISTORIAL)) fs.unlinkSync(ARCH_HISTORIAL);
  }
  if (!fs.existsSync(ARCH_INICIO)) {
    // empieza con la vela diaria que está en curso: la primera señal posible es la de su cierre
    const hoy = Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    fs.writeFileSync(ARCH_INICIO, JSON.stringify({ inicio: hoy, creado: new Date().toISOString() }, null, 2));
  }
  return { inicio: JSON.parse(fs.readFileSync(ARCH_INICIO, 'utf8')).inicio, esPrueba: false };
}

async function main() {
  const p = cfg.paper;
  const { inicio, esPrueba } = fechaInicio();
  const ahora = new Date();
  const lineas = [];
  const out = (t = '') => lineas.push(t);
  const filasHist = [];
  const avisados = !esPrueba && fs.existsSync(ARCH_AVISOS) ? JSON.parse(fs.readFileSync(ARCH_AVISOS, 'utf8')) : {};
  const eventos = []; // { texto, modo } — se agrupan por texto al final

  // cuentas = cada estrategia con cada uno de sus modos de salida
  const cuentas = p.estrategias.flatMap((e) => e.modos.map((modo) => ({
    est: e.nombre, modo, nombre: modo === 'propia' ? e.nombre : `${e.nombre}-${modo}`,
  })));
  const carteras = p.cartera || [];
  const nCuentas = cuentas.length * p.monedas.length + carteras.length;

  // velas de cada moneda (se descargan una sola vez por corrida)
  const cacheVelas = {};
  const velasDe = async (moneda) => {
    if (!cacheVelas[moneda]) {
      cacheVelas[moneda] = await obtenerVelas(moneda, p.temporalidad, cfg.diasHistoria, { exchangeId: cfg.exchange, maxEdadHoras: 0, silencioso: true });
    }
    return cacheVelas[moneda];
  };

  out(`PAPER TRADING — ${p.estrategias.map((e) => e.nombre).join(' + ')} ${p.temporalidad}${esPrueba ? '   ** PRUEBA (--desde) **' : ''}`);
  out(`Corrida: ${ahora.toISOString().replace('T', ' ').slice(0, 16)} UTC | Inicio: ${fecha(inicio)} | Capital por cuenta: ${cfg.capitalMXN} MXN (${usd(cfg.capitalMXN / cfg.tipoCambio)} USDT)`);

  let totalIni = 0, totalAhora = 0;
  for (const moneda of p.monedas) {
    const velas = await velasDe(moneda);
    const ultima = velas[velas.length - 1];
    out('');
    out(`=== ${moneda} — última vela cerrada: ${fecha(ultima.time)} | cierre ${usd(ultima.close)} ===`);

    for (const { est, modo, nombre: cuenta } of cuentas) {
      const r = backtest(velas, cfg, modo, est, { desde: inicio, abierto: true });
      // stop inicial que usará la compra: el de la estrategia (modo "propia") o el general
      const stopATR = modo === 'propia' ? ESTRATEGIAS[est].stopATR : cfg.stopInicialATR;
      totalIni += r.capitalInicial;
      totalAhora += r.capitalFinal;
      const ops = r.operaciones;
      const ganadas = ops.filter((o) => o.pnlUSDT > 0).length;
      const g = ops.filter((o) => o.pnlUSDT > 0).reduce((a, o) => a + o.pnlUSDT, 0);
      const l = -ops.filter((o) => o.pnlUSDT <= 0).reduce((a, o) => a + o.pnlUSDT, 0);

      out(`  [${cuenta}] valor ${usd(r.capitalFinal)} USDT (${pct(r.capitalFinal / r.capitalInicial - 1)}) | ` +
        `${ops.length} operaciones cerradas, ${ganadas} ganadas` + (l > 0 ? ` | F.Benef ${(g / l).toFixed(2)}` : ''));

      let estado;
      if (r.posicion) {
        const ps = r.posicion;
        const noReal = (ultima.close - ps.entrada) / ps.entrada;
        estado = `EN POSICIÓN desde ${fecha(velas[ps.iEntrada].time)}`;
        out(`      ${estado}: entrada ${usd(ps.entrada)}, cantidad ${ps.cantidad.toFixed(6)}, va ${pct(noReal)}`);
        out(`      Stop actual ${usd(ps.stop)}` + (Number.isFinite(ps.objetivo) ? ` | Objetivo ${usd(ps.objetivo)}` : ' | Sin objetivo fijo (sale por stop o reversa)'));
        if (r.ventaPendiente) {
          out(`      >>> ORDEN PARA LA SIGUIENTE VELA: VENDER a la apertura (${r.ventaPendiente})`);
          estado += ' | VENDER mañana';
        }
      } else if (r.compraPendiente) {
        estado = 'SEÑAL DE COMPRA';
        out(`      >>> ORDEN PARA LA SIGUIENTE VELA: COMPRAR a la apertura (≈ ${usd(ultima.close)})`);
        out(stopATR
          ? `          Stop inicial ≈ ${usd(ultima.close - stopATR * r.compraPendiente.atr)} (precio de entrada − ${stopATR} × ATR)`
          : '          Sin stop fijo: sale con la regla de la estrategia');
      } else {
        estado = 'sin posición, sin señal';
        out(`      Sin posición. Sin señal de compra.`);
      }
      const ultimaOp = ops[ops.length - 1];
      if (ultimaOp) {
        out(`      Última operación: ${fecha(ultimaOp.entradaTiempo)} → ${fecha(ultimaOp.salidaTiempo)}, ${pct(ultimaOp.pnlPct)} (${ultimaOp.motivo})`);
      }

      // ---- eventos nuevos desde el último aviso ----
      const clave = `${est}|${moneda}|${modo}`;
      const prev = avisados[clave] || { ops: 0, entrada: 0, senalCompra: 0, senalVenta: 0 };
      const corto = moneda.split('/')[0];
      for (const o of ops.slice(prev.ops)) {
        eventos.push({ modo: cuenta, texto: `${o.pnlUSDT > 0 ? '✅' : '❌'} ${corto}: operación cerrada ${pct(o.pnlPct)} sobre lo invertido, ${o.pnlUSDT >= 0 ? '+' : '−'}${Math.round(Math.abs(o.pnlUSDT) * cfg.tipoCambio)} MXN (${o.motivo}), entrada ${fecha(o.entradaTiempo)} a ${usd(o.entrada)}, salida ${usd(o.salida)}` });
      }
      if (r.posicion && velas[r.posicion.iEntrada].time > prev.entrada) {
        const st = r.posicion.stop > 0 ? `stop ${usd(r.posicion.stop)}` : 'sin stop fijo';
        eventos.push({ modo: cuenta, texto: `🟢 ${corto}: COMPRA ejecutada a ${usd(r.posicion.entrada)}, ${st}` });
      }
      if (r.compraPendiente && ultima.time > prev.senalCompra) {
        const st = stopATR ? `stop ≈ ${usd(ultima.close - stopATR * r.compraPendiente.atr)}` : 'sin stop fijo';
        eventos.push({ modo: cuenta, texto: `🔔 ${corto}: SEÑAL DE COMPRA. Comprar en la siguiente apertura (≈ ${usd(ultima.close)}), ${st}` });
      }
      if (r.ventaPendiente && ultima.time > prev.senalVenta) {
        eventos.push({ modo: cuenta, texto: `🔔 ${corto}: SEÑAL DE VENTA (${r.ventaPendiente}). Vender en la siguiente apertura` });
      }
      avisados[clave] = {
        ops: ops.length,
        entrada: r.posicion ? velas[r.posicion.iEntrada].time : prev.entrada,
        senalCompra: r.compraPendiente ? ultima.time : prev.senalCompra,
        senalVenta: r.ventaPendiente ? ultima.time : prev.senalVenta,
      };

      filasHist.push([ahora.toISOString(), fecha(ultima.time), moneda, est, modo, r.capitalFinal.toFixed(2),
        (r.capitalFinal / r.capitalInicial - 1).toFixed(5), ops.length, `"${estado}"`].join(','));

      // detalle de operaciones de esta cuenta
      if (!esPrueba) {
        const csv = ['entrada,salida,precio_entrada,precio_salida,pnl_usdt,pnl_pct,motivo',
          ...ops.map((o) => [fecha(o.entradaTiempo), fecha(o.salidaTiempo), o.entrada.toFixed(6), o.salida.toFixed(6),
            o.pnlUSDT.toFixed(4), (o.pnlPct * 100).toFixed(3), o.motivo].join(','))].join('\n');
        fs.writeFileSync(path.join(DIR, `operaciones_${moneda.replace('/', '-')}_${cuenta}.csv`), csv);
      }
    }
  }

  // ================= CUENTAS DE CARTERA (varias monedas, un solo capital) =================
  if (carteras.length) {
    const series = {};
    for (const b of cfg.cartera.universo) {
      const moneda = `${b}/USDT`;
      try {
        series[moneda] = await velasDe(moneda);
      } catch (e) {
        out(`  ⚠ ${moneda}: no se pudo descargar (${e.message}); se omite en esta corrida`);
      }
    }
    out('');
    out(`=== CARTERA: ${Object.keys(series).length} monedas, un solo capital, máx. ${cfg.cartera.maxPosiciones} posiciones y ` +
      `${cfg.cartera.maxPorPosicion * 100}% por moneda ===`);

    for (const { nombre: est, modo, cortos = false, maxCortos } of carteras) {
      const sufijo = cortos ? `+cortos${maxCortos ? `-max${maxCortos}` : ''}` : '';
      const cuenta = `cartera-${modo === 'propia' ? est : `${est}-${modo}`}${sufijo}`;
      const r = carteraSenales(series, cfg, est, modo, {
        desde: inicio, abierto: true, cortos, maxCortos, maxPosiciones: cfg.cartera.maxPosiciones, maxPorPosicion: cfg.cartera.maxPorPosicion,
      });
      totalIni += r.capitalInicial;
      totalAhora += r.capitalFinal;
      const ops = r.operaciones;
      const ganadas = ops.filter((o) => o.pnlUSDT > 0).length;
      const g = ops.filter((o) => o.pnlUSDT > 0).reduce((a, o) => a + o.pnlUSDT, 0);
      const l = -ops.filter((o) => o.pnlUSDT <= 0).reduce((a, o) => a + o.pnlUSDT, 0);
      const corto = (m) => m.split('/')[0];
      const tipo = (lado) => (lado === 'corto' ? 'CORTO' : 'compra');
      out(`  [${cuenta}] valor ${usd(r.capitalFinal)} USDT (${pct(r.capitalFinal / r.capitalInicial - 1)}) | efectivo ${usd(r.efectivo)} | ` +
        `${ops.length} operaciones cerradas, ${ganadas} ganadas` + (l > 0 ? ` | F.Benef ${(g / l).toFixed(2)}` : ''));
      if (!r.posiciones.length) out('      Sin posiciones abiertas.');
      for (const ps of r.posiciones) {
        out(`      ${corto(ps.moneda).padEnd(5)} ${tipo(ps.lado)} desde ${fecha(ps.tiempoEntrada)}: entrada ${usd(ps.entrada)}, va ${pct(ps.va)}, ` +
          `vale ${usd(ps.valor)} USDT, stop ${usd(ps.stop)}`);
      }
      for (const v of r.salidasPendientes) out(`      >>> CERRAR ${v.moneda} en la siguiente apertura (${v.motivo})`);
      for (const c of r.senalesPendientes) {
        out(`      >>> ${c.lado === 'corto' ? 'VENDER EN CORTO' : 'COMPRAR'} ${c.moneda} en la siguiente apertura (≈ ${usd(c.precio)}, stop ≈ ${usd(c.stop)}) si alcanza el efectivo`);
      }
      const ultimaOp = ops[ops.length - 1];
      if (ultimaOp) out(`      Última operación: ${ultimaOp.moneda} ${tipo(ultimaOp.lado)} ${fecha(ultimaOp.entradaTiempo)} → ${fecha(ultimaOp.salidaTiempo)}, ${pct(ultimaOp.pnlPct)} (${ultimaOp.motivo})`);

      // ---- eventos nuevos desde el último aviso ----
      const clave = `cartera|${est}|${modo}${sufijo.replace('+', '|')}`;
      const prev = avisados[clave] || { ops: 0, entradas: {}, senalCompra: 0, senalVenta: 0 };
      for (const o of ops.slice(prev.ops)) {
        eventos.push({ modo: cuenta, texto: `${o.pnlUSDT > 0 ? '✅' : '❌'} ${corto(o.moneda)} (${tipo(o.lado)}): operación cerrada ${pct(o.pnlPct)} sobre lo invertido, ${o.pnlUSDT >= 0 ? '+' : '−'}${Math.round(Math.abs(o.pnlUSDT) * cfg.tipoCambio)} MXN (${o.motivo})` });
      }
      for (const ps of r.posiciones) {
        if (ps.tiempoEntrada > (prev.entradas[ps.moneda] || 0)) {
          eventos.push({ modo: cuenta, texto: `🟢 ${corto(ps.moneda)}: ${ps.lado === 'corto' ? 'VENTA EN CORTO' : 'COMPRA'} ejecutada a ${usd(ps.entrada)} (${usd(ps.cantidad * ps.entrada)} USDT), stop ${usd(ps.stop)}` });
        }
      }
      if (r.ultimaVela > prev.senalCompra) {
        for (const c of r.senalesPendientes) {
          const que = c.lado === 'corto' ? 'SEÑAL DE VENTA EN CORTO. Vender en corto' : 'SEÑAL DE COMPRA. Comprar';
          eventos.push({ modo: cuenta, texto: `🔔 ${corto(c.moneda)}: ${que} en la siguiente apertura (≈ ${usd(c.precio)}), stop ≈ ${usd(c.stop)}, si alcanza el efectivo` });
        }
        for (const v of r.salidasPendientes) {
          eventos.push({ modo: cuenta, texto: `🔔 ${corto(v.moneda)}: SEÑAL DE SALIDA (${v.motivo}). Cerrar en la siguiente apertura` });
        }
      }
      avisados[clave] = {
        ops: ops.length,
        entradas: { ...prev.entradas, ...Object.fromEntries(r.posiciones.map((ps) => [ps.moneda, ps.tiempoEntrada])) },
        senalCompra: r.ultimaVela,
        senalVenta: r.ultimaVela,
      };

      const estado = `${r.posiciones.length} posiciones` +
        (r.senalesPendientes.length ? ` | ${r.senalesPendientes.length} señales de entrada` : '') +
        (r.salidasPendientes.length ? ` | ${r.salidasPendientes.length} salidas mañana` : '');
      filasHist.push([ahora.toISOString(), fecha(r.ultimaVela), `CARTERA(${Object.keys(series).length})`, est, modo + sufijo,
        r.capitalFinal.toFixed(2), (r.capitalFinal / r.capitalInicial - 1).toFixed(5), ops.length, `"${estado}"`].join(','));
      if (!esPrueba) {
        const csv = ['moneda,tipo,entrada,salida,precio_entrada,precio_salida,pnl_usdt,pnl_pct,motivo',
          ...ops.map((o) => [o.moneda, o.lado, fecha(o.entradaTiempo), fecha(o.salidaTiempo), o.entrada.toPrecision(8), o.salida.toPrecision(8),
            o.pnlUSDT.toFixed(4), (o.pnlPct * 100).toFixed(3), o.motivo].join(','))].join('\n');
        fs.writeFileSync(path.join(DIR, `operaciones_${cuenta}.csv`), csv);
      }
    }
  }
  out('');
  out(`TOTAL de las ${nCuentas} cuentas: ${usd(totalAhora)} USDT de ${usd(totalIni)} (${pct(totalAhora / totalIni - 1)})`);
  out('Recuerda: es dinero ficticio. Compara estos resultados con el backtest antes de usar dinero real.');

  const texto = lineas.join('\n');
  console.log(texto);
  if (!esPrueba) {
    fs.writeFileSync(ARCH_REPORTE, texto + '\n');
    const cabecera = 'corrida_utc,ultima_vela,moneda,estrategia,modo,valor_usdt,rendimiento,operaciones,estado';
    // historial de una versión anterior (sin columna estrategia): se guarda aparte
    if (fs.existsSync(ARCH_HISTORIAL) && !fs.readFileSync(ARCH_HISTORIAL, 'utf8').startsWith(cabecera)) {
      fs.renameSync(ARCH_HISTORIAL, path.join(DIR, 'historial_anterior.csv'));
    }
    if (!fs.existsSync(ARCH_HISTORIAL)) fs.writeFileSync(ARCH_HISTORIAL, cabecera + '\n');
    fs.appendFileSync(ARCH_HISTORIAL, filasHist.join('\n') + '\n');

    // ---- aviso por Telegram (solo si hubo novedades) ----
    if (eventos.length && telegram.activo()) {
      const grupos = new Map(); // mismo evento en varias cuentas -> una sola línea
      for (const e of eventos) grupos.set(e.texto, [...(grupos.get(e.texto) || []), e.modo]);
      const cuerpo = [...grupos].map(([t, modos]) => `${t}\n   cuentas: ${modos.join(', ')}`).join('\n\n');
      const total = `Total ${nCuentas} cuentas: ${usd(totalAhora)} USDT (${pct(totalAhora / totalIni - 1)})`;
      try {
        await telegram.enviar(`📊 cripto-bot (paper, dinero ficticio)\n\n${cuerpo}\n\n${total}`);
        console.log('\nAviso enviado por Telegram.');
      } catch (e) {
        console.log(`\nNo se pudo enviar el aviso por Telegram: ${e.message}`);
        return guardarAvisos(avisados, false); // no marcar como avisado: se reintenta mañana
      }
    }
    guardarAvisos(avisados, true);
  }
}

function guardarAvisos(avisados, ok) {
  if (ok) fs.writeFileSync(ARCH_AVISOS, JSON.stringify(avisados, null, 2));
}

main().catch(async (e) => {
  console.error('Error:', e.message);
  // dejar constancia del error para revisarlo después (la tarea corre sin ventana)
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.appendFileSync(path.join(DIR, 'errores.log'), `${new Date().toISOString()} ${e.stack || e.message}\n`);
  } catch {}
  try { await telegram.enviar(`⚠️ cripto-bot: la corrida del paper trading falló.\n${e.message}`); } catch {}
  process.exit(1);
});
