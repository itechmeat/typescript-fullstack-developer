# Webhook of the shop

The shop sends `POST /webhooks/shop` for each paid order. A recorded request:

```
POST /webhooks/shop HTTP/1.1
Content-Type: application/json
X-Shop-Signature: sha256=5c0b0c6d1f...

{"id":"evt_1","type":"order.paid","data":{"orderId":"o_17","paidAt":"2026-11-02T10:15:00+01:00"}}
```

The signature is the HMAC-SHA256 of the raw body, in hex. The shared secret is in
`SHOP_WEBHOOK_SECRET`.
