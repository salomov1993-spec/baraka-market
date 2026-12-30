
const { createHmac, timingSafeEqual } = require("node:crypto");

function verifyTelegramData(initData, token) {
  if (!initData) return null;

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");

  if (!hash) return null;

  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secretKey = createHmac("sha256", "WebAppData")
    .update(token)
    .digest();

  const calculatedHash = createHmac("sha256", secretKey)
    .update(dataCheckString)
    .digest("hex");

  if (
    hash.length !== calculatedHash.length ||
    !timingSafeEqual(
      Buffer.from(hash, "hex"),
      Buffer.from(calculatedHash, "hex")
    )
  ) return null;

  const authDate = Number(params.get("auth_date"));

  if (!authDate || Date.now() / 1000 - authDate > 86400) {
    return null;
  }

  try {
    return JSON.parse(params.get("user") || "null");
  } catch {
    return null;
  }
}

async function supabaseRequest(path, method, body, extraHeaders = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  return fetch(`${url}/rest/v1/${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${key}`,
      ...extraHeaders
    },
    body: body ? JSON.stringify(body) : undefined
  });
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID;
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!token || !chatId) {
      return res.status(500).json({
        error: "Telegram sozlamalari topilmadi"
      });
    }

    if (!supabaseUrl || !supabaseKey) {
      return res.status(500).json({
        error: "Supabase sozlamalari topilmadi"
      });
    }

    const {
      customer, phone, area, address,
      note, items, total, delivery, telegramInitData
    } = req.body || {};

    if (
      !customer || !phone || !address ||
      !Array.isArray(items) || !items.length
    ) {
      return res.status(400).json({
        error: "Buyurtma ma'lumotlari to'liq emas"
      });
    }

    const telegramUser = verifyTelegramData(telegramInitData, token);

    if (!telegramUser?.id) {
      return res.status(400).json({
        error: "Telegram Mini App orqali kiring"
      });
    }

    const telegramUserId = telegramUser.id;
    const orderId = Date.now().toString();

    // 1. MIJOZ MA'LUMOTLARINI SAQLASH
    const customerResult = await supabaseRequest(
      "customers?on_conflict=telegram_id",
      "POST",
      {
        telegram_id: telegramUserId,
        name: customer,
        phone,
        area,
        address,
        updated_at: new Date().toISOString()
      },
      {
        Prefer: "resolution=merge-duplicates,return=minimal"
      }
    );

    if (!customerResult.ok) {
      const error = await customerResult.text();
      throw new Error("Mijozni saqlashda xato: " + error);
    }

    // 2. BUYURTMANI SAQLASH
    const orderResult = await supabaseRequest(
      "orders",
      "POST",
      {
        order_id: orderId,
        telegram_id: telegramUserId,
        customer_name: customer,
        phone,
        area,
        address,
        note: note || "",
       items: items.map(item => ({
  ...item,
  adminStatus: "pending",
  actualAmount: null,
  actualWeight: null,
  available: null
})),
        total: Number(total) || 0,
        delivery: delivery || "Kelishiladi",
        status: "pending"
      },
      {
        Prefer: "return=minimal"
      }
    );

    if (!orderResult.ok) {
      const error = await orderResult.text();
      throw new Error("Buyurtmani saqlashda xato: " + error);
    }

    // 3. TELEGRAMGA BUYURTMA YUBORISH
    const lines = items.map((item, index) =>
      `${index + 1}. ${item.name}\n   ${item.quantity} × ${Number(item.price).toLocaleString("ko-KR")}₩ = ${Number(item.amount).toLocaleString("ko-KR")}₩`
    );

    const message = [
      "🛒 BARAKA MARKET — YANGI BUYURTMA",
      `🆔 Buyurtma: ${orderId}`,
      "",
      `👤 Ism: ${customer}`,
      `📞 Telefon: ${phone}`,
      `🆔 Mijoz Telegram ID: ${telegramUserId}`,
      `📍 Hudud: ${area === "local" ? "Okcheon va yaqin hududlar" : "Boshqa hudud"}`,
      `🏠 Manzil: ${address}`,
      "",
      "📦 MAHSULOTLAR:",
      ...lines,
      "",
      `💰 Jami: ${Number(total).toLocaleString("ko-KR")}₩`,
      `🚚 Yetkazib berish: ${delivery || "Kelishiladi"}`,
      `📝 Izoh: ${note || "Yo‘q"}`,
      "",
      "⏳ Buyurtma holati: Kutilmoqda"
    ].join("\n");

    // 1. Asosiy buyurtma xabarini yuborish
const telegram = await fetch(
  `https://api.telegram.org/bot${token}/sendMessage`,
  {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: message
    })
  }
);

const result = await telegram.json();

if (!result.ok) {
  await supabaseRequest(
    `orders?order_id=eq.${orderId}`,
    "PATCH",
    { status: "telegram_error" }
  );

  return res.status(502).json({
    error: "Telegram xatosi: " + result.description
  });
}

// 2. Har bir mahsulotni alohida tugmalar bilan yuborish
for (let index = 0; index < items.length; index++) {
  const item = items[index];

  const productMessage =
    `📦 ${index + 1}. ${item.name}\n` +
    `Miqdor: ${item.quantity}\n` +
    `Narx: ${Number(item.amount).toLocaleString("ko-KR")}₩`;

  const productTelegram = await fetch(
    `https://api.telegram.org/bot${token}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: productMessage,
        reply_markup: {
          inline_keyboard: [[
            {
              text: "✅ Bor",
              callback_data: `stock:${orderId}:${index}:yes`
            },
            {
              text: "❌ Hozircha yo‘q",
              callback_data: `stock:${orderId}:${index}:no`
            }
          ]]
        }
      })
    }
  );

  const productResult = await productTelegram.json();

  if (!productResult.ok) {
    console.error("Mahsulot tugmasi xatosi:", productResult.description);
  }
}

// 3. Hisoblash tugmasi
await fetch(
  `https://api.telegram.org/bot${token}/sendMessage`,
  {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: `🧮 Buyurtma ${orderId}: barcha mahsulotlarni tekshirgach hisoblang.`,
      reply_markup: {
        inline_keyboard: [
          [{
            text: "Hisoblash va mijozga yuborish",
            callback_data: `finish:${orderId}`
          }],
          [{
            text: "❌ Buyurtmani rad etish",
            callback_data: `reject:${orderId}`
          }]
        ]
      }
    })
  }
);
      await supabaseRequest(
        `orders?order_id=eq.${orderId}`,
        "PATCH",
        { status: "telegram_error" }
      );

      return res.status(502).json({
        error: "Telegram xatosi: " + result.description
      });
    }

    return res.status(200).json({
      success: true,
      orderId
    });

  } catch (error) {
    console.error("ORDER ERROR:", error);

    return res.status(500).json({
      error: "Server xatosi: " + error.message
    });
  }
}
