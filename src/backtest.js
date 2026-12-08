// Simulador: recorre las velas una por una, como si fuera el tiempo real.
// Supuestos conservadores:
//  - La compra se hace en la apertura de la vela siguiente a la señal.
//  - Si en una misma vela se tocan el stop y el objetivo, se asume que se tocó primero el STOP.
//  - Si el precio abre por debajo del stop (gap), se vende al precio de apertura, no al stop.
//  - Se cobran comisión y deslizamiento al comprar y al vender.

const { prepararIndicadores, ESTRATEGIAS } = require('./estrategia');

// opciones (para paper trading):
//   desde:   timestamp; no se buscan compras en velas anteriores a esta fecha
//   abierto: true = no cerrar la posición al final; regresa la posición abierta y
//            las órdenes pendientes para la siguiente vela
function backtest(velas, cfg, modo, nombreEstrategia = 'retroceso', opciones = {}) {
  const { desde = -Infinity, abierto = false } = opciones;
  const estrategia = ESTRATEGIAS[nombreEstrategia];
  if (!estrategia) throw new Error(`Estrategia desconocida: ${nombreEstrategia}`);
  // modo "propia": salidas y tamaño definidos por la estrategia (estrategias de libros)
  const propia = modo === 'propia';
  const tamano = (propia && estrategia.tamano) || 'riesgo';
  const ind = prepararIndicadores(velas, cfg);
  const costo = cfg.comision + cfg.deslizamiento;
  const capitalInicial = cfg.capitalMXN / cfg.tipoCambio; // en USDT
  let capital = capitalInicial;
  let pos = null; // posición abierta
  let compraPendiente = null; // señal de la vela anterior
  let ventaPendiente = null;
  const operaciones = [];
  const curva = []; // capital vela por vela (para drawdown)

  const cerrar = (i, precioBruto, motivo) => {
    const precio = precioBruto * (1 - cfg.deslizamiento);
    const ingreso = pos.cantidad * precio * (1 - cfg.comision);
    const pnl = ingreso - pos.costoTotal;
    capital += ingreso;
    operaciones.push({
      entradaTiempo: velas[pos.iEntrada].time,
      salidaTiempo: velas[i].time,
      entrada: pos.entrada,
      salida: precio,
      stopInicial: pos.stopInicial,
      pnlUSDT: pnl,
      pnlPct: pnl / pos.costoTotal,
      r: pnl / pos.riesgoUSDT,
      velas: i - pos.iEntrada,
      motivo,
    });
    pos = null;
  };

  for (let i = 1; i < velas.length; i++) {
    const v = velas[i];

    // --- 1) Ejecutar órdenes decididas al cierre de la vela anterior (en la apertura de esta) ---
    if (ventaPendiente && pos) {
      cerrar(i, v.open, ventaPendiente);
      ventaPendiente = null;
    }
    if (compraPendiente && !pos) {
      const entrada = v.open * (1 + cfg.deslizamiento);
      // stop inicial: en modo "propia" lo define la estrategia (null = sin stop fijo;
      // la regla de salida de la estrategia hace de stop)
      const stopATR = propia ? estrategia.stopATR : cfg.stopInicialATR;
      const distStop = stopATR ? stopATR * compraPendiente.atr : null;
      const valido = distStop === null || (distStop > 0 && entrada - distStop > 0);
      if (valido) {
        const stop = distStop === null ? 0 : entrada - distStop;
        const maxCantidad = (capital * cfg.maxCapitalPorOperacion) / (entrada * (1 + cfg.comision));
        // tamaño: "riesgo" = arriesgar riesgoPorOperacion del capital hasta el stop;
        //         "completo" = invertir todo el capital permitido
        const cantidad = tamano === 'completo' || distStop === null
          ? maxCantidad
          : Math.min((capital * cfg.riesgoPorOperacion) / distStop, maxCantidad);
        const costoTotal = cantidad * entrada * (1 + cfg.comision);
        capital -= costoTotal;
        const R = distStop || entrada;
        pos = {
          iEntrada: i, entrada, cantidad, costoTotal, stop, stopInicial: stop, R,
          // lo que se pierde si toca el stop inicial (sin stop: todo lo invertido)
          riesgoUSDT: cantidad * R,
          maximo: entrada,
          objetivo: modo === 'fijo' ? entrada + cfg.objetivoR * R
                  : modo === 'mixto' ? entrada + cfg.objetivoMixtoR * R
                  : Infinity,
        };
      }
    }
    compraPendiente = null;

    // --- 2) Durante la vela: ¿se tocó el stop o el objetivo? ---
    if (pos) {
      if (v.open <= pos.stop) cerrar(i, v.open, 'stop (gap)');
      else if (v.low <= pos.stop) cerrar(i, pos.stop, pos.stop >= pos.entrada ? 'trailing/breakeven' : 'stop loss');
      else if (v.open >= pos.objetivo) cerrar(i, v.open, 'objetivo');
      else if (v.high >= pos.objetivo) cerrar(i, pos.objetivo, 'objetivo');
    }

    // --- 3) Al cierre de la vela: actualizar stop dinámico y buscar señales ---
    if (pos) {
      pos.maximo = Math.max(pos.maximo, v.high);
      if (modo === 'trailing' || modo === 'mixto') {
        // break-even: si ya vamos ganando 1R, el stop sube a la entrada (+ costos)
        if (pos.maximo >= pos.entrada + cfg.breakEvenR * pos.R) {
          pos.stop = Math.max(pos.stop, pos.entrada * (1 + 2 * costo));
        }
        // trailing: el stop sigue al precio máximo, nunca baja
        if (!Number.isNaN(ind.atr[i])) {
          pos.stop = Math.max(pos.stop, pos.maximo - cfg.trailingATR * ind.atr[i]);
        }
      }
      // salida por la regla de la estrategia. En modo "propia" es LA salida y puede
      // dispararse desde la misma vela de entrada; en trailing/mixto es una salida extra.
      const usaReversa = propia || (modo !== 'fijo' && cfg.salidaPorReversa);
      if (usaReversa && (propia ? i >= pos.iEntrada : i > pos.iEntrada) && estrategia.reversa(velas, ind, i, cfg)) {
        ventaPendiente = 'reversa';
      }
    } else if ((i < velas.length - 1 || abierto) && v.time >= desde) {
      if (estrategia.compra(velas, ind, i, cfg)) compraPendiente = { atr: ind.atr[i] };
    }

    curva.push({ time: v.time, valor: capital + (pos ? pos.cantidad * v.close : 0), dentro: !!pos });
  }

  if (abierto) {
    const ultimo = velas[velas.length - 1];
    return {
      operaciones, curva, capitalInicial,
      capitalFinal: capital + (pos ? pos.cantidad * ultimo.close : 0),
      efectivo: capital,
      posicion: pos,
      compraPendiente,
      ventaPendiente: pos ? ventaPendiente : null,
      atrActual: ind.atr[velas.length - 1],
    };
  }

  // cerrar posición abierta al final del periodo
  if (pos) cerrar(velas.length - 1, velas[velas.length - 1].close, 'fin del periodo');
  if (curva.length) curva[curva.length - 1].valor = capital;

  return { operaciones, curva, capitalInicial, capitalFinal: capital };
}

module.exports = { backtest };
