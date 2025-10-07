// --- Configuration ---
// Ganti dengan token bot Telegram Anda
const BOT_TOKEN = "YOUR_TELEGRAM_BOT_TOKEN";
// Ganti dengan URL worker proxy Anda
const PROXY_WORKER_URL = "https://your-proxy-worker-url.workers.dev";

const TELEGRAM_API_URL = `https://api.telegram.org/bot${BOT_TOKEN}`;
// Sumber data untuk daftar negara dan proxy
const KV_PRX_URL = "https://raw.githubusercontent.com/FoolVPN-ID/Nautica/main/kvProxyList.json";
const PRX_BANK_URL = "https://raw.githubusercontent.com/FoolVPN-ID/Nautica/main/proxyList.txt";

/**
 * Helper function untuk mendapatkan emoji bendera dari kode ISO negara.
 */
function getFlagEmoji(isoCode) {
  if (!isoCode || isoCode.length !== 2) return '🏳️';
  const codePoints = isoCode.toUpperCase().split("").map(char => 127397 + char.charCodeAt(0));
  return String.fromCodePoint(...codePoints);
}

/**
 * Mengambil daftar negara yang tersedia dari sumber data.
 */
async function getAvailableCountries() {
    try {
        const response = await fetch(KV_PRX_URL);
        if (response.ok) return Object.keys(await response.json()).sort();
    } catch (error) { console.error("Error fetching country list:", error); }
    return [];
}

/**
 * Mengambil daftar ISP unik untuk negara tertentu.
 */
async function getIspsForCountry(countryCode) {
    try {
        const response = await fetch(PRX_BANK_URL);
        if (response.ok) {
            const lines = (await response.text()).split('\n').filter(Boolean);
            const isps = new Set(lines.map(line => line.split(','))
                .filter(parts => parts.length >= 4 && parts[2] === countryCode)
                .map(parts => parts[3]));
            return Array.from(isps).sort();
        }
    } catch (error) { console.error(`Error fetching ISP list for ${countryCode}:`, error); }
    return [];
}

/**
 * Menghasilkan satu link akun berdasarkan pilihan pengguna.
 */
async function generateAccountLink(country, isp, protocol, security) {
    // Backend menggunakan 'vmess', jadi kita petakan 'vless' ke 'vmess'
    const apiProtocol = protocol === 'vless' ? 'vmess' : 'trojan';
    const apiPort = security === 'tls' ? '443' : '80';
    const readableIsp = isp.replace(/_/g, ' ');

    const apiUrl = `${PROXY_WORKER_URL}/api/v1/sub?cc=${country}&vpn=${apiProtocol}&port=${apiPort}&limit=250`;

    try {
        const response = await fetch(apiUrl);
        if (!response.ok) return { error: `API Error: ${response.status}` };

        const results = (await response.text()).split('\n');
        for (const link of results) {
            // Mencari ISP di dalam nama (hash) dari link
            if (link.includes(encodeURIComponent(readableIsp))) {
                return { data: link };
            }
        }
        return { error: `Tidak ada server aktif yang ditemukan untuk ${readableIsp} di negara ${country}\\. Silakan coba ISP atau negara lain\\.` };
    } catch (e) {
        return { error: `Gagal menghubungi server backend\\. ${e.message}` };
    }
}


/**
 * Mengatur webhook untuk bot Telegram secara dinamis.
 */
async function setWebhook(request) {
  const workerUrl = new URL(request.url);
  const webhookUrl = `https://${workerUrl.hostname}/${BOT_TOKEN}`;
  const setWebhookUrl = `${TELEGRAM_API_URL}/setWebhook?url=${webhookUrl}`;
  const response = await fetch(setWebhookUrl);
  const responseData = await response.json();

  if (responseData.ok) return new Response(`Webhook successfully set to ${webhookUrl}`, { status: 200 });
  return new Response(`Failed to set webhook: ${responseData.description}`, { status: 500 });
}

/**
 * Mengirim atau mengedit pesan di Telegram dengan opsi, termasuk inline keyboard.
 */
async function sendOrEditMessage(chatId, text, options = {}, messageId = null) {
  const url = `${TELEGRAM_API_URL}/${messageId ? 'editMessageText' : 'sendMessage'}`;
  const payload = { chat_id: chatId, text: text, parse_mode: 'MarkdownV2', ...options };
  if (messageId) payload.message_id = messageId;

  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/**
 * Menjawab callback query (misalnya, untuk menghilangkan loading di tombol).
 */
async function answerCallbackQuery(callbackQueryId, text = "") {
    const url = `${TELEGRAM_API_URL}/answerCallbackQuery`;
    return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: callbackQueryId, text: text }),
    });
}

/**
 * Membuat keyboard inline dari daftar tombol yang sudah dibuat.
 */
function createInlineKeyboard(buttons, itemsPerRow = 3) {
    const keyboard = [];
    let row = [];
    for (const button of buttons) {
        row.push(button);
        if (row.length === itemsPerRow) {
            keyboard.push(row);
            row = [];
        }
    }
    if (row.length > 0) keyboard.push(row);
    // Tombol kembali ke awal selalu ada kecuali di halaman pertama
    if (buttons.length > 0 && buttons[0].callback_data !== 'start') {
         keyboard.push([{ text: '« Kembali ke Awal', callback_data: 'start' }]);
    }
    return { reply_markup: { inline_keyboard: keyboard } };
}


/**
 * Menangani semua update dari Telegram.
 */
async function handleUpdate(request) {
  const update = await request.json();
  const message = update.message || update.callback_query?.message;
  const callbackQuery = update.callback_query;

  if (!message) return new Response("OK", { status: 200 });

  const chatId = message.chat.id;
  const messageId = callbackQuery ? message.message_id : null;
  const data = callbackQuery?.data || (message.text === '/start' ? 'start' : '');

  if (callbackQuery) await answerCallbackQuery(callbackQuery.id);

  const [prefix, ...params] = data.split(':');

  if (prefix === 'start') {
    const countries = await getAvailableCountries();
    const countryButtons = countries.map(code => ({ text: `${getFlagEmoji(code)} ${code}`, callback_data: `country:${code}` }));
    await sendOrEditMessage(chatId, "Selamat datang\\! Silakan pilih negara:", createInlineKeyboard(countryButtons, 4), messageId);

  } else if (prefix === 'country') {
    const countryCode = params[0];
    const isps = await getIspsForCountry(countryCode);
    const ispButtons = isps.map(isp => ({ text: isp, callback_data: `isp:${countryCode}:${isp.replace(/\s/g, '_')}` }));
    await sendOrEditMessage(chatId, `*Negara:* ${getFlagEmoji(countryCode)} ${countryCode}\n\nSilakan pilih ISP:`, createInlineKeyboard(ispButtons, 2), messageId);

  } else if (prefix === 'isp') {
    const [countryCode, ispName] = params;
    const protocolButtons = [
        { text: 'VLESS TLS', callback_data: `proto:${countryCode}:${ispName}:vless:tls` },
        { text: 'VLESS non-TLS', callback_data: `proto:${countryCode}:${ispName}:vless:ntls` },
        { text: 'Trojan TLS', callback_data: `proto:${countryCode}:${ispName}:trojan:tls` },
        { text: 'Trojan non-TLS', callback_data: `proto:${countryCode}:${ispName}:trojan:ntls` },
    ];
    await sendOrEditMessage(chatId, `*Negara:* ${getFlagEmoji(countryCode)} ${countryCode}\n*ISP:* ${ispName.replace(/_/g, ' ')}\n\nSilakan pilih jenis protokol:`, createInlineKeyboard(protocolButtons, 2), messageId);

  } else if (prefix === 'proto') {
    const [countryCode, ispName, protocol, security] = params;
    await sendOrEditMessage(chatId, "Mohon tunggu, sedang membuat akun Anda\\.\\.\\.", {}, messageId);

    const result = await generateAccountLink(countryCode, ispName, protocol, security);

    if (result.error) {
        await sendOrEditMessage(chatId, `❌ *Gagal* ❌\n${result.error}`, createInlineKeyboard([{ text: 'Coba Lagi', callback_data: `isp:${countryCode}:${ispName}` }], 1), messageId);
    } else {
        const finalMessage = `✅ *Akun Anda Berhasil Dibuat* ✅\n\nSilakan salin konfigurasi di bawah ini:`;
        await sendOrEditMessage(chatId, finalMessage, createInlineKeyboard([], 1), messageId);
        await sendOrEditMessage(chatId, `\`\`\`\n${result.data}\n\`\`\``, { disable_web_page_preview: true });
    }
  }

  return new Response("OK", { status: 200 });
}

export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname === "/setup") {
       if (!BOT_TOKEN || BOT_TOKEN === "YOUR_TELEGRAM_BOT_TOKEN") return new Response("Error: BOT_TOKEN belum diatur.", { status: 400 });
      return setWebhook(request);
    }

    if (request.method === "POST" && new URL(request.url).pathname === `/${BOT_TOKEN}`) {
      try {
        return handleUpdate(request);
      } catch (error) {
        console.error("Error in handleUpdate:", error);
        return new Response("Error processing update", { status: 500 });
      }
    }

    return new Response("This is the Nautica Interactive Telegram Bot Worker.");
  },
};