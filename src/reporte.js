// Métricas para saber si una estrategia sirve o no.

// Estadísticas de una curva de capital [{ time, valor, dentro? }] — las que usan los
// profesionales para comparar estrategias:
//   anual (CAGR)  rendimiento compuesto por año
//   sharpe        rendimiento / volatilidad, anualizado (tasa libre de riesgo = 0)
//   sortino       como Sharpe, pero solo castiga la volatilidad a la BAJA
//   meses         % de meses con ganancia y con pérdida (el resto: sin movimiento)
//   exposicion    % del tiempo con dinero invertido
function estadisticasCurva(curva) {
  const vacio = { anual: 0, sharpe: 0, sortino: 0, mesesGan: 0, mesesPer: 0, peorMes: 0, exposicion: 0, anios: 0 };
  if (curva.length < 3) return vacio;
  const anios = (curva[curva.length - 1].time - curva[0].time) / (365.25 * 864e5);
  if (anios <= 0) return vacio;
  const total = curva[curva.length - 1].valor / curva[0].valor;
  const anual = Math.pow(total, 1 / anios) - 1;

  const rets = [];
  for (let k = 1; k < curva.length; k++) rets.push(curva[k].valor / curva[k - 1].valor - 1);
  const porAnio = rets.length / anios;
  const media = rets.reduce((a, r) => a + r, 0) / rets.length;
  const desv = Math.sqrt(rets.reduce((a, r) => a + (r - media) ** 2, 0) / rets.length);
  const desvBaja = Math.sqrt(rets.reduce((a, r) => a + Math.min(r, 0) ** 2, 0) / rets.length);
  const sharpe = desv > 0 ? (media / desv) * Math.sqrt(porAnio) : 0;
  const sortino = desvBaja > 0 ? (media / desvBaja) * Math.sqrt(porAnio) : 0;

  // valor al cierre de cada mes
  const finDeMes = [];
  for (const p of curva) {
    const d = new Date(p.time);
    const clave = d.getUTCFullYear() * 12 + d.getUTCMonth();
    if (finDeMes.length && finDeMes[finDeMes.length - 1].clave === clave) finDeMes[finDeMes.length - 1].valor = p.valor;
    else finDeMes.push({ clave, valor: p.valor });
  }
  const retMes = [];
  for (let k = 1; k < finDeMes.length; k++) retMes.push(finDeMes[k].valor / finDeMes[k - 1].valor - 1);
  const umbral = 1e-9;
  const mesesGan = retMes.length ? retMes.filter((r) => r > umbral).length / retMes.length : 0;
  const mesesPer = retMes.length ? retMes.filter((r) => r < -umbral).length / retMes.length : 0;
  const peorMes = retMes.length ? Math.min(...retMes) : 0;

  const conDentro = curva.filter((p) => p.dentro !== undefined);
  const exposicion = conDentro.length ? conDentro.filter((p) => p.dentro).length / conDentro.length : 1;

  return { anual, sharpe, sortino, mesesGan, mesesPer, peorMes, exposicion, anios };
}

function maxCaida(curva) {
  let pico = -Infinity, maxDD = 0;
  for (const p of curva) {
    pico = Math.max(pico, p.valor);
    maxDD = Math.max(maxDD, (pico - p.valor) / pico);
  }
  return maxDD;
}

// Las mismas estadísticas para "comprar y aguantar" (desde la vela inicio)
function estadisticasBuyHold(velas, inicio) {
  const curva = velas.slice(inicio).map((v) => ({ time: v.time, valor: v.close }));
  const est = estadisticasCurva(curva);
  return { ...est, maxDrawdown: maxCaida(curva), calmar: est.anual / (maxCaida(curva) || 1) };
}

function metricas(res, velas, cfg) {
  const ops = res.operaciones;
  const ganadoras = ops.filter((o) => o.pnlUSDT > 0);
  const perdedoras = ops.filter((o) => o.pnlUSDT <= 0);
  const sumaG = ganadoras.reduce((a, o) => a + o.pnlUSDT, 0);
  const sumaP = -perdedoras.reduce((a, o) => a + o.pnlUSDT, 0);

  // Máxima caída desde un pico (drawdown)
  const maxDD = maxCaida(res.curva);

  // Estadísticas sobre el periodo en que la estrategia puede operar (sin el "calentamiento"
  // de la EMA 200), para compararlas de forma justa con comprar y aguantar.
  // curva[k] corresponde a velas[k + 1]
  const est = estadisticasCurva(res.curva.slice(Math.max(0, cfg.emaLenta - 1)));

  // Comparación: comprar al inicio y no hacer nada (buy & hold)
  const inicio = velas[cfg.emaLenta]?.close ?? velas[0].close;
  const fin = velas[velas.length - 1].close;
  const buyHold = fin / inicio - 1;

  // Estabilidad: ¿ganó en la primera mitad y también en la segunda?
  const tMedio = (velas[0].time + velas[velas.length - 1].time) / 2;
  const sumaPeriodo = (f) => ops.filter(f).reduce((a, o) => a + o.pnlUSDT, 0) / res.capitalInicial;

  const meses = (velas[velas.length - 1].time - velas[0].time) / (30 * 24 * 3600 * 1000);

  return {
    operaciones: ops.length,
    porMes: ops.length / meses,
    aciertos: ops.length ? ganadoras.length / ops.length : 0,
    factorBeneficio: sumaP > 0 ? sumaG / sumaP : (sumaG > 0 ? Infinity : 0),
    rPromedio: ops.length ? ops.reduce((a, o) => a + o.r, 0) / ops.length : 0,
    rendimiento: res.capitalFinal / res.capitalInicial - 1,
    gananciaMXN: (res.capitalFinal - res.capitalInicial) * cfg.tipoCambio,
    maxDrawdown: maxDD,
    buyHold,
    mitad1: sumaPeriodo((o) => o.entradaTiempo < tMedio),
    mitad2: sumaPeriodo((o) => o.entradaTiempo >= tMedio),
    ...est,
    calmar: maxDD > 0 ? est.anual / maxDD : 0,
  };
}

const pct = (x) => (x * 100).toFixed(1) + '%';
const num = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '∞');

function fila(moneda, tf, modo, m, estrategia) {
  return {
    Moneda: moneda,
    TF: tf,
    ...(estrategia ? { Estrategia: estrategia } : {}),
    Salida: modo,
    Ops: m.operaciones,
    'Ops/mes': num(m.porMes, 1),
    Aciertos: pct(m.aciertos),
    'F.Benef': num(m.factorBeneficio),
    'R prom': num(m.rPromedio),
    Rendim: pct(m.rendimiento),
    Anual: pct(m.anual),
    'Gan MXN': Math.round(m.gananciaMXN),
    'Max caída': pct(m.maxDrawdown),
    Sharpe: num(m.sharpe),
    'Meses +/−': `${Math.round(m.mesesGan * 100)}/${Math.round(m.mesesPer * 100)}`,
    'Expos.': pct(m.exposicion),
    '1a mitad': pct(m.mitad1),
    '2a mitad': pct(m.mitad2),
    'Buy&Hold': pct(m.buyHold),
  };
}

function operacionesCSV(ops) {
  const cab = 'entrada_fecha,salida_fecha,precio_entrada,precio_salida,stop_inicial,pnl_usdt,pnl_pct,r,velas,motivo';
  const filas = ops.map((o) => [
    new Date(o.entradaTiempo).toISOString(), new Date(o.salidaTiempo).toISOString(),
    o.entrada.toFixed(6), o.salida.toFixed(6), o.stopInicial.toFixed(6),
    o.pnlUSDT.toFixed(4), (o.pnlPct * 100).toFixed(3), o.r.toFixed(3), o.velas, o.motivo,
  ].join(','));
  return [cab, ...filas].join('\n');
}

module.exports = { metricas, fila, operacionesCSV, estadisticasCurva, estadisticasBuyHold, maxCaida };
