# Beauty & Baby: new storefront design (change notes)

This file is included in both zips (frontend and backend). It describes every change made to your two projects.

## What stays the same

- The domain, the ports (frontend 1008, API 1009 at `server.beautyandbabybd.com`) and every environment variable. No new variables were added.
- The frontend still reads `VITE_API_ORIGIN`. If that isn't set, it falls back to `<hostname>:1009`, exactly as before.
- The existing API routes, login, checkout (including the Idempotency-Key header), order tracking, the admin and its routes.
- The existing database. No migration is needed and nothing is renamed or removed.

## Database changes (all additive, all optional)

Old documents keep working: missing fields fall back to defaults when they are read.

| Collection | New fields | Default | Notes |
|---|---|---|---|
| `products` | `nameBn`, `descriptionBn`, `usageBn` | `''` | Bangla text. The shop shows the English text when these are empty. |
| `products` | `ageMin`, `ageMax` (months, 0–240) | `0` | `0` means "not set". Products with no ages don't appear in the age filter. |
| `products` | `batteries` (`''`, `none`, `included`, `not-included`) | `''` | |
| `products` | `safety[]` (`small-parts`, `adult-supervision`, `not-under-3`, `not-under-36m-cord`, `outdoor-only`, `packaging`) | `[]` | |
| `products` | (existing `giftEligible`) | – | Now also means "can go in a gift box". |
| `categories` | `nameBn`, `descriptionBn` | `''` | |
| `settings` | `giftWrapFee` | `50` | In taka. If it isn't set, 50 is used. |
| `settings` | `announcementBn`, `heroTitleBn`, `heroAccentBn`, `heroDescriptionBn` | `''` | |
| `orders` (new orders only) | `giftWrap`, `giftBox` (bool), `giftNote` (≤300 chars), `giftWrapFee`, `bundleDiscount` | – | Old orders have no such fields. They still track and edit normally (tested). |
| **`bundles`** (new collection) | `name`, `nameBn`, `description`, `descriptionBn`, `pickCount` (2–10), `maxItemPrice` (0 = no limit), `discountType` (`none`/`percent`/`fixed`), `discountValue`, `freeGiftWrap`, `active` | – | Gift box rules. Managed in the admin under **Gift boxes**. |

**Important for the live site:** the gift box feature stays hidden until two things are done in the admin:
1. Create a gift box under **Gift boxes**.
2. Tick "Available for gift box" on some products.

The seed script creates a default gift box only on a brand-new, empty database.

## How the gift box works (`commerce.js` → `quote()`)

- The first **active** gift box rule is used.
- These items count towards the box: `giftEligible` products with a price above 0 (and at or below `maxItemPrice`, if one is set).
- The box needs `pickCount` such items. Any discount applies to the dearest `pickCount` items.
- Gift wrapping is free with a gift box when `freeGiftWrap` is on. Otherwise it costs `settings.giftWrapFee`.
- `total = subtotal − coupon discount − bundleDiscount + giftWrapFee + shipping`. The bundle discount is never more than the subtotal minus the coupon discount.
- All prices are still calculated on the server only.

## Backend files changed

- `validation.js`: the new fields above, the `bundles` schema, and `giftWrap`/`giftBox` on the cart and `giftNote` on the order.
- `commerce.js`: `activeBundle()`, `giftBox()`, the gift lines in `quote()`, and `createOrder` now stores the gift fields.
- `app.js`:
  - `/api/store` now returns `bundle`.
  - `/api/products` takes new filters `age` (`0-12m`, `1-2y`, `3-5y`, `6-8y`, `9y+`), `sale=1`, `instock=1` and `gift=1`, plus `sort=saving`. Search also looks at the Bangla name and description.
  - Order tracking also returns the price breakdown and the gift fields.
  - The security policy (CSP) now allows Google Fonts (`fonts.googleapis.com` styles, `fonts.gstatic.com` fonts).
- `email.js`: the order confirmation email shows the gift box or gift wrap, and the card message.
- `seed.js`:
  - `giftWrapFee: 50` and a default gift box, on fresh databases only.
  - **Fixed an existing bug:** `seed()` only looked for an `owner` user, but it creates the admin with role `admin`. So on every restart it tried to create the admin again and crashed with a duplicate-key (E11000) error. It now checks for `owner` or `admin`.
- Admin CRUD for `bundles` works automatically through the existing generic admin routes.

## Frontend files changed

- The storefront is redesigned. Its styles are in `src/shop/shop.css` and scoped under `.bb`, so they don't affect the admin.
- The old CSS (`prototype.css`, `styles.css`, `password.css`) is now imported only by the admin.
- New files:
  - `src/i18n.jsx` and `src/messages.js`: an English/বাংলা switch, saved in localStorage as `bb-lang`.
  - `src/shop/ui.jsx`: header, footer, product cards and other shared parts.
- `src/Home.jsx` and `src/StorePages.jsx` are rewritten: shop with filters, product page, gift box, wishlist, bag, 4-step checkout, order success, tracking, account and static pages.
- `src/context.jsx` is rewritten. The cart now also stores `slug` and `nameBn`; old carts saved in browsers still load.
- `src/components.jsx` now holds only the parts the admin uses.
- `src/admin/Admin.jsx` additions:
  - A **Gift boxes** page.
  - In the product editor: "Toy details" (ages, batteries, safety) and "Bangla (optional)".
  - Bangla fields for categories.
  - In settings: Bangla announcement and hero text, and the gift wrap fee.
  - In the order editor: the gift box, gift wrap and card message.
  - Signing out now does a full page reload.
- `src/main.jsx`:
  - New routes `/bag` (`/cart` still works), `/gift-box`, `/wishlist` and `/order-success`, and `/track-order` as another address for `/track`.
  - The admin is now lazy-loaded.
- `index.html`: fonts (Baloo 2, Baloo Da 2, Nunito), title, description and theme colour.
- `public/assets/logo-white.webp` and `.png`: the white logo used in the header and footer.

## Testing done (locally, against a copy-style test database, never the live one)

- `npm run build` (frontend) passes.
- I placed an order with the **original** code first. Then I switched to the new code and checked:
  - Admin login works. The old settings document loads and saves with the new fields.
  - The old order still tracks, and the admin can edit it.
  - Products saved with the new fields keep their stock unchanged.
  - The age, sale, gift and Bangla search filters work.
  - Gift box pricing: the percent discount, free wrap, the plain wrap fee, and ignoring the box when the bag has too few items.
  - Placing an order reduces stock, and tracking shows the gift details.
- In the browser:
  - The home, shop, product, bag and checkout pages. A full checkout in Bangla, then tracking that order.
  - Admin: Gift boxes, the product editor, and the order editor with the gift note.
  - Mobile layouts.

**Not tested:** the live database, IIS or the deploy step, the backend serving the built `dist`, or sending real emails.
Also, `npm test` in the frontend points to a `tests/` folder that doesn't exist (this was already the case in the code we received).

## Suggested rollout

1. Back up the database (`npm run backup` in the backend).
2. Deploy the backend, then build and deploy the frontend.
3. In the admin: set the gift wrap fee (Settings), create a gift box (Gift boxes), and fill in ages and the "Available for gift box" tick on products.
