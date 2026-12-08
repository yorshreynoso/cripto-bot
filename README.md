# cripto-bot — Fase 1: Backtest

Simula una estrategia de compra en spot sobre datos reales de Binance, **con comisiones**, para saber si gana o pierde ANTES de usar dinero.

## Instalar y correr

```bash
npm install          # instala ccxt
npm test             # pruebas sin internet (deben pasar todas)
npm run backtest     # descarga 4 años de velas (4h, 1d) y corre todo (tarda unos minutos la 1a vez)
```

Opciones:

```bash
node backtest.js --moneda SOL/USDT     # solo una moneda
node backtest.js --tf 1h               # solo una temporalidad
node backtest.js --sin-descarga        # usar los datos ya guardados en data/
```

Los datos se guardan en `data/` (se vuelven a descargar si tienen más de 24 h).
El detalle de cada operación queda en `resultados/*.csv` (se abre en Excel).

## La estrategia

**Compra** (al cierre de una vela; se ejecuta en la apertura de la siguiente):
1. Tendencia alcista obligatoria: EMA 50 > EMA 200 y precio > EMA 50.
2. Filtro diario obligatorio (`filtroDiario`): el último cierre diario completo debe estar arriba de la EMA 200 diaria. Las velas diarias se arman con las mismas velas descargadas; se usa solo el último día ya cerrado (nada del futuro). Los primeros ~200 días de historia sirven solo para calcular esa EMA.
3. Y al menos 2 de 3 confirmaciones:
   - Rebote de RSI: en las últimas 5 velas bajó de 45 y ahora sube.
   - Vela alcista: envolvente alcista o martillo.
   - Volumen > 1.2 veces su promedio de 20 velas.

**Tamaño de la compra:** se arriesga 1% del capital. Si el stop está lejos, compra menos; si está cerca, compra más (máx. 95% del capital).

**Salidas** (se prueban las 3):
| Modo | Cómo vende |
|---|---|
| `fijo` | Stop loss en entrada − 1.5×ATR. Objetivo en 2R (ganar el doble de lo arriesgado). |
| `trailing` | Mismo stop inicial. Al ganar 1R el stop sube a la entrada. Después el stop sigue al máximo (máximo − 2×ATR) y nunca baja. Vende también si hay envolvente bajista o cierre bajo la EMA 50. Sin objetivo fijo. |
| `mixto` | Como trailing, pero además vende si llega a 3R. |

Todos los números se cambian en `config.js`.

## Estrategias (`estrategias` en config.js)
Todas las de esta tabla usan el mismo filtro de fondo (precio > EMA 200 y filtro diario), el mismo stop inicial, tamaño de posición y comisiones. Lo que cambia es cuándo compran y cuándo salen por "reversa" (en los modos `trailing` y `mixto`).

| Estrategia | Compra cuando… | Salida por reversa |
|---|---|---|
| `retroceso` | la original de arriba (RSI + vela + volumen) | envolvente bajista o cierre bajo EMA 50 |
| `macd` | la línea MACD (12, 26) cruza hacia arriba su señal (9) | MACD cruza hacia abajo su señal |
| `ruptura` | cierra arriba del máximo de las 20 velas anteriores | cierra debajo del mínimo de las 10 velas anteriores |
| `cruceEMA` | la EMA 20 cruza hacia arriba la EMA 50 | la EMA 20 cruza hacia abajo la EMA 50 |

Los parámetros son los "de libro" y **no** se optimizaron a propósito.

### Patrones de gráfico (`src/patrones.js`)
Se detectan con reglas exactas sobre los precios, no con imágenes. Los parámetros están en `patrones` dentro de `config.js` y se fijaron antes de ver resultados.

| Estrategia | Compra cuando… | Vende en corto cuando… (solo en la cartera) | Filtro de tendencia |
|---|---|---|---|
| `dobles` | doble suelo: cierra arriba del máximo entre los dos mínimos | doble techo: el espejo | No (es un patrón de cambio de tendencia) |
| `triangulos` | triángulo ascendente o simétrico: cierra arriba de la línea del techo | descendente o simétrico: cierra debajo de la línea del piso | Sí |
| `banderas` | subida de 5 ATR o más, pausa corta y cierre arriba de la pausa | el espejo | Sí |

El stop y los modos de salida son los de siempre. La salida por reversa es el canal de 10 velas de `ruptura` o el patrón contrario.

Resultado de la cartera (2022 a noviembre de 2026, velas diarias):

| Estrategia | Ops | F. de beneficio | Anual | Max caída |
|---|---|---|---|---|
| `triangulos-trailing` | 52 | 1.79 | 3.2% | 10.7% |
| `triangulos-mixto` | 52 | 1.50 | 2.0% | 10.9% |
| `triangulos-fijo` | 52 | 0.98 | −0.1% | 9.5% |
| `dobles` (las 3 salidas) | 104–106 | 0.75–0.91 | −3.9% a −0.9% | 19–29% |
| `banderas` (las 3 salidas) | 8 | 0.39–0.70 | −0.6% a −0.3% | 4–5% |
| `ruptura-trailing` (referencia) | 445 | 1.23 | 7.5% | 25.8% |

- Con cortos, ningún patrón pasa de un factor de beneficio de 1.06.
- `triangulos-trailing` y `triangulos-mixto` pasan los filtros de abajo, pero con pocas operaciones y después de probar 18 variantes: puede ser suerte.
- Los patrones no están en el paper trading.

```bash
node backtest.js --estrategia triangulos --tf 1d
```

### Estrategias de libros (modo de salida `propia`)
Usan sus propias reglas de salida y de tamaño de posición, tal como las publicaron sus autores:

| Estrategia | Fuente | Regla | Stop | Tamaño |
|---|---|---|---|---|
| `tendenciaSMA` | Meb Faber, *A Quantitative Approach to Tactical Asset Allocation* | Al inicio de cada mes: invertido si precio > media 200; si no, efectivo | La propia regla | Todo el capital |
| `rsi2` | Connors y Álvarez, *Short Term Trading Strategies That Work* | Precio > media 200 y RSI(2) < 10; vender al cerrar > media 5 | La propia regla | Todo el capital |
| `tortugas` | Curtis Faith, *Way of the Turtle* (Sistema 2) | Romper máximo de 55; salir al romper mínimo de 20 | 2 ATR | 1% de riesgo |

### Métricas
`Anual` (CAGR), `Sharpe` y `Sortino` (ganancia por unidad de riesgo; >1 es muy bueno), `Calmar` (ganancia anual / peor caída), `Meses +/−` (% de meses con ganancia / con pérdida) y `Expos.` (% del tiempo invertido).

### Acciones y ETFs
```bash
npm run acciones                 # tickers de `acciones` en config.js (datos de Yahoo Finance, 10 años)
node acciones.js --ticker MSFT   # otro ticker
```

```bash
node backtest.js --estrategia ruptura --tf 1d   # solo una estrategia y temporalidad
```

### Cartera y momentum
```bash
npm run cartera                   # ~20 cripto compartiendo un solo capital + momentum, vs comprar y aguantar
npm run cartera -- --acciones     # Global Equities Momentum (Antonacci) con SPY / VEU / AGG / BIL
```
- **Cartera** (`cartera` en config.js): la estrategia corre en todas las monedas a la vez con un solo capital. Cada operación arriesga 1% del total, con máximo 10 posiciones y 20% por moneda, como operaban las Tortugas.
- **Momentum** (`momentum` en config.js): cada inicio de mes se queda con las 3 monedas que más subieron en 12 meses, solo si subieron.
- **GEM:** si el S&P 500 le ganó a los T-bills en 12 meses, se queda con el más fuerte entre EE. UU. e internacional; si no, compra bonos.

Resultados (noviembre 2026):

| Estrategia | Anual | Max caída |
|---|---|---|
| Cartera `ruptura-trailing` | 7.5% | 26% |
| Cartera `tortugas` | 8.5% | 41% |
| Comprar y aguantar BTC | 4.9% | 67% |
| Momentum cripto | pierde en todas las variantes | |
| GEM | 7.8% | |
| Comprar y aguantar SPY | 14.0% | |
| 60/40 | 9.2% | 22% |

Las carteras cripto se midieron de 2022 a 2026; GEM, SPY y 60/40, de 2013 a 2026.

#### Ventas en corto (`+cortos`)
La cartera también puede vender en corto, es decir, ganar cuando el precio baja. Las reglas son el espejo de las de compra:
- **`ruptura`:** vende en corto al cerrar debajo del mínimo de 20 días, con el precio bajo la EMA 200 y bajo la EMA 200 diaria. Recompra al cerrar arriba del máximo de 10 días.
- **`tortugas`:** vende en corto al romper el mínimo de 55 días y recompra al romper el máximo de 20.

Cómo se simula: como futuros sin apalancamiento, con las mismas comisiones que spot y sin contar el *funding*, que normalmente cobran los cortos. `npm run cartera` muestra cada estrategia con y sin cortos, y su rendimiento año por año.

Resultado (2022 a 2026):

| Estrategia | Con cortos | Sin cortos |
|---|---|---|
| `ruptura-fijo` | 14.6% anual, caída de 43% | 3.8% anual |
| `ruptura-mixto` | 11.6% anual | 6.6% anual |
| `ruptura-trailing` | 9.9% anual | 7.5% anual |
| `tortugas` | **empeora** | |

- Con cortos, `ruptura` deja de perder en 2022.
- La caída máxima sube de ~25% a ~40%.
- La mayor parte de la ganancia de los cortos vino de 2026, así que falta confirmarla en vivo.
- Para hacerlo con dinero real se necesita una cuenta de futuros.

#### Tope de cortos simultáneos (`maxCortos`)
Las cripto se mueven casi juntas, así que 10 cortos a la vez son casi una sola apuesta grande. `npm run cartera` compara los topes de `cartera.topesCortos` (config.js) en `ruptura`. En el paper trading hay dos cuentas con tope de 5 (`-max5`) junto a las originales sin tope.

Resultado (2022 al 7 de diciembre de 2026), anual / caída máxima:

| Máx. cortos | `fijo` | `trailing` | `mixto` |
|---|---|---|---|
| sin cortos | 3.5% / 29% | 7.3% / 26% | 6.4% / 23% |
| 3 | 13.1% / 27% | 9.6% / 22% | 12.0% / 23% |
| 5 | 16.3% / 26% | 9.9% / 29% | 12.4% / 28% |
| 7 | 16.2% / 30% | 13.0% / 32% | 14.8% / 31% |
| 10 (sin tope) | 17.2% / 43% | 10.8% / 38% | 12.2% / 38% |

- Cualquiera de los tres topes baja la caída máxima en las 3 salidas.
- Con solo los últimos 4 años de datos la mejora es menor: en `fijo`, el tope de 5 baja la caída de 29% a 25% y el rendimiento total de 158% a 122%.
- Estos números terminan justo después de la caída de diciembre de 2026, que favorece a los cortos. Por eso "sin tope" sale mejor que en la tabla anterior, que llega a noviembre.

### Scalping (descartado)
En noviembre de 2026 se probó scalping en futuros en velas de 5m y 1m, con apalancamiento de 10x y 25x. **Las 30 combinaciones quebraron, aun arriesgando solo 1%.**
- **Sin costos**, las estrategias quedaban en empate (factor de beneficio ~1).
- **Las comisiones** costaban 0.4–1.6R por operación.

Por eso se quitó del proyecto.

## Supuestos del simulador (conservadores a propósito)
- Comisión 0.1% + deslizamiento 0.05% en cada compra y cada venta.
- Si en una vela se tocan el stop y el objetivo, se asume que fue primero el stop.
- Si el precio abre por debajo del stop, se vende a ese precio (peor), no al stop.
- La prueba `npm test` verifica que las señales no usan datos del futuro.

## Cómo decidir si pasamos a la fase 2 (paper trading)
Una combinación moneda + temporalidad + salida es candidata solo si cumple **todo**:
- Factor de beneficio > 1.3
- Al menos ~30 operaciones (con menos puede ser suerte)
- Gana en la 1a mitad **y** en la 2a mitad del año
- La máxima caída es algo que aguantarías con dinero real

Ojo: no ajustes los parámetros muchas veces hasta que "salga bien". Eso solo memoriza el pasado y falla en vivo.

## Fase 2: paper trading automático
Cuentas con dinero ficticio que siguen el mercado real desde el día en que lo activas. La configuración está en `paper` dentro de `config.js` Por defecto son 14 cuentas en velas de 1d:
- **8 cuentas individuales:** BTC y PAXG, cada una con `ruptura` en sus 3 modos de salida y con `tortugas`.
- **6 cuentas de cartera** sobre las 21 monedas de `cartera.universo`, cada una con un solo capital:
  - `ruptura-trailing`
  - `tortugas`
  - `ruptura-trailing+cortos`
  - `ruptura-fijo+cortos`
  - `ruptura-trailing+cortos-max5` y `ruptura-fijo+cortos-max5`: igual que las dos anteriores, con máximo 5 cortos a la vez. Se agregaron el 2026-12-08, así que sus días anteriores son recalculados.

```bash
node paper.js                        # corre una vez (la 1a vez fija la fecha de inicio = hoy)
node paper.js --desde 2026-06-01     # PRUEBA: como si hubieras empezado esa fecha (no guarda nada)
node paper.js --reiniciar            # empezar de cero hoy
```

Usa el mismo simulador que el backtest: cada corrida recalcula todo desde la fecha de inicio, así que si la PC estuvo apagada unos días se pone al día sola.

**Automático (Windows):**
```powershell
powershell -ExecutionPolicy Bypass -File programar-tarea.ps1          # corre solo cada día, 20 min después del cierre diario
powershell -ExecutionPolicy Bypass -File programar-tarea.ps1 -Quitar  # quitar la tarea
```

Archivos en `paper/`: `reporte.txt` (estado actual y órdenes para mañana), `historial.csv` (una línea por cuenta por día), `operaciones_*.csv`, `salida.log` y `errores.log`.

## Estructura
```
config.js            parámetros
backtest.js          programa principal
src/datos.js         descarga de Binance (ccxt)
src/indicadores.js   EMA, RSI, ATR, SMA
src/velas.js         patrones de velas
src/patrones.js      patrones de gráfico (dobles, triángulos, banderas)
src/estrategia.js    reglas de compra y de reversa
src/backtest.js      simulador
src/reporte.js       métricas
src/cartera.js       simulador de cartera (varias monedas, un capital) y rotación mensual
cartera.js           programa de cartera y momentum
test/pruebas.js      pruebas sin internet
```
