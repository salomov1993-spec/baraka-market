
async function updateOrderStatus(orderId, status) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error("Supabase sozlamalari topilmadi");
  }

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
    throw new Error(
      "Buyurtma holatini saqlashda xato: " +
      await response.text()
    );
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

    const [action, orderId] = (callback.data || "").split(":");

    if (!["accept", "reject"].includes(action) || !orderId) {
      return res.status(400).json({ error: "Noto'g'ri buyruq" });
    }

    const dbStatus = action === "accept" ? "accepted" : "rejected";

    // 1. SUPABASE'DA BUYURTMA HOLATINI YANGILASH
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

    const updatedText = message.text + "\n\n" + status;

    const edited = await fetch(
      `https://api.telegram.org/bot${token}/editMessageText`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          message_id: message.message_id,
          text: updatedText
        })
      }
    );

    const result = await edited.json();

    if (!result.ok) {
      return res.status(502).json({
        error: result.description
      });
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
