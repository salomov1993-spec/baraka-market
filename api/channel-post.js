export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const channel = "@barakaokcheon";

  if (!token) {
    return res.status(500).json({ error: "Bot token topilmadi" });
  }

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: channel,
          text:
            "🛒 BARAKA MARKET\n\n" +
            "🇺🇿 O‘zbek mahsulotlari endi Koreyada!\n\n" +
            "🥩 Go‘sht va oziq-ovqat mahsulotlari\n" +
            "🥤 Ichimliklar va shirinliklar\n" +
            "🚚 Qulay buyurtma va yetkazib berish\n\n" +
            "👇 Do‘konimizga kirib, buyurtma bering!",
          reply_markup: {
            inline_keyboard: [[
              {
                text: "🛒 DO‘KONNI OCHISH",
                url: "https://baraka-market-liart.vercel.app/"
              }
            ]]
          }
        })
      }
    );

    const result = await response.json();

    if (!result.ok) {
      return res.status(502).json({
        error: result.description
      });
    }

    return res.status(200).json({
      success: true,
      message: "Kanalga do‘kon tugmasi yuborildi"
    });

  } catch (error) {
    return res.status(500).json({
      error: error.message
    });
  }
}
