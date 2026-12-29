# Payments

Customers buy credits on the page of our payment provider. After a payment the provider calls us.

- It sends `POST` with a JSON body, for example
  `{ "id": "evt_81", "type": "payment.succeeded", "data": { "orgId": "org_1", "credits": 500 } }`.
- The header `X-Signature` holds the HMAC-SHA256 of the body in hex. The key is the
  shared secret of the account, in our case `PAYMENTS_SECRET`.
- Any answer other than 2xx, or none within ten seconds, is taken as a failure. The provider then sends the event again, for up
  to three days.
- Other types of events may be added at any time.
