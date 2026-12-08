// Descarga velas históricas de Binance (datos públicos, no necesitas cuenta ni API key)
// y las guarda en la carpeta data/ para no volver a descargarlas.

const fs = require('fs');
const path = require('path');
const ccxt = require('ccxt');

const DIR = path.join(__dirname, '..', 'data');

function archivo(moneda, tf, dias) {
  return path.join(DIR, `${moneda.replace('/', '-')}_${tf}_${dias}d.json`);
}

// maxEdadHoras: si los datos guardados son más viejos que esto, se vuelven a descargar
// (paper trading usa 0 para tener siempre la última vela cerrada).
async function obtenerVelas(moneda, tf, dias, { exchangeId = 'binance', soloCache = false, maxEdadHoras = 24, silencioso = false } = {}) {
  const ruta = archivo(moneda, tf, dias);
  if (fs.existsSync(ruta)) {
    const edadHoras = (Date.now() - fs.statSync(ruta).mtimeMs) / 3.6e6;
    if (edadHoras < maxEdadHoras || soloCache) return JSON.parse(fs.readFileSync(ruta, 'utf8'));
  }
  if (soloCache) throw new Error(`No hay datos guardados para ${moneda} ${tf} (${ruta})`);

  const ex = new ccxt[exchangeId]({ enableRateLimit: true });
  const msVela = ex.parseTimeframe(tf) * 1000;
  let desde = Date.now() - dias * 24 * 3600 * 1000;
  const velas = [];
  const escribir = (t) => { if (!silencioso) process.stdout.write(t); };
  escribir(`  Descargando ${moneda} ${tf}...`);
  while (desde < Date.now() - msVela) {
    const lote = await ex.fetchOHLCV(moneda, tf, desde, 1000);
    if (!lote.length) break;
    for (const [time, open, high, low, close, volume] of lote) {
      if (!velas.length || time > velas[velas.length - 1].time) velas.push({ time, open, high, low, close, volume });
    }
    desde = lote[lote.length - 1][0] + msVela;
    escribir('.');
  }
  // La última vela todavía no cierra: la quitamos para no usar datos incompletos
  if (velas.length && velas[velas.length - 1].time + msVela > Date.now()) velas.pop();
  escribir(` ${velas.length} velas\n`);

  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(ruta, JSON.stringify(velas));
  return velas;
}

module.exports = { obtenerVelas, archivo, DIR };
