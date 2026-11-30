"""Klassik pleyer testlari [klassik-pleyer] — Category.player_type bo'yicha
template tanlash, klassik sahifa render, VIP qulf, legacy reels saqlanishi."""

import pytest

from drama.factories import EpisodeFactory, MovieFactory
from drama.models import Category

pytestmark = pytest.mark.django_db


def _category(player_type):
    return Category.objects.create(
        name=f"Kat {player_type}", slug=f"kat-{player_type}", player_type=player_type
    )


def test_player_type_default_classic():
    # YANGI kategoriya default'i classic (migratsiya mavjudlarini reels qiladi)
    cat = Category.objects.create(name="Filmlar", slug="filmlar")
    assert cat.player_type == Category.PlayerType.CLASSIC


def test_uncategorized_stays_on_reels(client):
    # Kategoriyasiz (legacy) kontent BUGUNGIDEK reels'da — regressiya yo'q
    movie = MovieFactory()
    EpisodeFactory(movie=movie, episode_number=1)
    resp = client.get(movie.get_absolute_url())
    assert resp.status_code == 200
    assert "movies/movie_detail.html" in [t.name for t in resp.templates]
    assert b"reelsData" in resp.content


def test_reels_category_uses_reels_template(client):
    movie = MovieFactory(category=_category("reels"))
    EpisodeFactory(movie=movie, episode_number=1)
    resp = client.get(movie.get_absolute_url())
    assert "movies/movie_detail.html" in [t.name for t in resp.templates]
    assert b"reelsData" in resp.content


def test_classic_category_uses_classic_template(client):
    movie = MovieFactory(category=_category("classic"))
    EpisodeFactory(movie=movie, episode_number=1)
    EpisodeFactory(movie=movie, episode_number=2)
    resp = client.get(movie.get_absolute_url())
    assert resp.status_code == 200
    names = [t.name for t in resp.templates]
    assert "movies/movie_detail_classic.html" in names
    assert "movies/movie_detail.html" not in names
    html = resp.content.decode()
    assert "classicData" in html
    assert "reelsData" not in html
    # Qismlar to'ri: havolalar + aktiv qism belgisi
    assert "?episode=2" in html
    assert 'aria-current="true"' in html
    # Pleyer boshqaruvlari
    assert 'id="cpVideo"' in html
    assert 'id="cpControls"' in html


def test_classic_vip_lock_hides_video(client, monkeypatch):
    monkeypatch.setattr(
        "drama.services.playback.get_episode_access", lambda user, ep: (False, "vip")
    )
    movie = MovieFactory(category=_category("classic"), is_vip=True)
    EpisodeFactory(movie=movie, episode_number=1)
    resp = client.get(movie.get_absolute_url())
    html = resp.content.decode()
    # E2E bilan bir xil matnlar (test_flows VIP oqimi shunga tayanadi)
    assert "VIP Bo'lim" in html
    assert "premium obuna kerak" in html
    # Qulfda video element ham, imzoli URL ham sizmaydi
    assert 'id="cpVideo"' not in html
    assert "cp-lock" in html


def test_classic_film_without_episodes_renders(client):
    # Yakka film: epizod yo'q — movie-darajali video yo'li (active_episode None)
    movie = MovieFactory(category=_category("classic"))
    resp = client.get(movie.get_absolute_url())
    assert resp.status_code == 200
    html = resp.content.decode()
    assert "classicData" in html
    assert '"episodeId": null' in html


@pytest.mark.parametrize(
    ("total", "active_pos", "expected"),
    [
        (18, 5, None),  # oynadan oshmaydi -> qisqartirish yo'q, hammasi ko'rinadi
        (40, 1, (1, 18)),  # boshida: oyna 1 dan
        (40, 9, (1, 18)),  # 9-o'rin hali boshlang'ich oynada
        (40, 25, (17, 34)),  # o'rtada: oldidan 8 ta, ortidan 9 ta
        (40, 40, (23, 40)),  # oxirida: oyna siljiydi, baribir 18 ta
        (40, None, (1, 18)),  # aktiv qism topilmadi -> boshidan
    ],
)
def test_episode_window(total, active_pos, expected):
    """[mobil-layout] Oyna POZITSIYA bo'yicha, chetlarda siljiydi."""
    from drama.views import episode_window

    episodes = list(range(1, total + 1))  # sof funksiya: oddiy qiymatlar yetadi
    assert episode_window(episodes, active_pos) == expected


def test_classic_episode_nav_directly_below_player(client):
    # [mobil-layout → hero-trailer] Qismlar pleyerning DARHOL ostida (sarlavha
    # endi hero'da, pleyerdan tepada — egasi tanlovi 2026-11-30); qisqa
    # serialda tugma ham, oyna ham yo'q — hammasi ko'rinadi
    movie = MovieFactory(category=_category("classic"))
    for i in (1, 2, 3):
        EpisodeFactory(movie=movie, episode_number=i)
    html = client.get(movie.get_absolute_url()).content.decode()
    title, player = html.index('class="mv-title"'), html.index('id="cpWrap"')
    nav, comments = html.index('<nav class="mv-eps"'), html.index('id="rCommentList"')
    assert title < player < nav < comments
    assert 'id="mvEpsAll"' not in html
    assert "in-win" not in html


def test_classic_long_series_marks_window_around_active(client):
    # [mobil-layout] 40 qism, 25-ko'rilmoqda -> 17..34 oynada, "Barcha" tugmasi bor
    import re

    movie = MovieFactory(category=_category("classic"))
    for i in range(1, 41):
        EpisodeFactory(movie=movie, episode_number=i)
    html = client.get(movie.get_absolute_url() + "?episode=25").content.decode()
    assert '<nav class="mv-eps is-long"' in html
    assert 'id="mvEpsAll"' in html
    in_win = re.findall(r'href="\?episode=(\d+)#tomosha"\s+class="cp-ep[^"]*\bin-win\b', html)
    assert [int(n) for n in in_win] == list(range(17, 35))


def test_no_multiline_hash_comments_in_templates():
    """{# #} FAQAT bir qatorlik — ko'p qatorda davomi sahifaga MATN bo'lib chiqadi.

    Klassik sahifa base.html'dagi ana shunday leak'ni fosh qildi (reels
    fullscreen overlay ostida ko'rinmas edi). Ko'p qatorli izoh: {% comment %}.
    """
    from django.conf import settings

    bad = []
    for tpl in (settings.BASE_DIR / "templates").rglob("*.html"):
        for n, line in enumerate(tpl.read_text(encoding="utf-8").splitlines(), 1):
            if "{#" in line and "#}" not in line:
                bad.append(f"{tpl.relative_to(settings.BASE_DIR)}:{n}")
    assert not bad, f"Ko'p qatorli {{# ... #}} izoh (matn-leak): {bad}"
