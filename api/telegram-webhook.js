
const isMeat = (name) =>
  /qovurg|setka|mol bo.yin|ichki son|oldi qo.l|okorochka|go.sht|go‘sht|gusht/i.test(
    String(name || "")
  );

async function dbRequest(path, method, body) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const response = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: "return=minimal"
    },
    body: body ? JSON.stringify(body) : undefined
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }
}

async function getOrder(orderId) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const response = await fetch(
    `${url}/rest/v1/orders?order_id=eq.${encodeURIComponent(orderId)}&select=*`,
    {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`
      }
    }
  );

  if (!response.ok) throw new Error(await response.text());

  const rows = await response.json();

  if (!rows.length) throw new Error("Buyurtma topilmadi");

  return rows[0];
}

async function saveItems(orderId, items) {
  await dbRequest(
    `orders?order_id=eq.${encodeURIComponent(orderId)}`,
    "PATCH",
    {
      items,
      updated_at: new Date().toISOString()
    }
  );
}
async function updateOrderStatus(orderId, status, extra = {}) {
  await dbRequest(
    `orders?order_id=eq.${encodeURIComponent(orderId)}`,
    "PATCH",
    {
      status,
      ...extra,
      updated_at: new Date().toISOString()
    }
  );
}
async function telegram(token, method, body) {
  const response = await fetch(
    `https://api.telegram.org/bot${token}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }
  );

  const result = await response.json();

  if (!result.ok) {
    throw new Error(result.description);
  }

  return result;
}

function makeKeyboard(items, orderId) {
  const keyboard = items.map((item, index) => {
    const buttons = [
      {
        text: item.adminStatus === "available"
          ? `🟢 ${index + 1}. Bor — tanlandi`
          : `✅ ${index + 1}. Bor`,
        callback_data: `stock:${orderId}:${index}:yes`
      },
      {
        text: item.adminStatus === "unavailable"
          ? `🔴 ${index + 1}. Yo‘q — tanlandi`
          : `❌ ${index + 1}. Hozircha yo‘q`,
        callback_data: `stock:${orderId}:${index}:no`
      }
    ];

    if (isMeat(item.name)) {
      buttons.push({
        text: item.actualAmount != null
          ? `💰 ${index + 1}. ${Number(item.actualAmount).toLocaleString("ko-KR")}₩ kiritildi`
          : `💰 ${index + 1}. Narx kiritish`,
        callback_data: `price:${orderId}:${index}`
      });
    }

    return buttons;
  });

  keyboard.push([{
    text: "🧮 Hisoblash va mijozga yuborish",
    callback_data: `finish:${orderId}`
  }]);

  keyboard.push([{
    text: "❌ Buyurtmani rad etish",
    callback_data: `reject:${orderId}`
  }]);

  return keyboard;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = String(process.env.TELEGRAM_CHAT_ID || "");

  try {
    // 1. ADMIN NARX YOZGANDA
    const incoming = req.body?.message;

    if (incoming?.reply_to_message) {
      const userId = String(incoming.from?.id || "");
      const messageChatId = String(incoming.chat?.id || "");

      if (userId !== chatId || messageChatId !== chatId) {
        return res.status(200).json({ success: true });
      }

      const prompt = incoming.reply_to_message.text || "";
      const match = prompt.match(
        /BARAKA_PRICE\|(\d+)\|(\d+)\|(\d+)/
      );

      if (!match) {
        return res.status(200).json({ success: true });
      }

      const orderId = match[1];
      const index = Number(match[2]);
      const originalMessageId = Number(match[3]);

      const amountText = String(incoming.text || "")
        .replace(/[₩,\s]/g, "");

      const amount = Number(amountText);

      if (!Number.isFinite(amount) || amount <= 0) {
        await telegram(token, "sendMessage", {
          chat_id: chatId,
          text: "❌ Narx noto‘g‘ri. Faqat summani yozing. Masalan: 18500"
        });

        return res.status(200).json({ success: true });
      }

      const order = await getOrder(orderId);
      const items = order.items || [];

      if (!items[index] || !isMeat(items[index].name)) {
        throw new Error("Go‘sht mahsuloti topilmadi");
      }

      const item = items[index];
      const unitPrice = Number(item.price);

      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        throw new Error("Mahsulotning 1 kg narxi noto‘g‘ri");
      }

      item.actualAmount = amount;
      item.actualWeight = Number((amount / unitPrice).toFixed(3));
      item.available = true;
      item.adminStatus = "available";
      item.amount = amount;

      await saveItems(orderId, items);

      await telegram(token, "editMessageReplyMarkup", {
        chat_id: chatId,
        message_id: originalMessageId,
        reply_markup: {
          inline_keyboard: makeKeyboard(items, orderId)
        }
      });

      await telegram(token, "sendMessage", {
        chat_id: chatId,
        text:
          `✅ Narx saqlandi!\n\n` +
          `📦 ${item.name}\n` +
          `💰 Summa: ${amount.toLocaleString("ko-KR")}₩\n` +
          `⚖️ Hisoblangan vazn: ${item.actualWeight} kg`
      });

      return res.status(200).json({ success: true });
    }

    // 2. TUGMA BOSILGANDA
    const callback = req.body?.callback_query;

    if (!callback) {
      return res.status(200).json({ success: true });
    }

    const message = callback.message;
    const userId = String(callback.from?.id || "");
    const messageChatId = String(message?.chat?.id || "");

    if (userId !== chatId || messageChatId !== chatId) {
      return res.status(403).json({ error: "Ruxsat yo‘q" });
    }

    const parts = (callback.data || "").split(":");
    const action = parts[0];
    const orderId = parts[1];

    if (!orderId) {
      throw new Error("Buyurtma raqami topilmadi");
    }

    // 3. BOR / YO‘Q
    if (action === "stock") {
      const index = Number(parts[2]);
      const choice = parts[3];

      const order = await getOrder(orderId);
      const items = order.items || [];

      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= items.length ||
        !["yes", "no"].includes(choice)
      ) {
        throw new Error("Mahsulot tanlovi noto‘g‘ri");
      }

      items[index].adminStatus =
        choice === "yes" ? "available" : "unavailable";

      items[index].available = choice === "yes";

      await saveItems(orderId, items);

      await telegram(token, "answerCallbackQuery", {
        callback_query_id: callback.id,
        text: choice === "yes" ? "Mahsulot BOR" : "Mahsulot YO‘Q"
      });

      await telegram(token, "editMessageReplyMarkup", {
        chat_id: chatId,
        message_id: message.message_id,
        reply_markup: {
          inline_keyboard: makeKeyboard(items, orderId)
        }
      });

      return res.status(200).json({ success: true });
    }

    // 4. GO‘SHT UCHUN NARX KIRITISH
    if (action === "price") {
      const index = Number(parts[2]);
      const order = await getOrder(orderId);
      const items = order.items || [];

      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= items.length ||
        !isMeat(items[index].name)
      ) {
        throw new Error("Go‘sht mahsuloti topilmadi");
      }

      await telegram(token, "answerCallbackQuery", {
        callback_query_id: callback.id,
        text: "Narxni yozing"
      });

      await telegram(token, "sendMessage", {
        chat_id: chatId,
        text:
          `💰 ${items[index].name}\n` +
          `Haqiqiy umumiy summani yozing.\n` +
          `Masalan: 18500\n\n` +
          `BARAKA_PRICE|${orderId}|${index}|${message.message_id}`,
        reply_to_message_id: message.message_id,
        reply_markup: {
          force_reply: true,
          selective: true
        }
      });

      return res.status(200).json({ success: true });
    }

       // 5. YAKUNIY HISOBLASH VA MIJOZGA YUBORISH
    if (action === "finish") {
      const order = await getOrder(orderId);
      const items = order.items || [];

      if (order.status === "accepted") {
        await telegram(token, "answerCallbackQuery", {
          callback_query_id: callback.id,
          text: "Bu buyurtma avval hisoblangan!",
          show_alert: true
        });
        return res.status(200).json({ success: true });
      }

      if (!items.length) {
        throw new Error("Buyurtmada mahsulot topilmadi");
      }

      const unchecked = items.filter(item =>
        !["available", "unavailable"].includes(item.adminStatus)
      );

      if (unchecked.length > 0) {
        await telegram(token, "answerCallbackQuery", {
          callback_query_id: callback.id,
          text: "Avval barcha mahsulotlarni BOR yoki YO‘Q deb belgilang!",
          show_alert: true
        });
        return res.status(200).json({ success: true });
      }

      const availableItems = items.filter(
        item => item.adminStatus === "available"
      );
            const unavailableItems = items.filter(
        item => item.adminStatus === "unavailable"
      );

      const unavailableText = unavailableItems.length
        ? unavailableItems.map(item => `• ${item.name}`).join("\n")
        : "Yo‘q mahsulot yo‘q";

      if (!availableItems.length) {
        await telegram(token, "answerCallbackQuery", {
          callback_query_id: callback.id,
          text: "BOR mahsulot yo‘q!",
          show_alert: true
        });
        return res.status(200).json({ success: true });
      }

      let total = 0;
      const productLines = [];

      for (const item of availableItems) {
        const quantity = Number(item.quantity || 1);
        let amount = 0;

        if (isMeat(item.name)) {
          amount = Number(item.actualAmount);

          if (!Number.isFinite(amount) || amount <= 0) {
            await telegram(token, "answerCallbackQuery", {
              callback_query_id: callback.id,
              text: `${item.name}: avval haqiqiy narxni kiriting!`,
              show_alert: true
            });
            return res.status(200).json({ success: true });
          }
        } else {
          amount = Number(item.amount);

          if (!Number.isFinite(amount) || amount <= 0) {
            amount = Number(item.price) * quantity;
          }
        }

        if (!Number.isFinite(amount) || amount <= 0) {
          throw new Error(`${item.name}: narx noto‘g‘ri`);
        }

        total += amount;

        const quantityText = isMeat(item.name)
          ? `${item.actualWeight || quantity} kg`
          : `${quantity} dona`;

        productLines.push(
          `• ${item.name} — ${quantityText}: ${Math.round(amount).toLocaleString("ko-KR")}₩`
        );
      }

      const customerMatch = String(message.text || "").match(
        /🆔 Mijoz Telegram ID:\s*(\d+)/
      );

      if (!customerMatch) {
        throw new Error("Mijoz Telegram ID topilmadi");
      }

      const customerTelegramId = customerMatch[1];
      const finalTotal = Math.round(total);

            const customerMessage =
        `🛒 BARAKA MARKET\n\n` +
        `Buyurtma raqami: ${orderId}\n\n` +
        `✅ Buyurtmangiz tayyor!\n\n` +
        `📦 MAVJUD MAHSULOTLAR:\n` +
        `${productLines.join("\n")}\n\n` +
        `🙏 Uzr so‘raymiz!\n` +
        `Quyidagi mahsulotlarimiz hozircha vaqtinchalik tugab qolganligi sababli buyurtmangizga qo‘shilmadi:\n\n` +
        `${unavailableText}\n\n` +
        `Tushunganingiz uchun rahmat! ❤️\n\n` +
        `💰 YAKUNIY SUMMA:\n` +
        `${finalTotal.toLocaleString("ko-KR")}₩\n\n` +
        `💳 TO‘LOV UCHUN KARTA:\n` +
        `Bank: Toss Bank\n` +
        `Karta: 100150915254\n` +
        `Egasi: SALOMOV AB\n\n` +
        `To‘lovni amalga oshirganingizdan so‘ng, biz siz bilan darhol bog‘lanamiz. 🙏\n\n` +
        `❤️ Baraka Market’ni tanlaganingiz uchun rahmat!\n\n` +
        `📲 Telegram: @abbos1717\n` +
        `📞 Telefon: 01065454411`;

      await telegram(token, "sendMessage", {
        chat_id: customerTelegramId,
        text: customerMessage
      });

      await updateOrderStatus(orderId, "accepted", {
        items
      });

      await telegram(token, "answerCallbackQuery", {
        callback_query_id: callback.id,
        text: "Hisoblandi va mijozga yuborildi!"
      });

      await telegram(token, "editMessageText", {
        chat_id: chatId,
        message_id: message.message_id,
        text:
          `${message.text}\n\n` +
          `✅ HISOBLANDI VA MIJOZGA YUBORILDI\n` +
          `💰 Yakuniy summa: ${finalTotal.toLocaleString("ko-KR")}₩`,
        reply_markup: {
          inline_keyboard: []
        }
      });

      return res.status(200).json({ success: true });
    }

    // 6. BUYURTMANI RAD ETISH
    if (action === "reject") {
      const customerMatch = String(message.text || "").match(
        /🆔 Mijoz Telegram ID:\s*(\d+)/
      );

      await updateOrderStatus(orderId, "rejected");

      if (customerMatch) {
        await telegram(token, "sendMessage", {
          chat_id: customerMatch[1],
          text:
            `🛒 BARAKA MARKET\n\n` +
            `Buyurtma raqami: ${orderId}\n\n` +
            `❌ Afsuski, buyurtmangiz rad etildi.\n\n` +
            `Batafsil ma’lumot uchun do‘kon bilan bog‘laning.\n\n` +
            `📲 Telegram: @abbos1717\n` +
            `📞 Telefon: 01065454411`
        });
      }

      await telegram(token, "answerCallbackQuery", {
        callback_query_id: callback.id,
        text: "Buyurtma rad etildi"
      });

      await telegram(token, "editMessageText", {
        chat_id: chatId,
        message_id: message.message_id,
        text: `${message.text}\n\n❌ BUYURTMA RAD ETILDI`,
        reply_markup: {
          inline_keyboard: []
        }
      });

      return res.status(200).json({ success: true });
    }

    return res.status(400).json({
      error: "Noto‘g‘ri buyruq"
    });

  } catch (error) {
    console.error("WEBHOOK ERROR:", error);

    return res.status(500).json({
      error: error.message
    });
  }
};
