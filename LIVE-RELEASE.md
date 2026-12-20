# eSpravki.bg — live release preparation

This branch is NOT the production release. The existing public main and sandbox-checkout branches are unchanged. The live payment adapter is internal and has no HTTP endpoint or public checkout yet.
 
- Production-only flag ESPRAVKI_LIVE_ENABLED=false is configured on Vercel. Do not set it to true until the release is reviewed.
- STRIPE_LIVE_KEY: restricted live Stripe key, minimum Checkout Sessions read/write permissions confirmed in sandbox; no key in source code.
- STRIPE_LIVE_WEBHOOK_SECRET: separate live webhook signing secret; create endpoint only after a production webhook handler is deployed and verified. Handle checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed. Idempotently persist and match session ID, amount, order ID, currency; use events, not success page.
- ESPRAVKI_LIVE_DATABASE_URL: a separate Neon project/database with distinct credentials and access grants, no connection to test data. Preview must not receive production credentials.
- ESPRAVKI_LIVE_RESEND_API_KEY: sending-only key scoped to verified sender domain, production only.
- ESPRAVKI_LIVE_DATA_KEY: independent strong encryption key in sensitive server environment; design encryption, rotation and retention before accepting personal data.
- ESPRAVKI_LIVE_ADMIN_READY, ESPRAVKI_LIVE_PRIVACY_READY, ESPRAVKI_LIVE_ACCOUNTING_READY deliberately not configured. Do not set them until verified.
- Build secure production administrator authentication and authorization (managed MFA, session cookies, CSRF, rate-limits, audit events), encrypted order data, deletion schedule, verified production email notifications, protected PDF delivery, refund/withdrawal workflow.
- Review legal basis for client-provided third-party data, registry access/use constraints, processor agreements, secure document processing, consumer terms, withdrawal and accounting with appropriate professionals.
- Check domain, Stripe account payouts, live webhook retries, reconciliation, failed payments, duplicate events, access controls and consent recording. First genuine purchase only once public release is ready. Test card numbers only in sandbox.
- Avoid real personal data and payment details in test environments. No secrets in code, logs, emails or chat.
