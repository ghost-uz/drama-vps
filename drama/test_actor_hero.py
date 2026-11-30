"""Aktyor sahifasining tepa qismi (hero) [actor-hero].

7movies'dagi kabi: chapda 3:4 to'rtburchak rasm, o'ngda ism, asl ism, meta qatori
("Tug'ilgan … · joy · N yosh") va qisqartirilgan biografiya. Ishlamaydigan "Share"
tugmasi olib tashlandi; "Sovg'a yuborish" (muxlislar qo'llab-quvvatlashi) bloki
egasi talabiga ko'ra O'ZGARMAYDI. Ko'rinish va o'lchamlar e2e testlarda.
"""

import datetime

import pytest
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile

from drama.models import Actor

pytestmark = pytest.mark.django_db

LONG_BIO = (
    "Song Weilong 1999-yil 25-martda Dalyanda tug'ilgan xitoylik aktyor va model. "
    "To'qqiz yoshida jang san'atlariga qiziqib, Shaolin maktabida ta'lim olgan. "
    "Aktyorlik faoliyatini 2015-yilda boshlagan va bir qator mashhur seriallarda "
    "bosh rollarni ijro etgan."
)


def _actor(name="Song Weilong", slug="song-weilong", image=True, **extra):
    photo = (
        SimpleUploadedFile(f"{slug}.jpg", b"fake-image-bytes", content_type="image/jpeg")
        if image
        else ""
    )
    return Actor.objects.create(name=name, slug=slug, image=photo, **extra)


def _html(client, actor, prefix=""):
    resp = client.get(prefix + actor.get_absolute_url())
    assert resp.status_code == 200
    return resp.content.decode()


def _hero(html):
    """Faqat hero bo'limi — sahifaning qolgan qismidagi matn adashtirmasin."""
    start = html.index('<section class="ac-hero"')
    return html[start : html.index("</section>", start)]


def test_hero_photo_is_rectangular_and_left_of_name(client):
    actor = _actor()
    html = _html(client, actor)

    hero = _hero(html)
    # Rasm DOM'da ismdan OLDIN (chap ustun); aylana emas — 3:4 to'rtburchak (CSS)
    assert hero.index('class="ac-photo"') < hero.index('<h1 id="acName"')
    assert actor.image.url in hero
    assert "rounded-full" not in hero
    assert html.count("<h1") == 1
    assert "css/actor-detail" in html  # sahifaga xos CSS (Tailwind output.css'ga tegilmaydi)


def test_share_button_removed(client):
    html = _html(client, _actor())

    assert "fa-share-square" not in html
    assert ">Share<" not in html.replace(" ", "").replace("\n", "")


def test_gift_controls_untouched(client):
    actor = _actor()
    anon = _html(client, actor)
    assert "gift-banner" in anon
    assert "Muxlislar qo'llab-quvvatlashi:" in anon
    assert 'class="w-full sm:w-auto gift-btn-outline"' in anon

    user = User.objects.create_user("muxlis")  # force_login parol talab qilmaydi
    client.force_login(user)
    logged = _html(client, actor)
    assert 'onclick="toggleGiftModal()" class="w-full sm:w-auto gift-btn-premium"' in logged
    assert 'id="giftModal"' in logged


def test_meta_line_shows_birth_date_place_and_age(client):
    actor = _actor(birth_date=datetime.date(1999, 3, 25), birth_place="Dalyan, Lyaoning, Xitoy")
    hero = _hero(_html(client, actor))

    assert 'class="ac-meta"' in hero
    assert "Tug'ilgan 25-Mart, 1999-yil" in hero  # Django uz DATE_FORMAT
    assert "Dalyan, Lyaoning, Xitoy" in hero
    assert f"{actor.age} yosh" in hero

    en = _hero(_html(client, actor, prefix="/en"))
    assert "Born March 25, 1999" in en
    assert f"Age {actor.age}" in en


def test_unknown_birth_date_is_not_shown(client):
    # birth_date default=date.today — kiritilmagan sana "0 yosh" bo'lib chiqardi
    actor = _actor(name="#yuklanmagan", slug="yuklanmagan", birth_place="Not found")
    hero = _hero(_html(client, actor))

    assert "0 yosh" not in hero
    assert "Tug'ilgan" not in hero
    assert "Not found" in hero


def test_native_name_only_when_different(client):
    same = _hero(_html(client, _actor(original_name="Song Weilong")))
    assert 'class="ac-native"' not in same

    other = _hero(_html(client, _actor(slug="sw-2", original_name="宋威龙")))
    assert '<p class="ac-native">宋威龙</p>' in other


def test_actor_without_photo_shows_initial(client):
    actor = _actor(name="Miao Ruopeng", slug="miao-ruopeng", image=False)
    hero = _hero(_html(client, actor))

    assert 'class="ac-photo-noimg"' in hero
    assert ">M<" in hero


def test_bio_toggle_is_js_free_and_translated(client):
    actor = _actor(description=LONG_BIO)
    html = _html(client, actor)
    hero = _hero(html)

    assert 'id="acBioMore"' in hero
    assert 'for="acBioMore"' in hero
    assert "Batafsil" in hero and "Yig'ish" in hero
    assert "toggleBio" not in html  # eski JS (matnlari tarjimasiz edi)

    en = _hero(_html(client, actor, prefix="/en"))
    assert "More" in en and "Show less" in en
