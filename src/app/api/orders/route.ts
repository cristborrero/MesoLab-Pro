import { NextRequest, NextResponse } from "next/server";

const WC_URL = process.env.NEXT_PUBLIC_WC_URL;
const KEY = process.env.WC_CONSUMER_KEY;
const SECRET = process.env.WC_CONSUMER_SECRET;

interface OrderItemInput {
  productId: number;
  variationId?: number;
  quantity: number;
}

interface CreateOrderBody {
  customer?: {
    firstName?: string;
    lastName?: string;
    email?: string;
    phone?: string;
    documentId?: string;
    company?: string;
    address?: string;
    neighborhood?: string;
    city?: string;
    department?: string;
    notes?: string;
  };
  items?: OrderItemInput[];
  paymentMethod?: "cod" | "transfer";
  couponCode?: string;
  volumeDiscountAmount?: number;
  volumeDiscountLabel?: string;
}

export async function POST(req: NextRequest) {
  if (!WC_URL || !KEY || !SECRET) {
    return NextResponse.json(
      { ok: false, error: "WooCommerce credentials are not configured." },
      { status: 500 }
    );
  }

  let body: CreateOrderBody;
  try {
    body = (await req.json()) as CreateOrderBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const customer = body.customer ?? {};
  const items = Array.isArray(body.items) ? body.items : [];

  if (
    !customer.firstName?.trim() ||
    !customer.phone?.trim() ||
    !customer.address?.trim() ||
    !customer.city?.trim() ||
    !customer.department?.trim() ||
    items.length === 0
  ) {
    return NextResponse.json(
      { ok: false, error: "Missing required customer or order item fields." },
      { status: 400 }
    );
  }

  const fullNameParts = customer.firstName.trim().split(/\s+/);
  const firstName = fullNameParts[0];
  const lastName =
    customer.lastName?.trim() ||
    (fullNameParts.length > 1 ? fullNameParts.slice(1).join(" ") : "-");

  const isTransfer = body.paymentMethod === "transfer";
  const addressLine1 = customer.neighborhood?.trim()
    ? `${customer.address.trim()} (Barrio: ${customer.neighborhood.trim()})`
    : customer.address.trim();

  const noteLines = [
    customer.documentId?.trim() ? `CC/NIT: ${customer.documentId.trim()}` : "",
    customer.notes?.trim() ? `Notas: ${customer.notes.trim()}` : "",
  ].filter(Boolean);

  const wcPayload = {
    payment_method: isTransfer ? "bacs" : "cod",
    payment_method_title: isTransfer
      ? "Transferencia Bancaria / PSE"
      : "Pago Contra Entrega",
    set_paid: false,
    status: isTransfer ? "on-hold" : "processing",
    billing: {
      first_name: firstName,
      last_name: lastName,
      company: customer.company?.trim() || "",
      address_1: addressLine1,
      city: customer.city.trim(),
      state: customer.department.trim(),
      country: "CO",
      email: customer.email?.trim() || "pedidos@mesolabpro.com.co",
      phone: customer.phone.trim(),
    },
    shipping: {
      first_name: firstName,
      last_name: lastName,
      company: customer.company?.trim() || "",
      address_1: addressLine1,
      city: customer.city.trim(),
      state: customer.department.trim(),
      country: "CO",
    },
    line_items: items.map((item) => ({
      product_id: Number(item.productId),
      ...(item.variationId ? { variation_id: Number(item.variationId) } : {}),
      quantity: Math.max(1, Number(item.quantity) || 1),
    })),
    ...(body.couponCode?.trim()
      ? { coupon_lines: [{ code: body.couponCode.trim() }] }
      : {}),
    ...(body.volumeDiscountAmount && body.volumeDiscountAmount > 0
      ? {
          fee_lines: [
            {
              name:
                body.volumeDiscountLabel?.trim() ||
                "Descuento por volumen",
              total: (-Math.round(body.volumeDiscountAmount)).toString(),
              tax_status: "none",
            },
          ],
        }
      : {}),
    customer_note: noteLines.join(" | "),
  };

  const auth = Buffer.from(`${KEY}:${SECRET}`).toString("base64");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const baseUrl = WC_URL.replace(/\/+$/, "");
    const ordersUrl = baseUrl.endsWith("/wp-json/wc/v3")
      ? `${baseUrl}/orders`
      : `${baseUrl}/wp-json/wc/v3/orders`;

    const res = await fetch(ordersUrl, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(wcPayload),
      signal: controller.signal,
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.id) {
      return NextResponse.json(
        {
          ok: false,
          error: data?.message || `WooCommerce error (${res.status})`,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      orderId: data.id,
      orderNumber: String(data.number ?? data.id),
      status: data.status,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to reach WooCommerce.";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
}
