// Lista de monedas a probar: las de mayor volumen en Binance contra USDT.
// Usa datos públicos (no necesitas cuenta ni API key).

const ccxt = require('ccxt');

async function monedasTop(exchangeId, n, excluir = []) {
  const ex = new ccxt[exchangeId]({ enableRateLimit: true });
  const mercados = await ex.loadMarkets();
  const excluidas = new Set(excluir.map((x) => x.toUpperCase()));

  const candidatos = Object.values(mercados).filter((m) =>
    m.spot && m.active && m.quote === 'USDT' &&
    !m.base.includes('USD') &&                  // stablecoins (USDC, FDUSD, TUSD...)
    !excluidas.has(m.base) &&
    !/(UP|DOWN|BULL|BEAR)$/.test(m.base),       // tokens apalancados antiguos
  );

  // se piden todos los precios de una vez (pasar la lista de símbolos hace la URL demasiado larga)
  const tickers = await ex.fetchTickers();
  return candidatos
    .map((m) => ({ simbolo: m.symbol, volumen: tickers[m.symbol]?.quoteVolume || 0 }))
    .sort((a, b) => b.volumen - a.volumen)
    .slice(0, n)
    .map((x) => x.simbolo);
}

module.exports = { monedasTop };
