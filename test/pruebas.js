// Pruebas sin internet: genera precios sintéticos y verifica que todo funcione
// y que la estrategia NO use datos del futuro.
//   node test/pruebas.js

const assert = require('assert');
// Los datos sintéticos son de ~1 mes: el filtro diario con EMA 200 nunca dejaría comprar.
// Por eso aquí se prueba sin filtro, y el filtro diario se prueba aparte (sección 5).
const cfg = { ...require('../config'), filtroDiario: false };
const { ema, rsi, atr, sma } = require('../src/indicadores');
const { prepararIndicadores, evaluarCompra, tendenciaDiaria } = require('../src/estrategia');
const { backtest } = require('../src/backtest');
const { metricas } = require('../src/reporte');

// Generador pseudoaleatorio con semilla (para que las pruebas den siempre lo mismo)
function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function velasSinteticas(n, seed = 42) {
  const r = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  let precio = 100, tendencia = 0;
  const velas = [];
  for (let i = 0; i < n; i++) {
    if (i % 500 === 0) tendencia = (r() - 0.45) * 0.002; // cambios de régimen
    const open = precio;
    const close = open * (1 + tendencia + normal() * 0.006);
    const high = Math.max(open, close) * (1 + Math.abs(normal()) * 0.003);
    const low = Math.min(open, close) * (1 - Math.abs(normal()) * 0.003);
    velas.push({ time: 1.7e12 + i * 900000, open, high, low, close, volume: 100 + r() * 100 });
    precio = close;
  }
  return velas;
}

// 1) Indicadores
assert.deepStrictEqual(sma([1, 2, 3, 4], 2).slice(1), [1.5, 2.5, 3.5]);
assert.strictEqual(ema([1, 2, 3, 4, 5], 3)[2], 2);
const v = velasSinteticas(3000);
const r = rsi(v.map((x) => x.close), 14).filter((x) => !Number.isNaN(x));
assert(r.every((x) => x >= 0 && x <= 100), 'RSI fuera de rango');
assert(atr(v, 14).filter((x) => !Number.isNaN(x)).every((x) => x > 0), 'ATR inválido');
console.log('✓ indicadores');

// 2) Sin lookahead: cambiar el FUTURO no debe cambiar las señales del PASADO
const corte = 2000;
const futuroDistinto = v.slice(0, corte + 1).concat(velasSinteticas(1000, 999).map((x, k) => ({ ...x, time: v[corte].time + (k + 1) * 900000 })));
const ind1 = prepararIndicadores(v, cfg);
const ind2 = prepararIndicadores(futuroDistinto, cfg);
for (let i = 1; i <= corte; i++) {
  assert.strictEqual(evaluarCompra(v, ind1, i, cfg).compra, evaluarCompra(futuroDistinto, ind2, i, cfg).compra, `lookahead en vela ${i}`);
}
console.log('✓ sin datos del futuro en las señales');

// 3) Backtest corre en los 3 modos y la contabilidad cuadra
for (const modo of cfg.modosSalida) {
  const res = backtest(v, cfg, modo);
  const suma = res.operaciones.reduce((a, o) => a + o.pnlUSDT, 0);
  assert(Math.abs(res.capitalInicial + suma - res.capitalFinal) < 1e-6, 'la contabilidad no cuadra');
  for (const o of res.operaciones) {
    assert(o.salidaTiempo >= o.entradaTiempo, 'salida antes de entrada');
    if (o.motivo === 'stop loss') assert(o.r > -1.6, `pérdida mayor a la esperada: ${o.r}`);
  }
  const m = metricas(res, v, cfg);
  console.log(`✓ backtest ${modo.padEnd(8)} ops=${m.operaciones} aciertos=${(m.aciertos * 100).toFixed(0)}% rend=${(m.rendimiento * 100).toFixed(1)}% caída=${(m.maxDrawdown * 100).toFixed(1)}%`);
}

// 4) Con precios aleatorios SIN ventaja, las comisiones deberían hacer perder en promedio
let total = 0;
for (let s = 1; s <= 20; s++) total += backtest(velasSinteticas(4000, s * 7), cfg, 'fijo').capitalFinal;
console.log(`✓ promedio en 20 mercados aleatorios: ${((total / 20 / (cfg.capitalMXN / cfg.tipoCambio) - 1) * 100).toFixed(2)}% (los datos sintéticos tienen ligera tendencia alcista; solo es prueba de funcionamiento)`);

// 5) Filtro diario
{
  // 5a) Con velas de 15m: el valor diario solo cambia cuando termina un día UTC
  const td = tendenciaDiaria(v, 5);
  const DIA = 864e5;
  for (let i = 1; i < v.length; i++) {
    const cambioDeDia = Math.floor((v[i].time + 900000) / DIA) !== Math.floor((v[i - 1].time + 900000) / DIA);
    if (!cambioDeDia && !Number.isNaN(td.cierreDia[i - 1])) {
      assert.strictEqual(td.cierreDia[i], td.cierreDia[i - 1], `el cierre diario cambió a media jornada (vela ${i})`);
    }
  }
  // el cierre diario de la vela que cierra el día es el close de esa misma vela
  for (let i = 0; i < v.length; i++) {
    if ((v[i].time + 900000) % DIA === 0) assert.strictEqual(td.cierreDia[i], v[i].close, 'cierre diario mal tomado');
  }

  // 5b) Sin lookahead con el filtro activo
  const cfgD = { ...cfg, filtroDiario: true, emaDiaria: 10 };
  const i1 = prepararIndicadores(v, cfgD);
  const i2 = prepararIndicadores(futuroDistinto, cfgD);
  let conFiltro = 0, sinFiltro = 0;
  for (let i = 1; i <= corte; i++) {
    const a = evaluarCompra(v, i1, i, cfgD).compra;
    assert.strictEqual(a, evaluarCompra(futuroDistinto, i2, i, cfgD).compra, `lookahead del filtro diario en vela ${i}`);
    if (a) conFiltro++;
    if (evaluarCompra(v, ind1, i, cfg).compra) sinFiltro++;
  }
  assert(conFiltro <= sinFiltro, 'el filtro diario debería reducir (o igualar) las señales');
  console.log(`✓ filtro diario sin datos del futuro (señales: ${sinFiltro} sin filtro → ${conFiltro} con filtro)`);
}

// 6) Todas las estrategias: sin lookahead y el backtest cuadra
{
  const { ESTRATEGIAS, modosDe } = require('../src/estrategia');
  const { macd } = require('../src/indicadores');
  const mc = macd(v.map((x) => x.close));
  assert(mc.senal.filter((x) => !Number.isNaN(x)).length > 2900, 'MACD sin valores');
  for (const [nombre, est] of Object.entries(ESTRATEGIAS)) {
    let senales = 0;
    for (let i = 1; i <= corte; i++) {
      const a = est.compra(v, ind1, i, cfg);
      assert.strictEqual(a, est.compra(futuroDistinto, ind2, i, cfg), `lookahead en ${nombre}, vela ${i}`);
      assert.strictEqual(est.reversa(v, ind1, i, cfg), est.reversa(futuroDistinto, ind2, i, cfg), `lookahead en reversa de ${nombre}, vela ${i}`);
      if (a) senales++;
    }
    for (const modo of modosDe(nombre, cfg)) {
      const res = backtest(v, cfg, modo, nombre);
      const suma = res.operaciones.reduce((s, o) => s + o.pnlUSDT, 0);
      assert(Math.abs(res.capitalInicial + suma - res.capitalFinal) < 1e-6, `contabilidad de ${nombre}`);
      // nunca se invierte más del capital permitido
      for (const p of res.curva) assert(p.valor > 0, `capital negativo en ${nombre}`);
      if (ESTRATEGIAS[nombre].tamano === 'completo' && res.operaciones.length) {
        const m = metricas(res, v, cfg);
        assert(m.exposicion > 0 && m.exposicion <= 1, `exposición inválida en ${nombre}`);
      }
    }
    console.log(`✓ estrategia ${nombre.padEnd(9)} sin datos del futuro (${senales} señales)`);
  }
}

// 7) Métricas de curva con casos conocidos
{
  const { estadisticasCurva } = require('../src/reporte');
  const DIA = 864e5;
  // crece 10% anual exacto, valor diario sin ruido
  const curva = [];
  for (let d = 0; d <= 730; d++) curva.push({ time: Date.UTC(2020, 0, 1) + d * DIA, valor: 100 * Math.pow(1.1, d / 365.25), dentro: d % 2 === 0 });
  const e = estadisticasCurva(curva);
  assert(Math.abs(e.anual - 0.1) < 0.002, `CAGR esperado 10%, salió ${e.anual}`);
  assert(e.mesesGan === 1 && e.mesesPer === 0, 'todos los meses deberían ser positivos');
  assert(Math.abs(e.exposicion - 0.5) < 0.01, 'exposición esperada ~50%');
  console.log('✓ métricas: CAGR, meses positivos y exposición');
}

// 8) Cartera y rotación: la contabilidad cuadra y el momentum no ve el futuro
{
  const { carteraSenales, rotacion, momentumTop, partesIguales } = require('../src/cartera');
  const DIA = 864e5;
  // 4 "monedas" diarias de ~3 años, con distinta semilla
  const diarias = (seed) => velasSinteticas(1100, seed).map((x, k) => ({ ...x, time: Date.UTC(2020, 0, 1) + k * DIA }));
  const series = { A: diarias(11), B: diarias(22), C: diarias(33), D: diarias(44).slice(300) }; // D empieza después
  const desde = Date.UTC(2021, 1, 1);
  const cuadra = (res, nombre) => {
    const suma = res.operaciones.reduce((s, o) => s + o.pnlUSDT, 0);
    assert(Math.abs(res.capitalInicial + suma - res.capitalFinal) < 1e-6, `contabilidad de ${nombre}`);
    assert(res.curva.every((p) => p.valor > 0 && p.invertido >= 0 && p.invertido <= 1 + 1e-9), `curva inválida en ${nombre}`);
  };
  for (const [e, m] of [['tortugas', 'propia'], ['ruptura', 'trailing'], ['ruptura', 'fijo']]) {
    const res = carteraSenales(series, cfg, e, m, { desde, maxPosiciones: 3, maxPorPosicion: 0.4 });
    cuadra(res, `cartera ${e}-${m}`);
    assert(res.operaciones.every((o) => o.entradaTiempo >= desde && o.salidaTiempo >= o.entradaTiempo), 'operación fuera de fecha');
  }
  cuadra(rotacion(series, cfg, momentumTop(series, 3, 2), { desde }), 'momentum');
  cuadra(rotacion(series, cfg, partesIguales(series), { desde }), 'partes iguales');

  // cambiar el futuro no cambia la decisión de momentum tomada antes del corte
  const corteT = Date.UTC(2021, 6, 15);
  const alterado = Object.fromEntries(Object.entries(series).map(([n, v]) => [n, v.map((x) => (x.time > corteT ? { ...x, close: x.close * 3 } : x))]));
  for (let t = desde; t <= corteT; t += 7 * DIA) {
    assert.deepStrictEqual(momentumTop(series, 3, 2)(t), momentumTop(alterado, 3, 2)(t), 'lookahead en momentum');
  }
  console.log('✓ cartera y rotación: contabilidad y sin datos del futuro');
}

// 9) Ventas en corto en la cartera
{
  const { ESTRATEGIAS } = require('../src/estrategia');
  const { carteraSenales } = require('../src/cartera');
  const DIA = 864e5;
  // las reglas de corto no ven el futuro
  for (const nombre of ['ruptura', 'tortugas', 'dobles', 'triangulos', 'banderas']) {
    for (let i = 1; i <= corte; i++) {
      assert.strictEqual(ESTRATEGIAS[nombre].corto(v, ind1, i, cfg), ESTRATEGIAS[nombre].corto(futuroDistinto, ind2, i, cfg), `lookahead en corto de ${nombre}`);
      assert.strictEqual(ESTRATEGIAS[nombre].reversaCorto(v, ind1, i, cfg), ESTRATEGIAS[nombre].reversaCorto(futuroDistinto, ind2, i, cfg), `lookahead en reversaCorto de ${nombre}`);
    }
  }
  // contabilidad con cortos
  const diarias = (seed) => velasSinteticas(1100, seed).map((x, k) => ({ ...x, time: Date.UTC(2020, 0, 1) + k * DIA }));
  const series = { A: diarias(5), B: diarias(6), C: diarias(7) };
  for (const [e, m] of [['tortugas', 'propia'], ['ruptura', 'trailing'], ['ruptura', 'mixto'],
    ['dobles', 'fijo'], ['triangulos', 'trailing'], ['banderas', 'mixto']]) {
    const res = carteraSenales(series, cfg, e, m, { cortos: true, maxPosiciones: 3, maxPorPosicion: 0.4 });
    const suma = res.operaciones.reduce((s, o) => s + o.pnlUSDT, 0);
    assert(Math.abs(res.capitalInicial + suma - res.capitalFinal) < 1e-6, `contabilidad con cortos ${e}-${m}`);
    assert(res.curva.every((p) => p.valor > 0), 'valor negativo con cortos');
  }
  // tope de cortos: nunca hay más de maxCortos abiertos; 0 = sin cortos; sin valor = igual que antes
  {
    const muchas = Object.fromEntries([1, 2, 3, 4, 5, 6].map((s) => [`M${s}`, diarias(s * 13)]));
    const correr = (op) => carteraSenales(muchas, cfg, 'ruptura', 'fijo', { maxPosiciones: 6, ...op });
    // entradas en la apertura y salidas durante la vela: en la apertura de t siguen abiertos los que salen en t
    // por stop u objetivo (los de "reversa" salen antes de entrar, pero el modo fijo no la usa)
    const maxAbiertos = (ops) => {
      const cs = ops.filter((o) => o.lado === 'corto');
      return Math.max(0, ...cs.map((a) => cs.filter((b) => b.entradaTiempo <= a.entradaTiempo && b.salidaTiempo >= a.entradaTiempo).length));
    };
    const libre = correr({ cortos: true });
    assert(maxAbiertos(libre.operaciones) > 2, 'la prueba necesita más de 2 cortos a la vez');
    assert.strictEqual(maxAbiertos(correr({ cortos: true, maxCortos: 2 }).operaciones), 2, 'no respetó el tope de cortos');
    assert.deepStrictEqual(correr({ cortos: true, maxCortos: 6 }).operaciones, libre.operaciones, 'un tope igual a maxPosiciones no debería cambiar nada');
    assert(correr({ cortos: true, maxCortos: 0 }).operaciones.every((o) => o.lado === 'largo'), 'con tope 0 no debería haber cortos');
  }
  // en un mercado que solo baja, los cortos ganan y las compras no se activan
  const bajada = [];
  for (let k = 0; k < 400; k++) {
    const o = 100 * Math.pow(0.99, k);
    bajada.push({ time: Date.UTC(2020, 0, 1) + k * DIA, open: o, high: o * 1.003, low: o * 0.985, close: o * 0.99, volume: 1 });
  }
  const r = carteraSenales({ X: bajada }, cfg, 'tortugas', 'propia', { cortos: true });
  assert(r.operaciones.length > 0 && r.operaciones.every((o) => o.lado === 'corto'), 'debería operar solo en corto');
  assert(r.capitalFinal > r.capitalInicial, 'en un mercado que solo baja, los cortos deberían ganar');
  const sinCortos = carteraSenales({ X: bajada }, cfg, 'tortugas', 'propia', { cortos: false });
  assert.strictEqual(sinCortos.operaciones.length, 0, 'sin cortos no debería operar en un mercado que solo baja');
  console.log(`✓ cortos: sin datos del futuro, contabilidad, ganan en mercado bajista (+${((r.capitalFinal / r.capitalInicial - 1) * 100).toFixed(1)}%)`);
}

// 10) Patrones de gráfico: dibujos conocidos
{
  const { detectarPatrones, voltear } = require('../src/patrones');
  // une los puntos [vela, precio] con rectas y arma velas chicas alrededor
  const dibujar = (puntos) => {
    const c = [];
    for (let k = 1; k < puntos.length; k++) {
      const [x0, y0] = puntos[k - 1], [x1, y1] = puntos[k];
      for (let x = x0; x < x1; x++) c.push(y0 + ((y1 - y0) * (x - x0)) / (x1 - x0));
    }
    c.push(puntos[puntos.length - 1][1]);
    return c.map((close, k) => {
      const open = k ? c[k - 1] : close;
      return { time: k * 864e5, open, close, high: Math.max(open, close) + 0.2, low: Math.min(open, close) - 0.2, volume: 1 };
    });
  };
  const detectar = (velas) => detectarPatrones(velas, atr(velas, cfg.atrPeriodo), cfg.patrones);
  const indices = (a) => a.flatMap((x, i) => (x ? [i] : []));
  const casos = {
    dobles: dibujar([[0, 130], [30, 100], [42, 112], [54, 100.3], [75, 120]]),
    triangulos: dibujar([[0, 90], [20, 110], [30, 98], [40, 110], [48, 104], [56, 109], [58, 108.5], [62, 114]]),
    banderas: dibujar([[0, 100], [25, 100.5], [32, 120], [41, 116], [46, 123]]),
  };
  for (const [tipo, velas] of Object.entries(casos)) {
    const d = detectar(velas);
    const s = indices(d.alcista[tipo]);
    assert(s.length >= 1, `no detectó ${tipo}`);
    assert.strictEqual(indices(d.bajista[tipo]).length, 0, `${tipo}: vio la versión bajista en un dibujo alcista`);
    // de cabeza, el mismo dibujo es el patrón bajista, en la misma vela
    const inv = detectar(voltear(velas).map((v) => ({ ...v, open: v.open + 300, high: v.high + 300, low: v.low + 300, close: v.close + 300 })));
    assert.deepStrictEqual(indices(inv.bajista[tipo]), s, `${tipo}: la versión bajista no es el espejo`);
    // la señal ya existe al cierre de su propia vela, sin ver ninguna vela posterior
    assert(detectar(velas.slice(0, s[0] + 1)).alcista[tipo][s[0]], `${tipo}: la señal depende del futuro`);
  }
  // el segundo mínimo mucho más abajo NO es doble suelo
  const roto = detectar(dibujar([[0, 130], [30, 100], [42, 112], [54, 90], [80, 120]]));
  assert.strictEqual(indices(roto.alcista.dobles).length, 0, 'confundió un mínimo más bajo con doble suelo');
  // una línea recta no tiene patrones
  const recta = detectar(dibujar([[0, 100], [100, 150]]));
  for (const lado of ['alcista', 'bajista']) for (const t of Object.keys(casos)) assert.strictEqual(indices(recta[lado][t]).length, 0, `${t} en una recta`);
  console.log('✓ patrones: doble suelo/techo, triángulos y banderas (dibujos conocidos, espejo y sin datos del futuro)');
}

console.log('\nTodas las pruebas pasaron.');
