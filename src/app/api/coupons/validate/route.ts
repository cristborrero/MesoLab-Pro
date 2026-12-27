import { NextRequest, NextResponse } from "next/server";

const WC_URL = process.env.NEXT_PUBLIC_WC_URL;
const KEY = process.env.WC_CONSUMER_KEY;
const SECRET = process.env.WC_CONSUMER_SECRET;

interface WooCoupon {
  id: number;
  code: string;
  amount: string;
  discount_type: "percent" | "fixed_cart" | "fixed_product" | string;
  date_expires: string | null;
  usage_limit: number | null;
  usage_count: number;
  minimum_amount: string;
  maximum_amount: string;
}

export async function POST(req: NextRequest) {
  if (!WC_URL || !KEY || !SECRET) {
    return NextResponse.json(
      { ok: false, error: "WooCommerce credentials are not configured." },
      { status: 500 }
    );
  }

  let body: { code?: string; subtotal?: number };
  try {
    body = (await req.json()) as { code?: string; subtotal?: number };
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const rawCode = body.code?.trim();
  if (!rawCode) {
    return NextResponse.json(
      { ok: false, error: "Ingresa un código de cupón." },
      { status: 400 }
    );
  }

  const auth = Buffer.from(`${KEY}:${SECRET}`).toString("base64");
  const baseUrl = WC_URL.replace(/\/+$/, "");
  const couponsUrl = baseUrl.endsWith("/wp-json/wc/v3")
    ? `${baseUrl}/coupons?code=${encodeURIComponent(rawCode)}`
    : `${baseUrl}/wp-json/wc/v3/coupons?code=${encodeURIComponent(rawCode)}`;

  try {
    const res = await fetch(couponsUrl, {
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      cache: "no-store",
    });

    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: "No se pudo validar el cupón en este momento." },
        { status: 502 }
      );
    }

    const coupons = (await res.json()) as WooCoupon[];
    const coupon = Array.isArray(coupons) ? coupons[0] : undefined;

    if (!coupon) {
      return NextResponse.json(
        { ok: false, error: "El cupón no existe o no es válido." },
        { status: 404 }
      );
    }

    if (coupon.date_expires && new Date(coupon.date_expires) < new Date()) {
      return NextResponse.json(
        { ok: false, error: "Este cupón ya expiró." },
        { status: 400 }
      );
    }

    if (
      coupon.usage_limit !== null &&
      coupon.usage_count >= coupon.usage_limit
    ) {
      return NextResponse.json(
        { ok: false, error: "Este cupón alcanzó su límite de usos." },
        { status: 400 }
      );
    }

    const subtotal = Number(body.subtotal) || 0;
    const minAmount = parseFloat(coupon.minimum_amount || "0");
    if (minAmount > 0 && subtotal < minAmount) {
      return NextResponse.json(
        {
          ok: false,
          error: `Este cupón requiere un monto mínimo de $${minAmount.toLocaleString("es-CO")} COP.`,
        },
        { status: 400 }
      );
    }

    const maxAmount = parseFloat(coupon.maximum_amount || "0");
    if (maxAmount > 0 && subtotal > maxAmount) {
      return NextResponse.json(
        {
          ok: false,
          error: `Este cupón aplica hasta un monto máximo de $${maxAmount.toLocaleString("es-CO")} COP.`,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      code: coupon.code,
      discountType: coupon.discount_type,
      amount: parseFloat(coupon.amount) || 0,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: "Error de conexión al validar el cupón." },
      { status: 502 }
    );
  }
}
