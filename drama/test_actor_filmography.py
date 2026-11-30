"""Aktyor sahifasi: filmografiya [actor-films].

Eski filmografiyada "Drama / Movie / Variety show" tablari ishlamasdi (va saytda
bunday turlar yo'q edi), bepul filmlarda ma'nosiz "App" nishoni, reytingi
kiritilmagan filmda "★ 0.0" chiqardi. Endi saytning standart kartasi
(movies_card.html) va haqiqiy kategoriyalar (Serial / Kino / Reels) bo'yicha
saralash — faqat aktyorda kamida ikki tur bo'lsa.
"""

import re

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test.utils import CaptureQueriesContext

from drama.factories import EpisodeFactory, MovieFactory
from drama.models import Actor, Category

pytestmark = pytest.mark.django_db


def _actor(slug="song-weilong"):
    photo = SimpleUploadedFile(f"{slug}.jpg", b"fake-image-bytes", content_type="image/jpeg")
    return Actor.objects.create(name="Song Weilong", slug=slug, image=photo)


def _category(name, slug):
    return Category.objects.get_or_create(slug=slug, defaults={"name": name})[0]


def _film(actor, title, category=None, **extra):
    movie = MovieFactory(title=title, category=category, **extra)
    movie.main_actors.add(actor)
    return movie


def _html(client, actor, prefix=""):
    resp = client.get(prefix + actor.get_absolute_url())
    assert resp.status_code == 200
    return resp.content.decode()


def _films(html):
    start = html.index('id="acFilms"')
    return html[start : html.index("</section>", start)]


def test_standard_card_without_app_badge(client):
    actor = _actor()
    serial = _category("Serial", "serial")
    free = _film(actor, "Senga Bo'lgan Muhabbat", serial)
    EpisodeFactory(movie=free, episode_number=1)
    _film(actor, "Yuz Kunlik Yolg'on", serial, is_vip=True)

    films = _films(_html(client, actor))
    assert "fa-mobile-alt" not in films and ">App<" not in films.replace(" ", "")
    assert free.get_absolute_url() in films
    assert films.count(">\n                VIP\n            </span>") == 1  # faqat VIP filmda
    assert "1-qism" in films or "1 qism" in films  # standart karta: qismlar soni


def test_rating_badge_only_when_rated(client):
    actor = _actor()
    _film(actor, "Reytingsiz", mdl_rank=0)
    rated = _film(actor, "Reytingli", mdl_rank=8.5)

    films = _films(_html(client, actor))
    assert "fa-star" not in films  # eski "★ 0.0" yo'q
    # uz lokalida o'nlik vergul bilan ("8,5"); 0 reytingli filmda nishon yo'q
    assert re.findall(r">\s*(\d+[.,]\d)\s*</span>", films) == ["8,5"], rated.title


def test_tabs_by_real_categories_when_two_or_more(client):
    actor = _actor()
    serial, kino = _category("Serial", "serial"), _category("Kino", "kino")
    _film(actor, "A", serial)
    _film(actor, "B", serial)
    _film(actor, "C", kino)

    html = _html(client, actor)
    assert 'id="acFilters"' in html
    bar = html[html.index('id="acFilters"') : html.index('id="acFilms"')]
    labels = [" ".join(x.split()) for x in bar.split('class="ac-filter"')[1:]]
    assert 'data-cat="" aria-pressed="true">Barchasi (3)' in labels[0]
    assert 'data-cat="serial" aria-pressed="false">Serial (2)' in labels[1]
    assert 'data-cat="kino" aria-pressed="false">Kino (1)' in labels[2]
    assert "Variety show" not in html
    films = _films(html)
    assert films.count('data-cat="serial"') == 2 and films.count('data-cat="kino"') == 1


def test_no_tabs_with_single_category(client):
    actor = _actor()
    serial = _category("Serial", "serial")
    _film(actor, "A", serial)
    _film(actor, "B", serial)

    html = _html(client, actor)
    assert 'id="acFilters"' not in html
    assert "iq-tab" not in html


def test_heading_is_uzbek_and_translated(client):
    actor = _actor()
    _film(actor, "A")

    # Sahifa <title>'ida "Filmografiya va Biografiya" bor — aynan sarlavha elementi tekshiriladi
    assert '<h2 id="acFilmsTitle" class="ac-films-title">Filmografiya</h2>' in _html(client, actor)
    en = _html(client, actor, prefix="/en")
    assert '<h2 id="acFilmsTitle" class="ac-films-title">Filmography</h2>' in en


def test_query_count_does_not_grow_with_films(client):
    actor = _actor()
    serial, kino = _category("Serial", "serial"), _category("Kino", "kino")
    _film(actor, "A", serial)
    _film(actor, "B", kino)
    with CaptureQueriesContext(connection) as few:
        _html(client, actor)

    for i in range(4):
        movie = _film(actor, f"Ko'p {i}", serial if i % 2 else kino)
        EpisodeFactory(movie=movie, episode_number=1)
    with CaptureQueriesContext(connection) as many:
        _html(client, actor)

    assert len(many) == len(few), [q["sql"][:120] for q in many.captured_queries]
