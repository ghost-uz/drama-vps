from django.conf import settings
from django.http import JsonResponse
from django.shortcuts import redirect
from django.urls import NoReverseMatch, reverse
from django_ratelimit.exceptions import Ratelimited


class RatelimitTo429Middleware:
    """django_ratelimit `Ratelimited` -> 429 Too Many Requests [P10-T2].

    Default'da PermissionDenied avlodi sifatida 403 bo'lib ketardi — klient
    "ruxsat yo'q" deb chalg'iydi; to'g'ri semantika 429 + Retry-After.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        return self.get_response(request)

    def process_exception(self, request, exception):
        if isinstance(exception, Ratelimited):
            response = JsonResponse(
                {"detail": "So'rovlar juda ko'p. Birozdan so'ng qayta urinib ko'ring."},
                status=429,
            )
            response["Retry-After"] = "60"
            return response
        return None


class SecurityHeadersMiddleware:
    """
    Yetishmayotgan xavfsizlik sarlavhalarini qo'shadi:
    CSP (frame-ancestors bilan), Permissions-Policy, CORP, Referrer-Policy.

    [P10-T1] frame-ancestors: X_FRAME_OPTIONS='ALLOWALL' (nostandart qiymat —
    brauzerlar e'tiborsiz qoldirib istalgan saytga iframe'lashga yo'l qo'yardi)
    o'rniga aniq allowlist: o'zimiz + Telegram Web (Mini App iframe). Zamonaviy
    brauzerlar frame-ancestors bor joyda X-Frame-Options'ni e'tiborsiz
    qoldiradi; XFO=SAMEORIGIN eski brauzerlar uchun fallback (prod.py).
    Telegram mobil/desktop nativ WebView ishlatadi (iframe EMAS) — cheklov
    ularga ta'sir qilmaydi.

    TEXNIK QARZ (P5-T3 bilan yopiladi): script-src'da 'unsafe-inline' qoladi —
    shablonlarda ~30 inline event-handler (onclick=...) bor; nonce qo'shilsa
    CSP2 brauzerlar 'unsafe-inline'ni e'tiborsiz qoldirib ularni sindirardi.
    Handler'lar addEventListener'ga o'tgach nonce'ga o'tiladi. 'unsafe-eval'
    esa OLIB TASHLANDI (yagona hx-on ishlatilgan joy listener'ga almashtirildi
    — htmx hx-on new Function talab qilardi).
    """

    def __init__(self, get_response):
        self.get_response = get_response
        bunny_cdn = getattr(settings, "BUNNY_STREAM_CDN_HOSTNAME", "*.b-cdn.net")
        if not bunny_cdn:
            bunny_cdn = "*.b-cdn.net"

        self.csp = " ".join(
            [
                # Standart manba — faqat o'zimiz
                "default-src 'self';",
                # Skriptlar: o'zimiz + CDN'lar + Yandex Metrika.
                # 'unsafe-inline' — inline handler'lar refaktor bo'lguncha (docstring).
                # unpkg/tailwindcss OLIB TASHLANDI [P5-T1] — htmx/Alpine/Tailwind endi
                # vendorlangan/build qilingan; hls.js [P5-T2], Swiper [vendor-swiper]
                # va Bootstrap [vendor-bootstrap] ham o'zimizda — sayt shablonlari
                # jsdelivr'ga bog'liq EMAS (core test qo'riqlaydi). jsdelivr FAQAT
                # API hujjatlari uchun qolgan: drf-spectacular /api/v1/docs/ va
                # /api/v1/redoc/ default'da swagger-ui/redoc'ni shu yerdan oladi
                # (sidecar o'rnatilsa olib tashlash mumkin; 'unsafe-inline' bor
                # ekan, uni olib tashlashning xavfsizlik foydasi kichik).
                # telegram.org — Telegram Login Widget skripti [P6-T2].
                # static.cloudflareinsights.com — Cloudflare Web Analytics beacon:
                # skriptni Cloudflare zona darajasida O'ZI in'ektsiya qiladi (HTML'da
                # yo'q), ro'yxatda bo'lmasa konsolda CSP xatosi + analitika ishlamaydi.
                # cdn.drama.uz — prod'da STATIC_URL shu hostda (GCS CDN): vendorlangan
                # birinchi-tomon JS (app.js/htmx/alpine/unfold) 'self'dan EMAS, shu
                # yerdan keladi; ro'yxatda bo'lmasa brauzer butun sayt JS'ini bloklaydi
                # (admin login unfold x-cloak sabab butunlay oq ekran bo'lib qoladi).
                "script-src 'self' 'unsafe-inline'"
                " cdn.drama.uz"
                " cdn.jsdelivr.net"
                " cdnjs.cloudflare.com"
                " mc.yandex.ru"
                " mc.yandex.com"
                " static.cloudflareinsights.com"
                " telegram.org;",
                # Stillar: o'zimiz + Google Fonts + FA + jsdelivr + inline stillar
                "style-src 'self' 'unsafe-inline'"
                " fonts.googleapis.com"
                " cdnjs.cloudflare.com"
                " cdn.drama.uz"
                " cdn.jsdelivr.net;",
                # Shriftlar
                "font-src 'self' fonts.gstatic.com cdnjs.cloudflare.com cdn.drama.uz data:;",
                # Rasmlar + Yandex Metrika pikseli
                f"img-src 'self' data: blob:"
                f" cdn.drama.uz"
                f" mc.yandex.ru"
                f" mc.yandex.com"
                f" {bunny_cdn}"
                f" *.bunnycdn.com;",
                # Video/audio (HLS segmentlari Bunny CDN dan keladi)
                f"media-src 'self' blob: cdn.drama.uz {bunny_cdn} *.bunnycdn.com;",
                # Ajax/fetch/WebSocket
                # cloudflareinsights.com — CF Web Analytics beacon RUM ma'lumotni
                # shu hostga POST qiladi (skript static.* dan, ma'lumot apex'ga).
                f"connect-src 'self'"
                f" cdn.drama.uz"
                f" cloudflareinsights.com"
                f" mc.yandex.ru"
                f" mc.yandex.com"
                f" {bunny_cdn}"
                f" *.bunnycdn.com;",
                # BIZ kimni iframe'laymiz (video embed)
                f"frame-src 'self'"
                f" {bunny_cdn}"
                f" *.bunnycdn.com"
                f" iframe.mediadelivery.net"
                f" oauth.telegram.org"  # Telegram Login Widget iframe [P6-T2]
                f" *.youtube.com"
                f" *.youtube-nocookie.com;",
                # KIM BIZNI iframe'lay oladi: o'zimiz + Telegram Web [P10-T1]
                "frame-ancestors 'self'"
                " https://web.telegram.org"
                " https://webk.telegram.org"
                " https://webz.telegram.org;",
                # Web Worker (HLS.js worker ishlatadi)
                "worker-src 'self' blob:;",
                # Object/embed teglari — yopilgan
                "object-src 'none';",
                # Base tegin o'zgartirishdan himoya
                "base-uri 'self';",
                # Forma submit — faqat o'zimizga
                "form-action 'self';",
            ]
        )
        # [P14-T1] Unfold admin oddiy Alpine yuklaydi — x-data ifodalari
        # 'unsafe-eval'siz ishlamaydi (P10-T1 eval'ni saytdan olib tashlaganda
        # admin interaktivligi sezilmasdan singan edi — jonli tekshiruv fosh
        # qildi). Eval FAQAT /admin/ (staff-only) yo'liga qaytariladi;
        # ommaviy sayt CSP'si qat'iyligicha qoladi.
        self.csp_admin = self.csp.replace(
            "script-src 'self' 'unsafe-inline'",
            "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
        )
        # [V2D-T1] TMDB import qidiruvida poster-thumbnail'lar image.tmdb.org'dan
        # keladi — faqat admin (staff-only) CSP'siga qo'shiladi, ommaviy sayt emas.
        self.csp_admin = self.csp_admin.replace(
            "img-src 'self' data: blob:",
            "img-src 'self' data: blob: image.tmdb.org",
        )

        # [RFC 8288 / RFC 9727] Agent-discovery Link sarlavhasi.
        # HTML sahifalarda MAVJUD API resurslarini e'lon qiladi — avtomatlashgan
        # agentlar (crawler/LLM) HTML'ni tahlil qilmasdan, faqat javob
        # sarlavhasidan OpenAPI sxemasi va hujjatlarni topa oladi:
        #   service-desc — mashina o'qiydigan API ta'rifi (drf-spectacular OpenAPI)
        #   service-doc  — inson o'qiydigan hujjat (Swagger UI)
        # URL'lar reverse() bilan ISH BOSHIDA (bir marta) quriladi: endpoint
        # mavjudligini tekshiradi — yo'q bo'lsa Link umuman qo'shilmaydi (hech
        # qachon 404'ga ishora qilmaymiz). Nisbiy URL: domenga bog'liq emas
        # (localhost/staging/drama.uz) — so'rov URL'iga nisbatan hal qilinadi.
        try:
            self.link_header: str | None = ", ".join(
                [
                    f'<{reverse("api:schema")}>; rel="service-desc";'
                    ' type="application/vnd.oai.openapi+json"',
                    f'<{reverse("api:docs")}>; rel="service-doc"; type="text/html"',
                ]
            )
        except NoReverseMatch:
            self.link_header = None

    def __call__(self, request):
        response = self.get_response(request)

        # Content-Security-Policy
        if "Content-Security-Policy" not in response:
            is_admin = request.path.startswith("/admin/")
            response["Content-Security-Policy"] = self.csp_admin if is_admin else self.csp

        # Permissions-Policy — keraksiz brauzer APIlarini o'chiradi
        if "Permissions-Policy" not in response:
            response["Permissions-Policy"] = (
                "camera=(), microphone=(), geolocation=(), "
                "payment=(), usb=(), gyroscope=(), "
                "accelerometer=(), magnetometer=()"
            )

        # Cross-Origin-Resource-Policy
        if "Cross-Origin-Resource-Policy" not in response:
            response["Cross-Origin-Resource-Policy"] = "cross-origin"

        # Referrer-Policy (HTTP header sifatida)
        if "Referrer-Policy" not in response:
            response["Referrer-Policy"] = "strict-origin-when-cross-origin"

        # X-XSS-Protection ATAYIN yuborilmaydi [P10-T1]: header deprecated,
        # eski brauzerlarda XSS Auditor'ni suiiste'mol qilish xavfi bor edi.

        # Link (agent-discovery) — FAQAT HTML javoblarga [RFC 8288].
        # text/html sharti API/JSON, media va HLS video segment javoblarini
        # ifloslantirmaslik uchun. Mavjud "Link"ni bosib o'tmaymiz (masalan,
        # DRF pagination o'z Link'ini qo'ysa — u JSON, baribir bu shartga tushmaydi).
        if (
            self.link_header
            and "Link" not in response
            and response.get("Content-Type", "").startswith("text/html")
        ):
            response["Link"] = self.link_header

        return response


class AdminTwoFactorMiddleware:
    """/admin/ uchun 2FA (TOTP) sharti [P10-T4].

    Staff parol bilan kirgach, sessiya OTP bilan tasdiqlanmagan bo'lsa
    /admin-2fa/ sahifasiga yo'naltiriladi (u yerda django-otp token formasi).
    Login sahifasi anonimga ochiq qoladi (is_authenticated sharti), logout
    esa tasdiqsiz ham ishlaydi — foydalanuvchi qulflanib qolmasin.
    ADMIN_REQUIRE_2FA=False (dev/test default) butunlay o'chiradi.

    MUHIM: django_otp.middleware.OTPMiddleware SHU middleware'dan OLDIN
    turishi shart (is_verified() o'sha yerda paydo bo'ladi).
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if (
            settings.ADMIN_REQUIRE_2FA
            and request.path.startswith("/admin/")
            and not request.path.startswith("/admin/logout")
            and request.user.is_authenticated
            and request.user.is_staff
            and not request.user.is_verified()
        ):
            return redirect("admin_2fa_verify")
        return self.get_response(request)
