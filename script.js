// Глобальные переменные
let xpRpcAvailable = true; // Флаг доступности XP RPC

const appState = {
    totalPoints: 0,
    history: [],
    savedDays: {},
    adminMultipliers: {},
    currentDate: new Date().toISOString().split('T')[0],
    dailyData: { tasks: {} },
    purchaseHistory: [],
    pendingRewards: [],
    claimedRewardIds: [],
    pendingTasks: [],
    lastSpinAt: null,
    lastXpSpinAt: null,
    pointRollTokens: 0,
    xpRollTokens: 0,
    lastPointTokenDate: null,
    lastXpTokenDate: null,
    levelIcon: '',
    userTitleId: '',
    weeklyBonusId: null,
    weeklyBonusWeek: null,
    x3ButtonActive: false,
    x3ButtonTaskId: null,
    lastX2UsedAt: null,
    lastX3UsedAt: null,
    lastDailyDiscount: null,
    activeDiscount: null, // { itemId: string, percent: number, expiresAt: number }

    // Pair/Role context
    role: null, // 'GAME_DEV' | 'PLAYER'
    pairId: null,
    partnerId: null,
    fcmToken: null, // Firebase FCM token for push notifications

    // RPG-система
    totalXP: 0,
    level: 1,
    achievements: []
};

let pendingRewardClaimInProgress = false;
let achievementRpcAvailable = true;

const DAILY_DISCOUNT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const DISCOUNT_DURATION_MS = 10 * 60 * 1000; // 10 минут на использование скидки
const DISCOUNT_TIERS = [
    { percent: 5, weight: 40 },
    { percent: 10, weight: 30 },
    { percent: 15, weight: 20 },
    { percent: 20, weight: 10 }
];

const X2_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const X3_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

const DEBUG_MODE = (() => {
    try {
        const url = new URL(window.location.href);
        return url.searchParams.get('debug') === '1';
    } catch {
        return false;
    }
})();

const ADMIN_EMAIL = (() => {
    try {
        const fromWindow = (typeof window !== 'undefined' && typeof window.ADMIN_EMAIL === 'string') ? window.ADMIN_EMAIL.trim() : '';
        if (fromWindow) return fromWindow;
    } catch {}
    return 'pep6@list.ru';
})();

let isAdminUser = false;
let adminUsersOverview = [];
let adminPendingOverview = new Map();
let adminSelectedUserId = null;
let adminPendingPollTimer = null;

let realtimeUserDataChannel = null;
let realtimeUserId = null;
let realtimePairsChannel = null;
let realtimePairsAdminId = null;
let adminFormHasFocus = false;
let adminFormDraft = {
    rewardUserId: '',
    rewardPoints: '',
    rewardXp: '',
    rewardDesc: '',
    setBalance: '',
    tokensUserId: '',
    pointTokens: '',
    xpTokens: ''
};

let adminInviteDraft = {
    token: null,
    link: ''
};

async function setupRealtimeForPairs() {
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session?.user?.id) return;

    if (appState.role !== 'GAME_DEV') return;
    if (!isAdminEmail(session.user.email)) return;

    const adminId = session.user.id;
    if (realtimePairsChannel && realtimePairsAdminId === adminId) return;

    try {
        if (realtimePairsChannel) {
            try {
                await window.sb.removeChannel(realtimePairsChannel);
            } catch (_) {
                // ignore
            }
            realtimePairsChannel = null;
        }

        realtimePairsAdminId = adminId;
        realtimePairsChannel = window.sb
            .channel('realtime-pairs-admin-' + adminId)
            .on(
                'postgres_changes',
                {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'pairs',
                    filter: 'admin_id=eq.' + adminId
                },
                async (payload) => {
                    try {
                        const row = payload?.new;
                        if (!row) return;
                        appState.pairId = row.id;
                        appState.partnerId = row.player_id;
                        await saveToSupabase();
                        await showNotificationAndPush('Игрок подключен!', 'success', session.user.id);
                        const activeTab = document.querySelector('.tab-content.active');
                        if (activeTab && activeTab.id === 'admin-tab' && !adminFormHasFocus) {
                            renderAdminPanel();
                        }
                    } catch (e) {
                        console.error('Realtime pairs handler error:', e, payload);
                    }
                }
            )
            .subscribe((status) => {
                if (status === 'SUBSCRIBED') {
                    console.log('✅ Realtime subscribed for pairs(admin):', adminId);
                }
            });
    } catch (e) {
        console.error('Failed to setup realtime pairs subscription:', e);
    }
}

function buildInviteLink(token) {
    const origin = window.location.origin;
    return origin + '/index.html?invite=' + encodeURIComponent(String(token));
}

async function createInviteTokenForAdmin(adminId) {
    try {
        const { data, error } = await window.sb.rpc('create_pair_invite', {
            admin_id_param: adminId
        });
        if (!error && data && (data.token || data.invite_token)) {
            return data.token || data.invite_token;
        }
        if (error && !isMissingRpcError(error)) {
            console.error('RPC create_pair_invite error:', error);
        }
    } catch (e) {
        console.error('RPC create_pair_invite exception:', e);
    }

    const { data, error } = await window.sb
        .from('pair_invites')
        .insert({ admin_id: adminId })
        .select('token')
        .single();

    if (error) {
        console.error('Ошибка создания инвайта:', error);
        throw error;
    }
    return data.token;
}

async function consumeInviteTokenAsPlayer(token) {
    try {
        const { data, error } = await window.sb.rpc('consume_pair_invite', {
            token_param: String(token)
        });
        if (!error && data && (data.pair_id || data.admin_id)) {
            return {
                pairId: data.pair_id || data.pairId || null,
                adminId: data.admin_id || data.adminId || null,
                playerId: data.player_id || data.playerId || null
            };
        }
        if (error && !isMissingRpcError(error)) {
            console.error('RPC consume_pair_invite error:', error);
        }
    } catch (e) {
        console.error('RPC consume_pair_invite exception:', e);
    }

    const { success, session } = await window.authAPI.getSession();
    if (!success || !session?.user?.id) throw new Error('no_session');
    const playerId = session.user.id;

    const { data: invite, error: invErr } = await window.sb
        .from('pair_invites')
        .select('*')
        .eq('token', token)
        .single();

    if (invErr || !invite) throw (invErr || new Error('invite_not_found'));
    if (invite.used_at) throw new Error('invite_used');
    if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) throw new Error('invite_expired');

    const adminId = invite.admin_id;

    const { data: existingPairs, error: existErr } = await window.sb
        .from('pairs')
        .select('*')
        .eq('admin_id', adminId)
        .limit(1);
    if (existErr) throw existErr;
    if (Array.isArray(existingPairs) && existingPairs[0]) {
        return { pairId: existingPairs[0].id, adminId, playerId };
    }

    const { data: created, error: createErr } = await window.sb
        .from('pairs')
        .insert({ admin_id: adminId, player_id: playerId })
        .select('*')
        .single();
    if (createErr) throw createErr;

    await window.sb
        .from('pair_invites')
        .update({ used_by: playerId, used_at: new Date().toISOString() })
        .eq('token', token);

    return { pairId: created.id, adminId, playerId };
}

async function handleInviteLinkIfPresent() {
    try {
        const url = new URL(window.location.href);
        const invite = url.searchParams.get('invite');
        if (!invite) return false;

        const { success, session } = await window.authAPI.getSession();
        if (!success || !session?.user?.id) return false;

        if (appState.role !== 'PLAYER') {
            appState.role = 'PLAYER';
            await saveToSupabase();
        }

        showNotification('Подключение к GAME DEV…', 'info');
        const res = await consumeInviteTokenAsPlayer(invite);
        if (res?.pairId && res?.adminId) {
            appState.pairId = res.pairId;
            appState.partnerId = res.adminId;
            await saveToSupabase();

            url.searchParams.delete('invite');
            window.history.replaceState({}, document.title, url.toString());

            showNotification('Связка создана!', 'success');
            return true;
        }
        showNotification('Не удалось подключиться по инвайту', 'error');
        return true;
    } catch (e) {
        console.error('handleInviteLinkIfPresent error:', e);
        showNotification('Ошибка инвайта: ' + (e?.message || 'unknown'), 'error');
        return true;
    }
}

async function setupRealtimeForCurrentUser() {
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session?.user?.id) return;

    const userId = session.user.id;

    if (realtimeUserDataChannel && realtimeUserId === userId) {
        return;
    }

    try {
        if (realtimeUserDataChannel) {
            try {
                await window.sb.removeChannel(realtimeUserDataChannel);
            } catch (_) {
                // ignore
            }
            realtimeUserDataChannel = null;
        }

        realtimeUserId = userId;

        realtimeUserDataChannel = window.sb
            .channel('realtime-user-data-' + userId)
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'user_data',
                    filter: 'user_id=eq.' + userId
                },
                async (payload) => {
                    try {
                        const next = payload?.new;
                        if (!next) return;

                        appState.totalPoints = next.points_balance || 0;
                        appState.history = Array.isArray(next.daily_tasks) ? next.daily_tasks : [];
                        appState.purchaseHistory = next.purchase_history || [];

                        const settings = next.settings || {};
                        appState.dailyData = settings || { tasks: {} };
                        appState.role = typeof settings.role === 'string' ? settings.role : appState.role;
                        appState.pairId = settings.pairId || appState.pairId;
                        appState.partnerId = settings.partnerId || appState.partnerId;
                        appState.pendingRewards = Array.isArray(settings.pendingRewards) ? settings.pendingRewards : [];
                        appState.claimedRewardIds = Array.isArray(settings.claimedRewardIds) ? settings.claimedRewardIds : [];
                        appState.pointRollTokens = settings.pointRollTokens || 0;
                        appState.xpRollTokens = settings.xpRollTokens || 0;
                        appState.lastPointTokenDate = settings.lastPointTokenDate || null;
                        appState.lastXpTokenDate = settings.lastXpTokenDate || null;
                        appState.levelIcon = settings.levelIcon || '';
                        appState.userTitleId = settings.userTitleId || '';
                        appState.activeDiscount = settings.activeDiscount || null;
                        appState.taskBonusPoints = settings.taskBonusPoints || {};

                        appState.totalXP = next.total_xp || 0;
                        appState.level = next.level || 1;
                        appState.achievements = next.achievements || [];

                        normalizeLevelXp();
                        updatePointsDisplay();
                        updateXPDisplay();
                        renderUserTitleBadge();
                        updateHeaderTitle();
                        updateSpinButton();
                        updateXpSpinButton();

                        await showPendingRewardsIfAny();
                    } catch (e) {
                        console.error('Realtime user_data handler error:', e, payload);
                    }
                }
            )
            .subscribe((status) => {
                if (status === 'SUBSCRIBED') {
                    console.log('✅ Realtime subscribed for user_data:', userId);
                }
            });
    } catch (e) {
        console.error('Failed to setup realtime subscription:', e);
    }
}

// Фоновая музыка
let backgroundMusic = null;
let backgroundMusicReady = false;

function bgmLog(...args) {
    return;
}

function initBackgroundMusic() {
    if (backgroundMusic) return;
    
    backgroundMusic = new Audio('/public/Kansas - Carry On Wayward Son.mp3');
    backgroundMusic.loop = true;
    backgroundMusic.volume = 0.3;
    backgroundMusicReady = false;
    
    // iOS/Safari compatibility
    backgroundMusic.playsInline = true;
    backgroundMusic.load();
    
    // Set up event listeners
    backgroundMusic.addEventListener('canplaythrough', () => {
        backgroundMusicReady = true;
        bgmLog('BGM: Music ready to play');
    });
    
    backgroundMusic.addEventListener('error', (e) => {
        bgmLog('BGM: Error loading music:', e);
        // Try again with the same file (maybe it was a temporary issue)
        setTimeout(() => {
            backgroundMusic.src = '/public/Kansas - Carry On Wayward Son.mp3';
            backgroundMusic.load();
        }, 2000);
    });
    
    // Set initial state to playing (but not actually playing until user interaction)
    window.musicIsPlaying = true;
    updateMusicUI(true);
    
    // Add global click listener for first interaction
    if (!window.musicInteractionAdded) {
        document.addEventListener('click', handleFirstMusicInteraction, { once: true, capture: true });
        document.addEventListener('touchstart', handleFirstMusicInteraction, { once: true, capture: true });
        window.musicInteractionAdded = true;
    }
}

// Handle first user interaction to start music
function handleFirstMusicInteraction(e) {
    // Don't trigger if clicking on the music toggle itself
    if (e.target.closest('#musicToggle')) return;
    
    if (backgroundMusic && backgroundMusicReady && window.musicIsPlaying) {
        attemptPlayMusic();
    }
}

function toggleBackgroundMusic() {
    if (!backgroundMusic) {
        initBackgroundMusic();
        return;
    }
    
    if (window.musicIsPlaying) {
        backgroundMusic.pause();
        window.musicIsPlaying = false;
        updateMusicUI(false);
    } else {
        attemptPlayMusic();
        window.musicIsPlaying = true;
        updateMusicUI(true);
    }
}

// Update music UI
function updateMusicUI(isPlaying) {
    const musicText = document.getElementById('musicText');
    if (musicText) {
        musicText.textContent = isPlaying ? 'MUSIC ON' : 'MUSIC OFF';
        const btn = musicText.closest('.music-toggle-btn');
        if (btn) {
            if (isPlaying) {
                btn.classList.add('playing');
            } else {
                btn.classList.remove('playing');
            }
        }
    }
}

function attemptPlayMusic() {
    const musicBtn = document.getElementById('musicToggle');
    const musicText = document.getElementById('musicText');

    if (!backgroundMusic) return;
    if (musicBtn) musicBtn.disabled = false;
    
    if (backgroundMusic.paused) {
        // ПРИНУДИТЕЛЬНОЕ ВОСПРОИЗВЕДЕНИЕ (внутри клика)
        backgroundMusic.volume = 0.3;
        backgroundMusic.play().then(() => {
            if (musicBtn) musicBtn.classList.add('playing');
            if (musicText) musicText.textContent = 'MUSIC OFF';
            bgmLog('🎵🔊 МУЗЫКА ВКЛЮЧЕНА!');
        }).catch((error) => {
            bgmLog('🔇 Ошибка воспроизведения:', error);
            // Если ещё не докачалось — попробуем как только станет готово
            if (!backgroundMusicReady) {
                const onReadyTryPlay = () => {
                    backgroundMusic.removeEventListener('canplaythrough', onReadyTryPlay);
                    backgroundMusic.play().then(() => {
                        if (musicBtn) musicBtn.classList.add('playing');
                        if (musicText) musicText.textContent = 'MUSIC OFF';
                        bgmLog('🎵 Музыка включена после готовности');
                    }).catch((err2) => {
                        bgmLog('🔇 Всё ещё заблокировано/ошибка:', err2);
                    });
                };
                backgroundMusic.addEventListener('canplaythrough', onReadyTryPlay);
                backgroundMusic.load();
            }
        });
    } else {
        backgroundMusic.pause();
        if (musicBtn) musicBtn.classList.remove('playing');
        if (musicText) musicText.textContent = 'MUSIC ON';
        bgmLog('🔇 Музыка выключена');
    }
}

// Глобальная функция для доступа из HTML
window.toggleBackgroundMusic = toggleBackgroundMusic;
let backgroundUpdateInterval = null;
let lastBackgroundUpdate = 0;

function startBackgroundUpdates() {
    if (backgroundUpdateInterval) {
        clearInterval(backgroundUpdateInterval);
    }
    
    // Обновляем каждые 10 секунд, но с умной проверкой изменений
    backgroundUpdateInterval = setInterval(async () => {
        try {
            const now = Date.now();
            
            // Не обновляем если прошло мало времени
            if (now - lastBackgroundUpdate < 8000) return;
            
            console.log('🔄 Проверка изменений...');
            
            // Сохраняем текущее состояние для сравнения
            const prevPoints = appState.totalPoints || 0;
            const prevXP = appState.totalXP || 0;
            const prevLevel = appState.level || 1;
            const prevPointTokens = appState.pointRollTokens || 0;
            const prevXpTokens = appState.xpRollTokens || 0;
            const prevHistoryLength = appState.history ? appState.history.length : 0;
            const prevPendingTasks = appState.pendingTasks ? appState.pendingTasks.length : 0;
            
            await loadFromSupabase();
            
            // Проверяем реальные изменения
            const newPoints = appState.totalPoints || 0;
            const newXP = appState.totalXP || 0;
            const newLevel = appState.level || 1;
            const newPointTokens = appState.pointRollTokens || 0;
            const newXpTokens = appState.xpRollTokens || 0;
            const newHistoryLength = appState.history ? appState.history.length : 0;
            const newPendingTasks = appState.pendingTasks ? appState.pendingTasks.length : 0;
            
            const hasChanges = (
                newPoints > prevPoints ||
                newXP > prevXP ||
                newLevel > prevLevel ||
                newPointTokens > prevPointTokens ||
                newXpTokens > prevXpTokens ||
                newHistoryLength > prevHistoryLength ||
                newPendingTasks !== prevPendingTasks
            );
            
            if (hasChanges) {
                console.log('✅ Обнаружены изменения! Обновляем интерфейс...');
                
                // Обновляем только если есть реальные изменения
                updatePointsDisplay();
                updateXPDisplay();
                updateSpinButton();
                updateXpSpinButton();
                renderDailyTasks();
                renderHistory();
                
                if (newPointTokens > prevPointTokens || newXpTokens > prevXpTokens) {
                    console.log('🎁 Новые токены! POINT:', prevPointTokens, '->', newPointTokens, 'XP:', prevXpTokens, '->', newXpTokens);
                }
                
                if (newPendingTasks < prevPendingTasks) {
                    console.log('✅ Задача одобрена админом!');
                }
            } else {
                console.log('📭 Нет изменений, пропускаем обновление');
            }
            
            lastBackgroundUpdate = now;
            
        } catch (error) {
            console.error('Ошибка фонового обновления:', error);
        }
    }, 10000); // 10 секунд с умной проверкой
}

function stopBackgroundUpdates() {
    if (backgroundUpdateInterval) {
        clearInterval(backgroundUpdateInterval);
        backgroundUpdateInterval = null;
    }
}

const IS_MOBILE = (() => {
    try {
        return window.matchMedia && window.matchMedia('(max-width: 600px)').matches;
    } catch {
        return false;
    }
})();

if (IS_MOBILE && !DEBUG_MODE) {
    try {
        console.log = () => {};
    } catch {}
}

let _renderDailyTasksRaf = null;
let _renderHistoryRaf = null;

let activeTabId = 'daily';

function setActiveTabId(id) {
    activeTabId = String(id || 'daily');
}

function isTabActive(id) {
    return activeTabId === String(id);
}

function scheduleRenderDailyTasks() {
    if (_renderDailyTasksRaf) return;
    _renderDailyTasksRaf = requestAnimationFrame(() => {
        _renderDailyTasksRaf = null;
        if (!isTabActive('daily')) return;
        renderDailyTasksNow();
    });
}

function scheduleRenderHistory() {
    if (_renderHistoryRaf) return;
    _renderHistoryRaf = requestAnimationFrame(() => {
        _renderHistoryRaf = null;
        if (!isTabActive('history')) return;
        renderHistoryNow();
    });
}

function renderDailyTasks() {
    if (!isTabActive('daily')) return;
    scheduleRenderDailyTasks();
}

function renderHistory() {
    if (!isTabActive('history')) return;
    scheduleRenderHistory();
}

function withTimeout(promise, ms, label = 'request') {
    const timeout = new Promise((_, reject) => {
        setTimeout(() => reject(new Error(label + '_timeout')), ms);
    });
    return Promise.race([promise, timeout]);
}

function isCooldownActive(lastUsedAt, cooldownMs) {
    if (!lastUsedAt) return false;
    const ts = typeof lastUsedAt === 'number' ? lastUsedAt : Date.parse(lastUsedAt);
    if (!Number.isFinite(ts)) return false;
    return (Date.now() - ts) < cooldownMs;
}

 const USER_TITLES = [
     { id: '', label: '' },
     // Balanced unlocks: keep early levels focused (2-3 titles per level)
     { id: 'sleepy_angel', label: '😴👼 მძინარე ანგელოზი', minLevel: 1 },
     { id: 'kind_soul', label: '🤍 კეთილი სული', minLevel: 1 },
     { id: 'gentle_cloud', label: '☁️ ნაზი ღრუბელი', minLevel: 1 },

     { id: 'heaven_ray', label: '🌤️ ციური სხივი', minLevel: 2 },
     { id: 'morning_dew', label: '💧 დილის ნამი', minLevel: 2 },
     { id: 'peace_manifest', label: '🕊️ მშვიდობის მანიფესტი', minLevel: 2 },

     { id: 'little_princess', label: '👧👑 პატარა პრინცესა', minLevel: 3 },
     { id: 'home_queen', label: '🏠👑 სახლის დედოფალი', minLevel: 3 },
     { id: 'sun_ray', label: '☀️ მზის სხივი', minLevel: 3 },

     { id: 'heaven_beauty', label: '✨ ზეციური სილამაზე', minLevel: 4 },
     { id: 'star_girl', label: '⭐ ვარსკვლავური გოგონა', minLevel: 4 },
     { id: 'shining_aura', label: '💫 მბრწყინავი აურა', minLevel: 4 },

     { id: 'winged_wonder', label: '🪽 ფრთიანი საოცრება', minLevel: 5 },
     { id: 'elegance_icon', label: '🖤 ელეგანტურობის ხატი', minLevel: 5 },
     { id: 'gold_crown', label: '👑 ოქროს გვირგვინი', minLevel: 5 },

     { id: 'hearts_ruler', label: '💘 გულების მპყრობელი', minLevel: 6 },
     { id: 'supreme_aesthetics', label: '🪞 უზენაესი ესთეტიკა', minLevel: 6 },
     { id: 'royal_smile', label: '😁👑 სამეფო ღიმილი', minLevel: 6 },

     { id: 'dynasty_pearl', label: '🦪 დინასტიის მარგალიტი', minLevel: 7 },
     { id: 'absolute_ruler', label: '🏰 აბსოლუტური მმართველი', minLevel: 7 },
     { id: 'commanding_angel', label: '😇⚔️ ბრძანებელი ანგელოზი', minLevel: 7 },

     { id: 'flower_fairy', label: '🧚‍♀️🌸 ყვავილების ფერია', minLevel: 8 },
     { id: 'pink_dream', label: '🎀 ვარდისფერი ოცნება', minLevel: 8 },
     { id: 'style_goddess', label: '👠✨ სტილის ქალღმერთი', minLevel: 8 },

     { id: 'aesthetics_muse', label: '🎨 ესთეტიკის მუზა', minLevel: 9 },
     { id: 'diamond_girl', label: '💎 ბრილიანტის გოგო', minLevel: 9 },
     { id: 'living_art', label: '🖼️ ცოცხალი ხელოვნება', minLevel: 9 },

     { id: 'gentle_magnolia', label: '🌺 ნაზი მაგნოლია', minLevel: 10 },
     { id: 'velvet_look', label: '🫧 ხავერდოვანი მზერა', minLevel: 10 },
     { id: 'cozy_expert', label: '🕯️ მყუდროების ექსპერტი', minLevel: 10 },

     { id: 'cat_calm', label: '🐈‍⬛ კატისებრი სიმშვიდე', minLevel: 11 },
     { id: 'smile_generator', label: '😄 ღიმილის გენერატორი', minLevel: 11 },
     { id: 'compliment_magnet', label: '🧲✨ კომპლიმენტების მაგნიტი', minLevel: 11 },

     { id: 'order_mage', label: '🧹 წესრიგის მაგი', minLevel: 12 },
     { id: 'bed_knight', label: '🛡️ ლოგინის რაინდი', minLevel: 12 },
     { id: 'coffee_guru', label: '☕ ყავის გურუ', minLevel: 12 },

     { id: 'vitamin_champion', label: '🍊 ვიტამინების ჩემპიონი', minLevel: 13 },
     { id: 'cosmetic_detective', label: '💄🕵️ კოსმეტიკის დეტექტივი', minLevel: 13 },
     { id: 'nightstand_lord', label: '🪄 ტუმბოს მბრძანებელი', minLevel: 13 },

     { id: 'eternal_beauty', label: '♾️ მარადიული სილამაზე', minLevel: 14 },
     { id: 'happiness_source', label: '🌈 ბედნიერების წყარო', minLevel: 14 },
     { id: 'golden_angel', label: '👼 ოქროსფერი ანგელოზი', minLevel: 14 },

     { id: 'world_center', label: '🌍 სამყაროს ცენტრი', minLevel: 15 },
     { id: 'divine_being', label: '✨ ღვთაებრივი არსება', minLevel: 15 },
     { id: 'love_symbol', label: '💞 სიყვარულის სიმბოლო', minLevel: 15 },
     { id: 'diamond_heart', label: '💎❤️ ბრილიანტის გული', minLevel: 15 },

    { id: 'allpower_fairy', label: '🧚‍♀️ ყოველლისშემძლე ფერია', minLevel: 16 },
    { id: 'true_wonder', label: '🪄 ნამდვილი საოცრება', minLevel: 18 },
    { id: 'ideal_persona', label: '🧿 იდეალური პერსონა', minLevel: 20 },
    { id: 'my_world_queen', label: '👑✨ ჩემი სამყაროს დედოფალი', minLevel: 25 }
];

function updateX3Button() {
    const x3Button = document.getElementById('x3Button');
    if (!x3Button) return;

    if (isCooldownActive(appState.lastX3UsedAt, X3_COOLDOWN_MS)) {
        x3Button.disabled = true;
        x3Button.classList.remove('active');
        x3Button.innerHTML = '<span class="x2-icon">⚡</span><span class="x2-text">cooldown</span>';
        x3Button.title = 'X3 cooldown: 7 დღე გამოყენებიდან';
        return;
    }

    const weekStart = getWeekStartDate(new Date());
    let x3UsesThisWeek = 0;
    if (appState.history && Array.isArray(appState.history)) {
        appState.history.forEach(entry => {
            if (entry && entry.bonus === 'x3') {
                const entryDate = new Date(entry.date);
                if (entryDate >= weekStart) x3UsesThisWeek++;
            }
        });
    }

    const remainingUses = Math.max(0, 1 - x3UsesThisWeek);
    if (remainingUses === 0) {
        x3Button.disabled = true;
        x3Button.classList.remove('active');
        x3Button.innerHTML = '<span class="x2-icon">⚡</span><span class="x2-text">შემდეგ კვირაში</span>';
        x3Button.title = 'X3 ლიმიტი ამოიწურა ამ კვირაში!';
        return;
    }

    if (appState.x3ButtonActive) {
        x3Button.disabled = false;
        x3Button.classList.add('active');
        x3Button.innerHTML = '<span class="x2-icon">⚡</span><span class="x2-text">X3 აქტიურია (1/1)</span>';
        x3Button.title = 'X3 ბონუსი გააქტიურებულია!';
        return;
    }

    x3Button.disabled = false;
    x3Button.classList.remove('active');
    x3Button.innerHTML = '<span class="x2-icon">⚡</span><span class="x2-text">გააქტიურე X3</span>';
    x3Button.title = 'გააქტიურე X3 ბონუსი (1 ჯერ კვირაში)';
}

function showX2ActivatedModal(taskName) {
    if (document.getElementById('x2ActivatedModal')) return;

    const modal = document.createElement('div');
    modal.id = 'x2ActivatedModal';
    modal.className = 'modal';
    modal.style.display = 'block';

    const box = document.createElement('div');
    box.className = 'modal-content';

    box.innerHTML = `
        <div class="modal-header">
            <h3>🔥 X2 გააქტიურდა</h3>
            <button class="modal-close" type="button" id="x2ModalClose">&times;</button>
        </div>
        <div class="modal-body">
            <p class="modal-question">X2 გააქტიურებულია ამ დავალებაზე:</p>
            <div class="modal-item-info">
                <h4>${String(taskName || '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</h4>
                <p>სიის ქვემოთ ნახავ აღნიშნულს: <b>X2</b></p>
            </div>
        </div>
        <div class="modal-footer">
            <button class="modal-btn confirm-btn" type="button" id="x2ModalOk">კარგი</button>
        </div>
    `;

    modal.appendChild(box);
    document.body.appendChild(modal);

    const close = () => {
        const el = document.getElementById('x2ActivatedModal');
        if (el) el.remove();
    };

    const closeBtn = document.getElementById('x2ModalClose');
    if (closeBtn) closeBtn.addEventListener('click', close);
    const okBtn = document.getElementById('x2ModalOk');
    if (okBtn) okBtn.addEventListener('click', close);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) close();
    });
}

function showX3ActivatedModal(taskName) {
    if (document.getElementById('x3ActivatedModal')) return;

    const modal = document.createElement('div');
    modal.id = 'x3ActivatedModal';
    modal.className = 'modal';
    modal.style.display = 'block';

    const box = document.createElement('div');
    box.className = 'modal-content';

    box.innerHTML = `
        <div class="modal-header">
            <h3>⚡ X3 გააქტიურდა</h3>
            <button class="modal-close" type="button" id="x3ModalClose">&times;</button>
        </div>
        <div class="modal-body">
            <p class="modal-question">X3 გააქტიურებულია ამ დავალებაზე:</p>
            <div class="modal-item-info">
                <h4>${String(taskName || '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</h4>
                <p>სიის ქვემოთ ნახავ აღნიშნულს: <b>X3</b></p>
            </div>
        </div>
        <div class="modal-footer">
            <button class="modal-btn confirm-btn" type="button" id="x3ModalOk">კარგი</button>
        </div>
    `;

    modal.appendChild(box);
    document.body.appendChild(modal);

    const close = () => {
        const el = document.getElementById('x3ActivatedModal');
        if (el) el.remove();
    };

    const closeBtn = document.getElementById('x3ModalClose');
    if (closeBtn) closeBtn.addEventListener('click', close);
    const okBtn = document.getElementById('x3ModalOk');
    if (okBtn) okBtn.addEventListener('click', close);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) close();
    });
}

let titleEffectInterval = null;
let titleEffectLayerEl = null;
let lastTitleEffectKey = '';

function ensureTitleEffectLayer() {
    if (titleEffectLayerEl && document.body.contains(titleEffectLayerEl)) return titleEffectLayerEl;
    const el = document.createElement('div');
    el.className = 'title-effect-layer';
    el.id = 'titleEffectLayer';
    document.body.appendChild(el);
    titleEffectLayerEl = el;
    return el;
}

function clearTitleEffectLayer() {
    if (titleEffectInterval) {
        clearInterval(titleEffectInterval);
        titleEffectInterval = null;
     }
     if (titleEffectLayerEl) {
         titleEffectLayerEl.innerHTML = '';
     }
 }

 function getTitleEffectConfig(titleId) {
     const id = String(titleId || '').trim();
     if (!id) return null;

     if (id.includes('heart') || id.includes('hearts') || id.includes('love')) {
         return { emojis: ['💗', '💖', '💞', '💘'], rate: 520, sizeMin: 16, sizeMax: 28 };
     }
     if (id.includes('star') || id.includes('aura') || id.includes('shine') || id.includes('ray') || id.includes('sun')) {
         return { emojis: ['⭐', '✨', '💫', '🌟'], rate: 480, sizeMin: 16, sizeMax: 26 };
     }
     if (id.includes('flower') || id.includes('magnolia') || id.includes('pink') || id.includes('fairy')) {
         return { emojis: ['🌸', '🌺', '🌷', '🦋'], rate: 560, sizeMin: 16, sizeMax: 28 };
     }
     if (id.includes('cloud') || id.includes('dew') || id.includes('calm') || id.includes('peace')) {
         return { emojis: ['☁️', '🕊️', '💧', '🫧'], rate: 620, sizeMin: 14, sizeMax: 24 };
     }
     return { emojis: ['✨', '🌙', '⭐'], rate: 560, sizeMin: 16, sizeMax: 26 };
 }

 function applyUserTitleEffect(titleId) {
     const cfg = getTitleEffectConfig(titleId);
     const isMobile = (window.innerWidth || 0) <= 600;
     const key = cfg ? (JSON.stringify(cfg) + (isMobile ? ':m' : ':d')) : '';

     if (isMobile && !DEBUG_MODE) {
         clearTitleEffectLayer();
         return;
     }
     if (key === lastTitleEffectKey) return;
     lastTitleEffectKey = key;

     clearTitleEffectLayer();
     if (!cfg) return;

     const layer = ensureTitleEffectLayer();
     const scale = isMobile ? 1.65 : 1.25;
     // 200% more particles: 2x density (faster interval + more per tick)
     const baseRate = (cfg.rate || 560);
     const rate = Math.max(140, Math.round(baseRate * (isMobile ? 0.42 : 0.50)));
     const perTick = isMobile ? 3 : 2;
     const opacity = isMobile ? 0.95 : 0.88;

     const spawnOne = () => {
         if (!layer) return;
         const p = document.createElement('div');
         p.className = 'title-effect-particle';

         const emoji = cfg.emojis[Math.floor(Math.random() * cfg.emojis.length)];
         const xvw = Math.random() * 100;
         const driftBase = (Math.random() * 140) - 70;
         const drift = driftBase * scale;
         const sizeBase = cfg.sizeMin + Math.random() * (cfg.sizeMax - cfg.sizeMin);
         const size = sizeBase * scale;
         const rot = (Math.random() * 120) - 60;
         const dur = (5.2 + Math.random() * 4.8) * (isMobile ? 0.92 : 1);

         p.textContent = emoji;
         p.style.left = xvw + 'vw';
         p.style.fontSize = size + 'px';
         p.style.setProperty('--x', drift + 'px');
         p.style.setProperty('--rot', rot + 'deg');
         p.style.setProperty('--dur', dur + 's');
         p.style.setProperty('--op', String(opacity));

         layer.appendChild(p);
         setTimeout(() => {
             if (p && p.parentNode) p.parentNode.removeChild(p);
         }, Math.ceil(dur * 1000) + 350);
     };

     const spawn = () => {
         for (let i = 0; i < perTick; i++) spawnOne();
     };

     spawn();
     titleEffectInterval = setInterval(spawn, rate);
 }

 function syncLevelAvatarSize() {
     const avatar = document.getElementById('userLevelIcon');
     if (!avatar) return;
     const stats = document.querySelector('.rpg-wrap .rpg-stats');
     if (!stats) return;
     const h = stats.offsetHeight || 0;
     if (!h) return;
     const size = h;
     avatar.style.width = size + 'px';
     avatar.style.height = size + 'px';
 }

 function bindAvatarAutoResizeOnce() {
     if (bindAvatarAutoResizeOnce.bound) return;
     bindAvatarAutoResizeOnce.bound = true;

     let t = null;
     window.addEventListener('resize', () => {
         if (t) clearTimeout(t);
         t = setTimeout(() => {
             syncLevelAvatarSize();
         }, 120);
     });
 }

 function getAvailableUserTitles() {
     const lvl = Number(appState.level) || 1;
     return USER_TITLES.filter(t => !t.minLevel || lvl >= t.minLevel);
 }

 function getUserTitleLabelById(id) {
     const s = String(id || '').trim();
     const found = USER_TITLES.find(t => t.id === s);
     return found ? (found.label || '') : '';
 }

 function ensureUserTitleBadge() {
     const el = document.getElementById('userTitleBadge');
     return el || null;
 }

 function closeUserTitlePicker() {
     const modal = document.getElementById('userTitleModal');
     if (modal) modal.remove();
 }

 async function openUserTitlePicker() {
    if (document.getElementById('userTitleModal')) return;

     const modal = document.createElement('div');
     modal.id = 'userTitleModal';
     modal.className = 'modal';
     modal.style.display = 'block';

     const box = document.createElement('div');
    box.className = 'modal-content title-picker-modal';

    const lvl = Number(appState.level) || 1;
    const allTitles = USER_TITLES.filter(t => t.id);
    const selected = String(appState.userTitleId || '').trim();

    box.innerHTML = `
        <div class="modal-header">
            <h3>ტიტული (Level: ${lvl})</h3>
            <button class="modal-close" type="button" id="titleModalClose">&times;</button>
        </div>
        <div class="modal-body">
            <div class="title-picker-list" id="titlePickerList"></div>
        </div>
         <div class="modal-footer">
             <button class="modal-btn cancel-btn" type="button" id="titleClearBtn">წაშლა</button>
             <button class="modal-btn confirm-btn" type="button" id="titleCancelBtn">დახურვა</button>
         </div>
     `;

     modal.appendChild(box);
     document.body.appendChild(modal);

     const list = document.getElementById('titlePickerList');
    if (list) {
        allTitles.forEach(t => {
            const minLevel = Number(t.minLevel) || 1;
            const locked = lvl < minLevel;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'title-picker-item' + (t.id === selected ? ' selected' : '') + (locked ? ' locked' : '');
            btn.textContent = locked ? (t.label + ' 🔒') : t.label;

            btn.addEventListener('click', async () => {
                if (locked) {
                    showNotification('გაიხსნება Level: ' + minLevel, 'info');
                    return;
                }
                appState.userTitleId = t.id;
                renderUserTitleBadge();
                await saveToSupabase();
                closeUserTitlePicker();
            });

            list.appendChild(btn);
        });
    }

     const closeBtn = document.getElementById('titleModalClose');
     if (closeBtn) closeBtn.addEventListener('click', closeUserTitlePicker);

     const cancelBtn = document.getElementById('titleCancelBtn');
     if (cancelBtn) cancelBtn.addEventListener('click', closeUserTitlePicker);

     const clearBtn = document.getElementById('titleClearBtn');
     if (clearBtn) {
         clearBtn.addEventListener('click', async () => {
             appState.userTitleId = '';
             renderUserTitleBadge();
             await saveToSupabase();
             closeUserTitlePicker();
         });
     }

     modal.addEventListener('click', (e) => {
         if (e.target === modal) closeUserTitlePicker();
     });
 }

 async function renderUserTitleBadge() {
     const el = ensureUserTitleBadge();
     if (!el) return;

     const label = getUserTitleLabelById(appState.userTitleId);
     const isEmpty = !String(label).trim();
     el.classList.toggle('is-empty', isEmpty);
     el.textContent = isEmpty ? '＋ ტიტული' : label;
     el.title = isEmpty ? 'დააჭირე ტიტულის ასარჩევად' : 'ტიტულის შეცვლა';

     applyUserTitleEffect(appState.userTitleId);

     if (!el.dataset.bound) {
         el.dataset.bound = '1';
         const open = async () => {
             await openUserTitlePicker();
         };
         el.addEventListener('click', open);
         el.addEventListener('keydown', (e) => {
             if (e.key === 'Enter' || e.key === ' ') {
                 e.preventDefault();
                 open();
             }
         });
         el.setAttribute('role', 'button');
         el.setAttribute('tabindex', '0');
     }
 }

// Основные данные приложения с категориями
const taskCategories = {
    cleaning: {
        name: "� დასუფთავება",
        icon: "fa-broom",
        tasks: [
            { id: 1, name: "Wash dishes (min 5)", points: 3 }, // Unlimited
            { id: 2, name: "Take out trash (min 3 bags)", points: 2 }, // Unlimited
            { id: 3, name: "Go to shop", points: 3 }, // Unlimited
            { id: 4, name: "Go to dentist", points: 20 }, // Unlimited
            { id: 5, name: "Wash floors", points: 10, maxPerWeek: 5 },
            { id: 6, name: "Sweep floors", points: 8, maxPerWeek: 5 },
            { id: 7, name: "Dust from shelves", points: 7, maxPerWeek: 5 },
            { id: 8, name: "Water all plants", points: 5, maxPerWeek: 2 },
            { id: 9, name: "Clean toilet", points: 15, maxPerWeek: 1 },
            { id: 10, name: "Clean fridge", points: 10, maxPerWeek: 1 },
            { id: 11, name: "Wash windows (min 5)", points: 10, maxPerWeek: 10 },
            { id: 12, name: "Clean all mirrors", points: 6, maxPerWeek: 3 }
        ]
    },
    personal: {
        name: "🧼 პირადი მოვლა",
        icon: "fa-shower",
        tasks: [
            { id: 13, name: "Take shower", points: 5, maxPerWeek: 3 },
            { id: 14, name: "Drink 1.5L water", points: 1.5, maxPerDay: 1 },
            { id: 15, name: "Cook simple dish", points: 5, maxPerDay: 3 },
            { id: 16, name: "Pet carry", points: 2, maxPerDay: 2 },
            { id: 17, name: "No internet (1 hr)", points: 1, maxPerDay: 10 },
            { id: 18, name: "Brush teeth", points: 5, maxPerDay: 2 },
            { id: 19, name: "Make coffee", points: 1, maxPerDay: 3 },
            { id: 20, name: "Go to hospital", points: 20, maxPer6Months: 1 }
        ]
    }
};

const DAILY_SPIN_PRIZES = [
    { label: '1 pt', points: 1, xp: 0, weight: 20 },
    { label: '5 pt', points: 5, xp: 0, weight: 15 },
    { label: '10 pt', points: 10, xp: 0, weight: 10 },
    { label: '20 pt', points: 20, xp: 0, weight: 5 },
    { label: '30 pt', points: 30, xp: 0, weight: 3 },
    { label: '50 pt', points: 50, xp: 0, weight: 2 },
    { label: '100 pt', points: 100, xp: 0, weight: 1 },
    { label: '💎 500 pt', points: 500, xp: 0, weight: 0.5, isJackpot: true }
];

const XP_SPIN_PRIZES = [
    { label: '10 xp', points: 0, xp: 10, weight: 20 },
    { label: '20 xp', points: 0, xp: 20, weight: 20 },
    { label: '50 xp', points: 0, xp: 50, weight: 15 },
    { label: '100 xp', points: 0, xp: 100, weight: 10 },
    { label: '200 xp', points: 0, xp: 200, weight: 5 },
    { label: '300 xp', points: 0, xp: 300, weight: 2 },
    { label: '500 xp', points: 0, xp: 500, weight: 1 },
    { label: '🏆 1000 xp', points: 0, xp: 1000, weight: 0.1, isJackpot: true }
];

function getTodayIsoDate() {
    return new Date().toISOString().split('T')[0];
}

function buildGeorgianCompliments() {
    const fixed = [
        'შენ საოცრად გამოიყურები',
        'ნამდვილი ანგელოზი ხარ',
        'შენი ღიმილი სამყაროს ანათებს',
        'შენ ძალიან ძლიერი ხარ',
        'შენ ძალიან ნიჭიერი ხარ',
        'შენ გარშემო ყველაფერი უკეთესდება',
        'შენთან ყოფნა სიხარულია',
        'შენ უნიკალური ხარ',
        'შენ განსაკუთრებული ენერგია გაქვს',
        'შენ იმსახურებ საუკეთესოს',
        'შენი სითბო გულს ათბობს',
        'შენ ბუნებრივად ლამაზი ხარ',
        'შენ საოცრად გონიერად ფიქრობ',
        'შენ შთამაგონებელი ხარ',
        'შენთან ყველაფერი შესაძლებელია',
        'შენ მშვიდი ძალა გაქვს',
        'შენ საოცრად სასიამოვნო ხარ',
        'შენ ძალიან თბილი ადამიანი ხარ',
        'შენ ძალიან მაგარი ხარ',
        'საოცარი ხარ, თვალისმომჭრელი ხარ, ყველაზე ლამაზი ხარ, ანათებ, აჯადოებ ყველაფერს, შეუდარებელი ხარ, შენი ღიმილი სამყაროს ათბობს, ნამდვილი ფერია ხარ, უნაკლო ხარ, ყოველთვის განსაკუთრებულად გამოიყურები, შენი სილამაზე მაოცებს, საუკეთესო ხარ, ნამდვილი პრინცესა ხარ, გონიერი და ლამაზი ხარ, შენი ხმა სიმშვიდეს მგვრის, ყველაზე თბილი ხარ, შენი მზერა მაჯადოებს, დახვეწილი ხარ, საოცარი ენერგია გაქვს, ნამდვილი ხელოვნება ხარ, საოცრად კეთილი ხარ, შენი სილამაზე უსაზღვროა, იდეალური ხარ, ყველი დღე შენით მშვენიერია, ბრწყინვალე ხარ, ნამდვილი ალქაჯი ხარ (მაგიური), შენი გული ოქროსია, ყოველთვის მაოცებ, საოცრად ნაზი ხარ, შენი სურნელი მაგიჟებს, შენი გამოჩენა დღეს აფერადებს, ყველაზე მომხიბვლელი ხარ, შენი სტილი უნიკალურია, შენი თვალები ვარსკვლავებივით კაშკაშებენ, ნამდვილი საგანძური ხარ, შენი ღიმილი ყველაზე ძვირფასია, მუდამ ფორმაში ხარ, ყველაზე ჭკვიანი და ლამაზი ხარ, საოცრად მიმზიდველი ხარ, ნამდვილი ანგელოზი ხარ, ყველასგან გამორჩეული ხარ, შენი დანახვა ყოველთვის მიხარია, შენი ხასიათი საოცარია, სრულყოფილება ხარ, შენი სილამაზე სულს მიმშვიდებს, ნამდვილი მზის სხივი ხარ, ყველაზე ძვირფასი ხარ, შენი სიცილი ყველაზე ლამაზი ხმაა, უბრალოდ საოცარი ხარ,ჩემო საოცარო, ჩემო თვალისმომჭრელო, ჩემო ბამბუკო, ჩემო პატარა ალქაჯო, ჩემო ბუ, ჩემო მშვენიერო, ჩემო ანათებავ, ჩემო შეუდარებელო, ჩემო ნამდვილო ფერია, ჩემო უნაკლო, ჩემო პრინცესა, ჩემო გონიერო, ჩემო თბილო, ჩემო დახვეწილო, ჩემო საოცარო ენერგიავ, ჩემო ხელოვნებავ, ჩემო ოქროს გულო, ჩემო ნაზო, ჩემო სურნელოვანო, ჩემო მომხიბვლელო, ჩემო ვარსკვლავო, ჩემო საგანძურო, ჩემო ჭკვიანო, ჩემო მიმზიდველო, ჩემო ანგელოზო, ჩემო გამორჩეულო, ჩემო სრულყოფილებავ, ჩემო მზის სხივო, ჩემო ძვირფასო, ჩემო ერთადერთო, ჩემო სიხარულო, ჩემო ბედნიერებავ, ჩემო მაგიურო ალქაჯო, ჩემო კაშკაშა ბამბუკო, ჩემო ტკბილო ბუ'
    ];

    const starts = [
        'შენ'
    ];

    const adjectives = [
        'ლამაზი',
        'საოცარი',
        'უნიკალური',
        'განსაკუთრებული',
        'შთამაგონებელი',
        'ნიჭიერი',
        'ძალიან ძლიერი',
        'კეთილი',
        'ბრწყინვალე',
        'მომხიბვლელი',
        'შეუდარებელი'
    ];

    const endings = [
        'ხარ',
        'ხარ, და ეს იგრძნობა',
        'ხარ — და ეს მშვენიერია',
        'ხარ და ყველას აძლიერებ'
    ];

    const out = fixed.slice();
    const maxLen = 34;

    for (const s of starts) {
        for (const a of adjectives) {
            for (const e of endings) {
                const candidate = `${s} ${a} ${e}`;
                if (candidate.length <= maxLen) {
                    out.push(candidate);
                }
                if (out.length >= 520) break;
            }
            if (out.length >= 520) break;
        }
        if (out.length >= 520) break;
    }

    // Заполняем до 500 короткими, чтобы не ломать мобильный заголовок
    let i = 0;
    while (out.length < 500) {
        const base = fixed[i % fixed.length];
        if (base.length <= maxLen) out.push(base);
        i += 1;
        if (i > 5000) break;
    }

    // На всякий случай, если fixed очень длинные
    while (out.length < 500) {
        out.push('შენ საუკეთესო ხარ');
    }

    return out.slice(0, 500);
}

function pickComplimentForThisLoad(list) {
    if (!Array.isArray(list) || list.length === 0) return 'შენ საუკეთესო ხარ';
    const idx = Math.floor(Math.random() * list.length);
    return list[idx];
}

function updateHeaderTitle() {
    const titleEl = document.getElementById('appTitle');
    if (!titleEl) return;

    const base = '<i class="fas fa-coins"></i> ქულების ტრეკერი';
    if ((appState.level || 1) < 2) {
        titleEl.innerHTML = base;
        return;
    }

    const compliments = buildGeorgianCompliments();
    const text = pickComplimentForThisLoad(compliments);
    titleEl.innerHTML = `<i class="fas fa-coins"></i> ${text}`;
}

function countApprovedTasksToday() {
    const today = getTodayIsoDate();
    if (!Array.isArray(appState.history)) return 0;
    return appState.history.filter(e =>
        e &&
        e.type === 'task' &&
        (e.adminApproved === true || e.adminApproved === 'true') &&
        typeof e.date === 'string' &&
        e.date.startsWith(today)
    ).length;
}

function countApprovedTasksOnDate(isoDate) {
    if (!isoDate) return 0;
    if (!Array.isArray(appState.history)) return 0;
    return appState.history.filter(e =>
        e &&
        e.type === 'task' &&
        (e.adminApproved === true || e.adminApproved === 'true') &&
        typeof e.date === 'string' &&
        e.date.startsWith(isoDate)
    ).length;
}

function getIsoDateDaysAgo(daysAgo) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (Number(daysAgo) || 0));
    return d.toISOString().split('T')[0];
}

async function maybeGrantLvl3StreakReward() {
    const lvl = Number(appState.level) || 1;
    if (lvl < 3) return;

    if (!appState.dailyData || typeof appState.dailyData !== 'object') {
        appState.dailyData = { tasks: {} };
    }
    if (!appState.dailyData.passives || typeof appState.dailyData.passives !== 'object') {
        appState.dailyData.passives = {};
    }

    const d0 = getIsoDateDaysAgo(0);
    const d1 = getIsoDateDaysAgo(1);
    const d2 = getIsoDateDaysAgo(2);

    const lastAwardDate = appState.dailyData.passives.lvl3StreakLastAwardDate;
    if (lastAwardDate === d0 || lastAwardDate === d1 || lastAwardDate === d2) return;

    const ok0 = countApprovedTasksOnDate(d0) >= 3;
    const ok1 = countApprovedTasksOnDate(d1) >= 3;
    const ok2 = countApprovedTasksOnDate(d2) >= 3;
    if (!(ok0 && ok1 && ok2)) return;

    appState.dailyData.passives.lvl3StreakLastAwardDate = d0;

    appState.totalPoints = Math.round(Number(appState.totalPoints) || 0);
    appState.totalPoints += 10;

    appState.history.unshift({
        description: 'ბონუსი: 3 დავალება 3 დღე ზედიზედ',
        points: 10,
        date: new Date().toISOString(),
        type: 'bonus',
        bonus: 'lvl3_streak'
    });

    updatePointsDisplay();
    await addXP(200, 'lvl3_streak');
    showNotification('ბონუსი: +10 pts და +200 XP', 'success');

    updateStreakStatus();
}

function getSpinCooldownMs() {
    return 24 * 60 * 60 * 1000;
}

function getXpSpinCooldownMs() {
    return 24 * 60 * 60 * 1000;
}

function canSpinNow() {
    // Проверяем есть ли токены
    if (appState.pointRollTokens > 0) {
        return { ok: true, reason: 'token', tokens: appState.pointRollTokens };
    }
    
    // Альтернативно: проверяем старые условия (3 задания + кулдаун)
    const approvedToday = countApprovedTasksToday();
    if (approvedToday >= 3 && (!appState.lastSpinAt || Date.now() - new Date(appState.lastSpinAt).getTime() >= getSpinCooldownMs())) {
        return { ok: true, reason: 'tasks', approvedToday };
    }
    
    return { ok: false, reason: 'no_tokens_or_tasks', approvedToday, tokens: appState.pointRollTokens };
}

function canXpSpinNow() {
    // Проверяем есть ли токены
    if (appState.xpRollTokens > 0) {
        return { ok: true, reason: 'token', tokens: appState.xpRollTokens };
    }
    
    // Альтернативно: проверяем старые условия (5 заданий + кулдаун)
    const approvedToday = countApprovedTasksToday();
    if (approvedToday >= 5 && (!appState.lastXpSpinAt || Date.now() - new Date(appState.lastXpSpinAt).getTime() >= getXpSpinCooldownMs())) {
        return { ok: true, reason: 'tasks', approvedToday };
    }
    
    return { ok: false, reason: 'no_tokens_or_tasks', approvedToday, tokens: appState.xpRollTokens };
}

function pickWeightedPrize() {
    const total = DAILY_SPIN_PRIZES.reduce((s, p) => s + (Number(p.weight) || 0), 0);
    let r = Math.random() * total;
    for (const p of DAILY_SPIN_PRIZES) {
        r -= (Number(p.weight) || 0);
        if (r <= 0) return p;
    }
    return DAILY_SPIN_PRIZES[0];
}

function pickWeightedXpPrize() {
    const total = XP_SPIN_PRIZES.reduce((s, p) => s + (Number(p.weight) || 0), 0);
    let r = Math.random() * total;
    for (const p of XP_SPIN_PRIZES) {
        r -= (Number(p.weight) || 0);
        if (r <= 0) return p;
    }
    return XP_SPIN_PRIZES[0];
}

function updateSpinButton() {
    const btn = document.getElementById('spinButton');
    if (!btn) return;
    const status = canSpinNow();
    btn.disabled = !status.ok;
    
    if (status.ok) {
        if (status.reason === 'token') {
            btn.title = `POINT ROLL: ${status.tokens} токенов доступно`;
            btn.innerHTML = `<span class="x2-icon">🎡</span><span class="x2-text">POINT ROLL (${status.tokens})</span>`;
        } else {
            btn.title = 'POINT ROLL: Доступно по заданиям';
            btn.innerHTML = `<span class="x2-icon">🎡</span><span class="x2-text">POINT ROLL</span>`;
        }
        btn.style.opacity = '1';
        btn.style.cursor = 'pointer';
    } else {
        btn.title = `POINT ROLL: Нет токенов. Нужно 3 задания в день (${status.approvedToday}/3)`;
        btn.innerHTML = `<span class="x2-icon">🎡</span><span class="x2-text">POINT ROLL (0)</span>`;
        btn.style.opacity = '0.6';
        btn.style.cursor = 'not-allowed';
    }
}

function updateXpSpinButton() {
    const btn = document.getElementById('xpSpinButton');
    if (!btn) return;
    const status = canXpSpinNow();
    btn.disabled = !status.ok;
    
    if (status.ok) {
        if (status.reason === 'token') {
            btn.title = `XP ROLL: ${status.tokens} токенов доступно`;
            btn.innerHTML = `<span class="x2-icon">🎯</span><span class="x2-text">XP ROLL (${status.tokens})</span>`;
        } else {
            btn.title = 'XP ROLL: Доступно по заданиям';
            btn.innerHTML = `<span class="x2-icon">🎯</span><span class="x2-text">XP ROLL</span>`;
        }
        btn.style.opacity = '1';
        btn.style.cursor = 'pointer';
    } else {
        btn.title = `XP ROLL: Нет токенов. Нужно 5 заданий в день (${status.approvedToday}/5)`;
        btn.innerHTML = `<span class="x2-icon">🎯</span><span class="x2-text">XP ROLL (0)</span>`;
        btn.style.opacity = '0.6';
        btn.style.cursor = 'not-allowed';
    }
}

function openSpinModal() {
    if (document.getElementById('spinModal')) return;

    const modal = document.createElement('div');
    modal.id = 'spinModal';
    modal.style.position = 'fixed';
    modal.style.top = '0';
    modal.style.left = '0';
    modal.style.width = '100%';
    modal.style.height = '100%';
    modal.style.background = 'rgba(0,0,0,0.6)';
    modal.style.zIndex = '100000';
    modal.style.display = 'flex';
    modal.style.alignItems = 'center';
    modal.style.justifyContent = 'center';

    const box = document.createElement('div');
    box.style.background = 'white';
    box.style.borderRadius = '16px';
    box.style.padding = '18px';
    box.style.width = '92%';
    box.style.maxWidth = '420px';
    box.style.boxShadow = '0 18px 40px rgba(0,0,0,0.35)';

    box.innerHTML = `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
            <div style="font-weight:900; font-size:18px;">🎡 POINT ROLL</div>
            <button id="spinCloseBtn" style="border:none; background:transparent; font-size:22px; cursor:pointer;">×</button>
        </div>
        <div style="margin-top:12px; display:flex; justify-content:center;">
            <canvas id="spinCanvas" width="320" height="320" style="border-radius:50%; background:#fff;"></canvas>
        </div>
        <div style="margin-top:12px; display:flex; gap:10px;">
            <button id="spinStartBtn" style="flex:1; padding:12px; border:none; border-radius:12px; background:#ffb300; font-weight:900; cursor:pointer;">SPIN</button>
        </div>
        <div id="spinResult" style="margin-top:10px; text-align:center; color:#333; font-weight:700;"></div>
    `;

    modal.appendChild(box);
    document.body.appendChild(modal);

    const close = () => {
        modal.remove();
    };

    const closeBtn = document.getElementById('spinCloseBtn');
    if (closeBtn) closeBtn.addEventListener('click', close);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) close();
    });

    const canvas = document.getElementById('spinCanvas');
    const size = Math.max(220, Math.min(320, Math.floor(Math.min(window.innerWidth || 320, 480) * 0.78)));
    if (canvas) {
        canvas.width = size;
        canvas.height = size;
        canvas.style.width = size + 'px';
        canvas.style.height = size + 'px';
    }
    const ctx = canvas.getContext('2d');
    const center = canvas.width / 2;
    const radius = center - 8;

    const drawWheel = (angle = 0) => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const segCount = DAILY_SPIN_PRIZES.length;
        const segAngle = (Math.PI * 2) / segCount;

        for (let i = 0; i < segCount; i++) {
            const start = angle + i * segAngle;
            const end = start + segAngle;
            ctx.beginPath();
            ctx.moveTo(center, center);
            ctx.arc(center, center, radius, start, end);
            ctx.closePath();
            ctx.fillStyle = i % 2 === 0 ? '#fff3cd' : '#ffe082';
            ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,0.08)';
            ctx.stroke();

            ctx.save();
            ctx.translate(center, center);
            ctx.rotate(start + segAngle / 2);
            ctx.textAlign = 'right';
            ctx.fillStyle = '#222';
            ctx.font = 'bold 13px Arial';
            ctx.fillText(DAILY_SPIN_PRIZES[i].label, radius - 14, 5);
            ctx.restore();
        }

        ctx.beginPath();
        ctx.moveTo(center, 8);
        ctx.lineTo(center - 12, 32);
        ctx.lineTo(center + 12, 32);
        ctx.closePath();
        ctx.fillStyle = '#ff3b30';
        ctx.fill();
    };

    drawWheel(0);

    const startBtn = document.getElementById('spinStartBtn');
    const resultEl = document.getElementById('spinResult');

    if (startBtn) {
        startBtn.addEventListener('click', async () => {
            const status = canSpinNow();
            if (!status.ok) {
                if (status.reason === 'no_tokens_or_tasks') {
                    showNotification(`POINT ROLL: Нет токенов. Нужно 3 задания в день (${status.approvedToday}/3)`, 'error');
                }
                return;
            }

            startBtn.disabled = true;
            if (resultEl) resultEl.textContent = '';
            playSfx('spin');

            const prize = pickWeightedPrize();
            console.log('Колесо фортуны: выпал приз', prize);
            const segCount = DAILY_SPIN_PRIZES.length;
            const segAngle = (Math.PI * 2) / segCount;
            const idx = DAILY_SPIN_PRIZES.indexOf(prize);

            const spins = 6;
            const targetCenterAngle = idx * segAngle + segAngle / 2;
            // Canvas 0 rad points to the right (3 o'clock). Our pointer is at the top (12 o'clock) => -PI/2.
            // We rotate so that the chosen segment's center aligns with the pointer.
            const target = (Math.PI * 2) * spins - (Math.PI / 2) - targetCenterAngle;

            const start = performance.now();
            const duration = 2600;
            const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

            const animate = async (ts) => {
                const t = Math.min(1, (ts - start) / duration);
                const eased = easeOutCubic(t);
                const angle = target * eased;
                drawWheel(angle);
                if (t < 1) {
                    requestAnimationFrame(animate);
                } else {
                    playSfx('win');

                    // Добавляем очки с проверкой
                    if (prize.points && prize.points > 0) {
                        console.log('Колесо фортуны: начисляем', prize.points, 'очков');
                        appState.totalPoints = parseFloat(appState.totalPoints) || 0;
                        appState.totalPoints += prize.points;
                        console.log('Новый баланс:', appState.totalPoints);
                    } else if (prize.points < 0) {
                        console.log('Колесо фортуны: вычитаем', Math.abs(prize.points), 'очков');
                        appState.totalPoints = parseFloat(appState.totalPoints) || 0;
                        appState.totalPoints += prize.points; // prize.points уже отрицательный
                        console.log('Новый баланс:', appState.totalPoints);
                    }

                    if (prize.xp > 0) {
                        await addXP(prize.xp, 'daily_spin');
                    }

                    appState.history.unshift({
                        description: 'Daily Spin: ' + prize.label,
                        points: Math.abs(prize.points || 0),
                        date: new Date().toISOString(),
                        type: 'admin'
                    });

                    appState.lastSpinAt = new Date().toISOString();
                    
                    // Списываем токен если использовался
                    if (status.reason === 'token') {
                        appState.pointRollTokens--;
                        console.log('POINT ROLL: списан токен, осталось:', appState.pointRollTokens);
                    }
                    
                    updatePointsDisplay();
                    updateSpinButton();
                    await saveToSupabase();

                    if (resultEl) {
                        resultEl.textContent = 'შენ მოიგე: ' + prize.label;
                    }

                    startBtn.disabled = false;
                }
            };

            requestAnimationFrame(animate);
        });
    }
}

function openXpSpinModal() {
    if (document.getElementById('xpSpinModal')) return;

    const modal = document.createElement('div');
    modal.id = 'xpSpinModal';
    modal.style.position = 'fixed';
    modal.style.top = '0';
    modal.style.left = '0';
    modal.style.width = '100%';
    modal.style.height = '100%';
    modal.style.background = 'rgba(0,0,0,0.6)';
    modal.style.zIndex = '100000';
    modal.style.display = 'flex';
    modal.style.alignItems = 'center';
    modal.style.justifyContent = 'center';

    const box = document.createElement('div');
    box.style.background = 'white';
    box.style.borderRadius = '16px';
    box.style.padding = '18px';
    box.style.width = '92%';
    box.style.maxWidth = '420px';
    box.style.boxShadow = '0 18px 40px rgba(0,0,0,0.35)';

    box.innerHTML = `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
            <div style="font-weight:900; font-size:18px;">🎯 XP ROLL</div>
            <button id="xpSpinCloseBtn" style="border:none; background:transparent; font-size:22px; cursor:pointer;">×</button>
        </div>
        <div style="margin-top:12px; display:flex; justify-content:center;">
            <canvas id="xpSpinCanvas" width="320" height="320" style="border-radius:50%; background:#fff;"></canvas>
        </div>
        <div style="margin-top:12px; display:flex; gap:10px;">
            <button id="xpSpinStartBtn" style="flex:1; padding:12px; border:none; border-radius:12px; background:#4CAF50; font-weight:900; cursor:pointer;">SPIN</button>
        </div>
        <div id="xpSpinResult" style="margin-top:10px; text-align:center; color:#333; font-weight:700;"></div>
    `;

    modal.appendChild(box);
    document.body.appendChild(modal);

    const close = () => {
        modal.remove();
    };

    const closeBtn = document.getElementById('xpSpinCloseBtn');
    if (closeBtn) closeBtn.addEventListener('click', close);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) close();
    });

    const canvas = document.getElementById('xpSpinCanvas');
    const size = Math.max(220, Math.min(320, Math.floor(Math.min(window.innerWidth || 320, 480) * 0.78)));
    if (canvas) {
        canvas.width = size;
        canvas.height = size;
        canvas.style.width = size + 'px';
        canvas.style.height = size + 'px';
    }
    const ctx = canvas.getContext('2d');
    const center = canvas.width / 2;
    const radius = center - 8;

    const drawXpWheel = (angle = 0) => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const segCount = XP_SPIN_PRIZES.length;
        const segAngle = (Math.PI * 2) / segCount;

        for (let i = 0; i < segCount; i++) {
            const start = angle + i * segAngle;
            const end = start + segAngle;
            ctx.beginPath();
            ctx.moveTo(center, center);
            ctx.arc(center, center, radius, start, end);
            ctx.closePath();
            ctx.fillStyle = i % 2 === 0 ? '#e8f5e9' : '#a5d6a7';
            ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,0.08)';
            ctx.stroke();

            ctx.save();
            ctx.translate(center, center);
            ctx.rotate(start + segAngle / 2);
            ctx.textAlign = 'right';
            ctx.fillStyle = '#222';
            ctx.font = 'bold 13px Arial';
            ctx.fillText(XP_SPIN_PRIZES[i].label, radius - 14, 5);
            ctx.restore();
        }

        ctx.beginPath();
        ctx.moveTo(center, 8);
        ctx.lineTo(center - 12, 32);
        ctx.lineTo(center + 12, 32);
        ctx.closePath();
        ctx.fillStyle = '#4CAF50';
        ctx.fill();
    };

    drawXpWheel(0);

    const startBtn = document.getElementById('xpSpinStartBtn');
    const resultEl = document.getElementById('xpSpinResult');

    if (startBtn) {
        startBtn.addEventListener('click', async () => {
            const status = canXpSpinNow();
            if (!status.ok) {
                if (status.reason === 'no_tokens_or_tasks') {
                    showNotification(`XP ROLL: Нет токенов. Нужно 5 заданий в день (${status.approvedToday}/5)`, 'error');
                }
                return;
            }

            startBtn.disabled = true;
            if (resultEl) resultEl.textContent = '';
            playSfx('spin');

            const prize = pickWeightedXpPrize();
            console.log('XP ROLL: выпал приз', prize);
            const segCount = XP_SPIN_PRIZES.length;
            const segAngle = (Math.PI * 2) / segCount;
            const idx = XP_SPIN_PRIZES.indexOf(prize);

            const spins = 6;
            const targetCenterAngle = idx * segAngle + segAngle / 2;
            const target = (Math.PI * 2) * spins - (Math.PI / 2) - targetCenterAngle;

            const start = performance.now();
            const duration = 2600;
            const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

            const animate = async (ts) => {
                const t = Math.min(1, (ts - start) / duration);
                const eased = easeOutCubic(t);
                const angle = target * eased;
                drawXpWheel(angle);
                if (t < 1) {
                    requestAnimationFrame(animate);
                } else {
                    playSfx('win');

                    if (prize.xp > 0) {
                        console.log('XP ROLL: начисляем', prize.xp, 'XP');
                        await addXP(prize.xp, 'xp_spin');
                        console.log('Новый уровень:', appState.level, 'XP:', appState.totalXP);
                    }

                    appState.history.unshift({
                        description: 'XP Roll: ' + prize.label,
                        points: 0,
                        xp: prize.xp || 0,
                        date: new Date().toISOString(),
                        type: 'admin'
                    });

                    appState.lastXpSpinAt = new Date().toISOString();
                    
                    // Списываем токен если использовался
                    if (status.reason === 'token') {
                        appState.xpRollTokens--;
                        console.log('XP ROLL: списан токен, осталось:', appState.xpRollTokens);
                    }
                    
                    updatePointsDisplay();
                    updateXPDisplay();
                    updateXpSpinButton();
                    await saveToSupabase();

                    if (resultEl) {
                        resultEl.textContent = 'შენ მოიგე: ' + prize.label;
                    }

                    startBtn.disabled = false;
                }
            };

            requestAnimationFrame(animate);
        });
    }
}

async function fetchMyPendingTasks() {
    try {
        const { data, error } = await window.sb.rpc('get_my_pending_tasks');
        if (error) {
            if (!isMissingRpcError(error)) {
                console.error('Ошибка RPC get_my_pending_tasks:', error);
            }
            return [];
        }
        return Array.isArray(data) ? data : [];
    } catch (e) {
        console.error('Ошибка вызова RPC get_my_pending_tasks:', e);
        return [];
    }
}

async function submitTaskForReview(payload) {
    try {
        const { data, error } = await window.sb.rpc('submit_task_for_review', payload);
        if (error) {
            if (!isMissingRpcError(error)) {
                console.error('Ошибка RPC submit_task_for_review:', error);
            }
            showNotification('შემოწმებაზე გაგზავნა ვერ მოხერხდა', 'error');
            return null;
        }
        return data;
    } catch (e) {
        console.error('Ошибка вызова RPC submit_task_for_review:', e);
        showNotification('შემოწმებაზე გაგზავნა ვერ მოხერხდა', 'error');
        return null;
    }
}

async function cancelPendingTask(pendingTaskId) {
    try {
        const { data, error } = await window.sb.rpc('cancel_pending_task', {
            pending_task_id_param: pendingTaskId
        });
        if (error) {
            if (!isMissingRpcError(error)) {
                console.error('Ошибка RPC cancel_pending_task:', error);
            }
            showNotification('მოთხოვნის გაუქმება ვერ მოხერხდა', 'error');
            return false;
        }
        if (data && data.success === false) {
            showNotification('მოთხოვნის გაუქმება ვერ მოხერხდა', 'error');
            return false;
        }
        return true;
    } catch (e) {
        console.error('Ошибка вызова RPC cancel_pending_task:', e);
        showNotification('მოთხოვნის გაუქმება ვერ მოხერხდა', 'error');
        return false;
    }
}

async function refreshMyPendingTasks() {
    const rows = await fetchMyPendingTasks();
    appState.pendingTasks = rows;
    return rows;
}

async function fetchPendingTasksOverview() {
    if (!isAdminUser) return [];
    try {
        const { data, error } = await window.sb.rpc('get_pending_tasks_overview');
        if (error) {
            if (!isMissingRpcError(error)) {
                console.error('Ошибка RPC get_pending_tasks_overview:', error);
            }
            return [];
        }
        return Array.isArray(data) ? data : [];
    } catch (e) {
        console.error('Ошибка вызова RPC get_pending_tasks_overview:', e);
        return [];
    }
}

async function fetchPendingTasksForUser(targetUserId) {
    if (!isAdminUser) return [];
    try {
        const { data, error } = await window.sb.rpc('get_pending_tasks_for_user', {
            target_user_id_param: targetUserId
        });
        if (error) {
            if (!isMissingRpcError(error)) {
                console.error('Ошибка RPC get_pending_tasks_for_user:', error);
            }
            return [];
        }
        return Array.isArray(data) ? data : [];
    } catch (e) {
        console.error('Ошибка вызова RPC get_pending_tasks_for_user:', e);
        return [];
    }
}

async function fetchUserDailyTasksForAdmin(targetUserId) {
    if (!isAdminUser) return [];
    try {
        const { data, error } = await window.sb.rpc('admin_get_user_daily_tasks', {
            target_user_id_param: targetUserId
        });
        if (error) {
            if (!isMissingRpcError(error)) {
                console.error('Ошибка RPC admin_get_user_daily_tasks:', error);
            }
            return [];
        }
        return Array.isArray(data) ? data : [];
    } catch (e) {
        console.error('Ошибка вызова RPC admin_get_user_daily_tasks:', e);
        return [];
    }
}

async function openAdminHistoryModal(targetUserId) {
    if (!isAdminUser) return;
    const uid = String(targetUserId || '').trim();
    if (!uid) return;

    try {
        // 1) Prefer RPC (bypasses RLS in a controlled way if configured)
        const viaRpc = await fetchUserDailyTasksForAdmin(uid);
        if (Array.isArray(viaRpc) && viaRpc.length) {
            showAdminUserHistoryModal(uid, viaRpc);
            return;
        }

        // 2) Fallback: direct read (often blocked by RLS for other users)
        const { data, error } = await window.sb
            .from('user_data')
            .select('daily_tasks')
            .eq('user_id', uid)
            .limit(1);

        if (error) {
            console.error('Ошибка загрузки истории пользователя:', error);
            showNotification('ისტორიის ჩატვირთვა ვერ მოხერხდა', 'error');
            return;
        }

        const firstRow = Array.isArray(data) && data.length ? data[0] : null;
        const rows = (firstRow && Array.isArray(firstRow.daily_tasks)) ? firstRow.daily_tasks : [];
        if (!rows.length) {
            showNotification('ისტორია ცარიელია ან არ გაქვს წვდომა (RLS/RPC)', 'error');
        }
        showAdminUserHistoryModal(uid, rows);
    } catch (e) {
        console.error('Ошибка загрузки истории пользователя:', e);
        showNotification('ისტორიის ჩატვირთვა ვერ მოხერხდა', 'error');
    }
}

function showAdminUserHistoryModal(targetUserId, historyRows) {
    if (document.getElementById('adminUserHistoryModal')) return;

    const modal = document.createElement('div');
    modal.id = 'adminUserHistoryModal';
    modal.style.position = 'fixed';
    modal.style.top = '0';
    modal.style.left = '0';
    modal.style.width = '100%';
    modal.style.height = '100%';
    modal.style.background = 'rgba(0,0,0,0.6)';
    modal.style.zIndex = '100000';
    modal.style.display = 'flex';
    modal.style.alignItems = 'center';
    modal.style.justifyContent = 'center';

    const box = document.createElement('div');
    box.style.background = 'white';
    box.style.borderRadius = '14px';
    box.style.padding = '18px';
    box.style.maxWidth = '820px';
    box.style.width = '92%';
    box.style.maxHeight = '85vh';
    box.style.overflow = 'auto';
    box.style.boxShadow = '0 18px 40px rgba(0,0,0,0.35)';

    const rows = Array.isArray(historyRows) ? historyRows : [];
    const alias = (adminUsersOverview.find(x => String(x.user_id) === String(targetUserId))?.alias) || '';
    const title = alias ? `${alias} — история` : 'История пользователя';
    const subtitle = String(targetUserId || '');

    const renderEntry = (e) => {
        const type = e?.type ? String(e.type) : '';
        const date = e?.date ? String(e.date) : '';
        const desc = e?.description ? String(e.description) : (e?.taskName ? String(e.taskName) : '');
        const points = (typeof e?.points !== 'undefined') ? `pts: ${e.points}` : '';
        const xp = (typeof e?.xp !== 'undefined') ? `XP: ${e.xp}` : '';
        const extra = [points, xp].filter(Boolean).join(', ');
        return `
            <div style="padding:10px 12px; border-top:1px solid rgba(0,0,0,0.06);">
                <div style="display:flex; justify-content:space-between; gap:10px;">
                    <div style="font-weight:800; color:#111;">${desc || '(без описания)'}</div>
                    <div style="color:#666; font-size:12px; white-space:nowrap;">${date}</div>
                </div>
                <div style="color:#666; font-size:12px; margin-top:4px;">${type}${extra ? ' — ' + extra : ''}</div>
            </div>
        `;
    };

    box.innerHTML = `
        <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:12px;">
            <div>
                <div style="font-weight:900; font-size:16px;">${title}</div>
                <div style="color:#666; font-size:12px; margin-top:2px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;">${subtitle}</div>
            </div>
            <button id="closeAdminUserHistoryBtn" style="padding:8px 12px; background:#111; color:#fff; border:none; border-radius:10px; cursor:pointer;">Закрыть</button>
        </div>
        <div style="height:1px; background: rgba(0,0,0,0.08); margin: 12px 0;"></div>
        <div style="border:1px solid rgba(0,0,0,0.08); border-radius:12px; overflow:hidden; background:#fff;">
            ${rows.length ? rows.map(renderEntry).join('') : '<div style="padding:12px; color:#666;">История пустая</div>'}
        </div>
    `;

    modal.appendChild(box);
    document.body.appendChild(modal);

    const closeBtn = document.getElementById('closeAdminUserHistoryBtn');
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            const m = document.getElementById('adminUserHistoryModal');
            if (m) m.remove();
        });
    }

    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            const m = document.getElementById('adminUserHistoryModal');
            if (m) m.remove();
        }
    });
}

async function adminApprovePendingTask(pendingTaskId, comment) {
    if (!isAdminUser) return false;
    try {
        const { data, error } = await window.sb.rpc('admin_approve_task', {
            pending_task_id_param: pendingTaskId,
            admin_comment_param: String(comment || '')
        });
        if (error) {
            if (!isMissingRpcError(error)) {
                console.error('Ошибка RPC admin_approve_task:', error);
            }
            showNotification('დადასტურება ვერ მოხერხდა', 'error');
            return false;
        }
        if (data && data.success === false) {
            showNotification('დადასტურება ვერ მოხერხდა', 'error');
            return false;
        }
        return true;
    } catch (e) {
        console.error('Ошибка вызова RPC admin_approve_task:', e);
        showNotification('დადასტურება ვერ მოხერხდა', 'error');
        return false;
    }
}

async function adminRejectPendingTask(pendingTaskId, comment) {
    if (!isAdminUser) return false;
    try {
        const { data, error } = await window.sb.rpc('admin_reject_task', {
            pending_task_id_param: pendingTaskId,
            admin_comment_param: String(comment || '')
        });
        if (error) {
            if (!isMissingRpcError(error)) {
                console.error('Ошибка RPC admin_reject_task:', error);
            }
            showNotification('უარყოფა ვერ მოხერხდა', 'error');
            return false;
        }
        if (data && data.success === false) {
            showNotification('უარყოფა ვერ მოხერხდა', 'error');
            return false;
        }
        return true;
    } catch (e) {
        console.error('Ошибка вызова RPC admin_reject_task:', e);
        showNotification('უარყოფა ვერ მოხერხდა', 'error');
        return false;
    }
}

function hideAdminUiIfNeeded() {
    const adminTabBtn = document.querySelector('.tab-btn[data-tab="admin"]');
    const adminTab = document.getElementById('admin-tab');
    if (!isAdminUser) {
        if (adminTabBtn) adminTabBtn.style.display = 'none';
        if (adminTab) adminTab.style.display = 'none';
    } else {
        if (adminTabBtn) adminTabBtn.style.display = '';
    }
}

async function grantPendingRewardToUser(targetUserId, points, xp, description) {
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session) return false;

    if (!isAdminEmail(session.user.email)) {
        showNotification('ადმინის წვდომა არ გაქვს', 'error');
        return false;
    }

    const reward = {
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        points: Math.round(Number(points) || 0),
        xp: Math.round(Number(xp) || 0),
        description: String(description || ''),
        created_at: new Date().toISOString(),
        from: ADMIN_EMAIL
    };

    try {
        const { data: rpcData, error: rpcError } = await window.sb
            .rpc('grant_pending_reward', {
                target_user_id_param: targetUserId,
                points_param: reward.points,
                xp_param: reward.xp,
                description_param: reward.description
            });

        if (!rpcError) {
            showNotification('ჯილდო გაიგზავნა მომხმარებელთან', 'success');
            return true;
        }

        if (!isMissingRpcError(rpcError)) {
            console.error('Ошибка RPC grant_pending_reward:', rpcError, rpcData);
            showNotification('ჯილდოს გაგზავნა ვერ მოხერხდა (RPC)', 'error');
            return false;
        }

        showNotification('სერვერზე აკლია grant_pending_reward RPC', 'error');
    } catch (e) {
        console.error('Ошибка вызова RPC grant_pending_reward:', e);
    }

    const { data: existing, error: readError } = await window.sb
        .from('user_data')
        .select('settings')
        .eq('user_id', targetUserId)
        .single();

    if (readError) {
        console.error('Ошибка чтения user_data для награды:', readError);
        showNotification('მომხმარებელი ვერ მოიძებნა ან წვდომა არ გაქვს', 'error');
        return false;
    }

    const settings = existing?.settings || {};
    const pendingRewards = Array.isArray(settings.pendingRewards) ? settings.pendingRewards.slice() : [];
    pendingRewards.push(reward);

    const { error: writeError } = await window.sb
        .from('user_data')
        .update({ settings: { ...settings, pendingRewards } })
        .eq('user_id', targetUserId);

    if (writeError) {
        console.error('Ошибка выдачи награды (update чужой строки):', writeError);
        showNotification('ჯილდოს გაცემა ვერ მოხერხდა (RLS). საჭიროა სერვერული ფუნქცია/RPC.', 'error');
        return false;
    }

    showNotification('ჯილდო გაიგზავნა მომხმარებელთან', 'success');
    return true;
}

async function showPendingRewardsIfAny() {
    if (!appState.pendingRewards || appState.pendingRewards.length === 0) return;
    showPendingRewardsModal();
}
 
function showPendingRewardsModal() {
    if (document.getElementById('pendingRewardModal')) return;

    const reward = appState.pendingRewards[0];
    if (!reward) return;

    const modal = document.createElement('div');
    modal.id = 'pendingRewardModal';
    modal.style.position = 'fixed';
    modal.style.top = '0';
    modal.style.left = '0';
    modal.style.width = '100%';
    modal.style.height = '100%';
    modal.style.background = 'rgba(0,0,0,0.6)';
    modal.style.zIndex = '100000';
    modal.style.display = 'flex';
    modal.style.alignItems = 'center';
    modal.style.justifyContent = 'center';

    const box = document.createElement('div');
     box.style.background = 'white';
     box.style.borderRadius = '14px';
     box.style.padding = '22px';
     box.style.maxWidth = '420px';
     box.style.width = '92%';
     box.style.boxShadow = '0 18px 40px rgba(0,0,0,0.35)';

     box.innerHTML = `
         <h2 style="margin:0 0 10px 0; color:#764ba2;">🎁 გილოცავ!</h2>
         <p style="margin:0 0 10px 0; color:#333; font-weight:600;">შენ მიიღე ჯილდო:</p>
         <div style="margin: 10px 0; padding: 12px; background:#f8f9ff; border:1px solid #e6e8ff; border-radius: 12px;">
             <div style="font-weight:800; color:#222; margin-bottom:6px;">+${reward.points} pts, +${reward.xp} XP</div>
             <div style="color:#555;">${reward.description || ''}</div>
         </div>
         <button id="claimPendingRewardBtn" class="claim-button">მიღება</button>
     `;

    modal.appendChild(box);
    document.body.appendChild(modal);

    const btn = document.getElementById('claimPendingRewardBtn');
    if (btn) {
        btn.addEventListener('click', async () => {
            btn.disabled = true;
            try {
                await claimNextPendingReward();
            } finally {
                const modalNow = document.getElementById('pendingRewardModal');
                if (modalNow) btn.disabled = false;
            }
        });
    }
 }

 async function claimPendingRewardViaRpc(rewardId) {
     try {
         const { data, error } = await window.sb.rpc('claim_pending_reward', {
             reward_id_param: String(rewardId || '')
         });
         if (error) {
             if (!isMissingRpcError(error)) {
                 console.error('Ошибка RPC claim_pending_reward:', error, data);
             }
             return { ok: false, missingRpc: isMissingRpcError(error) };
         }
         if (data && data.success === false) {
             return { ok: false, missingRpc: false, data };
         }
         return { ok: true, missingRpc: false, data };
     } catch (e) {
         console.error('Ошибка вызова RPC claim_pending_reward:', e);
         return { ok: false, missingRpc: false };
     }
 }

 async function claimNextPendingReward() {
     if (pendingRewardClaimInProgress) return;

     const reward = appState.pendingRewards && appState.pendingRewards[0];
     if (!reward) return;

     const rewardId = String(reward.id || '').trim();
     if (rewardId) {
         if (!Array.isArray(appState.claimedRewardIds)) appState.claimedRewardIds = [];
         if (appState.claimedRewardIds.includes(rewardId)) {
             appState.pendingRewards = appState.pendingRewards.slice(1);
             await saveToSupabase();
             const modal = document.getElementById('pendingRewardModal');
             if (modal) modal.remove();
             if (appState.pendingRewards.length > 0) showPendingRewardsModal();
             return;
         }
     }

     pendingRewardClaimInProgress = true;

     try {
         // Prefer atomic server-side claim (prevents double-claim)
         if (rewardId) {
             const res = await claimPendingRewardViaRpc(rewardId);
             if (res.ok) {
                 const modal = document.getElementById('pendingRewardModal');
                 if (modal) modal.remove();
                 await loadFromSupabase();

                 updatePointsDisplay();
                 updateXPDisplay();

                 // If backend RPC didn't actually remove the reward from settings yet,
                 // mark it claimed locally so UI doesn't get stuck showing it.
                 const stillPending = appState.pendingRewards && appState.pendingRewards[0] && String(appState.pendingRewards[0].id || '') === rewardId;
                 if (stillPending) {
                     if (!Array.isArray(appState.claimedRewardIds)) appState.claimedRewardIds = [];
                     if (!appState.claimedRewardIds.includes(rewardId)) {
                         appState.claimedRewardIds.push(rewardId);
                     }
                     appState.pendingRewards = appState.pendingRewards.slice(1);
                     await saveToSupabase();
                 }

                 updateHeaderTitle();

                 showNotification('ჯილდო მიღებულია', 'success');
                 return;
             }
             // If RPC exists but returned logical error, stop here
             if (!res.missingRpc) {
                 showNotification('ჯილდოს მიღება ვერ მოხერხდა', 'error');
                 return;
             }
         }

         if (typeof appState.totalPoints !== 'number') {
             appState.totalPoints = parseFloat(appState.totalPoints) || 0;
         }
         appState.totalPoints += Number(reward.points) || 0;
         updatePointsDisplay();

         const xpAmount = Number(reward.xp) || 0;
         if (xpAmount > 0) {
             await addXP(xpAmount, 'admin_reward');
         } else {
             await saveToSupabase();
         }

         appState.history.unshift({
             description: `ადმინის ჯილდო: ${reward.description || ''}`,
             points: Math.abs(Number(reward.points) || 0),
             date: new Date().toISOString(),
             type: 'admin'
         });

         if (rewardId) {
             if (!Array.isArray(appState.claimedRewardIds)) appState.claimedRewardIds = [];
             if (!appState.claimedRewardIds.includes(rewardId)) {
                 appState.claimedRewardIds.push(rewardId);
             }
         }

         appState.pendingRewards = appState.pendingRewards.slice(1);
         await saveToSupabase();

         updateHeaderTitle();
         renderHistory();

         const modal = document.getElementById('pendingRewardModal');
         if (modal) modal.remove();

         if (appState.pendingRewards.length > 0) {
             showPendingRewardsModal();
         }
     } finally {
         pendingRewardClaimInProgress = false;
     }
 }

// Получаем все задачи в плоском массиве для совместимости
const tasks = [];
Object.values(taskCategories).forEach(category => {
    tasks.push(...category.tasks);
});

 let audioCtx;

 function isAdminEmail(email) {
    const admin = String(ADMIN_EMAIL || '').trim().toLowerCase();
    if (!admin) return false;
    return String(email || '').trim().toLowerCase() === admin;
}

async function ensureRoleSelected() {
    if (appState.role === 'GAME_DEV' || appState.role === 'PLAYER') return;

    const choice = prompt('Выбери роль:\n1 - GAME DEV (Админ)\n2 - PLAYER (Игрок)');
    if (choice === null) return;

    const role = String(choice).trim() === '1' ? 'GAME_DEV' : (String(choice).trim() === '2' ? 'PLAYER' : null);
    if (!role) {
        showNotification('Некорректный выбор роли', 'error');
        return;
    }

    appState.role = role;
    await saveToSupabase();
}

async function resolvePairContext() {
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session?.user?.id) return;

    const myId = session.user.id;

    if (!appState.role) return;

    const by = appState.role === 'GAME_DEV' ? 'admin_id' : 'player_id';
    const { data, error } = await window.sb
        .from('pairs')
        .select('*')
        .eq(by, myId)
        .order('created_at', { ascending: false })
        .limit(1);

    if (error) {
        console.error('Ошибка загрузки пары:', error);
        return;
    }

    const row = Array.isArray(data) ? data[0] : null;
    if (row) {
        appState.pairId = row.id;
        appState.partnerId = appState.role === 'GAME_DEV' ? row.player_id : row.admin_id;
        await saveToSupabase();
        return;
    }

    // No pair yet.
    // For single-pair system we rely on invite link/QR flow (PLAYER consumes, pair is created server-side).
    appState.pairId = null;
    appState.partnerId = null;
    await saveToSupabase();
}

 function isMissingRpcError(error) {
     if (!error) return false;
     if (error.status === 404) return true;
     if (error.code === 'PGRST202') return true;
     if (typeof error.message === 'string' && (error.message.includes('Could not find the function') || error.message.includes('404'))) {
         return true;
     }
     return false;
 }

function playSfx(type) {
    try {
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        
        // Мобильные устройства: принудительно разблокируем AudioContext
        if (audioCtx.state === 'suspended') {
            audioCtx.resume().then(() => {
                console.log('🔊 AudioContext разблокирован для мобильного устройства');
                playSfxSound(type);
            }).catch(err => {
                console.warn('🔇 Не удалось разблокировать AudioContext:', err);
            });
        } else {
            playSfxSound(type);
        }
    } catch (error) {
        console.warn('🔇 Ошибка звука:', error);
    }
}

function playSfxSound(type) {
    try {
        const now = audioCtx.currentTime;

        const playTone = (freq, startOffset, duration, peak = 0.35, wave = 'triangle') => {
            const t0 = now + startOffset;
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = wave;
            osc.frequency.setValueAtTime(freq, t0);
            gain.gain.setValueAtTime(0.0001, t0);
            gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.start(t0);
            osc.stop(t0 + duration + 0.02);
        };

        const playNoiseBurst = (startOffset, duration, peak = 0.28) => {
            const t0 = now + startOffset;
            const sampleRate = audioCtx.sampleRate;
            const buffer = audioCtx.createBuffer(1, Math.floor(sampleRate * duration), sampleRate);
            const data = buffer.getChannelData(0);
            for (let i = 0; i < data.length; i++) {
                data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
            }

            const src = audioCtx.createBufferSource();
            src.buffer = buffer;

            const filter = audioCtx.createBiquadFilter();
            filter.type = 'highpass';
            filter.frequency.setValueAtTime(700, t0);

            const gain = audioCtx.createGain();
            gain.gain.setValueAtTime(0.0001, t0);
            gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

            src.connect(filter);
            filter.connect(gain);
            gain.connect(audioCtx.destination);
            src.start(t0);
            src.stop(t0 + duration + 0.02);
        };

        if (type === 'spin') {
            playTone(220, 0.00, 0.18, 0.16, 'sine');
            playTone(260, 0.08, 0.18, 0.14, 'sine');
            playTone(300, 0.16, 0.18, 0.12, 'sine');
            playNoiseBurst(0.00, 0.08, 0.10);
        } else if (type === 'win') {
            playTone(880, 0.00, 0.16, 0.22, 'triangle');
            playTone(1320, 0.05, 0.14, 0.18, 'triangle');
            playTone(1760, 0.09, 0.12, 0.14, 'triangle');
        } else if (type === 'purchase') {
            playTone(740, 0.00, 0.12, 0.34, 'triangle');
            playTone(1040, 0.06, 0.12, 0.30, 'triangle');
            playTone(1320, 0.12, 0.16, 0.28, 'sine');
        } else if (type === 'task_complete') {
            playTone(660, 0.00, 0.10, 0.30, 'square');
            playTone(880, 0.06, 0.10, 0.26, 'square');
            playTone(990, 0.12, 0.12, 0.22, 'triangle');
        } else if (type === 'achievement') {
            playNoiseBurst(0.00, 0.06, 0.22);
            playTone(523.25, 0.06, 0.18, 0.22, 'triangle');
            playTone(659.25, 0.06, 0.18, 0.18, 'triangle');
            playTone(783.99, 0.12, 0.18, 0.14, 'triangle');
        } else if (type === 'level_up') {
            playTone(523.25, 0.00, 0.12, 0.25, 'sine');
            playTone(659.25, 0.08, 0.12, 0.22, 'sine');
            playTone(783.99, 0.16, 0.12, 0.18, 'sine');
        } else if (type === 'error') {
            playNoiseBurst(0.00, 0.08, 0.15);
            playTone(110, 0.00, 0.12, 0.20, 'sawtooth');
        } else {
            playTone(440, 0.00, 0.12, 0.25, 'sine');
        }
    } catch (e) {
        console.log('SFX error:', e);
    }
}

function setAdminNewBadge(count) {
    const adminTabBtn = document.querySelector('.tab-btn[data-tab="admin"]');
    if (!adminTabBtn) return;

    let badge = adminTabBtn.querySelector('#adminNewBadge');
    if (!badge) {
        badge = document.createElement('span');
        badge.id = 'adminNewBadge';
        badge.style.marginLeft = '8px';
        badge.style.padding = '2px 8px';
        badge.style.borderRadius = '999px';
        badge.style.fontSize = '12px';
        badge.style.fontWeight = '800';
        badge.style.background = '#ff3b30';
        badge.style.color = 'white';
        badge.style.display = 'none';
        adminTabBtn.appendChild(badge);
    }

    const n = Number(count) || 0;
    if (n > 0) {
        badge.textContent = 'NEW ' + n;
        badge.style.display = 'inline-block';
    } else {
        badge.style.display = 'none';
    }
}

async function refreshAdminPendingOverview() {
    if (!isAdminUser) return;

    const rows = await fetchPendingTasksOverview();
    const map = new Map();
    let total = 0;

    rows.forEach(r => {
        const uid = r.user_id;
        const cnt = Number(r.pending_count) || 0;
        total += cnt;
        map.set(String(uid), {
            pendingCount: cnt,
            newestCreatedAt: r.newest_created_at
        });
    });

    adminPendingOverview = map;
    setAdminNewBadge(total);

    const activeTab = document.querySelector('.tab-content.active');
    if (activeTab && activeTab.id === 'admin-tab' && !adminFormHasFocus) {
        renderAdminPanel();
    }
}

async function fetchUsersOverview() {
    if (!isAdminUser) return [];
    try {
        const { data, error } = await window.sb.rpc('get_users_overview');
        if (error) {
            if (!isMissingRpcError(error)) {
                console.error('Ошибка RPC get_users_overview:', error);
            }
            return [];
        }
        return Array.isArray(data) ? data : [];
    } catch (e) {
        console.error('Ошибка вызова RPC get_users_overview:', e);
        return [];
    }
}

async function setUserAlias(targetUserId, alias) {
    if (!isAdminUser) return false;
    try {
        const { error } = await window.sb.rpc('set_user_alias', {
            target_user_id_param: targetUserId,
            alias_param: String(alias || '')
        });
        if (error) {
            if (!isMissingRpcError(error)) {
                console.error('Ошибка RPC set_user_alias:', error);
            }
            showNotification('ნიკის შენახვა ვერ მოხერხდა (RPC)', 'error');
            return false;
        }
        return true;
    } catch (e) {
        console.error('Ошибка вызова RPC set_user_alias:', e);
        showNotification('ნიკის შენახვა ვერ მოხერხდა (RPC)', 'error');
        return false;
    }
}

// ТОВАРЫ МАГАЗИНА С ЛИМИТАМИ
const shopItems = [
    { id: 'vr_hour', name: '🥽 VR 2 სთ', price: 50, limit: '3/day', type: 'daily', max: 3, minLevel: 1, oneTime: false },
    { id: 'movie', name: '🎬 ფილმი ერთად', price: 15, limit: '2/week', type: 'weekly', max: 2, minLevel: 1, oneTime: false },
    { id: 'new_game', name: '🎮 ახალი თამაში', price: 5, limit: 'unlimited', type: 'none', minLevel: 1, oneTime: true },
    { id: 'point_roll_token', name: 'POINT ROLL TOKEN', price: 25, limit: 'unlimited', type: 'none', minLevel: 1, oneTime: false, tokenType: 'point' },
    { id: 'xp_roll_token', name: 'XP ROLL TOKEN', price: 25, limit: 'unlimited', type: 'none', minLevel: 1, oneTime: false, tokenType: 'xp' },
    { id: 'red_bull', name: '🧃 RED "BELL"', price: 20, limit: '1/day', type: 'daily', max: 1, minLevel: 1, oneTime: false },
    { id: 'money_temu', name: '🛍️ 5 GEL Temu-ზე', price: 50, limit: '1/week', type: 'weekly', max: 1, minLevel: 1, oneTime: false },
    { id: 'silent_agreement', name: '🤫 ჩუმი თანხმობა', description: 'ნებისმიერი კამათის მოგება მომდევნო 10 საათში — მე უბრალოდ ვაღიარებ შენს სიმართლეს, განხილვის გარეშე.', price: 80, limit: 'unlimited', type: 'none', minLevel: 1, oneTime: true },
    { id: 'spa_salon', name: '💆‍♀️ SPA სალონი', description: 'სახის მოვლა + მასაჟი', price: 85, limit: 'unlimited', type: 'none', minLevel: 4, oneTime: true },
    { id: 'magic_nightstand', name: '🪄🛏️ ტუმბოჩკა-სამობრანკა', description: '5 დღის განმავლობაში: ტუმბოჩკას დაალაგებს "დვორეცკი", და წყალი თვითონ შეივსება.', price: 200, limit: '1/week', type: 'weekly', max: 1, minLevel: 1, oneTime: false },
    { id: 'day_off', name: '🌴 დასვენების დღე', price: 150, limit: 'unlimited', type: 'none', minLevel: 1, oneTime: true },
    { id: 'admin_hour', name: '⚙️ ადმინი 1 საათით', price: 100, limit: 'unlimited', type: 'none', minLevel: 5, oneTime: true, description: '1 საათის განმავლობაში შეგიძლია ისარგებლო ადმინის უფლებებით' },
    { id: 'butler_breakfast', name: '☕🍳 ყავა+საუზმე საწოლში', price: 60, limit: 'unlimited', type: 'none', minLevel: 5, oneTime: true }
];

function updateDailyDiscountButton() {
    const btn = document.getElementById('dailyDiscountBtn');
    if (!btn) return;
    const available = isDailyDiscountAvailable();
    if (available) {
        btn.textContent = '🎲 მიიღეთ ფასდაკლება';
        btn.disabled = false;
    } else {
        const left = getDailyDiscountTimeLeft();
        const hours = Math.floor(left / (1000 * 60 * 60));
        const minutes = Math.floor((left % (1000 * 60 * 60)) / (1000 * 60));
        btn.textContent = `⏳ ${hours}სთ ${minutes}წთ`;
        btn.disabled = true;
    }
}

// --- RPG-СИСТЕМА УРОВНЕЙ И ОПЫТА ---

// Расчет XP для следующего уровня
function getXPForLevel(targetLevel) {
    const baseXP = 100;
    const level = Math.max(1, targetLevel || 1);
    return baseXP + (level - 1) * 100;
}

 function normalizeLevelXp() {
     if (typeof appState.totalXP !== 'number') {
         appState.totalXP = parseInt(appState.totalXP, 10) || 0;
     }
     if (typeof appState.level !== 'number') {
         appState.level = parseInt(appState.level, 10) || 1;
     }
     if (appState.level < 1) appState.level = 1;
     if (appState.totalXP < 0) appState.totalXP = 0;

     // XP хранится как прогресс ВНУТРИ текущего уровня.
     // При повышении уровня переносим лишнее XP на следующий уровень.
     while (appState.totalXP >= getXPForLevel(appState.level)) {
         appState.totalXP -= getXPForLevel(appState.level);
         appState.level += 1;
     }
 }

// Получение прогресса текущего уровня
function getLevelProgress() {
    const currentLevel = appState.level || 1;
    const currentXP = appState.totalXP || 0;
    const nextLevelXP = getXPForLevel(currentLevel);
    const progressXP = currentXP;
    const remainingXP = Math.max(0, nextLevelXP - currentXP);
    const progressPercent = nextLevelXP > 0 ? (progressXP / nextLevelXP) * 100 : 0;
    
    return {
        currentLevel,
        currentXP,
        nextLevelXP,
        progressXP,
        remainingXP,
        progressPercent: Math.round(progressPercent * 100) / 100
    };
}

// Добавление опыта пользователю
async function addXP(amount, reason = 'task_completion') {
    try {
        if (!xpRpcAvailable) {
            const oldLevel = appState.level || 1;
            appState.totalXP = (appState.totalXP || 0) + amount;
            normalizeLevelXp();

            if (appState.level > oldLevel) {
                playSfx('level_up');
                showLevelUpAnimation(oldLevel, appState.level);
                checkLevelAchievements(appState.level);
            }
            updateXPDisplay();
            await saveToSupabase();
            return true;
        }

        // Вызываем Supabase функцию для добавления XP
        const { data, error } = await window.sb.rpc('add_user_xp', {
            user_id_param: (await window.authAPI.getSession()).session.user.id,
            xp_amount: amount
        });
        
        if (error) {
            console.error('Ошибка добавления XP:', error);

            // Fallback: если RPC не существует/недоступен, обновляем локально
            const isMissingRpc = isMissingRpcError(error);
            if (isMissingRpc) {
                xpRpcAvailable = false;
                const oldLevel = appState.level || 1;
                appState.totalXP = (appState.totalXP || 0) + amount;

                normalizeLevelXp();

                if (appState.level > oldLevel) {
                    playSfx('level_up');
                    showLevelUpAnimation(oldLevel, appState.level);
                    checkLevelAchievements(appState.level);
                }

                updateXPDisplay();
                await saveToSupabase();
                return true;
            }

            return false;
        }
        
        // Обновляем локальное состояние
        appState.totalXP = data.total_xp;
        appState.level = data.new_level;
        normalizeLevelXp();
        
        // Проверяем level up
        if (data.level_up) {
            playSfx('level_up');
            showLevelUpAnimation(data.old_level, data.new_level);
            checkLevelAchievements(data.new_level);
        }
        
        // Обновляем UI
        updateXPDisplay();
        saveToSupabase();
        
        return true;
    } catch (error) {
        console.error('Ошибка при добавлении XP:', error);
        return false;
    }
}

// Добавление достижения
async function addAchievement(achievementId, achievementName, achievementDescription, achievementIcon) {
    console.log(`🏆 Добавляем достижение: ${achievementName}`);
    
    try {
        if (!achievementRpcAvailable) {
            const alreadyEarned = (appState.achievements || []).some(a => (a.achievement_id || a.id) === achievementId);
            if (alreadyEarned) {
                console.log('Достижение уже получено (local):', achievementId);
                return false;
            }

            const localAchievement = {
                achievement_id: achievementId,
                name: achievementName,
                description: achievementDescription,
                icon: achievementIcon,
                unlocked_at: Math.floor(Date.now() / 1000)
            };

            if (!appState.achievements) appState.achievements = [];
            appState.achievements.push(localAchievement);
            playSfx('achievement');
            showAchievementNotification(localAchievement);
            updateAchievementsDisplay();
            await saveToSupabase();
            return true;
        }

        const { data, error } = await window.sb.rpc('add_achievement', {
            user_id_param: (await window.authAPI.getSession()).session.user.id,
            achievement_id: achievementId,
            achievement_name: achievementName,
            achievement_description: achievementDescription,
            achievement_icon: achievementIcon
        });
        
        if (error) {
            if (error.message.includes('already exists')) {
                console.log('Достижение уже получено:', achievementId);
                return false;
            }
            console.error('Ошибка добавления достижения:', error);

            // Fallback: если RPC не существует/недоступен, сохраняем локально
            const isMissingRpc = isMissingRpcError(error);
            if (isMissingRpc) {
                achievementRpcAvailable = false;
                const alreadyEarned = (appState.achievements || []).some(a => (a.achievement_id || a.id) === achievementId);
                if (alreadyEarned) {
                    console.log('Достижение уже получено (local):', achievementId);
                    return false;
                }

                const localAchievement = {
                    achievement_id: achievementId,
                    name: achievementName,
                    description: achievementDescription,
                    icon: achievementIcon,
                    unlocked_at: Math.floor(Date.now() / 1000)
                };

                if (!appState.achievements) appState.achievements = [];
                appState.achievements.push(localAchievement);

                playSfx('achievement');
                showAchievementNotification(localAchievement);
                updateAchievementsDisplay();
                await saveToSupabase();
                return true;
            }

            return false;
        }
        
        console.log('Достижение добавлено:', data);

        playSfx('achievement');
        
        // Обновляем локальное состояние
        if (!appState.achievements) appState.achievements = [];
        appState.achievements.push(data.achievement);
        
        // Показываем уведомление
        showAchievementNotification(data.achievement);
        
        // Добавляем бонусные XP за достижение
        const predefinedAchievements = await getPredefinedAchievements();
        const achievement = predefinedAchievements.find(a => a.id === achievementId);
        if (achievement && achievement.xp_reward) {
            await addXP(achievement.xp_reward, `achievement_${achievementId}`);
        }
        
        updateAchievementsDisplay();
        saveToSupabase();
        
        return true;
    } catch (error) {
        console.error('Ошибка при добавлении достижения:', error);
        return false;
    }
}

// Получение предопределенных достижений
async function getPredefinedAchievements() {
    try {
        const { data, error } = await window.sb.rpc('get_predefined_achievements');
        if (error) {
            console.error('Ошибка получения достижений:', error);
            return [];
        }
        return data || [];
    } catch (error) {
        console.error('Ошибка при получении достижений:', error);
        return [];
    }
}

// Достижения для подсчета выполнений заданий с бонусными PTS
const taskAchievements = {
    1: { // Wash dishes
        10: { bonus: 1, achievementId: 'wash_dishes_10' },
        50: { bonus: 2, achievementId: 'wash_dishes_50' }
    },
    2: { // Take out trash
        10: { bonus: 1, achievementId: 'take_out_trash_10' },
        50: { bonus: 2, achievementId: 'take_out_trash_50' }
    },
    3: { // Go to shop
        10: { bonus: 1, achievementId: 'go_to_shop_10' },
        50: { bonus: 2, achievementId: 'go_to_shop_50' }
    },
    4: { // Go to dentist
        3: { bonus: 10, achievementId: 'go_to_dentist_3' },
        10: { bonus: 15, achievementId: 'go_to_dentist_10' }
    },
    5: { // Wash floors
        10: { bonus: 1, achievementId: 'wash_floors_10' },
        50: { bonus: 4, achievementId: 'wash_floors_50' }
    },
    6: { // Sweep floors
        10: { bonus: 1, achievementId: 'sweep_floors_10' },
        50: { bonus: 4, achievementId: 'sweep_floors_50' }
    },
    7: { // Dust from shelves
        10: { bonus: 1, achievementId: 'dust_shelves_10' },
        50: { bonus: 4, achievementId: 'dust_shelves_50' }
    },
    8: { // Water all plants
        10: { bonus: 1, achievementId: 'water_plants_10' },
        50: { bonus: 4, achievementId: 'water_plants_50' }
    },
    9: { // Clean toilet
        10: { bonus: 5, achievementId: 'clean_toilet_10' },
        50: { bonus: 5, achievementId: 'clean_toilet_50' }
    },
    10: { // Clean fridge
        10: { bonus: 5, achievementId: 'clean_fridge_10' },
        50: { bonus: 5, achievementId: 'clean_fridge_50' }
    },
    11: { // Wash windows
        10: { bonus: 2, achievementId: 'wash_windows_10' },
        50: { bonus: 5, achievementId: 'wash_windows_50' }
    },
    12: { // Clean all mirrors
        10: { bonus: 2, achievementId: 'clean_mirrors_10' },
        50: { bonus: 5, achievementId: 'clean_mirrors_50' }
    },
    13: { // Take shower
        10: { bonus: 5, achievementId: 'take_shower_10' },
        50: { bonus: 5, achievementId: 'take_shower_50' }
    },
    14: { // Drink 1.5L water
        10: { bonus: 1, achievementId: 'drink_water_10' },
        50: { bonus: 5, achievementId: 'drink_water_50' }
    },
    15: { // Cook simple dish
        10: { bonus: 2, achievementId: 'cook_dish_10' },
        50: { bonus: 3, achievementId: 'cook_dish_50' }
    },
    16: { // Pet carry
        10: { bonus: 1, achievementId: 'pet_carry_10' },
        50: { bonus: 2, achievementId: 'pet_carry_50' }
    },
    17: { // No internet
        10: { bonus: 1, achievementId: 'no_internet_10' },
        50: { bonus: 1, achievementId: 'no_internet_50' }
    },
    18: { // Brush teeth
        10: { bonus: 1, achievementId: 'brush_teeth_10' },
        50: { bonus: 2, achievementId: 'brush_teeth_50' }
    },
    19: { // Make coffee
        10: { bonus: 1, achievementId: 'make_coffee_10' },
        50: { bonus: 2, achievementId: 'make_coffee_50' }
    },
    20: { // Go to hospital
        2: { bonus: 10, achievementId: 'go_to_hospital_2' },
        50: { bonus: 10, achievementId: 'go_to_hospital_50' }
    }
};

// Получение бонуса к PTS за достижения
function getTaskBonusPoints(taskId) {
    if (!appState.taskBonusPoints) {
        appState.taskBonusPoints = {};
    }
    
    return appState.taskBonusPoints[taskId] || 0;
}

// Проверка и выдача достижений для заданий
async function checkTaskCountAchievements(taskId) {
    if (!taskAchievements[taskId]) return;
    
    // Считаем выполнения задачи
    const taskHistory = appState.history.filter(entry => 
        entry.type === 'task' && entry.taskId === taskId
    );
    const completionCount = taskHistory.length;
    
    console.log(`Проверка достижений для задачи ${taskId}, выполнений: ${completionCount}`);
    
    // Проверяем каждый уровень достижений для этой задачи
    const achievements = taskAchievements[taskId];
    for (const [requiredCount, achievement] of Object.entries(achievements)) {
        const count = parseInt(requiredCount);
        
        if (completionCount >= count) {
            // Проверяем не получено ли уже это достижение
            const achievementKey = `task_${achievement.achievementId}`;
            if (!appState.achievements.includes(achievementKey)) {
                // Выдаем достижение
                appState.achievements.push(achievementKey);
                
                // Обновляем бонусные PTS для этой задачи
                if (!appState.taskBonusPoints) {
                    appState.taskBonusPoints = {};
                }
                appState.taskBonusPoints[taskId] = achievement.bonus;
                
                console.log(`🏆 Получено достижение: ${achievement.achievementId}, бонус +${achievement.bonus} PTS к задаче ${taskId}`);
                showNotification(`🏆 Достижение: +${achievement.bonus} PTS к задаче!`, 'success');
                playSfx('achievement');
                
                // Сохраняем
                await saveToSupabase();
            }
        }
    }
}

// Обновление функции подсчета очков с учетом бонусов
function getTaskPointsWithBonus(taskId, originalPoints) {
    const bonus = getTaskBonusPoints(taskId);
    return originalPoints + bonus;
}

// Проверка достижений для всех задач
async function checkAllTaskAchievements() {
    for (const taskId of Object.keys(taskAchievements)) {
        await checkTaskCountAchievements(parseInt(taskId));
    }
}

// Получение прогресса достижений для задачи
function getTaskAchievementProgress(taskId) {
    if (!taskAchievements[taskId]) return null;
    
    // Считаем выполнения задачи
    const taskHistory = appState.history.filter(entry => 
        entry.type === 'task' && entry.taskId === taskId
    );
    const completionCount = taskHistory.length;
    
    const progress = [];
    const achievements = taskAchievements[taskId];
    
    for (const [requiredCount, achievement] of Object.entries(achievements)) {
        const count = parseInt(requiredCount);
        const isEarned = appState.achievements.includes(`task_${achievement.achievementId}`);
        
        progress.push({
            current: Math.min(completionCount, count),
            required: count,
            percent: Math.min(100, (completionCount / count) * 100),
            earned: isEarned,
            bonus: achievement.bonus
        });
    }
    
    return progress;
}
async function checkTaskAchievements() {
    // Get the current user's achievements to check if they already have them
    const userAchievements = appState.achievements || [];
    
    // Check if user has any completed tasks
    const taskHistory = appState.history.filter(entry => entry.type === 'task');
    const taskCount = taskHistory.length;
    
    console.log('Проверка достижений: выполнено задач:', taskCount);

    // ВАЖНО: достижения должны быть "claimable", а не выдаваться автоматически.
    // Здесь только обновляем UI (чтобы кнопка Claim появилась/исчезла), без RPC.
    const activeTab = document.querySelector('.tab-content.active');
    if (activeTab && activeTab.id === 'achievements-tab') {
        renderAchievements();
    }
}

// Проверка достижений при уровне
async function checkLevelAchievements(level) {
    if (level === 5 || level === 10) {
        const activeTab = document.querySelector('.tab-content.active');
        if (activeTab && activeTab.id === 'achievements-tab') {
            renderAchievements();
        }
    }
}

// Проверка достижений для покупок
async function checkPurchaseAchievements() {
    const purchaseCount = appState.purchaseHistory ? appState.purchaseHistory.length : 0;
    
    if (purchaseCount === 10) {
        await addAchievement('shopaholic', 'Шопоголик', 'Сделайте 10 покупок в магазине', '🛍️');
    }
}

// Анимация Level Up
function showLevelUpAnimation(oldLevel, newLevel) {
    // Создаем красивое уведомление
    const levelUpDiv = document.createElement('div');
    levelUpDiv.className = 'level-up-notification';
    levelUpDiv.innerHTML = `
        <div class="level-up-content">
            <div class="level-up-icon">🎉</div>
            <h2>LEVEL UP!</h2>
            <p>Уровень ${oldLevel} → ${newLevel}</p>
            <div class="level-up-stats">
                <span>🔥 ${getXPForLevel(newLevel - 1)} XP</span>
                <span>⭐ Уровень ${newLevel}</span>
            </div>
        </div>
    `;
    
    document.body.appendChild(levelUpDiv);
    
    // Добавляем CSS анимацию
    const style = document.createElement('style');
    style.textContent = `
        .level-up-notification {
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0, 0, 0, 0.8);
            display: flex;
            justify-content: center;
            align-items: center;
            z-index: 10000;
            animation: fadeIn 0.5s ease-in-out;
        }
        
        .level-up-content {
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            padding: 40px;
            border-radius: 20px;
            text-align: center;
            box-shadow: 0 20px 40px rgba(0, 0, 0, 0.3);
            animation: scaleIn 0.5s ease-out;
            max-width: 400px;
        }
        
        .level-up-icon {
            font-size: 60px;
            margin-bottom: 20px;
            animation: bounce 1s infinite;
        }
        
        .level-up-content h2 {
            font-size: 36px;
            margin: 0 0 10px 0;
            text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.3);
        }
        
        .level-up-content p {
            font-size: 24px;
            margin: 0 0 20px 0;
            opacity: 0.9;
        }
        
        .level-up-stats {
            display: flex;
            justify-content: space-around;
            margin-top: 20px;
        }
        
        .level-up-stats span {
            background: rgba(255, 255, 255, 0.2);
            padding: 10px 15px;
            border-radius: 10px;
            font-size: 14px;
        }
        
        @keyframes fadeIn {
            from { opacity: 0; }
            to { opacity: 1; }
        }
        
        @keyframes scaleIn {
            from { transform: scale(0.5); opacity: 0; }
            to { transform: scale(1); opacity: 1; }
        }
        
        @keyframes bounce {
            0%, 20%, 50%, 80%, 100% { transform: translateY(0); }
            40% { transform: translateY(-20px); }
            60% { transform: translateY(-10px); }
        }
    `;
    
    document.head.appendChild(style);
    
    // Автоматически закрываем через 3 секунды
    setTimeout(() => {
        levelUpDiv.style.animation = 'fadeOut 0.5s ease-out';
        setTimeout(() => {
            document.body.removeChild(levelUpDiv);
            document.head.removeChild(style);
        }, 500);
    }, 3000);
}

// Уведомление о достижении
function showAchievementNotification(achievement) {
    const notification = document.createElement('div');
    notification.className = 'achievement-notification';
    notification.innerHTML = `
        <div class="achievement-content">
            <div class="achievement-icon">${achievement.icon}</div>
            <div class="achievement-info">
                <h3>🏆 Достижение получено!</h3>
                <p>${achievement.name}</p>
                <small>${achievement.description}</small>
            </div>
        </div>
    `;
    
    document.body.appendChild(notification);
    
    // CSS для уведомления
    if (!document.querySelector('#achievement-notification-styles')) {
        const style = document.createElement('style');
        style.id = 'achievement-notification-styles';
        style.textContent = `
            .achievement-notification {
                position: fixed;
                top: 20px;
                right: 20px;
                background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%);
                color: white;
                padding: 20px;
                border-radius: 15px;
                box-shadow: 0 10px 30px rgba(0, 0, 0, 0.3);
                z-index: 9999;
                animation: slideInRight 0.5s ease-out;
                max-width: 350px;
            }
            
            .achievement-content {
                display: flex;
                align-items: center;
                gap: 15px;
            }
            
            .achievement-icon {
                font-size: 40px;
                animation: bounce 1s infinite;
            }
            
            .achievement-info h3 {
                margin: 0 0 5px 0;
                font-size: 16px;
            }
            
            .achievement-info p {
                margin: 0 0 5px 0;
                font-size: 14px;
                font-weight: bold;
            }
            
            .achievement-info small {
                margin: 0;
                font-size: 12px;
                opacity: 0.9;
            }
            
            @keyframes slideInRight {
                from { transform: translateX(100%); opacity: 0; }
                to { transform: translateX(0); opacity: 1; }
            }
            
            @keyframes fadeOut {
                from { opacity: 1; }
                to { opacity: 0; }
            }
        `;
        document.head.appendChild(style);
    }
    
    // Автоматически закрываем через 4 секунды
    setTimeout(() => {
        notification.style.animation = 'fadeOut 0.5s ease-out';
        setTimeout(() => {
            if (document.body.contains(notification)) {
                document.body.removeChild(notification);
            }
        }, 500);
    }, 4000);
}

// --- UI-ФУНКЦИИ ДЛЯ RPG-СИСТЕМЫ ---
 
// Обновление отображения XP и уровня
function isLevelIconImageRef(val) {
    if (!val) return false;
    const s = String(val).trim();
    return /^data:image\//i.test(s) || /^https?:\/\//i.test(s);
}
 
async function fileToResizedDataUrl(file) {
    const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('File read error'));
        reader.readAsDataURL(file);
    });

    const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('Image load error'));
        i.src = dataUrl;
    });

    // Увеличиваем размер до 200px для лучшего качества
    const maxSize = 200;
    const w = img.naturalWidth || img.width || maxSize;
    const h = img.naturalHeight || img.height || maxSize;
    const scale = Math.min(1, maxSize / Math.max(w, h));
    const outW = Math.max(1, Math.round(w * scale));
    const outH = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    
    // Включаем сглаживание для лучшего качества
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);

    try {
        // Используем более высокое качество
        return canvas.toDataURL('image/webp', 0.95);
    } catch (e) {
        return canvas.toDataURL('image/jpeg', 0.95);
    }
}
 
function updateXPDisplay() {
    const progress = getLevelProgress();
     
    // Обновляем уровень
    const levelElement = document.getElementById('userLevel');
    if (levelElement) {
        levelElement.textContent = progress.currentLevel;
    }

    const levelIconEl = document.getElementById('userLevelIcon');
    if (levelIconEl) {
        const val = appState.levelIcon || '';
        const isEmpty = !String(val).trim();
        const isImg = isLevelIconImageRef(val);
        levelIconEl.classList.toggle('has-image', isImg);
        levelIconEl.classList.toggle('is-empty', isEmpty);
        if (isImg) {
            const safeSrc = String(val).trim();
            levelIconEl.textContent = '';
            const img = document.createElement('img');
            img.alt = '';
            img.src = safeSrc;
            levelIconEl.appendChild(img);
            levelIconEl.title = 'აიკონის შეცვლა';
        } else {
            if (isEmpty) {
                levelIconEl.textContent = '📷';
                levelIconEl.title = 'დააჭირე აიკონის დასაყენებლად';
            } else {
                levelIconEl.textContent = String(val || '').trim();
                levelIconEl.title = 'აიკონის შეცვლა';
            }
        }

        if (!levelIconEl.dataset.bound) {
            levelIconEl.dataset.bound = '1';

            const pickImage = async () => {
                const input = document.createElement('input');
                input.type = 'file';
                input.accept = 'image/*';
                input.style.display = 'none';
                document.body.appendChild(input);

                const cleanup = () => {
                    try { input.remove(); } catch (e) {}
                };

                input.addEventListener('change', async () => {
                    try {
                        const file = input.files && input.files[0];
                        if (!file) {
                            cleanup();
                            return;
                        }
                        const resized = await fileToResizedDataUrl(file);
                        appState.levelIcon = resized;
                        updateXPDisplay();
                        await saveToSupabase();
                    } catch (e) {
                        console.error(e);
                        showNotification('სურათის ატვირთვის შეცდომა', 'error');
                    } finally {
                        cleanup();
                    }
                }, { once: true });

                input.click();
            };

            const edit = async () => {
                const ok = confirm('აიკონის შეცვლა: გსურს სურათის არჩევა გალერიიდან?');
                if (ok) {
                    await pickImage();
                    return;
                }

                const url = prompt('სურათის ლინკი (ან დატოვე ცარიელი რომ წაშალო):', isLevelIconImageRef(appState.levelIcon) ? appState.levelIcon : '');
                if (url === null) return;
                const next = String(url || '').trim();
                appState.levelIcon = next;
                updateXPDisplay();
                await saveToSupabase();
            };

            levelIconEl.addEventListener('click', edit);
            levelIconEl.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    edit();
                }
            });
        }
    }
     
    // Обновляем прогресс-бар
    const xpFillElement = document.getElementById('xpFill');
    if (xpFillElement) {
        xpFillElement.style.width = `${progress.progressPercent}%`;
    }
    
    // Обновляем текст XP
    const currentXPElement = document.getElementById('currentXP');
    const nextLevelXPElement = document.getElementById('nextLevelXP');
    if (currentXPElement && nextLevelXPElement) {
        currentXPElement.textContent = progress.currentXP;
        nextLevelXPElement.textContent = progress.nextLevelXP;
    }

    renderUserTitleBadge();
    bindAvatarAutoResizeOnce();
    syncLevelAvatarSize();
}

// Отображение достижений
async function updateAchievementsDisplay() {
    const achievementsGrid = document.getElementById('achievementsGrid');
    if (!achievementsGrid) {
        console.log('Achievements grid element not found');
        return;
    }
    
    try {
        // Получаем предопределенные достижения
        const predefinedAchievements = await getPredefinedAchievements();
        const userAchievements = appState.achievements || [];
        
        console.log('Updating achievements display. User has', userAchievements.length, 'achievements');
        
        achievementsGrid.innerHTML = '';
        
        predefinedAchievements.forEach(achievement => {
            const isEarned = userAchievements.some(a => a.achievement_id === achievement.id);
            console.log(`Achievement ${achievement.id} is ${isEarned ? 'earned' : 'locked'}`);
            
            const isUnlocked = userAchievements.some(ua => ua.id === achievement.id);
            const userAchievement = userAchievements.find(ua => ua.id === achievement.id);
            
            const achievementCard = document.createElement('div');
            achievementCard.className = `achievement-card ${isUnlocked ? 'unlocked' : 'locked'}`;
            
            let unlockDateHtml = '';
            if (isUnlocked && userAchievement.unlocked_at) {
                const unlockDate = new Date(userAchievement.unlocked_at * 1000);
                unlockDateHtml = `<div class="achievement-unlock-date">${unlockDate.toLocaleDateString('ru-RU')}</div>`;
            }
            
            achievementCard.innerHTML = `
                ${unlockDateHtml}
                <div class="achievement-icon">${achievement.icon}</div>
                <div class="achievement-name">${achievement.name}</div>
                <div class="achievement-description">${achievement.description}</div>
                <div class="achievement-xp">+${achievement.xp_reward} XP</div>
            `;
            
            achievementsGrid.appendChild(achievementCard);
        });
        
        console.log(`🏆 Отображено ${predefinedAchievements.length} достижений (${userAchievements.length} разблокировано)`);
        
    } catch (error) {
        console.error('Ошибка при обновлении достижений:', error);
        achievementsGrid.innerHTML = '<p>Ошибка загрузки достижений</p>';
    }
}

// --- СИСТЕМА БОНУСОВ X2 ---

// Генерация ежедневного бонуса - ИСПРАВЛЕННАЯ ВЕРСИЯ
function generateDailyBonus() {
    const today = new Date().toISOString().split('T')[0];
    
    // Проверяем, есть ли уже бонус на сегодня
    if (appState.dailyBonusDate === today && appState.dailyBonusId) {
        console.log('Бонус на сегодня уже существует:', appState.dailyBonusId);
        
        // Проверяем, что бонусная задача всё ещё существует и доступна
        const bonusTask = tasks.find(t => t.id === appState.dailyBonusId);
        if (bonusTask) {
            const limitInfo = checkLimits(bonusTask);
            if (limitInfo.canComplete) {
                return; // Всё хорошо, бонус корректен
            }
        }
        
        // Если задача не существует или недоступна - очищаем
        console.log('❌ Старый бонус недействителен, генерируем новый');
        appState.dailyBonusId = null;
        appState.dailyBonusDate = null;
    }
    
    console.log('Генерируем новый бонус на сегодня...');
    
    // Получаем только существующие задачи с лимитами, которые можно выполнить
    const availableTasks = tasks.filter(t => {
        // Исключаем безлимитные задачи
        if (!t.maxPerDay && !t.maxPerWeek && !t.maxPerMonth && !t.maxPer6Months) {
            return false;
        }
        
        // Проверяем, что у задачи еще есть лимит
        const limitInfo = checkLimits(t);
        return limitInfo.canComplete;
    });
    
    if (availableTasks.length === 0) {
        console.log('❌ Нет доступных задач для бонуса!');
        return;
    }
    
    console.log('📋 Доступные задачи для бонуса:');
    availableTasks.forEach(t => {
        console.log(`  ${t.name} (ID: ${t.id}, очки: ${t.points})`);
    });
    
    // Сортируем по очкам (чем меньше очков, тем выше шанс)
    const sortedTasks = [...availableTasks].sort((a, b) => a.points - b.points);
    
    // Кофе (ID: 19) - 50% шанс
    const coffeeTask = tasks.find(t => t.id === 19);
    const random = Math.random();
    console.log('🎲 Случайное число:', random);
    
    let selectedTask;
    
    if (random < 0.5 && coffeeTask && availableTasks.includes(coffeeTask)) {
        // 50% шанс на кофе
        selectedTask = coffeeTask;
        console.log('☕ Выбрана задача: Make coffee (50% шанс)');
    } else {
        // 50% на остальные задачи с весом по убыванию очков
        const otherTasks = sortedTasks.filter(t => t.id !== 19);
        
        if (otherTasks.length > 0) {
            // Чем выше награда, тем меньше шанс (обратный вес)
            const weights = otherTasks.map(t => 1 / t.points);
            const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
            
            let randomWeight = Math.random() * totalWeight;
            let cumulativeWeight = 0;
            
            for (let i = 0; i < otherTasks.length; i++) {
                cumulativeWeight += weights[i];
                if (randomWeight <= cumulativeWeight) {
                    selectedTask = otherTasks[i];
                    break;
                }
            }
            
            // Если по какой-то причине не выбрали, берем последнюю (с наименьшими очками)
            if (!selectedTask) {
                selectedTask = otherTasks[otherTasks.length - 1];
            }
            
            console.log('🎯 Выбрана задача из остальных 50%:', selectedTask.name, `(очки: ${selectedTask.points})`);
        } else {
            selectedTask = coffeeTask || availableTasks[0];
            console.log('🔄 Запасной вариант:', selectedTask.name);
        }
    }
    
    // Сохраняем бонус
    appState.dailyBonusId = selectedTask.id;
    appState.dailyBonusDate = today;
    appState.dailyBonusUses = 0;
    appState.x2ButtonActive = false;
    
    console.log('🔥 X2 Бонус на сегодня:', selectedTask.name, '(ID:', selectedTask.id, ', очки:', selectedTask.points, ')');
    
    // Сохраняем в Supabase
    saveToSupabase();
    
    // Сразу обновляем отображение
    renderDailyTasks();
}

// Проверка бонусного статуса задачи
function getBonusStatus(taskId) {
    console.log('=== Проверка бонусного статуса для задачи', taskId, '===');
    console.log('dailyBonusId:', appState.dailyBonusId);
    console.log('dailyBonusDate:', appState.dailyBonusDate);
    console.log('x2ButtonActive:', appState.x2ButtonActive);
    
    if (appState.dailyBonusId !== taskId || !appState.dailyBonusDate) {
        console.log('Задача не является бонусной или нет даты бонуса');
        return { isBonus: false, remaining: 0, buttonActive: false };
    }
    
    const today = new Date().toISOString().split('T')[0];
    if (appState.dailyBonusDate !== today) {
        console.log('Бонус устарел, дата:', appState.dailyBonusDate, 'сегодня:', today);
        return { isBonus: false, remaining: 0, buttonActive: false };
    }
    
    // Считаем сколько раз уже использовали бонус сегодня
    const todayStart = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    let bonusUsesToday = 0;
    
    appState.history.forEach(entry => {
        if (entry.taskId === taskId && entry.bonus === 'x2') {
            const entryDate = new Date(entry.date);
            if (entryDate >= todayStart && entryDate < new Date(todayStart.getTime() + 24 * 60 * 60 * 1000)) {
                bonusUsesToday++;
            }
        }
    });
    
    const remainingBonus = Math.max(0, 1 - bonusUsesToday); // Ограничение 1 раз в день
    const isBonus = remainingBonus > 0;
    const buttonActive = appState.x2ButtonActive;
    
    console.log('Бонусный статус для задачи', taskId, '- бонус:', isBonus, ', осталось:', remainingBonus, ', кнопка активна:', buttonActive);
    
    return { isBonus, remaining: remainingBonus, buttonActive };
}

// Активация кнопки X2 - ТОЛЬКО ПО КНОПКЕ
function activateX2Button() {
    console.log('=== НАЧАЛО АКТИВАЦИИ X2 ===');

    if (isCooldownActive(appState.lastX2UsedAt, X2_COOLDOWN_MS)) {
        showNotification('X2 ჯერ cooldown-ზეა (24 საათი)', 'error');
        updateX2Button();
        return;
    }
    
    // Если уже активен - выключаем
    if (appState.x2ButtonActive) {
        console.log('X2 уже активен, выключаем...');
        appState.x2ButtonActive = false;
        appState.x2ButtonTaskId = null;
        renderDailyTasks();
        updateX2Button();
        updateStreakStatus();
        return;
    }
    
    // Проверяем, есть ли бонусная задача на сегодня
    const today = new Date().toISOString().split('T')[0];
    if (!appState.dailyBonusId || appState.dailyBonusDate !== today) {
        console.log('❌ Нет ежедневного бонуса на сегодня!');
        generateDailyBonus();
        if (!appState.dailyBonusId || appState.dailyBonusDate !== today) {
            showNotification('ჯერ მიიღე დღიური ბონუსი', 'error');
            return;
        }
    }
    
    // Проверяем, что бонусная задача существует
    const bonusTask = tasks.find(t => t.id === appState.dailyBonusId);
    if (!bonusTask) {
        console.log('❌ Бонусная задача не найдена!');
        appState.dailyBonusId = null;
        appState.dailyBonusDate = null;
        generateDailyBonus();
        const retryTask = tasks.find(t => t.id === appState.dailyBonusId);
        if (!retryTask) {
            showNotification('ბონუსის დავალება ვერ მოიძებნა', 'error');
            return;
        }
    }
    
    // Проверяем, что задача доступна для выполнения
    const activeBonusTask = tasks.find(t => t.id === appState.dailyBonusId);
    const limitInfo = activeBonusTask ? checkLimits(activeBonusTask) : { canComplete: false };
    if (!limitInfo.canComplete) {
        console.log('❌ Бонусная задача недоступна (лимит исчерпан)!');
        appState.dailyBonusId = null;
        appState.dailyBonusDate = null;
        generateDailyBonus();
        const retryTask = tasks.find(t => t.id === appState.dailyBonusId);
        const retryLimit = retryTask ? checkLimits(retryTask) : { canComplete: false };
        if (!retryTask || !retryLimit.canComplete) {
            showNotification('ბონუსის დავალება არ არის ხელმისაწვდომი', 'error');
            return;
        }
    }
    
    // Активируем X2
    appState.x2ButtonActive = true;
    appState.x2ButtonTaskId = appState.dailyBonusId;
    
    console.log('✅ X2 активирован для задачи ID:', appState.x2ButtonTaskId);
    const finalBonusTask = tasks.find(t => t.id === appState.dailyBonusId);
    console.log('✅ X2 активирован для задачи:', finalBonusTask ? finalBonusTask.name : appState.dailyBonusId);
    
    const taskNameForUi = finalBonusTask ? finalBonusTask.name : 'დავალება';
    showNotification('🔥 X2 გააქტიურდა: ' + taskNameForUi, 'success');
    showX2ActivatedModal(taskNameForUi);
    
    // Обновляем интерфейс
    renderDailyTasks();
    updateX2Button();
    updateStreakStatus();
}

// Функция для очистки неверного бонуса
window.fixBonus = function() {
    console.log('=== ИСПРАВЛЕНИЕ БОНУСА ===');
    
    // Если бонус выпал на несуществующую задачу - очищаем его
    if (appState.dailyBonusId && !tasks.find(t => t.id === appState.dailyBonusId)) {
        console.log('❌ Неверный бонус ID:', appState.dailyBonusId, '- очищаю...');
        appState.dailyBonusId = null;
        appState.dailyBonusDate = null;
        appState.x2ButtonActive = false;
        appState.x2ButtonTaskId = null;
        
        console.log('✅ Бонус очищен!');
        renderDailyTasks();
        updateX2Button();
        updateStreakStatus();
    } else {
        console.log('✅ Бонус корректен');
    }
};

// Функция для генерации нового бонуса
window.generateNewBonus = function() {
    console.log('=== ГЕНЕРАЦИЯ НОВОГО БОНУСА ===');
    generateDailyBonus();
};

// Простая тестовая функция
window.testSimple = function() {
    console.log('=== ПРОСТОЙ ТЕСТ ===');
    console.log('dailyBonusId:', appState.dailyBonusId);
    console.log('x2ButtonActive:', appState.x2ButtonActive);
    console.log('x2ButtonTaskId:', appState.x2ButtonTaskId);
    
    // Активируем X2 для первой задачи
    if (tasks.length > 0) {
        const firstTask = tasks[0];
        console.log('Активирую X2 для:', firstTask.name);
        
        appState.x2ButtonActive = true;
        appState.x2ButtonTaskId = firstTask.id;
        
        renderDailyTasks();
        
        console.log('Готово! Теперь X2 должен быть виден на:', firstTask.name);
    }
};

// Тестовая функция для проверки CSS
window.checkCSS = function() {
    console.log('=== ПРОВЕРКА CSS ===');
    const allTasks = document.querySelectorAll('.task-item');
    console.log('Всего задач на странице:', allTasks.length);
    
    allTasks.forEach((task, index) => {
        console.log(`Задача ${index}:`, task.className);
        console.log('- Имя:', task.querySelector('.task-name')?.textContent);
        console.log('- ID:', task.querySelector('.task-complete-btn')?.getAttribute('data-task-id'));
    });
    
    const x2Active = document.querySelectorAll('.x2-active');
    const bonusTask = document.querySelectorAll('.bonus-task');
    
    console.log('Найдено .x2-active элементов:', x2Active.length);
    console.log('Найдено .bonus-task элементов:', bonusTask.length);
};

// Тестовая функция для проверки X2
window.testX2 = function() {
    console.log('=== ТЕСТ X2 ===');
    console.log('dailyBonusId:', appState.dailyBonusId);
    console.log('x2ButtonActive:', appState.x2ButtonActive);
    console.log('x2ButtonTaskId:', appState.x2ButtonTaskId);
    
    // Принудительно активируем X2 для первой задачи
    if (tasks.length > 0) {
        appState.x2ButtonActive = true;
        appState.x2ButtonTaskId = tasks[0].id;
        console.log('Принудительно активирован X2 для задачи:', tasks[0].name, 'ID:', tasks[0].id);
        
        // Перерисовываем
        renderDailyTasks();
        
        console.log('После рендера:');
        console.log('x2ButtonActive:', appState.x2ButtonActive);
        console.log('x2ButtonTaskId:', appState.x2ButtonTaskId);
    }
};

// Деактивация кнопки X2
function deactivateX2Button() {
    appState.x2ButtonActive = false;
    appState.x2ButtonTaskId = null;
    appState.x2ButtonUses = 0;
    
    console.log('Кнопка X2 деактивирована');
    
    // Обновляем интерфейс
    renderDailyTasks();
    saveToSupabase();
}

// Применение X2 к задаче
function applyX2ToTask(taskId) {
    if (!appState.x2ButtonActive || appState.x2ButtonTaskId !== taskId) {
        return 1; // Обычный множитель
    }
    
    const todayStart = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    let bonusUsesToday = 0;
    
    // Считаем сколько раз уже использовали X2 сегодня
    appState.history.forEach(entry => {
        if (entry.taskId === taskId && entry.bonus === 'x2') {
            const entryDate = new Date(entry.date);
            if (entryDate >= todayStart && entryDate < new Date(todayStart.getTime() + 24 * 60 * 60 * 1000)) {
                bonusUsesToday++;
            }
        }
    });
    
    if (bonusUsesToday >= 1) {
        console.log('X2 бонус исчерпан на сегодня для задачи:', taskId);
        return 1; // Обычный множитель
    }
    
    appState.x2ButtonUses++;
    console.log('Применен X2 бонус к задаче', taskId, '(использовано:', appState.x2ButtonUses, '/2)');
    
    return 2; // Удвоенный множитель
}

function getWeekStartDate(d = new Date()) {
    const dt = new Date(d);
    dt.setHours(0, 0, 0, 0);
    const day = dt.getDay();
    const diff = day === 0 ? -6 : (1 - day);
    dt.setDate(dt.getDate() + diff);
    return dt;
}

function getWeekStartIsoDate(d = new Date()) {
    return getWeekStartDate(d).toISOString().split('T')[0];
}

function generateWeeklyBonus() {
    const tasks = [];
    Object.values(taskCategories).forEach(category => {
        if (category && Array.isArray(category.tasks)) {
            category.tasks.forEach(task => tasks.push(task));
        }
    });

    const availableTasks = tasks.filter(t => {
        if (!t || typeof t.id === 'undefined') return false;
        const limitInfo = checkLimits(t);
        return limitInfo.canComplete;
    });

    if (availableTasks.length === 0) return;

    const sortedTasks = [...availableTasks].sort((a, b) => a.points - b.points);
    const coffeeTask = tasks.find(t => t.id === 19);
    const random = Math.random();
    let selectedTask;

    if (random < 0.5 && coffeeTask && availableTasks.includes(coffeeTask)) {
        selectedTask = coffeeTask;
    } else {
        const otherTasks = sortedTasks.filter(t => t.id !== 19);
        if (otherTasks.length > 0) {
            const weights = otherTasks.map(t => 1 / t.points);
            const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);

            let randomWeight = Math.random() * totalWeight;
            let cumulativeWeight = 0;
            for (let i = 0; i < otherTasks.length; i++) {
                cumulativeWeight += weights[i];
                if (randomWeight <= cumulativeWeight) {
                    selectedTask = otherTasks[i];
                    break;
                }
            }
            if (!selectedTask) selectedTask = otherTasks[otherTasks.length - 1];
        } else {
            selectedTask = coffeeTask || availableTasks[0];
        }
    }

    appState.weeklyBonusId = selectedTask.id;
    appState.weeklyBonusWeek = getWeekStartIsoDate(new Date());
    appState.x3ButtonActive = false;
    appState.x3ButtonTaskId = null;

    saveToSupabase();
    renderDailyTasks();
}

function activateX3Button() {
    if (isCooldownActive(appState.lastX3UsedAt, X3_COOLDOWN_MS)) {
        showNotification('X3 ჯერ cooldown-ზეა (1 კვირა)', 'error');
        updateX3Button();
        return;
    }

    if (appState.x3ButtonActive) {
        appState.x3ButtonActive = false;
        appState.x3ButtonTaskId = null;
        renderDailyTasks();
        updateX3Button();
        updateStreakStatus();
        return;
    }

    const weekStartIso = getWeekStartIsoDate(new Date());
    if (!appState.weeklyBonusId || appState.weeklyBonusWeek !== weekStartIso) {
        generateWeeklyBonus();
        if (!appState.weeklyBonusId || appState.weeklyBonusWeek !== weekStartIso) {
            updateX3Button();
            return;
        }
    }

    const weekStart = getWeekStartDate(new Date());
    let x3UsesThisWeek = 0;
    if (appState.history && Array.isArray(appState.history)) {
        appState.history.forEach(entry => {
            if (entry && entry.bonus === 'x3') {
                const entryDate = new Date(entry.date);
                if (entryDate >= weekStart) x3UsesThisWeek++;
            }
        });
    }

    if (x3UsesThisWeek >= 1) {
        showNotification('X3 უკვე გამოყენებულია ამ კვირაში', 'error');
        updateX3Button();
        return;
    }

    appState.x3ButtonActive = true;
    appState.x3ButtonTaskId = appState.weeklyBonusId;

    const tasks = [];
    Object.values(taskCategories).forEach(category => {
        if (category && Array.isArray(category.tasks)) category.tasks.forEach(task => tasks.push(task));
    });
    const weeklyTask = tasks.find(t => t.id === appState.weeklyBonusId);
    showX3ActivatedModal(weeklyTask ? weeklyTask.name : appState.weeklyBonusId);

    renderDailyTasks();
    updateX3Button();
    updateStreakStatus();
}

function applyX3ToTask(taskId) {
    if (!appState.x3ButtonActive || appState.x3ButtonTaskId !== taskId) {
        return 1;
    }

    const weekStart = getWeekStartDate(new Date());
    let x3UsesThisWeek = 0;
    if (appState.history && Array.isArray(appState.history)) {
        appState.history.forEach(entry => {
            if (entry && entry.taskId === taskId && entry.bonus === 'x3') {
                const entryDate = new Date(entry.date);
                if (entryDate >= weekStart) x3UsesThisWeek++;
            }
        });
    }

    if (x3UsesThisWeek >= 1) {
        return 1;
    }

    return 3;
}

// Вспомогательная функция для подсчета выполнений
function getExecutionCount(taskId, period) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()); // 00:00 сегодня
    const weekStart = new Date(today);
    weekStart.setDate(today.getDate() - today.getDay() + 1); // Понедельник 00:00
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1); // 1 число месяца 00:00
    const sixMonthsStart = new Date(now.getFullYear(), now.getMonth() - 5, 1); // 6 месяцев назад 1 числа
    
    let count = 0;
    
    console.log('Проверяем лимиты для задачи:', taskId, 'период:', period);
    console.log('Сегодня:', today.toISOString());
    console.log('Начало недели:', weekStart.toISOString());
    console.log('Начало месяца:', monthStart.toISOString());
    console.log('Начало 6 месяцев:', sixMonthsStart.toISOString());
    
    // Считаем из истории (для покупок и старых записей)
    if (appState.history && Array.isArray(appState.history)) {
        appState.history.forEach(entry => {
            if (entry.taskId === taskId && entry.type === 'task') {
                const entryDate = new Date(entry.date);
                
                if (period === 'daily' && entryDate >= today && entryDate < new Date(today.getTime() + 24 * 60 * 60 * 1000)) {
                    count++;
                } else if (period === 'weekly' && entryDate >= weekStart) {
                    count++;
                } else if (period === 'monthly' && entryDate >= monthStart) {
                    count++;
                } else if (period === '6months' && entryDate >= sixMonthsStart) {
                    count++;
                }
            }
        });
    }
    
    // Считаем из dailyData (для текущих выполнений)
    if (appState.dailyData && appState.dailyData.tasks && appState.dailyData.tasks[taskId]) {
        const taskExecution = appState.dailyData.tasks[taskId];
        const executionDate = new Date(taskExecution.timestamp);
        
        // Проверяем соответствует ли выполнение периоду
        let matchesPeriod = false;
        if (period === 'daily' && executionDate >= today && executionDate < new Date(today.getTime() + 24 * 60 * 60 * 1000)) {
            matchesPeriod = true;
        } else if (period === 'weekly' && executionDate >= weekStart) {
            matchesPeriod = true;
        } else if (period === 'monthly' && executionDate >= monthStart) {
            matchesPeriod = true;
        } else if (period === '6months' && executionDate >= sixMonthsStart) {
            matchesPeriod = true;
        }
        
        // Если это не та же запись что уже посчитана в истории, добавляем
        if (matchesPeriod) {
            // Проверяем есть ли уже такая запись в истории
            const existsInHistory = appState.history && appState.history.some(entry => 
                entry.taskId === taskId && 
                entry.type === 'task' && 
                Math.abs(new Date(entry.date).getTime() - executionDate.getTime()) < 1000
            );
            
            if (!existsInHistory) {
                count++;
                console.log('+1 из dailyData для периода:', period, 'всего:', count);
            }
        }
    }
    
    console.log('getExecutionCount для задачи', taskId, 'период:', period, 'результат:', count);
    return count;
}

// Проверка лимитов для задачи
function checkLimits(task) {
    if (!task.maxPerDay && !task.maxPerWeek && !task.maxPerMonth && !task.maxPer6Months) {
        return { canComplete: true, remaining: Infinity, period: 'unlimited' };
    }
    
    let count = 0;
    let period = '';
    let maxCount = 0;
    let remaining = Infinity;
    
    // Проверяем daily лимит
    if (task.maxPerDay) {
        count = getExecutionCount(task.id, 'daily');
        maxCount = task.maxPerDay;
        remaining = maxCount - count;
        period = 'day';
        
        console.log('Задача:', task.id, 'Выполнено сегодня:', count, 'Лимит:', maxCount);
        
        if (remaining <= 0) {
            return { canComplete: false, remaining: 0, period: 'day', currentCount: count, maxCount };
        }
    }
    
    // Проверяем weekly лимит
    if (task.maxPerWeek) {
        count = getExecutionCount(task.id, 'weekly');
        maxCount = task.maxPerWeek;
        remaining = maxCount - count;
        period = 'week';
        
        console.log('Задача:', task.id, 'Выполнено за неделю:', count, 'Лимит:', maxCount);
        
        if (remaining <= 0) {
            return { canComplete: false, remaining: 0, period: 'week', currentCount: count, maxCount };
        }
    }
    
    // Проверяем monthly лимит
    if (task.maxPerMonth) {
        count = getExecutionCount(task.id, 'monthly');
        maxCount = task.maxPerMonth;
        remaining = maxCount - count;
        period = 'month';
        
        console.log('Задача:', task.id, 'Выполнено за месяц:', count, 'Лимит:', maxCount);
        
        if (remaining <= 0) {
            return { canComplete: false, remaining: 0, period: 'month', currentCount: count, maxCount };
        }
    }
    
    // Проверяем 6 months лимит
    if (task.maxPer6Months) {
        count = getExecutionCount(task.id, '6months');
        maxCount = task.maxPer6Months;
        remaining = maxCount - count;
        period = '6months';
        
        console.log('Задача:', task.id, 'Выполнено за 6 месяцев:', count, 'Лимит:', maxCount);
        
        if (remaining <= 0) {
            return { canComplete: false, remaining: 0, period: '6months', currentCount: count, maxCount };
        }
    }
    
    const canComplete = remaining > 0;
    
    return {
        canComplete,
        remaining: Math.max(0, remaining),
        period,
        currentCount: count,
        maxCount
    };
}

// Получение текста о лимите
function getLimitText(limitInfo) {
    if (limitInfo.period === 'unlimited') return 'ულიმიტო';
    if (limitInfo.period === 'day') return `დარჩენილია: ${limitInfo.remaining}/${limitInfo.maxCount} დღეს`;
    if (limitInfo.period === 'week') return `დარჩენილია: ${limitInfo.remaining}/${limitInfo.maxCount} კვირაში`;
    if (limitInfo.period === 'month') return `დარჩენილია: ${limitInfo.remaining}/${limitInfo.maxCount} თვეში`;
    if (limitInfo.period === '6months') return `დარჩენილია: ${limitInfo.remaining}/${limitInfo.maxCount} 6 თვეში`;
    return '';
}

// Проверка лимитов для покупок
function checkPurchaseLimits(item) {
    if (item.type === 'none') {
        return { canBuy: true, remaining: Infinity, period: 'unlimited', maxCount: 0 };
    }
    
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()); // 00:00 сегодня
    const weekStart = new Date(today);
    weekStart.setDate(today.getDate() - today.getDay() + 1); // Понедельник 00:00
    
    let count = 0;
    let period = '';
    let maxCount = item.max || 0; // Устанавливаем maxCount сразу из item.max
    
    console.log('=== Проверка лимитов покупки для:', item.name, '===');
    console.log('Тип:', item.type, 'Макс:', item.max, 'Установленный maxCount:', maxCount);
    console.log('Сегодня:', today.toISOString());
    console.log('Начало недели:', weekStart.toISOString());
    console.log('История существует:', !!appState.history, 'Это массив:', Array.isArray(appState.history));
    
    // Считаем покупки из истории
    if (appState.history && Array.isArray(appState.history)) {
        appState.history.forEach(entry => {
            if (entry.type === 'purchase' && entry.taskName && entry.taskName.includes(item.name)) {
                const entryDate = new Date(entry.date);
                console.log('Найдена покупка:', entry.taskName, 'дата:', entryDate.toISOString());
                
                if (item.type === 'daily' && entryDate >= today && entryDate < new Date(today.getTime() + 24 * 60 * 60 * 1000)) {
                    count++;
                    period = 'day';
                    console.log('+1 для daily лимита покупки, всего:', count);
                } else if (item.type === 'weekly' && entryDate >= weekStart) {
                    count++;
                    period = 'week';
                    console.log('+1 для weekly лимита покупки, всего:', count);
                }
            }
        });
    }
    
    // Если период не определен (нет покупок), устанавливаем его из типа товара
    if (!period && item.type !== 'none') {
        period = item.type === 'daily' ? 'day' : 'week';
        console.log('Период не определен, устанавливаем из типа товара:', period);
    }
    
    const remaining = maxCount - count;
    const canBuy = remaining > 0;
    
    console.log('Итоговый счет покупок за период:', period, '=', count);
    console.log('Осталось покупок:', remaining, '(maxCount:', maxCount, '- count:', count, ')');
    console.log('Можно купить:', canBuy);
    
    return {
        canBuy,
        remaining: Math.max(0, remaining),
        period,
        currentCount: count,
        maxCount
    };
}

// Получение текста о лимите покупок
function getPurchaseLimitText(limitInfo) {
    if (limitInfo.period === 'unlimited') return 'ულიმიტო';
    if (limitInfo.period === 'day') return `დარჩენილია: ${limitInfo.remaining}/${limitInfo.maxCount} დღეს`;
    if (limitInfo.period === 'week') return `დარჩენილია: ${limitInfo.remaining}/${limitInfo.maxCount} კვირაში`;
    return '';
}

// Сохранение в облако
async function saveToSupabase() {
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session) return;

    const userId = session.user.id;
    
    // Округляем баланс до целого числа перед сохранением
    const pointsBalance = Math.round(appState.totalPoints);
    
    console.log('Новый баланс подготовлен к отправке:', appState.totalPoints, '-> округленный:', pointsBalance);
    
    const userData = {
        points_balance: pointsBalance, // Округляем до целого числа
        daily_tasks: appState.history, // Весь массив истории сохраняется сюда
        total_xp: appState.totalXP || 0,
        level: appState.level || 1,
        achievements: appState.achievements || [],
        settings: {
            ...appState.dailyData,
            role: appState.role,
            pairId: appState.pairId,
            partnerId: appState.partnerId,
            dailyBonusId: appState.dailyBonusId,
            dailyBonusDate: appState.dailyBonusDate,
            x2ButtonActive: appState.x2ButtonActive,
            x2ButtonTaskId: appState.x2ButtonTaskId,
            weeklyBonusId: appState.weeklyBonusId,
            weeklyBonusWeek: appState.weeklyBonusWeek,
            x3ButtonActive: appState.x3ButtonActive,
            x3ButtonTaskId: appState.x3ButtonTaskId,
            lastX2UsedAt: appState.lastX2UsedAt,
            lastX3UsedAt: appState.lastX3UsedAt,
            lastDailyDiscount: appState.lastDailyDiscount || null,
            activeDiscount: appState.activeDiscount || null,
            pendingRewards: appState.pendingRewards || [],
            claimedRewardIds: appState.claimedRewardIds || [],
            levelIcon: appState.levelIcon || '',
            userTitleId: appState.userTitleId || '',
            lastSpinAt: appState.lastSpinAt || null,
            lastXpSpinAt: appState.lastXpSpinAt || null,
            pointRollTokens: appState.pointRollTokens || 0,
            xpRollTokens: appState.xpRollTokens || 0,
            lastPointTokenDate: appState.lastPointTokenDate || null,
            lastXpTokenDate: appState.lastXpTokenDate || null,
            taskBonusPoints: appState.taskBonusPoints || {}
        },
        purchase_history: appState.purchaseHistory
    };

    console.log('Отправляемые данные:', userData);
    console.log('Токены в appState перед сохранением:', {
        pointRollTokens: appState.pointRollTokens,
        xpRollTokens: appState.xpRollTokens
    });
    console.log('Токены в userData.settings перед отправкой:', {
        pointRollTokens: userData.settings.pointRollTokens,
        xpRollTokens: userData.settings.xpRollTokens
    });

    const { data, error } = await window.sb
        .from('user_data')
        .upsert({ 
            user_id: userId, 
            ...userData,
            updated_at: new Date().toISOString()
        })
        .select();

    if (error) {
        console.error('Ошибка сохранения в Supabase:', error);
        throw error;
    }

    console.log('Результат сохранения в Supabase:', data);
    if (data && data[0] && data[0].settings) {
        console.log('Токены в базе после сохранения:', {
            pointRollTokens: data[0].settings.pointRollTokens,
            xpRollTokens: data[0].settings.xpRollTokens
        });
    }

    console.log('Данные успешно сохранены в Supabase');
    // НЕ вызываем loadFromSupabase после сохранения!
}

// Загрузка из облака
async function loadFromSupabase() {
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session) return;

    const userId = session.user.id;
    
    const { data, error } = await window.sb
        .from('user_data')
        .select('*')
        .eq('user_id', userId)
        .single();

    if (error && error.code !== 'PGRST116') {
        console.error('Ошибка загрузки:', error);
        return;
    }

    if (data) {
        appState.totalPoints = data.points_balance || 0;
        
        // Проверяем и загружаем историю из daily_tasks
        if (data.daily_tasks && Array.isArray(data.daily_tasks)) {
            appState.history = data.daily_tasks;
        } else {
            appState.history = []; // Всегда инициализируем как массив
        }
        
        appState.dailyData = data.settings || { tasks: {} };
        appState.role = (data.settings && typeof data.settings.role === 'string') ? data.settings.role : null;
        appState.pairId = (data.settings && data.settings.pairId) ? data.settings.pairId : null;
        appState.partnerId = (data.settings && data.settings.partnerId) ? data.settings.partnerId : null;
        appState.purchaseHistory = data.purchase_history || [];

        appState.pendingRewards = (data.settings && Array.isArray(data.settings.pendingRewards)) ? data.settings.pendingRewards : [];
        appState.claimedRewardIds = (data.settings && Array.isArray(data.settings.claimedRewardIds)) ? data.settings.claimedRewardIds : [];
        appState.levelIcon = (data.settings && typeof data.settings.levelIcon === 'string') ? data.settings.levelIcon : '';
        appState.userTitleId = (data.settings && typeof data.settings.userTitleId === 'string') ? data.settings.userTitleId : '';
        
        // Загружаем RPG-данные
        appState.totalXP = data.total_xp || 0;
        appState.level = data.level || 1;
        appState.achievements = data.achievements || [];

        normalizeLevelXp();
        
        // Загружаем бонусные данные
        if (data && data.settings) {
            console.log('Полная структура settings из базы:', data.settings);
            appState.dailyBonusId = data.settings.dailyBonusId;
            appState.dailyBonusDate = data.settings.dailyBonusDate || null;
            appState.x2ButtonActive = data.settings.x2ButtonActive || false;
            appState.x2ButtonTaskId = data.settings.x2ButtonTaskId;
            appState.weeklyBonusId = data.settings.weeklyBonusId;
            appState.weeklyWeek = data.settings.weeklyWeek || null;
            appState.weeklyDate = data.settings.weeklyDate || null;
            appState.x3ButtonActive = data.settings.x3ButtonActive || false;
            appState.x3ButtonTaskId = data.settings.x3ButtonTaskId;
            appState.lastSpinAt = data.settings.lastSpinAt || null;
            appState.lastXpSpinAt = data.settings.lastXpSpinAt || null;
            appState.lastDiscountDate = data.settings.lastDiscountDate || null;
            appState.activeDiscount = data.settings.activeDiscount || null;
            appState.pendingRewards = data.settings.pendingRewards || [];
            appState.claimedRewardIds = data.settings.claimedRewardIds || [];
            appState.pointRollTokens = data.settings.pointRollTokens || 0;
            appState.xpRollTokens = data.settings.xpRollTokens || 0;
            appState.lastPointTokenDate = data.settings.lastPointTokenDate || null;
            appState.lastXpTokenDate = data.settings.lastXpTokenDate || null;
            appState.levelIcon = data.settings.levelIcon || '';
            appState.userTitleId = data.settings.userTitleId || '';
            appState.taskBonusPoints = data.settings.taskBonusPoints || {};
            appState.role = typeof data.settings.role === 'string' ? data.settings.role : appState.role;
            appState.pairId = data.settings.pairId || appState.pairId;
            appState.partnerId = data.settings.partnerId || appState.partnerId;
        }
        
        // Проверяем достижения для подсчета выполнений заданий
        await checkAllTaskAchievements();
        
        console.log('Данные загружены из Supabase');
        console.log('История загружена:', appState.history.length, 'записей');
        console.log('Бонус ID:', appState.dailyBonusId, 'Дата:', appState.dailyBonusDate);
        console.log('RPG данные - Уровень:', appState.level, 'XP:', appState.totalXP, 'Достижений:', appState.achievements.length);
        console.log('Загруженные токены:', {
            pointRollTokens: appState.pointRollTokens,
            xpRollTokens: appState.xpRollTokens
        });
        
        // Обновляем отображение XP и достижений
        updateXPDisplay();

        renderUserTitleBadge();

        updateHeaderTitle();

        // Показываем награды, если они ожидают подтверждения
        await showPendingRewardsIfAny();

        // Загружаем pending tasks для статусов "⏳ На проверке"
        await refreshMyPendingTasks();

        await maybeGrantLvl3StreakReward();
        
        // Если мы на вкладке достижений, рендерим их
        if (document.querySelector('.tab-content.active').id === 'achievements-tab') {
            renderAchievements();
        }
    }
}

// Функция для рендеринга достижений
function renderAchievements() {
    const achievementsTab = document.getElementById('achievements-tab');
    if (!achievementsTab) {
        console.error('Achievements tab element not found');
        return;
    }

    // Получаем предопределенные достижения
    const predefinedAchievements = getPredefinedAchievements();
    const userAchievements = appState.achievements || [];
    
    // Получаем статистику для проверки условий
    const taskHistory = appState.history.filter(entry => entry.type === 'task');
    const taskCount = taskHistory.length;
    const x2Count = appState.history.filter(entry => entry.bonus === 'x2').length;
    
    // Очищаем контейнер
    achievementsTab.innerHTML = `
        <div class="achievements-container">
            <div class="achievements-grid" id="achievementsGrid"></div>
        </div>
    `;
    
    const achievementsGrid = document.getElementById('achievementsGrid');
    if (!achievementsGrid) return;
    
    // Рендерим все достижения
    predefinedAchievements.forEach(achievement => {
        const isEarned = userAchievements.some(a => a.achievement_id === achievement.id);
        const isClaimable = checkIfAchievementClaimable(achievement.id, taskCount, x2Count, appState.level);
        
        const achievementCard = document.createElement('div');
        achievementCard.className = `achievement-card ${isEarned ? 'earned' : ''} ${isClaimable ? 'claimable' : ''}`;
        
        achievementCard.innerHTML = `
            <div class="achievement-icon">${achievement.icon}</div>
            <div class="achievement-details">
                <h3>${achievement.name}</h3>
                <p>${achievement.description}</p>
                <div class="achievement-reward">
                    <span class="xp-reward">+${achievement.xp} XP</span>
                    <span class="points-reward">+${achievement.points} pts</span>
                </div>
                ${isEarned ? 
                    '<div class="achievement-badge">მიღებულია</div>' : 
                    isClaimable ? 
                        '<button class="claim-button" data-achievement-id="' + achievement.id + '">მიღება</button>' :
                        '<div class="achievement-progress">პროგრესი</div>'
                }
            </div>
        `;
        
        // Добавляем обработчик для кнопки Claim
        const claimButton = achievementCard.querySelector('.claim-button');
        if (claimButton) {
            claimButton.addEventListener('click', () => claimAchievement(achievement.id));
        }
        
        achievementsGrid.appendChild(achievementCard);
    });
}

// Функция для проверки, можно ли получить достижение
function checkIfAchievementClaimable(achievementId, taskCount, x2Count, userLevel) {
    const userAchievements = appState.achievements || [];
    
    // Если достижение уже получено, оно не может быть получено снова
    if (userAchievements.some(a => (a.achievement_id || a.id) === achievementId)) {
        return false;
    }
    
    // Проверяем условия для каждого достижения
    switch(achievementId) {
        case 'first_task':
            return taskCount >= 1;
        case 'task_master':
            return taskCount >= 10;
        case 'x2_collector':
            return x2Count >= 5;
        case 'level_5':
            return userLevel >= 5;
        case 'level_10':
            return userLevel >= 10;
        case 'level_20':
            return userLevel >= 20;
        case 'veteran':
            return userLevel >= 50;
        default:
            return false;
    }
}

// Функция для получения награды за достижение
async function claimAchievement(achievementId) {
    try {
        const alreadyEarned = (appState.achievements || []).some(a => (a.achievement_id || a.id) === achievementId);
        if (alreadyEarned) {
            console.log('Achievement already earned, cannot claim again:', achievementId);
            renderAchievements();
            return false;
        }

        // Находим достижение в предопределенных
        const predefinedAchievements = getPredefinedAchievements();
        const achievement = predefinedAchievements.find(a => a.id === achievementId);
        
        if (!achievement) {
            console.error('Achievement not found:', achievementId);
            return false;
        }
        
        // Добавляем достижение
        const success = await addAchievement(
            achievement.id, 
            achievement.name, 
            achievement.description, 
            achievement.icon
        );
        
        if (success) {
            playSfx('achievement');
            // Добавляем награды (XP и поинты)
            await addXP(achievement.xp, `achievement_${achievement.id}`);
            appState.totalPoints += achievement.points;
            updatePointsDisplay();
            await saveToSupabase();
            
            // Показываем уведомление
            showNotification(`მიღწევა გაიხსნა: ${achievement.name}! +${achievement.xp} XP და +${achievement.points} pts`, 'success');
            
            // Обновляем отображение достижений
            renderAchievements();
        }
        
        return success;
    } catch (error) {
        console.error('Error claiming achievement:', error);
        return false;
    }
}

// Получение предопределенных достижений
function getPredefinedAchievements() {
    return [
        {
            id: 'first_task',
            name: 'პირველი ნაბიჯები',
            description: 'შეასრულე პირველი დავალება',
            icon: '🎯',
            xp: 10,
            points: 5
        },
        {
            id: 'task_master',
            name: 'დავალებების ოსტატი',
            description: 'შეასრულე 10 დავალება',
            icon: '⭐',
            xp: 100,
            points: 25
        },
        {
            id: 'x2_collector',
            name: 'X2 კოლექციონერი',
            description: 'გამოიყენე X2 ბონუსი 5-ჯერ',
            icon: '🔥',
            xp: 100,
            points: 25
        },
        {
            id: 'level_5',
            name: 'მიაღწიე 5 Level',
            description: 'მიაღწიე 5 Level',
            icon: '🏅',
            xp: 100,
            points: 50
        },
        {
            id: 'level_10',
            name: 'მიაღწიე 10 Level',
            description: 'მიაღწიე 10 Level',
            icon: '🏆',
            xp: 250,
            points: 100
        },
        {
            id: 'level_20',
            name: 'გამოცდილი მოთამაშე',
            description: 'მიაღწიე 20 Level',
            icon: '🏆',
            xp: 500,
            points: 200
        },
        {
            id: 'veteran',
            name: 'ვეტერანი',
            description: 'მიაღწიე 50 Level',
            icon: '🏅',
            xp: 1000,
            points: 300
        },
        {
            id: 'bank_manager',
            name: 'ბანკის მენეჯერი',
            description: 'დააგროვე ჯამში 1000 ქულა',
            icon: '💰',
            xp: 300,
            points: 100
        },
        {
            id: 'shopaholic',
            name: 'შოპაჰოლიკი',
            description: 'გააკეთე 10 შეძენა მაღაზიაში',
            icon: '🛍️',
            xp: 100,
            points: 50
        },
        {
            id: 'big_spender',
            name: 'დიდი მხარჯველი',
            description: 'დახარჯე 1000 ქულა მაღაზიაში',
            icon: '💸',
            xp: 200,
            points: 100
        },
        {
            id: 'daily_streak',
            name: 'დღიური სერია',
            description: 'შეასრულე დავალებები 7 დღე ზედიზედ',
            icon: '🔥',
            xp: 150,
            points: 75
        },
        {
            id: 'early_bird',
            name: 'ადრიანი ჩიტი',
            description: 'შეასრულე დავალება 09:00-მდე',
            icon: '🌅',
            xp: 50,
            points: 25
        },
        {
            id: 'night_owl',
            name: 'ღამის ბუ',
            description: 'შეასრულე დავალება 22:00-ის შემდეგ',
            icon: '🌙',
            xp: 50,
            points: 25
        },
        {
            id: 'perfectionist',
            name: 'პერფექციონისტი',
            description: 'შეასრულე ყველა დღიური დავალება',
            icon: '�',
            xp: 200,
            points: 100
        }
    ];
}

// Функция для рендеринга достижений
function renderAchievements() {
    const achievementsTab = document.getElementById('achievements-tab');
    if (!achievementsTab) {
        console.error('Achievements tab element not found');
        return;
    }

    // Получаем предопределенные достижения
    const predefinedAchievements = getPredefinedAchievements();
    const userAchievements = appState.achievements || [];
    
    // Получаем заработанные достижения пользователя
    const earnedAchievementIds = new Set(userAchievements.map(a => a.achievement_id || a.id));

    // Получаем статистику для проверки условий
    const taskHistory = appState.history.filter(entry => entry.type === 'task');
    const taskCount = taskHistory.length;
    const x2Count = appState.history.filter(entry => entry.bonus === 'x2').length;

    let achievementsHTML = `
        <div class="achievements-container">
            <h2>მიღწევები</h2>
            <div class="achievements-grid" id="achievementsGrid"></div>
        </div>
    `;

    achievementsTab.innerHTML = achievementsHTML;

    const achievementsGrid = document.getElementById('achievementsGrid');
    if (!achievementsGrid) {
        console.log('Achievements grid element not found');
        return;
    }

    predefinedAchievements.forEach(achievement => {
        const isEarned = earnedAchievementIds.has(achievement.id);
        const isClaimable = checkIfAchievementClaimable(achievement.id, taskCount, x2Count, appState.level);

        const achievementCard = document.createElement('div');
        achievementCard.className = `achievement-card ${isEarned ? 'earned' : ''} ${isClaimable ? 'claimable' : ''}`;

        achievementCard.innerHTML = `
            <div class="achievement-icon">${achievement.icon || '🏆'}</div>
            <div class="achievement-details">
                <h3>${achievement.name}</h3>
                <p>${achievement.description}</p>
                <div class="achievement-reward">
                    <span class="xp-reward">+${achievement.xp} XP</span>
                    <span class="points-reward">+${achievement.points} pts</span>
                </div>
                ${isEarned ?
                    '<div class="achievement-badge">მიღებულია</div>' :
                    isClaimable ?
                        '<button class="claim-button" data-achievement-id="' + achievement.id + '">მიღება</button>' :
                        '<div class="achievement-progress">პროგრესი</div>'
                }
            </div>
        `;

        const claimButton = achievementCard.querySelector('.claim-button');
        if (claimButton) {
            claimButton.addEventListener('click', () => claimAchievement(achievement.id));
        }

        achievementsGrid.appendChild(achievementCard);
    });

    console.log('Достижения отрендерены');
}

// Обновление отображения поинтов
function updatePointsDisplay() {
    const pointsDisplay = document.getElementById('totalPoints');
    if (pointsDisplay) {
        const oldValue = pointsDisplay.textContent;
        pointsDisplay.textContent = appState.totalPoints.toFixed(1);
        console.log('Баланс обновлен:', oldValue, '->', pointsDisplay.textContent);
    } else {
        console.log('totalPoints элемент не найден!');
    }
    
    // Обновляем баланс и в админ-панели
    const adminBalance = document.getElementById('adminBalance');
    if (adminBalance) {
        const oldValue = adminBalance.textContent;
        adminBalance.textContent = appState.totalPoints.toFixed(1);
        console.log('Админ баланс обновлен:', oldValue, '->', adminBalance.textContent);
    } else {
        console.log('adminBalance не найден!');
    }
}

// Обработка выполнения задачи
async function handleTaskComplete(e) {
    console.log('=== Начало выполнения задачи ===');
    console.log('Клик по кнопке:', e.target);
    
    const taskId = parseInt(e.target.getAttribute('data-task-id'));
    
    console.log('ID задачи:', taskId);
    
    const task = tasks.find(t => t.id === taskId);
    console.log('Найденная задача:', task);
    
    if (!task) {
        console.log('Задача не найдена!');
        return;
    }

    // Проверяем лимиты перед выполнением
    const limitInfo = checkLimits(task);
    console.log('Проверка лимитов:', limitInfo);
    
    if (!limitInfo.canComplete) {
        console.log('Лимит исчерпан!');
        showNotification(`ლიმიტი ამოიწურა! ${getLimitText(limitInfo)}`, 'error');
        return;
    }

    // Всегда выполняем задачу 1 раз
    const count = 1;
    
    // Применяем множитель и бонусы
    const x3Mul = applyX3ToTask(taskId);
    const x2Mul = applyX2ToTask(taskId);
    const bonusMultiplier = x3Mul !== 1 ? x3Mul : x2Mul;
    const bonusPoints = getTaskBonusPoints(taskId);
    let totalPoints = (task.points + bonusPoints) * count * bonusMultiplier;
    
    console.log('💰 Подсчет очков для задачи:', task.name);
    console.log('- Базовые очки:', task.points);
    console.log('- Бонус от достижений:', bonusPoints);
    console.log('- Множитель:', bonusMultiplier);
    console.log('- Итого очков:', totalPoints);
    
    console.log('Баланс до выполнения:', appState.totalPoints, '(тип:', typeof appState.totalPoints, ')');
    console.log('Выполнение задачи:', task.name, 'множитель:', bonusMultiplier, 'очки:', totalPoints);
    
    // Если уже есть pending по этой задаче — не даём отправить повторно
    const alreadyPending = Array.isArray(appState.pendingTasks)
        ? appState.pendingTasks.some(t => String(t.task_id) === String(task.id) && t.status === 'pending')
        : false;
    if (alreadyPending) {
        showNotification('⏳ Уже отправлено на проверку', 'info');
        return;
    }

    // Обновляем ежедневные данные (локально помечаем как pending)
    if (!appState.dailyData) {
        appState.dailyData = { date: appState.currentDate, tasks: {} };
    }
    
    if (!appState.dailyData.tasks) {
        appState.dailyData.tasks = {};
    }
    
    console.log('dailyData до обновления:', appState.dailyData);
    console.log('tasks объект:', appState.dailyData.tasks);
    
    // Сохраняем информацию о выполнении задачи
    const taskExecution = {
        taskId: task.id,
        count: count,
        completed: false,
        status: 'pending',
        timestamp: new Date().toISOString(),
        type: task.type // Сохраняем тип задачи (daily, weekly, monthly, unlimited)
    };
    
    appState.dailyData.tasks[task.id] = taskExecution;
    
    console.log('Сохранено выполнение задачи:', taskExecution);
    console.log('dailyData после обновления:', appState.dailyData);

    // XP за задачу (но начислим только после подтверждения)
    const xpGained = Math.floor(totalPoints * 5);

    const submitResult = await submitTaskForReview({
        task_id_param: task.id,
        task_name_param: task.name,
        count_param: count,
        points_param: Math.round(Number(totalPoints) || 0),
        xp_param: Math.round(Number(xpGained) || 0),
        bonus_param: bonusMultiplier === 3 ? 'x3' : (bonusMultiplier === 2 ? 'x2' : null)
    });

    if (!submitResult || !submitResult.pending_task_id) {
        showNotification('შემოწმებაზე გაგზავნა ვერ მოხერხდა', 'error');
        taskExecution.status = 'error';
        appState.dailyData.tasks[task.id] = taskExecution;
        return;
    }

    if (bonusMultiplier === 3) {
        appState.x3ButtonActive = false;
        appState.x3ButtonTaskId = null;
        appState.lastX3UsedAt = Date.now();
    }

    if (bonusMultiplier === 2) {
        appState.x2ButtonActive = false;
        appState.x2ButtonTaskId = null;
        appState.lastX2UsedAt = Date.now();
    }

    taskExecution.pendingTaskId = submitResult.pending_task_id;
    appState.dailyData.tasks[task.id] = taskExecution;

    // Обновляем pending tasks из базы
    await refreshMyPendingTasks();

    // Обновляем интерфейс
    if (DEBUG_MODE) console.log('Обновляем интерфейс...');
    updatePointsDisplay();
    updateXPDisplay(); // Обновляем RPG-статистику
    renderDailyTasks();
    renderHistory();

    playSfx('task_complete');

    // Сохраняем локальные отметки (pending) в settings
    await saveToSupabase();

    showNotification(`⏳ Отправлено на проверку: ${task.name}`, 'success');
}

function renderAll() {
    updatePointsDisplay();
    updateXPDisplay(); // Обновляем RPG-статистику включая титулы
    updateSpinButton();
    updateXpSpinButton();
    checkAndAwardTokens(); // Проверяем и выдаем токены за задания
    renderDailyTasks();
    renderHistory();
    renderShop();
}

// Отрисовка ежедневных задач с категориями
function renderDailyTasksNow() {
    const dailyTasksContainer = document.getElementById('dailyTasks');
    if (!dailyTasksContainer) return;
    
    dailyTasksContainer.innerHTML = '';

    const isMobileView = IS_MOBILE;

    const buildTasksIntoGrid = (tasksGrid, category) => {
        tasksGrid.innerHTML = '';
        category.tasks.forEach(task => {
            const taskDiv = document.createElement('div');
            taskDiv.className = 'task-item';
            
            // Проверяем лимиты с логированием
            if (DEBUG_MODE) console.log('=== Проверка лимитов для задачи:', task.name, '===');
            const limitInfo = checkLimits(task);
            if (DEBUG_MODE) console.log('Результат проверки:', limitInfo);
            
            // Проверяем бонусный статус
            const bonusStatus = getBonusStatus(task.id);
            if (DEBUG_MODE) console.log('Бонусный статус для', task.name, ':', bonusStatus);
            
            const completed = isTaskCompleted(task);
            if (completed) {
                taskDiv.classList.add('completed');
            }

            const pendingForTask = Array.isArray(appState.pendingTasks)
                ? appState.pendingTasks.find(t => String(t.task_id) === String(task.id) && t.status === 'pending')
                : null;
            
            // Добавляем класс для задачи с активированным X2
            if (appState.x2ButtonActive && appState.x2ButtonTaskId == task.id) {
                taskDiv.classList.add('x2-active');
                if (DEBUG_MODE) console.log('🔥 X2 АКТИВНАЯ ЗАДАЧА:', task.name);
            }
            
            // Определяем состояние кнопки
            let buttonText = 'Выполнить';
            let buttonDisabled = completed;
            
            if (!limitInfo.canComplete) {
                buttonText = 'Лимит исчерпан';
                buttonDisabled = true;
                taskDiv.classList.add('limit-exceeded');
                if (DEBUG_MODE) console.log('Задача заблокирована по лимитам:', task.name);
            }

            if (pendingForTask) {
                buttonText = '⏳ На проверке';
                buttonDisabled = true;
                taskDiv.classList.add('pending');
            }
            
            // Формируем текст поинтов с учетом бонуса
            let pointsText = task.points + ' pts';
            const bonusPoints = getTaskBonusPoints(task.id);
            console.log(`🎨 Отображение задачи ${task.name}: базовые=${task.points}, бонус=${bonusPoints}`);
            if (bonusPoints > 0) {
                pointsText = task.points + ' pts <span class="bonus-badge">+' + bonusPoints + '</span>';
            }
            if (appState.x3ButtonActive && appState.x3ButtonTaskId === task.id) {
                const totalPoints = (task.points + bonusPoints) * 3;
                pointsText = task.points + ' pts <span class="bonus-badge">+' + bonusPoints + '</span> <span class="x2-badge">X3</span>';
            } else if (appState.x2ButtonActive && appState.x2ButtonTaskId === task.id) {
                const totalPoints = (task.points + bonusPoints) * 2;
                pointsText = task.points + ' pts <span class="bonus-badge">+' + bonusPoints + '</span> <span class="x2-badge">X2</span>';
            }
            
            console.log(`🎨 Итоговый текст для ${task.name}: "${pointsText}"`);
            
            // Формируем текст лимитов
            let limitText = getLimitText(limitInfo);
            if (bonusStatus.buttonActive && bonusStatus.remaining > 0) {
                limitText += ' (X2: ' + bonusStatus.remaining + '/2)';
            }
            
            // Добавляем прогресс-бары достижений
            const achievementProgress = getTaskAchievementProgress(task.id);
            let progressHtml = '';
            if (achievementProgress) {
                progressHtml = '<div class="achievement-progress">' + 
                    achievementProgress.map(prog => 
                        '<div class="progress-item">' +
                        '<div class="progress-bar">' +
                        '<div class="progress-fill" style="width: ' + prog.percent + '%"></div>' +
                        '</div>' +
                        '<span class="progress-text">' + prog.current + '/' + prog.required + ' (+' + prog.bonus + ' pts)</span>' +
                        '</div>'
                    ).join('') +
                    '</div>';
            }
            
            const cancelBtnHtml = pendingForTask
                ? '<button class="task-cancel-btn" data-pending-id="' + pendingForTask.id + '" data-task-id="' + task.id + '" style="margin-left:8px; padding:8px 10px; border-radius:10px; border:1px solid rgba(0,0,0,0.15); background:#fff; cursor:pointer;">Отменить</button>'
                : '';

            const taskHtml = '<div class="task-left"><span class="task-name">' + task.name + '</span><div class="task-meta"><span class="task-points">' + pointsText + '</span><span class="task-limits">' + limitText + '</span></div>' + progressHtml + '</div><div class="task-right"><button class="task-complete-btn" data-task-id="' + task.id + '"' + (buttonDisabled ? ' disabled' : '') + '>' + buttonText + '</button>' + cancelBtnHtml + '</div>';
            
            taskDiv.innerHTML = taskHtml;
            tasksGrid.appendChild(taskDiv);
        });
    };
    
    Object.entries(taskCategories).forEach(([categoryKey, category]) => {
        const categoryDiv = document.createElement('div');
        categoryDiv.className = 'task-category';
        
        const categoryHeader = document.createElement('div');
        categoryHeader.className = 'category-header';
        categoryHeader.innerHTML = '<h3><i class="fas ' + category.icon + '"></i> ' + category.name + '</h3><button class="category-toggle"><i class="fas fa-chevron-down"></i></button>';
        
        const categoryContent = document.createElement('div');
        categoryContent.className = 'category-content';

        if (isMobileView) {
            categoryContent.classList.add('collapsed');
        }
        
        const tasksGrid = document.createElement('div');
        tasksGrid.className = 'tasks-grid';

        if (!isMobileView) {
            buildTasksIntoGrid(tasksGrid, category);
            tasksGrid.dataset.rendered = '1';
        } else {
            tasksGrid.dataset.rendered = '0';
        }
        
        categoryContent.appendChild(tasksGrid);
        categoryDiv.appendChild(categoryHeader);
        categoryDiv.appendChild(categoryContent);
        dailyTasksContainer.appendChild(categoryDiv);
        
        // Обработчик для выпадающего списка
        categoryHeader.addEventListener('click', () => {
            categoryContent.classList.toggle('collapsed');
            const icon = categoryHeader.querySelector('.category-toggle i');
            icon.classList.toggle('fa-chevron-down');
            icon.classList.toggle('fa-chevron-up');

            if (isMobileView && categoryContent.classList.contains('collapsed') === false) {
                if (tasksGrid.dataset.rendered !== '1') {
                    buildTasksIntoGrid(tasksGrid, category);
                    tasksGrid.dataset.rendered = '1';
                }
            }
        });
    });
    
    // Обновляем кнопку X2
    updateX2Button();

    updateX3Button();

    updateStreakStatus();
    
    if (!dailyTasksContainer.dataset.bound) {
        dailyTasksContainer.dataset.bound = '1';

        dailyTasksContainer.addEventListener('click', (e) => {
            const completeBtn = e.target.closest('.task-complete-btn');
            if (completeBtn && dailyTasksContainer.contains(completeBtn)) {
                handleTaskComplete({ target: completeBtn });
            }
        });

        dailyTasksContainer.addEventListener('click', async (e) => {
            const cancelBtn = e.target.closest('.task-cancel-btn');
            if (!cancelBtn || !dailyTasksContainer.contains(cancelBtn)) return;

            const pendingId = cancelBtn.getAttribute('data-pending-id');
            const taskId = cancelBtn.getAttribute('data-task-id');
            if (!pendingId) return;

            cancelBtn.disabled = true;
            try {
                const ok = await cancelPendingTask(pendingId);
                if (ok) {
                    appState.pendingTasks = (appState.pendingTasks || []).filter(t => String(t.id) !== String(pendingId));
                    if (appState.dailyData?.tasks?.[taskId]) {
                        delete appState.dailyData.tasks[taskId];
                    }
                    await saveToSupabase();
                    renderDailyTasks();
                    showNotification('მოთხოვნა გაუქმებულია', 'success');
                }
            } finally {
                cancelBtn.disabled = false;
            }
        });
    }
}

// Обновление состояния кнопки X2
function updateX2Button() {
    const x2Button = document.getElementById('x2Button');
    if (!x2Button) {
        if (DEBUG_MODE) console.log('Кнопка X2 не найдена!');
        return;
    }

    if (isCooldownActive(appState.lastX2UsedAt, X2_COOLDOWN_MS)) {
        x2Button.disabled = true;
        x2Button.classList.remove('active');
        x2Button.innerHTML = '<span class="x2-icon">🔥</span><span class="x2-text">cooldown</span>';
        x2Button.title = 'X2 cooldown: 24 საათი გამოყენებიდან';
        return;
    }
    
    const today = new Date().toISOString().split('T')[0];
    
    // Проверяем лимит использования кнопки (1 раз в день)
    const todayStart = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    let x2UsesToday = 0;
    
    if (appState.history && Array.isArray(appState.history)) {
        appState.history.forEach(entry => {
            if (entry.bonus === 'x2') {
                const entryDate = new Date(entry.date);
                if (entryDate >= todayStart && entryDate < new Date(todayStart.getTime() + 24 * 60 * 60 * 1000)) {
                    x2UsesToday++;
                }
            }
        });
    }
    
    const remainingUses = Math.max(0, 1 - x2UsesToday);
    
    if (DEBUG_MODE) console.log('X2 использований сегодня:', x2UsesToday, 'Осталось:', remainingUses);
    
    if (remainingUses === 0) {
        // Кнопка исчерпана на сегодня
        x2Button.disabled = true;
        x2Button.classList.remove('active');
        x2Button.innerHTML = '<span class="x2-icon">🔥</span><span class="x2-text">ხვალ</span>';
        x2Button.title = 'X2 ლიმიტი ამოიწურა დღეს! დაბრუნდეთ ხვალ.';
    } else if (appState.x2ButtonActive) {
        // Кнопка активна
        x2Button.disabled = false;
        x2Button.classList.add('active');
        x2Button.innerHTML = '<span class="x2-icon">🔥</span><span class="x2-text">X2 აქტიურია (' + remainingUses + '/1)</span>';
        x2Button.title = 'X2 ბონუსი გააქტიურებულია! დარჩენილია გამოყენებები: ' + remainingUses;
    } else {
        // Кнопка неактивна
        x2Button.disabled = false;
        x2Button.classList.remove('active');
        x2Button.innerHTML = '<span class="x2-icon">🔥</span><span class="x2-text">გააქტიურე X2</span>';
        x2Button.title = 'გააქტიურე X2 ბონუსი (დარჩენილია ' + remainingUses + ' ჯერ დღეს)';
    }
    
    if (DEBUG_MODE) console.log('Кнопка X2 обновлена. Осталось использований:', remainingUses);
}

function updateStreakStatus() {
    const el = document.getElementById('streakStatus');
    if (!el) return;

    const lvl = Number(appState.level) || 1;
    if (lvl < 3) {
        el.style.display = 'none';
        return;
    }

    el.style.display = '';

    const d0 = getIsoDateDaysAgo(0);
    const d1 = getIsoDateDaysAgo(1);
    const d2 = getIsoDateDaysAgo(2);
    const lastAwardDate = appState.dailyData?.passives?.lvl3StreakLastAwardDate;
    const cooldown = (lastAwardDate === d0 || lastAwardDate === d1 || lastAwardDate === d2);

    const ok0 = countApprovedTasksOnDate(d0) >= 3;
    const ok1 = countApprovedTasksOnDate(d1) >= 3;
    const ok2 = countApprovedTasksOnDate(d2) >= 3;
    const progress = ok0 ? (ok1 ? (ok2 ? 3 : 2) : 1) : 0;

    if (cooldown) {
        el.innerHTML = '<span class="x2-icon">🧠</span><span class="x2-text">ბაფი მიღებულია</span>';
        el.title = 'ბონუსი უკვე მიღებულია ბოლო 3 დღეში';
        el.style.opacity = '0.9';
    } else {
        el.innerHTML = '<span class="x2-icon">🧠</span><span class="x2-text">სერია ' + progress + '/3</span>';
        el.title = 'მიიღე +10 pts და +200 XP: 3 დავალება დღეში 3 დღე ზედიზედ';
        el.style.opacity = '1';
    }
}

// Отрисовка истории
function renderHistoryNow() {
    const historyContent = document.getElementById('historyContent');
    if (!historyContent) {
        if (DEBUG_MODE) console.log('historyContent not found!');
        return;
    }
    
    historyContent.innerHTML = '';
    
    // Убедимся что appState.history это массив
    if (!appState.history || !Array.isArray(appState.history) || appState.history.length === 0) {
        historyContent.innerHTML = '<p>ისტორია ცარიელია</p>';
        return;
    }
    
    if (DEBUG_MODE) console.log('Рендерим историю с', appState.history.length, 'записями');
    
    appState.history.forEach(entry => {
        const entryDiv = document.createElement('div');
        entryDiv.className = 'history-entry';
        
        // Определяем класс и цвет в зависимости от типа
        let colorClass = 'positive'; // по умолчанию зеленый
        let sign = '+';
        let icon = '📝';
        
        if (entry.type === 'purchase') {
            colorClass = 'purchase';
            sign = '-';
            icon = '🛒';
        } else if (entry.type === 'admin') {
            colorClass = 'admin';
            sign = '-';
            icon = '⚙️';
        } else if (entry.bonus === 'x2') {
            colorClass = 'bonus';
            icon = '🔥';
        }
        
        entryDiv.classList.add(colorClass);
        
        const date = new Date(entry.date);
        const dateStr = date.toLocaleDateString('ka-GE');
        const timeStr = date.toLocaleTimeString('ka-GE', { hour: '2-digit', minute: '2-digit' });
        
        // Формируем описание
        let description = entry.taskName || entry.description || 'უცნობი ოპერაცია';
        
        entryDiv.innerHTML = '<div class="history-left"><span class="history-icon">' + icon + '</span><div class="history-info"><strong>' + description + '</strong><small>' + dateStr + ' ' + timeStr + '</small></div></div><div class="history-right"><span class="history-amount" style="color: ' + (colorClass === 'positive' ? '#28a745' : colorClass === 'purchase' ? '#dc3545' : colorClass === 'admin' ? '#6c757d' : '#ff6b6b') + '; font-weight: bold;">' + sign + entry.points + ' ქულა</span></div>';
        
        historyContent.appendChild(entryDiv);
    });
    
    if (DEBUG_MODE) console.log('История отрендерена');
}

// Проверка выполнения задачи
function isTaskCompleted(task) {
    if (task.type === 'unlimited') return false;
    
    const today = new Date().toISOString().split('T')[0];
    const taskData = appState.dailyData?.tasks?.[task.id];
    
    if (!taskData) return false;
    
    if (task.type === 'daily') {
        return taskData.date === today;
    } else if (task.type === 'weekly') {
        const taskDate = new Date(taskData.timestamp);
        const weekAgo = new Date();
        weekAgo.setDate(weekAgo.getDate() - 7);
        return taskDate > weekAgo;
    } else if (task.type === 'monthly') {
        const taskDate = new Date(taskData.timestamp);
        const monthAgo = new Date();
        monthAgo.setMonth(monthAgo.getMonth() - 1);
        return taskDate > monthAgo;
    }
    
    return false;
}

// Функции для управления токенами колес
function addSpinTokens(userId, pointTokens = 0, xpTokens = 0) {
    // Эта функция может быть вызвана из админ-панели
    if (pointTokens > 0) {
        appState.pointRollTokens += pointTokens;
        showNotification(`Выдано ${pointTokens} токенов POINT ROLL`, 'success');
    }
    if (xpTokens > 0) {
        appState.xpRollTokens += xpTokens;
        showNotification(`Выдано ${xpTokens} токенов XP ROLL`, 'success');
    }
    updateSpinButton();
    updateXpSpinButton();
    saveToSupabase();
}

// Функция для проверки и выдачи токенов за задания
function checkAndAwardTokens() {
    const approvedToday = countApprovedTasksToday();
    const today = new Date().toDateString();
    
    // POINT ROLL: 1 токен за 3 задания (1 раз в день)
    if (approvedToday >= 3) {
        const lastAwarded = appState.lastPointTokenDate;
        if (!lastAwarded || new Date(lastAwarded).toDateString() !== today) {
            appState.pointRollTokens += 1;
            appState.lastPointTokenDate = new Date().toISOString();
            // Убрали уведомление о токене
            console.log('POINT ROLL: выдан токен, всего:', appState.pointRollTokens);
        }
    }
    
    // XP ROLL: 1 токен за 5 заданий (1 раз в день)
    if (approvedToday >= 5) {
        const lastAwarded = appState.lastXpTokenDate;
        if (!lastAwarded || new Date(lastAwarded).toDateString() !== today) {
            appState.xpRollTokens += 1;
            appState.lastXpTokenDate = new Date().toISOString();
            // Убрали уведомление о токене
            console.log('XP ROLL: выдан токен, всего:', appState.xpRollTokens);
        }
    }
    
    updateSpinButton();
    updateXpSpinButton();
}

// Функция для проверки доступности ежедневной скидки
function isDailyDiscountAvailable() {
    // Если есть активная скидка - нельзя получить новую
    if (appState.activeDiscount && Date.now() < appState.activeDiscount.expiresAt) {
        return false;
    }
    
    if (!appState.lastDiscountDate) return true;
    const lastDate = new Date(appState.lastDiscountDate);
    const today = new Date();
    return lastDate.getDate() !== today.getDate() || 
           lastDate.getMonth() !== today.getMonth() || 
           lastDate.getFullYear() !== today.getFullYear();
}

// Получить время до следующей скидки
function getDailyDiscountTimeLeft() {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    return tomorrow - now;
}

// Получить ежедневную скидку
function claimDailyDiscount() {
    if (!isDailyDiscountAvailable()) {
        showNotification('Скидка уже получена сегодня!', 'error');
        return;
    }
    
    // Случайный товар для скидки
    const randomItem = shopItems[Math.floor(Math.random() * shopItems.length)];
    const discountPercent = Math.floor(Math.random() * 31) + 10; // 10-40%
    
    // Устанавливаем активную скидку
    appState.activeDiscount = {
        itemId: randomItem.id,
        percent: discountPercent,
        expiresAt: Date.now() + (24 * 60 * 60 * 1000) // 24 часа
    };
    
    // Обновляем дату последней скидки
    appState.lastDiscountDate = new Date().toISOString();
    
    // Обновляем интерфейс
    updateDailyDiscountButton();
    renderShop();
    
    // Показываем уведомление
    showNotification(`🎉 Получена скидка ${discountPercent}% на ${randomItem.name}!`, 'success');
    
    // Показываем информацию о скидке на экран
    showDiscountInfo(randomItem, discountPercent);
    
    // Сохраняем в Supabase
    saveToSupabase();
}

// Показать информацию о скидке на экран
function showDiscountInfo(item, discountPercent) {
    // Создаем элемент для отображения скидки
    const discountInfo = document.createElement('div');
    discountInfo.className = 'discount-info';
    discountInfo.innerHTML = `
        <div class="discount-banner">
            <span class="discount-icon">🎉</span>
            <span class="discount-text">СКИДКА ${discountPercent}%</span>
            <span class="discount-item">${item.name}</span>
            <span class="discount-close" onclick="this.parentElement.parentElement.remove()">×</span>
        </div>
    `;
    
    // Добавляем стили если их нет
    if (!document.getElementById('discount-styles')) {
        const styles = document.createElement('style');
        styles.id = 'discount-styles';
        styles.textContent = `
            .discount-info {
                position: fixed;
                top: 80px;
                right: 20px;
                z-index: 1000;
                animation: slideIn 0.5s ease-out;
            }
            
            .discount-banner {
                background: linear-gradient(135deg, #ff6b6b, #ee5a24);
                color: white;
                padding: 15px 20px;
                border-radius: 12px;
                box-shadow: 0 4px 20px rgba(238, 90, 36, 0.4);
                display: flex;
                align-items: center;
                gap: 10px;
                font-weight: bold;
                max-width: 300px;
                position: relative;
            }
            
            .discount-icon {
                font-size: 24px;
            }
            
            .discount-text {
                font-size: 18px;
                text-shadow: 0 2px 4px rgba(0,0,0,0.3);
            }
            
            .discount-item {
                font-size: 14px;
                opacity: 0.9;
            }
            
            .discount-close {
                position: absolute;
                top: 5px;
                right: 10px;
                cursor: pointer;
                font-size: 20px;
                opacity: 0.8;
                transition: opacity 0.3s;
            }
            
            .discount-close:hover {
                opacity: 1;
            }
            
            @keyframes slideIn {
                from {
                    transform: translateX(100%);
                    opacity: 0;
                }
                to {
                    transform: translateX(0);
                    opacity: 1;
                }
            }
        `;
        document.head.appendChild(styles);
    }
    
    // Добавляем на страницу
    document.body.appendChild(discountInfo);
    
    // Автоматически убираем через 10 секунд
    setTimeout(() => {
        if (discountInfo.parentElement) {
            discountInfo.remove();
        }
    }, 10000);
}

// Функция для проверки, куплен ли товар
function isShopItemPurchased(itemId) {
    if (!appState.purchases || !Array.isArray(appState.purchases)) return false;
    return appState.purchases.some(purchase => 
        purchase.itemId === itemId && 
        purchase.status === 'completed'
    );
}

// Отрисовка магазина
function renderShop() {
    if (!isTabActive('shop')) return;
    if (DEBUG_MODE) console.log('renderShop called');
    const shopGrid = document.getElementById('shopGrid');
    if (DEBUG_MODE) console.log('shopGrid element:', shopGrid);
    if (!shopGrid) {
        if (DEBUG_MODE) console.log('shopGrid not found!');
        return;
    }

    if (DEBUG_MODE) console.log('Текущий баланс:', appState.totalPoints);
    if (DEBUG_MODE) console.log('shopItems:', shopItems);
    shopGrid.innerHTML = '';
    
    const userLevel = Number(appState.level) || 1;

    shopItems.forEach(item => {
        if (DEBUG_MODE) console.log('=== Рендер товара:', item.name, '===');

        const minLevel = Math.max(1, Number(item.minLevel) || 1);
        const isLockedByLevel = userLevel < minLevel;
        const isOneTime = item.oneTime === true;
        const isPurchased = isOneTime ? isShopItemPurchased(item.id) : false;
        
        // Проверяем лимиты
        const limitInfo = checkPurchaseLimits(item);
        if (DEBUG_MODE) console.log('Лимиты для', item.name, ':', limitInfo);
        if (DEBUG_MODE) console.log('Тип товара:', item.type, 'Макс. лимит:', item.max);
        
        // Скидка
        const hasActiveDiscount = appState.activeDiscount &&
            appState.activeDiscount.itemId === item.id &&
            Date.now() < appState.activeDiscount.expiresAt;
        const discountPercent = hasActiveDiscount ? appState.activeDiscount.percent : 0;
        const originalPrice = item.price;
        const discountedPrice = hasActiveDiscount ? Math.round(originalPrice * (1 - discountPercent / 100)) : originalPrice;
        
        // Проверяем баланс (учитываем скидку)
        const canAfford = appState.totalPoints >= discountedPrice;
        if (DEBUG_MODE) console.log('Хватает ли поинтов:', canAfford, '(нужно:', discountedPrice, ', есть:', appState.totalPoints, ')');
        
        // Определяем можно ли купить
        const canBuy = !isLockedByLevel && !isPurchased && limitInfo.canBuy && canAfford;
        if (DEBUG_MODE) console.log('Можно ли купить:', canBuy, 'для товара:', item.name);
        if (DEBUG_MODE) console.log('Причина блокировки:');
        if (DEBUG_MODE && !canAfford) console.log('  - Недостаточно поинтов');
        if (DEBUG_MODE && !limitInfo.canBuy) console.log('  - Лимит исчерпан');
        if (DEBUG_MODE && !limitInfo.canBuy && limitInfo.period === 'unlimited') console.log('  - Это безлимитный товар, но canBuy=false');
        if (DEBUG_MODE && !limitInfo.canBuy && limitInfo.maxCount === 0) console.log('  - maxCount=0, возможно проблема в данных');
        
        const shopItem = document.createElement('div');
        shopItem.className = 'shop-item';
        
        // Добавляем классы для стилей
        if (!canAfford) {
            shopItem.classList.add('no-funds');
        }
        if (isLockedByLevel) {
            shopItem.classList.add('limit-exceeded');
        }
        if (!limitInfo.canBuy && limitInfo.period !== 'unlimited' && limitInfo.maxCount > 0) {
            shopItem.classList.add('limit-exceeded');
        }
        
        // Формируем описание
        let description = '';
        if (item.id === 'money_temu') {
            description = '5 GEL Temu-ზე (50 ქულა)';
        } else {
            description = item.description || item.name;
        }
        
        // Определяем текст кнопки
        let buttonText = 'ყიდვა';
        if (isLockedByLevel) {
            buttonText = 'Available at Level ' + minLevel;
        } else if (isPurchased) {
            buttonText = 'შეძენილია';
        } else if (!canAfford) {
            buttonText = 'არასაკმარისი ქულა';
        } else if (!limitInfo.canBuy && limitInfo.period !== 'unlimited' && limitInfo.maxCount > 0) {
            buttonText = 'ლიმიტი ამოიწურა';
        }

        const lockLine = isLockedByLevel
            ? '<div class="shop-limit">Requires Level: ' + minLevel + '</div>'
            : '';
        const oneTimeLine = isOneTime
            ? '<div class="shop-limit">ერთჯერადი შეძენა</div>'
            : '';

        // Формируем цену со скидкой
        let priceHtml = '';
        if (hasActiveDiscount) {
            priceHtml = `<div class="shop-price"><span style="text-decoration:line-through;opacity:0.6">${originalPrice}</span> ${discountedPrice} ქულა <span class="discount-badge">-${discountPercent}%</span></div>`;
        } else {
            priceHtml = `<div class="shop-price">${item.price} ქულა</div>`;
        }

        shopItem.innerHTML = '<div class="shop-header"><h3>' + item.name + '</h3>' + priceHtml + '</div><div class="shop-description">' + description + '</div>' + lockLine + oneTimeLine + '<div class="shop-limit">' + getPurchaseLimitText(limitInfo) + '</div><button class="buy-btn" data-item-id="' + item.id + '"' + (canBuy ? '' : ' disabled') + '>' + buttonText + '</button>';
        
        shopGrid.appendChild(shopItem);
    });
    
    updateDailyDiscountButton();
    
    if (DEBUG_MODE) console.log('Shop rendered with', shopGrid.children.length, 'items');

    if (!shopGrid.dataset.bound) {
        shopGrid.dataset.bound = '1';
        shopGrid.addEventListener('click', (e) => {
            const btn = e.target.closest('.buy-btn');
            if (!btn || !shopGrid.contains(btn)) return;
            if (DEBUG_MODE) console.log('Клик по кнопке покупки:', btn);
            const itemId = btn.getAttribute('data-item-id');
            if (DEBUG_MODE) console.log('ID товара:', itemId);
            buyItem(itemId);
        });
    }
    
    const discountBtn = document.getElementById('dailyDiscountBtn');
    if (discountBtn && !discountBtn.dataset.bound) {
        discountBtn.dataset.bound = '1';
        discountBtn.addEventListener('click', () => {
            claimDailyDiscount();
        });
    }
}

// Обработка покупки
async function buyItem(itemId) {
    console.log('=== Начало обработки покупки ===');
    console.log('ID товара:', itemId);
    
    const item = shopItems.find(i => i.id === itemId);
    
    if (!item) {
        console.log('Товар не найден для ID:', itemId);
        showNotification('პროდუქტი ვერ მოიძებნა', 'error');
        return;
    }

    const userLevel = Number(appState.level) || 1;
    const minLevel = Math.max(1, Number(item.minLevel) || 1);
    if (userLevel < minLevel) {
        showNotification('ხელმისაწვდომია lvl ' + minLevel, 'error');
        return;
    }

    if (item.oneTime === true && isShopItemPurchased(item.id)) {
        showNotification('უკვე შეძენილია', 'error');
        return;
    }
    
    console.log('Найден товар:', item);
    
    // Проверяем хватает ли баллов
    if (appState.totalPoints < item.price) {
        console.log('Недостаточно поинтов! Нужно:', item.price, 'Есть:', appState.totalPoints);
        showNotification('ქულები არ არის საკმარისი!', 'error');
        return;
    }
    
    // Проверяем лимиты
    const limitInfo = checkPurchaseLimits(item);
    console.log('Проверка лимитов:', limitInfo);
    
    if (!limitInfo.canBuy) {
        console.log('Лимит исчерпан для товара:', item.name);
        showNotification('ამ პროდუქტზე ლიმიტი ამოიწურა!', 'error');
        return;
    }
    
    console.log('Все проверки пройдены, показываем модальное окно...');
    
    // Показываем модальное окно подтверждения
    showConfirmModal(item);
}

// Показать модальное окно подтверждения
function showConfirmModal(item) {
    const modal = document.getElementById('confirmModal');
    const modalItemName = document.getElementById('modalItemName');
    const modalItemDescription = document.getElementById('modalItemDescription');
    const modalItemPrice = document.getElementById('modalItemPrice');
    
    // Скидка
    const hasActiveDiscount = appState.activeDiscount &&
        appState.activeDiscount.itemId === item.id &&
        Date.now() < appState.activeDiscount.expiresAt;
    const discountPercent = hasActiveDiscount ? appState.activeDiscount.percent : 0;
    const originalPrice = item.price;
    const discountedPrice = hasActiveDiscount ? Math.round(originalPrice * (1 - discountPercent / 100)) : originalPrice;
    
    // Заполняем данными
    modalItemName.textContent = item.name;
    
    let description = item.name;
    if (item.id === 'money_temu') {
        description = '5 GEL Temu-ზე (50 ქულა)';
    } else if (item.description) {
        description = item.description;
    }
    modalItemDescription.textContent = description;
    
    if (hasActiveDiscount) {
        modalItemPrice.innerHTML = `<span style="text-decoration:line-through;opacity:0.6">${originalPrice}</span> ${discountedPrice} ქულა <span class="discount-badge">-${discountPercent}%</span>`;
    } else {
        modalItemPrice.textContent = discountedPrice + ' ქულა';
    }
    
    // Сохраняем товар для подтверждения
    window.pendingPurchase = item;
    
    // Показываем модальное окно
    modal.style.display = 'block';
}

// Закрыть модальное окно
function closeConfirmModal() {
    const modal = document.getElementById('confirmModal');
    modal.style.display = 'none';
    window.pendingPurchase = null;
}

// Подтвердить покупку
async function confirmPurchase() {
    const item = window.pendingPurchase;
    if (!item) {
        console.log('Нет ожидающей покупки');
        return;
    }

    const userLevel = Number(appState.level) || 1;
    const minLevel = Math.max(1, Number(item.minLevel) || 1);
    if (userLevel < minLevel) {
        showNotification('ხელმისაწვდომია lvl ' + minLevel, 'error');
        return;
    }

    if (item.oneTime === true && isShopItemPurchased(item.id)) {
        showNotification('უკვე შეძენილია', 'error');
        return;
    }
    
    console.log('=== Подтверждаем покупку ===');
    console.log('Товар:', item);
    console.log('История до покупки:', appState.history);
    console.log('Баланс до покупки:', appState.totalPoints);
    
    // Скидка
    const hasActiveDiscount = appState.activeDiscount &&
        appState.activeDiscount.itemId === item.id &&
        Date.now() < appState.activeDiscount.expiresAt;
    const discountPercent = hasActiveDiscount ? appState.activeDiscount.percent : 0;
    const originalPrice = item.price;
    const discountedPrice = hasActiveDiscount ? Math.round(originalPrice * (1 - discountPercent / 100)) : originalPrice;
    
    // Закрываем модальное окно
    closeConfirmModal();
    
    // 1. Сначала обновляем appState.totalPoints (единый источник правды)
    appState.totalPoints -= discountedPrice;
    console.log('Баланс после списания:', appState.totalPoints);

    // Сбрасываем скидку после использования
    if (hasActiveDiscount) {
        appState.activeDiscount = null;
    }

    playSfx('purchase');
    
    // 2. Добавляем в историю покупок
    if (!appState.purchaseHistory || !Array.isArray(appState.purchaseHistory)) {
        appState.purchaseHistory = [];
    }
    
    const purchaseEntry = {
        itemId: item.id,
        name: item.name,
        price: discountedPrice,
        originalPrice: originalPrice,
        discountPercent: discountPercent,
        date: new Date().toISOString()
    };
    
    appState.purchaseHistory.push(purchaseEntry);
    
    // 3. Добавляем в общую историю
    if (!appState.history || !Array.isArray(appState.history)) {
        appState.history = [];
    }
    
    const historyEntry = {
        taskName: 'შეძენა: ' + item.name,
        points: discountedPrice,
        date: new Date().toISOString(),
        type: 'purchase'
    };
    
    appState.history.unshift(historyEntry);
    
    console.log('Добавлена запись в историю:', historyEntry);
    console.log('Вся история после добавления:', appState.history);
    
    // 4. Обрабатываем токены если это товар с токенами
    if (item.tokenType) {
        if (item.tokenType === 'point') {
            appState.pointRollTokens += 1;
            console.log('POINT ROLL TOKEN куплен, всего:', appState.pointRollTokens);
        } else if (item.tokenType === 'xp') {
            appState.xpRollTokens += 1;
            console.log('XP ROLL TOKEN куплен, всего:', appState.xpRollTokens);
        }
        updateSpinButton();
        updateXpSpinButton();
    }
    
    // 5. Обновляем интерфейс
    console.log('Обновляем интерфейс...');
    updatePointsDisplay();
    renderShop();
    renderHistory();
    
    // 5. ТОЛЬКО ПОТОМ сохраняем в Supabase
    console.log('Сохраняем в Supabase...');

    if (item.oneTime === true) {
        markShopItemPurchased(item.id);
    }
    await saveToSupabase();
    
    let description = item.name;
    if (item.id === 'money_temu') {
        description = '5 GEL Temu-ზე (50 ქულა)';
    } else if (item.description) {
        description = item.description;
    }
    
    console.log('Покупка завершена успешно!');
    showNotification('შეძენილია: ' + description + '! -' + item.price + ' ქულა', 'success');
}

// --- АДМИН-ПАНЕЛЬ ---

async function openAdminPanel() {
    if (!isAdminUser) {
        showNotification('Нет прав админа', 'error');
        return;
    }

    const login = prompt('Введите логин админа:');
    if (login !== 'admin') {
        showNotification('Неверный логин', 'error');
        return;
    }
    
    const password = prompt('Введите пароль админа:');
    if (password !== 'admin') {
        showNotification('Неверный пароль', 'error');
        return;
    }

    const action = prompt('Выберите действие:\n1 - Изменить свой баланс\n2 - Выдать награду другому аккаунту');
    if (action === null) return;

    if (action.trim() === '2') {
        const targetUserId = prompt('Введите user_id (UUID) получателя:');
        if (!targetUserId) return;
        const ptsStr = prompt('Сколько поинтов выдать?');
        if (ptsStr === null) return;
        const xpStr = prompt('Сколько XP выдать?');
        if (xpStr === null) return;
        const desc = prompt('Описание награды:') || '';

        const pts = parseFloat(ptsStr);
        const xp = parseFloat(xpStr);
        if (isNaN(pts) && isNaN(xp)) {
            showNotification('Некорректные значения', 'error');
            return;
        }

        await grantPendingRewardToUser(targetUserId, isNaN(pts) ? 0 : pts, isNaN(xp) ? 0 : xp, desc);
        return;
    }
    
    const newPoints = prompt('Текущий баланс: ' + appState.totalPoints + ' pts\nВведите новый баланс:');
    if (newPoints === null) return;
    
    const points = parseFloat(newPoints);
    if (isNaN(points)) {
        showNotification('Некорректное значение', 'error');
        return;
    }
    
    const difference = points - appState.totalPoints;
    
    // 1. Сначала обновляем appState.totalPoints
    appState.totalPoints = points;
    
    // 2. Добавляем запись в историю
    const historyEntry = {
        description: 'Админ: изменение баланса на ' + difference + ' pts',
        points: Math.abs(difference),
        date: new Date().toISOString(),
        type: 'admin'
    };
    
    appState.history.unshift(historyEntry);
    
    // 3. Обновляем интерфейс
    updatePointsDisplay();
    renderHistory();
    
    // 4. ТОЛЬКО ПОТОМ сохраняем в Supabase
    saveToSupabase();
    
    showNotificationAndPush('ბალანსი შეიცვალა ' + points + ' pts', 'success', targetUserId);
}

// Показ уведомлений
function showNotification(message, type = 'info') {
    const n = document.createElement('div');
    n.className = 'notification ' + type;
    n.textContent = message;
    document.body.appendChild(n);
    setTimeout(() => n.remove(), 3000);
}

// Инициализация
async function initApp() {
    // Проверяем сессию
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session) {
        window.location.href = 'login.html';
        return;
    }

    // Deep link: ?invite=TOKEN
    await loadFromSupabase();
    const inviteHandled = await handleInviteLinkIfPresent();
    if (inviteHandled) {
        // Pair context has been created/updated, reload from db to sync state
        await loadFromSupabase();
    }

    // Инициализация аудио после первого пользовательского взаимодействия
    document.addEventListener('pointerdown', () => {
        playSfx('purchase');
    }, { once: true });
    
    // Инициализация фоновой музыки
    initBackgroundMusic();
    
    // Показываем пользовательский интерфейс
    const userSection = document.querySelector('.user-section');
    if (userSection) {
        userSection.style.display = 'flex';
    }
    
    const userEmail = document.getElementById('userEmail');
    if (userEmail && session.user.email) {
        userEmail.textContent = session.user.email;
    }

    isAdminUser = isAdminEmail(session.user.email);

    // Role & pair context
    await ensureRoleSelected();
    await resolvePairContext();

    // GAME DEV must also match admin email
    isAdminUser = appState.role === 'GAME_DEV' && isAdminEmail(session.user.email);
    hideAdminUiIfNeeded();

    const startAdminPendingPoll = async () => {
        if (adminPendingPollTimer) {
            clearInterval(adminPendingPollTimer);
            adminPendingPollTimer = null;
        }
        if (!isAdminUser) return;
        if (document.hidden) return;
        await refreshAdminPendingOverview();
        const intervalMs = IS_MOBILE ? 30000 : 10000;
        adminPendingPollTimer = setInterval(() => {
            if (document.hidden) return;
            refreshAdminPendingOverview();
        }, intervalMs);
    };

    if (!initApp._visibilityBound) {
        initApp._visibilityBound = true;
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                if (adminPendingPollTimer) {
                    clearInterval(adminPendingPollTimer);
                    adminPendingPollTimer = null;
                }
                // Останавливаем фоновые обновления когда вкладка скрыта
                stopBackgroundUpdates();
            } else {
                startAdminPendingPoll();
                // Возобновляем фоновые обновления когда вкладка активна
                startBackgroundUpdates();
            }
        });
    }

    if (adminPendingPollTimer) {
        clearInterval(adminPendingPollTimer);
        adminPendingPollTimer = null;
    }
    if (isAdminUser) {
        await startAdminPendingPoll();
    }
    
    // Таймер для обновления кнопки скидки каждую минуту и очистки истёкших скидок
    setInterval(() => {
        updateDailyDiscountButton();
        // Очищаем скидку, если истекла
        if (appState.activeDiscount && Date.now() > appState.activeDiscount.expiresAt) {
            appState.activeDiscount = null;
            renderShop();
        }
    }, 60000);
    
    // Загружаем данные
    if (!inviteHandled) {
        await loadFromSupabase();
    }

    await setupRealtimeForCurrentUser();

    await setupRealtimeForPairs();
    
    // Запускаем тихие фоновые обновления для всех пользователей
    startBackgroundUpdates();
    
    // Очищаем истёкшую скидку после загрузки
    if (appState.activeDiscount && Date.now() > appState.activeDiscount.expiresAt) {
        appState.activeDiscount = null;
        renderShop();
    } else if (appState.activeDiscount) {
        // Показываем информацию о активной скидке при загрузке
        const discountItem = shopItems.find(item => item.id === appState.activeDiscount.itemId);
        if (discountItem) {
            showDiscountInfo(discountItem, appState.activeDiscount.percent);
        }
    }
    // НЕ генерируем бонус автоматически - только по кнопке!
    console.log('=== Данные загружены, бонус будет генерироваться по кнопке ===');
    
    // Обработчик выхода
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
            await window.authAPI.signOut();
            window.location.href = 'login.html';
        });
    }
    
    // Обработчик админ-кнопки
    const adminBtn = document.getElementById('adminBtn');
    if (adminBtn) {
        if (isAdminUser) {
            adminBtn.style.display = 'none';
        } else {
            adminBtn.style.display = 'none';
        }
    }
    
    // Обработчик для закрытия модального окна при клике на фон
    const modal = document.getElementById('confirmModal');
    if (modal) {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                closeConfirmModal();
            }
        });
    }
    
    // Обработчики вкладок
    const tabButtons = document.querySelectorAll('.tab-btn');
    const tabContents = document.querySelectorAll('.tab-content');

    const initialActiveBtn = document.querySelector('.tab-btn.active');
    if (initialActiveBtn) {
        setActiveTabId(initialActiveBtn.getAttribute('data-tab'));
    } else {
        setActiveTabId('daily');
    }
    
    tabButtons.forEach(button => {
        button.addEventListener('click', () => {
            tabButtons.forEach(btn => btn.classList.remove('active'));
            tabContents.forEach(content => content.classList.remove('active'));
            
            button.classList.add('active');
            const tabId = button.getAttribute('data-tab');
            setActiveTabId(tabId);
            const targetTab = document.getElementById(tabId + '-tab');
            if (targetTab) {
                targetTab.classList.add('active');
            }
            
            // Перерисовываем содержимое вкладки
            if (tabId === 'shop') {
                renderShop();
            } else if (tabId === 'history') {
                renderHistory();
            } else if (tabId === 'daily') {
                renderDailyTasks();
            } else if (tabId === 'admin') {
                renderAdminPanel();
            } else if (tabId === 'achievements') {
                renderAchievements();
            }
        });
    });
    
    // Первоначальная отрисовка
    renderAll();

    const spinBtn = document.getElementById('spinButton');
    if (spinBtn) {
        spinBtn.addEventListener('click', () => {
            updateSpinButton();
            if (spinBtn.disabled) {
                const status = canSpinNow();
                if (status.reason === 'need_tasks') {
                    showNotification(`POINT ROLL: საჭიროა მინიმუმ 3 დადასტურებული დავალება დღეს (ახლა: ${status.approvedToday})`, 'error');
                } else if (status.reason === 'cooldown') {
                    const hours = Math.floor((status.remainingMs || 0) / (1000 * 60 * 60));
                    const minutes = Math.floor(((status.remainingMs || 0) % (1000 * 60 * 60)) / (1000 * 60));
                    showNotification(`POINT ROLL: დარჩენილია ${hours}სთ ${minutes}წთ`, 'error');
                }
                return;
            }
            openSpinModal();
        });
    }

    const xpSpinBtn = document.getElementById('xpSpinButton');
    if (xpSpinBtn) {
        xpSpinBtn.addEventListener('click', () => {
            updateXpSpinButton();
            if (xpSpinBtn.disabled) {
                const status = canXpSpinNow();
                if (status.reason === 'need_tasks') {
                    showNotification(`XP ROLL: საჭიროა მინიმუმ ${status.required} დადასტურებული დავალება დღეს (ახლა: ${status.approvedToday})`, 'error');
                } else if (status.reason === 'cooldown') {
                    const hours = Math.floor((status.remainingMs || 0) / (1000 * 60 * 60));
                    const minutes = Math.floor(((status.remainingMs || 0) % (1000 * 60 * 60)) / (1000 * 60));
                    showNotification(`XP ROLL: დარჩენილია ${hours}სთ ${minutes}წთ`, 'error');
                }
                return;
            }
            openXpSpinModal();
        });
    }
}

// Отрисовка админ-панели
function renderAdminPanel() {
    const adminContent = document.getElementById('adminContent');
    if (!adminContent) return;

    // Preserve typed values before rerender
    const prevRewardUserId = document.getElementById('adminRewardUserId');
    const prevRewardPoints = document.getElementById('adminRewardPoints');
    const prevRewardXp = document.getElementById('adminRewardXp');
    const prevRewardDesc = document.getElementById('adminRewardDesc');
    const prevSetBalance = document.getElementById('adminSetBalance');
    const prevTokensUserId = document.getElementById('adminTokensUserId');
    const prevPointTokens = document.getElementById('adminPointTokens');
    const prevXpTokens = document.getElementById('adminXpTokens');
    if (prevRewardUserId) adminFormDraft.rewardUserId = prevRewardUserId.value;
    if (prevRewardPoints) adminFormDraft.rewardPoints = prevRewardPoints.value;
    if (prevRewardXp) adminFormDraft.rewardXp = prevRewardXp.value;
    if (prevRewardDesc) adminFormDraft.rewardDesc = prevRewardDesc.value;
    if (prevSetBalance) adminFormDraft.setBalance = prevSetBalance.value;
    if (prevTokensUserId) adminFormDraft.tokensUserId = prevTokensUserId.value;
    if (prevPointTokens) adminFormDraft.pointTokens = prevPointTokens.value;
    if (prevXpTokens) adminFormDraft.xpTokens = prevXpTokens.value;

    if (!isAdminUser) {
        adminContent.innerHTML = '<div style="text-align:center; padding:20px;"><p>Нет прав админа</p></div>';
        return;
    }

    const hasPair = !!(appState.pairId && appState.partnerId);

    let pendingUsersHtml = '';
    const pendingUsers = Array.from(adminPendingOverview.entries())
        .filter(([_, v]) => (v.pendingCount || 0) > 0)
        .sort((a, b) => (b[1].pendingCount || 0) - (a[1].pendingCount || 0));
    if (pendingUsers.length > 0) {
        pendingUsersHtml = pendingUsers.map(([uid, v]) => {
            const alias = (adminUsersOverview.find(x => String(x.user_id) === String(uid))?.alias) || '';
            const label = alias ? alias + ' — ' + uid : uid;
            return `
                <button class="admin-pending-user" data-user-id="${uid}" style="padding:8px 10px; border-radius:10px; border:1px solid rgba(0,0,0,0.15); background:${String(uid) === String(adminSelectedUserId) ? '#667eea' : '#fff'}; color:${String(uid) === String(adminSelectedUserId) ? '#fff' : '#111'}; cursor:pointer;">
                    ${label}
                    <span style="margin-left:6px; background:#ff3b30; color:#fff; padding:2px 8px; border-radius:999px; font-weight:800; font-size:12px;">${v.pendingCount}</span>
                </button>
            `;
        }).join('');
    } else {
        pendingUsersHtml = '<div style="color:#666; padding:8px 0;">Нет задач на проверке</div>';
    }

    adminContent.innerHTML = `
        <div style="padding: 20px;">
            <div style="text-align:center; margin-bottom: 18px;">
                <h3 style="margin: 0 0 8px 0;">Награды пользователям</h3>
                <p style="margin: 0;">Ваш баланс: <b>${appState.totalPoints.toFixed(1)}</b> pts</p>
            </div>

            <div style="max-width: 520px; margin: 0 auto 18px auto; display:flex; flex-direction:column; gap:10px; padding:12px; border:1px solid rgba(0,0,0,0.08); border-radius:12px; background:#fff;">
                <h3 style="margin:0; text-align:center;">Invite</h3>
                <button id="adminGenerateInviteBtn" style="padding: 10px 20px; background: #111; color: white; border: none; border-radius: 10px; cursor: pointer;">
                    Generate Invite
                </button>
                <input id="adminInviteLink" readonly placeholder="Invite link появится здесь" style="padding:10px; border:1px solid #ddd; border-radius:10px;" />
                <canvas id="adminInviteQr" style="width: 240px; height: 240px; margin: 0 auto; display:none;"></canvas>
                <div id="adminInviteHint" style="text-align:center; color:#666; font-size:12px;"></div>
            </div>

            <div style="max-width: 520px; margin: 0 auto; display:flex; flex-direction:column; gap:10px;">
                <input id="adminRewardUserId" placeholder="user_id получателя (UUID)" style="padding:10px; border:1px solid #ddd; border-radius:10px;" readonly />
                <div style="display:flex; gap:10px;">
                    <input id="adminRewardPoints" type="number" placeholder="Points" style="flex:1; padding:10px; border:1px solid #ddd; border-radius:10px;" />
                    <input id="adminRewardXp" type="number" placeholder="XP" style="flex:1; padding:10px; border:1px solid #ddd; border-radius:10px;" />
                </div>
                <input id="adminRewardDesc" placeholder="Описание" style="padding:10px; border:1px solid #ddd; border-radius:10px;" />
                <button id="adminGrantRewardBtn" style="padding: 10px 20px; background: #667eea; color: white; border: none; border-radius: 10px; cursor: pointer;" ${hasPair ? '' : 'disabled'}>
                    Выдать награду
                </button>
                ${hasPair ? '' : '<div style="text-align:center; color:#666; font-size:12px;">Сначала подключи игрока через Invite</div>'}
            </div>

            <div style="height: 1px; background: rgba(0,0,0,0.08); margin: 18px 0;"></div>

            <div style="max-width: 520px; margin: 0 auto; display:flex; flex-direction:column; gap:10px;">
                <h3 style="margin:0; text-align:center;">Баланс (только для себя)</h3>
                <input id="adminSetBalance" type="number" placeholder="Новый баланс" style="padding:10px; border:1px solid #ddd; border-radius:10px;" />
                <button id="adminSetBalanceBtn" style="padding: 10px 20px; background: #764ba2; color: white; border: none; border-radius: 10px; cursor: pointer;">
                    Установить баланс
                </button>
            </div>

            <div style="height: 1px; background: rgba(0,0,0,0.08); margin: 18px 0;"></div>

            <div style="max-width: 520px; margin: 0 auto; display:flex; flex-direction:column; gap:10px;">
                <h3 style="margin:0; text-align:center;">Токены круток</h3>
                <input id="adminTokensUserId" placeholder="user_id или ник получателя" style="padding:10px; border:1px solid #ddd; border-radius:10px;" />
                <div style="display:flex; gap:10px;">
                    <input id="adminPointTokens" type="number" placeholder="POINT ROLL токены" min="0" style="flex:1; padding:10px; border:1px solid #ddd; border-radius:10px;" />
                    <input id="adminXpTokens" type="number" placeholder="XP ROLL токены" min="0" style="flex:1; padding:10px; border:1px solid #ddd; border-radius:10px;" />
                </div>
                <button id="adminGrantTokensBtn" style="padding: 10px 20px; background: #28a745; color: white; border: none; border-radius: 10px; cursor: pointer;">
                    Выдать токены
                </button>
                <button id="adminMyIdTokensBtn" style="padding: 8px 16px; background: #6c757d; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 13px;">
                    Мой ID
                </button>
            </div>

            <div style="height: 1px; background: rgba(0,0,0,0.08); margin: 18px 0;"></div>

            <div style="max-width: 820px; margin: 0 auto;">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:10px;">
                    <h3 style="margin:0;">Пользователи</h3>
                    <div style="display:flex; gap:8px;">
                        <button id="adminUsersHistoryBtn" style="padding: 8px 14px; background: #667eea; color: white; border: none; border-radius: 10px; cursor: pointer;">История пользователей</button>
                        <button id="adminRefreshUsersBtn" style="padding: 8px 14px; background: #222; color: white; border: none; border-radius: 10px; cursor: pointer;">Обновить</button>
                    </div>
                </div>
                <div id="adminUsersTable" style="border:1px solid rgba(0,0,0,0.08); border-radius: 12px; overflow:hidden; background:#fff;"></div>
                <div id="adminUsersHint" style="margin-top:8px; color:#666; font-size: 12px;"></div>
            </div>

            <div style="height: 1px; background: rgba(0,0,0,0.08); margin: 18px 0;"></div>

            <div style="max-width: 820px; margin: 0 auto;">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:10px;">
                    <h3 style="margin:0;">Задачи на проверке</h3>
                    <div style="display:flex; gap:8px;">
                        <button id="adminShowHistoryBtn" style="padding: 8px 14px; background: #667eea; color: white; border: none; border-radius: 10px; cursor: pointer;">История</button>
                        <button id="adminRefreshPendingBtn" style="padding: 8px 14px; background: #222; color: white; border: none; border-radius: 10px; cursor: pointer;">Обновить</button>
                    </div>
                </div>
                <div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom: 12px;">${pendingUsersHtml}</div>
                <div id="adminPendingTasks" style="border:1px solid rgba(0,0,0,0.08); border-radius: 12px; overflow:hidden; background:#fff;"></div>
            </div>
        </div>
    `;

    const grantBtn = document.getElementById('adminGrantRewardBtn');
    const rewardUserIdEl = document.getElementById('adminRewardUserId');
    const rewardPointsEl = document.getElementById('adminRewardPoints');
    const rewardXpEl = document.getElementById('adminRewardXp');
    const rewardDescEl = document.getElementById('adminRewardDesc');
    const setBalanceEl = document.getElementById('adminSetBalance');

    // Paired player only
    if (rewardUserIdEl) rewardUserIdEl.value = String(appState.partnerId || '');
    if (rewardPointsEl) rewardPointsEl.value = adminFormDraft.rewardPoints || '';
    if (rewardXpEl) rewardXpEl.value = adminFormDraft.rewardXp || '';
    if (rewardDescEl) rewardDescEl.value = adminFormDraft.rewardDesc || '';
    if (setBalanceEl) setBalanceEl.value = adminFormDraft.setBalance || '';

    const markFocus = () => { adminFormHasFocus = true; };
    const unmarkFocus = () => { adminFormHasFocus = false; };
    const bindDraft = (el, key) => {
        if (!el) return;
        el.addEventListener('focus', markFocus);
        el.addEventListener('blur', unmarkFocus);
        el.addEventListener('input', () => {
            adminFormDraft[key] = el.value;
        });
    };
    bindDraft(rewardUserIdEl, 'rewardUserId');
    bindDraft(rewardPointsEl, 'rewardPoints');
    bindDraft(rewardXpEl, 'rewardXp');
    bindDraft(rewardDescEl, 'rewardDesc');
    bindDraft(setBalanceEl, 'setBalance');

    const inviteBtn = document.getElementById('adminGenerateInviteBtn');
    const inviteLinkEl = document.getElementById('adminInviteLink');
    const inviteQrEl = document.getElementById('adminInviteQr');
    const inviteHintEl = document.getElementById('adminInviteHint');

    if (inviteLinkEl) inviteLinkEl.value = adminInviteDraft.link || '';
    if (inviteHintEl) {
        inviteHintEl.textContent = hasPair ? 'Игрок уже подключен' : 'Игрок сканирует QR и связывается автоматически';
    }
    if (inviteQrEl && adminInviteDraft.link) {
        try {
            inviteQrEl.style.display = 'block';
            if (typeof QRCode !== 'undefined' && QRCode.toCanvas) {
                QRCode.toCanvas(inviteQrEl, adminInviteDraft.link, { width: 240, margin: 1 }, () => {});
            }
        } catch (e) {
            console.error('QR render error:', e);
        }
    }

    if (inviteBtn) {
        inviteBtn.addEventListener('click', async () => {
            inviteBtn.disabled = true;
            const prevText = inviteBtn.textContent;
            inviteBtn.textContent = 'Генерирую…';
            await new Promise((r) => requestAnimationFrame(() => r()));
            try {
                const { success, session } = await window.authAPI.getSession();
                if (!success || !session?.user?.id) {
                    showNotification('Нет сессии', 'error');
                    return;
                }
                if (!isAdminUser) {
                    showNotification('Нет прав админа', 'error');
                    return;
                }

                const token = await createInviteTokenForAdmin(session.user.id);
                const link = buildInviteLink(token);
                adminInviteDraft.token = token;
                adminInviteDraft.link = link;

                if (inviteLinkEl) inviteLinkEl.value = link;
                if (inviteQrEl) {
                    inviteQrEl.style.display = 'block';
                    if (typeof QRCode !== 'undefined' && QRCode.toCanvas) {
                        QRCode.toCanvas(inviteQrEl, link, { width: 240, margin: 1 }, (err) => {
                            if (err) console.error('QR error:', err);
                        });
                    }
                }
                if (inviteHintEl) inviteHintEl.textContent = 'Готово — отправь ссылку или покажи QR игроку';
                showNotification('Инвайт создан', 'success');
            } catch (e) {
                console.error('Generate invite error:', e);
                showNotification('Не удалось создать инвайт', 'error');
            } finally {
                inviteBtn.disabled = false;
                inviteBtn.textContent = prevText;
            }
        });
    }

    if (grantBtn) {
        grantBtn.addEventListener('click', async () => {
            grantBtn.disabled = true;
            const prevText = grantBtn.textContent;
            grantBtn.textContent = 'Отправляю…';
            await new Promise((r) => requestAnimationFrame(() => r()));
            try {
                const targetUserId = String(appState.partnerId || '').trim();
                const pts = parseFloat(rewardPointsEl?.value || '0');
                const xp = parseFloat(rewardXpEl?.value || '0');
                const desc = (rewardDescEl?.value || '').trim();

                if (!targetUserId) {
                    showNotification('Нет player_id в паре', 'error');
                    return;
                }

                if (isNaN(pts) && isNaN(xp)) {
                    showNotification('Некорректные значения', 'error');
                    return;
                }

                const ptsSafe = isNaN(pts) ? 0 : pts;
                const xpSafe = isNaN(xp) ? 0 : xp;
                if (ptsSafe === 0 && xpSafe === 0) {
                    showNotification('შეიყვანე pts ან XP', 'error');
                    return;
                }

                const ok = await withTimeout(
                    grantPendingRewardToUser(targetUserId, ptsSafe, xpSafe, desc),
                    15000,
                    'grant_reward'
                ).catch((e) => {
                    console.error('Grant reward timeout/error:', e);
                    showNotification('გაგზავნა გაიჭედა/დრო ამოიწურა — სცადე ისევ', 'error');
                    return false;
                });
                if (ok) {
                    if (rewardPointsEl) rewardPointsEl.value = '';
                    if (rewardXpEl) rewardXpEl.value = '';
                    if (rewardDescEl) rewardDescEl.value = '';
                    adminFormDraft.rewardPoints = '';
                    adminFormDraft.rewardXp = '';
                    adminFormDraft.rewardDesc = '';
                }
            } finally {
                grantBtn.disabled = false;
                grantBtn.textContent = prevText;
            }
        });
    }

    const setBalanceBtn = document.getElementById('adminSetBalanceBtn');
    if (setBalanceBtn) {
        setBalanceBtn.addEventListener('click', async () => {
            setBalanceBtn.disabled = true;
            try {
                const val = parseFloat(document.getElementById('adminSetBalance')?.value || '');
                if (isNaN(val)) {
                    showNotification('Некорректное значение', 'error');
                    return;
                }

                const difference = val - appState.totalPoints;
                appState.totalPoints = val;
                appState.history.unshift({
                    description: 'Админ: изменение баланса на ' + difference + ' pts',
                    points: Math.abs(difference),
                    date: new Date().toISOString(),
                    type: 'admin'
                });

                updatePointsDisplay();
                renderHistory();
                await saveToSupabase();
                showNotificationAndPush('ბალანსი შეიცვალა ' + val + ' pts', 'success', targetUserId);
                renderAdminPanel();
            } finally {
                setBalanceBtn.disabled = false;
            }
        });
    }

    // Обработчик для выдачи токенов
    const tokensUserIdEl = document.getElementById('adminTokensUserId');
    const pointTokensEl = document.getElementById('adminPointTokens');
    const xpTokensEl = document.getElementById('adminXpTokens');
    const grantTokensBtn = document.getElementById('adminGrantTokensBtn');

    // Restore draft values for tokens
    if (tokensUserIdEl) tokensUserIdEl.value = adminFormDraft.tokensUserId || '';
    if (pointTokensEl) pointTokensEl.value = adminFormDraft.pointTokens || '';
    if (xpTokensEl) xpTokensEl.value = adminFormDraft.xpTokens || '';

    bindDraft(tokensUserIdEl, 'tokensUserId');
    bindDraft(pointTokensEl, 'pointTokens');
    bindDraft(xpTokensEl, 'xpTokens');

    if (grantTokensBtn) {
        grantTokensBtn.addEventListener('click', async () => {
            grantTokensBtn.disabled = true;
            const prevText = grantTokensBtn.textContent;
            grantTokensBtn.textContent = 'Отправляю…';
            await new Promise((r) => requestAnimationFrame(() => r()));
            try {
                const targetUserId = (tokensUserIdEl?.value || '').trim();
                const pointTokens = parseInt(pointTokensEl?.value || '0');
                const xpTokens = parseInt(xpTokensEl?.value || '0');

                if (!targetUserId) {
                    showNotification('Введите user_id получателя', 'error');
                    return;
                }

                if (isNaN(pointTokens) || isNaN(xpTokens) || pointTokens < 0 || xpTokens < 0) {
                    showNotification('Некорректные значения токенов', 'error');
                    return;
                }

                if (pointTokens === 0 && xpTokens === 0) {
                    showNotification('Укажите количество токенов', 'error');
                    return;
                }

                // Для простоты используем прямое обновление через таблицу user_data
                // В реальном проекте лучше создать отдельную RPC функцию
                
                // Сначала пробуем найти как UUID, потом как ник
                let userData = null;
                let fetchError = null;
                
                console.log('Ищем пользователя:', targetUserId);
                
                // Проверяем если введен UUID (формат xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)
                if (targetUserId.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)) {
                    // Ищем по user_id
                    console.log('Ищем по UUID:', targetUserId);
                    const result = await window.sb
                        .from('user_data')
                        .select('settings')
                        .eq('user_id', targetUserId);
                    userData = result.data;
                    fetchError = result.error;
                    console.log('Результат поиска по UUID:', userData, fetchError);
                } else {
                    // Ищем по нику в таблице пользователей
                    console.log('Ищем по нику:', targetUserId);
                    const { data: usersData, error: usersError } = await window.sb
                        .from('users')
                        .select('user_id')
                        .eq('alias', targetUserId)
                        .single();
                    
                    console.log('Результат поиска по нику:', usersData, usersError);
                    
                    if (usersError || !usersData) {
                        showNotification('Пользователь с таким ником не найден', 'error');
                        return;
                    }
                    
                    // Теперь ищем по найденному user_id
                    console.log('Найден user_id:', usersData.user_id, 'ищем в user_data');
                    const result = await window.sb
                        .from('user_data')
                        .select('settings')
                        .eq('user_id', usersData.user_id);
                    userData = result.data;
                    fetchError = result.error;
                    console.log('Результат поиска по user_id:', userData, fetchError);
                }

                if (fetchError) {
                    console.error('Ошибка получения данных пользователя:', fetchError);
                    showNotification('Ошибка при поиске пользователя', 'error');
                    return;
                }

                if (!userData || userData.length === 0) {
                    // Пользователь не найден в user_data, используем RPC для создания записи и выдачи токенов
                    console.log('Пользователь не найден в user_data, используем RPC...');
                    
                    // Сначала создаем запись через grant_pending_reward с 0 очков и XP
                    const { error: createError } = await window.sb.rpc('grant_pending_reward', {
                        target_user_id_param: targetUserId,
                        points_param: 0,
                        xp_param: 0,
                        description_param: 'Создание записи для токенов'
                    });
                    
                    if (createError) {
                        console.error('Ошибка создания записи через RPC:', createError);
                        showNotification('Ошибка при создании записи пользователя: ' + createError.message, 'error');
                        return;
                    }
                    
                    console.log('Запись создана через RPC, теперь добавляем токены...');
                    
                    // Теперь обновляем токены
                    const { error: updateError } = await window.sb
                        .from('user_data')
                        .update({
                            settings: {
                                pointRollTokens: pointTokens,
                                xpRollTokens: xpTokens,
                                lastPointTokenDate: null,
                                lastXpTokenDate: null
                            }
                        })
                        .eq('user_id', targetUserId);
                    
                    if (updateError) {
                        console.error('Ошибка обновления токенов:', updateError);
                        showNotification('Ошибка при обновлении токенов: ' + updateError.message, 'error');
                        return;
                    }
                    
                    console.log('Токены успешно добавлены');
                    showNotification(`Выдано токенов: POINT ROLL ${pointTokens}, XP ROLL ${xpTokens}`, 'success');
                    
                    // Если выдаем токены себе, обновляем интерфейс
                    const { data: { session } } = await window.sb.auth.getSession();
                    if (session && session.user.id === targetUserId) {
                        console.log('Токены выданы себе, обновляем интерфейс...');
                        await loadFromSupabase();
                        updateSpinButton();
                        updateXpSpinButton();
                        showNotification('Токены обновлены в вашем интерфейсе!', 'success');
                    }
                    
                    // Очищаем форму
                    if (tokensUserIdEl) tokensUserIdEl.value = '';
                    if (pointTokensEl) pointTokensEl.value = '';
                    if (xpTokensEl) xpTokensEl.value = '';
                    
                    // Обновляем черновик
                    adminFormDraft.tokensUserId = '';
                    adminFormDraft.pointTokens = '';
                    adminFormDraft.xpTokens = '';
                    
                    return;
                }

                const settings = userData[0].settings || {};
                const currentPointTokens = settings.pointRollTokens || 0;
                const currentXpTokens = settings.xpRollTokens || 0;

                console.log('Текущие токены:', { currentPointTokens, currentXpTokens });
                console.log('Добавляем токены:', { pointTokens, xpTokens });

                const { error: updateError } = await window.sb
                    .from('user_data')
                    .update({
                        settings: {
                            ...settings,
                            pointRollTokens: currentPointTokens + pointTokens,
                            xpRollTokens: currentXpTokens + xpTokens
                        }
                    })
                    .eq('user_id', targetUserId);

                console.log('Результат обновления:', updateError);

                if (updateError) {
                    console.error('Ошибка обновления токенов:', updateError);
                    showNotification('Ошибка при обновлении токенов: ' + updateError.message, 'error');
                    return;
                }

                showNotification(`Выдано токенов: POINT ROLL ${pointTokens}, XP ROLL ${xpTokens}`, 'success');
                
                // Если выдаем токены себе, обновляем интерфейс
                const { data: { session } } = await window.sb.auth.getSession();
                if (session && session.user.id === targetUserId) {
                    console.log('Токены выданы себе, обновляем интерфейс...');
                    await loadFromSupabase();
                    updateSpinButton();
                    updateXpSpinButton();
                    showNotification('Токены обновлены в вашем интерфейсе!', 'success');
                }
                
                // Очищаем форму
                if (tokensUserIdEl) tokensUserIdEl.value = '';
                if (pointTokensEl) pointTokensEl.value = '';
                if (xpTokensEl) xpTokensEl.value = '';
                
                // Обновляем черновик
                adminFormDraft.tokensUserId = '';
                adminFormDraft.pointTokens = '';
                adminFormDraft.xpTokens = '';

            } finally {
                grantTokensBtn.disabled = false;
                grantTokensBtn.textContent = prevText;
            }
        });
    }

    // Обработчик для кнопки "Мой ID" в токенах
    const myIdTokensBtn = document.getElementById('adminMyIdTokensBtn');
    if (myIdTokensBtn) {
        myIdTokensBtn.addEventListener('click', async () => {
            const { data: { session }, error } = await window.sb.auth.getSession();
            if (error || !session?.user?.id) {
                showNotification('Ошибка получения ID', 'error');
                return;
            }
            const uid = session.user.id;
            const input = document.getElementById('adminTokensUserId');
            if (input) input.value = uid;
            showNotification('user_id подставлен в форму токенов', 'success');
        });
    }

    const tableEl = document.getElementById('adminUsersTable');
    const hintEl = document.getElementById('adminUsersHint');

    const renderUsersTable = (rows) => {
        if (!tableEl) return;
        if (!Array.isArray(rows) || rows.length === 0) {
            tableEl.innerHTML = '<div style="padding:12px; color:#666;">Нет данных. Нажми "Обновить".</div>';
            return;
        }

        const header = `
            <div style="display:grid; grid-template-columns: 1.2fr 2.2fr 0.7fr 0.9fr 0.9fr 0.6fr; gap:10px; padding:10px 12px; background:#f6f7fb; font-weight:700; font-size:12px;">
                <div>Ник (твой)</div>
                <div>user_id</div>
                <div style="text-align:center;">LVL</div>
                <div style="text-align:center;">XP</div>
                <div style="text-align:center;">PTS</div>
                <div></div>
            </div>
        `;

        const body = rows.map((u) => {
            const uid = u.user_id;
            const alias = u.alias || '';
            const pendingMeta = adminPendingOverview.get(String(uid));
            const pendingCount = pendingMeta ? (pendingMeta.pendingCount || 0) : 0;
            const lvl = typeof u.level === 'number' ? u.level : (parseInt(u.level, 10) || 1);
            const xp = typeof u.total_xp === 'number' ? u.total_xp : (parseInt(u.total_xp, 10) || 0);
            const pts = typeof u.points_balance === 'number' ? u.points_balance : (parseInt(u.points_balance, 10) || 0);

            return `
                <div class="admin-user-row" data-user-id="${uid}" style="display:grid; grid-template-columns: 1.2fr 2.2fr 0.7fr 0.9fr 0.9fr 0.6fr; gap:10px; padding:10px 12px; border-top:1px solid rgba(0,0,0,0.06); align-items:center; background:${pendingCount > 0 ? 'rgba(255,59,48,0.08)' : 'transparent'};">
                    <div><input class="admin-alias-input" data-user-id="${uid}" value="${alias.replaceAll('"','&quot;')}" placeholder="(ник)" style="width:100%; padding:8px; border:1px solid #ddd; border-radius:10px;" /></div>
                    <div style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size:12px; word-break:break-all;">${uid}</div>
                    <div style="text-align:center; font-weight:700;">${lvl}</div>
                    <div style="text-align:center; font-weight:700;">${xp}</div>
                    <div style="text-align:center; font-weight:700;">${pts}${pendingCount > 0 ? ` <span style="margin-left:6px; background:#ff3b30; color:#fff; padding:2px 6px; border-radius:999px; font-weight:800; font-size:11px;">NEW ${pendingCount}</span>` : ''}</div>
                    <div style="display:flex; gap:6px; justify-content:flex-end;">
                        <button class="admin-save-alias" data-user-id="${uid}" style="padding:8px 10px; background:#667eea; color:#fff; border:none; border-radius:10px; cursor:pointer;">Сохранить</button>
                        <button class="admin-pick-user" data-user-id="${uid}" style="padding:8px 10px; background:#111; color:#fff; border:none; border-radius:10px; cursor:pointer;">Выбрать</button>
                    </div>
                </div>
            `;
        }).join('');

        tableEl.innerHTML = header + body;

        tableEl.querySelectorAll('.admin-pick-user').forEach((btn) => {
            btn.addEventListener('click', () => {
                const uid = btn.getAttribute('data-user-id');
                const rewardInput = document.getElementById('adminRewardUserId');
                const tokensInput = document.getElementById('adminTokensUserId');
                
                if (rewardInput) {
                    rewardInput.value = uid;
                    adminFormDraft.rewardUserId = uid;
                }
                if (tokensInput) {
                    tokensInput.value = uid;
                    adminFormDraft.tokensUserId = uid;
                }
                
                adminSelectedUserId = uid;
                showNotification('user_id подставлен в формы награды и токенов', 'success');
                renderAdminPanel();
            });
        });

        tableEl.querySelectorAll('.admin-save-alias').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const uid = btn.getAttribute('data-user-id');
                const input = tableEl.querySelector(`.admin-alias-input[data-user-id="${uid}"]`);
                const alias = input ? input.value : '';
                btn.disabled = true;
                try {
                    const ok = await setUserAlias(uid, alias);
                    if (ok) {
                        showNotification('Ник сохранён', 'success');
                    }
                } finally {
                    btn.disabled = false;
                }
            });
        });
    };

    const refreshBtn = document.getElementById('adminRefreshUsersBtn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', async () => {
            refreshBtn.disabled = true;
            try {
                const rows = await fetchUsersOverview();
                adminUsersOverview = rows;
                renderUsersTable(rows);
                if (hintEl) {
                    hintEl.textContent = rows.length ? 'Подсказка: нажми "Выбрать" чтобы подставить user_id в форму выше.' : 'Если список не грузится — нужен SQL с RPC get_users_overview + set_user_alias.';
                }
            } finally {
                refreshBtn.disabled = false;
            }
        });
    }

    const pendingEl = document.getElementById('adminPendingTasks');
    const showHistoryBtn = document.getElementById('adminShowHistoryBtn');
    const usersHistoryBtn = document.getElementById('adminUsersHistoryBtn');

    const openSelectedUserHistory = async () => {
        if (!adminSelectedUserId) {
            showNotification('აირჩიე მომხმარებელი სიისგან', 'error');
            return;
        }
        await openAdminHistoryModal(adminSelectedUserId);
    };

    if (usersHistoryBtn) {
        usersHistoryBtn.addEventListener('click', async () => {
            await openSelectedUserHistory();
        });
    }

    if (showHistoryBtn) {
        showHistoryBtn.addEventListener('click', async () => {
            await openSelectedUserHistory();
        });
    }

    const renderPendingTasks = (rows) => {
        if (!pendingEl) return;
        if (!adminSelectedUserId) {
            pendingEl.innerHTML = '<div style="padding:12px; color:#666;">Выбери пользователя сверху.</div>';
            return;
        }
        if (!Array.isArray(rows) || rows.length === 0) {
            pendingEl.innerHTML = '<div style="padding:12px; color:#666;">Нет задач на проверке для выбранного пользователя.</div>';
            return;
        }

        pendingEl.innerHTML = rows.map((t) => {
            const title = `${t.task_name} x${t.count}`;
            const meta = `+${t.points} pts, +${t.xp} XP${t.bonus ? ' (' + t.bonus + ')' : ''}`;
            return `
                <div style="display:flex; gap:10px; align-items:flex-start; justify-content:space-between; padding:12px; border-top:1px solid rgba(0,0,0,0.06);">
                    <div style="flex:1;">
                        <div style="font-weight:800; color:#111;">${title}</div>
                        <div style="color:#666; font-size:12px; margin-top:2px;">${meta}</div>
                        <input class="admin-task-comment" data-pending-id="${t.id}" placeholder="Комментарий (необязательно)" style="margin-top:8px; width:100%; padding:8px; border:1px solid #ddd; border-radius:10px;" />
                    </div>
                    <div style="display:flex; flex-direction:column; gap:8px;">
                        <button class="admin-approve-task" data-pending-id="${t.id}" style="padding:8px 10px; background:#34c759; color:#fff; border:none; border-radius:10px; cursor:pointer; font-weight:800;">Approve</button>
                        <button class="admin-reject-task" data-pending-id="${t.id}" style="padding:8px 10px; background:#ff3b30; color:#fff; border:none; border-radius:10px; cursor:pointer; font-weight:800;">Reject</button>
                    </div>
                </div>
            `;
        }).join('');

        pendingEl.querySelectorAll('.admin-approve-task').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.getAttribute('data-pending-id');
                const input = pendingEl.querySelector(`.admin-task-comment[data-pending-id="${id}"]`);
                const comment = input ? input.value : '';
                btn.disabled = true;
                try {
                    const ok = await adminApprovePendingTask(id, comment);
                    if (ok) {
                        showNotification('Подтверждено', 'success');
                        await refreshAdminPendingOverview();
                        const rows = await fetchPendingTasksForUser(adminSelectedUserId);
                        renderPendingTasks(rows);
                    }
                } finally {
                    btn.disabled = false;
                }
            });
        });

        pendingEl.querySelectorAll('.admin-reject-task').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.getAttribute('data-pending-id');
                const input = pendingEl.querySelector(`.admin-task-comment[data-pending-id="${id}"]`);
                const comment = input ? input.value : '';
                btn.disabled = true;
                try {
                    const ok = await adminRejectPendingTask(id, comment);
                    if (ok) {
                        showNotification('Отклонено', 'success');
                        await refreshAdminPendingOverview();
                        const rows = await fetchPendingTasksForUser(adminSelectedUserId);
                        renderPendingTasks(rows);
                    }
                } finally {
                    btn.disabled = false;
                }
            });
        });
    };

    const pendingUsersBtns = adminContent.querySelectorAll('.admin-pending-user');
    pendingUsersBtns.forEach((b) => {
        b.addEventListener('click', async () => {
            adminSelectedUserId = b.getAttribute('data-user-id');
            const rows = await fetchPendingTasksForUser(adminSelectedUserId);
            renderPendingTasks(rows);
            renderAdminPanel();
        });
    });

    const refreshPendingBtn = document.getElementById('adminRefreshPendingBtn');
    if (refreshPendingBtn) {
        refreshPendingBtn.addEventListener('click', async () => {
            refreshPendingBtn.disabled = true;
            try {
                await refreshAdminPendingOverview();
                if (adminSelectedUserId) {
                    const rows = await fetchPendingTasksForUser(adminSelectedUserId);
                    renderPendingTasks(rows);
                }
            } finally {
                refreshPendingBtn.disabled = false;
            }
        });
    }

    if (adminSelectedUserId) {
        fetchPendingTasksForUser(adminSelectedUserId).then(renderPendingTasks);
    } else {
        renderPendingTasks([]);
    }

    renderUsersTable(adminUsersOverview);
    if (hintEl && (!adminUsersOverview || adminUsersOverview.length === 0)) {
        hintEl.textContent = 'Если список не грузится — нужен SQL с RPC get_users_overview + set_user_alias.';
    }
}

// --- Firebase FCM integration ---
window.saveFcmToken = async (token) => {
    try {
        appState.fcmToken = token;
        console.log('FCM token saved:', token);
        // Save token to Supabase user_data.settings.fcmToken
        const { success, session } = await window.authAPI.getSession();
        if (success && session?.user?.id) {
            const { data: current } = await window.sb
                .from('user_data')
                .select('settings')
                .eq('user_id', session.user.id)
                .single();
            const settings = current?.settings || {};
            settings.fcmToken = token;
            await window.sb
                .from('user_data')
                .update({ settings })
                .eq('user_id', session.user.id);
        }
    } catch (e) {
        console.error('Failed to save FCM token:', e);
    }
};

window.handleInviteFromNative = async (token) => {
    try {
        showNotification('Подключение к GAME DEV…', 'info');
        const { success, session } = await window.authAPI.getSession();
        if (!success || !session?.user?.id) {
            showNotification('Нет сессии', 'error');
            return;
        }
        if (appState.role !== 'PLAYER') {
            appState.role = 'PLAYER';
            await saveToSupabase();
        }
        const res = await consumeInviteTokenAsPlayer(token);
        if (res?.pairId && res?.adminId) {
            appState.pairId = res.pairId;
            appState.partnerId = res.adminId;
            await saveToSupabase();
            showNotification('Связка создана!', 'success');
        } else {
            showNotification('Не удалось подключиться по инвайту', 'error');
        }
    } catch (e) {
        console.error('handleInviteFromNative error:', e);
        showNotification('Ошибка инвайта: ' + (e?.message || 'unknown'), 'error');
    }
};

async function sendPushToUser(userId, title, body) {
    try {
        // Get user's FCM token
        const { data } = await window.sb
            .from('user_data')
            .select('settings')
            .eq('user_id', userId)
            .single();
        const token = data?.settings?.fcmToken;
        if (!token) {
            console.warn('No FCM token for user', userId);
            return;
        }
        // Call Supabase Function to send push
        const { data: result, error } = await window.sb.functions.invoke('send-push-firebase', {
            body: { token, title, body }
        });
        if (error) {
            console.error('Push send error:', error);
        } else {
            console.log('Push sent:', result);
        }
    } catch (e) {
        console.error('sendPushToUser error:', e);
    }
}

async function showNotificationAndPush(message, type = 'info', targetUserId = null) {
    // In-app notification
    showNotification(message, type);
    // Push notification (if targetUserId provided)
    if (targetUserId) {
        await sendPushToUser(targetUserId, 'DuoQuest RPG', message);
    }
}

document.addEventListener('DOMContentLoaded', initApp);
