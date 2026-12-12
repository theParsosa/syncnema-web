var ytPlayer;
var isYouTubeMode = false;
var isYTReady = false;
var pendingYTId = null;

function onYouTubeIframeAPIReady() {
    isYTReady = true;
    if (pendingYTId && window.initYTSafe) {
        window.initYTSafe(pendingYTId);
        pendingYTId = null;
    }
}

function initSyncnemaApp() {
    const $ = (id) => document.getElementById(id);
    const randomId = () => Math.random().toString(36).substring(2, 9);
    const formatTime = (s) => {
        if (isNaN(s)) return '--:--';
        const m = Math.floor(s / 60);
        const sec = Math.floor(s % 60);
        return `${m}:${sec.toString().padStart(2, '0')}`;
    };

    const videoPlayer = $('my-video');
    const ytContainer = $('youtube-player-container');
    let artInstance = null;
    let pendingSeekTime = null;

    // Programmatic-change tokens: armed right before sync code changes the player, consumed by the
    // matching player event, so handlers can tell "my own sync apply" from a real user action.
    // The expiry is only a backstop for events that never arrive (e.g. a seek that is cancelled).
    const PROGRAMMATIC_BACKSTOP_MS = 2500;
    const programmaticTokens = { play: [], pause: [], seek: [], rate: [] };
    function markProgrammatic(kind) {
        programmaticTokens[kind].push(Date.now() + PROGRAMMATIC_BACKSTOP_MS);
    }
    // True (and consumes one token) if `kind` event was caused by our own sync apply.
    function isProgrammaticSync(kind) {
        const q = programmaticTokens[kind];
        const now = Date.now();
        while (q.length && q[0] < now) q.shift();
        return q.shift() !== undefined;
    }

    function getPlayerCurrentTime() {
        if (isYouTubeMode && ytPlayer?.getCurrentTime) return ytPlayer.getCurrentTime();
        if (artInstance && artInstance.video) return artInstance.video.currentTime || 0;
        return videoPlayer.currentTime || 0;
    }

    function getPlayerIsPlaying() {
        if (isYouTubeMode && ytPlayer?.getPlayerState) return ytPlayer.getPlayerState() === 1;
        if (artInstance && artInstance.video) return !artInstance.video.paused;
        return !videoPlayer.paused;
    }

    function getPlayerPlaybackRate() {
        if (isYouTubeMode && ytPlayer?.getPlaybackRate) return ytPlayer.getPlaybackRate();
        if (artInstance && artInstance.video) return artInstance.video.playbackRate || 1;
        return videoPlayer.playbackRate || 1;
    }

    function getPlayerDuration() {
        if (isYouTubeMode && ytPlayer?.getDuration) return ytPlayer.getDuration();
        if (artInstance && artInstance.video) return artInstance.video.duration || 0;
        return videoPlayer.duration || 0;
    }

    function setPlayerTime(t, programmatic = false) {
        if (isYouTubeMode && ytPlayer?.seekTo) {
            if (programmatic) markYtSeekProgrammatic();
            ytPlayer.seekTo(t, true);
        } else if (artInstance && artInstance.video) {
            if (artInstance.video.readyState >= 1) {
                if (programmatic) markProgrammatic('seek');
                artInstance.video.currentTime = t;
            } else {
                pendingSeekTime = t;
            }
        } else {
            if (videoPlayer.readyState >= 1) {
                if (programmatic) markProgrammatic('seek');
                videoPlayer.currentTime = t;
            } else {
                pendingSeekTime = t;
            }
        }
    }

    // YouTube reports a seek only as state changes (buffering, then playing/paused again).
    function markYtSeekProgrammatic() {
        markProgrammatic(ytPlayer?.getPlayerState?.() === 1 ? 'play' : 'pause');
    }

    // Sync-driven player changes: arm a token only when the change will really emit an event.
    function syncPlay() {
        if (!getPlayerIsPlaying()) markProgrammatic('play');
        playPlayer();
    }
    function syncPause() {
        if (getPlayerIsPlaying()) markProgrammatic('pause');
        pausePlayer();
    }
    function syncRate(rate) {
        if (Math.abs(getPlayerPlaybackRate() - rate) < 1e-3) return;
        markProgrammatic('rate');
        setPlayerPlaybackRate(rate);
    }

    function playPlayer() {
        if (isYouTubeMode && ytPlayer?.playVideo) {
            ytPlayer.playVideo();
        } else if (artInstance && artInstance.video) {
            const prom = artInstance.play();
            if (prom && typeof prom.catch === 'function') {
                prom.catch(() => {
                    const vid = artInstance.video;
                    if (vid) {
                        vid.play().catch(() => {
                            if (!vid.muted) {
                                vid.muted = true;
                                vid.play().then(() => {
                                    showToast('🔇 صدا قطع است (مرورگر موبایل). برای وصل صدا لمس کنید.', false);
                                    const unmuteOnClick = () => {
                                        vid.muted = false;
                                        showToast('🔊 صدا وصل شد', true);
                                        window.removeEventListener('click', unmuteOnClick, true);
                                        window.removeEventListener('touchstart', unmuteOnClick, true);
                                    };
                                    window.addEventListener('click', unmuteOnClick, true);
                                    window.addEventListener('touchstart', unmuteOnClick, true);
                                }).catch(() => {});
                            }
                        });
                    }
                });
            }
        } else if (videoPlayer) {
            videoPlayer.play().catch(() => {
                if (!videoPlayer.muted) {
                    videoPlayer.muted = true;
                    videoPlayer.play().catch(() => {});
                }
            });
        }
    }

    function pausePlayer() {
        if (isYouTubeMode && ytPlayer?.pauseVideo) {
            ytPlayer.pauseVideo();
        } else if (artInstance && artInstance.video) {
            artInstance.pause();
            artInstance.video.pause();
        } else {
            videoPlayer.pause();
        }
    }

    function setPlayerPlaybackRate(rate) {
        if (isYouTubeMode && ytPlayer?.setPlaybackRate) {
            ytPlayer.setPlaybackRate(rate);
        } else if (artInstance && artInstance.video) {
            artInstance.video.playbackRate = rate;
        } else {
            videoPlayer.playbackRate = rate;
        }
    }

    function initArtPlayer(url = '') {
        if (typeof Artplayer === 'undefined') return null;
        if (artInstance) {
            if (url) artInstance.switchUrl(url);
            return artInstance;
        }
        const container = $('artplayer-container');
        if (!container) return null;

        try {
            artInstance = new Artplayer({
                container: '#artplayer-container',
                url: url || '',
                theme: '#38bdf8',
                volume: (() => { try { const v = parseFloat(localStorage.getItem('syncnema_pref_volume')); return isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8; } catch (e) { return 0.8; } })(),
                isLive: false,
                muted: false,
                autoplay: false,
                pip: true,
                autoSize: false,
                autoMini: false,
                screenshot: true,
                setting: true,
                loop: false,
                flip: true,
                playbackRate: true,
                aspectRatio: true,
                fullscreen: false,
                fullscreenWeb: false,
                subtitleOffset: true,
                subtitle: {
                    url: '',
                    type: 'vtt',
                    encoding: 'utf-8',
                    escape: false
                },
                miniProgressBar: true,
                mutex: true,
                backdrop: true,
                playsInline: true,
                autoPlayback: true,
                airplay: true,
                lang: 'fa',
                moreVideoAttr: {
                    playsinline: true,
                    'webkit-playsinline': true
                },
                fastForward: true,
                lock: true,
                hotkey: true,
                controls: [
                    {
                        name: 'chat-toggle',
                        position: 'right',
                        index: 15,
                        html: `<button type="button" class="art-chat-control-btn" style="display:flex;align-items:center;justify-content:center;background:none;border:none;color:#cbd5e1;cursor:pointer;padding:0 6px;height:100%;position:relative;" title="چت و گفتگو">
                            <svg style="width:20px;height:20px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
                            <span id="art-unread-badge" style="position:absolute;top:4px;right:2px;background:#06b6d4;color:#fff;font-size:9px;font-weight:bold;width:14px;height:14px;border-radius:9999px;display:none;align-items:center;justify-content:center;line-height:1;">0</span>
                        </button>`,
                        click: function (custom, $btn, event) {
                            if (event && event.stopPropagation) event.stopPropagation();
                            toggleSidebar(!isSidebarOpen);
                        }
                    },
                    {
                        name: 'custom-fullscreen',
                        position: 'right',
                        index: 70,
                        html: `<button type="button" class="art-custom-fs-btn" style="display:flex;align-items:center;justify-content:center;background:none;border:none;color:#cbd5e1;cursor:pointer;padding:0 6px;height:100%;" title="تمام‌صفحه">
                            <svg class="art-fs-icon w-5 h-5" style="width:20px;height:20px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>
                        </button>`,
                        click: function () {
                            const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
                            if (!isFs) {
                                enterCinemaFullscreen();
                            } else {
                                exitCinemaFullscreen();
                            }
                        }
                    }
                ],
                customType: {
                    m3u8: function (video, m3u8Url, art) {
                        if (window.Hls && Hls.isSupported()) {
                            if (art.hls) art.hls.destroy();
                            const hls = new Hls({ enableWorker: true });
                            hls.loadSource(m3u8Url);
                            hls.attachMedia(video);
                            hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
                                detectSoftsubs();
                            });
                            hls.on(Hls.Events.MANIFEST_PARSED, () => {
                                detectSoftsubs();
                            });
                            art.hls = hls;
                        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
                            video.src = m3u8Url;
                        }
                    }
                }
            });

            // Player UI & Subtitle Appearance Preferences (Bottom mini-bar, Subtitle position/size/weight)
            (() => {
                const POS_MAP = {
                    'very-low': { label: 'خیلی پایین', css: '1.5rem' },
                    'low': { label: 'پایین (پیش‌فرض)', css: '3.5rem' },
                    'mid': { label: 'متوسط', css: '6.5rem' },
                    'high': { label: 'بالا', css: '10rem' }
                };
                const SIZE_MAP = {
                    'sm': { label: 'کوچک', css: 'clamp(0.9rem, 2.2vw, 1.5rem)' },
                    'md': { label: 'متوسط (پیش‌فرض)', css: 'clamp(1.1rem, 3vw, 2.2rem)' },
                    'lg': { label: 'بزرگ', css: 'clamp(1.4rem, 3.8vw, 2.9rem)' },
                    'xl': { label: 'خیلی بزرگ', css: 'clamp(1.75rem, 4.6vw, 3.6rem)' }
                };
                const WEIGHT_MAP = {
                    '400': { label: 'معمولی', css: '400' },
                    '600': { label: 'نیمه‌ضخیم', css: '600' },
                    '700': { label: 'ضخیم (پیش‌فرض)', css: '700' },
                    '900': { label: 'خیلی ضخیم', css: '900' }
                };

                const getPref = (key, fallback) => {
                    try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; }
                };
                const setPref = (key, val) => {
                    try { localStorage.setItem(key, val); } catch (e) {}
                };

                let hideMiniBar = getPref('syncnema_pref_hide_mini_bar', '1') !== '0';
                let subPos = POS_MAP[getPref('syncnema_pref_sub_pos', 'low')] ? getPref('syncnema_pref_sub_pos', 'low') : 'low';
                let subSize = SIZE_MAP[getPref('syncnema_pref_sub_size', 'md')] ? getPref('syncnema_pref_sub_size', 'md') : 'md';
                let subWeight = WEIGHT_MAP[getPref('syncnema_pref_sub_weight', '700')] ? getPref('syncnema_pref_sub_weight', '700') : '700';

                const applyAppearancePrefs = () => {
                    const playerEl = artInstance?.template?.$player || container.querySelector('.art-video-player');
                    if (playerEl) {
                        playerEl.classList.toggle('syncnema-hide-mini-bar', hideMiniBar);
                    }
                    container.style.setProperty('--syncnema-sub-bottom', POS_MAP[subPos].css);
                    container.style.setProperty('--syncnema-sub-size', SIZE_MAP[subSize].css);
                    container.style.setProperty('--syncnema-sub-weight', WEIGHT_MAP[subWeight].css);
                };

                applyAppearancePrefs();
                artInstance.on('ready', applyAppearancePrefs);

                if (artInstance.setting && typeof artInstance.setting.add === 'function') {
                    artInstance.setting.add({
                        name: 'hide-mini-bar',
                        width: 200,
                        html: 'نوار پایین هنگام پخش',
                        tooltip: hideMiniBar ? 'مخفی خودکار' : 'همیشه نمایان',
                        selector: [
                            { default: hideMiniBar, html: 'مخفی خودکار', value: '1' },
                            { default: !hideMiniBar, html: 'همیشه نمایان', value: '0' }
                        ],
                        onSelect: function (item) {
                            hideMiniBar = item.value === '1';
                            setPref('syncnema_pref_hide_mini_bar', item.value);
                            applyAppearancePrefs();
                            return item.html;
                        }
                    });

                    artInstance.setting.add({
                        name: 'subtitle-position',
                        width: 200,
                        html: 'جایگاه زیرنویس',
                        tooltip: POS_MAP[subPos].label,
                        selector: Object.entries(POS_MAP).map(([k, v]) => ({
                            default: subPos === k,
                            html: v.label,
                            value: k
                        })),
                        onSelect: function (item) {
                            if (POS_MAP[item.value]) {
                                subPos = item.value;
                                setPref('syncnema_pref_sub_pos', subPos);
                                applyAppearancePrefs();
                            }
                            return item.html;
                        }
                    });

                    artInstance.setting.add({
                        name: 'subtitle-size',
                        width: 200,
                        html: 'سایز زیرنویس',
                        tooltip: SIZE_MAP[subSize].label,
                        selector: Object.entries(SIZE_MAP).map(([k, v]) => ({
                            default: subSize === k,
                            html: v.label,
                            value: k
                        })),
                        onSelect: function (item) {
                            if (SIZE_MAP[item.value]) {
                                subSize = item.value;
                                setPref('syncnema_pref_sub_size', subSize);
                                applyAppearancePrefs();
                            }
                            return item.html;
                        }
                    });

                    artInstance.setting.add({
                        name: 'subtitle-weight',
                        width: 200,
                        html: 'ضخامت زیرنویس',
                        tooltip: WEIGHT_MAP[subWeight].label,
                        selector: Object.entries(WEIGHT_MAP).map(([k, v]) => ({
                            default: subWeight === k,
                            html: v.label,
                            value: k
                        })),
                        onSelect: function (item) {
                            if (WEIGHT_MAP[item.value]) {
                                subWeight = item.value;
                                setPref('syncnema_pref_sub_weight', subWeight);
                                applyAppearancePrefs();
                            }
                            return item.html;
                        }
                    });
                }
            })();

            // Bind artInstance.fullscreen to cinemaContainer so chat sidebar remains in fullscreen DOM
            try {
                Object.defineProperty(artInstance, 'fullscreen', {
                    get: () => !!(document.fullscreenElement || document.webkitFullscreenElement),
                    set: async (state) => {
                        if (state) {
                            await enterCinemaFullscreen();
                        } else {
                            await exitCinemaFullscreen();
                        }
                    },
                    configurable: true
                });
            } catch (err) {}

            // Remember volume (per device)
            artInstance.on('video:volumechange', () => {
                try { if (!artInstance.muted) localStorage.setItem('syncnema_pref_volume', String(artInstance.volume)); } catch (e) { /* storage unavailable */ }
            });

            // Double-tap left/right side of the video to seek -/+10s (touch only)
            (() => {
                const surface = artInstance.template && artInstance.template.$player;
                if (!surface) return;
                let lastTap = 0, lastSide = 0;
                surface.addEventListener('pointerup', (e) => {
                    if (e.pointerType !== 'touch') return;
                    if (e.target.closest('.art-bottom, .art-controls, .art-settings, .art-layer-lock, button')) return;
                    const rect = surface.getBoundingClientRect();
                    const x = (e.clientX - rect.left) / rect.width;
                    const side = x < 0.35 ? -1 : (x > 0.65 ? 1 : 0);
                    const now = Date.now();
                    if (side && side === lastSide && now - lastTap < 320) {
                        const dur = artInstance.duration || 0;
                        const t = Math.min(dur || Infinity, Math.max(0, artInstance.currentTime + side * 10));
                        artInstance.currentTime = t;
                        showToast(side > 0 ? '۱۰ ثانیه جلو' : '۱۰ ثانیه عقب', true);
                        lastTap = 0; lastSide = 0;
                        return;
                    }
                    lastTap = now; lastSide = side;
                });
            })();

            artInstance.on('fullscreen', (state) => {
                if (state) {
                    if (screen.orientation && screen.orientation.lock) {
                        screen.orientation.lock('landscape').catch(() => {});
                    }
                    document.body.classList.add('is-fullscreen-cinema');
                } else {
                    if (screen.orientation && screen.orientation.unlock) {
                        screen.orientation.unlock();
                    }
                    if (screen.orientation && screen.orientation.lock) {
                        screen.orientation.lock('portrait').catch(() => {});
                    }
                    document.body.classList.remove('is-fullscreen-cinema');
                }
                syncChatSidebarStacking();
            });

            artInstance.on('fullscreenWeb', (state) => {
                document.body.classList.toggle('is-fullscreen-cinema', state);
                syncChatSidebarStacking();
            });

            const applyPending = () => {
                if (pendingSeekTime !== null && artInstance && artInstance.video) {
                    const target = pendingSeekTime;
                    pendingSeekTime = null;
                    markProgrammatic('seek');
                    artInstance.video.currentTime = target;
                }
            };
            artInstance.on('video:loadedmetadata', () => {
                applyPending();
                detectSoftsubs();
            });
            artInstance.on('video:canplay', () => {
                applyPending();
                detectSoftsubs();
            });
            artInstance.on('video:error', (err) => {
                console.warn('Video playback error:', err);
                const mediaErr = artInstance?.video?.error;
                if (mediaErr && mediaErr.code === 4) {
                    showToast('⚠️ مرورگر شما از فرمت یا کدک این ویدیو (مثل MKV / x265) پشتیبانی نمی‌کند. لطفاً از Chrome یا Edge استفاده کنید.', false);
                } else {
                    showToast('⚠️ خطا در بارگذاری یا پخش ویدیو. لینک یا اتصال اینترنت خود را بررسی کنید.', false);
                }
            });

            if (artInstance.video && artInstance.video.textTracks) {
                artInstance.video.textTracks.addEventListener('addtrack', () => detectSoftsubs());
            }

            artInstance.on('video:play', () => {
                if (!isProgrammaticSync('play') && canControlPlayback()) {
                    broadcastLiveClock();
                }
            });
            artInstance.on('video:pause', () => {
                if (!isProgrammaticSync('pause') && canControlPlayback()) {
                    broadcastLiveClock();
                }
            });
            artInstance.on('video:ratechange', () => {
                if (!isProgrammaticSync('rate') && canControlPlayback()) {
                    broadcastLiveClock();
                }
            });
            artInstance.on('seek', (currentTime) => {
                if (isProgrammaticSync('seek')) return;
                if (canControlPlayback()) {
                    broadcastLiveClock();
                } else if (latestHostClock) {
                    const res = calculateDesync(currentTime, latestHostClock);
                    if (res.isDetached) {
                        isLiveMode = false;
                        updateCatchUpUI(true, res.diff);
                    }
                }
            });

            artInstance.on('video:waiting', () => {
                if (!isLocalBuffering && ws?.readyState === WebSocket.OPEN) {
                    isLocalBuffering = true;
                    broadcast({ type: 'user_presence', time: getPlayerCurrentTime(), isBuffering: true, isLive: isLiveMode });
                }
            });

            const handleArtBufferEnd = () => {
                if (isLocalBuffering && ws?.readyState === WebSocket.OPEN) {
                    isLocalBuffering = false;
                    broadcast({ type: 'user_presence', time: getPlayerCurrentTime(), isBuffering: false, isLive: isLiveMode });
                }
            };
            artInstance.on('video:playing', handleArtBufferEnd);
            artInstance.on('video:canplay', handleArtBufferEnd);

            return artInstance;
        } catch (e) {
            console.warn('Artplayer init error:', e);
            return null;
        }
    }

    function hideEmptyState() { $('empty-state')?.classList.add('hidden'); }
    $('empty-pick-btn')?.addEventListener('click', () => ($('video-modal-trigger') || $('m3-dock-video'))?.click());
    $('empty-invite-btn')?.addEventListener('click', () => $('share-room-btn')?.click());

    function loadVideoSource(url, isHls = false) {
        hideEmptyState();
        destroyHls();
        cleanupVideoBlob();
        if (typeof stopActiveMkvSession === 'function') {
            stopActiveMkvSession();
        }
        mkvParsedTracks = [];
        currentSoftsubIndex = -1;

        if (typeof Artplayer !== 'undefined') {
            const art = initArtPlayer(url);
            if (art) {
                const isStream = isHls || (url && url.includes('.m3u8'));
                const type = isStream ? 'm3u8' : undefined;
                if (art.url !== url) {
                    art.switchUrl(url, type).then(() => {
                        art.play().catch(() => {});
                        setTimeout(() => detectSoftsubs(), 600);
                    }).catch(() => {});
                } else {
                    art.play().catch(() => {});
                    setTimeout(() => detectSoftsubs(), 600);
                }
                return;
            }
        }

        if (isHls || (url && url.includes('.m3u8'))) {
            loadHlsStream(url);
        } else {
            videoPlayer.src = url;
            videoPlayer.play().catch(() => {});
        }
    }
    const statusText = $('status-text');
    const connectionDot = $('connection-dot');
    const statusContainer = $('status-container');
    const m3StatusText = $('m3-status-text');
    const m3ConnectionDot = $('m3-connection-dot');
    const m3StatusContainer = $('m3-status-container');
    let statusHideTimer = null;
    const playbackBadge = $('playback-status-badge');
    const bufferBadge = $('buffer-waiting-badge');
    const bufferText = $('buffer-waiting-text');
    const chatMsgs = $('chat-messages');
    const chatInput = $('chat-input');
    const myIdSpan = $('my-id');
    const editIdBtn = $('edit-id-btn');
    const partnerInput = $('partner-id-input');
    const emojiPicker = document.querySelector('emoji-picker');
    const warningDiv = $('length-warning');
    const subUrlInput = $('sub-url-input');
    const sidebar = $('chat-sidebar');
    const toggleBtn = $('toggle-chat-btn');
    const closeSidebarBtn = $('close-sidebar-btn');
    const toastContainer = $('toast-container');
    const unreadBadge = $('unread-badge');
    const replyPreview = $('reply-preview');
    const cinemaContainer = $('cinema-container');
    const customFsBtn = $('custom-fs-btn');
    const syncToggleBtn = $('sync-toggle-btn');
    const shareRoomBtn = $('share-room-btn');
    const partnerTimeDisplay = $('partner-time-display');
    const reactionArea = $('reaction-area');
    const reactionToggle = $('reaction-toggle-btn');
    const reactionDrawer = $('reaction-drawer');
    const profileModal = $('profile-modal');
    const saveProfileBtn = $('save-profile-btn');
    const closeProfileModalBtn = $('close-profile-modal');
    const profileNameInput = $('profile-name-input');
    const profileAvatarPreview = $('profile-avatar-preview');
    const topBar = $('m3-desktop-header') || $('top-bar');
    const tutorialBtn = $('tutorial-btn');
    const tutorialTooltip = $('tutorial-tooltip');
    const tutorialModal = $('tutorial-modal');
    const donateLinkBtn = $('donate-link-btn');
    const videoUrlInput = $('video-url-input');
    const subOffsetDisplay = $('sub-offset-display');

    let activeVideoBlobUrl = null;
    let activeSubBlobUrls = [];

    function cleanupVideoBlob() {
        if (activeVideoBlobUrl) {
            URL.revokeObjectURL(activeVideoBlobUrl);
            activeVideoBlobUrl = null;
        }
    }

    function cleanupSubBlobs() {
        activeSubBlobUrls.forEach(url => URL.revokeObjectURL(url));
        activeSubBlobUrls = [];
    }

    let hlsInstance = null;

    function destroyHls() {
        if (hlsInstance) {
            hlsInstance.destroy();
            hlsInstance = null;
        }
    }

    function loadHlsStream(url) {
        destroyHls();
        cleanupVideoBlob();

        if (window.Hls && Hls.isSupported()) {
            hlsInstance = new Hls({ enableWorker: true });
            hlsInstance.loadSource(url);
            hlsInstance.attachMedia(videoPlayer);
            hlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
                setPlaybackStatus('استریم HLS آماده');
                showToast('✅ استریم HLS بارگذاری شد', true);
                videoPlayer.play().catch(() => { });
            });
            hlsInstance.on(Hls.Events.ERROR, (event, data) => {
                if (data.fatal) {
                    switch (data.type) {
                        case Hls.ErrorTypes.NETWORK_ERROR:
                            hlsInstance.startLoad();
                            break;
                        case Hls.ErrorTypes.MEDIA_ERROR:
                            hlsInstance.recoverMediaError();
                            break;
                        default:
                            destroyHls();
                            break;
                    }
                }
            });
        } else if (videoPlayer.canPlayType('application/vnd.apple.mpegurl')) {
            videoPlayer.src = url;
            videoPlayer.play().catch(() => { });
            setPlaybackStatus('استریم HLS آماده');
        } else {
            showToast('⚠️ مرورگر شما از پخش استریم HLS پشتیبانی نمی‌کند.', false);
        }
    }

    let subOffset = 0;
    let isLocalBuffering = false;


    let unreadCount = 0;
    let isSidebarOpen = false;
    let isAutoSync = true;
    let lastPartnerState = { playing: false };
    let pendingReactions = [];
    let reactionTimeout;
    let lastInteractionTime = 0;
    let connectionTimeout;
    let ignoreSyncUntil = 0; // NEW: Loop prevention

    // 🔴🔴🔴 آدرس سرور 🔴🔴🔴
    const PARTYKIT_HOST = 'syncnema-socket.darofoghmahv.workers.dev';

    const urlParams = new URLSearchParams(window.location.search);
    let currentRoomId = urlParams.get('room') || '';
    let isOriginalCreator = false;
    if (!currentRoomId) {
        currentRoomId = randomId();
        isOriginalCreator = true;
        const newUrl = `${window.location.protocol}//${window.location.host}${window.location.pathname}?room=${currentRoomId}`;
        window.history.replaceState({ path: newUrl }, '', newUrl);
    }

    const hostStorageKey = `syncnema_host_key_${currentRoomId}`;
    let myHostKey = localStorage.getItem(hostStorageKey);
    let isHost = false;

    if (isOriginalCreator && !myHostKey) {
        myHostKey = 'hkey_' + randomId() + randomId();
        localStorage.setItem(hostStorageKey, myHostKey);
        isHost = true;
    } else if (myHostKey) {
        isHost = true;
    }

    const getWsUrl = () => `wss://${PARTYKIT_HOST}/party/${encodeURIComponent(currentRoomId)}?_t=${Date.now()}`;

    const DONATE_LINK = 'https://donito.me/parsosa';
    if (donateLinkBtn) donateLinkBtn.href = DONATE_LINK;

    function getStoredProfile() {
        const raw = localStorage.getItem('syncnema_user_profile');
        if (raw) {
            try { return JSON.parse(raw); } catch (e) {}
        }
        return null;
    }

    let myProfile = getStoredProfile();
    let selectedAvatar = myProfile?.avatar || '🍿';
    let selectedColor = myProfile?.color || '#38bdf8';

    function saveProfile(name, avatar, color) {
        myProfile = {
            id: myProfile?.id || myId,
            name: (name || 'تماشاگر').trim() || 'تماشاگر',
            avatar: avatar || '🍿',
            color: color || '#38bdf8'
        };
        myId = myProfile.id;
        localStorage.setItem('syncnema_user_profile', JSON.stringify(myProfile));
        updateProfileUI();
        return myProfile;
    }

    function updateProfileUI() {
        if (!myProfile) return;
        const avatarEl = $('user-avatar-display');
        const nameEl = $('user-name-display');
        if (avatarEl) avatarEl.textContent = myProfile.avatar;
        if (nameEl) nameEl.textContent = myProfile.name;
        const m3AvatarEl = $('m3-user-avatar');
        if (m3AvatarEl) m3AvatarEl.textContent = myProfile.avatar;
    }

    function openProfileModal() {
        if (myProfile) {
            profileNameInput.value = myProfile.name;
            selectedAvatar = myProfile.avatar;
            selectedColor = myProfile.color;
            closeProfileModalBtn?.classList.remove('hidden');
        } else {
            profileNameInput.value = '';
            closeProfileModalBtn?.classList.add('hidden');
        }
        profileAvatarPreview.textContent = selectedAvatar;
        updateSelectorStyles();
        profileModal.classList.remove('hidden');
        profileModal.style.opacity = '1';
    }

    function updateSelectorStyles() {
        document.querySelectorAll('.avatar-option').forEach(btn => {
            if (btn.dataset.avatar === selectedAvatar) {
                btn.className = 'avatar-option p-2 rounded-xl text-2xl hover:scale-110 active:scale-95 transition-transform border border-cyan-400 bg-cyan-500/20';
            } else {
                btn.className = 'avatar-option p-2 rounded-xl text-2xl hover:scale-110 active:scale-95 transition-transform border border-transparent';
            }
        });
        document.querySelectorAll('.color-option').forEach(btn => {
            if (btn.dataset.color === selectedColor) {
                btn.classList.add('border-white', 'scale-110');
                btn.classList.remove('border-transparent');
            } else {
                btn.classList.remove('border-white', 'scale-110');
                btn.classList.add('border-transparent');
            }
        });
    }

    document.querySelectorAll('.avatar-option').forEach(btn => {
        btn.addEventListener('click', () => {
            selectedAvatar = btn.dataset.avatar;
            profileAvatarPreview.textContent = selectedAvatar;
            updateSelectorStyles();
        });
    });

    document.querySelectorAll('.color-option').forEach(btn => {
        btn.addEventListener('click', () => {
            selectedColor = btn.dataset.color;
            updateSelectorStyles();
        });
    });

    closeProfileModalBtn?.addEventListener('click', () => {
        profileModal.classList.add('hidden');
    });

    let ws, myId = myProfile?.id || randomId(), isSyncing = false;
    // FIX 6.9: true only after the server acks this connection ('registered' for
    // guests, 'host_assigned' for the host). The status pill must never go green
    // on bare WebSocket open — open alone says nothing about the room.
    let partnerId = '', partnerDuration = null;
    let roomPeers = new Set();
    let audioCtx, reconnectAttempts = 0, replyingTo = null;

    if (myProfile) {
        myId = myProfile.id;
        updateProfileUI();
        profileModal.classList.add('hidden');
        topBar.classList.remove('blur-sm');
        cinemaContainer.classList.remove('blur-sm');
    } else {
        openProfileModal();
        topBar.classList.add('blur-sm');
        cinemaContainer.classList.add('blur-sm');
    }

    // Modals & Navigation
    $('donate-trigger-btn')?.addEventListener('click', () => $('donate-modal').classList.remove('hidden'));
    $('donate-trigger-btn-mobile')?.addEventListener('click', () => $('donate-modal').classList.remove('hidden'));

    $('video-modal-trigger')?.addEventListener('click', () => $('video-modal').classList.remove('hidden'));
    $('sub-modal-trigger')?.addEventListener('click', () => $('sub-modal').classList.remove('hidden'));

    $('close-donate-modal')?.addEventListener('click', () => $('donate-modal').classList.add('hidden'));
    $('close-video-modal')?.addEventListener('click', () => $('video-modal').classList.add('hidden'));
    $('close-sub-modal')?.addEventListener('click', () => $('sub-modal').classList.add('hidden'));
    $('close-tutorial-modal')?.addEventListener('click', () => $('tutorial-modal').classList.add('hidden'));
    $('tutorial-ok-btn')?.addEventListener('click', () => $('tutorial-modal').classList.add('hidden'));

    saveProfileBtn.onclick = () => {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === 'suspended') audioCtx.resume();

        const name = profileNameInput.value.trim() || 'تماشاگر';
        saveProfile(name, selectedAvatar, selectedColor);

        profileModal.style.opacity = '0';
        topBar.classList.remove('blur-sm');
        cinemaContainer.classList.remove('blur-sm');
        setTimeout(() => {
            profileModal.classList.add('hidden');
            if (!localStorage.getItem('syncnema_tutorial_seen')) {
                tutorialTooltip.classList.remove('hidden');
            }
        }, 500);

        if (ws && ws.readyState === WebSocket.OPEN) {
            broadcast({ type: 'profile_update', user: myProfile });
        }
    };


    tutorialBtn.onclick = () => {
        tutorialModal.classList.remove('hidden');
        tutorialTooltip.classList.add('hidden');
        localStorage.setItem('syncnema_tutorial_seen', 'true');
    };

    // Softsub (Embedded Subtitles) Management
    let availableSoftsubs = [];
    let currentSoftsubIndex = -1;
    let mkvParsedTracks = [];
    let activeMkvSession = null;

    function stopActiveMkvSession() {
        if (!activeMkvSession) return;
        const session = activeMkvSession;
        activeMkvSession = null;
        if (session.updateDebounce) {
            clearTimeout(session.updateDebounce);
            session.updateDebounce = null;
        }
        if (session.controller) {
            try { session.controller.abort(); } catch (e) {}
        }
        if (session.detachListeners) {
            try { session.detachListeners(); } catch (e) {}
        }
    }

    function formatVttTimestamp(ms) {
        const totalMs = Math.max(0, Math.round(ms || 0));
        const hrs = Math.floor(totalMs / 3600000).toString().padStart(2, '0');
        const mins = Math.floor((totalMs % 3600000) / 60000).toString().padStart(2, '0');
        const secs = Math.floor((totalMs % 60000) / 1000).toString().padStart(2, '0');
        const millis = (totalMs % 1000).toString().padStart(3, '0');
        return `${hrs}:${mins}:${secs}.${millis}`;
    }

    function sanitizeCueText(text) {
        if (!text) return '';
        return text
            .replace(/\\N/gi, '\n')
            .replace(/\\n/gi, '\n')
            .replace(/\\h/gi, ' ')
            .replace(/\{[^}]+\}/g, '');
    }

    function buildVttFromCues(cues) {
        let vtt = 'WEBVTT\n\n';
        const sorted = [...cues].sort((a, b) => (a.time || 0) - (b.time || 0));
        sorted.forEach((c, idx) => {
            const startMs = Math.max(0, c.time || 0);
            const durMs = (typeof c.duration === 'number' && isFinite(c.duration) && c.duration > 0) ? c.duration : 3000;
            const start = formatVttTimestamp(startMs);
            const end = formatVttTimestamp(startMs + durMs);
            const cleanText = sanitizeCueText(c.text);
            if (!cleanText.trim()) return;
            vtt += `${idx + 1}\n${start} --> ${end}\n${cleanText}\n\n`;
        });
        return vtt;
    }

    function extractMkvSegmentTotalBytes(bytes) {
        if (!bytes || bytes.length < 16) return 0;
        const limit = Math.min(bytes.length - 12, 4096);
        for (let i = 0; i < limit; i++) {
            if (bytes[i] === 0x18 && bytes[i + 1] === 0x53 && bytes[i + 2] === 0x80 && bytes[i + 3] === 0x67) {
                const lead = bytes[i + 4];
                if (!lead) return 0;
                let vlen = 1;
                while (vlen <= 8 && !(lead & (1 << (8 - vlen)))) vlen++;
                if (vlen > 8 || i + 4 + vlen > bytes.length) return 0;
                let val = lead & ((1 << (8 - vlen)) - 1);
                let allOnes = (val === ((1 << (8 - vlen)) - 1));
                for (let j = 1; j < vlen; j++) {
                    const b = bytes[i + 4 + j];
                    if (b !== 0xff) allOnes = false;
                    val = (val * 256) + b;
                }
                if (allOnes || val <= 0) return 0;
                return i + 4 + vlen + val;
            }
        }
        return 0;
    }

    function extractMkvClusterTimeRange(bytes, timecodeScale) {
        const scale = (typeof timecodeScale === 'number' && isFinite(timecodeScale) && timecodeScale > 0) ? timecodeScale : 1;
        let minMs = Infinity;
        let maxMs = -Infinity;
        for (let i = 0; i < bytes.length - 16; i++) {
            if (bytes[i] === 0x1f && bytes[i + 1] === 0x43 && bytes[i + 2] === 0xb6 && bytes[i + 3] === 0x75) {
                const vintLead = bytes[i + 4];
                if (!vintLead) continue;
                let vintLen = 1;
                while (vintLen <= 8 && !(vintLead & (1 << (8 - vintLen)))) vintLen++;
                if (vintLen > 8) continue;
                const tcPos = i + 4 + vintLen;
                if (tcPos + 2 < bytes.length && bytes[tcPos] === 0xe7) {
                    const sizeByte = bytes[tcPos + 1];
                    const valLen = sizeByte & 0x7f;
                    if ((sizeByte & 0x80) && valLen >= 1 && valLen <= 8 && tcPos + 2 + valLen <= bytes.length) {
                        let tc = 0;
                        for (let j = 0; j < valLen; j++) {
                            tc = (tc * 256) + bytes[tcPos + 2 + j];
                        }
                        const ms = tc * scale;
                        if (ms < minMs) minMs = ms;
                        if (ms > maxMs) maxMs = ms;
                    }
                }
            }
        }
        return minMs <= maxMs ? { minMs, maxMs } : null;
    }

    async function parseMkvSubtitles(source) {
        stopActiveMkvSession();
        const SubLib = (typeof window !== 'undefined' && (window.MatroskaSubtitles || window.matroskaSubtitles)) || (typeof MatroskaSubtitles !== 'undefined' ? MatroskaSubtitles : null);
        if (!SubLib || !source) return;
        mkvParsedTracks = [];

        const session = {
            controller: typeof AbortController !== 'undefined' ? new AbortController() : null,
            updateDebounce: null,
            inFlight: false,
            detachListeners: null,
            ensureWindow: null
        };
        activeMkvSession = session;

        try {
            const SubtitleParser = SubLib.SubtitleParser;
            if (!SubtitleParser) return;
            const parser = new SubtitleParser();
            if (typeof parser.setMaxListeners === 'function') {
                parser.setMaxListeners(100);
            }

            parser.once('tracks', (tracks) => {
                if (activeMkvSession !== session) return;
                let foundTracks = 0;
                tracks.forEach(t => {
                    const isFa = t.language === 'fas' || t.language === 'per' || t.language === 'fa';
                    const trackObj = {
                        number: t.number,
                        name: t.name || (isFa ? 'فارسی (داخلی)' : (t.language ? `${t.language} (داخلی)` : `زیرنویس ${t.number}`)),
                        language: t.language || 'und',
                        type: t.type,
                        cues: [],
                        _cueKeys: new Set(),
                        blobUrl: null
                    };
                    mkvParsedTracks.push(trackObj);
                    foundTracks++;
                });
                detectSoftsubs();
                if (foundTracks > 0) {
                    showToast(`🎬 ${foundTracks} زیرنویس داخلی شناسایی شد`, false);
                    if (typeof session.ensureWindow === 'function') {
                        session.ensureWindow(true);
                    }
                }
            });

            function refreshMkvTrack(target) {
                if (activeMkvSession !== session || !target || !target.cues.length) return;
                const vtt = buildVttFromCues(target.cues);
                const newBlobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }));
                activeSubBlobUrls.push(newBlobUrl);
                const prevBlobUrl = target.blobUrl;
                target.blobUrl = newBlobUrl;

                const activeSoftsub = availableSoftsubs[currentSoftsubIndex];
                if (activeSoftsub && activeSoftsub.type === 'mkv' && activeSoftsub.mkvTrack === target) {
                    addSubTrack(newBlobUrl, target.name);
                }
                if (prevBlobUrl && prevBlobUrl !== newBlobUrl) {
                    setTimeout(() => {
                        try { URL.revokeObjectURL(prevBlobUrl); } catch (e) {}
                    }, 5000);
                }
            }

            function handleParsedCue(sub, trackNumber) {
                if (activeMkvSession !== session) return;
                const target = mkvParsedTracks.find(t => t.number === trackNumber);
                if (!target || !sub) return;
                const cueKey = `${Math.round(sub.time || 0)}|${sub.text || ''}`;
                if (target._cueKeys.has(cueKey)) return;
                target._cueKeys.add(cueKey);
                target.cues.push(sub);

                const activeSoftsub = availableSoftsubs[currentSoftsubIndex];
                if (activeSoftsub && activeSoftsub.type === 'mkv' && activeSoftsub.mkvTrack === target) {
                    clearTimeout(session.updateDebounce);
                    session.updateDebounce = setTimeout(() => {
                        refreshMkvTrack(target);
                    }, 300);
                } else {
                    target._needsRebuild = true;
                }
            }

            parser.on('subtitle', handleParsedCue);

            function feedParser(arr, targetParser = parser) {
                if (!arr || !arr.length) return;
                const uint8 = (arr instanceof Uint8Array) ? arr : new Uint8Array(arr);
                uint8._isBuffer = true;
                try {
                    targetParser.write(uint8);
                } catch (err) {
                    console.warn('MKV parser chunk notice:', err);
                }
            }

            if (source instanceof File || source instanceof Blob) {
                const CHUNK_SIZE = 10 * 1024 * 1024;
                if (source.size <= CHUNK_SIZE * 2) {
                    const buffer = await source.arrayBuffer();
                    if (activeMkvSession === session) feedParser(buffer);
                } else {
                    for (let offset = 0; offset < source.size; offset += CHUNK_SIZE) {
                        if (activeMkvSession !== session) break;
                        const sliceBuf = await source.slice(offset, Math.min(source.size, offset + CHUNK_SIZE)).arrayBuffer();
                        if (activeMkvSession !== session) break;
                        feedParser(sliceBuf);
                    }
                }
                return;
            }

            if (typeof source === 'string' && (source.startsWith('http://') || source.startsWith('https://'))) {
                const CHUNK_SIZE = 10 * 1024 * 1024;
                const fetchOpts = (start, end) => {
                    const opts = { headers: { Range: `bytes=${start}-${end}` } };
                    if (session.controller) opts.signal = session.controller.signal;
                    return opts;
                };

                let res = null;
                try {
                    res = await fetch(source, fetchOpts(0, CHUNK_SIZE - 1));
                } catch (corsErr) {
                    if (corsErr?.name === 'AbortError' || activeMkvSession !== session) return;
                    try {
                        res = await fetch(source, session.controller ? { signal: session.controller.signal } : undefined);
                    } catch (corsErr2) {
                        if (corsErr2?.name === 'AbortError' || activeMkvSession !== session) return;
                        console.warn('CORS restriction on video URL:', corsErr2);
                        showToast('ℹ️ زیرنویس داخلی به دلیل عدم ارسال هدر CORS توسط سرور ویدیو خوانده نشد. می‌توانید فایل زیرنویس را جداگانه بارگذاری کنید.', false);
                        return;
                    }
                }

                if (activeMkvSession !== session || !res) return;

                if (res.status === 200) {
                    if (res.body) {
                        const reader = res.body.getReader();
                        while (activeMkvSession === session) {
                            const { done, value } = await reader.read();
                            if (done || !value) break;
                            feedParser(value);
                        }
                        try { reader.cancel(); } catch (e) {}
                    } else {
                        const buffer = await res.arrayBuffer();
                        if (activeMkvSession === session) feedParser(buffer);
                    }
                    return;
                }

                if (res.status !== 206) return;

                const contentRange = res.headers?.get?.('content-range') || '';
                const totalMatch = contentRange.match(/\/(\d+)$/);
                let totalBytes = totalMatch ? parseInt(totalMatch[1], 10) : 0;

                const initBuf = await res.arrayBuffer();
                if (activeMkvSession !== session) return;
                const initBytes = new Uint8Array(initBuf);
                feedParser(initBytes);

                if (!totalBytes) {
                    totalBytes = extractMkvSegmentTotalBytes(initBytes);
                }

                const initTimeRange = extractMkvClusterTimeRange(initBytes, parser.timecodeScale);

                if (!SubLib.SubtitleStream) {
                    return;
                }
                if (totalBytes && initBytes.length >= totalBytes) {
                    return;
                }

                const coveredRanges = [];
                const fetchedWindows = [];

                function recordRange(start, end) {
                    coveredRanges.push([start, end]);
                    coveredRanges.sort((a, b) => a[0] - b[0]);
                    for (let i = 1; i < coveredRanges.length; ) {
                        if (coveredRanges[i][0] <= coveredRanges[i - 1][1]) {
                            coveredRanges[i - 1][1] = Math.max(coveredRanges[i - 1][1], coveredRanges[i][1]);
                            coveredRanges.splice(i, 1);
                        } else {
                            i++;
                        }
                    }
                }

                function findUncoveredByte(start, end) {
                    let pos = Math.max(0, start);
                    for (const [s, e] of coveredRanges) {
                        if (e <= pos) continue;
                        if (s > pos) return pos < end ? pos : null;
                        pos = Math.max(pos, e);
                        if (pos >= end) return null;
                    }
                    return pos < end ? pos : null;
                }

                function findWindowCoveringByte(bytePos) {
                    return fetchedWindows.find(w => bytePos >= w.startByte && bytePos < w.endByte) || null;
                }

                recordRange(0, initBytes.length);
                if (initTimeRange) {
                    fetchedWindows.push({
                        startByte: 0,
                        endByte: initBytes.length,
                        minMs: initTimeRange.minMs,
                        maxMs: initTimeRange.maxMs
                    });
                }

                async function fetchAndParseChunk(startByte) {
                    if (activeMkvSession !== session || session.inFlight) return;
                    if (totalBytes && startByte >= totalBytes) return;
                    const clampedStart = totalBytes ? Math.max(0, Math.min(startByte, totalBytes - 1)) : Math.max(0, startByte);
                    const targetEnd = totalBytes ? Math.min(totalBytes, clampedStart + CHUNK_SIZE) : (clampedStart + CHUNK_SIZE);
                    const uncovered = findUncoveredByte(clampedStart, targetEnd);
                    if (uncovered === null) return;

                    const reqStart = uncovered;
                    const reqEnd = totalBytes ? Math.min(totalBytes - 1, reqStart + CHUNK_SIZE - 1) : (reqStart + CHUNK_SIZE - 1);
                    session.inFlight = true;
                    try {
                        const chunkRes = await fetch(source, fetchOpts(reqStart, reqEnd));
                        if (activeMkvSession !== session) return;
                        if (chunkRes.status === 416) {
                            totalBytes = reqStart;
                            return;
                        }
                        if (!chunkRes.ok && chunkRes.status !== 206) return;
                        const chunkBuf = await chunkRes.arrayBuffer();
                        if (activeMkvSession !== session) return;
                        const chunkBytes = new Uint8Array(chunkBuf);
                        if (!chunkBytes.length) return;

                        const actualEnd = reqStart + chunkBytes.length;
                        recordRange(reqStart, actualEnd);
                        const tRange = extractMkvClusterTimeRange(chunkBytes, parser.timecodeScale);
                        if (tRange) {
                            fetchedWindows.push({
                                startByte: reqStart,
                                endByte: actualEnd,
                                minMs: tRange.minMs,
                                maxMs: tRange.maxMs
                            });
                        }

                        const stream = new SubLib.SubtitleStream(parser);
                        stream.on('subtitle', handleParsedCue);
                        feedParser(chunkBytes, stream);
                        try { stream.end(); } catch (e) {}
                    } catch (err) {
                        if (err?.name !== 'AbortError') {
                            console.warn('MKV range chunk fetch notice:', err);
                        }
                    } finally {
                        session.inFlight = false;
                    }
                }

                let lastCheckAt = 0;
                async function ensureWindowForPlayback(force = false, hopCount = 0) {
                    if (activeMkvSession !== session || session.inFlight || mkvParsedTracks.length === 0) return;
                    const now = Date.now();
                    if (!force && now - lastCheckAt < 1500) return;
                    lastCheckAt = now;

                    const vid = (artInstance && artInstance.video) || videoPlayer;
                    if (!vid) return;
                    const curSec = vid.currentTime || 0;
                    const durSec = vid.duration;
                    if (!totalBytes && initTimeRange && initTimeRange.maxMs > 0 && durSec && isFinite(durSec) && durSec > 0) {
                        totalBytes = Math.floor((initBytes.length / initTimeRange.maxMs) * durSec * 1000);
                    }
                    if (!totalBytes || initBytes.length >= totalBytes) return;
                    if (!durSec || !isFinite(durSec) || durSec <= 0) {
                        if (initBytes.length < totalBytes) {
                            await fetchAndParseChunk(initBytes.length);
                        }
                        return;
                    }

                    const curMs = Math.max(0, curSec * 1000);
                    const matchingWin = fetchedWindows.find(w => curMs >= w.minMs - 2000 && curMs <= w.maxMs + 2000);
                    if (matchingWin) {
                        if (matchingWin.maxMs - curMs < 60000 && matchingWin.endByte < totalBytes) {
                            await fetchAndParseChunk(matchingWin.endByte);
                        }
                        return;
                    }

                    const estByte = Math.floor((curSec / durSec) * totalBytes);
                    const desiredStart = Math.max(initBytes.length, estByte - 3 * 1024 * 1024);
                    const uncovered = findUncoveredByte(desiredStart, Math.min(totalBytes, desiredStart + CHUNK_SIZE));
                    if (uncovered !== null) {
                        await fetchAndParseChunk(uncovered);
                        if (hopCount < 3 && !fetchedWindows.some(w => curMs >= w.minMs - 2000 && curMs <= w.maxMs + 2000)) {
                            await ensureWindowForPlayback(true, hopCount + 1);
                        }
                        return;
                    }

                    const byteWin = findWindowCoveringByte(estByte);
                    if (byteWin) {
                        if (curMs > byteWin.maxMs && byteWin.endByte < totalBytes) {
                            await fetchAndParseChunk(byteWin.endByte);
                            if (hopCount < 3 && !fetchedWindows.some(w => curMs >= w.minMs - 2000 && curMs <= w.maxMs + 2000)) {
                                await ensureWindowForPlayback(true, hopCount + 1);
                            }
                        } else if (curMs < byteWin.minMs && byteWin.startByte > initBytes.length) {
                            await fetchAndParseChunk(Math.max(initBytes.length, byteWin.startByte - CHUNK_SIZE));
                            if (hopCount < 3 && !fetchedWindows.some(w => curMs >= w.minMs - 2000 && curMs <= w.maxMs + 2000)) {
                                await ensureWindowForPlayback(true, hopCount + 1);
                            }
                        }
                    }
                }
                session.ensureWindow = ensureWindowForPlayback;

                const attachVideoListeners = () => {
                    const vid = (artInstance && artInstance.video) || videoPlayer;
                    if (!vid) return;
                    const onTimeUpdate = () => { ensureWindowForPlayback(false); };
                    const onSeeked = () => { ensureWindowForPlayback(true); };
                    const onLoadedMeta = () => { ensureWindowForPlayback(true); };
                    vid.addEventListener('timeupdate', onTimeUpdate);
                    vid.addEventListener('seeked', onSeeked);
                    vid.addEventListener('loadedmetadata', onLoadedMeta);
                    session.detachListeners = () => {
                        vid.removeEventListener('timeupdate', onTimeUpdate);
                        vid.removeEventListener('seeked', onSeeked);
                        vid.removeEventListener('loadedmetadata', onLoadedMeta);
                    };
                };
                attachVideoListeners();
                ensureWindowForPlayback(true);
            }
        } catch (e) {
            if (e?.name !== 'AbortError') {
                console.warn('MKV subtitle extraction notice:', e);
            }
        }
    }

    function detectSoftsubs() {
        const prevSelected = availableSoftsubs[currentSoftsubIndex];
        const prevMkvTrackNumber = (prevSelected && prevSelected.type === 'mkv' && prevSelected.mkvTrack) ? prevSelected.mkvTrack.number : null;

        availableSoftsubs = [];
        const video = (artInstance && artInstance.video) || videoPlayer;
        if (!video) return;

        // 1. Scan MKV demuxed tracks
        if (mkvParsedTracks && mkvParsedTracks.length > 0) {
            mkvParsedTracks.forEach((mt, idx) => {
                availableSoftsubs.push({
                    type: 'mkv',
                    index: idx,
                    mkvTrack: mt,
                    label: mt.name,
                    lang: mt.language
                });
            });
        }

        // 2. Scan HLS subtitle tracks if using Hls.js
        if (artInstance && artInstance.hls && Array.isArray(artInstance.hls.subtitleTracks) && artInstance.hls.subtitleTracks.length > 0) {
            artInstance.hls.subtitleTracks.forEach((st, idx) => {
                const label = st.name || st.lang || `زیرنویس HLS ${idx + 1}`;
                availableSoftsubs.push({
                    type: 'hls',
                    index: idx,
                    label: label,
                    lang: st.lang || ''
                });
            });
            currentSoftsubIndex = artInstance.hls.subtitleTrack;
        }

        // 3. Scan native HTML5 video textTracks (embedded softsubs in MP4/WebM/MKV)
        const generatedTrackEls = Array.from(video.querySelectorAll('track[data-syncnema-generated="1"]'));
        if (video.textTracks && video.textTracks.length > 0) {
            Array.from(video.textTracks).forEach((tt, idx) => {
                if (tt.label === 'Link Sub' || tt.label === 'Custom Sub' || tt.label === 'Artplayer') return;
                if (generatedTrackEls.some(el => el.track === tt)) return;
                const label = tt.label || tt.language || `زیرنویس ${availableSoftsubs.length + 1}`;
                availableSoftsubs.push({
                    type: 'native',
                    index: idx,
                    track: tt,
                    label: label,
                    lang: tt.language || ''
                });
                if (tt.mode === 'showing' && prevMkvTrackNumber === null) {
                    currentSoftsubIndex = availableSoftsubs.length - 1;
                }
            });
        }

        if (prevMkvTrackNumber !== null) {
            const restoredIdx = availableSoftsubs.findIndex(s => s.type === 'mkv' && s.mkvTrack && s.mkvTrack.number === prevMkvTrackNumber);
            if (restoredIdx !== -1) {
                currentSoftsubIndex = restoredIdx;
            }
        }

        updateSoftsubUI();
        updateArtplayerSoftsubSetting();
    }

    function selectSoftsubTrack(idx) {
        const video = (artInstance && artInstance.video) || videoPlayer;
        currentSoftsubIndex = idx;

        if (idx === -1) {
            if (artInstance && artInstance.hls) {
                artInstance.hls.subtitleTrack = -1;
            }
            if (artInstance && artInstance.subtitle) {
                artInstance.subtitle.show = false;
            }
            if (video && video.textTracks) {
                Array.from(video.textTracks).forEach(t => {
                    if (t.label !== 'Link Sub' && t.label !== 'Custom Sub') {
                        t.mode = 'disabled';
                    }
                });
            }
            showToast('🔇 زیرنویس خاموش شد', true);
        } else {
            const item = availableSoftsubs[idx];
            if (!item) return;

            if (item.type === 'mkv' && item.mkvTrack) {
                const mt = item.mkvTrack;
                if (mt.cues && mt.cues.length > 0) {
                    if (!mt.blobUrl || mt._needsRebuild) {
                        const prevUrl = mt.blobUrl;
                        const vtt = buildVttFromCues(mt.cues);
                        mt.blobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }));
                        mt._needsRebuild = false;
                        activeSubBlobUrls.push(mt.blobUrl);
                        if (prevUrl && prevUrl !== mt.blobUrl) {
                            setTimeout(() => { try { URL.revokeObjectURL(prevUrl); } catch (e) {} }, 5000);
                        }
                    }
                    addSubTrack(mt.blobUrl, mt.name);
                } else {
                    showToast(`⏳ در حال استخراج ترک ${mt.name}...`, false);
                }
            } else if (item.type === 'hls' && artInstance && artInstance.hls) {
                artInstance.hls.subtitleTrack = item.index;
            } else if (item.type === 'native' && item.track) {
                Array.from(video.textTracks).forEach(t => {
                    if (t === item.track) {
                        t.mode = 'showing';
                    } else if (t.label !== 'Link Sub' && t.label !== 'Custom Sub') {
                        t.mode = 'disabled';
                    }
                });
            }
            showToast(`💬 زیرنویس: ${item.label}`, true);
        }

        updateSoftsubUI();
        updateArtplayerSoftsubSetting();
    }

    function updateSoftsubUI() {
        const section = $('softsub-section');
        const list = $('softsub-list');
        const countBadge = $('softsub-count-badge');
        if (!section || !list) return;

        if (availableSoftsubs.length === 0) {
            section.classList.add('hidden');
            return;
        }

        section.classList.remove('hidden');
        if (countBadge) {
            countBadge.textContent = `${availableSoftsubs.length} زیرنویس`;
        }

        list.innerHTML = '';
        // "Off" button
        const offBtn = document.createElement('button');
        offBtn.type = 'button';
        offBtn.className = `px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
            currentSoftsubIndex === -1 
                ? 'bg-cyan-500/30 text-cyan-200 border border-cyan-400/40 shadow-sm' 
                : 'glass-btn text-slate-300 hover:text-white'
        }`;
        offBtn.textContent = 'خاموش';
        offBtn.onclick = () => selectSoftsubTrack(-1);
        list.appendChild(offBtn);

        // Track buttons
        availableSoftsubs.forEach((sub, idx) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                currentSoftsubIndex === idx 
                    ? 'bg-cyan-500/30 text-cyan-200 border border-cyan-400/40 shadow-sm' 
                    : 'glass-btn text-slate-300 hover:text-white'
            }`;
            btn.textContent = sub.label;
            btn.onclick = () => selectSoftsubTrack(idx);
            list.appendChild(btn);
        });
    }

    function updateArtplayerSoftsubSetting() {
        if (!artInstance || !artInstance.setting) return;
        
        if (availableSoftsubs.length === 0) {
            try {
                if (artInstance.setting.find('subtitle-tracks')) {
                    artInstance.setting.delete('subtitle-tracks');
                }
            } catch (e) {}
            return;
        }

        const selectorItems = [
            {
                default: currentSoftsubIndex === -1,
                html: 'خاموش',
                value: -1
            }
        ];

        availableSoftsubs.forEach((sub, idx) => {
            selectorItems.push({
                default: currentSoftsubIndex === idx,
                html: sub.label,
                value: idx
            });
        });

        const activeLabel = currentSoftsubIndex >= 0 && availableSoftsubs[currentSoftsubIndex] 
            ? availableSoftsubs[currentSoftsubIndex].label 
            : 'خاموش';

        const settingConfig = {
            name: 'subtitle-tracks',
            width: 200,
            html: 'زیرنویس (Softsub)',
            tooltip: activeLabel,
            selector: selectorItems,
            onSelect: function (selected) {
                selectSoftsubTrack(selected.value);
                return selected.html;
            }
        };

        try {
            if (artInstance.setting.find('subtitle-tracks')) {
                artInstance.setting.update(settingConfig);
            } else {
                artInstance.setting.add(settingConfig);
            }
        } catch (e) {
            console.warn('Artplayer softsub setting error:', e);
        }
    }

    // Subtitle Offset Adjustment
    function adjustSubOffset(delta) {
        if (delta === 0) {
            applyCueShift(-subOffset);
            subOffset = 0;
            if (artInstance) artInstance.subtitleOffset = 0;
        } else {
            subOffset += delta;
            applyCueShift(delta);
            if (artInstance) artInstance.subtitleOffset = subOffset;
        }
        if (subOffsetDisplay) {
            const sign = subOffset > 0 ? '+' : '';
            subOffsetDisplay.textContent = `${sign}${subOffset.toFixed(1)}s`;
        }
        showToast(`⏱️ تاخیر زیرنویس: ${subOffset > 0 ? '+' : ''}${subOffset.toFixed(1)} ثانیه`, true);
    }

    function applyCueShift(delta) {
        const track = videoPlayer.textTracks && videoPlayer.textTracks[0];
        if (!track || !track.cues) return;
        for (let i = 0; i < track.cues.length; i++) {
            const cue = track.cues[i];
            cue.startTime = Math.max(0, cue.startTime + delta);
            cue.endTime = Math.max(0, cue.endTime + delta);
        }
    }

    $('sub-offset-minus')?.addEventListener('click', () => adjustSubOffset(-0.5));
    $('sub-offset-plus')?.addEventListener('click', () => adjustSubOffset(0.5));
    $('sub-offset-reset')?.addEventListener('click', () => adjustSubOffset(0));

    // Share Room Invite Link
    shareRoomBtn?.addEventListener('click', () => {
        const shareUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(currentRoomId)}`;
        if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
            navigator.share({ title: 'Syncnema', text: 'به اتاق تماشای من بپیوند', url: shareUrl }).catch((err) => {
                if (err && err.name === 'AbortError') return;
                navigator.clipboard?.writeText(shareUrl).then(() => showToast('لینک دعوت به اتاق کپی شد!', true)).catch(() => prompt('لینک اتاق را کپی کنید:', shareUrl));
            });
            return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(shareUrl).then(() => {
                showToast('لینک دعوت به اتاق کپی شد!', true);
            }).catch(() => {
                prompt('لینک اتاق را کپی کنید:', shareUrl);
            });
        } else {
            prompt('لینک اتاق را کپی کنید:', shareUrl);
        }
    });

    if (editIdBtn) {
        editIdBtn.onclick = () => {
            const newId = prompt('شناسه یکتای خود را وارد کنید:', myId);
            if (newId && newId.trim() !== "" && newId !== myId) {
                localStorage.setItem('syncnema_fixed_id', newId.trim());
                window.location.reload();
            }
        };
    }

    // Top Bar Island 3 Triggers & Admin Modal
    const adminModal = $('admin-modal');
    const adminPanelTrigger = $('admin-panel-trigger');
    const closeAdminModal = $('close-admin-modal');
    const userProfileBtn = $('user-profile-btn');
    const spectatorsTriggerBtn = $('spectators-trigger-btn');

    userProfileBtn?.addEventListener('click', () => {
        openProfileModal();
    });

    spectatorsTriggerBtn?.addEventListener('click', () => {
        toggleSidebar(true);
        if (typeof switchChatDrawerTab === 'function') {
            switchChatDrawerTab('spectators');
        }
    });

    adminPanelTrigger?.addEventListener('click', () => {
        if (!isHost) {
            showToast('⚠️ فقط میزبان اتاق به این پنل دسترسی دارد', false);
            return;
        }
        updateAdminModalUI();
        adminModal?.classList.remove('hidden');
    });

    closeAdminModal?.addEventListener('click', () => {
        adminModal?.classList.add('hidden');
    });

    // Admin Control Actions
    const modeCinemaBtn = $('admin-mode-cinema');
    const modeOpenBtn = $('admin-mode-open');

    function updateAdminModalUI() {
        if (currentRoomState.mode === 'open') {
            modeOpenBtn?.classList.add('border-amber-400', 'bg-amber-500/20', 'text-amber-200');
            modeOpenBtn?.classList.remove('border-transparent', 'text-slate-300');
            modeCinemaBtn?.classList.remove('border-amber-400', 'bg-amber-500/20', 'text-amber-200');
            modeCinemaBtn?.classList.add('border-transparent', 'text-slate-300');
        } else {
            modeCinemaBtn?.classList.add('border-amber-400', 'bg-amber-500/20', 'text-amber-200');
            modeCinemaBtn?.classList.remove('border-transparent', 'text-slate-300');
            modeOpenBtn?.classList.remove('border-amber-400', 'bg-amber-500/20', 'text-amber-200');
            modeOpenBtn?.classList.add('border-transparent', 'text-slate-300');
        }

        const lockBtn = $('admin-lock-toggle-btn');
        if (lockBtn) {
            if (currentRoomState.isLocked) {
                lockBtn.innerHTML = '<span>🔒 قفل است</span>';
                lockBtn.className = 'glass-btn px-4 py-2 rounded-xl text-xs font-bold border border-red-500/50 bg-red-500/20 text-red-200';
            } else {
                lockBtn.innerHTML = '<span>🔓 باز است</span>';
                lockBtn.className = 'glass-btn px-4 py-2 rounded-xl text-xs font-bold border border-white/20 text-slate-300';
            }
        }
    }

    modeCinemaBtn?.addEventListener('click', () => {
        if (!isHost) return;
        currentRoomState.mode = 'cinema';
        broadcast({ type: 'admin_action', action: 'mode_change', mode: 'cinema' });
        updateAdminModalUI();
        showToast('🎬 حالت سینما فعال شد (فقط شما کنترل می‌کنید)', true);
    });

    modeOpenBtn?.addEventListener('click', () => {
        if (!isHost) return;
        currentRoomState.mode = 'open';
        broadcast({ type: 'admin_action', action: 'mode_change', mode: 'open' });
        updateAdminModalUI();
        showToast('🔓 حالت آزاد فعال شد (همه دسترسی دارند)', true);
    });

    $('admin-force-sync-btn')?.addEventListener('click', () => {
        if (!isHost) return;
        const clock = {
            time: getPlayerCurrentTime(),
            playing: getPlayerIsPlaying(),
            rate: getPlayerPlaybackRate(),
            timestamp: Date.now(),
            seq: nextClockSeq()
        };
        lastClockSentAt = Date.now();
        currentRoomState.liveClock = clock;
        broadcast({ type: 'force_sync', clock });
        showToast('🔴 هماهنگ‌سازی اجباری برای همه ارسال شد', true);
    });

    $('admin-lock-toggle-btn')?.addEventListener('click', () => {
        if (!isHost) return;
        const newLocked = !currentRoomState.isLocked;
        currentRoomState.isLocked = newLocked;
        broadcast({ type: 'admin_action', action: 'lock_change', locked: newLocked });
        updateAdminModalUI();
        showToast(newLocked ? '🔒 اتاق قفل شد' : '🔓 قفل اتاق برداشته شد', true);
    });

    // Mobile M3 Bottom Bar & Top Chip Event Handlers
    $('m3-media-btn')?.addEventListener('click', () => {
        $('video-modal')?.classList.remove('hidden');
    });
    $('m3-spectators-btn')?.addEventListener('click', (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        toggleSidebar(true);
        if (typeof switchChatDrawerTab === 'function') {
            switchChatDrawerTab('spectators');
        }
    });
    $('m3-chat-fab')?.addEventListener('click', (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        toggleSidebar(!isSidebarOpen);
    });
    $('m3-admin-btn')?.addEventListener('click', () => {
        if (!isHost) {
            showToast('⚠️ فقط میزبان اتاق به این پنل دسترسی دارد', false);
            return;
        }
        updateAdminModalUI();
        adminModal?.classList.remove('hidden');
    });
    $('m3-fs-btn')?.addEventListener('click', () => {
        customFsBtn?.click();
    });
    $('m3-share-btn')?.addEventListener('click', () => {
        shareRoomBtn?.click();
    });
    $('m3-profile-trigger')?.addEventListener('click', () => {
        openProfileModal();
    });

    // Mobile M3 Dock Event Handlers
    $('m3-dock-video')?.addEventListener('click', () => {
        $('video-modal')?.classList.remove('hidden');
    });
    $('m3-dock-sub')?.addEventListener('click', () => {
        $('sub-modal')?.classList.remove('hidden');
    });
    $('m3-dock-spectators')?.addEventListener('click', (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        toggleSidebar(true);
        if (typeof switchChatDrawerTab === 'function') {
            switchChatDrawerTab('spectators');
        }
    });
    $('m3-dock-admin')?.addEventListener('click', () => {
        if (!isHost) {
            showToast('⚠️ فقط میزبان اتاق به این پنل دسترسی دارد', false);
            return;
        }
        updateAdminModalUI();
        $('admin-modal')?.classList.remove('hidden');
    });
    $('m3-dock-fs')?.addEventListener('click', () => {
        customFsBtn?.click();
    });

    // Auto-reveal controls on interaction in landscape mode
    let controlsTimer = null;
    function revealControlsTemporarily() {
        document.body.classList.add('show-controls');
        if (controlsTimer) clearTimeout(controlsTimer);
        controlsTimer = setTimeout(() => {
            document.body.classList.remove('show-controls');
        }, 3500);
    }
    window.addEventListener('touchstart', revealControlsTemporarily, { passive: true });
    window.addEventListener('mousemove', revealControlsTemporarily, { passive: true });

    window.addEventListener('beforeunload', () => {
        if (roomPeers.size > 0 || partnerId) {
            broadcast({ type: 'disconnect' });
        }
    });

    let fadeRestoreTimer = null;

    function applyTopFade() {
        clearTimeout(fadeRestoreTimer);
        sidebar.classList.remove('scrolled-history');
    }

    function removeTopFade() {
        clearTimeout(fadeRestoreTimer);
        sidebar.classList.add('scrolled-history');
    }

    function toggleSidebar(open) {
        isSidebarOpen = open;
        try { localStorage.setItem('syncnema_pref_chat_open', open ? '1' : '0'); } catch (e) { /* storage unavailable */ }
        if (typeof syncChatSidebarStacking === 'function') {
            syncChatSidebarStacking();
        }
        if (open) {
            applyTopFade();
            sidebar.classList.remove('sidebar-closed');
            unreadCount = 0; unreadBadge.classList.add('hidden');
            const m3Unread = $('m3-unread-badge');
            if (m3Unread) m3Unread.classList.add('hidden');
            const artUnread = $('art-unread-badge');
            if (artUnread) artUnread.style.display = 'none';
            setTimeout(() => {
                chatMsgs.scrollTop = chatMsgs.scrollHeight;
            }, 100);
        } else {
            sidebar.classList.add('sidebar-closed');
        }
    }
    toggleBtn.onclick = (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        toggleSidebar(!isSidebarOpen);
    };
    closeSidebarBtn.onclick = (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        toggleSidebar(false);
    };
    // Restore chat open state on desktop only (on phones it would cover the player)
    try {
        if (localStorage.getItem('syncnema_pref_chat_open') === '1' && window.matchMedia('(min-width: 768px)').matches) toggleSidebar(true);
    } catch (e) { /* storage unavailable */ }

    // Smart scroll listener: reveals full history when scrolled up, restores top fade after scrolling back to bottom
    chatMsgs.addEventListener('scroll', () => {
        if (chatMsgs.scrollHeight <= chatMsgs.clientHeight + 20) {
            return;
        }

        const distanceFromBottom = chatMsgs.scrollHeight - chatMsgs.scrollTop - chatMsgs.clientHeight;
        const isNearBottom = distanceFromBottom < 35;

        if (!isNearBottom) {
            // User scrolled up into history: immediately reveal top
            removeTopFade();
        } else {
            // User scrolled back to bottom: restore fade after 2.5s
            clearTimeout(fadeRestoreTimer);
            fadeRestoreTimer = setTimeout(() => {
                const stillNearBottom = (chatMsgs.scrollHeight - chatMsgs.scrollTop - chatMsgs.clientHeight) < 35;
                if (stillNearBottom) {
                    applyTopFade();
                }
            }, 2500);
        }
    });

    function updateSyncUI(auto) {
        isAutoSync = auto;
        if (!syncToggleBtn) return;
        if (isAutoSync) {
            syncToggleBtn.innerHTML = `<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>`;
            syncToggleBtn.title = 'سینک خودکار روشن (کلیک برای تغییر)';
            syncToggleBtn.classList.remove('opacity-60');
            syncToggleBtn.classList.add('glass-btn-green');
        } else {
            syncToggleBtn.innerHTML = `<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.84 12.25l1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M5.16 11.75l-1.72 1.71a5 5 0 0 0 7.07 7.07l1.72-1.71"></path><line x1="2" y1="2" x2="22" y2="22"></line></svg>`;
            syncToggleBtn.title = 'سینک آزاد / دستی (کلیک برای تغییر)';
            syncToggleBtn.classList.remove('glass-btn-green');
            syncToggleBtn.classList.add('opacity-60');
        }
    }
    updateSyncUI(true);

    if (syncToggleBtn) {
        syncToggleBtn.onclick = () => {
            const newState = !isAutoSync;
            updateSyncUI(newState);
            showToast(newState ? 'همگام‌سازی خودکار فعال شد' : 'حالت آزاد فعال شد', false);
            if (partnerId) {
                sendSync();
                broadcast({ type: 'toggle_sync_mode', auto: newState });
            }
        };
    }

    async function enterCinemaFullscreen() {
        if (!document.fullscreenElement && !document.webkitFullscreenElement) {
            try {
                if (cinemaContainer.requestFullscreen) {
                    await cinemaContainer.requestFullscreen();
                } else if (cinemaContainer.webkitRequestFullscreen) {
                    await cinemaContainer.webkitRequestFullscreen();
                } else if (videoPlayer.webkitEnterFullscreen) {
                    videoPlayer.webkitEnterFullscreen();
                }
            } catch (err) {}
        }
        if (screen.orientation && screen.orientation.lock) {
            screen.orientation.lock('landscape').catch(() => {});
        }
        document.body.classList.add('is-fullscreen-cinema');
    }

    async function exitCinemaFullscreen() {
        if (document.fullscreenElement || document.webkitFullscreenElement) {
            try {
                if (document.exitFullscreen) {
                    await document.exitFullscreen();
                } else if (document.webkitExitFullscreen) {
                    await document.webkitExitFullscreen();
                }
            } catch (err) {}
        }
        if (screen.orientation && screen.orientation.unlock) {
            screen.orientation.unlock();
        }
        if (screen.orientation && screen.orientation.lock) {
            screen.orientation.lock('portrait').catch(() => {});
        }
        document.body.classList.remove('is-fullscreen-cinema');
    }

    customFsBtn.onclick = () => {
        const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
        if (!isFs) {
            enterCinemaFullscreen();
        } else {
            exitCinemaFullscreen();
        }
    };

    const updateFullscreenState = () => {
        const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
        cinemaContainer.classList.toggle('is-fullscreen', isFs);
        document.body.classList.toggle('is-fullscreen-cinema', isFs);
        if (isFs) {
            if (screen.orientation && screen.orientation.lock) {
                screen.orientation.lock('landscape').catch(() => {});
            }
            customFsBtn.innerHTML = `<svg class="w-5 h-5 text-slate-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"></polyline><polyline points="20 10 14 10 14 4"></polyline><line x1="14" y1="10" x2="21" y2="3"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>`;
            customFsBtn.title = 'خروج از تمام صفحه';
        } else {
            if (screen.orientation && screen.orientation.unlock) {
                screen.orientation.unlock();
            }
            if (screen.orientation && screen.orientation.lock) {
                screen.orientation.lock('portrait').catch(() => {});
            }
            customFsBtn.innerHTML = `<svg class="w-5 h-5 text-slate-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>`;
            customFsBtn.title = 'تمام صفحه';
        }
        const artFsBtn = document.querySelector('.art-custom-fs-btn');
        if (artFsBtn) {
            artFsBtn.title = isFs ? 'خروج از تمام صفحه' : 'تمام صفحه';
            artFsBtn.innerHTML = isFs 
                ? `<svg class="art-fs-icon w-5 h-5" style="width:20px;height:20px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"></polyline><polyline points="20 10 14 10 14 4"></polyline><line x1="14" y1="10" x2="21" y2="3"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>`
                : `<svg class="art-fs-icon w-5 h-5" style="width:20px;height:20px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>`;
        }
    };

    function syncChatSidebarStacking() {
        const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        const artApp = document.querySelector('.artplayer-app') || (artInstance && artInstance.template && artInstance.template.$player);
        const isArtWebFs = !!(artApp && artApp.classList.contains('art-fullscreen-web'));

        const targetContainer = fsEl || (isArtWebFs ? artApp : cinemaContainer);
        if (targetContainer && !targetContainer.contains(sidebar)) {
            targetContainer.appendChild(sidebar);
        } else if (!fsEl && !isArtWebFs && sidebar.parentElement !== cinemaContainer) {
            cinemaContainer.appendChild(sidebar);
        }
    }
    ['fullscreenchange', 'webkitfullscreenchange'].forEach(evt => {
        document.addEventListener(evt, () => {
            updateFullscreenState();
            syncChatSidebarStacking();
        });
    });

    window.addEventListener('orientationchange', () => {
        if (window.orientation === 90 || window.orientation === -90) {
            document.body.classList.add('is-fullscreen-cinema');
        } else {
            if (!document.fullscreenElement && !document.webkitFullscreenElement) {
                document.body.classList.remove('is-fullscreen-cinema');
            }
        }
    });

    // SECURITY & CINEJOY GLASS: Render toasts with SVG badges
    function showToast(text, isMe) {
        if (isMe && !text.startsWith('📋') && !text.startsWith('✅') && !text.startsWith('⏱️') && !text.startsWith('🔇') && !text.startsWith('🔊')) return;
        
        let iconHtml = `<svg class="w-4 h-4 text-cyan-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`;
        let cleanText = text;
        let borderClass = 'border-cyan-500/40';

        if (text.includes('✅')) {
            iconHtml = `<svg class="w-4 h-4 text-green-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"></path></svg>`;
            cleanText = text.replace(/✅/g, '').trim();
            borderClass = 'border-green-500/40';
        } else if (text.includes('⚠️')) {
            iconHtml = `<svg class="w-4 h-4 text-amber-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`;
            cleanText = text.replace(/⚠️/g, '').trim();
            borderClass = 'border-amber-500/40';
        } else if (text.includes('❌')) {
            iconHtml = `<svg class="w-4 h-4 text-red-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>`;
            cleanText = text.replace(/❌/g, '').trim();
            borderClass = 'border-red-500/40';
        } else if (text.includes('📋')) {
            iconHtml = `<svg class="w-4 h-4 text-cyan-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg>`;
            cleanText = text.replace(/📋/g, '').trim();
            borderClass = 'border-cyan-500/40';
        } else if (text.includes('⏱️')) {
            iconHtml = `<svg class="w-4 h-4 text-yellow-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`;
            cleanText = text.replace(/⏱️/g, '').trim();
            borderClass = 'border-yellow-500/40';
        } else if (text.includes('🎬')) {
            iconHtml = `<svg class="w-4 h-4 text-cyan-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect></svg>`;
            cleanText = text.replace(/🎬/g, '').trim();
            borderClass = 'border-cyan-500/40';
        } else if (text.includes('📝')) {
            iconHtml = `<svg class="w-4 h-4 text-yellow-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"></rect><path d="M7 15h4M15 15h2M7 11h2M13 11h4"></path></svg>`;
            cleanText = text.replace(/📝/g, '').trim();
            borderClass = 'border-yellow-500/40';
        } else if (text.includes('🔊') || text.includes('🔇')) {
            const isMuted = text.includes('🔇');
            iconHtml = isMuted
                ? `<svg class="w-4 h-4 text-slate-300 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`
                : `<svg class="w-4 h-4 text-cyan-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>`;
            cleanText = text.replace(/[🔊🔇]/g, '').trim();
            borderClass = 'border-cyan-500/40';
        }

        const toast = document.createElement('div');
        toast.className = `toast-msg glass-island ${borderClass} text-slate-200 px-3.5 py-2 rounded-xl text-xs max-w-[280px] break-words shadow-2xl pointer-events-auto flex items-center gap-2 backdrop-blur-xl`;
        
        const textSpan = document.createElement('span');
        textSpan.textContent = cleanText;

        toast.innerHTML = iconHtml;
        toast.appendChild(textSpan);
        toastContainer.appendChild(toast);
        toast.onclick = () => toggleSidebar(true);
        setTimeout(() => { toast.style.opacity = '0'; toast.style.transition = 'opacity 0.5s'; setTimeout(() => toast.remove(), 500); }, 4000);
    }

    function setPlaybackStatus(text) {
        playbackBadge.textContent = text;
        playbackBadge.classList.remove('hidden');
        clearTimeout(playbackBadge.timeout);
        playbackBadge.timeout = setTimeout(() => {
            playbackBadge.classList.add('hidden');
        }, 3000);
    }

    reactionToggle.onclick = (e) => {
        e.stopPropagation();
        if (reactionDrawer.classList.contains('hidden')) {
            reactionDrawer.classList.remove('hidden');
            resetReactionTimer();
        } else {
            reactionDrawer.classList.add('hidden');
            clearTimeout(reactionTimeout);
        }
    };

    function resetReactionTimer() {
        clearTimeout(reactionTimeout);
        reactionTimeout = setTimeout(() => {
            reactionDrawer.classList.add('hidden');
        }, 3000);
    }

    function createReactionThrottler(minIntervalMs = 400) {
        let lastTime = 0;
        return function canSend() {
            const now = Date.now();
            if (now - lastTime >= minIntervalMs) {
                lastTime = now;
                return true;
            }
            return false;
        };
    }
    const canSendReaction = createReactionThrottler(400);

    document.querySelectorAll('.reaction-btn, .m3-quick-emoji').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            if (!canSendReaction()) return;
            const emoji = btn.dataset.emoji;
            const user = myProfile || { id: myId, name: 'شما', avatar: '🍿', color: '#38bdf8' };
            spawnReaction(emoji, user);
            if (ws && ws.readyState === WebSocket.OPEN) {
                broadcast({ type: 'reaction', emoji: emoji, user: user });
            }
            resetReactionTimer();
        };
    });

    document.addEventListener('click', (e) => {
        if (!reactionDrawer.contains(e.target) && e.target !== reactionToggle) {
            reactionDrawer.classList.add('hidden');
        }
    });

    function spawnReaction(emoji, user = null) {
        if (!reactionArea) return;
        const el = document.createElement('div');
        el.className = 'reaction-pill-anim pointer-events-none select-none';

        const u = user || { name: '', avatar: '', color: '#38bdf8' };

        if (u.name || u.avatar) {
            el.innerHTML = `
                <div class="reaction-pill-content">
                    <span class="reaction-pill-avatar" style="border-color: ${u.color || '#38bdf8'}">${u.avatar || '🍿'}</span>
                    <span class="reaction-pill-name" style="color: ${u.color || '#38bdf8'}">${escapeHtml(u.name || '')}</span>
                    <span class="reaction-pill-emoji">${emoji}</span>
                </div>
            `;
        } else {
            el.innerHTML = `<span class="reaction-emoji-only">${emoji}</span>`;
        }

        const leftPercent = Math.floor(Math.random() * 65) + 10;
        el.style.left = `${leftPercent}%`;
        el.style.bottom = `${Math.floor(Math.random() * 15) + 15}%`;

        reactionArea.appendChild(el);
        setTimeout(() => el.remove(), 2600);
    }

    const emojiBtn = $('emoji-btn');
    if (emojiBtn && emojiPicker) {
        emojiBtn.onclick = () => emojiPicker.style.display = emojiPicker.style.display === 'none' ? 'block' : 'none';
        emojiPicker.addEventListener('emoji-click', e => chatInput.value += e.detail.unicode);
    } else if (emojiBtn) {
        emojiBtn.onclick = () => showToast('⚠️ کتابخانه ایموجی در دسترس نیست', false);
    }

    document.onclick = (e) => {
        const isChatTrigger = e.target.closest('#toggle-chat-btn, .art-chat-control-btn, #m3-chat-fab, #m3-spectators-btn, #m3-dock-spectators, #spectators-trigger, .chat-stream-pill, #chat-stream-overlay, #custom-fs-btn, .art-custom-fs-btn, #m3-dock-fs, #m3-fs-btn, #emoji-btn');
        if (isChatTrigger) return;

        if (emojiPicker && !emojiPicker.contains(e.target) && !sidebar.contains(e.target)) {
            emojiPicker.style.display = 'none';
        }
        const isCinemaMode = document.body.classList.contains('is-fullscreen-cinema') || !!(document.fullscreenElement || document.webkitFullscreenElement);
        if (isCinemaMode && isSidebarOpen && !sidebar.contains(e.target)) {
            toggleSidebar(false);
        }
    };

    if (myIdSpan) {
        myIdSpan.onclick = () => {
            navigator.clipboard.writeText(myId);
            const original = myIdSpan.textContent;
            myIdSpan.textContent = "کپی شد!";
            setTimeout(() => myIdSpan.textContent = original, 1500);
        };
    }

    function setStatus(msg, type) {
        if (statusText) statusText.textContent = msg;
        if (m3StatusText) m3StatusText.textContent = msg;

        let dotClass = 'pulse-dot';
        if (type === 'ok') {
            dotClass = 'pulse-dot st-green';
            if (statusText) statusText.classList.remove('text-cyan-400');
            if (m3StatusText) {
                m3StatusText.classList.remove('text-cyan-400', 'text-amber-400', 'text-rose-400');
                m3StatusText.classList.add('text-emerald-400');
            }
        } else if (type === 'con') {
            dotClass = 'pulse-dot st-blue';
            if (statusText) statusText.classList.add('text-cyan-400');
            if (m3StatusText) {
                m3StatusText.classList.remove('text-emerald-400', 'text-amber-400', 'text-rose-400');
                m3StatusText.classList.add('text-cyan-400');
            }
        } else if (type === 'yellow') {
            dotClass = 'pulse-dot st-yellow';
            if (statusText) statusText.classList.remove('text-cyan-400');
            if (m3StatusText) {
                m3StatusText.classList.remove('text-emerald-400', 'text-cyan-400', 'text-rose-400');
                m3StatusText.classList.add('text-amber-400');
            }
        } else {
            dotClass = 'pulse-dot st-red';
            if (statusText) statusText.classList.remove('text-cyan-400');
            if (m3StatusText) {
                m3StatusText.classList.remove('text-emerald-400', 'text-cyan-400', 'text-amber-400');
                m3StatusText.classList.add('text-rose-400');
            }
        }

        if (connectionDot) connectionDot.className = dotClass;
        if (m3ConnectionDot) m3ConnectionDot.className = dotClass;

        if (statusContainer) {
            statusContainer.title = `وضعیت: ${msg} (برای نمایش/پنهان‌سازی کلیک کنید)`;
        }
        if (m3StatusContainer) {
            m3StatusContainer.title = `وضعیت اتصال: ${msg}`;
        }
    }

    if (m3StatusContainer) {
        m3StatusContainer.onclick = () => {
            if (typeof showToast === 'function') {
                showToast(`وضعیت اتصال: ${m3StatusText?.textContent || 'متصل'}`, false);
            }
        };
    }

    if (statusContainer) {
        statusContainer.onclick = () => {
            statusContainer.classList.toggle('show-status');
            clearTimeout(statusHideTimer);
            if (statusContainer.classList.contains('show-status')) {
                statusHideTimer = setTimeout(() => {
                    statusContainer.classList.remove('show-status');
                }, 3000);
            }
        };
    }

    function switchPlayer(youtube) {
        isYouTubeMode = youtube;
        const artContainer = $('artplayer-container');
        if (artContainer) artContainer.style.display = youtube ? 'none' : 'block';
        videoPlayer.style.display = 'none';
        ytContainer.style.display = youtube ? 'block' : 'none';
        if (youtube) {
            hideEmptyState();
            destroyHls();
            pausePlayer();
        } else if (ytPlayer?.pauseVideo) {
            ytPlayer.pauseVideo();
        }
    }

    window.initYTSafe = function (id) {
        if (!isYTReady || typeof YT === 'undefined' || !YT.Player) {
            pendingYTId = id;
            if (!document.getElementById('yt-iframe-api')) {
                const s = document.createElement('script');
                s.id = 'yt-iframe-api';
                s.src = 'https://www.youtube.com/iframe_api';
                s.onerror = () => {
                    showToast('⚠️ امکان دسترسی به یوتیوب وجود ندارد (ممکن است مسدود باشد)', false);
                };
                document.head.appendChild(s);
            }
            return;
        }

        if (ytPlayer?.destroy) ytPlayer.destroy();
        const host = 'https://www.youtube.com';
        ytPlayer = new YT.Player('youtube-player', {
            height: '100%', width: '100%', videoId: id, host: host,
            playerVars: { 'playsinline': 1, 'controls': 1, 'rel': 0, 'modestbranding': 1, 'origin': window.location.origin, 'widget_referrer': window.location.href, 'iv_load_policy': 3 },
            events: {
                'onReady': () => { setPlaybackStatus('یوتیوب آماده'); sendSync(); },
                'onStateChange': (e) => {
                    // YouTube has no per-action events: a state change is a user play/pause unless a token says otherwise
                    const ownApply = (e.data === 1 || e.data === 2) && isProgrammaticSync(e.data === 1 ? 'play' : 'pause');
                    if (!ownApply && (e.data === 1 || e.data === 2) && canControlPlayback()) broadcastLiveClock();
                    if (!isSyncing && Date.now() > ignoreSyncUntil) {
                        if (e.data === 1 || e.data === 2) {
                            sendSync();
                            if (e.data === 1) {
                                broadcast({ type: 'buffering', status: false, fromUser: myId });
                                if (bufferBadge) bufferBadge.classList.add('hidden');
                            }
                        } else if (e.data === 3) {
                            broadcast({ type: 'buffering', status: true, fromUser: myId });
                        }
                    }
                },
                'onPlaybackRateChange': () => {
                    if (!isProgrammaticSync('rate') && canControlPlayback()) broadcastLiveClock();
                    if (!isSyncing && Date.now() > ignoreSyncUntil) sendSync();
                },
                'onError': (e) => {
                    if ([101, 150].includes(e.data)) showToast('⚠️ مالک ویدیو اجازه پخش در سایت دیگر را نداده است.', false);
                }
            }
        });
    };

    function initYT(id) {
        window.initYTSafe(id);
    }

    let roomMembers = new Map();
    let isLiveMode = true;
    let isUserMuted = false;
    let canUserControl = isHost;

    let currentRoomState = {
        roomId: currentRoomId,
        hostId: isHost ? myId : null,
        mode: 'cinema', // 'cinema' | 'open'
        isLocked: false,
        media: { type: 'empty' },
        liveClock: { time: 0, playing: false, rate: 1, timestamp: Date.now() }
    };

    let latestHostClock = null;

    // ---- Clock sync (guest <-> host), see sync-core.js ----
    // clockOffset = host clock - my clock. The host (and anyone with no samples) uses 0, i.e. the old behaviour.
    // FIX 6.6: guard against sync-core.js failing to load (bad cache, blocked CDN, ...). Previously a
    // missing window.SyncCore threw here and connect() never ran. The fallback keeps the exact API
    // shape script.js uses, degrades to offset 0 and seek-only sync, and never throws.
    const SyncCore = (function () {
        const real = window.SyncCore;
        const needed = ['createClockEstimator', 'createClockGate', 'newDriftState', 'planClockApply', 'decideDrift'];
        if (real && needed.every(function (fn) { return typeof real[fn] === 'function'; })) return real;
        console.warn('[Syncnema] sync-core.js failed to load; using inline clock-sync fallback (offset 0, seek-only).');
        if (typeof showToast === 'function') showToast('⚠️ همگام‌سازی ساعت در حالت جایگزین است', false);
        return {
            createClockEstimator: function () {
                return { addSample: function () { return false; }, getOffset: function () { return 0; }, count: function () { return 0; }, reset: function () { } };
            },
            createClockGate: function () {
                return { accept: function () { return true; }, reset: function () { } };
            },
            newDriftState: function () { return { correcting: false, lastSeekAt: -Infinity }; },
            decideDrift: function (input) {
                return { action: 'none', state: input.state || { correcting: false, lastSeekAt: -Infinity } };
            },
            // Seek-only version of the real planner: no rate nudging, no drift controller.
            planClockApply: function (input) {
                const clock = input.clock, local = input.local;
                const hostRate = clock.rate || 1;
                const hostLive = clock.time + (clock.playing ? Math.max(0, (input.hostNow - (clock.timestamp || input.hostNow)) / 1000) * hostRate : 0);
                const state = input.state || { correcting: false, lastSeekAt: -Infinity };
                const plan = { seek: null, rate: null, play: false, pause: false, status: null, state: state, hostLive: hostLive };
                if (!clock.playing) {
                    if (input.force || Math.abs(local.time - clock.time) > 0.5) plan.seek = Math.max(0, clock.time);
                    plan.rate = hostRate;
                    if (local.playing) { plan.pause = true; plan.status = 'paused'; }
                } else if (!local.playing) {
                    plan.seek = Math.max(0, hostLive);
                    plan.rate = hostRate;
                    plan.play = true;
                    plan.status = 'playing';
                } else if (input.force || Math.abs(local.time - hostLive) > 2) {
                    plan.seek = Math.max(0, hostLive);
                    plan.rate = hostRate;
                }
                return plan;
            }
        };
    })();
    const CLOCK_PING_BURST = 5;
    const CLOCK_PING_INTERVAL_MS = 15000;
    const HOST_STALE_MS = 12000;
    const clockEstimator = SyncCore.createClockEstimator();
    const clockGate = SyncCore.createClockGate();
    const pendingClockPings = new Map();
    let clockBurstPending = true;
    let clockSeq = Date.now(); // seeded so a reloaded host never restarts below what guests already saw
    let lastClockSentAt = 0;
    let lastClockRecvAt = 0;
    let driftState = SyncCore.newDriftState();

    function hostNow() {
        return Date.now() + (isHost ? 0 : clockEstimator.getOffset());
    }

    function nextClockSeq() {
        return ++clockSeq;
    }

    function resetClockSync() {
        clockEstimator.reset();
        clockGate.reset();
        pendingClockPings.clear();
        driftState = SyncCore.newDriftState();
        latestHostClock = null;
        lastClockRecvAt = Date.now();
        clockBurstPending = true;
    }

    function sendClockPing() {
        const hostId = currentRoomState.hostId;
        if (isHost || !hostId || hostId === myId || !ws || ws.readyState !== WebSocket.OPEN) return;
        const t0 = Date.now();
        const id = randomId();
        pendingClockPings.forEach((t, k) => { if (t0 - t > 5000) pendingClockPings.delete(k); });
        pendingClockPings.set(id, t0);
        send(hostId, { type: 'clock_ping', id, t0 });
    }

    function startClockBurst() {
        clockBurstPending = false;
        for (let i = 0; i < CLOCK_PING_BURST; i++) setTimeout(sendClockPing, i * 200);
    }

    setInterval(() => {
        if (isHost || !currentRoomState.hostId) return;
        if (clockBurstPending) startClockBurst();
        else sendClockPing();
    }, CLOCK_PING_INTERVAL_MS);

    function calculateDesync(localTime, hostTimeOrClock, hostTimestamp, isHostPlaying = true, rate = 1) {
        let hostTime, timestamp, playing, r;
        if (typeof hostTimeOrClock === 'object' && hostTimeOrClock !== null) {
            hostTime = hostTimeOrClock.time || 0;
            timestamp = hostTimeOrClock.timestamp || hostNow();
            playing = hostTimeOrClock.playing !== undefined ? !!hostTimeOrClock.playing : true;
            r = hostTimeOrClock.rate || 1;
        } else {
            hostTime = hostTimeOrClock || 0;
            timestamp = hostTimestamp || hostNow();
            playing = (typeof isHostPlaying === 'boolean') ? isHostPlaying : true;
            r = rate || 1;
        }
        const elapsed = playing ? Math.max(0, (hostNow() - timestamp) / 1000) * r : 0;
        const currentHostLive = hostTime + elapsed;
        const diff = localTime - currentHostLive;
        const isDetached = Math.abs(diff) > 2.5;
        return { isDetached, diff: Math.round(diff), currentHostLive };
    }

    function canControlPlayback() {
        return isHost || canUserControl || currentRoomState.mode === 'open';
    }

    function updateCatchUpUI(isDetached, diffSec) {
        const catchUpBtn = $('catch-up-btn');
        const catchUpText = $('catch-up-text');
        if (!catchUpBtn || !catchUpText) return;

        if (isDetached && !isHost) {
            catchUpBtn.classList.remove('hidden');
            const sign = diffSec < 0 ? '-' : '+';
            const absDiff = Math.abs(diffSec);
            const formatted = formatTime(absDiff);
            catchUpText.textContent = `🔴 بازگشت به لایو ادمین (${sign}${formatted})`;
        } else {
            catchUpBtn.classList.add('hidden');
        }
    }

    function applyLiveClock(clock, force = false) {
        if (!clock || isHost) return;
        latestHostClock = clock;

        const currentLocalTime = getPlayerCurrentTime();
        const now = hostNow();
        const elapsed = clock.playing ? Math.max(0, (now - (clock.timestamp || now)) / 1000) * (clock.rate || 1) : 0;
        const drift = currentLocalTime - (clock.time + elapsed);

        if (force || isLiveMode) {
            const plan = SyncCore.planClockApply({
                clock, hostNow: now, force, now: Date.now(), state: driftState,
                local: {
                    time: currentLocalTime,
                    playing: getPlayerIsPlaying(),
                    rate: getPlayerPlaybackRate(),
                    buffering: isLocalBuffering,
                    isYouTube: isYouTubeMode
                }
            });
            driftState = plan.state;

            if (plan.seek !== null) setPlayerTime(plan.seek, true);
            if (plan.rate !== null) syncRate(plan.rate);
            if (plan.pause) syncPause();
            if (plan.play) syncPlay();
            if (plan.status === 'paused') setPlaybackStatus('توقف لایو');
            else if (plan.status === 'playing') setPlaybackStatus('پخش لایو');

            updateCatchUpUI(false, 0);
        } else {
            updateCatchUpUI(true, Math.round(drift));
        }
    }

    // Single entry point for a clock received from the network (sync_tick / force_sync / room_state).
    // Returns false when it was dropped as stale or out of order.
    function receiveHostClock(clock, from, force = false) {
        if (!clock || isHost) return false;
        lastClockRecvAt = Date.now();
        if (!clockGate.accept(from, clock.seq)) return false;
        if (force) isLiveMode = true;
        if (force || isLiveMode) applyLiveClock(clock, force);
        else latestHostClock = clock;
        return true;
    }

    function broadcastLiveClock() {
        if (!canControlPlayback()) return;
        const clock = {
            time: getPlayerCurrentTime(),
            playing: getPlayerIsPlaying(),
            rate: getPlayerPlaybackRate(),
            timestamp: hostNow(),
            seq: nextClockSeq()
        };
        lastClockSentAt = Date.now();
        currentRoomState.liveClock = clock;
        broadcast({ type: 'sync_tick', clock });
    }

    function applyRoomMedia(media) {
        if (!media || !media.type) return;
        currentRoomState.media = media;
        if (media.type === 'yt' && media.ytId) {
            switchPlayer(true);
            initYT(media.ytId);
        } else if (media.type === 'url' && media.url) {
            switchPlayer(false);
            loadVideoSource(media.url, media.isHls);
        } else if (media.type === 'file') {
            showToast(`🎬 میزبان در حال پخش فایل «${media.fileName || 'ویدیویی'}» است.`, true);
        }
    }

    const catchUpBtn = $('catch-up-btn');
    if (catchUpBtn) {
        catchUpBtn.onclick = () => {
            isLiveMode = true;
            if (latestHostClock) {
                applyLiveClock(latestHostClock, true);
            }
            updateCatchUpUI(false, 0);
            showToast('🔴 به پخش زنده میزبان متصل شدید', true);
        };
    }

    function getAuthoritativeState() {
        return {
            ...currentRoomState,
            hostId: myId,
            liveClock: {
                time: getPlayerCurrentTime(),
                playing: getPlayerIsPlaying(),
                rate: getPlayerPlaybackRate(),
                timestamp: Date.now(),
                seq: nextClockSeq()
            },
            users: Array.from(roomMembers.values())
        };
    }

    function updateRoomUI() {
        const count = roomMembers.size || 1;
        const countBadges = document.querySelectorAll('.spectators-count-badge');
        countBadges.forEach(b => b.textContent = count);

        const adminBtn = $('admin-panel-trigger');
        if (adminBtn) {
            if (isHost) adminBtn.classList.remove('hidden');
            else adminBtn.classList.add('hidden');
        }

        const m3AdminBtn = $('m3-admin-btn');
        if (m3AdminBtn) {
            if (isHost) m3AdminBtn.classList.remove('hidden');
            else m3AdminBtn.classList.add('hidden');
        }

        const m3DockAdmin = $('m3-dock-admin');
        if (m3DockAdmin) {
            if (isHost) {
                m3DockAdmin.classList.remove('hidden');
                m3DockAdmin.classList.add('flex');
            } else {
                m3DockAdmin.classList.add('hidden');
                m3DockAdmin.classList.remove('flex');
            }
        }

        if (typeof updateSpectatorsList === 'function') {
            updateSpectatorsList();
        }

        const bufferingMembers = Array.from(roomMembers.values()).filter(u => u.id !== myId && u.isBuffering);
        if (bufferingMembers.length > 0 && bufferBadge && bufferText) {
            const names = bufferingMembers.map(u => u.name || 'تماشاگر').slice(0, 2).join('، ');
            const extra = bufferingMembers.length > 2 ? ` و ${bufferingMembers.length - 2} نفر دیگر` : '';
            bufferText.textContent = `⏳ در حال بافر: ${names}${extra}...`;
            bufferBadge.classList.remove('hidden');
        } else if (bufferBadge) {
            bufferBadge.classList.add('hidden');
        }

        if (serverConfirmed && ws && ws.readyState === WebSocket.OPEN) {
            if (count > 1) {
                setStatus(`اتاق (${count} نفر)`, 'con');
            } else {
                setStatus('متصل به اتاق', 'ok');
            }
        }
    }

    const outboxQueue = [];

    function flushOutbox() {
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        while (outboxQueue.length > 0) {
            const item = outboxQueue.shift();
            try {
                ws.send(JSON.stringify(item));
            } catch (e) {
                console.error('Failed to flush outbox item', e);
            }
        }
    }

    function isEssentialSignal(data) {
        if (!data || !data.type) return false;
        const essentialTypes = [
            'chat',
            'reaction',
            'admin_action',
            'room_media',
            'sync_sub_file',
            'load_sub',
            'load_url',
            'load_yt',
            'profile_update',
            'join_room',
            'request_sync'
        ];
        return essentialTypes.includes(data.type);
    }

    function send(to, data) {
        if (!to) return;
        const msg = { type: 'signal', to, data };
        if (ws && ws.readyState === WebSocket.OPEN) {
            try {
                ws.send(JSON.stringify(msg));
            } catch (e) {
                if (isEssentialSignal(data)) outboxQueue.push(msg);
            }
        } else {
            if (isEssentialSignal(data)) {
                outboxQueue.push(msg);
            }
        }
    }

    function broadcast(data) {
        const msg = { type: 'signal', data };
        if (ws && ws.readyState === WebSocket.OPEN) {
            try {
                ws.send(JSON.stringify(msg));
            } catch (e) {
                if (isEssentialSignal(data)) outboxQueue.push(msg);
            }
        } else {
            if (isEssentialSignal(data)) {
                outboxQueue.push(msg);
            }
        }
    }

    let wsHeartbeatInterval = null;

    function startWsHeartbeat() {
        if (wsHeartbeatInterval) clearInterval(wsHeartbeatInterval);
        wsHeartbeatInterval = setInterval(() => {
            if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'signal', data: { type: 'ping' } }));
            }
        }, 15000);
    }

    function safeCloseWs(socket) {
        if (!socket) return;
        try {
            socket.onopen = null;
            socket.onclose = null;
            socket.onerror = null;
            socket.onmessage = null;
            if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
                socket.close();
            }
        } catch (e) {}
    }

    let reconnectTimer = null;
    let connTimeoutTimer = null;

    function scheduleReconnect(delay) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connect();
        }, delay);
    }

    function connect() {
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }

        if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
            return;
        }

        if (ws) {
            safeCloseWs(ws);
            ws = null;
        }

        setStatus('در حال اتصال...', 'yellow');
        serverConfirmed = false;

        let isOpened = false;
        if (connTimeoutTimer) clearTimeout(connTimeoutTimer);
        connTimeoutTimer = setTimeout(() => {
            if (!isOpened && ws && ws.readyState === WebSocket.CONNECTING) {
                console.warn('WebSocket connection timed out (7s). Retrying...');
                safeCloseWs(ws);
                ws = null;
                const delay = Math.min(3000, 1000 + (500 * reconnectAttempts++));
                setStatus('تلاش مجدد اتصال...', 'yellow');
                scheduleReconnect(delay);
            }
        }, 7000);

        try {
            const socket = new WebSocket(getWsUrl());
            ws = socket;

            socket.onopen = () => {
                if (ws !== socket) return;
                isOpened = true;
                if (connTimeoutTimer) {
                    clearTimeout(connTimeoutTimer);
                    connTimeoutTimer = null;
                }
                reconnectAttempts = 0;
                clockEstimator.reset();
                pendingClockPings.clear();
                clockBurstPending = true;
                // FIX 6.6: claim/reclaim host with the server key (ported from v5.4 uncommitted work).
                // The old v6 register sent only {id}, so the server never verified anyone as host and
                // silently rejected every admin action. claimHost mints the key on first claim;
                // hostKey reclaims it after a reconnect.
                socket.send(JSON.stringify({ type: 'register', id: myId, claimHost: isHost, hostKey: myHostKey }));
                // FIX 6.9: do NOT turn the pill green here. WS open only proves the
                // handshake worked — the server has not confirmed this connection is
                // registered in the room yet. Green waits for 'registered'/'host_assigned'.
                startWsHeartbeat();
                flushOutbox();

                roomMembers.set(myId, {
                    id: myId,
                    name: myProfile?.name || 'تماشاگر',
                    avatar: myProfile?.avatar || '🍿',
                    color: myProfile?.color || '#38bdf8',
                    isHost: isHost,
                    canControl: isHost,
                    isMuted: false,
                    isBuffering: false,
                    time: 0,
                    isLive: true
                });

                broadcast({
                    type: 'join_room',
                    user: myProfile || { id: myId, name: 'تماشاگر', avatar: '🍿', color: '#38bdf8' },
                    hostKey: myHostKey,
                    isHost: isHost
                });

                if (!isHost) {
                    broadcast({ type: 'request_sync' });
                }

                updateRoomUI();
            };

            socket.onerror = () => {
                if (connTimeoutTimer) {
                    clearTimeout(connTimeoutTimer);
                    connTimeoutTimer = null;
                }
                console.log('WS Error');
            };

            socket.onmessage = (e) => {
                if (ws !== socket) return;
                try {
                    const msg = JSON.parse(e.data);
                    if (msg.type === 'signal') {
                        const payload = msg.data || msg;
                        const from = msg.from || payload.fromUser || payload.userId;
                        if (payload && payload.type) {
                            handleData(payload, from);
                        }
                    } else if (msg.type === 'registered' && msg.id === myId) {
                        // FIX 6.9: server confirmed registration (guest path — hosts get
                        // 'host_assigned' instead). Only now is the green pill honest.
                        serverConfirmed = true;
                        setStatus('متصل به اتاق', 'ok');
                        updateRoomUI();
                    } else if (msg.type === 'host_assigned' && msg.id === myId) {
                        // FIX 6.6 (ported from v5.4): server confirmed this connection is now the
                        // room's authoritative host. The server key is the only valid host key —
                        // never mint one locally; isHost/myHostKey stay in sync only from here.
                        myHostKey = msg.hostKey;
                        localStorage.setItem(hostStorageKey, myHostKey);
                        isHost = true;
                        currentRoomState.hostId = myId;
                        serverConfirmed = true;
                        setStatus('متصل به اتاق', 'ok');
                        const selfEntry = roomMembers.get(myId);
                        if (selfEntry) selfEntry.isHost = true;
                        updateRoomUI();
                    } else if (msg.type === 'register_rejected') {
                        // FIX 6.6 (ported from v5.4): requested ID is invalid or already held by
                        // another active socket; regenerate and retry.
                        const oldId = myId;
                        myId = randomId();
                        const oldEntry = roomMembers.get(oldId);
                        if (oldEntry) {
                            roomMembers.delete(oldId);
                            roomMembers.set(myId, { ...oldEntry, id: myId });
                        }
                        if (socket.readyState === WebSocket.OPEN) {
                            socket.send(JSON.stringify({ type: 'register', id: myId, claimHost: isHost, hostKey: myHostKey }));
                        }
                        serverConfirmed = false;
                        setStatus('در حال اتصال...', 'yellow');
                        updateRoomUI();
                    }
                } catch (err) { }
            };

            socket.onclose = () => {
                if (ws !== socket) return;
                if (connTimeoutTimer) {
                    clearTimeout(connTimeoutTimer);
                    connTimeoutTimer = null;
                }
                if (wsHeartbeatInterval) clearInterval(wsHeartbeatInterval);
                serverConfirmed = false;
                const delay = Math.min(5000, 1000 + (1000 * reconnectAttempts++));
                setStatus(`قطع (${reconnectAttempts})`, 'err');
                scheduleReconnect(delay);
            };
        } catch (err) {
            console.error('WS initialization failed', err);
            scheduleReconnect(2000);
        }
    }

    function handleData(data, from) {
        if (!data || !data.type) return;

        switch (data.type) {
            case 'ping': {
                if (from && from !== myId) send(from, { type: 'pong' });
                break;
            }

            case 'pong': {
                break;
            }

            case 'clock_ping': {
                if (isHost && from && from !== myId) {
                    send(from, { type: 'clock_pong', id: data.id, t0: data.t0, hostNow: Date.now() });
                }
                break;
            }

            case 'clock_pong': {
                // only the current host's answer to a ping we really sent
                if (isHost || !from || from !== currentRoomState.hostId || !pendingClockPings.has(data.id)) break;
                const t0 = pendingClockPings.get(data.id);
                pendingClockPings.delete(data.id);
                clockEstimator.addSample(t0, data.hostNow, Date.now());
                break;
            }

            case 'request_sync': {
                if (isHost && from && from !== myId) {
                    send(from, { type: 'room_state', state: getAuthoritativeState() });
                }
                break;
            }

            case 'join_room': {
                if (!from || from === myId) return;

                if (isHost) {
                    if (currentRoomState.isLocked && (!data.hostKey || data.hostKey !== myHostKey)) {
                        send(from, { type: 'join_rejected', reason: 'اتاق توسط میزبان قفل شده است.' });
                        return;
                    }
                }

                const user = data.user || {};
                roomMembers.set(from, {
                    id: from,
                    name: user.name || 'تماشاگر',
                    avatar: user.avatar || '🍿',
                    color: user.color || '#38bdf8',
                    isHost: !!data.isHost,
                    canControl: !!data.isHost || currentRoomState.mode === 'open',
                    isMuted: false,
                    isBuffering: false,
                    time: 0,
                    isLive: true
                });

                showToast(`👋 ${user.name || 'کاربر جدید'} وارد اتاق شد`, true);
                updateRoomUI();

                if (isHost) {
                    const authState = getAuthoritativeState();
                    send(from, { type: 'room_state', state: authState });
                }
                break;
            }

            case 'room_state': {
                if (!data.state) return;
                const state = data.state;
                currentRoomState.mode = state.mode || 'cinema';
                currentRoomState.isLocked = !!state.isLocked;

                if (state.hostId) {
                    if (currentRoomState.hostId && currentRoomState.hostId !== state.hostId) resetClockSync();
                    currentRoomState.hostId = state.hostId;
                    isHost = (state.hostId === myId);
                    if (!isHost && clockBurstPending) startClockBurst();
                }

                if (Array.isArray(state.users)) {
                    roomMembers.clear();
                    state.users.forEach(u => roomMembers.set(u.id, u));
                    if (myProfile) {
                        const existing = roomMembers.get(myId);
                        roomMembers.set(myId, {
                            id: myId,
                            name: myProfile.name,
                            avatar: myProfile.avatar,
                            color: myProfile.color,
                            isHost: isHost,
                            canControl: isHost || currentRoomState.mode === 'open' || existing?.canControl,
                            isMuted: existing?.isMuted || false,
                            isBuffering: false,
                            time: existing?.time || 0,
                            isLive: existing?.isLive !== false
                        });
                    }
                }

                if (state.media && state.media.type && state.media.type !== 'empty') {
                    if (typeof applyRoomMedia === 'function') applyRoomMedia(state.media);
                }

                if (state.liveClock && !isHost && isLiveMode) {
                    receiveHostClock(state.liveClock, from);
                }

                updateRoomUI();
                break;
            }

            case 'user_presence': {
                if (!from || from === myId) return;
                const existing = roomMembers.get(from);
                if (existing) {
                    existing.time = data.time || 0;
                    existing.isBuffering = !!data.isBuffering;
                    existing.isLive = !!data.isLive;
                    updateRoomUI();
                }
                break;
            }

            case 'profile_update': {
                if (!from || from === myId || !data.user) return;
                const existing = roomMembers.get(from);
                if (existing) {
                    existing.name = data.user.name;
                    existing.avatar = data.user.avatar;
                    existing.color = data.user.color;
                    updateRoomUI();
                }
                break;
            }

            case 'admin_action': {
                if (data.action === 'kick' && data.targetId === myId) {
                    if (ws) safeCloseWs(ws);
                    alert('⚠️ شما توسط میزبان از اتاق اخراج شدید.');
                    window.location.reload();
                    return;
                }
                if (data.action === 'mute' && data.targetId === myId) {
                    isUserMuted = !!data.muted;
                    showToast(isUserMuted ? '🔇 شما در چت میوت شدید' : '🔊 دسترسی چت شما باز شد', false);
                    return;
                }
                if (data.action === 'grant_control' && data.targetId === myId) {
                    canUserControl = !!data.granted;
                    showToast(canUserControl ? '🎮 به شما دسترسی کنترل پخش داده شد' : 'دسترسی کنترل پخش برداشته شد', false);
                    return;
                }
                if (data.action === 'transfer_host') {
                    if (data.newHostId === myId) {
                        // FIX 6.6: do NOT mint a local key here. The server rotates the host key on
                        // transfer and sends the new key via 'host_assigned' to the new host only;
                        // isHost/myHostKey are set from that message. A locally minted key would
                        // never match the server key and the new host could never reclaim host.
                        showToast('👑 شما اکنون میزبان این اتاق شدید!', true);
                    } else if (isHost) {
                        isHost = false;
                        localStorage.removeItem(hostStorageKey);
                        myHostKey = null;
                        showToast('میزبانی به کاربر دیگر واگذار شد', false);
                    }
                    currentRoomState.hostId = data.newHostId;
                    resetClockSync();
                    if (!isHost) startClockBurst();
                    updateRoomUI();
                    return;
                }
                if (data.action === 'mode_change') {
                    currentRoomState.mode = data.mode;
                    showToast(data.mode === 'open' ? 'حالت اتاق: آزاد (همه می‌توانند پخش کنند)' : 'حالت اتاق: سینما (فقط میزبان)', false);
                    updateRoomUI();
                    return;
                }
                if (data.action === 'lock_change') {
                    currentRoomState.isLocked = !!data.locked;
                    showToast(data.locked ? '🔒 ورود به اتاق قفل شد' : '🔓 قفل ورود به اتاق برداشته شد', false);
                    updateRoomUI();
                    return;
                }
                break;
            }

            case 'admin_rejected': {
                // FIX 6.6 (ported from v5.4): the server refused an admin action we sent because
                // we are not the verified host. Drop the stale local host state so the UI stops
                // offering host-only actions, and tell the user why nothing happened.
                isHost = false;
                localStorage.removeItem(hostStorageKey);
                myHostKey = null;
                showToast('⚠️ این عملیات فقط توسط میزبان قابل انجام است', false);
                updateRoomUI();
                break;
            }

            case 'join_rejected': {
                alert(data.reason || 'ورود به اتاق تایید نشد.');
                if (ws) safeCloseWs(ws);
                break;
            }

            case 'disconnect': {
                if (from && roomMembers.has(from)) {
                    const u = roomMembers.get(from);
                    roomMembers.delete(from);
                    showToast(`کاربر (${u.name || from.slice(0, 4)}) از اتاق خارج شد`, false);
                    updateRoomUI();
                }
                break;
            }

            case 'sync_tick': {
                if (!isHost && data.clock) receiveHostClock(data.clock, from);
                break;
            }

            case 'force_sync': {
                if (data.clock && receiveHostClock(data.clock, from, true)) {
                    showToast('🔴 هماهنگ‌سازی اجباری با زمان میزبان انجام شد', true);
                }
                break;
            }

            case 'room_media': {
                if (data.media) {
                    if (typeof applyRoomMedia === 'function') applyRoomMedia(data.media);
                }
                break;
            }

            case 'chat': {
                if (typeof handleIncomingChatMessage === 'function') {
                    handleIncomingChatMessage(data, from);
                }
                break;
            }

            case 'reaction': {
                if (data.emoji && typeof spawnReaction === 'function') {
                    spawnReaction(data.emoji, data.user);
                }
                break;
            }

            case 'load_url': {
                switchPlayer(false);
                loadVideoSource(data.url, data.isHls);
                setPlaybackStatus('ویدیو سینک شد');
                parseMkvSubtitles(data.url);
                break;
            }

            case 'load_yt': {
                switchPlayer(true);
                initYT(data.id);
                setPlaybackStatus('یوتیوب سینک شد');
                break;
            }

            case 'sync_sub_file': {
                if (!data.content || typeof data.content !== 'string' || data.content.length > 1024 * 1024) return;
                cleanupSubBlobs();
                const blob = new Blob([data.content], { type: 'text/vtt' });
                const blobUrl = URL.createObjectURL(blob);
                activeSubBlobUrls.push(blobUrl);
                addSubTrack(blobUrl, 'Synced Sub');
                setPlaybackStatus('زیرنویس همگام شد');
                showToast(`📝 زیرنویس "${data.name || 'همگام'}" دریافت شد`, false);
                break;
            }

            case 'load_sub': {
                if (data.url && typeof processSubtitleUrl === 'function') {
                    processSubtitleUrl(data.url, false);
                }
                break;
            }
        }
    }

    function syncPlayer(data) {
        isSyncing = true;
        ignoreSyncUntil = Date.now() + 1000;

        if (data.mode === 'html5' && !isYouTubeMode) {
            partnerDuration = data.dur;
            if (Math.abs(getPlayerCurrentTime() - data.time) > 1.5) setPlayerTime(data.time);
            if (getPlayerPlaybackRate() !== data.rate) setPlayerPlaybackRate(data.rate);
            if (data.play && !getPlayerIsPlaying()) {
                playPlayer();
                setPlaybackStatus('پخش');
            } else if (!data.play && getPlayerIsPlaying()) {
                pausePlayer();
                setPlaybackStatus('توقف');
            }
        } else if (data.mode === 'yt' && isYouTubeMode && ytPlayer?.seekTo) {
            if (Math.abs(ytPlayer.getCurrentTime() - data.time) > 2) ytPlayer.seekTo(data.time, true);
            if (ytPlayer.getPlaybackRate() !== data.rate) ytPlayer.setPlaybackRate(data.rate);
            const st = ytPlayer.getPlayerState();
            if (data.play && st !== 1) {
                ytPlayer.playVideo();
                setPlaybackStatus('پخش');
            } else if (!data.play && st === 1) {
                ytPlayer.pauseVideo();
                setPlaybackStatus('توقف');
            }
        }

        setTimeout(() => isSyncing = false, 1000);
    }

    function sendSync() {
        if (isSyncing || Date.now() < ignoreSyncUntil || (!partnerId && roomPeers.size === 0)) return;

        if (isYouTubeMode && ytPlayer?.getPlayerState) {
            broadcast({ type: 'sync', mode: 'yt', play: ytPlayer.getPlayerState() === 1, time: ytPlayer.getCurrentTime(), rate: ytPlayer.getPlaybackRate() });
        } else if (!isYouTubeMode) {
            broadcast({ type: 'sync', mode: 'html5', play: getPlayerIsPlaying(), time: getPlayerCurrentTime(), dur: getPlayerDuration(), rate: getPlayerPlaybackRate() });
        }
    }

    function updateConnectedStatus() {
        const count = roomPeers.size;
        setStatus(count > 1 ? `اتاق (${count} نفر)` : 'متصل به دوست', 'con');
    }

    function setConnected() {
        updateConnectedStatus();
        $('connect-btn')?.classList.add('hidden');
        $('disconnect-btn')?.classList.remove('hidden');
        partnerTimeDisplay?.classList.remove('hidden');
        localStorage.setItem('syncnema_partner', partnerId);
        startHb();
    }

    function resetState(clearStorage = true) {
        if (connTimeout) {
            clearTimeout(connTimeout);
            connTimeout = null;
        }
        pendingPartnerId = null;
        partnerId = '';
        roomPeers.clear();
        if (partnerInput) partnerInput.value = '';
        setStatus('قطع شد', 'err');
        $('connect-btn')?.classList.remove('hidden');
        $('disconnect-btn')?.classList.add('hidden');
        partnerTimeDisplay?.classList.add('hidden');
        if (bufferBadge) bufferBadge.classList.add('hidden');
        if (hbInterval) clearInterval(hbInterval);
        if (clearStorage) localStorage.removeItem('syncnema_partner');

        if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'unregister', id: myId }));
            // FIX 6.6 (ported from v5.4): re-register with the host claim, or a reconnect after
            // resetState would silently lose verified-host status.
            ws.send(JSON.stringify({ type: 'register', id: myId, claimHost: isHost, hostKey: myHostKey }));
        }
    }

    function startHb() {
        if (hbInterval) clearInterval(hbInterval);
        lastPong = Date.now();
        hbInterval = setInterval(() => {
            if (Date.now() - lastPong > 12000) setStatus('ضعیف', 'yellow');
            broadcast({ type: 'ping' });
        }, 5000);
    }

    // Interactive Timestamps in Chat
    function renderMsgWithTimestamps(container, rawText) {
        const timeRegex = /\b(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\b/g;
        let lastIdx = 0;
        let match;

        while ((match = timeRegex.exec(rawText)) !== null) {
            if (match.index > lastIdx) {
                container.appendChild(document.createTextNode(rawText.slice(lastIdx, match.index)));
            }

            const h = match[1] ? parseInt(match[1], 10) : 0;
            const m = parseInt(match[2], 10);
            const s = parseInt(match[3], 10);
            const totalSeconds = h * 3600 + m * 60 + s;

            const chip = document.createElement('span');
            chip.className = 'timestamp-chip';
            chip.textContent = match[0];
            chip.title = `پرش به ${match[0]}`;
            chip.onclick = (e) => {
                e.stopPropagation();
                jumpToTime(totalSeconds);
            };
            container.appendChild(chip);
            lastIdx = timeRegex.lastIndex;
        }

        if (lastIdx < rawText.length) {
            container.appendChild(document.createTextNode(rawText.slice(lastIdx)));
        }
    }

    function jumpToTime(seconds) {
        if (isYouTubeMode && ytPlayer?.seekTo) {
            ytPlayer.seekTo(seconds, true);
            setPlaybackStatus(`پرش به ${formatTime(seconds)}`);
            sendSync();
        } else {
            videoPlayer.currentTime = seconds;
            setPlaybackStatus(`پرش به ${formatTime(seconds)}`);
            sendSync();
        }
    }

    function escapeHtml(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function addMsg(data, isMe) {
        const div = document.createElement('div');
        div.className = `p-3 rounded-2xl text-sm break-words relative group mb-2.5 transition-all max-w-[85%] ${
            isMe 
                ? 'm3-chat-bubble-me mr-2' 
                : 'm3-chat-bubble-other ml-2'
        }`;

        // Header for sender identity
        if (!isMe) {
            const senderHeader = document.createElement('div');
            senderHeader.className = 'flex items-center gap-1.5 mb-1';
            
            const avatarSpan = document.createElement('span');
            avatarSpan.className = 'text-xs';
            avatarSpan.textContent = data.userAvatar || '🍿';
            
            const nameSpan = document.createElement('span');
            nameSpan.className = 'font-bold text-xs truncate';
            nameSpan.style.color = data.userColor || '#38bdf8';
            nameSpan.textContent = data.userName || 'تماشاگر';

            const timeSpan = document.createElement('span');
            timeSpan.className = 'text-[10px] text-slate-400 mr-auto font-mono';
            timeSpan.textContent = data.time || '';

            senderHeader.appendChild(avatarSpan);
            senderHeader.appendChild(nameSpan);
            senderHeader.appendChild(timeSpan);
            div.appendChild(senderHeader);
        } else if (data.time) {
            const timeSpan = document.createElement('div');
            timeSpan.className = 'text-[10px] text-cyan-300/70 text-left font-mono mb-0.5';
            timeSpan.textContent = data.time;
            div.appendChild(timeSpan);
        }

        if (data.reply) {
            const r = document.createElement('div');
            r.className = 'bg-black/30 p-1.5 mb-1.5 text-xs rounded-xl border-r-2 border-cyan-400 truncate cursor-pointer opacity-85 backdrop-blur-sm';
            r.textContent = data.reply.txt;
            r.onclick = () => document.getElementById(data.reply.id)?.scrollIntoView({ behavior: 'smooth' });
            div.appendChild(r);
        }

        const textBody = document.createElement('div');
        textBody.className = 'leading-relaxed select-text';
        renderMsgWithTimestamps(textBody, data.text || '');
        div.appendChild(textBody);
        div.id = data.id;

        const repBtn = document.createElement('button');
        repBtn.innerHTML = `<svg class="w-3.5 h-3.5 text-slate-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 17 4 12 9 7"></polyline><path d="M20 18v-2a4 4 0 0 0-4-4H4"></path></svg>`;
        repBtn.className = `absolute -top-2.5 ${isMe ? 'left-1' : 'right-1'} opacity-0 group-hover:opacity-100 text-xs transition-all glass-btn rounded-full w-6 h-6 flex items-center justify-center shadow-lg`;
        repBtn.onclick = () => {
            replyingTo = { id: data.id, txt: data.text };

            replyPreview.innerHTML = '';
            const spanText = document.createElement('span');
            spanText.textContent = `پاسخ به ${data.userName || 'پیام'}: ${data.text.substr(0, 15)}...`;
            replyPreview.appendChild(spanText);

            const cancelBtn = document.createElement('span');
            cancelBtn.id = 'cancel-reply-btn';
            cancelBtn.className = 'cursor-pointer text-red-400 font-bold px-2';
            cancelBtn.textContent = '×';
            replyPreview.appendChild(cancelBtn);

            replyPreview.classList.remove('hidden');
            $('cancel-reply-btn').onclick = () => { replyingTo = null; replyPreview.classList.add('hidden'); };
            chatInput.focus();
        };
        div.appendChild(repBtn);
        chatMsgs.appendChild(div);
        chatMsgs.scrollTop = chatMsgs.scrollHeight;
        if (chatMsgs.scrollHeight > chatMsgs.clientHeight + 30) {
            clearTimeout(fadeRestoreTimer);
            fadeRestoreTimer = setTimeout(() => {
                const stillNearBottom = (chatMsgs.scrollHeight - chatMsgs.scrollTop - chatMsgs.clientHeight) < 35;
                if (stillNearBottom) applyTopFade();
            }, 2500);
        }
    }

    const seenMessageIds = new Set();

    $('chat-send').onclick = () => {
        if (isUserMuted) {
            showToast('🔇 شما توسط میزبان در چت میوت شده‌اید', false);
            return;
        }
        const txt = chatInput.value.trim();
        if (!txt) return;

        const msg = {
            id: 'm_' + Date.now() + Math.random().toString(36).substring(2, 6),
            userId: myId,
            userName: myProfile?.name || 'تماشاگر',
            userAvatar: myProfile?.avatar || '🍿',
            userColor: myProfile?.color || '#38bdf8',
            text: txt,
            reply: replyingTo,
            time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })
        };
        seenMessageIds.add(msg.id);
        addMsg(msg, true);
        broadcast({ type: 'chat', data: msg });
        chatInput.value = '';
        replyingTo = null;
        replyPreview.classList.add('hidden');
        chatInput.focus();
    };

    function handleIncomingChatMessage(data, from) {
        const payload = data.data || data;
        if (!payload || !payload.text) return;
        // Suppress own echoes
        if (payload.userId === myId || from === myId) return;
        // Suppress duplicates
        if (payload.id && seenMessageIds.has(payload.id)) return;
        if (payload.id) seenMessageIds.add(payload.id);

        addMsg(payload, false);
        if (!isSidebarOpen) {
            unreadCount++;
            unreadBadge.textContent = unreadCount;
            unreadBadge.classList.remove('hidden');
            const m3Unread = $('m3-unread-badge');
            if (m3Unread) {
                m3Unread.textContent = unreadCount;
                m3Unread.classList.remove('hidden');
            }
            const artUnread = $('art-unread-badge');
            if (artUnread) {
                artUnread.textContent = unreadCount;
                artUnread.style.display = 'flex';
            }
            notify();
            renderStreamMessage(payload);
        }
    }

    function renderStreamMessage(msg) {
        const streamContainer = $('chat-stream-overlay');
        if (!streamContainer) return;

        // Keep at most 3 messages visible at once
        while (streamContainer.children.length >= 3) {
            streamContainer.removeChild(streamContainer.firstElementChild);
        }

        const el = document.createElement('div');
        el.className = 'chat-stream-msg flex items-center gap-2.5 text-sm text-white cursor-pointer';
        el.title = 'کلیک برای باز کردن چت';
        const avatar = msg.userAvatar || '🍿';
        const color = msg.userColor || '#38bdf8';
        el.innerHTML = `
            <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs shrink-0 shadow-md" style="background-color: ${color}28; border: 1.5px solid ${color};">
                ${escapeHtml(avatar)}
            </span>
            <span class="font-bold text-cyan-300 text-xs sm:text-sm shrink-0 drop-shadow">${escapeHtml(msg.userName || 'کاربر')}:</span>
            <span class="text-white text-xs sm:text-sm font-semibold truncate max-w-[200px] sm:max-w-[280px] drop-shadow">${escapeHtml(msg.text)}</span>
        `;

        el.onclick = () => {
            toggleSidebar(true);
            if (typeof switchChatDrawerTab === 'function') {
                switchChatDrawerTab('chat');
            }
        };

        streamContainer.appendChild(el);

        // Auto-remove after 4 seconds with smooth fade-out
        setTimeout(() => {
            if (el.parentNode === streamContainer) {
                el.classList.add('fading-out');
                setTimeout(() => {
                    if (el.parentNode === streamContainer) {
                        streamContainer.removeChild(el);
                    }
                }, 400);
            }
        }, 4000);
    }

    function switchChatDrawerTab(tabName) {
        const chatPane = $('chat-pane');
        const spectatorsPane = $('spectators-pane');
        const tabChat = $('tab-btn-chat');
        const tabSpec = $('tab-btn-spectators');
        if (!chatPane || !spectatorsPane) return;

        if (tabName === 'spectators') {
            chatPane.classList.add('hidden');
            spectatorsPane.classList.remove('hidden');
            tabSpec?.classList.add('bg-cyan-500/30', 'text-cyan-200', 'border-cyan-400/30');
            tabSpec?.classList.remove('text-slate-400', 'border-transparent');
            tabChat?.classList.remove('bg-cyan-500/30', 'text-cyan-200', 'border-cyan-400/30');
            tabChat?.classList.add('text-slate-400', 'border-transparent');
            updateSpectatorsList();
        } else {
            spectatorsPane.classList.add('hidden');
            chatPane.classList.remove('hidden');
            tabChat?.classList.add('bg-cyan-500/30', 'text-cyan-200', 'border-cyan-400/30');
            tabChat?.classList.remove('text-slate-400', 'border-transparent');
            tabSpec?.classList.remove('bg-cyan-500/30', 'text-cyan-200', 'border-cyan-400/30');
            tabSpec?.classList.add('text-slate-400', 'border-transparent');
        }
    }

    $('tab-btn-chat')?.addEventListener('click', () => switchChatDrawerTab('chat'));
    $('tab-btn-spectators')?.addEventListener('click', () => switchChatDrawerTab('spectators'));

    function updateSpectatorsList() {
        const listEl = $('spectators-list');
        if (!listEl) return;
        listEl.innerHTML = '';

        roomMembers.forEach((user, id) => {
            const item = document.createElement('div');
            item.className = 'flex items-center justify-between p-2.5 rounded-xl bg-white/[0.04] border border-white/5 backdrop-blur-sm gap-2';

            const leftInfo = document.createElement('div');
            leftInfo.className = 'flex items-center gap-2.5 min-w-0';

            const avatarWrap = document.createElement('div');
            avatarWrap.className = 'w-9 h-9 rounded-full flex items-center justify-center text-lg shrink-0 border relative';
            avatarWrap.style.borderColor = user.color || '#38bdf8';
            avatarWrap.style.backgroundColor = `${user.color || '#38bdf8'}15`;
            avatarWrap.textContent = user.avatar || '🍿';

            const textWrap = document.createElement('div');
            textWrap.className = 'min-w-0 flex flex-col';

            const nameRow = document.createElement('div');
            nameRow.className = 'flex items-center gap-1.5';

            const nameSpan = document.createElement('span');
            nameSpan.className = 'text-xs font-bold text-slate-100 truncate';
            nameSpan.textContent = user.name || (id === myId ? 'شما' : 'تماشاگر');
            if (id === myId) {
                const youBadge = document.createElement('span');
                youBadge.className = 'text-[9px] bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 px-1 py-0.2 rounded-md font-normal';
                youBadge.textContent = 'شما';
                nameRow.appendChild(nameSpan);
                nameRow.appendChild(youBadge);
            } else {
                nameRow.appendChild(nameSpan);
            }

            if (user.isHost) {
                const hostBadge = document.createElement('span');
                hostBadge.className = 'text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/30 px-1.5 py-0.2 rounded-md flex items-center gap-0.5';
                hostBadge.innerHTML = '👑 <span>میزبان</span>';
                nameRow.appendChild(hostBadge);
            }

            const statusRow = document.createElement('div');
            statusRow.className = 'flex items-center gap-1.5 text-[10px] text-slate-400 mt-0.5';
            if (user.isBuffering) {
                statusRow.innerHTML = '<span class="text-amber-400 flex items-center gap-1"><span class="animate-spin">⏳</span> در حال بافر...</span>';
            } else if (user.isLive) {
                statusRow.innerHTML = '<span class="text-green-400 flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-green-400"></span> لایو</span>';
            } else {
                statusRow.innerHTML = '<span class="text-slate-400 font-mono">تماشای مستقل</span>';
            }

            textWrap.appendChild(nameRow);
            textWrap.appendChild(statusRow);

            leftInfo.appendChild(avatarWrap);
            leftInfo.appendChild(textWrap);
            item.appendChild(leftInfo);

            // Admin Action Buttons (Only visible to Host for other users)
            if (isHost && id !== myId) {
                const actionsWrap = document.createElement('div');
                actionsWrap.className = 'flex items-center gap-1 shrink-0';

                // Toggle Control Button
                const ctrlBtn = document.createElement('button');
                ctrlBtn.type = 'button';
                ctrlBtn.className = `glass-btn p-1.5 rounded-lg text-xs hover:scale-105 transition-transform ${user.canControl ? 'text-green-400 border-green-500/40 bg-green-500/10' : 'text-slate-400'}`;
                ctrlBtn.title = user.canControl ? 'پس گرفتن دسترسی کنترل پخش' : 'اعطای دسترسی کنترل پخش';
                ctrlBtn.innerHTML = '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="12" x2="10" y2="12"></line><line x1="8" y1="10" x2="8" y2="14"></line><line x1="15" y1="13" x2="15.01" y2="13"></line><line x1="18" y1="11" x2="18.01" y2="11"></line><rect x="2" y="6" width="20" height="12" rx="2"></rect></svg>';
                ctrlBtn.onclick = () => {
                    const newCtrl = !user.canControl;
                    user.canControl = newCtrl;
                    send(id, { type: 'admin_action', action: 'grant_control', targetId: id, granted: newCtrl });
                    showToast(newCtrl ? `🎮 دسترسی کنترل به ${user.name} داده شد` : `دسترسی کنترل ${user.name} برداشته شد`, true);
                    updateSpectatorsList();
                };
                actionsWrap.appendChild(ctrlBtn);

                // Toggle Mute Button
                const muteBtn = document.createElement('button');
                muteBtn.type = 'button';
                muteBtn.className = `glass-btn p-1.5 rounded-lg text-xs hover:scale-105 transition-transform ${user.isMuted ? 'text-red-400 border-red-500/40 bg-red-500/10' : 'text-slate-400'}`;
                muteBtn.title = user.isMuted ? 'رفع میوت چت' : 'میوت کردن در چت';
                muteBtn.innerHTML = user.isMuted
                    ? '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>'
                    : '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';
                muteBtn.onclick = () => {
                    const newMuted = !user.isMuted;
                    user.isMuted = newMuted;
                    send(id, { type: 'admin_action', action: 'mute', targetId: id, muted: newMuted });
                    showToast(newMuted ? `🔇 کاربر ${user.name} در چت میوت شد` : `🔊 کاربر ${user.name} رفع میوت شد`, true);
                    updateSpectatorsList();
                };
                actionsWrap.appendChild(muteBtn);

                // Transfer Host Button
                const crownBtn = document.createElement('button');
                crownBtn.type = 'button';
                crownBtn.className = 'glass-btn p-1.5 rounded-lg text-xs text-amber-400 hover:scale-105 transition-transform';
                crownBtn.title = 'واگذاری میزبانی به این کاربر';
                crownBtn.innerHTML = '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"></path></svg>';
                crownBtn.onclick = () => {
                    if (confirm(`آیا مطمئن هستید می‌خواهید میزبانی اتاق را به ${user.name} واگذار کنید؟`)) {
                        broadcast({ type: 'admin_action', action: 'transfer_host', newHostId: id });
                        isHost = false;
                        localStorage.removeItem(hostStorageKey);
                        myHostKey = null;
                        currentRoomState.hostId = id;
                        user.isHost = true;
                        updateRoomUI();
                        showToast(`👑 میزبانی اتاق به ${user.name} واگذار شد`, true);
                    }
                };
                actionsWrap.appendChild(crownBtn);

                // Kick Button
                const kickBtn = document.createElement('button');
                kickBtn.type = 'button';
                kickBtn.className = 'glass-btn p-1.5 rounded-lg text-xs text-red-400 hover:bg-red-500/20 hover:scale-105 transition-transform';
                kickBtn.title = 'اخراج کاربر از اتاق';
                kickBtn.innerHTML = '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line></svg>';
                kickBtn.onclick = () => {
                    if (confirm(`آیا مطمئنید می‌خواهید ${user.name} را از اتاق اخراج کنید؟`)) {
                        send(id, { type: 'admin_action', action: 'kick', targetId: id });
                        roomMembers.delete(id);
                        showToast(`🚫 کاربر ${user.name} اخراج شد`, true);
                        updateRoomUI();
                    }
                };
                actionsWrap.appendChild(kickBtn);

                item.appendChild(actionsWrap);
            }

            listEl.appendChild(item);
        });
    }

    function notify() {
        if (audioCtx && audioCtx.state === 'running') {
            const o = audioCtx.createOscillator(), g = audioCtx.createGain();
            o.connect(g); g.connect(audioCtx.destination);
            o.frequency.setValueAtTime(1200, audioCtx.currentTime);
            g.gain.setValueAtTime(0.05, audioCtx.currentTime);
            g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.1);
            o.start(); o.stop(audioCtx.currentTime + 0.1);
        }
    }

    function srtToVtt(srt) {
        if (!srt) return 'WEBVTT\n\n';
        const normalized = srt.replace(/^\uFEFF/, '');
        if (normalized.trim().startsWith('WEBVTT')) return normalized;
        let vtt = 'WEBVTT\n\n';
        const clean = normalized.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
        const blocks = clean.split(/\n\s*\n/);
        let cueIdx = 1;
        blocks.forEach(block => {
            const lines = block.split('\n');
            const timeIndex = lines.findIndex(l => l.includes('-->'));
            if (timeIndex !== -1) {
                const timeLine = lines[timeIndex].replace(/,/g, '.').trim();
                const textLines = lines.slice(timeIndex + 1).join('\n').trim();
                if (textLines) {
                    vtt += `${cueIdx}\n${timeLine}\n${textLines}\n\n`;
                    cueIdx++;
                }
            }
        });
        return vtt;
    }

    function addSubTrack(blobUrl, label) {
        if (artInstance && artInstance.subtitle) {
            try {
                artInstance.subtitle.switch(blobUrl, { type: 'vtt' });
                artInstance.subtitle.show = true;
            } catch (e) {
                console.warn('Artplayer subtitle switch error:', e);
            }
            const artVideo = artInstance.video;
            if (artVideo) {
                artVideo.querySelectorAll('track[data-syncnema-generated="1"]').forEach(t => t.remove());
            }
            return;
        }
        const targetVideo = (artInstance && artInstance.video) || videoPlayer;
        if (targetVideo) {
            const old = targetVideo.querySelectorAll('track[data-syncnema-generated="1"]');
            old.forEach(t => t.remove());
            const track = document.createElement('track');
            track.kind = 'subtitles';
            track.label = label || 'Subtitle';
            track.src = blobUrl;
            track.default = true;
            track.dataset.syncnemaGenerated = '1';
            targetVideo.appendChild(track);
            if (track.track) {
                track.track.mode = 'showing';
            }
        }
    }

    async function processSubtitleUrl(url, shouldBroadcast = true) {
        try {
            setPlaybackStatus('دانلود زیرنویس...');
            let response;
            try { response = await fetch(url); } catch (e) { }
            if (!response || !response.ok) response = await fetch(`https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`);
            if (!response.ok) throw new Error('Fail');
            let text = await response.text();
            const vtt = srtToVtt(text);
            cleanupSubBlobs();
            const blobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }));
            activeSubBlobUrls.push(blobUrl);
            addSubTrack(blobUrl, 'Link Sub');
            setPlaybackStatus('زیرنویس فعال');

            document.getElementById('sub-modal').classList.add('hidden');
            showToast('✅ زیرنویس با موفقیت اضافه شد', true);

            if (shouldBroadcast) broadcast({ type: 'load_sub', url });
        } catch (err) { setPlaybackStatus('خطا در زیرنویس'); showToast('⚠️ خطا در دریافت زیرنویس', false); }
    }

    $('load-sub-url-btn').onclick = () => { const url = subUrlInput.value.trim(); if (!url) return; processSubtitleUrl(url, true); };
    $('video-file-input').onchange = (e) => {
        const f = e.target.files[0];
        if (f) {
            switchPlayer(false);
            activeVideoBlobUrl = URL.createObjectURL(f);
            loadVideoSource(activeVideoBlobUrl, false);
            setPlaybackStatus('فایل لود شد');
            document.getElementById('video-modal').classList.add('hidden');
            showToast(`🎬 فایل ${f.name} بارگذاری شد`, true);

            currentRoomState.media = { type: 'file', fileName: f.name, fileSize: f.size };
            broadcast({ type: 'room_media', media: currentRoomState.media });
            parseMkvSubtitles(f);
        }
    };
    $('subtitle-file-input').onchange = (e) => {
        const f = e.target.files[0];
        if (f) {
            if (f.size > 1024 * 1024) { showToast('⚠️ فایل زیرنویس نباید بیشتر از ۱ مگابایت باشد.', false); return; }
            const reader = new FileReader();
            reader.onload = (ev) => {
                const buffer = ev.target.result;
                let rawText = '';
                try {
                    rawText = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
                } catch {
                    try {
                        rawText = new TextDecoder('windows-1256').decode(buffer);
                    } catch {
                        rawText = new TextDecoder().decode(buffer);
                    }
                }
                const vttContent = srtToVtt(rawText);
                // FIX 6.6: sender-side cap matching the receiver's 1 MB limit on 'sync_sub_file'
                // (the raw file is already capped above, but SRT->VTT conversion can grow it).
                // The converted text is measured in bytes, like the receiver measures it.
                const vttBytes = new TextEncoder().encode(vttContent).length;
                if (vttBytes > 1024 * 1024) {
                    document.getElementById('sub-modal').classList.add('hidden');
                    showToast('⚠️ فایل زیرنویس پس از تبدیل بیشتر از ۱ مگابایت شد و ارسال نشد.', false);
                    e.target.value = '';
                    return;
                }
                cleanupSubBlobs();
                const blobUrl = URL.createObjectURL(new Blob([vttContent], { type: 'text/vtt;charset=utf-8' }));
                activeSubBlobUrls.push(blobUrl);
                addSubTrack(blobUrl, 'Local Sub');
                setPlaybackStatus('زیرنویس لود شد');

                document.getElementById('sub-modal').classList.add('hidden');
                showToast('✅ فایل زیرنویس بارگذاری شد', true);

                if (ws && ws.readyState === WebSocket.OPEN) {
                    broadcast({ type: 'sync_sub_file', content: vttContent, name: f.name });
                    showToast('زیرنویس برای همراهان اتاق ارسال شد', false);
                }
            };
            reader.readAsArrayBuffer(f);
            e.target.value = '';
        }
    };

    // Load Video URL: Supports YouTube, HLS (.m3u8), and direct files (mp4/mkv/webm)
    $('load-url-btn').onclick = () => {
        const val = videoUrlInput.value.trim();
        if (!val) return;

        document.getElementById('video-modal').classList.add('hidden');

        const ytMatch = val.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/);

        if (ytMatch) {
            const videoId = ytMatch[1];
            setPlaybackStatus('پخش یوتیوب');
            showToast('✅ در حال بارگذاری یوتیوب...', true);
            switchPlayer(true);
            initYT(videoId);
            currentRoomState.media = { type: 'yt', ytId: videoId };
            broadcast({ type: 'room_media', media: currentRoomState.media });
            broadcast({ type: 'load_yt', id: videoId });
        } else if (val.includes('.m3u8')) {
            switchPlayer(false);
            loadVideoSource(val, true);
            currentRoomState.media = { type: 'url', url: val, isHls: true };
            broadcast({ type: 'room_media', media: currentRoomState.media });
            broadcast({ type: 'load_url', url: val, isHls: true });
            parseMkvSubtitles(val);
        } else {
            setPlaybackStatus('پخش فایل');
            showToast('✅ لینک مستقیم بارگذاری شد', true);
            switchPlayer(false);
            loadVideoSource(val, false);
            currentRoomState.media = { type: 'url', url: val, isHls: false };
            broadcast({ type: 'room_media', media: currentRoomState.media });
            broadcast({ type: 'load_url', url: val, isHls: false });
            parseMkvSubtitles(val);
        }
    };

    const legacyConnectBtn = $('connect-btn');
    if (legacyConnectBtn) {
        legacyConnectBtn.onclick = () => {
            const id = partnerInput?.value?.trim();
            if (id && id !== myId) {
                pendingPartnerId = id;
                setStatus('در حال اتصال...', 'yellow');
                send(id, { type: 'conn_req' });
            }
        };
    }

    const legacyDisconnectBtn = $('disconnect-btn');
    if (legacyDisconnectBtn) {
        legacyDisconnectBtn.onclick = () => {
            broadcast({ type: 'disconnect' });
            resetState();
        };
    }

    chatInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            $('chat-send').click();
        }
    });

    // Keyboard Shortcuts: Space (Play/Pause), Arrows (Seek 5s), F (Fullscreen), M (Mute)
    window.addEventListener('keydown', (e) => {
        const activeTag = document.activeElement ? document.activeElement.tagName.toUpperCase() : '';
        if (['INPUT', 'TEXTAREA', 'EMOJI-PICKER'].includes(activeTag) || document.activeElement?.isContentEditable) {
            return;
        }

        if (e.code === 'Space') {
            e.preventDefault();
            if (isYouTubeMode && ytPlayer?.getPlayerState) {
                const st = ytPlayer.getPlayerState();
                if (st === 1) ytPlayer.pauseVideo();
                else ytPlayer.playVideo();
            } else {
                if (!getPlayerIsPlaying()) playPlayer();
                else pausePlayer();
            }
        } else if (e.code === 'ArrowRight') {
            e.preventDefault();
            seekRelative(5);
        } else if (e.code === 'ArrowLeft') {
            e.preventDefault();
            seekRelative(-5);
        } else if (e.code === 'KeyF') {
            e.preventDefault();
            customFsBtn.click();
        } else if (e.code === 'KeyM') {
            e.preventDefault();
            if (artInstance) {
                artInstance.muted = !artInstance.muted;
                showToast(artInstance.muted ? '🔇 صدا قطع شد' : '🔊 صدا وصل شد', true);
            } else {
                videoPlayer.muted = !videoPlayer.muted;
                showToast(videoPlayer.muted ? '🔇 صدا قطع شد' : '🔊 صدا وصل شد', true);
            }
        }
    });

    function seekRelative(delta) {
        const cur = getPlayerCurrentTime();
        setPlayerTime(Math.max(0, cur + delta));
        if (canControlPlayback()) {
            broadcastLiveClock();
        } else {
            isLiveMode = false;
            if (latestHostClock) {
                const curTime = getPlayerCurrentTime();
                const res = calculateDesync(curTime, latestHostClock.time, latestHostClock.timestamp);
                updateCatchUpUI(true, res.diff);
            }
        }
    }

    // Buffer State Event Listeners
    videoPlayer.addEventListener('waiting', () => {
        if (!isLocalBuffering && ws?.readyState === WebSocket.OPEN) {
            isLocalBuffering = true;
            broadcast({ type: 'user_presence', time: getPlayerCurrentTime(), isBuffering: true, isLive: isLiveMode });
        }
    });

    const handleBufferEnd = () => {
        if (isLocalBuffering && ws?.readyState === WebSocket.OPEN) {
            isLocalBuffering = false;
            broadcast({ type: 'user_presence', time: getPlayerCurrentTime(), isBuffering: false, isLive: isLiveMode });
        }
    };
    videoPlayer.addEventListener('playing', handleBufferEnd);
    videoPlayer.addEventListener('canplay', handleBufferEnd);

    // Watchdog & Periodic Sync loop
    setInterval(() => {
        const curTime = getPlayerCurrentTime();
        const isPlaying = getPlayerIsPlaying();
        const rate = getPlayerPlaybackRate();

        if (isHost) {
            // Events send an immediate tick; this is only the heartbeat (5s playing, 10s paused)
            if (Date.now() - lastClockSentAt >= (isPlaying ? 4900 : 9900)) broadcastLiveClock();
        } else if (latestHostClock) {
            const res = calculateDesync(curTime, latestHostClock);
            const hostStale = latestHostClock.playing && Date.now() - lastClockRecvAt > HOST_STALE_MS;
            if (!isLiveMode) {
                updateCatchUpUI(true, res.diff);
            } else if (hostStale) {
                // No clock for a while: stop extrapolating the host, drop any rate nudge and just wait
                if (isPlaying) syncRate(latestHostClock.rate || 1);
                driftState = SyncCore.newDriftState();
                setPlaybackStatus('در انتظار میزبان...');
            } else if (res.isDetached || (latestHostClock.playing && isPlaying)) {
                // while both are playing the drift controller re-evaluates every second
                applyLiveClock(latestHostClock, false);
            } else {
                updateCatchUpUI(false, 0);
            }
        }
    }, 1000);

    // Regular Presence Broadcast (every 2.5s)
    setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
            const curTime = getPlayerCurrentTime();
            broadcast({
                type: 'user_presence',
                time: curTime,
                isBuffering: isLocalBuffering,
                isLive: isLiveMode
            });
        }
    }, 2500);

    // High precision reaction loop
    setInterval(() => {
        const currentTime = getPlayerCurrentTime();

        pendingReactions.forEach(r => {
            const diff = currentTime - r.time;
            if (!r.played && diff > -1 && diff < 5) {
                spawnReaction(r.emoji);
                r.played = true;
            }
        });

        pendingReactions = pendingReactions.filter(r => !r.played || Math.abs(currentTime - r.time) < 10);
    }, 200);

    const trackInteraction = (kind) => {
        if (isProgrammaticSync(kind)) return;
        lastInteractionTime = Date.now();
        if (canControlPlayback()) {
            broadcastLiveClock();
        }
    };

    const applyPendingNative = () => {
        if (pendingSeekTime !== null && videoPlayer) {
            const target = pendingSeekTime;
            pendingSeekTime = null;
            markProgrammatic('seek');
            videoPlayer.currentTime = target;
        }
    };
    videoPlayer.addEventListener('loadedmetadata', applyPendingNative);
    videoPlayer.addEventListener('canplay', applyPendingNative);

    // Display Room Code in header
    const m3RoomTitle = $('m3-room-title');
    if (m3RoomTitle && currentRoomId) {
        m3RoomTitle.textContent = `اتاق: ${currentRoomId}`;
        m3RoomTitle.title = 'شناسه اتاق (کلیک برای کپی)';
        m3RoomTitle.style.cursor = 'pointer';
        m3RoomTitle.onclick = () => {
            if (navigator.clipboard?.writeText) {
                navigator.clipboard.writeText(currentRoomId);
                showToast(`📋 شناسه اتاق کپی شد: ${currentRoomId}`, true);
            }
        };
    }

    // Mobile background recovery & network reconnect
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            if (!ws || ws.readyState !== WebSocket.OPEN) {
                connect();
            } else {
                if (isHost) broadcastLiveClock(); // tell guests the real position right after a background stretch
                broadcast({ type: 'request_sync' });
            }
        }
    });

    window.addEventListener('online', () => {
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            connect();
        }
    });

    // Auto-initialize Artplayer container on load so player UI is ready
    if (typeof Artplayer !== 'undefined') {
        initArtPlayer('');
    }

    // Connect to signaling server once all listeners & handlers are ready
    connect();

    [['play', 'play'], ['pause', 'pause'], ['seeked', 'seek'], ['ratechange', 'rate']].forEach(([evt, kind]) => videoPlayer.addEventListener(evt, () => {
        if (typeof trackInteraction === 'function') trackInteraction(kind);
    }));
}

// Instant startup on DOMContentLoaded (decoupled from slow/hanging external CDN scripts)
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSyncnemaApp);
} else {
    initSyncnemaApp();
}
