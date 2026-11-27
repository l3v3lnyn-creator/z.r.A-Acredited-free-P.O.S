# Lusaka POS

Retail, restaurant and hospitality point of sale with ZRA smart invoicing,
inventory, stock control and mobile money.

## Run locally

```bash
npm install
npm run dev
```

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env`. Supabase
migrations and the edge functions live in `supabase/`. See
`PRODUCTION_CHECKLIST.md` before using this with real sales.

## Android / installable web app

The app is a responsive PWA:

- Deploy it over HTTPS (Web Bluetooth and PWA installation require a secure
  context). `localhost` is also treated as secure for development.
- Open the site in Chrome or Edge on Android, then use **Install app** /
  **Add to Home screen**.
- The manifest, PNG icons and safe-area handling are included. The app uses
  `interactive-widget=resizes-content` so Android keyboards resize forms instead
  of covering them.

## Receipt printing

Configure the printer in **Settings → Printer**, then use **Test connection**
and **Print test receipt** before making a sale.

Supported paths:

- **Bluetooth Low Energy (BLE) ESC/POS printers** — printed directly from the
  app with Web Bluetooth on Android Chrome/Edge (and desktop Chrome/Edge).
  Common Epson, Star, ISSC, Xprinter, Goojprt and generic BLE service UUIDs are
  probed automatically. Receipts and the ZRA QR code are converted to ESC/POS
  raster data and sent in 20-byte chunks.
- **USB / network printers** — use the Android/browser system print dialog.
  Browsers cannot open raw TCP port 9100 or raw USB printer endpoints.
- **No printer configured** — receipts open in the system print dialog.

### Bluetooth limitation

Web Bluetooth supports **BLE**, not Bluetooth Classic SPP. Many inexpensive
58 mm thermal printers are Classic-only. Those printers will not appear in the
Bluetooth picker; use the Android print dialog, a vendor Android app, or a
BLE-capable printer instead. iOS Safari does not support Web Bluetooth.

If direct Bluetooth printing fails, the receipt dialog offers **Use system
print** as a fallback.

## Mobile money and fiscalisation

Mobile money stays in manual mode until valid MTN, Airtel or Zamtel credentials
are configured. Mobile-money sales stay in `payment_pending` until the payment
is confirmed, then they are submitted to ZRA.

## ZRA Smart Invoice

A TPIN on its own cannot fiscalise a sale. Choose one provider in
**Settings → ZRA Smart Invoice**:

### DigiTax (recommended)

1. Sign up at DigiTax and create a business with your ZRA TPIN.
2. Open **Integrations** in the DigiTax dashboard and create an API key.
3. In the POS, enter the **10-digit TPIN** and paste the **DigiTax API key**.
4. Leave the base URL as `https://api.digitax.tech/zm/v1` unless DigiTax gives
   you a different endpoint, then use **Test connection**.

DigiTax queues sales with ZRA and returns the receipt URL, signature and tax
summary. A `pending` sale is accepted but not yet fiscalised; the POS refreshes
it with `GET /sales/{id}` and only marks it `fiscalised` when the status is
`completed`. Items are registered automatically before their first sale.

### Direct VSDC

Use this only if you have a registered VSDC device. Enter the TPIN, branch ID,
and the device **Api-Key** issued by ZRA (or your VSDC provider). This is not the
same as the TPIN.

Saving one provider clears the other provider's key so a sale is never sent to
the wrong endpoint.

### Deploying the proxy

The DigiTax/VSDC calls run in the `zra-proxy` Supabase Edge Function:

```bash
npx supabase functions deploy zra-proxy
```

The function reads `zra_config` from the database. No DigiTax or VSDC secret
needs to be stored in Edge Function environment variables. Apply the migrations
in `supabase/migrations/` before using the compliance screens.
