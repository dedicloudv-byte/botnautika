// --- Configuration ---
// Ganti dengan token bot Telegram Anda
const BOT_TOKEN = "YOUR_TELEGRAM_BOT_TOKEN";
// Ganti dengan URL worker proxy Anda
const PROXY_WORKER_URL = "https://your-proxy-worker-url.workers.dev";

const TELEGRAM_API_URL = `https://api.telegram.org/bot${BOT_TOKEN}`;
const TELEGRAM_MESSAGE_LIMIT = 4096;

/**
 * Mengatur webhook untuk bot Telegram secara dinamis.
 */
async function setWebhook(request) {
  const workerUrl = new URL(request.url);
  // URL webhook harus lengkap, termasuk token untuk keamanan sederhana
  const webhookUrl = `https://${workerUrl.hostname}/${BOT_TOKEN}`;
  const setWebhookUrl = `${TELEGRAM_API_URL}/setWebhook?url=${webhookUrl}`;

  const response = await fetch(setWebhookUrl);
  const responseData = await response.json();

  if (responseData.ok) {
    return new Response(`Webhook successfully set to ${webhookUrl}`, { status: 200 });
  } else {
    return new Response(`Failed to set webhook: ${responseData.description}`, { status: 500 });
  }
}

/**
 * Mengirim pesan ke chat Telegram.
 * Note: MarkdownV2 requires escaping special characters in regular text.
 */
async function sendMessage(chatId, text, parseMode = 'MarkdownV2') {
  const url = `${TELEGRAM_API_URL}/sendMessage`;
  const payload = {
    chat_id: chatId,
    text: text,
    parse_mode: parseMode,
  };

  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/**
 * Mengirim dokumen ke chat Telegram dengan nama file yang sesuai.
 */
async function sendDocument(chatId, textContent, caption = "", format = "raw") {
    const url = `${TELEGRAM_API_URL}/sendDocument`;

    let filename = "subscription.txt";
    // Menggunakan .yaml untuk format clash dan turunannya.
    if (format === 'clash' || format === 'sfa' || format === 'bfr') {
        filename = "subscription.yaml";
    }

    const formData = new FormData();
    formData.append('chat_id', chatId);
    formData.append('document', new Blob([textContent], { type: 'text/plain' }), filename);
    if (caption) {
        formData.append('caption', caption);
    }

    return fetch(url, {
        method: 'POST',
        body: formData, // FormData akan mengatur Content-Type secara otomatis
    });
}

/**
 * Menghasilkan link subscription dengan memanggil proxy worker.
 */
async function generateSubscriptionLink(query) {
    if (!PROXY_WORKER_URL || PROXY_WORKER_URL.includes("your-proxy-worker-url")) {
        return { error: "Error: `PROXY_WORKER_URL` belum diatur\\. Silakan hubungi admin bot\\." };
    }

    const apiUrl = `${PROXY_WORKER_URL}/api/v1/sub?${query}`;

    try {
        const response = await fetch(apiUrl);
        const responseText = await response.text();

        if (response.ok) {
            return { data: responseText };
        } else {
            return { error: `Gagal menghasilkan link subscription\\. Status: ${response.status}\\. Pesan: ${responseText}` };
        }
    } catch (error) {
        return { error: `Terjadi kesalahan saat menghubungi proxy worker: ${error.message}` };
    }
}

/**
 * Menangani update yang masuk dari webhook Telegram.
 */
async function handleUpdate(request) {
  try {
    const update = await request.json();

    if (update.message) {
      const message = update.message;
      const chatId = message.chat.id;
      const text = message.text;

      if (text) {
        if (text === '/start') {
          const welcomeMessage = `Selamat datang di Bot Nautica\\! 🚀\n\n- Gunakan \`/sub\` untuk mendapatkan link subscription default\\.\n- Gunakan \`/sub cc=ID,SG limit=5\` untuk kustomisasi\\.\n- Gunakan \`/help\` untuk bantuan lebih lanjut\\.`;
          await sendMessage(chatId, welcomeMessage);

        } else if (text === '/help') {
          const helpMessage = `Berikut adalah perintah yang tersedia:\n\n\`/start\` \\- Memulai bot\n\`/help\` \\- Menampilkan pesan bantuan ini\n\n\`/sub [parameter]\` \\- Menghasilkan link subscription\\.\n*Contoh parameter:*\n  \\- \`cc=ID,SG\` \\(Filter berdasarkan negara\\)\n  \\- \`limit=10\` \\(Jumlah maksimal link\\)\n  \\- \`format=clash\` \\(Format output: raw, v2ray, clash\\)\n\n*Contoh penggunaan:*\n\`/sub cc=ID limit=5 format=clash\``;
          await sendMessage(chatId, helpMessage);

        } else if (text.startsWith('/sub')) {
          const query = text.replace('/sub', '').trim();
          const formatMatch = query.match(/format=([^&\s]+)/);
          const format = formatMatch ? formatMatch[1] : 'raw';

          await sendMessage(chatId, "Sedang memproses permintaan Anda, mohon tunggu sebentar\\.\\.\\.");

          const { data, error } = await generateSubscriptionLink(query);

          if (error) {
              await sendMessage(chatId, error);
          } else if (data) {
              if (data.length > TELEGRAM_MESSAGE_LIMIT) {
                  await sendDocument(chatId, data, "Hasil subscription Anda terlampir sebagai file karena terlalu panjang\\.", format);
              } else {
                  // Konten di dalam ``` tidak perlu di-escape untuk MarkdownV2
                  await sendMessage(chatId, `\`\`\`\n${data}\n\`\`\``);
              }
          }
        } else {
          await sendMessage(chatId, "Maaf, saya tidak mengerti perintah itu\\. Coba gunakan \`/help\`\\.");
        }
      }
    }
  } catch (error) {
    console.error("Error handling update:", error);
  }

  return new Response("OK", { status: 200 });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/setup") {
       if (!BOT_TOKEN || BOT_TOKEN === "YOUR_TELEGRAM_BOT_TOKEN") {
            return new Response("Error: BOT_TOKEN belum diatur di dalam skrip.", { status: 400 });
       }
      return setWebhook(request);
    }

    if (request.method === "POST" && url.pathname === `/${BOT_TOKEN}`) {
      return handleUpdate(request);
    }

    return new Response("This is the Nautica Telegram Bot Worker. It's alive!", {
        headers: { "Content-Type": "text/plain" },
    });
  },
};