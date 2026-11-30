/* Drama.uz — pleyer YADROSI (umumiy qatlam) [klassik-pleyer].
 *
 * Reels (player.js) va klassik (player-classic.js) pleyerlarning UMUMIY
 * jangovar qismi [P5-T2]: HLS init (fatal network xatoda imzoli URL'ni
 * playback API'dan yangilash [P4-T1] + MP4 fallback), resume (WatchProgress),
 * progressni saqlash (10s interval + pauza + yashirilganda sendBeacon +
 * tugaganda completed=1), qism-navigatsiya hisoblari.
 * UI (tugmalar, overlay, sheet) — har pleyerning o'z faylida.
 *
 * data (d): episodes[], currentEp, useBunny, srcHls, src720, src1080,
 * isAuth, resumePos, progressUrl, playbackApi.
 */
window.DramaPlayerCore = function (video, d, opts) {
    'use strict';
    opts = opts || {};

    const ALL_EPS = d.episodes || [];
    const idx = ALL_EPS.indexOf(d.currentEp);
    const prevEp = idx > 0 ? ALL_EPS[idx - 1] : null;
    const nextEp = idx >= 0 && idx < ALL_EPS.length - 1 ? ALL_EPS[idx + 1] : null;
    const CSRF = (document.querySelector('meta[name="csrf-token"]') || {}).content || '';
    const BASE_URL = window.location.pathname;

    let hlsInst = null;
    let loadStarted = false;
    let refreshTried = false;
    let lastSavedPos = -1;

    /* Imzoli URL muddati o'tsa — playback API'dan BIR marta yangisi [P5-T2] */
    async function refreshPlaybackUrl() {
        if (!d.playbackApi || refreshTried) return null;
        refreshTried = true;
        try {
            const resp = await fetch(d.playbackApi, { credentials: 'same-origin' });
            if (!resp.ok) return null;
            const data = await resp.json();
            return data.hls_url || null;
        } catch (_) {
            return null;
        }
    }

    function fallbackToMp4() {
        if (hlsInst) { hlsInst.destroy(); hlsInst = null; }
        if (d.src720) video.src = d.src720;
        /* MP4'da faqat BITTA (default) ovoz bor — dublyaj menyusi yashirinsin */
        notifyAudio();
    }

    /* YUKLASH FAQAT PLAY'DAN KEYIN [lazy-load]. hls.js standart (autoStartLoad)
       sahifa ochilishi bilan buferlay boshlaydi va pauzada ham to'xtamaydi:
       chegara maxBufferSize (60 MB) / BANDWIDTH — jonli saytda play bosilmasa
       ham ~84 s 1080p (20–40 MB) HAR ko'rishda ketardi (2026-11-30 o'lchov).
       Endi play'gacha faqat master-playlist (bir necha yuz bayt): sifat ro'yxati
       va saqlangan sifat MANIFEST_PARSED'da baribir tayyor bo'ladi. Manifest hali
       kelmagan bo'lsa ham startLoad xavfsiz — hls.js uni eslab qoladi
       (forceStartLoad) va manifest parse bo'lishi bilan boshlaydi. */
    function startLoading() {
        if (warmCap && hlsInst) {
            /* Isitilgan: chegarani qaytaramiz — hls.js idle tick'da uni har safar
               qayta o'qiydi va o'zi davom etadi (startLoad qayta chaqirilmaydi) */
            hlsInst.config.maxBufferLength = warmCap.len;
            hlsInst.config.maxMaxBufferLength = warmCap.max;
            warmCap = null;
            return;
        }
        if (loadStarted || !hlsInst) return;
        loadStarted = true;
        hlsInst.startLoad();
    }

    /* ISITISH [warm-up] (egasi tanlovi, 2026-11-30). Lazy-load'dan keyin birinchi
       play tarmoq/CDN'ga qarab 1.2–6.8 s kutardi (jonli o'lchov): birinchi segment
       endi play bosilgandagina so'ralardi. Niyat ko'ringanda (warmOnIntent) FAQAT
       birinchi segment yuklanadi: bufer chegarasi WARM_SEC ga tushiriladi (video
       va audio controller'lar ham shu config'ni o'qiydi), play'da asl qiymat
       qaytadi. Narxi ~1 segment (~1 MB) — faqat pleyergacha yetib kelganlarga.
       Trafikni tejash rejimi (Save-Data) yoqilgan bo'lsa isitilmaydi. */
    const WARM_SEC = 3;   /* Bunny segmenti 4 s — 3 s chegara aynan bitta segment */
    let warmCap = null;   /* isitish paytida asl {len, max}; null — cheklov yo'q */

    function warmUp() {
        if (loadStarted || !hlsInst) return;
        const conn = navigator.connection;
        if (conn && conn.saveData) return;
        const c = hlsInst.config;
        warmCap = { len: c.maxBufferLength, max: c.maxMaxBufferLength };
        c.maxBufferLength = WARM_SEC;
        c.maxMaxBufferLength = WARM_SEC;
        loadStarted = true;
        hlsInst.startLoad();
    }

    /* Niyat belgilari (bir marta): pleyerning yarmidan ko'pi ekranda ko'rinsa,
       ustiga sichqoncha kelsa, barmoq tegsa yoki klaviatura fokusi tushsa.
       Fon yorlig'ida (ko'rinmas sahifa) sahifa ko'ringuncha kutiladi. */
    function warmOnIntent(el) {
        if (!el || !hlsInst) return;
        const events = ['pointerenter', 'touchstart', 'focusin'];
        let done = false;
        let io = null;
        function fire() {
            if (done) return;
            if (document.hidden) {
                document.addEventListener('visibilitychange', fire, { once: true });
                return;
            }
            done = true;
            if (io) io.disconnect();
            events.forEach((ev) => el.removeEventListener(ev, fire));
            warmUp();
        }
        events.forEach((ev) => el.addEventListener(ev, fire, { passive: true }));
        if (window.IntersectionObserver) {
            io = new window.IntersectionObserver((entries) => {
                if (entries.some((e) => e.intersectionRatio >= 0.5)) fire();
            }, { threshold: 0.5 });
            io.observe(el);
        }
    }

    /* preload="metadata" ni hls.js bilan ham bajaramiz [lazy-load]: segmentlarsiz
       loadedmetadata play'gacha kelmaydi va pleyer "0:00 / 0:00" ko'rsatardi.
       Davomiylik eng past sifat playlist'idagi #EXTINF yig'indisi (~33 KB, br
       bilan siqiladi) — play'da hls.js aynan shu playlist'ni birinchi so'raydi,
       Bunny uni 30 s keshlaydi. Faqat opts.onDuration bergan pleyer uchun. */
    let durationTried = false;
    function prefetchDuration(levels) {
        const lvl = levels && levels[0];
        const url = lvl && (lvl.uri || (lvl.url && lvl.url[0]));
        if (durationTried || loadStarted || !opts.onDuration || !url) return;
        durationTried = true;
        fetch(url)
            .then((resp) => (resp.ok ? resp.text() : ''))
            .then((text) => {
                let total = 0;
                for (const m of text.matchAll(/#EXTINF:([\d.]+)/g)) total += parseFloat(m[1]);
                if (total > 0 && !(video.duration > 0)) opts.onDuration(total);
            })
            .catch(() => {});
    }

    function initHls() {
        if (!video || !d.srcHls) return;
        if (typeof Hls === 'undefined') {
            if (d.src720) video.src = d.src720;
            return;
        }
        if (Hls.isSupported()) {
            hlsInst = new Hls({
                enableWorker: true,
                lowLatencyMode: false,
                autoStartLoad: false,
                /* IJRO BUFERI [buffer-policy]. hls.js standarti: oldinga
                   max(30 s, 60 MB / bitreyt) — 600 s gacha (jonli: 1080p ~84 s,
                   720p ~190 s), o'ynalgani esa cheksiz xotirada qoladi. Tashlab
                   ketilgan qismning ortiqcha buferi = to'langan trafik, telefonda
                   esa xotira. Oldinga 30–60 s tarmoqdagi uzilishlarni yutishga
                   yetadi (dash.js uzun kontent standarti ham 60 s); orqada 30 s
                   — ±10 s surish qayta yuklamasdan ishlaydi (Shaka 30 s). */
                maxBufferLength: 30,
                maxMaxBufferLength: 60,
                backBufferLength: 30,
            });
            hlsInst.loadSource(d.srcHls);
            hlsInst.attachMedia(video);
            video.addEventListener('play', startLoading);
            hlsInst.on(Hls.Events.MANIFEST_PARSED, function (_, data) {
                prefetchDuration(data.levels);
            });
            hlsInst.on(Hls.Events.ERROR, function (_, data) {
                if (!data.fatal) return;
                if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                    /* Token muddati o'tgan bo'lishi mumkin — yangi imzoli URL */
                    refreshPlaybackUrl().then((fresh) => {
                        if (fresh && hlsInst) {
                            const pos = video.currentTime;
                            hlsInst.loadSource(fresh);
                            /* loadSource yuklashni to'xtatadi: ijro boshlangan
                               bo'lsa davom etamiz, aks holda play'ni kutamiz */
                            if (loadStarted) hlsInst.startLoad();
                            video.addEventListener('loadedmetadata', () => {
                                video.currentTime = pos;
                            }, { once: true });
                        } else {
                            fallbackToMp4();
                        }
                    });
                    return;
                }
                fallbackToMp4();
            });
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
            video.src = d.srcHls; /* Safari — nativ HLS */
        } else if (d.src720) {
            video.src = d.src720;
        }
    }

    /* RESUME — to'xtagan joydan; deyarli tugaganiga qaytarmaymiz [P5-T2] */
    if (video && (d.resumePos || 0) > 5) {
        video.addEventListener('loadedmetadata', () => {
            if (video.duration && d.resumePos < video.duration * 0.95) {
                video.currentTime = d.resumePos;
            }
        }, { once: true });
    }

    /* PROGRESSNI SAQLASH — 10s + pauza + yashirilganda + tugaganda [P5-T2] */
    function buildProgressForm(completed) {
        const form = new FormData();
        form.append('position_seconds', String(Math.floor(video.currentTime || 0)));
        form.append('duration_seconds', String(Math.floor(video.duration || 0)));
        if (completed) form.append('completed', '1');
        form.append('csrfmiddlewaretoken', CSRF);
        return form;
    }

    function saveProgress(useBeacon, completed) {
        if (!d.isAuth || !d.progressUrl || !video || !video.duration) return;
        const pos = Math.floor(video.currentTime);
        if (!completed && !useBeacon && Math.abs(pos - lastSavedPos) < 5) return;
        lastSavedPos = pos;
        const form = buildProgressForm(completed);
        if (useBeacon && navigator.sendBeacon) {
            navigator.sendBeacon(d.progressUrl, form);
        } else {
            fetch(d.progressUrl, {
                method: 'POST', body: form, credentials: 'same-origin', keepalive: true,
            }).catch(() => {});
        }
    }

    if (video) {
        setInterval(() => {
            if (!video.paused && !video.ended) saveProgress(false, false);
        }, 10000);
        video.addEventListener('pause', () => saveProgress(false, false));
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') saveProgress(true, false);
        });
        video.addEventListener('ended', () => {
            saveProgress(true, true); /* completed=1 — beacon, navigatsiyada yo'qolmaydi */
            if (opts.onEnded) opts.onEnded(nextEp);
        });
    }

    if (d.useBunny) initHls();

    /* ── Subtitrlar [V2E-T1] ─────────────────────────────────
       <track> ro'yxati DOM'dan; tanlov localStorage (drama:subLang).
       Cycle: off -> 1-til -> 2-til -> ... -> off. textTracks metadata
       yuklangach tayyor bo'ladi — saqlangan tanlov loadedmetadata'da ham
       qayta qo'llanadi. */
    var SUB_KEY = 'drama:subLang';

    function subTracks() {
        return video ? Array.prototype.slice.call(video.textTracks) : [];
    }

    function applySubtitle(lang) {
        subTracks().forEach(function (t) {
            t.mode = (lang && t.language === lang) ? 'showing' : 'hidden';
        });
    }

    function currentSubtitle() {
        var showing = subTracks().filter(function (t) { return t.mode === 'showing'; })[0];
        return showing ? showing.language : '';
    }

    function setSubtitle(lang) {
        /* To'g'ridan-to'g'ri tanlash (menyu/sheet) — '' = o'chiq */
        applySubtitle(lang);
        try { localStorage.setItem(SUB_KEY, lang || ''); } catch (e) { /* private mode */ }
        return lang || '';
    }

    function cycleSubtitle() {
        var langs = subTracks().map(function (t) { return t.language; });
        if (!langs.length) return '';
        var cur = currentSubtitle();
        var idx = langs.indexOf(cur);
        var next = cur === '' ? langs[0] : (idx + 1 < langs.length ? langs[idx + 1] : '');
        applySubtitle(next);
        try { localStorage.setItem(SUB_KEY, next); } catch (e) { /* private mode */ }
        return next;
    }

    function restoreSubtitle() {
        try {
            var saved = localStorage.getItem(SUB_KEY);
            if (saved) applySubtitle(saved);
        } catch (e) { /* private mode */ }
    }

    if (video) {
        restoreSubtitle();
        video.addEventListener('loadedmetadata', restoreSubtitle);
    }

    /* ── OVOZLI TREKLAR / DUBLYAJ [audio-track] ───────────────
       Bunny ko'p ovozli videoni HLS master-playlist'ida
       #EXT-X-MEDIA:TYPE=AUDIO qatorlari bilan uzatadi (LANGUAGE + NAME),
       har bir sifat varianti esa AUDIO="audio" guruhiga bog'lanadi.
       Ilgari pleyer faqat DEFAULT=YES trekni ijro etardi va qolgan tillar
       foydalanuvchiga UMUMAN yetib bormasdi — shu yerda tuzatiladi.

       Ikkala ijro yo'li ham qo'llanadi:
       - hls.js (Chrome/Firefox/Android) -> hls.audioTracks + hls.audioTrack
       - Safari nativ HLS (iOS)          -> video.audioTracks (AudioTrackList)

       DIQQAT: hls.audioTracks MANIFEST_PARSED paytida hali BO'SH bo'ladi —
       u tanlangan darajaning audio-GURUHIGA filtrlangan ro'yxat va faqat
       AUDIO_TRACKS_UPDATED da to'ladi (allAudioTracks esa darhol to'la).
       Shuning uchun UI aynan shu hodisaga ulanadi.

       Tanlov TIL KODI bo'yicha saqlanadi, indeks bo'yicha EMAS: keyingi
       qismda treklar boshqa tartibda kelib, indeks boshqa tilni yoqib
       yuborishi mumkin.

       ISTISNO — til kodi TAKRORLANSA yoki YO'Q bo'lsa (2026-11-18, "Millerning
       qizi"): Bunny tilni FAYL metama'lumotidan oladi; teglanmagan faylda u
       ikkala trekka ham LANGUAGE="en" qo'ydi va o'zbekcha dublyaj "Inglizcha"
       bo'lib chiqdi, ikkala band bir vaqtda "faol" ko'rinib, tanlov qayta-
       parse'da 1-trekka qaytardi. Bunday kodga ishonib bo'lmaydi: trek
       POZITSIYA bilan aniqlanadi — neytral "1-ovoz / 2-ovoz" yorlig'i va
       'en#2' ko'rinishidagi key. Til aniq trekda key = til ('uz') — eski xulq
       o'zgarmaydi. Asl yechim faylni teglab qayta yuklash; bu qism pleyerni
       xato metama'lumotga chidamli qiladi xolos. */
    var AUDIO_KEY = 'drama:audioLang';

    /* Til kodi -> o'zbekcha nom. Ro'yxatda yo'q til uchun Bunny'dagi NAME,
       u ham bo'lmasa kod (RU/KO) ishlatiladi — hech qachon bo'sh chiqmaydi. */
    var AUDIO_LABELS = {
        uz: "O'zbekcha", ru: 'Ruscha', en: 'Inglizcha', ko: 'Koreyscha',
        zh: 'Xitoycha', ja: 'Yaponcha', tr: 'Turkcha', hi: 'Hindcha',
        ar: 'Arabcha', fa: 'Forscha', kk: 'Qozoqcha', tg: 'Tojikcha',
        th: 'Taycha', es: 'Ispancha', fr: 'Fransuzcha', de: 'Nemischa',
    };

    /* ISO 639-2 (3 harfli) -> 639-1. MP4 til maydoni 3 harfli (uzb, eng);
       packager odatda 2 harfliga o'giradi, lekin 3 harflisi kelsa ham yorliq
       to'g'ri chiqsin. 'und' (aniqlanmagan) = til YO'Q. */
    var ISO3 = {
        uzb: 'uz', rus: 'ru', eng: 'en', kor: 'ko', chi: 'zh', zho: 'zh',
        jpn: 'ja', tur: 'tr', hin: 'hi', ara: 'ar', per: 'fa', fas: 'fa',
        kaz: 'kk', tgk: 'tg', tha: 'th', spa: 'es', fre: 'fr', fra: 'fr',
        ger: 'de', deu: 'de', und: '',
    };

    var audioSubs = [];   /* UI kuzatuvchilari */
    var audioWanted = null; /* tanlangan trek KEY'i — manba qayta yuklansa tiklanadi */

    /* Til kodi tashqi metama'lumot: 'constructor' kabi qiymat lug'atdan
       prototip xossasini (Object funksiyasini) yorliq qilib olib kelmasin */
    function own(obj, k) {
        return Object.prototype.hasOwnProperty.call(obj, k);
    }

    function normLang(v) {
        var l = String(v || '').toLowerCase().split(/[-_]/)[0];
        return own(ISO3, l) ? ISO3[l] : l;
    }

    function audioLabel(lang, name, i) {
        return (own(AUDIO_LABELS, lang) ? AUDIO_LABELS[lang] : '') || name
            || (lang ? lang.toUpperCase() : '') || (i + 1) + '-ovoz';
    }

    function hlsAudio() {
        /* hls.js faol VA rostdan tanlash imkoni bor bo'lsagina */
        return (hlsInst && hlsInst.audioTracks && hlsInst.audioTracks.length > 1)
            ? hlsInst.audioTracks : null;
    }

    function nativeAudio() {
        return (video && video.audioTracks && video.audioTracks.length > 1)
            ? video.audioTracks : null;
    }

    /* Xom treklar [{lang, name}] -> UI ro'yxati {id, lang, key, label}.
       Til ro'yxatda YAGONA: key = til, yorliq = til nomi.
       Takroriy yoki bo'sh til: key = 'til#pozitsiya', yorliq = "N-ovoz". */
    function buildAudioList(raw) {
        var count = Object.create(null);
        raw.forEach(function (t) { count[t.lang] = (count[t.lang] || 0) + 1; });
        return raw.map(function (t, i) {
            var sure = !!t.lang && count[t.lang] === 1;
            return {
                id: i,
                lang: t.lang,
                key: sure ? t.lang : t.lang + '#' + (i + 1),
                label: sure ? audioLabel(t.lang, t.name, i) : (i + 1) + '-ovoz',
            };
        });
    }

    /* Tanlanadigan treklar. BITTA trek bo'lsa bo'sh ro'yxat qaytadi —
       "tanlovsiz tanlov" menyusi ko'rsatilmaydi (progressive disclosure). */
    function audioTracks() {
        var raw = [];
        var i;
        var h = hlsAudio();
        if (h) {
            for (i = 0; i < h.length; i++) {
                raw.push({ lang: normLang(h[i].lang || h[i].language), name: h[i].name });
            }
            return buildAudioList(raw);
        }
        var n = nativeAudio();
        if (n) {
            for (i = 0; i < n.length; i++) {
                raw.push({ lang: normLang(n[i].language), name: n[i].label });
            }
        }
        return buildAudioList(raw);
    }

    function currentAudioId() {
        if (hlsAudio()) return hlsInst.audioTrack;
        var n = nativeAudio();
        if (n) {
            for (var i = 0; i < n.length; i++) if (n[i].enabled) return i;
        }
        return -1;
    }

    function currentAudioTrack() {
        var cur = currentAudioId();
        return audioTracks().filter(function (x) { return x.id === cur; })[0] || null;
    }

    function currentAudioKey() {
        var t = currentAudioTrack();
        return t ? t.key : '';
    }

    function currentAudioLang() {
        var t = currentAudioTrack();
        return t ? t.lang : '';
    }

    function applyAudioTrack(id) {
        if (hlsAudio()) {
            if (hlsInst.audioTrack !== id) hlsInst.audioTrack = id;
            return;
        }
        var n = nativeAudio();
        /* AudioTrackList — eksklyuziv tanlov: keraksizlarini o'chirib, keyin yoqamiz */
        if (n) for (var i = 0; i < n.length; i++) n[i].enabled = (i === id);
    }

    function setAudioTrack(id) {
        var t = audioTracks().filter(function (x) { return x.id === id; })[0];
        if (!t) return currentAudioKey();
        audioWanted = t.key;
        applyAudioTrack(id);
        /* Qurilma afzalligi (boshqa videolarga ham o'tadi) FAQAT til aniq
           bo'lsa yoziladi. "2-ovoz" pozitsion tanlovi shu videoga xos — uni
           saqlasak, keyingi videoda tasodifiy trek yoqilardi. */
        if (t.key === t.lang) {
            try { localStorage.setItem(AUDIO_KEY, t.lang); } catch (e) { /* private mode */ }
        }
        return t.key;
    }

    /* Standart trek KASKADI (foydalanuvchi qarori, 2026-08-02):
       1) oldin saqlangan til  2) saytning interfeys tili (<html lang>)
       3) ikkalasi ham mos kelmasa — Bunny'dagi DEFAULT=YES trek (tegilmaydi). */
    function pickDefaultAudio(list) {
        var saved = '';
        try { saved = normLang(localStorage.getItem(AUDIO_KEY)); } catch (e) { /* private */ }
        var ui = normLang(document.documentElement.lang);
        function byLang(l) {
            if (!l) return null;
            /* key === til faqat til YAGONA trekda: takroriy tilga moslik
               tasodifiy trekni tanlardi — unda Bunny DEFAULT'i qoladi */
            return list.filter(function (t) { return t.key === l; })[0] || null;
        }
        return byLang(saved) || byLang(ui) || null;
    }

    function emitAudio() {
        /* fallbackToMp4() yadro to'liq init bo'lmasdan chaqirilishi mumkin —
           o'sha paytda audioSubs hali hoisting tufayli undefined bo'ladi */
        if (!audioSubs) return;
        var list = audioTracks();
        var key = currentAudioKey();
        audioSubs.forEach(function (cb) { cb(list, key); });
    }

    function notifyAudio() {
        var list = audioTracks();
        if (list.length) {
            if (audioWanted === null) {
                var pick = pickDefaultAudio(list);
                audioWanted = pick ? pick.key : currentAudioKey();
            }
            /* Imzoli URL yangilangach hls.js standart trekka qaytadi —
               foydalanuvchi tanlovi shu yerda qayta tiklanadi. */
            var want = list.filter(function (t) { return t.key === audioWanted; })[0];
            if (want && currentAudioId() !== want.id) applyAudioTrack(want.id);
        }
        emitAudio();
    }

    /* UI ro'yxatdan o'tadi: cb(treklar, joriy trek KEY'i); treklar allaqachon
       tayyor bo'lsa darhol chaqiriladi. Faol bandni KEY bilan solishtiring —
       til kodi takrorlanishi mumkin. */
    function onAudioTracks(cb) {
        audioSubs.push(cb);
        if (audioTracks().length) cb(audioTracks(), currentAudioKey());
    }

    if (hlsInst && window.Hls) {
        hlsInst.on(Hls.Events.AUDIO_TRACKS_UPDATED, notifyAudio);
        /* SWITCHED'da FAQAT xabar beramiz — qayta qo'llasak cheksiz halqa bo'ladi */
        hlsInst.on(Hls.Events.AUDIO_TRACK_SWITCHED, emitAudio);
    }
    if (video && video.audioTracks) {
        video.audioTracks.addEventListener('addtrack', notifyAudio);
        video.audioTracks.addEventListener('change', emitAudio);
    }

    /* ── Pleyer sozlamalari persist [V2E-T4] ──────────────────
       Tezlik/sifat/ovoz localStorage'da — qurilmada eslab qolinadi.
       Sifat PREFERENSIYASI (string) yadroda saqlanadi; uni QO'LLASH
       pleyerga xos (reels auto/fhd, klassik auto/1080/720) — shuning
       uchun pleyer restore paytida o'z applyQuality'sini chaqiradi. */
    var SPEED_KEY = 'drama:speed';
    var QUAL_KEY = 'drama:quality';
    var VOL_KEY = 'drama:volume';
    var MUTED_KEY = 'drama:muted';

    function setSpeed(rate) {
        if (video) {
            video.playbackRate = rate;
            video.preservesPitch = true; /* audio pitch normal (AC) */
        }
        try { localStorage.setItem(SPEED_KEY, String(rate)); } catch (e) { /* private */ }
    }
    function currentSpeed() { return video ? video.playbackRate : 1; }
    function restoreSpeed() {
        try {
            var s = parseFloat(localStorage.getItem(SPEED_KEY));
            if (s && s > 0 && video) { video.playbackRate = s; video.preservesPitch = true; }
        } catch (e) { /* private */ }
    }

    function setQualityPref(val) {
        try { localStorage.setItem(QUAL_KEY, val); } catch (e) { /* private */ }
    }
    function qualityPref() {
        try { return localStorage.getItem(QUAL_KEY) || ''; } catch (e) { return ''; }
    }

    function saveVolume() {
        if (!video) return;
        try {
            localStorage.setItem(VOL_KEY, String(video.volume));
            localStorage.setItem(MUTED_KEY, video.muted ? '1' : '0');
        } catch (e) { /* private */ }
    }
    function restoreVolume() {
        if (!video) return;
        try {
            var v = parseFloat(localStorage.getItem(VOL_KEY));
            if (!isNaN(v) && v >= 0 && v <= 1) video.volume = v;
            if (localStorage.getItem(MUTED_KEY) === '1') video.muted = true;
        } catch (e) { /* private */ }
    }

    if (video) {
        restoreSpeed();
        video.addEventListener('loadedmetadata', restoreSpeed);
    }

    /* ── Intro-skip + avto-keyingi countdown [V2E-T2] ─────────
       Umumiy mantiq (reels + klassik): UI elementlarini pleyer beradi.
       - skip tugma faqat [introStart, introEnd) oralig'ida ko'rinadi
       - keyingi qism bo'lsa, 15s qolganda overlay + jonli sanoq
       - Bekor -> shu sahifa-sessiyasida avto-keyingi O'CHADI
       Marker'siz qismlarda hech narsa qilinmaydi (AC-3). */
    function setupMarkers(opts) {
        var autoNextOff = false;
        var iStart = d.introStart, iEnd = d.introEnd;
        var overlayOn = false;

        if (opts.skipBtn && video && iStart != null && iEnd != null) {
            opts.skipBtn.addEventListener('click', function () {
                video.currentTime = iEnd;
                opts.skipBtn.classList.remove('on');
            });
        }
        if (opts.nextCancelBtn) {
            opts.nextCancelBtn.addEventListener('click', function () {
                autoNextOff = true;
                overlayOn = false;
                if (opts.nextOverlay) opts.nextOverlay.classList.remove('open');
            });
        }
        if (video) {
            video.addEventListener('timeupdate', function () {
                var t = video.currentTime;
                if (opts.skipBtn && iStart != null && iEnd != null) {
                    opts.skipBtn.classList.toggle('on', t >= iStart && t < iEnd);
                }
                if (opts.nextOverlay && nextEp && !autoNextOff && video.duration) {
                    var left = Math.ceil(video.duration - t);
                    var show = left <= 15 && left > 0;
                    if (show && opts.nextCountEl) opts.nextCountEl.textContent = left;
                    if (show !== overlayOn) {
                        overlayOn = show;
                        opts.nextOverlay.classList.toggle('open', show);
                    }
                }
            });
        }
        return {
            autoNextCancelled: function () { return autoNextOff; },
        };
    }

    return {
        prevEp: prevEp,
        nextEp: nextEp,
        setupMarkers: setupMarkers,
        cycleSubtitle: cycleSubtitle,
        setSubtitle: setSubtitle,
        currentSubtitle: currentSubtitle,
        audioTracks: audioTracks,
        currentAudioLang: currentAudioLang,
        currentAudioKey: currentAudioKey,
        setAudioTrack: setAudioTrack,
        onAudioTracks: onAudioTracks,
        setSpeed: setSpeed,
        currentSpeed: currentSpeed,
        setQualityPref: setQualityPref,
        qualityPref: qualityPref,
        saveVolume: saveVolume,
        restoreVolume: restoreVolume,
        epUrl: function (num) { return BASE_URL + '?episode=' + num; },
        hls: function () { return hlsInst; },
        warmUp: warmUp,
        warmOnIntent: warmOnIntent,
        saveProgress: saveProgress,
        fallbackToMp4: fallbackToMp4,
    };
};
