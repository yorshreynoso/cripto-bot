// Avisos por Telegram. La clave y el chat se guardan en telegram.env (fuera de git).
//   npm run telegram:prueba   -> manda un mensaje de prueba
// Si telegram.env no tiene clave, los avisos simplemente se omiten.

const fs = require('fs');
const path = require('path');

const ARCHIVO = path.join(__dirname, '..', 'telegram.env');

function leerConfig() {
  if (!fs.existsSync(ARCHIVO)) return {};
  const cfg = {};
  for (const linea of fs.readFileSync(ARCHIVO, 'utf8').split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m) cfg[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return cfg;
}

function guardarChatId(chatId) {
  const texto = fs.readFileSync(ARCHIVO, 'utf8');
  const nuevo = /^TELEGRAM_CHAT_ID=.*$/m.test(texto)
    ? texto.replace(/^TELEGRAM_CHAT_ID=.*$/m, `TELEGRAM_CHAT_ID=${chatId}`)
    : texto + `\nTELEGRAM_CHAT_ID=${chatId}\n`;
  fs.writeFileSync(ARCHIVO, nuevo);
}

async function api(token, metodo, cuerpo) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo || {}),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`Telegram ${metodo}: ${j.description || r.status}`);
  return j.result;
}

// Busca el chat de quien le escribió al bot (el "hola" del paso 6) y lo guarda.
async function descubrirChatId(token) {
  const updates = await api(token, 'getUpdates', {});
  const conMensaje = updates.filter((u) => u.message && u.message.chat);
  if (!conMensaje.length) {
    throw new Error('Tu bot todavía no tiene mensajes. Abre el chat de tu bot en Telegram, presiona Iniciar y escríbele "hola". Luego vuelve a intentar.');
  }
  const chatId = String(conMensaje[conMensaje.length - 1].message.chat.id);
  guardarChatId(chatId);
  return chatId;
}

const activo = () => Boolean(leerConfig().TELEGRAM_TOKEN);

async function enviar(texto) {
  const cfg = leerConfig();
  const token = cfg.TELEGRAM_TOKEN;
  if (!token) return false; // sin clave: avisos desactivados
  const chatId = cfg.TELEGRAM_CHAT_ID || (await descubrirChatId(token));
  // Telegram acepta hasta 4096 caracteres por mensaje
  for (let i = 0; i < texto.length; i += 4000) {
    await api(token, 'sendMessage', { chat_id: chatId, text: texto.slice(i, i + 4000), disable_web_page_preview: true });
  }
  return true;
}

module.exports = { enviar, activo };

// Ejecutado directamente: mensaje de prueba
if (require.main === module) {
  (async () => {
    if (!activo()) {
      console.log('Falta la clave. Abre telegram.env y pega tu token después de TELEGRAM_TOKEN=');
      process.exit(1);
    }
    await enviar('✅ cripto-bot conectado. Aquí te llegarán los avisos del paper trading (dinero ficticio).');
    console.log(`Mensaje de prueba enviado. Chat guardado en telegram.env (${leerConfig().TELEGRAM_CHAT_ID}).`);
  })().catch((e) => {
    console.error('Error:', e.message);
    process.exit(1);
  });
}
