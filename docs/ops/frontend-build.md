# Frontend build (Tailwind + Alpine + htmx) [P5-T1]

## Stack

- **Tailwind CSS 3** — production build (purge + minify) → `static/css/output.css`
  (~50KB; Play CDN `cdn.tailwindcss.com` OLIB TASHLANGAN — u dev-vosita edi va
  brauzerda runtime kompilyatsiya qilardi).
- **Alpine.js (CSP build)** — `static/js/vendor/alpine-csp.min.js`. CSP'da
  `'unsafe-eval'` yo'qligi uchun ODDIY build ishlamaydi. Komponentlar
  `static/js/app.js` da `Alpine.data()` bilan registratsiya qilinadi;
  shablonda `x-data="dropdown|modal|searchBar"` — inline ifoda EMAS.
- **htmx 1.9.12** — `static/js/vendor/htmx.min.js` (ikkala bazada BIR versiya;
  oldin jsdelivr 1.9.12 + unpkg 1.9.10 aralash edi).
- **Swiper 12.2.0** — `static/js/vendor/swiper-bundle.min.js` +
  `static/css/vendor/swiper-bundle.min.css` (bosh sahifa hero slayderi).
  Oldin jsdelivr `swiper@11` edi: (1) `<head>`dagi render-blocking CSS CDN
  uzilsa sahifani oq qoldirardi (2026-11-30 jsDelivr bir necha daqiqa
  ochilmadi); (2) u bergan 11.2.10 GHSA-hmx5-qpq5-p643 (prototype pollution,
  <12.1.2) ostida — 11.x uchun tuzatish yo'q. 11→12 A/B (390/1440px):
  slaydlar geometriyasi va transform'lari bir xil.
- **Bootstrap 5.3.0** — `static/css/vendor/bootstrap.min.css` +
  `static/js/vendor/bootstrap.bundle.min.js` (FAQAT `base-users.html`: kirish,
  ro'yxatdan o'tish, parol tiklash). Oldin jsdelivr'dan edi — uzilsa
  foydalanuvchi saytga kira olmasdi. Fayllar jsdelivr nusxasi bilan
  bayt-bayt bir xil (sha256), npm audit toza.
- **jsDelivr** — sayt shablonlarida ENDI YO'Q (`core/tests.py`
  `test_no_template_loads_from_jsdelivr`). CSP'da faqat drf-spectacular
  API hujjatlari (`/api/v1/docs/`, `/api/v1/redoc/`) uchun qolgan.

## Buyruqlar

    npm ci                # bog'liqliklar (node 20+)
    npm run build:css     # production CSS (purge+minify)
    npm run watch:css     # dev rejim (fayl o'zgarishida qayta build)

## Qoidalar

1. **`output.css` REPOGA COMMIT QILINADI** — Docker image va CI'da node yo'q
   (P13-T2 da qayta ko'rilishi mumkin). Shablonlarda YANGI Tailwind klass
   ishlatsangiz `npm run build:css` ni qayta ishga tushirib commit qiling,
   aks holda klass prod'da ishlamaydi (purge uni bilmaydi).
2. **Yangi Alpine komponenti** — `static/js/app.js` ga `Alpine.data(...)`
   qo'shiladi (alpine:init ichida). Inline `x-data="{...}"` YOZMANG — CSP
   build uni bajarmaydi.
3. **Vendor yangilash** — `npm i -D paket@versiya --ignore-scripts`, so'ng dist
   faylni `static/js/vendor/` (CSS — `static/css/vendor/`) ga nusxalang (manba:
   `node_modules/@alpinejs/csp/dist/cdn.min.js`, `node_modules/htmx.org/dist/
   htmx.min.js`, `node_modules/swiper/swiper-bundle.min.{js,css}`,
   `node_modules/bootstrap/dist/{css/bootstrap.min.css,js/bootstrap.bundle.min.js}`). Oldin
   `npm audit` toza bo'lsin; CSS'dagi `url()` havolalari prod storage'da
   qayta yoziladi (`config/custom_storage.py`) — mavjud bo'lmagan faylga
   havola collectstatic'ni yiqitadi. Versiya `core/tests.py`dagi
   `test_swiper_is_vendored_not_cdn` banner tekshiruvida ham yangilanadi.
4. **Ranglar** — `brand`/`dark`/`card`/`drama-green`/`drama-dark`
   `tailwind.config.js` da (base-users Play-CDN inline konfiguratsiyasidan
   ko'chirilgan).

## Cache (prod)

`GS_OBJECT_PARAMETERS = {"cache_control": "public, max-age=86400"}` (prod.py) —
collectstatic GCS'ga yuklaganda obyektlarga 1 kunlik cache header yoziladi
(cdn.drama.uz shuni beradi). Fayl nomlari hash'lanmagani uchun "immutable"
qo'yilmagan; hash'lash (ManifestStaticFilesStorage) — kelajak optimizatsiya.
