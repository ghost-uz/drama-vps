/* Drama.uz — klassik kino sahifasining HERO'si [hero-trailer].
 *
 * 1) "Tomosha qilish" — pleyerga (#tomosha) silliq tushadi va asosiy videoni
 *    boshlaydi. Bosish foydalanuvchi harakati, shuning uchun brauzer ovozli
 *    ijroga ruxsat beradi. JS bo'lmasa oddiy #tomosha langari ishlaydi.
 *
 * 2) Fon treyleri — Bunny HLS (imzoli URL: #classicData.trailerHls).
 *    - Ovozsiz + inline + loop: avto-ijroga brauzerlar faqat shunda ruxsat beradi.
 *    - Hero ko'rinishga kirgandagina yuklanadi, ekrandan yoki tabdan chiqqanda
 *      pauza qiladi — Bunny trafigi faqat haqiqatan ko'rilayotganda ketadi.
 *    - Sifat 720p bilan cheklanadi: fon ustida qora gradient turibdi, 1080p
 *      farqi ko'rinmaydi, trafik esa qariyb ikki baravar oshardi.
 *    - Asosiy video boshlansa yoki to'liq treyler (modal) ochilsa — fon treyleri
 *      butunlay to'xtaydi: ikki ovoz ham, ortiqcha trafik ham bo'lmasin.
 *    - Yuklanmasa (tarmoq xatosi, token, blok) — poster joyida qoladi.
 *    - FAQAT kompyuterda (keng ekran + sichqoncha); telefon/planshetda poster.
 *    - prefers-reduced-motion va "Trafikni tejash" (Save-Data) da avto-ijro YO'Q.
 *    Holat `#mvHero[data-trailer]` da: idle | loading | playing | off (e2e o'qiydi).
 */
(function () {
    'use strict';

    const hero = document.getElementById('mvHero');
    if (!hero) return;

    const mainVideo = document.getElementById('cpVideo'); /* qulf/embed rejimda yo'q */
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    /* ── 1. "Tomosha qilish" ─────────────────────────────────── */
    const watchBtn = document.getElementById('mvWatchBtn');
    const stage = document.getElementById('tomosha');
    if (watchBtn && stage) {
        watchBtn.addEventListener('click', function (e) {
            e.preventDefault();
            stage.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
            if (mainVideo && mainVideo.paused) {
                const p = mainVideo.play();
                if (p && p.catch) p.catch(function () { /* manba hali tayyor emas — pleyer tugmasi bor */ });
            }
        });
    }

    /* ── 2. Fon treyleri ─────────────────────────────────────── */
    const video = document.getElementById('mvHeroTrailer');
    if (!video) return;

    let url = '';
    try {
        url = JSON.parse(document.getElementById('classicData').textContent).trailerHls || '';
    } catch (e) { /* JSON yo'q */ }
    if (!url) return;

    const muteBtn = document.getElementById('mvHeroMute');
    const MAX_HEIGHT = 720;
    let hls = null;
    let state = 'idle';
    let inView = false;

    function setState(next) {
        state = next;
        hero.dataset.trailer = next;
    }

    const saveData = !!(navigator.connection && navigator.connection.saveData);
    /* [hero-desktop-only] Fon treyleri FAQAT KOMPYUTERDA — egasi qarori
       (2026-11-30): telefon va planshetda hero poster bilan qoladi (mobil
       trafik va batareya; to'liq treyler baribir 🎞 tugmasi bilan ochiladi).
       "Kompyuter" = keng ekran (CSS'dagi 1024px chegarasi) + sichqoncha
       (hover + aniq ko'rsatkich): sensorli planshet landshaftda ham poster oladi.
       Qaror sahifa ochilganda bir marta qabul qilinadi. */
    const isComputer = window.matchMedia(
        '(min-width: 1024px) and (hover: hover) and (pointer: fine)'
    ).matches;
    if (reduceMotion || saveData || !isComputer) {
        setState('off');
        return;
    }
    setState('idle');

    function play() {
        if (state === 'off' || !inView || document.hidden) return;
        const p = video.play();
        if (p && p.catch) p.catch(function () { /* avto-ijro bloklandi — poster qoladi */ });
    }

    function stop() {
        if (state === 'off') return;
        setState('off');
        hero.classList.remove('is-trailer');
        video.pause();
        if (hls) { hls.destroy(); hls = null; }
        video.removeAttribute('src');
        video.load();
        if (muteBtn) muteBtn.hidden = true;
    }

    function load() {
        setState('loading');
        if (window.Hls && Hls.isSupported()) {
            /* `capLevelToPlayerSize` ATAYLAB yo'q: uning CapLevelController'i har
               soniyada autoLevelCapping'ni pleyer o'lchamiga qarab QAYTA YOZADI —
               1440px hero'da 720p cheklov bekor bo'lib, 1080p yuklanardi (haqiqiy
               Bunny treyleri bilan o'lchangan, 2026-11-30). */
            hls = new Hls({ enableWorker: true, maxBufferLength: 15 });
            hls.on(Hls.Events.MANIFEST_PARSED, function (_ev, data) {
                /* hls.js darajalarni bitreyt bo'yicha o'sish tartibida beradi */
                let cap = -1;
                data.levels.forEach(function (level, i) {
                    if (level.height && level.height <= MAX_HEIGHT) cap = i;
                });
                if (cap >= 0) hls.autoLevelCapping = cap;
            });
            hls.on(Hls.Events.ERROR, function (_ev, data) {
                if (data.fatal) stop();
            });
            hls.loadSource(url);
            hls.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
            video.src = url; /* Safari / iOS — nativ HLS */
        } else {
            stop();
            return;
        }
        play();
    }

    /* Kadrga "kuydirilgan" kino chiziqlari: 2.39:1 kadr 16:9 ichida har tomonda
       12.8% qora. Ko'rinadigan qism kadr balandligining markaziy 74.4% idan
       oshmasligi uchun kerakli kattalashtirish hero nisbatiga bog'liq (1920x1080
       da ~1.07, 1440x900 da ~1.2, telefondagi 16:9 tasmada 1.34) — CSS'da
       taxmin qilish o'rniga shu yerda aniq hisoblanadi. Chiziqsiz treyler ham
       shuncha kesiladi — fon uchun bu arzon narx. */
    const KEEP = 1 - 2 * 0.128;
    function fitZoom() {
        const bw = video.clientWidth;
        const bh = video.clientHeight;
        if (!bw || !bh) return;
        const ratio = video.videoWidth ? video.videoHeight / video.videoWidth : 9 / 16;
        const coverH = Math.max(bh, bw * ratio); /* object-fit: cover'dagi kadr balandligi */
        video.style.setProperty('--mv-zoom', Math.max(1, bh / coverH / KEEP).toFixed(3));
    }
    video.addEventListener('loadedmetadata', fitZoom);
    window.addEventListener('resize', fitZoom, { passive: true });

    video.addEventListener('playing', function () {
        if (state === 'off') return;
        setState('playing');
        hero.classList.add('is-trailer');
        if (muteBtn) muteBtn.hidden = false;
    });
    video.addEventListener('error', stop);

    /* Ko'rinish: hero ekranga kirsa — yuklash/davom, chiqsa — pauza */
    if ('IntersectionObserver' in window) {
        new IntersectionObserver(function (entries) {
            inView = entries[0].isIntersecting;
            if (state === 'off') return;
            if (!inView) { video.pause(); return; }
            if (state === 'idle') load();
            else play();
        }, { threshold: 0.2 }).observe(hero);
    } else {
        inView = true;
        load();
    }

    document.addEventListener('visibilitychange', function () {
        if (state === 'off' || state === 'idle') return;
        if (document.hidden) video.pause();
        else play();
    });

    /* Ovoz — faqat foydalanuvchi bosganda yoqiladi */
    if (muteBtn) {
        muteBtn.addEventListener('click', function () {
            video.muted = !video.muted;
            const label = video.muted ? muteBtn.dataset.labelUnmute : muteBtn.dataset.labelMute;
            muteBtn.setAttribute('aria-label', label);
            muteBtn.title = label;
            const icon = muteBtn.querySelector('i');
            if (icon) icon.className = video.muted ? 'fas fa-volume-xmark' : 'fas fa-volume-high';
            play();
        });
    }

    /* Asosiy video yoki to'liq treyler — fon treyleri to'xtaydi */
    if (mainVideo) mainVideo.addEventListener('play', stop);
    const fullTrailerBtn = document.getElementById('cpTrailerBtn');
    if (fullTrailerBtn) fullTrailerBtn.addEventListener('click', stop);
})();
