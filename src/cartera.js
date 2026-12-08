// Simulación de CARTERA: varias monedas compartiendo el mismo capital.
//
//  carteraSenales  cada moneda sigue una estrategia de señales (tortugas, ruptura...)
//                  y cada operación arriesga 1% del capital TOTAL de la cartera.
//                  Es como operaban las Tortugas: muchos mercados a la vez, para que
//                  las pocas tendencias grandes paguen las muchas pérdidas chicas.
//
//  rotacion        una vez al mes se decide qué tener (p. ej. por momentum) y se
//                  rebalancea. `decidir(t)` recibe el cierre del último día del mes
//                  anterior y regresa { nombre: peso }; lo que no se asigna queda en efectivo.
//
// Mismos supuestos que el simulador individual: se decide al cierre, se ejecuta en la
// apertura siguiente, si se tocan stop y objetivo en la misma vela gana el stop, los
// gaps se venden a la apertura, y se cobran comisión y deslizamiento en cada lado.

const { prepararIndicadores, ESTRATEGIAS } = require('./estrategia');

const DIA = 864e5;
const mesUTC = (t) => new Date(t).getUTCMonth();

// Todas las fechas de todas las series, ordenadas
function calendario(series) {
  const s = new Set();
  for (const velas of Object.values(series)) for (const v of velas) s.add(v.time);
  return [...s].sort((a, b) => a - b);
}

function indexar(series) {
  const idx = {};
  for (const [n, velas] of Object.entries(series)) idx[n] = new Map(velas.map((v, i) => [v.time, i]));
  return idx;
}

// índice de la última vela con time <= t (-1 si no hay)
function indiceHasta(velas, t) {
  let lo = 0, hi = velas.length - 1, r = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (velas[m].time <= t) { r = m; lo = m + 1; } else hi = m - 1;
  }
  return r;
}

// Rendimiento de los últimos `dias` días hasta el cierre de la vela en t.
// null si la serie no tiene datos recientes o no tiene tanta historia.
function rendimiento(velas, t, dias) {
  const fin = indiceHasta(velas, t);
  if (fin < 0 || t - velas[fin].time > 5 * DIA) return null;
  const objetivo = velas[fin].time - dias * DIA;
  const ini = indiceHasta(velas, objetivo);
  if (ini < 0 || objetivo - velas[ini].time > 5 * DIA) return null;
  return velas[fin].close / velas[ini].close - 1;
}

// =====================================================================
//  Cartera con estrategia de señales
//  opciones: desde (no operar antes), maxPosiciones, maxPorPosicion (fracción del capital),
//            cortos (true = también vender en corto con estrategia.corto / reversaCorto),
//            maxCortos (máximo de cortos abiertos a la vez; sin valor = solo aplica maxPosiciones),
//            abierto (paper trading: no cerrar al final; regresa posiciones y órdenes pendientes)
//
//  Ventas en corto (como futuros SIN apalancamiento): se aparta como garantía el valor de
//  la posición; se gana lo que el precio baje y se pierde lo que suba, con las mismas
//  comisiones y deslizamiento que una compra. No se cuenta el "funding": en cripto
//  normalmente lo COBRAN los cortos, así que omitirlo es conservador. Si la pérdida se
//  come toda la garantía, la posición se liquida (se pierde la garantía, no más).
// =====================================================================
function carteraSenales(series, cfg, nombreEstrategia, modo, opciones = {}) {
  const { desde = -Infinity, maxPosiciones = 10, maxPorPosicion = 0.2, cortos = false, maxCortos = Infinity, abierto = false } = opciones;
  const estrategia = ESTRATEGIAS[nombreEstrategia];
  if (!estrategia) throw new Error(`Estrategia desconocida: ${nombreEstrategia}`);
  if (cortos && !estrategia.corto) throw new Error(`${nombreEstrategia} no tiene reglas para vender en corto`);
  const propia = modo === 'propia';
  const stopATR = propia ? estrategia.stopATR : cfg.stopInicialATR;
  if (!stopATR) throw new Error(`${nombreEstrategia}: la cartera necesita una estrategia con stop (para medir el riesgo)`);
  const costo = cfg.comision + cfg.deslizamiento;
  const usaReversa = propia || (modo !== 'fijo' && cfg.salidaPorReversa);

  const nombres = Object.keys(series);
  const ind = Object.fromEntries(nombres.map((n) => [n, prepararIndicadores(series[n], cfg)]));
  const idx = indexar(series);
  const tiempos = calendario(series);
  const capitalInicial = cfg.capitalMXN / cfg.tipoCambio;
  let efectivo = capitalInicial;
  const pos = {};   // moneda -> posición abierta (lado 1 = compra, -1 = corto)
  const ult = {};   // último precio conocido de cada moneda (para valuar)
  let senales = []; // señales del cierre anterior
  const salidas = new Map(); // moneda -> motivo
  const operaciones = [];
  const curva = [];
  // lo que vale una posición al precio P (nunca negativo: con margen aislado se pierde la garantía, no más)
  const valorPos = (p, P) => Math.max(0, p.garantia + p.lado * p.cantidad * (P - p.entrada));
  const invertido = () => Object.entries(pos).reduce((a, [n, p]) => a + valorPos(p, ult[n]), 0);

  const cerrar = (n, i, precioBruto, motivo) => {
    const p = pos[n];
    const precio = precioBruto * (1 - p.lado * cfg.deslizamiento);
    const ingreso = Math.max(0, valorPos(p, precio) - p.cantidad * precio * cfg.comision);
    const pnl = ingreso - p.costoTotal;
    efectivo += ingreso;
    operaciones.push({
      moneda: n, lado: p.lado > 0 ? 'largo' : 'corto',
      entradaTiempo: series[n][p.iEntrada].time, salidaTiempo: series[n][i].time,
      entrada: p.entrada, salida: precio, pnlUSDT: pnl, pnlPct: pnl / p.costoTotal, r: pnl / p.riesgoUSDT, motivo,
    });
    delete pos[n];
    salidas.delete(n);
  };

  for (const t of tiempos) {
    // --- 1) Apertura: primero las salidas pendientes (liberan efectivo), luego las entradas ---
    for (const [n, motivo] of [...salidas]) {
      const i = idx[n].get(t);
      if (i !== undefined && pos[n]) cerrar(n, i, series[n][i].open, motivo);
    }
    if (senales.length) {
      const capital = efectivo + invertido(); // valor de la cartera al cierre anterior
      // si hay más señales que dinero, primero las de mayor impulso (movimiento de 20 días)
      senales.sort((a, b) => b.fuerza - a.fuerza);
      for (const s of senales) {
        if (pos[s.n] || Object.keys(pos).length >= maxPosiciones) continue;
        const i = idx[s.n].get(t);
        if (i === undefined) continue;
        const lado = s.lado;
        if (lado < 0 && Object.values(pos).filter((p) => p.lado < 0).length >= maxCortos) continue;
        const entrada = series[s.n][i].open * (1 + lado * cfg.deslizamiento);
        const dist = stopATR * s.atr;
        if (!(dist > 0 && entrada - dist > 0)) continue;
        const porUnidad = entrada * (1 + cfg.comision);
        const cantidad = Math.min(
          (capital * cfg.riesgoPorOperacion) / dist, // 1% del capital TOTAL hasta el stop
          (capital * maxPorPosicion) / porUnidad,    // tope por moneda
          efectivo / porUnidad,                      // lo que alcanza
        );
        if (cantidad * porUnidad < capital * 0.01) continue; // no alcanza el efectivo
        const costoTotal = cantidad * porUnidad;
        efectivo -= costoTotal;
        ult[s.n] = series[s.n][i].open;
        pos[s.n] = {
          lado, iEntrada: i, entrada, cantidad, garantia: cantidad * entrada, costoTotal,
          stop: entrada - lado * dist, R: dist, riesgoUSDT: cantidad * dist, extremo: entrada,
          objetivo: modo === 'fijo' ? entrada + lado * cfg.objetivoR * dist
                  : modo === 'mixto' ? entrada + lado * cfg.objetivoMixtoR * dist
                  : lado * Infinity,
        };
      }
      senales = [];
    }

    // --- 2) Durante la vela y 3) al cierre, moneda por moneda ---
    for (const n of nombres) {
      const i = idx[n].get(t);
      if (i === undefined) continue;
      const v = series[n][i];
      const I = ind[n];
      let p = pos[n];
      if (p) {
        const L = p.lado;
        const enContra = (x, nivel) => (L > 0 ? x <= nivel : x >= nivel);
        const aFavor = (x, nivel) => (L > 0 ? x >= nivel : x <= nivel);
        const peor = L > 0 ? v.low : v.high;
        const mejor = L > 0 ? v.high : v.low;
        if (enContra(v.open, p.stop)) cerrar(n, i, v.open, 'stop (gap)');
        else if (enContra(peor, p.stop)) cerrar(n, i, p.stop, L * (p.stop - p.entrada) >= 0 ? 'trailing/breakeven' : 'stop loss');
        else if (aFavor(v.open, p.objetivo)) cerrar(n, i, v.open, 'objetivo');
        else if (aFavor(mejor, p.objetivo)) cerrar(n, i, p.objetivo, 'objetivo');
      }
      ult[n] = v.close;
      p = pos[n];
      if (p) {
        const L = p.lado;
        p.extremo = L > 0 ? Math.max(p.extremo, v.high) : Math.min(p.extremo, v.low);
        const masProtector = (a, b) => (L > 0 ? Math.max(a, b) : Math.min(a, b));
        if (modo === 'trailing' || modo === 'mixto') {
          if (L * (p.extremo - p.entrada) >= cfg.breakEvenR * p.R) p.stop = masProtector(p.stop, p.entrada * (1 + L * 2 * costo));
          if (!Number.isNaN(I.atr[i])) p.stop = masProtector(p.stop, p.extremo - L * cfg.trailingATR * I.atr[i]);
        }
        const regla = L > 0 ? estrategia.reversa : estrategia.reversaCorto;
        if (usaReversa && (propia ? i >= p.iEntrada : i > p.iEntrada) && regla(series[n], I, i, cfg)) {
          salidas.set(n, 'reversa');
        }
      } else if (t >= desde) {
        const mov20 = i >= 20 ? v.close / series[n][i - 20].close : 1;
        if (estrategia.compra(series[n], I, i, cfg)) senales.push({ n, lado: 1, atr: I.atr[i], fuerza: mov20 });
        else if (cortos && estrategia.corto(series[n], I, i, cfg)) senales.push({ n, lado: -1, atr: I.atr[i], fuerza: 1 / mov20 });
      }
    }

    const inv = invertido();
    curva.push({ time: t, valor: efectivo + inv, invertido: inv / (efectivo + inv), dentro: inv > 0 });
  }

  const tFin = tiempos[tiempos.length - 1];
  if (abierto) {
    const inv = invertido();
    return {
      operaciones, curva, capitalInicial, capitalFinal: efectivo + inv, efectivo,
      posiciones: Object.entries(pos).map(([n, p]) => ({
        moneda: n, lado: p.lado > 0 ? 'largo' : 'corto', entrada: p.entrada, cantidad: p.cantidad,
        stop: p.stop, objetivo: p.objetivo, tiempoEntrada: series[n][p.iEntrada].time, precio: ult[n],
        valor: valorPos(p, ult[n]), va: p.lado * (ult[n] / p.entrada - 1),
      })),
      // señales del último cierre: se ejecutan en la siguiente apertura si alcanza el efectivo
      senalesPendientes: [...senales].sort((a, b) => b.fuerza - a.fuerza).map((s) => ({
        moneda: s.n, lado: s.lado > 0 ? 'largo' : 'corto', precio: ult[s.n], stop: ult[s.n] - s.lado * stopATR * s.atr,
      })),
      salidasPendientes: [...salidas].map(([n, motivo]) => ({ moneda: n, motivo })),
      ultimaVela: tFin,
    };
  }

  // cerrar lo abierto al final del periodo
  for (const n of Object.keys(pos)) {
    const i = indiceHasta(series[n], tFin);
    cerrar(n, i, series[n][i].close, 'fin del periodo');
  }
  if (curva.length) curva[curva.length - 1].valor = efectivo;
  return { operaciones, curva, capitalInicial, capitalFinal: efectivo };
}

// =====================================================================
//  Rotación mensual (momentum, comprar y aguantar, etc.)
//  opciones: desde (no operar antes), umbral (no ajustar diferencias menores a esta
//            fracción del capital, para no pagar comisiones por centavos)
// =====================================================================
function rotacion(series, cfg, decidir, opciones = {}) {
  const { desde = -Infinity, umbral = 0.02 } = opciones;
  const nombres = Object.keys(series);
  const idx = indexar(series);
  const tiempos = calendario(series);
  const capitalInicial = cfg.capitalMXN / cfg.tipoCambio;
  let efectivo = capitalInicial;
  const pos = {}; // nombre -> { cantidad, costo, desde }
  const ult = {};
  const operaciones = [];
  const curva = [];
  let rebalanceos = 0;
  const apertura = (n, t) => { const i = idx[n].get(t); return i === undefined ? ult[n] : series[n][i].open; };

  const vender = (n, cantidad, precioBruto, t, motivo) => {
    const p = pos[n];
    const fraccion = Math.min(1, cantidad / p.cantidad);
    const precio = precioBruto * (1 - cfg.deslizamiento);
    const ingreso = p.cantidad * fraccion * precio * (1 - cfg.comision);
    const costo = p.costo * fraccion;
    efectivo += ingreso;
    operaciones.push({
      moneda: n, entradaTiempo: p.desde, salidaTiempo: t, entrada: p.costo / p.cantidad, salida: precio,
      pnlUSDT: ingreso - costo, pnlPct: (ingreso - costo) / costo, motivo,
    });
    if (fraccion >= 1 - 1e-12) delete pos[n];
    else { p.cantidad *= 1 - fraccion; p.costo -= costo; }
  };
  const comprar = (n, monto, precioBruto, t) => {
    if (!(monto > 0)) return;
    const precio = precioBruto * (1 + cfg.deslizamiento);
    if (!pos[n]) pos[n] = { cantidad: 0, costo: 0, desde: t };
    pos[n].cantidad += monto / (precio * (1 + cfg.comision));
    pos[n].costo += monto;
    efectivo -= monto;
  };

  for (let k = 0; k < tiempos.length; k++) {
    const t = tiempos[k];
    // primera vela de un mes nuevo: decidir con el cierre anterior y operar en esta apertura
    if (k > 0 && t >= desde && mesUTC(t) !== mesUTC(tiempos[k - 1])) {
      const pesos = decidir(tiempos[k - 1]) || {};
      const capital = efectivo + Object.entries(pos).reduce((a, [n, p]) => a + p.cantidad * apertura(n, t), 0);
      let opero = false;
      for (const n of Object.keys(pos)) {
        const actual = pos[n].cantidad * apertura(n, t);
        const meta = (pesos[n] || 0) * capital;
        if (meta === 0) { vender(n, pos[n].cantidad, apertura(n, t), t, 'rotación'); opero = true; }
        else if (actual - meta > umbral * capital) {
          vender(n, pos[n].cantidad * ((actual - meta) / actual), apertura(n, t), t, 'rebalanceo');
          opero = true;
        }
      }
      for (const [n, w] of Object.entries(pesos)) {
        if (!(w > 0) || idx[n].get(t) === undefined) continue;
        const actual = pos[n] ? pos[n].cantidad * apertura(n, t) : 0;
        const falta = w * capital - actual;
        if (falta > umbral * capital) { comprar(n, Math.min(falta, efectivo), apertura(n, t), t); opero = true; }
      }
      if (opero) rebalanceos++;
    }
    for (const n of nombres) { const i = idx[n].get(t); if (i !== undefined) ult[n] = series[n][i].close; }
    const inv = Object.entries(pos).reduce((a, [n, p]) => a + p.cantidad * ult[n], 0);
    curva.push({ time: t, valor: efectivo + inv, invertido: inv / (efectivo + inv), dentro: inv > 0 });
  }

  const tFin = tiempos[tiempos.length - 1];
  for (const n of Object.keys(pos)) vender(n, pos[n].cantidad, ult[n], tFin, 'fin del periodo');
  if (curva.length) curva[curva.length - 1].valor = efectivo;
  return { operaciones, curva, capitalInicial, capitalFinal: efectivo, rebalanceos };
}

// =====================================================================
//  Reglas de decisión para la rotación
// =====================================================================

// Momentum relativo + absoluto (Antonacci, "Dual Momentum Investing", 2014; y el
// estudio de Jegadeesh y Titman, 1993): cada mes, las `top` series que más subieron en
// los últimos `meses`, en partes iguales, pero solo si su rendimiento fue positivo
// (si no, esa parte queda en efectivo).
function momentumTop(series, meses, top) {
  const dias = Math.round(meses * 30.44);
  return (t) => {
    const r = Object.entries(series)
      .map(([n, velas]) => [n, rendimiento(velas, t, dias)])
      .filter(([, x]) => x !== null && x > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, top);
    return Object.fromEntries(r.map(([n]) => [n, 1 / top]));
  };
}

// Global Equities Momentum (Antonacci): si las acciones de EE. UU. rindieron más que los
// CETES de EE. UU. (T-bills) en 12 meses, tener la más fuerte entre EE. UU. e internacional;
// si no, bonos.
function gem(series, { acciones, internacional, bonos, efectivo }, meses = 12) {
  const dias = Math.round(meses * 30.44);
  return (t) => {
    const r = (n) => rendimiento(series[n], t, dias);
    const [rA, rI, rE] = [r(acciones), r(internacional), r(efectivo)];
    if ([rA, rI, rE].some((x) => x === null)) return {};
    if (rA > rE) return { [rA >= rI ? acciones : internacional]: 1 };
    return { [bonos]: 1 };
  };
}

// Comprar y aguantar en partes iguales (rebalanceo mensual) — punto de comparación
function partesIguales(series) {
  return (t) => {
    const vivas = Object.entries(series).filter(([, velas]) => rendimiento(velas, t, 30) !== null).map(([n]) => n);
    return Object.fromEntries(vivas.map((n) => [n, 1 / vivas.length]));
  };
}

module.exports = { carteraSenales, rotacion, momentumTop, gem, partesIguales, rendimiento, indiceHasta, calendario };
