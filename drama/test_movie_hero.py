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
