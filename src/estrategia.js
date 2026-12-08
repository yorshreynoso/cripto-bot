// Calcula indicadores y decide, vela por vela, si hay señal de COMPRA.
// La decisión en la vela i usa solo información disponible al CIERRE de la vela i.
// La compra se ejecuta en la APERTURA de la vela i+1 (como pasaría en la vida real).

const { ema, rsi, atr, sma, macd, canal } = require('./indicadores');
const { envolventeAlcista, envolventeBajista, martillo } = require('./velas');
const { detectarPatrones } = require('./patrones');

const DIA = 24 * 3600 * 1000;

// Para cada vela, regresa el cierre y la EMA del último DÍA COMPLETO (UTC) al
// momento del cierre de esa vela. Las velas diarias se arman con las mismas velas
// de entrada, así no hay que descargar nada más y no se usa información futura.
function tendenciaDiaria(velas, periodo) {
  const n = velas.length;
  const cierreDia = new Array(n).fill(NaN);
  const emaDia = new Array(n).fill(NaN);
  if (n < 2) return { cierreDia, emaDia };

  // duración de una vela = la menor separación entre las primeras velas
  let msVela = Infinity;
  for (let i = 1; i < Math.min(n, 20); i++) msVela = Math.min(msVela, velas[i].time - velas[i - 1].time);

  const dias = []; // { dia, close } en orden
  for (const v of velas) {
    const d = Math.floor(v.time / DIA);
    if (dias.length && dias[dias.length - 1].dia === d) dias[dias.length - 1].close = v.close;
    else dias.push({ dia: d, close: v.close });
  }
  const emaD = ema(dias.map((x) => x.close), periodo);

  let k = -1;
  for (let i = 0; i < n; i++) {
    // último día que ya terminó cuando cierra la vela i
    const completo = Math.floor((velas[i].time + msVela) / DIA) - 1;
    while (k + 1 < dias.length && dias[k + 1].dia <= completo) k++;
    if (k >= 0) {
      cierreDia[i] = dias[k].close;
      emaDia[i] = emaD[k];
    }
  }
  return { cierreDia, emaDia };
}

function prepararIndicadores(velas, cfg) {
  const cierres = velas.map((v) => v.close);
  const diario = cfg.filtroDiario ? tendenciaDiaria(velas, cfg.emaDiaria) : null;
  const m = macd(cierres, cfg.macdRapida, cfg.macdLenta, cfg.macdSenal);
  const entrada = canal(velas, cfg.rupturaEntrada);
  const salida = canal(velas, cfg.rupturaSalida);
  const c55 = canal(velas, 55);
  const c20 = canal(velas, 20);
  const atrs = atr(velas, cfg.atrPeriodo);
  let patrones = null;
  return {
    // patrones de gráfico: se calculan solo si alguna estrategia los pide
    get patrones() { return patrones || (patrones = detectarPatrones(velas, atrs, cfg.patrones)); },
    emaRapida: ema(cierres, cfg.emaRapida),
    emaMedia: ema(cierres, cfg.emaMedia),
    emaLenta: ema(cierres, cfg.emaLenta),
    rsi: rsi(cierres, cfg.rsiPeriodo),
    atr: atrs,
    volProm: sma(velas.map((v) => v.volume), cfg.volumenPeriodo),
    cierreDia: diario ? diario.cierreDia : null,
    emaDia: diario ? diario.emaDia : null,
    macd: m.linea,
    macdSenal: m.senal,
    maxEntrada: entrada.maximo,
    minSalida: salida.minimo,
    // para las estrategias de libros
    sma200: sma(cierres, 200),
    sma5: sma(cierres, 5),
    rsi2: rsi(cierres, 2),
    max55: c55.maximo,
    min20: c20.minimo,
    // espejo para ventas en corto
    minEntrada: entrada.minimo,
    maxSalida: salida.maximo,
    min55: c55.minimo,
    max20: c20.maximo,
  };
}

// ¿La vela i es la primera de un mes nuevo? (solo mira la vela anterior: sin datos futuros)
const mesUTC = (t) => new Date(t).getUTCMonth();
const inicioDeMes = (velas, i) => i > 0 && mesUTC(velas[i].time) !== mesUTC(velas[i - 1].time);

// Filtro de tendencia de fondo (común a todas las estrategias): el precio está arriba
// de la EMA 200 de esta temporalidad y, si está activo, del filtro diario.
// Sin datos suficientes, no se compra.
function tendenciaDeFondo(velas, ind, i, cfg) {
  if (i < cfg.emaLenta + 1 || [ind.emaLenta[i], ind.atr[i]].some(Number.isNaN)) return false;
  if (velas[i].close <= ind.emaLenta[i]) return false;
  if (ind.emaDia && !(ind.cierreDia[i] > ind.emaDia[i])) return false;
  return true;
}

// Espejo para ventas en corto: el precio está DEBAJO de la EMA 200 y, si el filtro
// diario está activo, el último cierre diario está debajo de la EMA 200 diaria.
function tendenciaBajista(velas, ind, i, cfg) {
  if (i < cfg.emaLenta + 1 || [ind.emaLenta[i], ind.atr[i]].some(Number.isNaN)) return false;
  if (velas[i].close >= ind.emaLenta[i]) return false;
  if (ind.emaDia && !(ind.cierreDia[i] < ind.emaDia[i])) return false;
  return true;
}

const cruzaArriba =(a, b, i) => a[i - 1] <= b[i - 1] && a[i] > b[i];
const cruzaAbajo = (a, b, i) => a[i - 1] >= b[i - 1] && a[i] < b[i];

// Estrategia a partir de un patrón de gráfico (src/patrones.js).
//  Sale con el mismo canal de 10 velas que "ruptura" (así la comparación mide la ENTRADA)
//  o si aparece el patrón contrario.
//  conTendencia: triángulos y banderas son de continuación y exigen tendencia a favor.
//  Los dobles son de CAMBIO de tendencia: exigirla los eliminaría casi todos.
function estrategiaPatron(tipo, conTendencia) {
  const listo = (ind, i, cfg) => i >= cfg.emaLenta + 1 && !Number.isNaN(ind.atr[i]);
  return {
    compra: (velas, ind, i, cfg) => listo(ind, i, cfg) && ind.patrones.alcista[tipo][i] &&
      (!conTendencia || tendenciaDeFondo(velas, ind, i, cfg)),
    reversa: (velas, ind, i) => velas[i].close < ind.minSalida[i] || ind.patrones.bajista[tipo][i],
    corto: (velas, ind, i, cfg) => listo(ind, i, cfg) && ind.patrones.bajista[tipo][i] &&
      (!conTendencia || tendenciaBajista(velas, ind, i, cfg)),
    reversaCorto: (velas, ind, i) => velas[i].close > ind.maxSalida[i] || ind.patrones.alcista[tipo][i],
  };
}

// =====================================================================
//  ESTRATEGIAS. Cada una define:
//   compra(velas, ind, i, cfg)  -> true si al cierre de la vela i hay señal de compra
//   reversa(velas, ind, i, cfg) -> true si al cierre de la vela i hay que salir
//  (la reversa se usa en los modos de salida "trailing" y "mixto")
// =====================================================================
const ESTRATEGIAS = {
  // La original: retroceso dentro de tendencia + 2 de 3 confirmaciones
  retroceso: {
    compra: (velas, ind, i, cfg) => evaluarCompra(velas, ind, i, cfg).compra,
    reversa: (velas, ind, i) => senalReversa(velas, ind, i),
  },

  // MACD cruza hacia arriba su línea de señal = el impulso cambia a alcista
  macd: {
    compra: (velas, ind, i, cfg) =>
      tendenciaDeFondo(velas, ind, i, cfg) && cruzaArriba(ind.macd, ind.macdSenal, i),
    reversa: (velas, ind, i) => cruzaAbajo(ind.macd, ind.macdSenal, i),
  },

  // Ruptura: cierra arriba del máximo de las últimas N velas (nuevo máximo)
  ruptura: {
    compra: (velas, ind, i, cfg) =>
      tendenciaDeFondo(velas, ind, i, cfg) && !Number.isNaN(ind.maxEntrada[i]) && velas[i].close > ind.maxEntrada[i],
    reversa: (velas, ind, i) => velas[i].close < ind.minSalida[i],
    // en corto (solo en la cartera): cierra debajo del mínimo de 20 en tendencia bajista;
    // se recompra al cerrar arriba del máximo de 10
    corto: (velas, ind, i, cfg) =>
      tendenciaBajista(velas, ind, i, cfg) && !Number.isNaN(ind.minEntrada[i]) && velas[i].close < ind.minEntrada[i],
    reversaCorto: (velas, ind, i) => velas[i].close > ind.maxSalida[i],
  },

  // Cruce de medias: la EMA rápida (20) cruza hacia arriba la media (50)
  cruceEMA: {
    compra: (velas, ind, i, cfg) =>
      tendenciaDeFondo(velas, ind, i, cfg) && cruzaArriba(ind.emaRapida, ind.emaMedia, i),
    reversa: (velas, ind, i) => cruzaAbajo(ind.emaRapida, ind.emaMedia, i),
  },

  // Patrones de gráfico: compra con la versión alcista, corto (solo cartera) con la bajista
  dobles: estrategiaPatron('dobles', false),        // doble suelo / doble techo
  triangulos: estrategiaPatron('triangulos', true), // ascendente o simétrico / descendente o simétrico
  banderas: estrategiaPatron('banderas', true),     // bandera alcista / bajista

  // ===================================================================
  //  ESTRATEGIAS DE LIBROS — reglas originales, sin optimizar.
  //  Usan solo el modo de salida "propia": sus propias reglas de salida y tamaño.
  //   stopATR: stop inicial en ATRs (null = sin stop fijo; la regla de salida hace de stop)
  //   tamano:  'completo' = todo el capital | 'riesgo' = arriesgar riesgoPorOperacion
  // ===================================================================

  // Meb Faber, "A Quantitative Approach to Tactical Asset Allocation" (2007):
  // revisar UNA vez al mes; si el precio está arriba de su media de 10 meses (~200 días),
  // estar 100% invertido; si está abajo, 100% en efectivo.
  tendenciaSMA: {
    modos: ['propia'], stopATR: null, tamano: 'completo',
    compra: (velas, ind, i) => inicioDeMes(velas, i) && velas[i].close > ind.sma200[i],
    reversa: (velas, ind, i) => inicioDeMes(velas, i) && velas[i].close < ind.sma200[i],
  },

  // Larry Connors y César Álvarez, "Short Term Trading Strategies That Work" (2008):
  // en tendencia alcista (precio > media de 200), comprar cuando el RSI de 2 días cae
  // debajo de 10 (caída fuerte de corto plazo) y vender al cerrar arriba de la media de 5.
  // Connors no usa stop fijo: en sus pruebas los stops empeoraban el resultado.
  rsi2: {
    modos: ['propia'], stopATR: null, tamano: 'completo',
    compra: (velas, ind, i) => !Number.isNaN(ind.sma200[i]) && velas[i].close > ind.sma200[i] && ind.rsi2[i] < 10,
    reversa: (velas, ind, i) => velas[i].close > ind.sma5[i],
  },

  // Tortugas, Sistema 2 (Curtis Faith, "Way of the Turtle", 2007):
  // comprar al romper el máximo de 55 días, stop a 2 ATR ("2N"), salir al romper
  // el mínimo de 20 días. Tamaño por riesgo (las Tortugas arriesgaban ~1-2% por operación).
  tortugas: {
    modos: ['propia'], stopATR: 2, tamano: 'riesgo',
    compra: (velas, ind, i) => !Number.isNaN(ind.max55[i]) && !Number.isNaN(ind.atr[i]) && velas[i].close > ind.max55[i],
    reversa: (velas, ind, i) => velas[i].close < ind.min20[i],
    // las Tortugas operaban también en corto: romper el mínimo de 55, salir al romper el máximo de 20
    corto: (velas, ind, i) => !Number.isNaN(ind.min55[i]) && !Number.isNaN(ind.atr[i]) && velas[i].close < ind.min55[i],
    reversaCorto: (velas, ind, i) => velas[i].close > ind.max20[i],
  },
};

// Modos de salida que aplican a una estrategia
const modosDe = (nombre, cfg) => ESTRATEGIAS[nombre].modos || cfg.modosSalida;

// Regresa { compra: bool, detalle: {...} } para la vela i (estrategia "retroceso")
function evaluarCompra(velas, ind, i, cfg) {
  const v = velas[i];
  const prev = velas[i - 1];
  const detalle = {};
  if (i < cfg.emaLenta + 1 || [ind.emaLenta[i], ind.rsi[i], ind.atr[i], ind.volProm[i]].some(Number.isNaN)) {
    return { compra: false, detalle: { motivo: 'sin datos suficientes' } };
  }

  // 1) Filtro de tendencia (obligatorio): solo compramos a favor de una tendencia alcista
  detalle.tendencia = ind.emaMedia[i] > ind.emaLenta[i] && v.close > ind.emaMedia[i];

  // 1b) Filtro diario (obligatorio si está activo): tendencia de fondo alcista.
  // Sin suficientes días para la EMA diaria, no se compra.
  if (ind.emaDia) {
    detalle.tendenciaDiaria = !Number.isNaN(ind.emaDia[i]) && ind.cierreDia[i] > ind.emaDia[i];
    detalle.tendencia = detalle.tendencia && detalle.tendenciaDiaria;
  }

  // 2) Rebote de RSI: en las últimas velas el RSI bajó del umbral (retroceso) y ahora sube
  let minRsi = Infinity;
  for (let k = i - cfg.rsiVentana; k < i; k++) minRsi = Math.min(minRsi, ind.rsi[k]);
  detalle.reboteRSI = minRsi < cfg.rsiUmbral && ind.rsi[i] > ind.rsi[i - 1];

  // 3) Vela alcista: envolvente alcista o martillo
  detalle.velaAlcista = envolventeAlcista(prev, v) || martillo(v);

  // 4) Volumen alto
  detalle.volumenAlto = v.volume > cfg.volumenFactor * ind.volProm[i];

  detalle.confirmaciones = [detalle.reboteRSI, detalle.velaAlcista, detalle.volumenAlto].filter(Boolean).length;
  const compra = detalle.tendencia && detalle.confirmaciones >= cfg.confirmacionesMinimas;
  return { compra, detalle };
}

// Señal de reversa (para salir antes): envolvente bajista, o cierre debajo de la EMA media
// (la EMA rápida se cruza demasiado seguido en 15m y sacaría de operaciones buenas).
function senalReversa(velas, ind, i) {
  return envolventeBajista(velas[i - 1], velas[i]) || velas[i].close < ind.emaMedia[i];
}

module.exports = { prepararIndicadores, evaluarCompra, senalReversa, tendenciaDiaria, ESTRATEGIAS, modosDe };
