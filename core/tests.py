"""core notifications/tasks testlari [P3-T3]."""

from unittest.mock import patch

import pytest
from django.contrib.auth.models import User
from django.core import mail

from core.tasks import notify_telegram_task, send_email_task


def test_send_telegram_unconfigured_skips(settings):
    settings.TELEGRAM_BOT_TOKEN = ""
    settings.TELEGRAM_ADMIN_CHAT_ID = ""
    from core.notifications import send_telegram

    assert send_telegram("test") is False


def test_send_telegram_configured_posts(settings):
    settings.TELEGRAM_BOT_TOKEN = "tok"
    settings.TELEGRAM_ADMIN_CHAT_ID = "123"
    from core.notifications import send_telegram

    with patch("core.notifications.requests.post") as mock_post:
        mock_post.return_value.raise_for_status = lambda: None
        assert send_telegram("salom") is True
        mock_post.assert_called_once()


@pytest.mark.django_db
def test_send_email_task_delivers(settings):
    settings.EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
    mail.outbox.clear()
    send_email_task("Subj", "Body", ["u@example.com"])
    assert len(mail.outbox) == 1
    assert mail.outbox[0].subject == "Subj"


@pytest.mark.django_db
def test_notify_telegram_task_calls_send(settings):
    settings.TELEGRAM_BOT_TOKEN = "tok"
    settings.TELEGRAM_ADMIN_CHAT_ID = "123"
    with patch("core.notifications.send_telegram") as mock_send:
        notify_telegram_task("hi")
    mock_send.assert_called_once_with("hi")


@pytest.mark.django_db
def test_topup_approve_sends_user_email(django_capture_on_commit_callbacks):
    from users.models import TopUpRequest

    user = User.objects.create_user(username="tu", password="pass12345", email="tu@example.com")
    topup = TopUpRequest.objects.create(user=user, amount_uzs=10000, status="pending")
    mail.outbox.clear()
    with django_capture_on_commit_callbacks(execute=True):
        topup.status = "approved"
        topup.save()  # approve -> wallet.credit + email (on_commit)
    assert len(mail.outbox) == 1
    assert "tu@example.com" in mail.outbox[0].to


@pytest.mark.django_db
def test_topup_approve_no_email_when_user_has_none(django_capture_on_commit_callbacks):
    from users.models import TopUpRequest

    user = User.objects.create_user(username="noemail", password="pass12345", email="")
    topup = TopUpRequest.objects.create(user=user, amount_uzs=5000, status="pending")
    mail.outbox.clear()
    with django_capture_on_commit_callbacks(execute=True):
        topup.status = "approved"
        topup.save()
    assert len(mail.outbox) == 0  # email yo'q -> yuborilmaydi


# --- P3-T4: davriy beat tasklar ---


@pytest.mark.django_db
def test_expire_premium():
    from datetime import timedelta

    from django.utils import timezone

    from users.tasks import expire_premium

    expired = User.objects.create_user("exp", password="pass12345")
    expired.profile.is_premium = True
    expired.profile.premium_until = timezone.now() - timedelta(days=1)
    expired.profile.save()

    active = User.objects.create_user("act", password="pass12345")
    active.profile.is_premium = True
    active.profile.premium_until = timezone.now() + timedelta(days=10)
    active.profile.save()

    assert expire_premium() == 1
    expired.profile.refresh_from_db()
    active.profile.refresh_from_db()
    assert expired.profile.is_premium is False
    assert active.profile.is_premium is True  # muddati o'tmagan — tegilmaydi


@pytest.mark.django_db
def test_cleanup_stale_topups():
    from datetime import timedelta

    from django.utils import timezone

    from users.models import TopUpRequest
    from users.tasks import cleanup_stale_topups

    user = User.objects.create_user("tp", password="pass12345")
    old = TopUpRequest.objects.create(user=user, amount_uzs=10000, status="pending")
    TopUpRequest.objects.filter(pk=old.pk).update(created_at=timezone.now() - timedelta(days=10))
    new = TopUpRequest.objects.create(user=user, amount_uzs=5000, status="pending")

    assert cleanup_stale_topups() == 1
    old.refresh_from_db()
    new.refresh_from_db()
    assert old.status == "rejected"
    assert new.status == "pending"  # yangi — tegilmaydi


@pytest.mark.django_db
def test_recompute_trending_tags():
    from django.core.cache import cache
    from django.core.files.uploadedfile import SimpleUploadedFile

    from drama.cache import catalog_key
    from drama.models import Movie, Tag
    from drama.tasks import recompute_trending_tags

    tag = Tag.objects.create(name="Drama", slug="drama")
    movie = Movie.objects.create(
        title="M",
        description="x",
        country="KR",
        poster=SimpleUploadedFile("p.jpg", b"x", content_type="image/jpeg"),
    )
    movie.tags.add(tag)
    # M2M fix: 'tags' endi modeltranslation'siz -> Count("movies") to'g'ri ishlaydi
    count = recompute_trending_tags()
    assert count == 1
    # Kalit versiyalangan [P9-T1] — barcha yozish/o'qish shu helper orqali
    cached = cache.get(catalog_key("trending_tags"))
    assert cached is not None and len(cached) == 1


# --- P10-T1: xavfsizlik headerlari (config/middleware.SecurityHeadersMiddleware) ---


def test_csp_frame_ancestors_allowlist(client):
    """ALLOWALL o'rniga aniq allowlist: o'zimiz + Telegram Web (Mini App iframe)."""
    resp = client.get("/healthz")
    csp = resp["Content-Security-Policy"]
    assert "frame-ancestors 'self' https://web.telegram.org" in csp
    assert "default-src 'self';" in csp


def test_csp_no_unsafe_eval(client):
    """hx-on addEventListener'ga almashtirilgach eval'ga ehtiyoj qolmadi."""
    csp = client.get("/healthz")["Content-Security-Policy"]
    assert "'unsafe-eval'" not in csp


@pytest.mark.django_db
def test_csp_admin_allows_eval_for_unfold(client):
    """Unfold Alpine'i eval talab qiladi — FAQAT /admin/ (staff-only) yo'lida [P14-T1].

    P10-T1 eval'ni olib tashlaganda admin interaktivligi sezilmasdan singan edi
    (sidebar/tab/palette o'lik) — jonli tekshiruv fosh qildi.
    """
    csp = client.get("/admin/login/")["Content-Security-Policy"]
    assert "'unsafe-eval'" in csp
    # eval aynan script-src ichida, boshqa direktivada emas
    script_src = next(d for d in csp.split(";") if d.strip().startswith("script-src"))
    assert "'unsafe-eval'" in script_src


def test_x_frame_options_not_allowall(client):
    """Nostandart ALLOWALL (brauzer e'tiborsiz qoldirardi) endi yo'q."""
    resp = client.get("/healthz")
    assert resp["X-Frame-Options"].upper() in {"DENY", "SAMEORIGIN"}


def test_security_headers_modernized(client):
    resp = client.get("/healthz")
    assert "X-XSS-Protection" not in resp  # deprecated — ataylab yuborilmaydi
    assert resp["Referrer-Policy"] == "strict-origin-when-cross-origin"
    assert resp["Permissions-Policy"].startswith("camera=()")
    assert resp["Cross-Origin-Opener-Policy"] == "same-origin-allow-popups"


# --- P5-T1: frontend build (Tailwind production + vendorlangan Alpine/htmx) ---


def test_no_play_cdn_or_unpkg_in_templates():
    """Play CDN (dev-vosita!) va unpkg prod shablonlardan butunlay chiqarilgan."""
    from pathlib import Path

    from django.conf import settings

    for html in (Path(settings.BASE_DIR) / "templates").rglob("*.html"):
        text = html.read_text(encoding="utf-8", errors="ignore")
        assert "cdn.tailwindcss.com" not in text, html.name
        assert "unpkg.com" not in text, html.name


def test_csp_dropped_unused_script_hosts(client):
    """Endi ishlatilmaydigan hostlar CSP script-src'dan olib tashlangan."""
    csp = client.get("/healthz")["Content-Security-Policy"]
    assert "unpkg.com" not in csp
    assert "cdn.tailwindcss.com" not in csp


def test_csp_allows_cloudflare_web_analytics(client):
    """CF Web Analytics: beacon skripti script-src'da, RUM POST hosti connect-src'da.

    Skriptni Cloudflare zona darajasida o'zi in'ektsiya qiladi (HTML'da yo'q) —
    ro'yxatdan chiqib ketsa analitika jimgina o'ladi, shu test ushlaydi.
    """
    csp = client.get("/healthz")["Content-Security-Policy"]
    script_src = next(d for d in csp.split(";") if d.strip().startswith("script-src"))
    connect_src = next(d for d in csp.split(";") if d.strip().startswith("connect-src"))
    assert "static.cloudflareinsights.com" in script_src
    assert "cloudflareinsights.com" in connect_src


def test_vendored_assets_exist():
    from django.contrib.staticfiles import finders

    assert finders.find("css/output.css")
    assert finders.find("js/app.js")
    assert finders.find("js/vendor/alpine-csp.min.js")
    assert finders.find("js/vendor/htmx.min.js")


@pytest.mark.django_db
def test_index_uses_built_assets(client):
    """Bosh sahifa build qilingan CSS + vendorlangan JS'ni ishlatadi (CDN emas)."""
    html = client.get("/").content.decode()
    assert "css/output.css" in html
    assert "js/vendor/alpine-csp.min.js" in html
    assert "js/vendor/htmx.min.js" in html
    assert 'x-data="searchBar"' in html  # Alpine komponenti ulangan


@pytest.mark.django_db
def test_swiper_is_vendored_not_cdn(client):
    """[vendor-swiper] Swiper o'z serverimizdan: jsDelivr uzilganda base.html
    <head>dagi render-blocking CSS sahifani oq qoldirardi (2026-11-30 lokal
    e2e'da ushlangan). Versiya 12.2.0: jsDelivr bergan 11.2.10 GHSA-hmx5-qpq5-p643
    (prototype pollution, <12.1.2) ostida edi — 11.x uchun tuzatish yo'q."""
    from django.contrib.staticfiles import finders

    js = finders.find("js/vendor/swiper-bundle.min.js")
    css = finders.find("css/vendor/swiper-bundle.min.css")
    assert js and css
    with open(js, encoding="utf-8") as fh:
        assert "Swiper 12.2.0" in fh.read(400)  # MIT banner saqlangan, versiya qotirilgan

    html = client.get("/").content.decode()
    assert "js/vendor/swiper-bundle.min.js" in html
    assert "css/vendor/swiper-bundle.min.css" in html
    assert "cdn.jsdelivr.net/npm/swiper" not in html


@pytest.mark.django_db
def test_bootstrap_is_vendored_not_cdn(client):
    """[vendor-bootstrap] base-users.html (login, ro'yxatdan o'tish, parol
    tiklash) Bootstrap'i o'z serverimizdan — jsDelivr uzilsa foydalanuvchi
    saytga KIRA OLMAY qolardi (render-blocking CSS). Versiya o'zgarmagan: 5.3.0."""
    from django.contrib.staticfiles import finders
    from django.urls import reverse

    css = finders.find("css/vendor/bootstrap.min.css")
    js = finders.find("js/vendor/bootstrap.bundle.min.js")
    assert css and js
    with open(js, encoding="utf-8") as fh:
        assert "v5.3.0" in fh.read(300)  # MIT banner saqlangan, versiya qotirilgan

    html = client.get(reverse("users:login")).content.decode()
    assert "css/vendor/bootstrap.min.css" in html
    assert "js/vendor/bootstrap.bundle.min.js" in html
    assert "cdn.jsdelivr.net" not in html


def test_no_template_loads_from_jsdelivr():
    """[vendor-bootstrap] Sayt shablonlari jsDelivr'ga bog'liq emas — CDN
    uzilishi sahifani oq qoldirmasin. (API hujjatlari — drf-spectacular o'z
    shablonidan jsDelivr ishlatadi, u bu yerda tekshirilmaydi.)"""
    from django.conf import settings

    bad = [
        str(tpl.relative_to(settings.BASE_DIR))
        for tpl in (settings.BASE_DIR / "templates").rglob("*.html")
        if "cdn.jsdelivr.net" in tpl.read_text(encoding="utf-8")
    ]
    assert not bad, f"jsDelivr'ga bog'liq shablonlar: {bad}"


# --- P5-T6: PWA (manifest, service worker, offline) + a11y ---


def test_manifest_served_as_manifest_json(client):
    import json

    from django.urls import reverse

    resp = client.get(reverse("manifest"))
    assert resp.status_code == 200
    assert resp["Content-Type"] == "application/manifest+json"
    data = json.loads(resp.content)
    assert data["name"] and data["short_name"]
    assert data["display"] == "standalone"
    assert data["start_url"] == "/"
    sizes = {i["sizes"] for i in data["icons"]}
    assert {"192x192", "512x512"} <= sizes  # o'rnatish uchun zarur o'lchamlar
    assert any(i["purpose"] == "maskable" for i in data["icons"])


def test_service_worker_root_scope(client):
    from django.urls import reverse

    resp = client.get(reverse("service_worker"))
    assert resp.status_code == 200
    assert "javascript" in resp["Content-Type"]
    # Ildiz-scope: SW o'z papkasidan yuqorini boshqarishi uchun SHART
    assert resp["Service-Worker-Allowed"] == "/"
    body = resp.content.decode()
    assert "addEventListener" in body and "/offline/" in body


def test_offline_page_self_contained(client):
    from django.urls import reverse

    body = client.get(reverse("offline")).content.decode()
    assert "Internet aloqasi yo'q" in body
    # Oflaynda yuklanadigan tashqi bog'liqlik BO'LMASLIGI kerak
    assert "<link" not in body
    assert "cdnjs" not in body and "googleapis" not in body


def test_pwa_icons_exist():
    from django.contrib.staticfiles import finders

    assert finders.find("img/pwa-icon-192.png")
    assert finders.find("img/pwa-icon-512.png")
    assert finders.find("img/pwa-maskable-512.png")


@pytest.mark.django_db
def test_base_links_manifest_and_registers_sw(client):
    from django.core.cache import cache

    cache.clear()
    html = client.get("/").content.decode()
    assert 'rel="manifest"' in html
    assert "serviceWorker" in html
    assert 'href="#main"' in html  # skip-link
    assert 'id="main"' in html  # skip-link nishoni
    cache.clear()


@pytest.mark.django_db
def test_mobile_nav_marks_active_section(client):
    from django.core.cache import cache
    from django.urls import reverse

    cache.clear()
    html = client.get(reverse("drama:explore")).content.decode()
    assert 'aria-current="page"' in html  # Katalog bo'limi faol belgilanadi
    cache.clear()
