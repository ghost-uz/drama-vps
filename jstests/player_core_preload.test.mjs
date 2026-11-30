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

function makeEnv({ onDuration = null } = {}) {
    const calls = [];
    const fetched = [];
    const handlers = {};
    let config = null;

    class FakeHls {
        static isSupported() { return true; }
        constructor(cfg) { config = cfg; this.audioTracks = []; }
        loadSource(url) { calls.push(['loadSource', url]); }
        attachMedia() { calls.push(['attachMedia']); }
        startLoad(...args) { calls.push(['startLoad', ...args]); }
        destroy() { calls.push(['destroy']); }
        on(ev, cb) { (handlers[ev] = handlers[ev] || []).push(cb); }
    }
    FakeHls.Events = EVENTS;
    FakeHls.ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };

    const win = { location: { pathname: '/serial/' }, Hls: FakeHls };
    const ctx = vm.createContext({
        window: win,
        document: {
            querySelector: () => null,
            addEventListener() {},
            documentElement: { lang: 'uz' },
        },
        localStorage: { getItem: () => null, setItem() {} },
        navigator: {},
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
    win.DramaPlayerCore(video, {
        useBunny: true,
        srcHls: 'master.m3u8',
        src720: '',
        episodes: [],
        playbackApi: '/api/v1/episodes/1/playback/',
    }, onDuration ? { onDuration } : {});

    return {
        video,
        config: () => config,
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
