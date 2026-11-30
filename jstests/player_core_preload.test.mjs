// player-core.js oldindan yuklash [lazy-load] — bog'liqliksiz Node testi.
//
//   node --test jstests/player_core_preload.test.mjs   (pytest: drama/test_player_preload_js.py)
//
// HAQIQIY static/js/player-core.js vm kontekstida; hls.js o'rniga chaqiruvlarni
// yozib boruvchi soxta Hls, <video> o'rniga hodisa yubora oladigan soxta element.
//
// Regressiya manbai (2026-11-30, jonli o'lchov): hls.js standart
// `autoStartLoad: true` bilan sahifa ochilishi bilan qismni buferlay boshlardi —
// play bosilmasa ham ~84 s 1080p (20–40 MB) HAR ko'rishda. Pauzadagi bufer chegarasi
// maxBufferSize 60 MB / BANDWIDTH ga teng, ya'ni kutish shunchaki "biroz" emas.
// Endi play'gacha faqat master-playlist (bir necha KB) olinadi.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../static/js/player-core.js', import.meta.url), 'utf8');
const EVENTS = {
    ERROR: 'hlsError',
    AUDIO_TRACKS_UPDATED: 'hlsAudioTracksUpdated',
    AUDIO_TRACK_SWITCHED: 'hlsAudioTrackSwitched',
    MANIFEST_PARSED: 'hlsManifestParsed',
};
// refreshPlaybackUrl() — async (fetch + json): microtask'lar tugashini kutish
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeVideo() {
    const listeners = {};
    return {
        currentTime: 0,
        duration: NaN,
        paused: true,
        src: '',
        textTracks: [],
        playbackRate: 1,
        volume: 1,
        muted: false,
        canPlayType: () => '',
        addEventListener(type, cb, opts) {
            (listeners[type] = listeners[type] || []).push({ cb, once: !!(opts && opts.once) });
        },
        removeEventListener(type, cb) {
            listeners[type] = (listeners[type] || []).filter((l) => l.cb !== cb);
        },
        emit(type) {
            const all = listeners[type] || [];
            listeners[type] = all.filter((l) => !l.once);
            all.forEach((l) => l.cb({ type }));
        },
    };
}

function makeEnv({ onDuration = null, saveData = false } = {}) {
    const calls = [];
    const fetched = [];
    const handlers = {};
    const docListeners = {};
    const observers = [];
    let config = null;
    let inst = null;

    class FakeHls {
        static isSupported() { return true; }
        constructor(cfg) {
            config = cfg;
            inst = this;
            this.audioTracks = [];
            // hls.js user config'ni standartlar bilan birlashtiradi; controller'lar
            // shu obyektni har tick'da qayta o'qiydi (ish vaqtida o'zgartirsa bo'ladi)
            this.config = { maxBufferLength: 30, maxMaxBufferLength: 600, ...cfg };
        }
        loadSource(url) { calls.push(['loadSource', url]); }
        attachMedia() { calls.push(['attachMedia']); }
        startLoad(...args) { calls.push(['startLoad', ...args]); }
        destroy() { calls.push(['destroy']); }
        on(ev, cb) { (handlers[ev] = handlers[ev] || []).push(cb); }
    }
    FakeHls.Events = EVENTS;
    FakeHls.ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };

    // Ko'rinish kuzatuvchisi: test o'zi "pleyer N% ko'rindi" deb xabar beradi
    class FakeIO {
        constructor(cb, opts) { this.cb = cb; this.opts = opts; this.targets = []; this.off = false; observers.push(this); }
        observe(el) { this.targets.push(el); }
        disconnect() { this.off = true; }
    }

    const doc = {
        hidden: false,
        querySelector: () => null,
        addEventListener(type, cb, opts) {
            (docListeners[type] = docListeners[type] || []).push({ cb, once: !!(opts && opts.once) });
        },
        documentElement: { lang: 'uz' },
    };
    const win = { location: { pathname: '/serial/' }, Hls: FakeHls, IntersectionObserver: FakeIO };
    const ctx = vm.createContext({
        window: win,
        document: doc,
        localStorage: { getItem: () => null, setItem() {} },
        navigator: saveData ? { connection: { saveData: true } } : {},
        setInterval: () => 0,
        fetch: async (url) => {
            fetched.push(url);
            // Playback API muddati o'tgan token o'rniga yangi imzoli URL beradi
            if (url.includes('/playback/')) {
                return { ok: true, json: async () => ({ hls_url: 'fresh.m3u8' }) };
            }
            // Sifat-playlist: 3 segment, jami 4.004 + 4.004 + 2.5 = 10.508 s
            return {
                ok: true,
                text: async () => [
                    '#EXTM3U', '#EXTINF:4.004,', 'v0.ts', '#EXTINF:4.004,', 'v1.ts',
                    '#EXTINF:2.5,', 'v2.ts', '#EXT-X-ENDLIST', '',
                ].join('\n'),
            };
        },
        FormData: class {},
        console,
        Hls: FakeHls,
    });
    vm.runInContext(SRC, ctx);

    const video = makeVideo();
    const core = win.DramaPlayerCore(video, {
        useBunny: true,
        srcHls: 'master.m3u8',
        src720: '',
        episodes: [],
        playbackApi: '/api/v1/episodes/1/playback/',
    }, onDuration ? { onDuration } : {});

    return {
        core,
        video,
        doc,
        observers,
        config: () => config,
        // ish vaqtidagi (birlashtirilgan) config — bufer chegaralari shu yerda
        live: () => inst.config,
        // fon yorlig'i ko'rindi
        becomeVisible() {
            doc.hidden = false;
            const all = docListeners.visibilitychange || [];
            docListeners.visibilitychange = all.filter((l) => !l.once);
            all.forEach((l) => l.cb({ type: 'visibilitychange' }));
        },
        count: (name) => calls.filter((c) => c[0] === name).length,
        sources: () => calls.filter((c) => c[0] === 'loadSource').map((c) => c[1]),
        fetched,
        // hls.js master-playlist'ni parse qildi: sifatlar ro'yxati tayyor
        parsed() {
            const levels = [{ uri: 'https://cdn/v/720p/video.m3u8' }, { uri: 'https://cdn/v/1080p/video.m3u8' }];
            (handlers.hlsManifestParsed || []).forEach((cb) => cb('hlsManifestParsed', { levels }));
        },
        fatal(type) {
            (handlers[EVENTS.ERROR] || []).forEach((cb) => cb(EVENTS.ERROR, { fatal: true, type }));
        },
    };
}

test("sahifa ochilganda faqat manifest olinadi — segmentlar play'gacha yuklanmaydi", () => {
    const env = makeEnv();
    assert.equal(env.config().autoStartLoad, false);
    // Manifest arzon (bir necha KB) va kerak: sifat ro'yxati va saqlangan sifat
    // MANIFEST_PARSED'da qo'llanadi
    assert.deepEqual(env.sources(), ['master.m3u8']);
    assert.equal(env.count('startLoad'), 0);
});

test('birinchi play yuklashni BIR marta boshlaydi', () => {
    const env = makeEnv();
    env.video.emit('play');
    assert.equal(env.count('startLoad'), 1);
    // Pauza/davom va qayta play'da hls.js o'zi davom etadi — qayta startLoad
    // bufer holatini qaytadan hisoblatib, ijroni bezovta qilardi
    env.video.emit('pause');
    env.video.emit('play');
    assert.equal(env.count('startLoad'), 1);
});

test("play'dan OLDIN token yangilansa ham yuklash play'ni kutadi", async () => {
    const env = makeEnv();
    env.fatal('networkError');
    await settle();
    assert.deepEqual(env.sources(), ['master.m3u8', 'fresh.m3u8']);
    assert.equal(env.count('startLoad'), 0);
    env.video.emit('play');
    assert.equal(env.count('startLoad'), 1);
});

test('ijro paytida token yangilansa yuklash darhol davom etadi', async () => {
    const env = makeEnv();
    env.video.emit('play');
    env.fatal('networkError');
    await settle();
    assert.deepEqual(env.sources(), ['master.m3u8', 'fresh.m3u8']);
    assert.equal(env.count('startLoad'), 2);
});

test("MP4 fallback'dan keyin play xatosiz o'tadi (hls yo'q qilingan)", () => {
    const env = makeEnv();
    env.fatal('mediaError');
    assert.equal(env.count('destroy'), 1);
    env.video.emit('play');
    assert.equal(env.count('startLoad'), 0);
});

test("davomiylik play'dan oldin sifat-playlist'idan olinadi (preload=metadata)", async () => {
    const got = [];
    const env = makeEnv({ onDuration: (s) => got.push(s) });
    env.parsed();
    await settle();
    // Eng past sifat — hls.js play'da AYNAN shuni birinchi so'raydi (30 s kesh)
    assert.deepEqual(env.fetched, ['https://cdn/v/720p/video.m3u8']);
    assert.equal(got.length, 1);
    assert.ok(Math.abs(got[0] - 10.508) < 1e-9, String(got[0]));
    assert.equal(env.count('startLoad'), 0);
});

test("davomiylik keraksiz bo'lsa (reels) yoki play allaqachon bosilgan bo'lsa so'ralmaydi", async () => {
    const reels = makeEnv();
    reels.parsed();
    await settle();
    assert.deepEqual(reels.fetched, []);

    const got = [];
    const early = makeEnv({ onDuration: (s) => got.push(s) });
    early.video.emit('play'); // manifestdan oldin play — hls.js o'zi yuklaydi
    early.parsed();
    await settle();
    assert.deepEqual(early.fetched, []);
    assert.deepEqual(got, []);
});

test("token yangilanib manifest qayta parse bo'lsa davomiylik qayta so'ralmaydi", async () => {
    const env = makeEnv({ onDuration: () => {} });
    env.parsed();
    await settle();
    env.parsed();
    await settle();
    assert.equal(env.fetched.length, 1);
});

// ── Isitish [warm-up]: niyat ko'ringanda FAQAT birinchi segment ──────────────
// Lazy-load'dan keyin birinchi play tarmoq/CDN'ga qarab 1.2–6.8 s kutardi
// (jonli o'lchov, 2026-11-30). Pleyer ko'rinsa yoki ustiga kelinsa bufer
// chegarasi ~1 segmentga tushirilib yuklash boshlanadi; play'da chegara qaytadi.

const WARM = 3; // Bunny segmenti 4 s — 3 s chegara aynan bitta segment

test('isitish: bufer chegarasi ~1 segment, startLoad bir marta', () => {
    const env = makeEnv();
    env.core.warmUp();
    assert.equal(env.count('startLoad'), 1);
    assert.equal(env.live().maxBufferLength, WARM);
    assert.equal(env.live().maxMaxBufferLength, WARM);
    env.core.warmUp();
    assert.equal(env.count('startLoad'), 1);
});

test("isitilgandan keyin play: chegara qaytadi, startLoad qayta chaqirilmaydi", () => {
    const env = makeEnv();
    env.core.warmUp();
    env.video.emit('play');
    // hls.js idle tick'da chegarani har safar qayta o'qiydi — o'zi davom etadi
    assert.equal(env.count('startLoad'), 1);
    assert.equal(env.live().maxBufferLength, 30);
    assert.equal(env.live().maxMaxBufferLength, 60); // ijro buferi siyosati (pastda)
});

test("play'dan keyin isitish hech narsani o'zgartirmaydi", () => {
    const env = makeEnv();
    env.video.emit('play');
    env.core.warmUp();
    assert.equal(env.count('startLoad'), 1);
    assert.equal(env.live().maxBufferLength, 30);
});

test("Save-Data (trafik tejash rejimi) yoqilgan bo'lsa isitilmaydi", () => {
    const env = makeEnv({ saveData: true });
    env.core.warmUp();
    assert.equal(env.count('startLoad'), 0);
    env.video.emit('play'); // play baribir odatdagidek ishlaydi
    assert.equal(env.count('startLoad'), 1);
    assert.equal(env.live().maxBufferLength, 30);
});

test("niyat: pleyerning yarmidan ko'pi ko'rinsa bir marta isitadi", () => {
    const env = makeEnv();
    const wrap = makeVideo();
    env.core.warmOnIntent(wrap);
    const io = env.observers[0];
    assert.ok(io && io.targets.includes(wrap));
    io.cb([{ isIntersecting: true, intersectionRatio: 0.3 }]);
    assert.equal(env.count('startLoad'), 0);
    io.cb([{ isIntersecting: true, intersectionRatio: 0.6 }]);
    assert.equal(env.count('startLoad'), 1);
    assert.ok(io.off, "kuzatuvchi o'chiriladi");
    wrap.emit('pointerenter');
    assert.equal(env.count('startLoad'), 1);
});

for (const ev of ['pointerenter', 'touchstart', 'focusin']) {
    test(`niyat: ${ev} ham isitadi`, () => {
        const env = makeEnv();
        const wrap = makeVideo();
        env.core.warmOnIntent(wrap);
        wrap.emit(ev);
        assert.equal(env.count('startLoad'), 1);
        assert.equal(env.live().maxBufferLength, WARM);
    });
}

test("fon yorlig'ida isitilmaydi — sahifa ko'ringanda isitadi", () => {
    const env = makeEnv();
    env.doc.hidden = true;
    const wrap = makeVideo();
    env.core.warmOnIntent(wrap);
    env.observers[0].cb([{ isIntersecting: true, intersectionRatio: 1 }]);
    assert.equal(env.count('startLoad'), 0);
    env.becomeVisible();
    assert.equal(env.count('startLoad'), 1);
});

test("isitish paytida token yangilansa yuklash davom etadi, chegara play'gacha saqlanadi", async () => {
    const env = makeEnv();
    env.core.warmUp();
    env.fatal('networkError');
    await settle();
    assert.deepEqual(env.sources(), ['master.m3u8', 'fresh.m3u8']);
    assert.equal(env.count('startLoad'), 2);
    assert.equal(env.live().maxBufferLength, WARM);
    env.video.emit('play');
    assert.equal(env.live().maxBufferLength, 30);
});

test("manifestdan oldin isitilsa davomiylik alohida so'ralmaydi", async () => {
    const env = makeEnv({ onDuration: () => {} });
    env.core.warmUp();
    env.parsed();
    await settle();
    // hls.js playlist'ni o'zi oladi -> loadedmetadata davomiylikni beradi
    assert.deepEqual(env.fetched, []);
});

// ── Ijro buferi siyosati [buffer-policy] ─────────────────────────────────────
// hls.js standarti: oldinga max(30 s, 60 MB / bitreyt) — 600 s gacha (jonli:
// 1080p'da ~84 s, 720p'da ~190 s), o'ynalgani esa CHEKSIZ xotirada qoladi.
// Siyosat: oldinga 30–60 s (dash.js uzun kontent standarti 60 s), orqada 30 s
// (Shaka 30 s, dash.js 20 s) — ±10 s orqaga/oldinga surish yuklamasdan ishlaydi.

test("ijro buferi: oldinga 30–60 s, orqada 30 s", () => {
    const cfg = makeEnv().config();
    assert.equal(cfg.maxBufferLength, 30);
    assert.equal(cfg.maxMaxBufferLength, 60);
    assert.equal(cfg.backBufferLength, 30);
});
