"""Kino sahifasi: hero (fon treyleri) va Aktyorlar lentasi [hero-cast].

Klassik (16:9) sahifa 7movies uslubida qayta qurildi: tepada to'liq kenglikdagi
hero (Bunny treyleri fonda ovozsiz o'ynaydi), uning ostida pleyer, pastda
aktyorlarning 3:4 rasmli lentasi. Bu testlar sahifa TUZILMASINI qo'riqlaydi;
ko'rinish va o'lchamlar e2e testlarda (e2e/test_flows.py) tekshiriladi.
"""

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test.utils import CaptureQueriesContext

from drama.factories import EpisodeFactory, MovieFactory
from drama.models import Actor, Category

pytestmark = pytest.mark.django_db


def _classic(title="Hero Drama", episodes=2, **extra):
    """Klassik kategoriyadagi kino + N qism."""
    cat, _ = Category.objects.get_or_create(
        slug="klassik-hero",
        defaults={"name": "Klassik hero", "player_type": Category.PlayerType.CLASSIC},
    )
    movie = MovieFactory(title=title, category=cat, **extra)
    for i in range(1, episodes + 1):
        EpisodeFactory(movie=movie, episode_number=i)
    return movie


def _actor(name, slug, image=True):
    photo = (
        SimpleUploadedFile(f"{slug}.jpg", b"fake-image-bytes", content_type="image/jpeg")
        if image
        else ""
    )
    return Actor.objects.create(name=name, slug=slug, image=photo)


def _html(client, movie, query=""):
    resp = client.get(movie.get_absolute_url() + query)
    assert resp.status_code == 200
    return resp, resp.content.decode()


# ── Aktyorlar lentasi ────────────────────────────────────────────────


def test_cast_rail_shows_actor_photo_cards(client):
    movie = _classic()
    actor = _actor("Kim You Jung", "kim-you-jung")
    movie.main_actors.add(actor)

    _resp, html = _html(client, movie)

    assert 'class="mv-cast"' in html
    assert 'class="mv-cast-rail"' in html
    assert f'href="{actor.get_absolute_url()}"' in html
    assert actor.image.url in html
    assert "Kim You Jung" in html


def test_cast_main_actors_first_then_others_without_duplicates(client):
    movie = _classic()
    main = _actor("Bosh Aktyor", "bosh-aktyor")
    other = _actor("Ikkinchi Aktyor", "ikkinchi-aktyor")
    movie.main_actors.add(main)
    movie.actors.add(other, main)  # bosh aktyor ikkala ro'yxatda ham bor

    resp, html = _html(client, movie)

    cast = resp.context["cast"]
    assert [m.actor for m in cast] == [main, other]
    assert [m.is_main for m in cast] == [True, False]
    assert html.count(f'href="{main.get_absolute_url()}"') == 1


def test_cast_hides_placeholder_actors(client):
    """Admin'da bosh rol maydoni majburiy — aktyorlar hali kiritilmagan kinoga
    egasi "#yuklanmagan" joy egallovchisini qo'yadi. U odam emas: lentada
    chiqmasligi kerak."""
    movie = _classic()
    placeholder = _actor("#yuklanmagan", "yuklanmagan")
    real = _actor("Jean Reno", "jean-reno")
    movie.main_actors.add(placeholder, real)

    resp, html = _html(client, movie)

    assert [m.actor for m in resp.context["cast"]] == [real]
    assert placeholder.get_absolute_url() not in html


def test_no_cast_section_when_only_placeholder(client):
    movie = _classic()
    movie.main_actors.add(_actor("#yuklanmagan", "yuklanmagan"))

    _resp, html = _html(client, movie)

    assert 'class="mv-cast"' not in html


def test_cast_actor_without_photo_renders_initial_not_500(client):
    """Rasmsiz aktyorda `actor.image.url` ValueError beradi — shablon uni
    chaqirmasligi va o'rniga bosh harfli joy egallovchi chizishi kerak."""
    movie = _classic()
    movie.main_actors.add(_actor("Rasmsiz Aktyor", "rasmsiz", image=False))

    _resp, html = _html(client, movie)

    assert "mv-cast-noimg" in html
    assert "Rasmsiz Aktyor" in html


def test_cast_query_count_does_not_grow_with_actors(client):
    movie = _classic()
    movie.actors.add(_actor("A0", "a0"))
    url = movie.get_absolute_url()

    def count():
        with CaptureQueriesContext(connection) as ctx:
            client.get(url)
        return len(ctx)

    count()  # isitish: sessiya/kesh kabi birinchi so'rov effektlari
    base = count()
    movie.actors.add(*[_actor(f"A{i}", f"a{i}") for i in range(1, 6)])
    assert count() == base


# ── Hero: fon treyleri + "Tomosha qilish" [hero-trailer] ─────────────


def _hero(html):
    """<section id="mvHero"> ... </section> bo'lagi."""
    start = html.index('id="mvHero"')
    return html[start : html.index("</section>", start)]


def _tag(html, element_id):
    """id bo'yicha ochuvchi tegning o'zi (atributlari bilan)."""
    pos = html.index(f'id="{element_id}"')
    start = html.rindex("<", 0, pos)
    return html[start : html.index(">", pos) + 1]


def test_hero_holds_title_meta_and_watch_button_above_player(client):
    movie = _classic(title="Hero Drama")

    _resp, html = _html(client, movie)

    hero = _hero(html)
    assert "<h1" in hero and "Hero Drama" in hero
    assert html.count("<h1") == 1  # SEO: sahifada yagona h1
    assert 'href="#tomosha"' in hero  # "Tomosha qilish" pleyerga olib tushadi
    assert 'id="tomosha"' in html
    # Pleyer hero OSTIDA (egasi tanlovi, 2026-11-30)
    assert html.index('id="mvHero"') < html.index('id="tomosha"') < html.index('id="cpWrap"')


def test_hero_background_trailer_only_with_bunny_trailer(client, bunny):
    with_trailer = _classic(title="Treylerli", bunny_trailer_id="trailer123")
    without = _classic(title="Treylersiz", bunny_trailer_id="")

    _r1, html = _html(client, with_trailer)
    hero = _hero(html)
    assert 'id="mvHeroTrailer"' in hero
    assert 'id="mvHeroMute"' in hero
    assert 'id="cpTrailerBtn"' in hero  # to'liq treyler (ovozli, modal) tugmasi
    assert "trailer123/playlist.m3u8" in html  # imzoli HLS #classicData'da
    assert "js/movie-hero.js" in html

    _r2, html = _html(client, without)
    hero = _hero(html)
    assert 'id="mvHeroTrailer"' not in hero
    assert 'id="mvHeroMute"' not in hero
    assert 'class="mv-hero-art"' in hero  # treylersiz — poster fon


def test_hero_trailer_video_is_muted_inline_and_lazy(client, bunny):
    """Brauzer avto-ijroga faqat OVOZSIZ videoda ruxsat beradi; iOS'da
    `playsinline`siz video to'liq ekranga sakraydi; `preload="none"` —
    trafik sahifa ochilishi bilan emas, JS hero'ni ko'rganda boshlanadi."""
    movie = _classic(bunny_trailer_id="trailer123")

    _resp, html = _html(client, movie)

    tag = _tag(html, "mvHeroTrailer")
    assert " muted" in tag
    assert " playsinline" in tag
    assert 'preload="none"' in tag
    assert 'aria-hidden="true"' in _tag(html, "mvHeroMedia")  # bezak qatlami


def test_episode_links_jump_to_player(client):
    """Qism tanlangan sahifa hero'dan emas, to'g'ridan-to'g'ri pleyerdan ochiladi."""
    movie = _classic(episodes=3)

    _resp, html = _html(client, movie)

    assert 'href="?episode=2#tomosha"' in html
