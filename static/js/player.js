/* Drama.uz — reels pleyer UI (vertikal short-drama) [P5-T2].
 *
 * Playback-yadro (HLS + imzoli-URL yangilash + resume + progress +
 * avto-keyingi) endi static/js/player-core.js da [klassik-pleyer refaktori]
 * — bu faylda faqat reels UI: swipe-navigatsiya, sheet'lar, tap/double-tap,
 * controls auto-hide, like/bookmark, sifat tugmasi.
 *
 * Ma'lumot manbai: #reelsData JSON (server gating'dan o'tgan imzoli URL'lar).
 */
(function () {
'use strict';

/* ─────────────────────────────────────────────────────────
   CONFIG — Django data JSON orqali yuklash
───────────────────────────────────────────────────────── */
const dataEl = document.getElementById('reelsData');
if (!dataEl) return; /* boshqa sahifa — pleyer kerak emas */

const _d        = JSON.parse(dataEl.textContent);
const SRC_720   = _d.src720;
const SRC_1080  = _d.src1080;
const IS_AUTH   = _d.isAuth;
const LOGIN_URL = _d.loginUrl;

/* ─────────────────────────────────────────────────────────
   DOM REFS
───────────────────────────────────────────────────────── */
const app        = document.getElementById('reelsApp');
const video      = document.getElementById('mainVideo');
const loader     = document.getElementById('rLoader');
const progress   = document.getElementById('rProgress');
const progressWr = document.getElementById('rProgressWrap');
const flashIcon  = document.getElementById('rFlashIcon');
const flashI     = document.getElementById('rFlashI');
const likeCircle = document.getElementById('likeCircle');
const tapToPlay  = document.getElementById('tapToPlay');
const controlEls = document.querySelectorAll('.controls-ui');

if (!app) return;

/* ─────────────────────────────────────────────────────────
   YADRO — HLS/resume/progress/ended [static/js/player-core.js]
───────────────────────────────────────────────────────── */
const core = window.DramaPlayerCore(video, _d, {
    onEnded: function (nextEp) {
        /* [V2E-T2] Bekor bosilgan bo'lsa avto-keyingi o'chadi (shu sessiya) */
        if (nextEp && !markers.autoNextCancelled()) navigate('next');
        else showControls();
    },
});
/* [warm-up] Reels butun ekranni egallaydi — ochilishi bilan ko'rinadi, demak
   birinchi segment darhol isitiladi va "Bosib ko'rish" tez boshlanadi */
core.warmOnIntent(app);

/* [V2E-T2] Intro-skip + 15s countdown — mantiq yadroda, elementlar shu yerda */
const markers = core.setupMarkers({
    skipBtn: document.getElementById('rSkipIntro'),
    nextOverlay: document.getElementById('rNextOverlay'),
    nextCountEl: document.getElementById('rNextCount'),
    nextCancelBtn: document.getElementById('rNextCancel'),
});

/* ─────────────────────────────────────────────────────────
   CONTROLS AUTO-HIDE  (TikTok uslubi)
───────────────────────────────────────────────────────── */
let ctrlHideTimer = null;
let ctrlVisible   = true;

function showControls() {
    ctrlVisible = true;
    controlEls.forEach(el => el.classList.remove('hidden-ui'));
    clearTimeout(ctrlHideTimer);
    if (video && !video.paused) {
        ctrlHideTimer = setTimeout(hideControls, 3000);
    }
}

function hideControls() {
    if (document.querySelector('.r-sheet.open')) return;
    ctrlVisible = false;
    controlEls.forEach(el => el.classList.add('hidden-ui'));
}

showControls();

/* ─────────────────────────────────────────────────────────
   SWIPE NAVIGATION
───────────────────────────────────────────────────────── */
let swipeStartY = 0, swipeStartT = 0;
let mouseStartY = 0, mouseDown  = false;

function navigate(dir) {
    const epNum = dir === 'next' ? core.nextEp : core.prevEp;
    if (!epNum) return;

    const cls = dir === 'next' ? 'slide-up' : 'slide-down';
    app.classList.add(cls);
    setTimeout(() => {
        window.location.href = core.epUrl(epNum);
    }, 270);
}

app.addEventListener('touchstart', (e) => {
    swipeStartY = e.touches[0].clientY;
    swipeStartT = Date.now();
}, { passive: true });

app.addEventListener('touchend', (e) => {
    if (tapToPlay && !tapToPlay.classList.contains('hide')) return;
    const dy = swipeStartY - e.changedTouches[0].clientY;
    const dt = Date.now() - swipeStartT;
    if (Math.abs(dy) > 70 && dt < 450) {
        navigate(dy > 0 ? 'next' : 'prev');
    } else {
        showControls();
    }
}, { passive: true });

app.addEventListener('mousedown', (e) => {
    if (e.target.closest('.r-topbar, .r-actions, .r-bottom-info, .r-sheet, .r-sheet-backdrop, #libraryModal, .r-progress, #rLoader, #tapToPlay')) return;
    mouseStartY = e.clientY;
    mouseDown   = true;
});
document.addEventListener('mouseup', (e) => {
    if (!mouseDown) return;
    const dy = mouseStartY - e.clientY;
    mouseDown = false;
    if (Math.abs(dy) > 80) navigate(dy > 0 ? 'next' : 'prev');
});

/* ─────────────────────────────────────────────────────────
   VIDEO PLAYER LOGIC
───────────────────────────────────────────────────────── */
if (video) {
    /* Loader */
    video.addEventListener('waiting', () => loader.classList.add('on'));
    video.addEventListener('playing', () => loader.classList.remove('on'));
    video.addEventListener('canplay', () => loader.classList.remove('on'));
    /* Yuklash xatosi — spinner qotib qolmasin; capture: <source> bolalarining
       bubbling qilmaydigan error'ini ham ushlaydi */
    video.addEventListener('error', () => loader.classList.remove('on'), true);

    /* Controls: pauza — doim ko'rinsin; ijro — 3 sek da yashirilsin */
    video.addEventListener('pause',  () => { clearTimeout(ctrlHideTimer); showControls(); });
    video.addEventListener('play',    () => { showControls(); });
    video.addEventListener('playing', () => { showControls(); });

    /* Progress */
    video.addEventListener('timeupdate', () => {
        if (!video.duration) return;
        progress.style.width = (video.currentTime / video.duration * 100) + '%';
    });

    /* Click — single tap (controls toggle), double tap seek */
    let lastTap = 0;
    video.addEventListener('click', (e) => {
        const now = Date.now();
        if (now - lastTap < 280) {
            const half = video.clientWidth / 2;
            if (e.offsetX < half) { video.currentTime -= 10; showSeek('L'); }
            else                  { video.currentTime += 10; showSeek('R'); }
            lastTap = 0;
            return;
        }
        lastTap = now;
        setTimeout(() => {
            if (Date.now() - lastTap >= 260) {
                if (!ctrlVisible) { showControls(); }
                else              { togglePlay(); }
            }
        }, 280);
    });

    /* Keyboard [P5-T2: + m (mute)] */
    document.addEventListener('keydown', (e) => {
        if (['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)) return;
        showControls();
        if (e.key === ' ' || e.key === 'k') { e.preventDefault(); togglePlay(); }
        if (e.key === 'ArrowLeft')  { video.currentTime -= 10; showSeek('L'); }
        if (e.key === 'ArrowRight') { video.currentTime += 10; showSeek('R'); }
        if (e.key === 'ArrowDown')  { e.preventDefault(); navigate('next'); }
        if (e.key === 'ArrowUp')    { e.preventDefault(); navigate('prev'); }
        if (e.key === 'f')          { toggleFullscreen(); }
        if (e.key === 'm')          { video.muted = !video.muted; }
        if (e.key === 'c')          { syncSubtitleUI(core.cycleSubtitle()); }
    });

    /* Progress bar seek */
    let seeking = false;
    function seekTo(clientX) {
        const rect = progressWr.getBoundingClientRect();
        const r = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
        video.currentTime = r * video.duration;
    }
    progressWr.addEventListener('mousedown', (e) => { seeking = true; seekTo(e.clientX); e.stopPropagation(); });
    document.addEventListener('mousemove',  (e) => { if (seeking) seekTo(e.clientX); }, { passive: true });
    document.addEventListener('mouseup',    ()  => { seeking = false; }, { passive: true });
    progressWr.addEventListener('touchstart', (e) => { showControls(); seekTo(e.touches[0].clientX); }, { passive: true });
}

function togglePlay() {
    if (!video) return;
    /* [a11y] Overlay hali turgan bo'lsa (klaviatura space/k) — click bilan
       bir xil yo'l: overlay yashirinadi + unmute-play urinish */
    if (tapToPlay && !tapToPlay.classList.contains('hide')) { window.startPlay(); return; }
    if (video.paused) { video.play();  flashPlay('play');  }
    else              { video.pause(); flashPlay('pause'); }
}

/* ─── TAP TO PLAY ───────────────────────────────────────── */
window.startPlay = function () {
    tapToPlay.classList.add('hide');
    if (!video) return;
    video.muted = false;
    const p = video.play();
    if (p && typeof p.catch === 'function') {
        p.catch(() => {
            video.muted = true;
            video.play();
        });
    }
};

function flashPlay(type) {
    flashI.className = type === 'play' ? 'fas fa-play' : 'fas fa-pause';
    flashIcon.classList.remove('pop');
    void flashIcon.offsetWidth;
    flashIcon.classList.add('pop');
}

function showSeek(side) {
    const el = document.getElementById('seek' + side);
    if (!el) return;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
}

/* ─────────────────────────────────────────────────────────
   PLEYER SOZLAMALARI SHEET [V2E-T1 UX]
   Radio-ro'yxatlar (Sifat / Subtitr): tanlov DARHOL qo'llanadi, faol qator
   belgilanadi, sheet yopiladi. Eski topbar-chip toggle'lari o'rnini bosdi —
   auto-hide bilan "quvlashmachoq" yo'q, teginish maydoni katta.
───────────────────────────────────────────────────────── */
function markSetActive(kind, val) {
    document.querySelectorAll('.r-set-option[data-set="' + kind + '"]').forEach(function (b) {
        const on = b.dataset.val === val;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false'); /* [a11y] holat e'lon qilinsin */
    });
}

function syncSubtitleUI(lang) {
    markSetActive('subtitle', lang || '');
}

function applyQuality(val) {
    const hlsInst = core.hls();
    if (hlsInst) {
        if (val === 'fhd') {
            const levels = hlsInst.levels;
            const fhdIdx = levels.findIndex(l => l.height >= 1080);
            hlsInst.currentLevel = fhdIdx >= 0 ? fhdIdx : levels.length - 1;
        } else {
            hlsInst.currentLevel = -1; /* Avto — ABR o'zi tanlaydi */
        }
        return;
    }
    /* MP4: URL almashtirish — joriy vaqt va ijro holati saqlanadi */
    const target = val === '1080' ? SRC_1080 : SRC_720;
    if (!target || video.currentSrc === target) return;
    const time = video.currentTime;
    const wasPaused = video.paused;
    video.src = target;
    loader.classList.add('on');
    video.load();
    video.addEventListener('loadedmetadata', () => {
        video.currentTime = time;
        if (!wasPaused) video.play();
        loader.classList.remove('on');
    }, { once: true });
}

window.playerSet = function (btn) {
    if (!video) return;
    const kind = btn.dataset.set;
    const val = btn.dataset.val;
    if (kind === 'quality') { applyQuality(val); core.setQualityPref(val); }
    if (kind === 'subtitle') core.setSubtitle(val);
    if (kind === 'speed') core.setSpeed(parseFloat(val));
    if (kind === 'audio') core.setAudioTrack(parseInt(val, 10)); /* [audio-track] */
    markSetActive(kind, val);
    closeSheet('playerSheet');
};

/* ─────────────────────────────────────────────────────────
   OVOZ TILI / DUBLYAJ [audio-track]
   Bunny ko'p ovozli video HLS manifestida bir nechta TYPE=AUDIO trek
   uzatadi. Server ularni bilmaydi (manifestni brauzer o'qiydi), shuning
   uchun ro'yxat shu yerda quriladi va 2+ trek bo'lgandagina ko'rsatiladi.
   Label'lar tashqi metama'lumotdan kelgani uchun innerHTML EMAS, DOM
   tugunlari ishlatiladi.
───────────────────────────────────────────────────────── */
(function () {
    const group = document.getElementById('rAudioGroup');
    const list  = document.getElementById('rAudioList');
    if (!group || !list) return;

    core.onAudioTracks(function (tracks, key) {
        if (tracks.length < 2) { group.hidden = true; return; }
        group.hidden = false;
        list.textContent = '';
        tracks.forEach(function (t) {
            /* KEY bilan: til takrorlansa (teglanmagan fayl) ikkala band ham
               "faol" bo'lib ko'rinmasin */
            const on = t.key === key;
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'r-set-option' + (on ? ' active' : '');
            b.dataset.set = 'audio';
            b.dataset.val = String(t.id);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
            b.addEventListener('click', function () { window.playerSet(b); });

            const span = document.createElement('span');
            span.textContent = t.label;
            const check = document.createElement('i');
            check.className = 'fas fa-check';
            check.setAttribute('aria-hidden', 'true');
            b.appendChild(span);
            b.appendChild(check);
            list.appendChild(b);
        });
    });
})();

/* [V2E-T4] Saqlangan tanlovlarni sheet'da belgilash + qo'llash.
   Sifat: HLS bo'lsa levels tayyor bo'lgach (MANIFEST_PARSED) qayta qo'llanadi. */
function syncSettingsUI() {
    syncSubtitleUI(core.currentSubtitle());
    const sp = core.currentSpeed();
    markSetActive('speed', sp === 1 ? '1' : String(sp));
    const q = core.qualityPref();
    if (q) markSetActive('quality', q);
}
function applySavedQuality() {
    const q = core.qualityPref();
    if (q) applyQuality(q);
}
if (video) {
    video.addEventListener('loadedmetadata', syncSettingsUI);
    const hlsInst = core.hls();
    if (hlsInst && window.Hls) {
        hlsInst.on(Hls.Events.MANIFEST_PARSED, function () {
            applySavedQuality();
            syncSettingsUI();
        });
    } else {
        /* MP4: saqlangan sifatni darhol qo'llaymiz (URL almashtirish) */
        applySavedQuality();
    }
}

/* ─────────────────────────────────────────────────────────
   FULLSCREEN
───────────────────────────────────────────────────────── */
/* Reels mobilda o'zi to'liq ekran (fixed inset:0) — nativ video-FS ataylab
   chaqirilmaydi (overlay UI yo'qolardi). Bu funksiya desktop 'f' klavishi
   uchun; Safari'da webkit-prefiksli API kaskadi. */
function toggleFullscreen() {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
        if (document.exitFullscreen) document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    } else if (app.requestFullscreen) {
        const p = app.requestFullscreen();
        if (p && p.catch) p.catch(() => {});
    } else if (app.webkitRequestFullscreen) {
        app.webkitRequestFullscreen();
    }
}

/* ─────────────────────────────────────────────────────────
   BOTTOM SHEETS
───────────────────────────────────────────────────────── */
window.openSheet = function (id) {
    closeAllSheets();
    document.getElementById(id).classList.add('open');
    document.getElementById('sheetBackdrop').classList.add('open');
    if (video && !video.paused) video.pause();
    clearTimeout(ctrlHideTimer);
    showControls();
};
window.closeSheet = function (id) {
    document.getElementById(id).classList.remove('open');
    const anyOpen = document.querySelector('.r-sheet.open');
    if (!anyOpen) {
        document.getElementById('sheetBackdrop').classList.remove('open');
        showControls();
    }
};
window.closeAllSheets = function () {
    document.querySelectorAll('.r-sheet').forEach(s => s.classList.remove('open'));
    document.getElementById('sheetBackdrop').classList.remove('open');
    showControls();
};

/* ─────────────────────────────────────────────────────────
   LIKE
───────────────────────────────────────────────────────── */
let liked = false;
window.doLike = function () {
    if (!IS_AUTH) { window.location.href = LOGIN_URL; return; }
    liked = !liked;
    likeCircle.classList.toggle('is-liked', liked);
    likeCircle.style.transform = 'scale(1.25)';
    setTimeout(() => { likeCircle.style.transform = ''; }, 200);
    document.getElementById('likeLabel').textContent = liked ? 'Yoqdi ❤' : 'Yoqdi';
};

/* ─────────────────────────────────────────────────────────
   BOOKMARK / LIBRARY
───────────────────────────────────────────────────────── */
window.doBookmark = function () {
    if (!IS_AUTH) { window.location.href = LOGIN_URL; return; }
    const modal = document.getElementById('libraryModal');
    if (modal) { modal.classList.add('open'); if (video && !video.paused) video.pause(); }
};
window.closeLibrary = function () {
    const modal = document.getElementById('libraryModal');
    if (modal) modal.classList.remove('open');
};
document.addEventListener('click', (e) => {
    const modal = document.getElementById('libraryModal');
    if (modal && e.target === modal) closeLibrary();
});

/* ─────────────────────────────────────────────────────────
   AUTO-SCROLL ACTIVE EPISODE INTO VIEW (sheet ochilganda)
───────────────────────────────────────────────────────── */
const episodeSheet = document.getElementById('episodeSheet');
if (episodeSheet) {
    episodeSheet.addEventListener('transitionend', (e) => {
        if (e.propertyName !== 'transform') return;
        if (!episodeSheet.classList.contains('open')) return;
        const activeBtn = document.querySelector('.r-ep-btn.active');
        if (activeBtn) activeBtn.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
}

})();
