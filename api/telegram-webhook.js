
async function updateOrderStatus(orderId, status) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const response = await fetch(
    `${url}/rest/v1/orders?order_id=eq.${encodeURIComponent(orderId)}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: `Bearer ${key}`,
        Prefer: "return=minimal"
      },
      body: JSON.stringify({
        status,
        updated_at: new Date().toISOString()
      })
    }
  );

  if (!response.ok) {
    throw new Error(await response.text());
  }
}

async function getOrderItems(orderId) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const response = await fetch(
    `${url}/rest/v1/orders?order_id=eq.${encodeURIComponent(orderId)}&select=items`,
    {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`
      }
    }
  );

  if (!response.ok) {
    throw new Error(await response.text());
  }

  const rows = await response.json();

  if (!rows.length) {
    throw new Error("Buyurtma topilmadi");
  }

  return rows[0].items || [];
}

async function saveOrderItems(orderId, items) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const response = await fetch(
    `${url}/rest/v1/orders?order_id=eq.${encodeURIComponent(orderId)}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: `Bearer ${key}`,
        Prefer: "return=minimal"
      },
      body: JSON.stringify({
        items,
        updated_at: new Date().toISOString()
      })
    }
  );

  if (!response.ok) {
    throw new Error(await response.text());
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = String(process.env.TELEGRAM_CHAT_ID || "");

  try {
    const callback = req.body?.callback_query;

    if (!callback) {
      return res.status(200).json({ success: true });
    }

    const message = callback.message;
    const userId = String(callback.from?.id || "");
    const messageChatId = String(message?.chat?.id || "");

    if (userId !== chatId || messageChatId !== chatId) {
      return res.status(403).json({ error: "Ruxsat yo'q" });
    }

    const parts = (callback.data || "").split(":");
    const action = parts[0];
    const orderId = parts[1];

    if (!orderId) {
      return res.status(400).json({ error: "Buyurtma raqami topilmadi" });
    }

    // MAHSULOT BOR / YO'Q TUGMALARI
    if (action === "stock") {
      const index = Number(parts[2]);
      const choice = parts[3];

      if (!Number.isInteger(index) || !["yes", "no"].includes(choice)) {
        return res.status(400).json({ error: "Noto'g'ri tanlov" });
      }

      const items = await getOrderItems(orderId);

      if (index < 0 || index >= items.length) {
        return res.status(400).json({ error: "Mahsulot topilmadi" });
      }

      items[index].adminStatus =
        choice === "yes" ? "available" : "unavailable";

      items[index].available = choice === "yes";

      await saveOrderItems(orderId, items);

      const keyboard = items.map((item, i) => {
        const selected = item.adminStatus;

        return [
          {
            text: selected === "available"
              ? "🟢 Bor — tanlandi"
              : `${"✅"} ${i + 1}. Bor`,
            callback_data: `stock:${orderId}:${i}:yes`
          },
          {
            text: selected === "unavailable"
              ? "🔴 Hozircha yo‘q — tanlandi"
              : `❌ ${i + 1}. Hozircha yo‘q`,
            callback_data: `stock:${orderId}:${i}:no`
          }
        ];
      });

      keyboard.push([{
        text: "🧮 Hisoblash va mijozga yuborish",
        callback_data: `finish:${orderId}`
      }]);

      keyboard.push([{
        text: "❌ Buyurtmani rad etish",
        callback_data: `reject:${orderId}`
      }]);

      await fetch(
        `https://api.telegram.org/bot${token}/answerCallbackQuery`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            callback_query_id: callback.id,
            text: choice === "yes"
              ? "Mahsulot BOR deb belgilandi"
              : "Mahsulot HOZIRCHA YO‘Q deb belgilandi"
          })
        }
      );

      const edited = await fetch(
        `https://api.telegram.org/bot${token}/editMessageReplyMarkup`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            message_id: message.message_id,
            reply_markup: {
              inline_keyboard: keyboard
            }
          })
        }
      );

      const editResult = await edited.json();

      if (!editResult.ok) {
        throw new Error(editResult.description);
      }

      return res.status(200).json({ success: true });
    }

    // ESKI QABUL QILISH / RAD ETISH FUNKSIYASI
    if (!["accept", "reject"].includes(action)) {
      return res.status(400).json({ error: "Noto'g'ri buyruq" });
    }

    const dbStatus = action === "accept" ? "accepted" : "rejected";

    await updateOrderStatus(orderId, dbStatus);

    const status = action === "accept"
      ? "✅ BUYURTMA QABUL QILINDI"
      : "❌ BUYURTMA RAD ETILDI";

    await fetch(
      `https://api.telegram.org/bot${token}/answerCallbackQuery`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callback_query_id: callback.id,
          text: status
        })
      }
    );

    const edited = await fetch(
      `https://api.telegram.org/bot${token}/editMessageText`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          message_id: message.message_id,
          text: message.text + "\n\n" + status
        })
      }
    );

    const result = await edited.json();

    if (!result.ok) {
      return res.status(502).json({ error: result.description });
    }

    const customerMatch = message.text.match(
      /🆔 Mijoz Telegram ID:\s*(\d+)/
    );

    if (customerMatch) {
      const customerTelegramId = customerMatch[1];

      const productsMatch = message.text.match(
        /📦 MAHSULOTLAR:\n([\s\S]*?)\n\n💰 Jami:/
      );

      const totalMatch = message.text.match(
        /💰 Jami:\s*([^\n]+)/
      );

      const productsText = productsMatch
        ? productsMatch[1].trim()
        : "Mahsulotlar ro‘yxati topilmadi.";

      const totalText = totalMatch
        ? totalMatch[1].trim()
        : "Ko‘rsatilmagan";

      const customerMessage =
        action === "accept"
          ? `🛒 BARAKA MARKET\n\n` +
            `Buyurtmangiz: ${orderId}\n\n` +
            `✅ Buyurtmangiz qabul qilindi!\n\n` +
            `📦 Xarid qilgan mahsulotlaringiz:\n` +
            `${productsText}\n\n` +
            `💰 Umumiy summa: ${totalText}\n\n` +
            `Tez orada siz bilan bog‘lanamiz.\n\n` +
            `❤️ Baraka Market’ni tanlaganingiz uchun rahmat!\n\n` +
            `📲 Telegram: @abbos1717\n` +
            `📞 Telefon: 01065454411`
          : `🛒 BARAKA MARKET\n\n` +
            `Buyurtmangiz: ${orderId}\n\n` +
            `❌ Afsuski, buyurtmangiz rad etildi.\n\n` +
            `Batafsil ma’lumot uchun do‘kon bilan bog‘laning.\n\n` +
            `📲 Telegram: @abbos1717\n` +
            `📞 Telefon: 01065454411`;

      await fetch(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: customerTelegramId,
            text: customerMessage
          })
        }
      );
    }

    return res.status(200).json({ success: true });

  } catch (error) {
    console.error("WEBHOOK ERROR:", error);

    return res.status(500).json({
      error: error.message
    });
  }
}
