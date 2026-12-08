// =====================================================================
//  CONFIGURACIÓN — todo lo que puedes ajustar está aquí
// =====================================================================
module.exports = {
  exchange: 'binance',

  // Monedas a probar (pares contra USDT en Binance).
  //  'top' = las `topMonedas` con más volumen en Binance (sin stablecoins).
  //  O una lista fija, por ejemplo: ['BTC/USDT', 'ETH/USDT']
  monedas: ['BTC/USDT', 'PAXG/USDT'],
  topMonedas: 50,
  // Monedas con las que se diseñó la estrategia. En el resumen se separan de las
  // demás ("fuera de muestra"), que son la prueba real de si la estrategia sirve.
  monedasOriginales: ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'PAXG/USDT', 'MANA/USDT', 'XRP/USDT'],
  // Se excluyen stablecoins y "envolturas" de otra moneda (no tienen tendencia propia).
  // Además se excluye cualquier moneda cuyo nombre contenga "USD".
  excluirMonedas: ['DAI', 'EUR', 'EURI', 'AEUR', 'WBTC', 'WBETH', 'BETH', 'BNSOL'],

  // Temporalidades a probar. 15m y 1h se quitaron: con stops tan cerca, las
  // comisiones se comían la ganancia (15m: entre 0.5R y 1.5R por operación).
  temporalidades: ['4h', '1d'],

  // Días de historia para el backtest (4 años, para incluir periodos alcistas y
  // bajistas). Los primeros ~200 días se usan para "calentar" la EMA 200 diaria.
  diasHistoria: 1460,

  // ---------------- Capital ----------------
  capitalMXN: 10000,
  // Tipo de cambio aproximado MXN por USD. AJÚSTALO al valor del día.
  tipoCambio: 18.5,

  // ---------------- Costos ----------------
  comision: 0.001,     // 0.1% por lado (Binance usuario normal). Con BNB: 0.00075

  deslizamiento: 0.0005, // 0.05% de "slippage" por lado (diferencia entre precio esperado y real)

  // ---------------- Riesgo ----------------
  riesgoPorOperacion: 0.01, // arriesgar 1% del capital en cada operación
  maxCapitalPorOperacion: 0.95, // nunca usar más del 95% del capital en una compra

  // ---------------- Indicadores ----------------
  emaRapida: 20,
  emaMedia: 50,
  emaLenta: 200,
  rsiPeriodo: 14,
  rsiUmbral: 45,          // el RSI tuvo que bajar de aquí (retroceso) y ahora sube
  rsiVentana: 5,          // velas hacia atrás para buscar ese retroceso
  atrPeriodo: 14,
  volumenPeriodo: 20,
  volumenFactor: 1.2,     // volumen > 1.2x su promedio = "volumen alto"
  confirmacionesMinimas: 2, // de 3: rebote RSI, vela alcista, volumen alto

  // Filtro de tendencia de fondo: solo comprar si el último cierre DIARIO completo
  // está arriba de su EMA diaria. Evita comprar rebotes dentro de un mercado bajista.
  filtroDiario: true,
  emaDiaria: 200,

  // ---------------- Salidas ----------------
  stopInicialATR: 1.5,    // stop loss inicial = entrada - 1.5 x ATR
  objetivoR: 2,           // modo "fijo": vender al ganar 2 veces lo arriesgado
  objetivoMixtoR: 3,      // modo "mixto": objetivo más lejano + trailing
  breakEvenR: 1,          // al ganar 1R, el stop sube al precio de entrada
  trailingATR: 2,         // trailing stop = máximo alcanzado - 2 x ATR
  salidaPorReversa: true, // vender si aparece vela envolvente bajista o cierre bajo la EMA media (50)

  modosSalida: ['fijo', 'trailing', 'mixto'],

  // ---------------- Estrategias ----------------
  // retroceso = la original (RSI + vela + volumen). Las demás usan parámetros
  // "de libro", SIN optimizar, para no ajustar a la historia.
  // tendenciaSMA (Faber), rsi2 (Connors) y tortugas (Curtis Faith) son de libros y
  // usan sus propias reglas de salida y tamaño (modo de salida "propia").
  estrategias: ['retroceso', 'macd', 'ruptura', 'cruceEMA', 'tendenciaSMA', 'rsi2', 'tortugas',
    'dobles', 'triangulos', 'banderas'],
  macdRapida: 12,
  macdLenta: 26,
  macdSenal: 9,
  rupturaEntrada: 20,  // comprar al cerrar arriba del máximo de las últimas 20 velas
  rupturaSalida: 10,   // salir al cerrar debajo del mínimo de las últimas 10 velas

  // Patrones de gráfico (src/patrones.js). Valores fijados ANTES de ver resultados
  // (2026-12-08); no los ajustes hasta que "salga bien".
  patrones: {
    pivote: 5,              // un máximo/mínimo local lo es frente a 5 velas de cada lado
    maxVelas: 60,           // separación máxima entre los puntos del patrón
    toleranciaATR: 1,       // "al mismo nivel" = a menos de 1 ATR
    dobleMinSeparacion: 10, // velas mínimas entre los dos suelos (o techos)
    dobleAlturaATR: 3,      // del suelo a la línea de cuello, al menos 3 ATR
    tendenciaPrevia: 20,    // velas antes del patrón en las que el precio venía de más arriba
    trianguloMinVelas: 15,
    trianguloAlturaATR: 2,  // ancho mínimo al empezar
    trianguloCierre: 0.75,  // al romper, el ancho es máximo 75% del inicial
    mastilMaxVelas: 10,     // bandera: subida de al menos 5 ATR en máximo 10 velas...
    mastilATR: 5,
    banderaMinVelas: 5,     // ...seguida de una pausa de 5 a 15 velas...
    banderaMaxVelas: 15,
    banderaRetroceso: 0.5,  // ...que devuelve máximo la mitad
  },

  // ---------------- Acciones / ETFs (npm run acciones) ----------------
  // Usa las mismas estrategias y el mismo simulador, con datos de Yahoo Finance.
  // Los valores de aquí reemplazan a los de arriba solo para acciones.
  acciones: {
    tickers: ['VOO', 'QQQ', 'NVDA'], // agrega o quita tickers aquí, p. ej. 'MSFT', 'META'
    anios: 10,
    comision: 0.0025,         // 0.25% por lado (típico casa de bolsa MX vía SIC). AJÚSTALO a la tuya
    deslizamiento: 0.0002,    // 0.02%: VOO es muy líquido
  },

  // ---------------- Cartera y momentum (npm run cartera) ----------------
  // Varias monedas compartiendo el mismo capital, en velas diarias.
  cartera: {
    dias: 2190, // 6 años: el primero sirve de "calentamiento" (momentum de 12 meses)
    // Las ~20 cripto más grandes a inicio de 2021 que siguen en Binance, más PAXG (oro).
    // Ojo: las que desaparecieron (LUNA, FTT...) no se pueden incluir porque Binance
    // ya no tiene sus datos; eso hace que el resultado se vea algo mejor de lo real.
    universo: ['BTC', 'ETH', 'BNB', 'XRP', 'ADA', 'SOL', 'DOGE', 'DOT', 'LTC', 'LINK',
      'BCH', 'XLM', 'TRX', 'ETC', 'ATOM', 'UNI', 'AVAX', 'FIL', 'AAVE', 'ALGO', 'PAXG'],
    maxPosiciones: 10,    // máximo de monedas abiertas a la vez
    maxPorPosicion: 0.2,  // máximo 20% del capital en una sola moneda
    // topes de cortos simultáneos que `npm run cartera` compara en `ruptura` (no afecta al paper trading)
    topesCortos: [3, 5, 7],
    estrategias: [
      { nombre: 'tortugas', modos: ['propia'] },
      { nombre: 'ruptura', modos: ['fijo', 'trailing', 'mixto'] },
      { nombre: 'dobles', modos: ['fijo', 'trailing', 'mixto'] },
      { nombre: 'triangulos', modos: ['fijo', 'trailing', 'mixto'] },
      { nombre: 'banderas', modos: ['fijo', 'trailing', 'mixto'] },
    ],
  },
  momentum: {
    meses: 12,         // el de los libros (Jegadeesh-Titman, Antonacci)
    mesesExtra: [3, 6], // solo para ver si el resultado depende del número elegido
    top: 3,            // cuántas monedas tener a la vez
    // Global Equities Momentum de Antonacci, para acciones (npm run cartera -- --acciones)
    gem: { acciones: 'SPY', internacional: 'VEU', bonos: 'AGG', efectivo: 'BIL', anios: 15 },
  },

  // ---------------- Paper trading (fase 2) ----------------
  // Cuentas con dinero ficticio que siguen el mercado en vivo desde la fecha de inicio
  // (se guarda en paper/inicio.json la primera vez que corre `node paper.js`).
  // Una cuenta por cada moneda x estrategia x modo de salida, cada una con capitalMXN.
  paper: {
    temporalidad: '1d',
    monedas: ['BTC/USDT', 'PAXG/USDT'],
    estrategias: [
      { nombre: 'ruptura', modos: ['fijo', 'trailing', 'mixto'] },
      { nombre: 'tortugas', modos: ['propia'] }, // Curtis Faith, Sistema 2 (agregada 2026-11-26)
    ],
    // Cuentas de CARTERA: un solo capital repartido entre las monedas de `cartera.universo`
    // (mismos límites: maxPosiciones y maxPorPosicion). Agregadas 2026-11-26.
    // cortos: true = también vende en corto (gana cuando el precio baja). Agregadas 2026-11-27.
    cartera: [
      { nombre: 'ruptura', modo: 'trailing' },
      { nombre: 'tortugas', modo: 'propia' },
      { nombre: 'ruptura', modo: 'trailing', cortos: true },
      { nombre: 'ruptura', modo: 'fijo', cortos: true },
      // máximo 5 cortos a la vez, para comparar con las dos de arriba. Agregadas 2026-12-08
      // (sus días del 26-nov al 7-dic son recalculados, no en vivo).
      { nombre: 'ruptura', modo: 'trailing', cortos: true, maxCortos: 5 },
      { nombre: 'ruptura', modo: 'fijo', cortos: true, maxCortos: 5 },
    ],
  },
};
