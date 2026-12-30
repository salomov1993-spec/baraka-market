
import { createHmac, timingSafeEqual } from "node:crypto";

function verifyTelegramData(initData, token) {
  if (!initData) return null;

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");

  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return null;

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

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!token || !url || !key) {
      return res.status(500).json({
        error: "Server sozlamalari topilmadi"
      });
    }

    const telegramUser = verifyTelegramData(
      req.body?.telegramInitData,
      token
    );

    if (!telegramUser?.id) {
      return res.status(401).json({
        error: "Telegram Mini App orqali kiring"
      });
    }

    const response = await fetch(
      `${url}/rest/v1/orders?telegram_id=eq.${telegramUser.id}&select=order_id,items,total,delivery,status,created_at&order=created_at.desc`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`
        }
      }
    );

    if (!response.ok) {
  const errorText = await response.text();
  console.error("SUPABASE HISTORY ERROR:", errorText);

  throw new Error("Supabase xatosi: " + errorText);
}
    const orders = await response.json();

    return res.status(200).json({
      success: true,
      orders
    });

  } catch (error) {
    console.error("HISTORY ERROR:", error);

    return res.status(500).json({
      error: "Server xatosi: " + error.message
    });
  }
}
