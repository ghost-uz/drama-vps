/* Drama.uz — KLASSIK 16:9 pleyer UI [klassik-pleyer].
 *
 * Yadro (HLS + imzoli-URL yangilash + resume + progress + ended) —
 * static/js/player-core.js. Bu faylda faqat klassik UI: boshqaruv paneli
 * (seek+bufer, ovoz, tezlik, sifat, PiP, fullscreen), klaviatura,
 * avto-yashirinish, keyingi-qism countdown overlay.
 * Ma'lumot manbai: #classicData JSON (reelsData bilan bir xil shakl).
 */
(function () {
'use strict';

const dataEl = document.getElementById('classicData');
if (!dataEl) return;
const d = JSON.parse(dataEl.textContent);

const wrap  = document.getElementById('cpWrap');
const video = document.getElementById('cpVideo');
if (!wrap || !video) return; /* qulflangan yoki embed rejim */

const els = {};
['cpPlay','cpBigPlay','cpMute','cpVol','cpTime','cpSeek','cpPlayed','cpBuffered',
 'cpSpeedBtn','cpSpeedMenu','cpQualBtn','cpQualMenu','cpPip','cpFs','cpLoader',
 'cpNextBtn','cpNextOverlay','cpNextCount','cpNextCancel'].forEach(id => {
    els[id] = document.getElementById(id);
});

/* ── YADRO ── */
const core = window.DramaPlayerCore(video, d, { onEnded: onEnded, onDuration: showDuration });
/* [warm-up] Pleyer ko'ringanda / ustiga kelinganda birinchi segment — tez start */
core.warmOnIntent(wrap);

/* Davomiylik play'dan oldin — yadro sifat-playlist'idan oladi [lazy-load];
   loadedmetadata kelgach haqiqiy qiymat baribir ustidan yoziladi */
function showDuration(total) {
    if (!(video.duration > 0)) els.cpTime.textContent = fmt(0) + ' / ' + fmt(total);
}

/* ── Vaqt formati ── */
function fmt(s) {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
    return h ? h + ':' + mm + ':' + ss : m + ':' + ss;
}

/* ── Play / pause ── */
function togglePlay() { if (video.paused) video.play(); else video.pause(); }
els.cpPlay.addEventListener('click', togglePlay);
els.cpBigPlay.addEventListener('click', togglePlay);

/* ── Teginish imo-ishoralari [mobil UX] ──────────────────────
   Sichqoncha: bosish = ijro/pauza, ikki bosish = to'liq ekran.
   Barmoq: bir teginish = panelni ko'rsat/yashir, ikki teginish = ±10s
   (reels pleeri bilan bir xil — bitta imo-ishora tili).
   Sababi: barmoqda "bosish = pauza" tasodifiy to'xtatishlarga olib keladi,
   ikki teginish esa avval ijroni IKKI MARTA almashtirib, ustiga fullscreen
   ochardi — uchta kutilmagan ta'sir.
   `cp-idle` teginishdan OLDIN yozib olinadi: wrap'dagi touchstart
   auto-hide taymerini tiklab, panelni allaqachon ko'rsatib ulguradi —
   shuning uchun bu listener auto-hide blokidan OLDIN ro'yxatga olinadi. */
const COARSE = window.matchMedia('(pointer: coarse)').matches;
let idleBeforeTap = false;
let tapTimer = null;
let lastTap = 0;

wrap.addEventListener('touchstart', function () {
    idleBeforeTap = wrap.classList.contains('cp-idle');
}, { passive: true });

function flashSeek(side) {
    const el = document.getElementById(side === 'L' ? 'cpSeekL' : 'cpSeekR');
    if (!el) return;
    el.classList.remove('pop');
    void el.offsetWidth; /* animatsiyani qayta boshlash uchun reflow */
    el.classList.add('pop');
}

video.addEventListener('click', function (e) {
    if (!COARSE) { togglePlay(); return; }

    const now = Date.now();
    if (now - lastTap < 300) {              /* ikkinchi teginish — seek */
        clearTimeout(tapTimer);
        lastTap = 0;
        const rect = video.getBoundingClientRect();
        const left = (e.clientX - rect.left) < rect.width / 2;
        video.currentTime = Math.max(
            0, Math.min(video.duration || Infinity, video.currentTime + (left ? -10 : 10))
        );
        flashSeek(left ? 'L' : 'R');
        showControls();
        return;
    }
    lastTap = now;
    tapTimer = setTimeout(function () {      /* yakka teginish — panel */
        if (idleBeforeTap) showControls();
        else if (!video.paused && !menuOpen()) wrap.classList.add('cp-idle');
    }, 300);
});

video.addEventListener('dblclick', function () {
    if (!COARSE) toggleFs();                 /* barmoqda dblclick = seek (yuqorida) */
});
video.addEventListener('play',  () => {
    wrap.classList.remove('cp-paused');
    els.cpPlay.querySelector('i').className = 'fas fa-pause';
    scheduleHide();
});
video.addEventListener('pause', () => {
    wrap.classList.add('cp-paused');
    els.cpPlay.querySelector('i').className = 'fas fa-play';
    showControls();
});
wrap.classList.add('cp-paused'); /* boshlanish: poster + katta play */

/* ── Loader ── */
video.addEventListener('waiting', () => els.cpLoader.classList.add('on'));
['playing', 'canplay'].forEach(ev =>
    video.addEventListener(ev, () => els.cpLoader.classList.remove('on')));

/* ── Seek + bufer ── */
let seeking = false;
function seekTo(clientX) {
    const rect = els.cpSeek.getBoundingClientRect();
    const r = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
    if (video.duration) video.currentTime = r * video.duration;
}
els.cpSeek.addEventListener('mousedown', (e) => { seeking = true; seekTo(e.clientX); });
document.addEventListener('mousemove', (e) => { if (seeking) seekTo(e.clientX); }, { passive: true });
document.addEventListener('mouseup', () => { seeking = false; }, { passive: true });
els.cpSeek.addEventListener('touchstart', (e) => seekTo(e.touches[0].clientX), { passive: true });
els.cpSeek.addEventListener('touchmove',  (e) => seekTo(e.touches[0].clientX), { passive: true });

video.addEventListener('timeupdate', () => {
    if (!video.duration) return;
    els.cpPlayed.style.width = (video.currentTime / video.duration * 100) + '%';
    els.cpTime.textContent = fmt(video.currentTime) + ' / ' + fmt(video.duration);
});
video.addEventListener('progress', () => {
    if (!video.duration || !video.buffered.length) return;
    els.cpBuffered.style.width =
        (video.buffered.end(video.buffered.length - 1) / video.duration * 100) + '%';
});
video.addEventListener('loadedmetadata', () => {
    els.cpTime.textContent = fmt(0) + ' / ' + fmt(video.duration);
});

/* ── Ovoz ── */
els.cpMute.addEventListener('click', () => { video.muted = !video.muted; });
els.cpVol.addEventListener('input', () => {
    video.volume = els.cpVol.value / 100;
    video.muted = els.cpVol.value === '0';
});
video.addEventListener('volumechange', () => {
    els.cpMute.querySelector('i').className =
        video.muted || video.volume === 0 ? 'fas fa-volume-mute'
        : video.volume < 0.5 ? 'fas fa-volume-down' : 'fas fa-volume-up';
    els.cpVol.value = video.muted ? 0 : Math.round(video.volume * 100);
    core.saveVolume(); /* [V2E-T4] ovoz/mute localStorage'da */
});
/* [V2E-T4] Saqlangan ovozni tiklaymiz (volumechange handleri UI'ni yangilaydi) */
core.restoreVolume();
video.dispatchEvent(new Event('volumechange'));

/* ── Popover menyular (tezlik / sifat) ── */
function bindMenu(btn, menu) {
    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMenus(menu);
        const open = menu.classList.toggle('open');
        /* [a11y] Ekran o'quvchilari popover holatini bilishi uchun */
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
}
function closeMenus(except) {
    [els.cpSpeedMenu, els.cpQualMenu,
     document.getElementById('cpSubMenu'),
     document.getElementById('cpAudioMenu')].forEach(m => {
        if (m && m !== except) {
            m.classList.remove('open');
            const b = m.previousElementSibling;
            if (b && b.hasAttribute('aria-expanded')) b.setAttribute('aria-expanded', 'false');
        }
    });
}
document.addEventListener('click', () => closeMenus());
/* [a11y] Escape — ochiq menyuni yopadi (modal'dan chiqish yo'li) */
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenus();
});
bindMenu(els.cpSpeedBtn, els.cpSpeedMenu);
bindMenu(els.cpQualBtn, els.cpQualMenu);

function markActive(menu, item) {
    menu.querySelectorAll('.active').forEach(el => el.classList.remove('active'));
    item.classList.add('active');
}

/* ── Tezlik [V2E-T4] — core.setSpeed persist qiladi; load'da tiklanadi ── */
els.cpSpeedMenu.addEventListener('click', (e) => {
    const item = e.target.closest('[data-speed]');
    if (!item) return;
    core.setSpeed(parseFloat(item.dataset.speed));
    els.cpSpeedBtn.textContent = item.dataset.speed + 'x';
    markActive(els.cpSpeedMenu, item);
    els.cpSpeedMenu.classList.remove('open');
});
video.addEventListener('loadedmetadata', () => {
    const sp = core.currentSpeed();
    els.cpSpeedBtn.textContent = sp + 'x';
    const t = els.cpSpeedMenu.querySelector('[data-speed="' + (sp === 1 ? '1' : sp) + '"]');
    if (t) markActive(els.cpSpeedMenu, t);
});

/* ── Sifat [V2E-T4]: HLS darajasi (auto/cap) yoki MP4 URL; tanlov persist ── */
let mp4Qual = '720';
function applyQual(q) {
    const hls = core.hls();
    if (hls) {
        if (q === 'auto') {
            hls.currentLevel = -1;
        } else {
            const target = parseInt(q, 10);
            let best = -1;
            hls.levels.forEach((l, i) => {
                if (l.height <= target && (best < 0 || l.height > hls.levels[best].height)) best = i;
            });
            hls.currentLevel = best >= 0 ? best : hls.levels.length - 1;
        }
    } else if (q !== 'auto' && q !== mp4Qual) {
        const src = q === '1080' ? d.src1080 : d.src720;
        /* MP4 Fallback o'chiq (src bo'sh) — nativ HLS'da (eski iOS) sifat faqat
           Avto: yorliq "1080p" deb noto'g'ri ko'rsatmasin */
        if (!src) return;
        mp4Qual = q;
        const t = video.currentTime, wasPaused = video.paused;
        els.cpLoader.classList.add('on');
        video.src = src;
        video.load();
        video.addEventListener('loadedmetadata', () => {
            video.currentTime = t;
            if (!wasPaused) video.play();
            els.cpLoader.classList.remove('on');
        }, { once: true });
    }
    els.cpQualBtn.textContent = q === 'auto' ? 'Avto' : q + 'p';
    const btn = els.cpQualMenu.querySelector('[data-qual="' + q + '"]');
    if (btn) markActive(els.cpQualMenu, btn);
}
els.cpQualMenu.addEventListener('click', (e) => {
    const item = e.target.closest('[data-qual]');
    if (!item) return;
    applyQual(item.dataset.qual);
    core.setQualityPref(item.dataset.qual);
    els.cpQualMenu.classList.remove('open');
});
/* [V2E-T4] Saqlangan sifat: HLS bo'lsa MANIFEST_PARSED'da, MP4 bo'lsa darhol */
(function () {
    const q = core.qualityPref();
    if (!q) return;
    const hls = core.hls();
    if (hls && window.Hls) {
        hls.on(Hls.Events.MANIFEST_PARSED, () => applyQual(q));
    } else {
        video.addEventListener('loadedmetadata', () => applyQual(q), { once: true });
    }
})();

/* ── PiP / Fullscreen ── */
if (els.cpPip) {
    if (!document.pictureInPictureEnabled) {
        els.cpPip.style.display = 'none';
    } else {
        els.cpPip.addEventListener('click', () => {
            if (document.pictureInPictureElement) document.exitPictureInPicture();
            else video.requestPictureInPicture().catch(() => {});
        });
    }
}
/* iPhone Safari'da Element.requestFullscreen YO'Q — faqat video elementining
   webkitEnterFullscreen() metodi bor (nativ pleerga o'tadi: CC/audio-trek/
   AirPlay boshqaruvi nativ bo'ladi). Eski Safari/iPad — webkit-prefiksli
   element-API. `x && x()` zanjiri undefined'da JIM to'xtardi — iPhone'da
   tugma "o'lik" edi. */
function fsElement() {
    return document.fullscreenElement || document.webkitFullscreenElement ||
           (video.webkitDisplayingFullscreen ? video : null); /* iPhone nativ pleer */
}
function toggleFs() {
    if (fsElement()) {
        if (document.exitFullscreen) document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    } else if (wrap.requestFullscreen) {
        /* orientation.lock() FAQAT hujjat fullscreen'ga o'tgach ruxsat etiladi —
           promise'dan oldin chaqirilsa rad javobi keladi */
        const p = wrap.requestFullscreen();
        if (p && p.then) p.then(lockLandscape).catch(() => {});
        else lockLandscape();
    } else if (wrap.webkitRequestFullscreen) {
        wrap.webkitRequestFullscreen();
        lockLandscape();
    } else if (video.webkitEnterFullscreen) {
        enterNativeFs();
    }
}
/* iPhone: metadata kelmaguncha webkitEnterFullscreen InvalidStateError otadi
   (masalan poster ustidan darhol bosilsa) — bir marta qayta urinamiz */
function enterNativeFs() {
    try {
        video.webkitEnterFullscreen();
    } catch (e) {
        video.addEventListener('loadedmetadata', function () {
            try { video.webkitEnterFullscreen(); } catch (e2) { /* no-op */ }
        }, { once: true });
    }
}
/* 16:9 kino telefonda fullscreen — landshaftga burish (Android Chrome
   qo'llaydi; iOS/desktop promise'ni rad etadi — jim o'tamiz) */
function lockLandscape() {
    if (screen.orientation && screen.orientation.lock &&
        window.matchMedia('(pointer: coarse)').matches) {
        screen.orientation.lock('landscape').catch(() => {});
    }
}
function syncFsIcon() {
    els.cpFs.querySelector('i').className =
        fsElement() ? 'fas fa-compress' : 'fas fa-expand';
    if (!fsElement() && screen.orientation && screen.orientation.unlock) {
        try { screen.orientation.unlock(); } catch (e) { /* no-op */ }
    }
}
els.cpFs.addEventListener('click', toggleFs);
['fullscreenchange', 'webkitfullscreenchange'].forEach((ev) =>
    document.addEventListener(ev, syncFsIcon));
/* iPhone nativ pleeri standart fullscreenchange OTMAYDI — videoning o'z
   webkitbegin/endfullscreen hodisalari bilan ikonka sinxron qoladi */
video.addEventListener('webkitbeginfullscreen', syncFsIcon);
video.addEventListener('webkitendfullscreen', syncFsIcon);

/* ── Boshqaruv avto-yashirinish ── */
let hideTimer = null;
function showControls() {
    wrap.classList.remove('cp-idle');
    scheduleHide();
}
function menuOpen() { return !!wrap.querySelector('.cp-menu.open'); }
function scheduleHide() {
    clearTimeout(hideTimer);
    if (video.paused) return;
    hideTimer = setTimeout(() => {
        /* Menyular .cp-controls ICHIDA — panel yashirilsa ochiq menyu ham
           yo'qolib, tanlov jarayoni uziladi. Shuning uchun menyu ochiq
           ekan yashirmaymiz, faqat taymerni qayta qo'yamiz. */
        if (menuOpen()) { scheduleHide(); return; }
        wrap.classList.add('cp-idle');
    }, 2600);
}
['mousemove', 'touchstart'].forEach(ev => wrap.addEventListener(ev, showControls, { passive: true }));
wrap.addEventListener('mouseleave', () => {
    if (!video.paused && !menuOpen()) wrap.classList.add('cp-idle');
});

/* ── Klaviatura ──
   [hero-trailer] Pleyer endi hero OSTIDA: u ekranda bo'lmasa tugmalar sahifaniki
   (Space — skroll), aks holda hero'da turgan odam Space bossa ko'rinmayotgan
   video ovoz bilan boshlanib ketardi. To'liq ekranda wrap butun ekranni egallaydi. */
function playerOnScreen() {
    const r = wrap.getBoundingClientRect();
    return r.bottom > 0 && r.top < window.innerHeight;
}
document.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    if (!playerOnScreen()) return;
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowLeft')  { video.currentTime -= 5; }
    else if (e.key === 'ArrowRight') { video.currentTime += 5; }
    else if (e.key === 'ArrowUp')   { e.preventDefault(); video.volume = Math.min(1, video.volume + 0.1); video.muted = false; }
    else if (e.key === 'ArrowDown') { e.preventDefault(); video.volume = Math.max(0, video.volume - 0.1); }
    else if (e.key === 'f') { toggleFs(); }
    else if (e.key === 'm') { video.muted = !video.muted; }
    else return;
    showControls();
});

/* ── Keyingi qism: tugma + tugaganda countdown overlay ──
   [hero-trailer] `#tomosha` — yangi qism sahifasi hero'dan emas, pleyerdan
   ochiladi (yadrodagi epUrl reels bilan umumiy, shuning uchun shu yerda). */
const epHref = (num) => core.epUrl(num) + '#tomosha';
if (els.cpNextBtn) {
    if (!core.nextEp) els.cpNextBtn.style.display = 'none';
    else els.cpNextBtn.addEventListener('click', () => {
        window.location.href = epHref(core.nextEp);
    });
}
/* [V2E-T2] Countdown endi 15s OLDIN boshlanadi (yadro setupMarkers) —
   eski "tugagach 5s" interval o'rnini bosdi. Bekor -> avto-keyingi o'chadi. */
const markers = core.setupMarkers({
    skipBtn: document.getElementById('cpSkipIntro'),
    nextOverlay: els.cpNextOverlay,
    nextCountEl: els.cpNextCount,
    nextCancelBtn: els.cpNextCancel,
});

function onEnded(nextEp) {
    wrap.classList.add('cp-paused');
    showControls();
    if (els.cpNextOverlay) els.cpNextOverlay.classList.remove('open');
    if (!nextEp || markers.autoNextCancelled()) return;
    window.location.href = epHref(nextEp);
}

/* ── Subtitr MENYU [V2E-T1 UX] — speed/sifat menyulari bilan bir naqsh ── */
(function () {
    const subBtn = document.getElementById('cpSubBtn');
    const subMenu = document.getElementById('cpSubMenu');
    if (!subBtn || !subMenu) return; /* subtitrsiz qism — template'da yo'q */
    bindMenu(subBtn, subMenu);
    subMenu.addEventListener('click', (e) => {
        const item = e.target.closest('[data-sub]');
        if (!item) return;
        const lang = core.setSubtitle(item.dataset.sub);
        subBtn.textContent = lang ? lang.toUpperCase() : 'CC';
        markActive(subMenu, item);
        subMenu.classList.remove('open');
    });
    video.addEventListener('loadedmetadata', () => {
        const l = core.currentSubtitle();
        subBtn.textContent = l ? l.toUpperCase() : 'CC';
        const target = subMenu.querySelector('[data-sub="' + l + '"]') ||
                       subMenu.querySelector('[data-sub=""]');
        if (target) markActive(subMenu, target);
    });
})();

/* ── OVOZ TILI (dublyaj) MENYUSI [audio-track] ────────────
   Treklar HLS manifestidan keladi (Bunny'dagi ko'p ovozli yuklash), ya'ni
   ular FAQAT brauzerda ma'lum bo'ladi — shuning uchun bandlar shu yerda
   quriladi va menyu 2+ trek bo'lgandagina ko'rinadi.
   innerHTML ATAYLAB ishlatilmadi: label'lar video metama'lumotidan kelgan
   tashqi matn — DOM tugunlari orqali xavfsiz quriladi. */
(function () {
    const wrap  = document.getElementById('cpAudioWrap');
    const btn   = document.getElementById('cpAudioBtn');
    const menu  = document.getElementById('cpAudioMenu');
    const label = document.getElementById('cpAudioLabel');
    if (!wrap || !btn || !menu || !label) return;

    bindMenu(btn, menu);
    menu.addEventListener('click', (e) => {
        const item = e.target.closest('[data-audio]');
        if (!item) return;
        core.setAudioTrack(parseInt(item.dataset.audio, 10));
        menu.classList.remove('open');
        btn.setAttribute('aria-expanded', 'false');
    });

    core.onAudioTracks((tracks, key) => {
        if (tracks.length < 2) { wrap.hidden = true; return; }
        wrap.hidden = false;
        menu.textContent = '';
        tracks.forEach((t) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.setAttribute('role', 'menuitemradio');
            b.dataset.audio = t.id;
            b.textContent = t.label;
            /* KEY bilan — til takrorlansa ikkala band ham belgilanmasin */
            const on = t.key === key;
            b.setAttribute('aria-checked', on ? 'true' : 'false');
            if (on) b.className = 'active';
            menu.appendChild(b);
        });
        const cur = tracks.filter((t) => t.key === key)[0] || tracks[0];
        /* Tugmada til kodi (UZ) faqat til ANIQ bo'lsa; aks holda "2-ovoz" —
           noto'g'ri teg "EN" bo'lib ko'rinmasin */
        label.textContent = cur.key === cur.lang ? cur.lang.toUpperCase() : cur.label;
        btn.title = cur.label;
    });
})();

})();

/* ── Treyler modal [V2E-T3] — asosiy pleyerdan MUSTAQIL ─────────
   Qulflangan (VIP/crowdfund) kinoda ham ishlaydi: treyler gating'siz
   marketing kontenti. HLS.js allaqachon yuklangan (vendor). */
(function () {
    'use strict';
    const btn = document.getElementById('cpTrailerBtn');
    const modal = document.getElementById('cpTrailerModal');
    const tv = document.getElementById('cpTrailerVideo');
    if (!btn || !modal || !tv) return;

    let url = '';
    try {
        url = JSON.parse(document.getElementById('classicData').textContent).trailerHls || '';
    } catch (e) { /* JSON yo'q */ }
    if (!url) return;

    let hls = null;
    function open() {
        modal.classList.add('open');
        modal.setAttribute('aria-hidden', 'false');
        if (window.Hls && Hls.isSupported()) {
            hls = new Hls({ enableWorker: true });
            hls.loadSource(url);
            hls.attachMedia(tv);
        } else if (tv.canPlayType('application/vnd.apple.mpegurl')) {
            tv.src = url; /* Safari — nativ HLS */
        }
        const p = tv.play();
        if (p && p.catch) p.catch(() => {}); /* autoplay-block — controls bor */
    }
    function close() {
        modal.classList.remove('open');
        modal.setAttribute('aria-hidden', 'true');
        tv.pause();
        if (hls) { hls.destroy(); hls = null; }
        tv.removeAttribute('src');
        tv.load();
    }
    btn.addEventListener('click', open);
    modal.querySelectorAll('[data-trailer-close]').forEach((el) =>
        el.addEventListener('click', close)
    );
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('open')) close();
    });
})();
