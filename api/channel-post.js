export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const secret = process.env.CHANNEL_POST_SECRET;

  if (!token || !secret) {
    return res.status(500).json({ error: "Sozlamalar topilmadi" });
  }

  if (req.query.key !== secret) {
    return res.status(403).json({ error: "Ruxsat yo'q" });
  }

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: "@barakaokcheon",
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
      return res.status(502).json({ error: result.description });
    }

    return res.status(200).json({ success: true });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
