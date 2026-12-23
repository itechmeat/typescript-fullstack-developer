export async function startCheckout(cents: number): Promise<void> {
  const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${import.meta.env["STRIPE_SECRET_KEY"]}` },
    body: new URLSearchParams({
      mode: "payment",
      success_url: `${location.origin}/thanks`,
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "eur",
      "line_items[0][price_data][unit_amount]": String(cents),
      "line_items[0][price_data][product_data][name]": "Order",
    }),
  });
  const session = (await response.json()) as { url: string };
  location.assign(session.url);
}
