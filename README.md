# Trustline for Pipedream

Source and tests for the [Trustline](https://trustline.app) components submitted to the Pipedream registry (`components/trustline` in [PipedreamHQ/pipedream](https://github.com/PipedreamHQ/pipedream)).

Trustline sends documents for e-signature. Create a document from text or a PDF, and Trustline emails each signer a signing link, in a set order if you want one. When everyone has signed you get a tamper-evident signed PDF with a separate audit certificate and a hash-chained audit trail. Trustline is built to meet ESIGN Act and UETA requirements.

Plans: Solo $9/month (1 sender), Team $19/month (5 senders), Operator $49/month (25 senders). Every plan starts with a 14-day trial (card required). Pricing: https://trustline.app/pricing

## Components

| Key | Kind | API |
| --- | --- | --- |
| `trustline-send-document-for-signature` | action | `POST /api/v1/envelopes` from text or a PDF (URL or `/tmp` path); signers as `Name <email>`, optional signing order |
| `trustline-get-document-status` | action | `GET /api/v1/envelopes/{id}` |
| `trustline-get-download-links` | action | `GET /api/v1/envelopes/{id}/download` |
| `trustline-new-document-completed` | source (instant) | registers a webhook for `envelope.completed` on activate (`POST /api/v1/webhooks`), deletes it on deactivate, verifies the `trustline-signature` HMAC, emits the event with the document and 1-hour download links; on deploy emits the 10 most recent completed documents |

The app expects one auth field, `api_key` (a Trustline API key, `tlk_...`), sent as `Authorization: Bearer`. The API paths say `envelopes`; each one is a document.

## Tests

```sh
npm ci
npm test                                       # unit tests on recorded real API responses
TRUSTLINE_API_KEY=tlk_... npm run test:live    # against https://trustline.app, or set TRUSTLINE_BASE_URL
```

The live suite authenticates, activates the source (webhook registered, signed test delivery verified), sends a document, reads its status and deactivates the source. With `TRUSTLINE_E2E_SIGN_CMD` set to a command that signs the invite sent to `$SIGN_EMAIL`, it also runs the source on the real `envelope.completed` delivery. Lint runs in the Pipedream monorepo: `npx eslint components/trustline`.

Licence: MIT, Versatly Holdings, LLC. Support: pedro@trustline.app
