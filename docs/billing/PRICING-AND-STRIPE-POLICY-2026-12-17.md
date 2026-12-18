# Isabella billing and pricing policy — 2026-12-17

## Commercial price catalog (USD)

Prices are recurring self-service prices for the Isabella API/agent workspace. Taxes are presented at checkout according to the configured Stripe tax policy and jurisdiction; this document does not claim that all tax liabilities belong to the buyer.

| Plan | Monthly | Quarterly | Annual | Effective monthly annual |
|---|---:|---:|---:|---:|
| Free | $0.00 | — | — | — |
| Premium | $23.99 | $68.37 | $244.70 | $20.39 |
| VIP / Premium Plus | $49.99 | $142.47 | $509.90 | $42.49 |
| Enterprise | Contract | Contract | Contract | Contract |

Quarterly prices reflect a 5% discount from three monthly payments. Annual prices reflect approximately 15% off twelve monthly payments. Prices are initial product hypotheses, not verified willingness-to-pay data. The enterprise plan is not self-service purchasable; it requires a signed contract.

## Stripe cost assumptions for a Mexico-based Stripe account

Official pricing page: https://stripe.com/mx/payments/pricing

- Standard successful domestic online card payment: 3.6% + MXN $3.00 per transaction.
- International card additional fee: +0.5%.
- Mandatory currency conversion additional fee: +2%.
- Stripe Billing subscriptions: 0.7% of subscription volume, when this Billing product fee applies.
- Published payment method prices exclude VAT/IVA where stated. Additional products (Connect, Tax, Radar, invoicing, disputes, instalments) can add separate fees.

Do not hard-code a USD-equivalent for the MXN $3 fixed fee. The realized amount depends on settlement currency, conversion and the account's current Stripe pricing. Do not assume Stripe Billing's 0.7% applies unless the account uses the paid Billing feature; verify the Stripe dashboard and invoice before financial forecasting.

For a conservative planning estimate on a domestic card, model processing as:
`paymentFee = grossAmount * 0.036 + 3 MXN converted using the actual settlement rate`
and add the Billing fee only if enabled:
`billingFee = subscriptionAmount * 0.007`.
International-card and FX surcharges are incremental. Stripe fees are generally not returned on refunds, so refund reserves are needed.

## Checkout implementation

- Endpoint: `POST /api/v1/billing/checkout`
- Requires an authenticated Supabase user, `ISABELLA_BILLING_ENABLED=1`, `ISABELLA_PUBLIC_URL`, a working Stripe secret, and PostgreSQL-backed revenue-fabric storage.
- Body: `{ "planCode": "premium" | "vip", "interval": "month" | "quarter" | "year" }`. If omitted, interval defaults to month for backward compatibility.
- Checkout session metadata includes `userId`, `planCode`, and `interval`.
- Successful payment/active entitlement still depends on the verified Stripe webhook and durable subscription persistence. Returning a Checkout URL is not evidence that a payment was completed.
- Price IDs are optional. If configured, they must match currency USD, the exact amount, active status, and interval; quarterly prices must use recurring month with interval_count=3. Without an ID, the server creates inline Stripe recurring price data from the fixed catalog.
- Enterprise checkout is blocked pending contract flow.

Environment variables:
`STRIPE_PRICE_PREMIUM_MONTHLY`, `STRIPE_PRICE_PREMIUM_QUARTERLY`, `STRIPE_PRICE_PREMIUM_YEARLY`, `STRIPE_PRICE_VIP_MONTHLY`, `STRIPE_PRICE_VIP_QUARTERLY`, `STRIPE_PRICE_VIP_YEARLY`.

## Unit economics and cost controls

- A subscription's net contribution is not its list price: subtract payment processing, applicable Billing fee, refunds/chargebacks, taxes payable by TAMV, model/provider usage, hosting, support, and other variable costs.
- Never advertise unlimited agent/API use unless cost exposure is bounded. Entitlements must apply usage quotas and rate limits, and API usage should be metered with per-workspace budgets.
- Keep price quoting, payment authorization, provider webhook verification, entitlement activation, ledger settlement and payout as separate states.
- Do not distribute gross checkout value. Creator-marketplace revenue share and first-party Isabella subscription revenue use distinct accounting streams.
- Before production, validate monthly/quarterly/annual Checkout sessions with Stripe test mode, webhook signatures, idempotency, cancellation, failed renewal, refunds, and actual fee invoices. This PR does not itself enable live payments or prove production readiness.

## Market comparison method

Competitor pricing changes by country, currency, plan, usage limits, and product packaging. Compare features and cost drivers rather than copying a sticker price:
- ChatGPT plans: https://openai.com/chatgpt/pricing/
- OpenAI API usage pricing: https://platform.openai.com/pricing/
- Claude plans: https://claude.com/pricing
- Anthropic API pricing: https://www.anthropic.com/pricing
- Google AI plans: https://one.google.com/about/google-ai-plans/
- Zenodo storage and quota documentation: https://help.zenodo.org/
- Figshare product and institutional offering: https://info.figshare.com/
- OpenAIRE services: https://www.openaire.eu/

Zenodo/OpenAIRE/Figshare are primarily research repository or infrastructure comparators, not direct price equivalents to an AI agent subscription. Institutionally funded or free repository access should not be used to estimate the cost of inference, agent orchestration or API calls.
