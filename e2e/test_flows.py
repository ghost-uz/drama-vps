"""E2E kritik oqimlar [P11-T4] — Playwright (chromium) + Django live_server.

Ishga tushirish: `pytest -m e2e` (default'da SKIP — conftest hook). Brauzer:
`python -m playwright install chromium`. Har test `django_db(transaction=True)`:
seed ma'lumot COMMIT bo'ladi -> live_server thread'i uni ko'radi (oddiy `django_db`
tranzaksiyaga o'raladi + rollback -> alohida server thread ko'rmaydi).

Qamrov: browse, ro'yxatdan o'tish, kirish, free qism (gating), VIP gate, VIP xarid
gate'ni ochadi. CSRF/JS haqiqiy brauzerda ishlaydi — bu API testlaridan farqi.
"""

import pathlib

import pytest
from django.contrib.auth.models import User
from playwright.sync_api import expect

pytestmark = [pytest.mark.e2e, pytest.mark.django_db(transaction=True)]


def _seed_movie_with_episodes(is_vip=False, episodes=12):
    from drama.factories import EpisodeFactory, MovieFactory

    movie = MovieFactory(title="E2E Drama", is_vip=is_vip)
    for i in range(1, episodes + 1):
        EpisodeFactory(movie=movie, episode_number=i, bunny_video_id=f"vid{i}")
    return movie


def test_browse_home_to_movie_detail(live_server, page):
    """Bosh sahifa yuklanadi -> katalog kartasiga bosish -> kino detali ochiladi."""
    from drama.factories import MovieFactory

    movie = MovieFactory(title="Topiladigan Drama")
    page.goto(live_server.url)
    assert "Drama" in page.title()
    page.locator(f'a[href="{movie.get_absolute_url()}"]').first.click()
    page.wait_for_load_state()
    assert "Topiladigan Drama" in page.title()


def test_home_hero_slider_works_without_jsdelivr(live_server, page):
    """[vendor-swiper] jsDelivr ochilmasa ham bosh sahifa slayderi ishlaydi —
    Swiper o'z serverimizdan keladi (CDN uzilishi sahifani oq qoldirmasin)."""
    import re

    from drama.factories import MovieFactory
    from drama.models import TopSlider

    for i in range(4):  # Swiper faqat 2+ slaydda ishga tushadi
        TopSlider.objects.create(movie=MovieFactory(title=f"Slayd Kino {i}"), sort_order=i)
    page.route("https://cdn.jsdelivr.net/**", lambda route: route.abort())
    page.goto(f"{live_server.url}/")

    page.wait_for_function("() => typeof Swiper === 'function'")
    expect(page.locator(".hero-swiper")).to_have_class(re.compile(r"\bswiper-initialized\b"))


def test_login_page_works_without_jsdelivr(live_server, page):
    """[vendor-bootstrap] jsDelivr ochilmasa ham kirish sahifasi Bootstrap bilan
    ishlaydi — foydalanuvchi saytga kira olmay qolmasin."""
    page.route("https://cdn.jsdelivr.net/**", lambda route: route.abort())
    page.goto(f"{live_server.url}/users/login/")

    page.wait_for_function("() => typeof bootstrap === 'object' && !!bootstrap.Modal")
    expect(page.locator("#id_username")).to_be_visible()


def test_register_creates_user_and_redirects_to_login(live_server, page):
    """Ro'yxatdan o'tish formasi -> user DB'da yaratiladi -> login sahifasiga yo'naltiriladi."""
    page.goto(f"{live_server.url}/users/register/")
    page.fill("#id_username", "e2e_newbie")
    page.fill("#id_email", "e2e_newbie@test.uz")
    page.fill("#id_password1", "Str0ngPass!2026")
    page.fill("#id_password2", "Str0ngPass!2026")
    page.click("button[type=submit]")
    page.wait_for_url("**/users/login/**")
    assert User.objects.filter(username="e2e_newbie").exists()


def test_login_authenticates(live_server, page):
    """Kirish -> bosh sahifaga (LOGIN_REDIRECT_URL) + header profil havolasini ko'rsatadi."""
    from users.factories import UserFactory

    user = UserFactory(username="e2e_login")  # paroli "pass12345"
    page.goto(f"{live_server.url}/users/login/")
    page.fill("#id_username", "e2e_login")
    page.fill("#id_password", "pass12345")
    page.click("button[type=submit]")
    # Autentifikatsiya: header profil havolasi endi /users/profile/<user>/ ga ketadi
    expect(page.get_by_label("Profilga kirish")).to_have_attribute(
        "href", f"/users/profile/{user.username}/"
    )


def test_free_episode_not_gated(live_server, page):
    """1-qism (<=10) VIP kinoda ham anonim uchun TEKIN — VIP gate ko'rinmaydi."""
    movie = _seed_movie_with_episodes(is_vip=True, episodes=12)
    page.goto(f"{live_server.url}{movie.get_absolute_url()}?episode=1")
    assert "1-qism" in page.title()
    assert page.get_by_text("VIP Bo'lim").count() == 0


def test_vip_episode_gated_for_anonymous(live_server, page):
    """11+ qism VIP kinoda anonim uchun QULF — VIP gate ko'rinadi."""
    movie = _seed_movie_with_episodes(is_vip=True, episodes=12)
    page.goto(f"{live_server.url}{movie.get_absolute_url()}?episode=11")
    expect(page.get_by_text("VIP Bo'lim")).to_be_visible()
    expect(page.get_by_text("premium obuna kerak")).to_be_visible()


def test_vip_purchase_unlocks_gate(live_server, page):
    """Uchdan-uchgacha: kirish -> 11-qism qulf -> VIP xarid (Coin) -> 11-qism ochiladi."""
    from users.factories import UserFactory
    from users.models import SubscriptionPlan

    movie = _seed_movie_with_episodes(is_vip=True, episodes=12)
    SubscriptionPlan.objects.create(name="VIP 1 oy", price_coins=100, duration_days=30)
    user = UserFactory(username="e2e_vip")
    user.profile.balance = 500  # xarid uchun Coin
    user.profile.save()

    page.goto(f"{live_server.url}/users/login/")
    page.fill("#id_username", "e2e_vip")
    page.fill("#id_password", "pass12345")
    page.click("button[type=submit]")
    expect(page.get_by_label("Profilga kirish")).to_have_attribute(
        "href", f"/users/profile/{user.username}/"
    )

    ep11 = f"{live_server.url}{movie.get_absolute_url()}?episode=11"
    page.goto(ep11)
    expect(page.get_by_text("VIP Bo'lim")).to_be_visible()  # xariddan OLDIN qulf

    page.goto(f"{live_server.url}/users/subscription/")
    # "networkidle" ISHLATMA — Yandex-metrika doim ping qiladi, hech qachon idle bo'lmaydi.
    # Buy tugmasi POST -> redirect; navigatsiya "load"gacha kutiladi (xarid commit bo'ladi).
    with page.expect_navigation():
        page.locator('form[action="/users/buy-vip/"] button[type=submit]').first.click()

    page.goto(ep11)
    assert page.get_by_text("VIP Bo'lim").count() == 0  # xariddan KEYIN ochiq


def test_comment_reply_flow(live_server, page):
    """[V2B-T1] Oddiy user izohga javob yozadi (ilgari superuser-only edi):
    Fikrlar sheet -> 'Javob berish' -> indikator -> yuborish -> javob thread
    konteynerida (#replies-<root>) badge bilan ko'rinadi; DB'da parent=root."""
    from drama.factories import EpisodeFactory, MovieFactory
    from drama.models import Review
    from users.factories import UserFactory

    movie = MovieFactory(title="Reply Drama")
    EpisodeFactory(movie=movie, episode_number=1, bunny_video_id="vid1")
    author = UserFactory(username="e2e_author")
    root = Review.objects.create(user=author, movie=movie, text="Zo'r kino ekan!")
    replier = UserFactory(username="e2e_replier")

    page.goto(f"{live_server.url}/users/login/")
    page.fill("#id_username", "e2e_replier")
    page.fill("#id_password", "pass12345")
    page.click("button[type=submit]")
    expect(page.get_by_label("Profilga kirish")).to_have_attribute(
        "href", f"/users/profile/{replier.username}/"
    )

    page.goto(f"{live_server.url}{movie.get_absolute_url()}")
    page.locator("#tapToPlay").click()  # play-overlay butun ekranni qoplaydi — yopamiz
    page.locator('.r-act-item[title="Fikrlar"]').click()  # izohlar sheet'ini ochish
    page.get_by_role("button", name="Javob berish").click()
    expect(page.locator("#replyIndicator")).to_be_visible()
    expect(page.locator("#replyIndicatorName")).to_contain_text("e2e_author")

    page.fill('#rCommentForm textarea[name="text"]', "Roziman!")
    page.click("#rCommentForm button[type=submit]")

    # HTMX javobni thread konteyneriga beforeend qiladi; indikator yopiladi
    expect(page.locator(f"#replies-{root.id}")).to_contain_text("Roziman!")
    expect(page.locator(f"#replies-{root.id}")).to_contain_text("javob berdi")
    expect(page.locator("#replyIndicator")).to_be_hidden()
    assert Review.objects.filter(text="Roziman!", parent=root, user=replier).exists()


def test_comment_write_then_reply_flow(live_server, page):
    """[comment-fix] Foydalanuvchi YANGI yozgan izohiga darhol javob beradi.

    Prod'dagi bug stsenariysi: eski (stale) player.js'da prepareReply stub edi;
    endi comments.js alohida fayl + hash'langan statik nom bilan keladi."""
    from drama.factories import EpisodeFactory, MovieFactory
    from drama.models import Review
    from users.factories import UserFactory

    movie = MovieFactory(title="Fresh Reply Drama")
    EpisodeFactory(movie=movie, episode_number=1, bunny_video_id="vidf")
    UserFactory(username="e2e_fresh")

    page.goto(f"{live_server.url}/users/login/")
    page.fill("#id_username", "e2e_fresh")
    page.fill("#id_password", "pass12345")
    page.click("button[type=submit]")
    expect(page.get_by_label("Profilga kirish")).to_have_attribute(
        "href", "/users/profile/e2e_fresh/"
    )

    page.goto(f"{live_server.url}{movie.get_absolute_url()}")
    page.locator("#tapToPlay").click()
    page.locator('.r-act-item[title="Fikrlar"]').click()

    page.fill('#rCommentForm textarea[name="text"]', "Yangi fikrim!")
    page.click("#rCommentForm button[type=submit]")
    expect(page.locator("#rCommentList")).to_contain_text("Yangi fikrim!")

    # Endi AYNAN shu yangi izohga javob (DOM'ga HTMX qo'shgan karta orqali)
    page.get_by_role("button", name="Javob berish").first.click()
    expect(page.locator("#replyIndicator")).to_be_visible()
    page.fill('#rCommentForm textarea[name="text"]', "O'zimga javob")
    page.click("#rCommentForm button[type=submit]")

    root = Review.objects.get(text="Yangi fikrim!")
    expect(page.locator(f"#replies-{root.id}")).to_contain_text("O'zimga javob")
    assert Review.objects.filter(text="O'zimga javob", parent=root).exists()


def test_classic_page_comment_and_like_flow(live_server, page):
    """[comment-fix + V2B-T2] Klassik (16:9) sahifada izoh yozish + like toggle."""
    from drama.factories import EpisodeFactory, MovieFactory
    from drama.models import Category, Review
    from users.factories import UserFactory

    cat = Category.objects.create(
        name="KinoE2E", slug="kino-e2e", player_type=Category.PlayerType.CLASSIC
    )
    movie = MovieFactory(title="Classic Comment Drama", category=cat)
    EpisodeFactory(movie=movie, episode_number=1, bunny_video_id="vidc")
    UserFactory(username="e2e_classic")

    page.goto(f"{live_server.url}/users/login/")
    page.fill("#id_username", "e2e_classic")
    page.fill("#id_password", "pass12345")
    page.click("button[type=submit]")
    expect(page.get_by_label("Profilga kirish")).to_have_attribute(
        "href", "/users/profile/e2e_classic/"
    )

    page.goto(f"{live_server.url}{movie.get_absolute_url()}")
    # Klassik sahifada forma to'g'ridan-to'g'ri sahifada (sheet YO'Q)
    page.fill('#rCommentForm textarea[name="text"]', "Klassikdan salom")
    page.click("#rCommentForm button[type=submit]")
    expect(page.locator("#rCommentList")).to_contain_text("Klassikdan salom")

    # Like toggle [V2B-T2]: HTMX fragment o'zini yangilaydi (0 -> 1)
    review = Review.objects.get(text="Klassikdan salom")
    like_form = page.locator(f'form[action="/review/{review.id}/like/"]')
    like_form.locator("button").click()
    expect(like_form.locator("span")).to_have_text("1")
    review.refresh_from_db()
    assert review.like_count == 1


def test_spoiler_comment_flow(live_server, page):
    """Spoyler izoh <details> yopiq keladi -> bosilganda ochiladi (JS'siz fallback).
    Qism-toggle OLIB TASHLANGAN — izohlar umumiy."""
    from drama.factories import EpisodeFactory, MovieFactory
    from users.factories import UserFactory

    movie = MovieFactory(title="Spoiler Drama")
    EpisodeFactory(movie=movie, episode_number=1, bunny_video_id="vs1")
    UserFactory(username="e2e_spoiler")

    page.goto(f"{live_server.url}/users/login/")
    page.fill("#id_username", "e2e_spoiler")
    page.fill("#id_password", "pass12345")
    page.click("button[type=submit]")
    expect(page.get_by_label("Profilga kirish")).to_have_attribute(
        "href", "/users/profile/e2e_spoiler/"
    )

    page.goto(f"{live_server.url}{movie.get_absolute_url()}")
    page.locator("#tapToPlay").click()
    page.locator('.r-act-item[title="Fikrlar"]').click()

    # Qism-toggle bo'lmasligi kerak (umumiy izohlar)
    expect(page.get_by_text("muhokamasi")).to_have_count(0)

    page.check('input[name="is_spoiler"]')  # form= atributi orqali bog'langan checkbox
    page.fill('#rCommentForm textarea[name="text"]', "Katta sir: oxirida hammasi tiriladi")
    page.click("#rCommentForm button[type=submit]")

    spoiler_chip = page.get_by_text("Spoyler — ochish uchun bosing").first
    expect(spoiler_chip).to_be_visible()
    expect(page.get_by_text("Katta sir: oxirida hammasi tiriladi")).to_be_hidden()

    spoiler_chip.click()  # <details> ochiladi — JS talab qilinmaydi
    expect(page.get_by_text("Katta sir: oxirida hammasi tiriladi")).to_be_visible()


def test_player_speed_persists_across_reload(live_server, page):
    """[V2E-T4] Reels: tezlik tanlansa localStorage'da saqlanadi va qayta
    yuklanganda tiklanadi (playbackRate)."""
    from drama.factories import EpisodeFactory, MovieFactory
    from users.factories import UserFactory

    movie = MovieFactory(title="Speed Drama")
    # video_embed_code -> video_720 truthy: "Sozlash" rail tugmasi BUNNY-siz
    # ham render bo'ladi (CI'da BUNNY sozlanmagan — .env-sizish gotcha'si)
    EpisodeFactory(
        movie=movie,
        episode_number=1,
        video_embed_code="https://cdn.example.com/v720.mp4,https://cdn.example.com/v1080.mp4",
    )
    UserFactory(username="e2e_speed")

    page.goto(f"{live_server.url}/users/login/")
    page.fill("#id_username", "e2e_speed")
    page.fill("#id_password", "pass12345")
    page.click("button[type=submit]")
    expect(page.get_by_label("Profilga kirish")).to_have_attribute(
        "href", "/users/profile/e2e_speed/"
    )

    page.goto(f"{live_server.url}{movie.get_absolute_url()}")
    page.locator("#tapToPlay").click()
    page.locator('.r-act-item[title="Sozlamalar"]').click()
    page.locator('.r-set-option[data-set="speed"][data-val="1.5"]').click()

    # Darhol qo'llandi + saqlandi
    rate = page.evaluate("() => document.getElementById('mainVideo').playbackRate")
    assert abs(rate - 1.5) < 0.01
    saved = page.evaluate("() => localStorage.getItem('drama:speed')")
    assert saved == "1.5"

    # Qayta yuklash -> tiklanadi (core init'da restoreSpeed darhol chaqiriladi)
    page.reload()
    restored = page.evaluate("() => document.getElementById('mainVideo').playbackRate")
    assert abs(restored - 1.5) < 0.01

    # tozalash (boshqa testlarga sizmasin)
    page.evaluate("() => localStorage.removeItem('drama:speed')")


def _seed_classic_movie(title, slug, episodes):
    """Klassik (16:9) kategoriyadagi kino + N qism — mobil layout testlari uchun."""
    from drama.factories import EpisodeFactory, MovieFactory
    from drama.models import Category

    cat = Category.objects.create(
        name=f"Klassik {slug}", slug=f"klassik-{slug}", player_type=Category.PlayerType.CLASSIC
    )
    movie = MovieFactory(title=title, category=cat)  # poster bor -> .mv-backdrop chiziladi
    for i in range(1, episodes + 1):
        EpisodeFactory(movie=movie, episode_number=i, bunny_video_id=f"vid-{slug}-{i}")
    return movie


def test_classic_detail_has_no_horizontal_overflow_on_phone(live_server, page):
    """[mobil-layout] Klassik sahifa telefon ekranidan kengaymasin.

    `.mv-backdrop` blur chetlari ko'rinmasligi uchun yonlarga -10% chiqadi. Uni
    `.mv-page` kesmasa, 390px ekranda hujjat 429px bo'lib, o'ngda bo'sh joy
    qolardi (jonli saytda o'lchangan, 2026-11-23).
    """
    movie = _seed_classic_movie("Mobil Drama", "mobil", episodes=3)
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(f"{live_server.url}{movie.get_absolute_url()}")
    expect(page.locator(".mv-backdrop")).to_have_count(1)  # sabab-element haqiqatan bor

    scroll_w, client_w = page.evaluate(
        "() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]"
    )
    assert scroll_w <= client_w, f"hujjat {scroll_w}px, ekran {client_w}px"


def test_classic_episode_list_below_player_with_window_on_phone(live_server, page):
    """[mobil-layout → hero-trailer] Sarlavha hero'da (pleyerdan tepada), qismlar
    pleyerning DARHOL ostida; uzun serialda joriy qism atrofi ko'rinadi, "Barcha
    N qism" qolganini ochadi/yig'adi — JS'siz (checkbox+CSS)."""
    movie = _seed_classic_movie("Uzun Drama", "uzun", episodes=40)
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(f"{live_server.url}{movie.get_absolute_url()}?episode=25")

    title_y = page.locator("h1.mv-title").bounding_box()["y"]
    player = page.locator("#cpWrap").bounding_box()
    nav_y = page.locator("nav.mv-eps").bounding_box()["y"]
    player_bottom = player["y"] + player["height"]
    assert title_y < player["y"], f"sarlavha {title_y}px, pleyer {player['y']}px"
    assert player_bottom <= nav_y < player_bottom + 60, (
        f"qismlar {nav_y}px, pleyer tagi {player_bottom}px"
    )

    visible = page.locator(".cp-eps .cp-ep:visible")
    expect(visible).to_have_count(18)
    expect(visible.first).to_have_text("17")
    expect(visible.last).to_have_text("34")
    expect(page.locator(".cp-ep.active")).to_have_text("25")

    # Hero tavsifida ham "Yig'ish" bo'lishi mumkin — qismlar bloki bilan cheklaymiz
    eps = page.locator("nav.mv-eps")
    eps.get_by_text("Barcha 40 qism").click()
    expect(visible).to_have_count(40)
    eps.get_by_text("Yig'ish").click()
    expect(visible).to_have_count(18)

    scroll_w, client_w = page.evaluate(
        "() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]"
    )
    assert scroll_w <= client_w, f"hujjat {scroll_w}px, ekran {client_w}px"


def test_classic_watch_button_scrolls_to_player(live_server, page):
    """[hero-trailer] "Tomosha qilish" hero'dan pleyerga olib tushadi va pleyer
    yopishqoq header ostida qolib ketmaydi (scroll-margin-top)."""
    movie = _seed_classic_movie("Hero Drama", "hero", episodes=2)
    page.set_viewport_size({"width": 1280, "height": 800})
    page.goto(f"{live_server.url}{movie.get_absolute_url()}")
    expect(page.locator("#preloader")).to_be_hidden()

    stage_top = "() => document.getElementById('tomosha').getBoundingClientRect().top"
    assert page.evaluate(stage_top) > 400, "boshida pleyer hero ostida bo'lishi kerak"

    page.get_by_role("link", name="Tomosha qilish").click()
    page.wait_for_function(f"() => ({stage_top})() < 140")
    header_h = page.evaluate(
        "() => document.querySelector('header').getBoundingClientRect().height"
    )
    assert page.evaluate(stage_top) >= header_h - 1, "pleyer header ostida qoldi"


def test_classic_cast_rail_scrolls_inside_without_page_overflow(live_server, page):
    """[hero-cast] 8 aktyor 390px ekranda: lentaning O'ZI gorizontal skroll
    bo'ladi, sahifa kengaymaydi; kartochka rasmi 3:4 portret."""
    from django.core.files.uploadedfile import SimpleUploadedFile

    from drama.models import Actor

    movie = _seed_classic_movie("Aktyorli Drama", "aktyor", episodes=1)
    for i in range(8):
        photo = SimpleUploadedFile(f"a{i}.jpg", b"fake-image-bytes", content_type="image/jpeg")
        movie.actors.add(Actor.objects.create(name=f"Aktyor {i}", slug=f"aktyor-{i}", image=photo))
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(f"{live_server.url}{movie.get_absolute_url()}")

    expect(page.locator(".mv-cast-card")).to_have_count(8)
    rail_scroll, rail_client = page.locator(".mv-cast-rail").evaluate(
        "el => [el.scrollWidth, el.clientWidth]"
    )
    assert rail_scroll > rail_client, "8 ta kartochka sig'maydi — lenta skroll bo'lishi kerak"
    box = page.locator(".mv-cast-media").first.bounding_box()
    assert abs(box["width"] / box["height"] - 0.75) < 0.02, f"3:4 emas: {box}"

    scroll_w, client_w = page.evaluate(
        "() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]"
    )
    assert scroll_w <= client_w, f"hujjat {scroll_w}px, ekran {client_w}px"


def test_classic_hero_trailer_failure_keeps_poster(live_server, page, settings):
    """[hero-trailer] Treyler yuklanmasa (bu yerda CDN hosti umuman yo'q) hero
    posterda qoladi, ovoz tugmasi chiqmaydi va hero skriptida JS xatosi yo'q."""
    import re

    from drama.models import Movie

    settings.BUNNY_STREAM_CDN_HOSTNAME = "vz-e2e.invalid"
    settings.BUNNY_STREAM_LIBRARY_ID = "12345"
    movie = _seed_classic_movie("Treylerli Drama", "treyler", episodes=1)
    Movie.objects.filter(pk=movie.pk).update(bunny_trailer_id="trailer-e2e")
    errors = []
    page.on("pageerror", lambda err: errors.append(f"{err.message}\n{err.stack or ''}"))
    page.set_viewport_size({"width": 1280, "height": 800})
    page.goto(f"{live_server.url}{movie.get_absolute_url()}")

    hero = page.locator("#mvHero")
    expect(page.locator("#mvHeroTrailer")).to_have_count(1)
    expect(hero).to_have_attribute("data-trailer", "off")
    expect(hero).not_to_have_class(re.compile(r"\bis-trailer\b"))
    expect(page.locator(".mv-hero-art")).to_be_visible()
    expect(page.locator("#mvHeroMute")).to_be_hidden()
    assert not [e for e in errors if "movie-hero" in e], errors


def test_classic_hero_trailer_autoplays_only_on_computer(live_server, browser, settings):
    """[hero-desktop-only] Fon treyleri faqat KOMPYUTERDA (keng ekran + sichqoncha)
    yuklanadi; telefon va sensorli planshetda hero poster bilan qoladi va treyler
    playlist'i umuman so'ralmaydi (mobil trafik). Egasi qarori, 2026-11-30."""
    from drama.models import Movie

    settings.BUNNY_STREAM_CDN_HOSTNAME = "vz-e2e.invalid"
    settings.BUNNY_STREAM_LIBRARY_ID = "12345"
    movie = _seed_classic_movie("Qurilma Drama", "qurilma", episodes=1)
    Movie.objects.filter(pk=movie.pk).update(bunny_trailer_id="trailer-e2e")
    url = f"{live_server.url}{movie.get_absolute_url()}"

    devices = {
        "kompyuter": {"viewport": {"width": 1280, "height": 800}},
        "telefon": {
            "viewport": {"width": 390, "height": 844},
            "is_mobile": True,
            "has_touch": True,
        },
        "planshet-landshaft": {
            "viewport": {"width": 1180, "height": 820},
            "is_mobile": True,
            "has_touch": True,
        },
    }
    requested = {}
    for name, options in devices.items():
        context = browser.new_context(**options)
        page = context.new_page()
        seen = []
        # CSP bloklagan so'rov ham avval "request" bo'lib chiqadi — urinish shu bilan ko'rinadi
        page.on(
            "request", lambda r, seen=seen: seen.append(r.url) if "trailer-e2e" in r.url else None
        )
        page.goto(url)
        expect(page.locator("#mvHero")).to_have_attribute("data-trailer", "off")
        expect(page.locator(".mv-hero-art")).to_be_visible()
        requested[name] = bool(seen)
        context.close()

    assert requested == {"kompyuter": True, "telefon": False, "planshet-landshaft": False}


# Haqiqiy mini HLS (e2e/fixtures/hls): 160x90 VP9 + Opus, fMP4, 4 ta 4 s segment,
# jami ~20 KB. Ochiq kodeklar — CI'dagi Playwright Chromium'da ham (H.264/AAC yo'q)
# chindan o'ynaydi, shuning uchun isitishdagi "faqat 1 segment" chegarasi va
# play'dan keyingi o'ynash haqiqiy hls.js bilan tekshiriladi. Qayta yaratish:
#   ffmpeg -f lavfi -i color=c=0x334455:size=160x90:rate=10 -f lavfi -i anullsrc=r=48000:cl=mono
#     -t 16 -c:v libvpx-vp9 -b:v 20k -g 40 -keyint_min 40 -deadline realtime -cpu-used 8
#     -pix_fmt yuv420p -c:a libopus -b:a 12k -f hls -hls_time 4 -hls_playlist_type vod
#     -hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4 -hls_segment_filename seg%d.m4s
#     video.m3u8
_HLS_FIXTURES = pathlib.Path(__file__).parent / "fixtures" / "hls"
_HLS_MASTER = (
    "#EXTM3U\n#EXT-X-VERSION:7\n"
    '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1280x720,CODECS="vp09.00.10.08,opus"\n'
    "720p/video.m3u8\n"
    '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1920x1080,CODECS="vp09.00.10.08,opus"\n'
    "1080p/video.m3u8\n"
)
_HLS_TYPES = {
    "m3u8": "application/vnd.apple.mpegurl",
    "mp4": "video/mp4",
    "m4s": "video/iso.segment",
}


def _route_synthetic_hls(page):
    """Sintetik Bunny hostiga ketgan so'rovlarni mini HLS fixture bilan javoblaydi
    (ikkala sifat bir xil media fayllarga ishora qiladi).

    Test CSP'sidagi Bunny hosti middleware'da bir marta hisoblanadi — so'rov
    route'gacha yetishi uchun kontekst `bypass_csp=True` bilan ochiladi.
    Qaytaradi: so'ralgan URL'lar ro'yxati (tartib bilan)."""
    seen = []

    def serve(route):
        url = route.request.url
        seen.append(url)
        name = url.split("?")[0].rsplit("/", 1)[-1]
        cors = {"Access-Control-Allow-Origin": "*"}
        if name == "playlist.m3u8":
            route.fulfill(content_type=_HLS_TYPES["m3u8"], body=_HLS_MASTER, headers=cors)
        elif (_HLS_FIXTURES / name).is_file():
            route.fulfill(
                content_type=_HLS_TYPES[name.rsplit(".", 1)[-1]],
                body=(_HLS_FIXTURES / name).read_bytes(),
                headers=cors,
            )
        else:  # poster (thumbnail.jpg) va boshqalar
            route.fulfill(status=404, body=b"", headers=cors)

    page.route("https://vz-e2e.invalid/**", serve)
    return seen


def _segments(seen, since=0):
    """Media segmentlari (fMP4) — tartib bilan, fayl nomi bo'yicha."""
    return [u.rsplit("/", 1)[-1] for u in seen[since:] if u.endswith(".m4s")]


def _wait_until(page, cond, timeout_ms=10_000):
    """Python tomonidagi shartni kutadi; kutish paytida route handler'lar ishlaydi."""
    for _ in range(timeout_ms // 100):
        if cond():
            return True
        page.wait_for_timeout(100)
    return cond()


@pytest.mark.parametrize("saved_quality", [None, "1080"])
def test_classic_player_loads_video_only_after_play(live_server, browser, settings, saved_quality):
    """[lazy-load] Pleyer ko'rinmaguncha (bu yerda — hero ostida, scroll qilinmagan)
    faqat master-playlist olinadi; segmentlar play'dan (yoki isitishdan) keyin.

    Oldin hls.js (autoStartLoad) play bosilmasa ham qismni buferlardi: jonli saytda
    ~84 s 1080p = 20–40 MB har ko'rishda (2026-11-30 o'lchov). Saqlangan sifat
    (drama:quality) manifestdayoq qo'llanadi — u ham yuklashni boshlab yubormasin,
    lekin play'dan keyin aynan o'sha sifat so'ralsin."""
    settings.BUNNY_STREAM_CDN_HOSTNAME = "vz-e2e.invalid"
    settings.BUNNY_STREAM_LIBRARY_ID = "12345"
    movie = _seed_classic_movie("Yuklash Drama", f"yuklash-{saved_quality or 'avto'}", episodes=1)

    context = browser.new_context(bypass_csp=True, viewport={"width": 1280, "height": 800})
    if saved_quality:
        context.add_init_script(f"localStorage.setItem('drama:quality', '{saved_quality}')")
    page = context.new_page()
    seen = _route_synthetic_hls(page)
    try:
        page.goto(f"{live_server.url}{movie.get_absolute_url()}")
        assert _wait_until(page, lambda: any(u.endswith("/playlist.m3u8") for u in seen))
        # Avtomatik yuklash manifest parse bo'lishi bilan (millisekundlarda) boshlanardi
        page.wait_for_timeout(1500)
        # Play'gacha: posterdan (thumbnail.jpg) tashqari faqat davomiylik uchun eng
        # past sifat playlist'i (preload="metadata") — birorta ham segment emas
        early = [u for u in seen if u.endswith(("/video.m3u8", ".m4s", "/init.mp4"))]
        assert [u.rsplit("/", 2)[-2:] for u in early] == [["720p", "video.m3u8"]], early
        expect(page.locator("#cpTime")).to_have_text("0:00 / 0:16")  # 4 x 4 s

        clicked_at = len(seen)
        page.locator("#cpBigPlay").click()
        assert _wait_until(page, lambda: _segments(seen, clicked_at)), seen
        levels = [u for u in seen[clicked_at:] if u.endswith("/video.m3u8")]
        if saved_quality:
            assert "/1080p/video.m3u8" in levels[0], levels
    finally:
        context.close()


def test_classic_player_warms_first_segment_when_visible(live_server, browser, settings):
    """[warm-up] Pleyerning yarmidan ko'pi ko'ringanda (bu yerda — scroll bilan) play
    bosilmasdan FAQAT birinchi segment yuklanadi va kadr tayyor turadi; play'dan keyin
    yuklash davom etib video o'ynaydi. Ko'rinmaguncha hech narsa yuklanmaydi.

    Lazy-load'dan keyin birinchi play tarmoq/CDN'ga qarab 1.2–6.8 s kutardi (jonli
    o'lchov, 2026-11-30); egasi "isitish"ni tanladi."""
    settings.BUNNY_STREAM_CDN_HOSTNAME = "vz-e2e.invalid"
    settings.BUNNY_STREAM_LIBRARY_ID = "12345"
    movie = _seed_classic_movie("Isitish Drama", "isitish", episodes=1)
    context = browser.new_context(bypass_csp=True, viewport={"width": 1280, "height": 800})
    page = context.new_page()
    seen = _route_synthetic_hls(page)
    try:
        page.goto(f"{live_server.url}{movie.get_absolute_url()}")
        assert _wait_until(page, lambda: any(u.endswith("/playlist.m3u8") for u in seen))
        page.wait_for_timeout(1500)
        assert _segments(seen) == [], f"pleyer ko'rinmasdan yuklandi: {seen}"

        page.locator("#cpWrap").scroll_into_view_if_needed()
        assert _wait_until(page, lambda: _segments(seen)), seen
        page.wait_for_timeout(1500)  # chegara: ikkinchi segment kelmasligi kerak
        assert _segments(seen) == ["seg0.m4s"], seen
        assert page.evaluate("() => document.getElementById('cpVideo').readyState") >= 2

        page.locator("#cpBigPlay").click()
        assert _wait_until(page, lambda: len(_segments(seen)) >= 2), seen
        page.wait_for_function(
            "() => document.getElementById('cpVideo').currentTime > 0.5", timeout=15_000
        )
    finally:
        context.close()


def test_reels_player_warms_first_segment_before_tap(live_server, browser, settings):
    """[warm-up] Reels pleyer butun ekranni egallaydi — ochilishi bilan ko'rinadi,
    shuning uchun darhol FAQAT birinchi segment isitiladi; "Bosib ko'rish"dan keyin
    yuklash davom etadi va video o'ynaydi (yadro klassik bilan umumiy)."""
    settings.BUNNY_STREAM_CDN_HOSTNAME = "vz-e2e.invalid"
    settings.BUNNY_STREAM_LIBRARY_ID = "12345"
    movie = _seed_movie_with_episodes(episodes=1)  # kategoriyasiz -> reels sahifa
    context = browser.new_context(
        bypass_csp=True, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True
    )
    page = context.new_page()
    seen = _route_synthetic_hls(page)
    try:
        page.goto(f"{live_server.url}{movie.get_absolute_url()}")
        expect(page.locator("#mainVideo")).to_have_count(1)  # haqiqatan reels pleyer
        assert _wait_until(page, lambda: _segments(seen)), seen
        page.wait_for_timeout(1500)
        assert _segments(seen) == ["seg0.m4s"], f"teginishdan oldin: {seen}"

        page.locator("#tapToPlay").tap()
        assert _wait_until(page, lambda: len(_segments(seen)) >= 2), seen
        page.wait_for_function(
            "() => document.getElementById('mainVideo').currentTime > 0.5", timeout=15_000
        )
    finally:
        context.close()


def test_actor_hero_photo_left_rectangular_on_desktop_and_phone(live_server, page):
    """[actor-hero] Aktyor rasmi 3:4 to'rtburchak (aylana emas) va ekranning CHAP
    tomonida — telefonda ham ism yonida turadi, ostiga tushmaydi va markazlanmaydi
    (7movies namunasi, egasi talabi 2026-11-30). Telefonda gorizontal toshish yo'q."""
    import io

    from django.core.files.uploadedfile import SimpleUploadedFile
    from PIL import Image

    from drama.models import Actor

    buf = io.BytesIO()
    Image.new("RGB", (300, 400), (90, 90, 96)).save(buf, "PNG")
    actor = Actor.objects.create(
        name="Song Weilong",
        slug="song-weilong-e2e",
        original_name="宋威龙",
        description="Xitoylik aktyor va model. " * 30,
        image=SimpleUploadedFile("sw.png", buf.getvalue(), content_type="image/png"),
    )

    for width, height in ((1440, 900), (390, 844), (360, 740)):
        page.set_viewport_size({"width": width, "height": height})
        page.goto(f"{live_server.url}{actor.get_absolute_url()}")
        photo = page.locator(".ac-photo")
        name = page.locator("#acName")
        expect(photo).to_be_visible()
        p, n = photo.bounding_box(), name.bounding_box()

        assert p["x"] + p["width"] <= n["x"], f"{width}: rasm ism chap tomonida emas {p} {n}"
        assert abs(p["y"] - n["y"]) < 40, f"{width}: rasm va ism yonma-yon emas {p} {n}"
        assert p["x"] < width * 0.12, f"{width}: rasm chap chetga yopishmagan x={p['x']}"
        assert abs(p["height"] / p["width"] - 4 / 3) < 0.03, f"{width}: 3:4 emas {p}"
        assert photo.evaluate("el => getComputedStyle(el).borderTopLeftRadius") == "12px"
        scroll_w, client_w = page.evaluate(
            "() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]"
        )
        assert scroll_w <= client_w, f"{width}: hujjat {scroll_w}px > ekran {client_w}px"


def test_actor_filmography_tabs_filter_cards(live_server, page):
    """[actor-films] Kategoriya tugmasi filmlarni saralaydi, "Barchasi" hammasini
    qaytaradi; tanlangan tugma aria-pressed bilan belgilanadi. Eski tablar
    ("Drama / Movie / Variety show") hech narsa qilmasdi."""
    from django.core.files.uploadedfile import SimpleUploadedFile

    from drama.factories import MovieFactory
    from drama.models import Actor, Category

    actor = Actor.objects.create(
        name="Filmograf",
        slug="filmograf-e2e",
        image=SimpleUploadedFile("a.jpg", b"fake-image-bytes", content_type="image/jpeg"),
    )
    serial = Category.objects.create(name="Serial", slug="serial-e2e")
    kino = Category.objects.create(name="Kino", slug="kino-e2e")
    for title, cat in (("S1", serial), ("S2", serial), ("K1", kino)):
        MovieFactory(title=title, category=cat).main_actors.add(actor)

    page.goto(f"{live_server.url}{actor.get_absolute_url()}")
    visible = page.locator("#acFilms .ac-film:visible")
    expect(visible).to_have_count(3)

    kino_btn = page.get_by_role("button", name="Kino (1)")
    kino_btn.click()
    expect(visible).to_have_count(1)
    expect(kino_btn).to_have_attribute("aria-pressed", "true")

    page.get_by_role("button", name="Serial (2)").click()
    expect(visible).to_have_count(2)
    page.get_by_role("button", name="Barchasi (3)").click()
    expect(visible).to_have_count(3)
    expect(kino_btn).to_have_attribute("aria-pressed", "false")
