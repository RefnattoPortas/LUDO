import Phaser from 'phaser';
import { supabase, isNetworkAvailable } from '../supabase';
import { setupResponsiveStage, createResponsiveBackground } from '../utils/responsive';

const STALE_MS = 20000; // players without heartbeat for 20s are considered gone
const ALL_COLORS = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
const DESIGN_W = 440;
const DESIGN_H = 740;

export class LobbyScene extends Phaser.Scene {
    constructor() {
        super('LobbyScene');
    }

    preload() {
        this.load.image('lobby_bg', '/lobby_bg.png');
    }

    async create() {
        // Scene state (reset every time the scene starts)
        this.joinedRoom = null;
        this.myColor = null;
        this.joinedVariation = null;
        this.joinedMaxPlayers = null;
        this.isStarting = false;
        this.joining = false;
        this.checkingUpdate = false;
        this.pendingUpdate = false;
        this.roomChannel = null;
        this.fallbackTimer = null;
        this.heartbeatTimer = null;
        this.startTimer = null;
        this.fadeHandler = null;

        setupResponsiveStage(this, DESIGN_W, DESIGN_H, 1.35);
        createResponsiveBackground(this, 'lobby_bg', 0.65, -2);

        const cx = DESIGN_W / 2;
        const cy = DESIGN_H / 2;
        const W = DESIGN_W;
        const H = DESIGN_H;

        // Back button
        this.backBtn = this.add.text(22, 22, '← Voltar', {
            fontSize: '16px', fontFamily: 'Arial', fill: '#ffffff',
            backgroundColor: '#333333', padding: { x: 10, y: 6 }
        })
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', () => this.leaveAndBack());

        // Title
        this.titleText = this.add.text(cx, 58, 'Multiplayer Online', {
            fontSize: '30px', fontFamily: 'Arial Black, Arial', fontWeight: 'bold', fill: '#ffffff',
            shadow: { offsetX: 2, offsetY: 3, color: '#000', blur: 8, fill: true }
        }).setOrigin(0.5);

        this.instructionText = this.add.text(cx, 100, 'Escolha o modo de jogo', {
            fontSize: '15px', fontFamily: 'Arial', fill: '#aaaaaa'
        }).setOrigin(0.5);

        // Create Room Cards (Vertical List)
        this.roomsContainer = this.add.container(0, 0);
        this.createAddButtons(cx, 150);

        // Waiting Overlay (hidden by default)
        this.createWaitingOverlay(cx, cy, W, H);

        // React to connection changes while the lobby is open.
        this._handleNetworkChange = () => this.handleNetworkChange();
        window.addEventListener('online', this._handleNetworkChange);
        window.addEventListener('offline', this._handleNetworkChange);
        this.events.once('shutdown', () => {
            this.removeNetworkListeners();
            this.cleanupLobby();
        });
        this.events.once('destroy', () => {
            this.removeNetworkListeners();
            this.cleanupLobby();
        });

        this.handleNetworkChange();
    }

    removeNetworkListeners() {
        if (!this._handleNetworkChange) return;
        window.removeEventListener('online', this._handleNetworkChange);
        window.removeEventListener('offline', this._handleNetworkChange);
        this._handleNetworkChange = null;
    }

    handleNetworkChange() {
        if (!this.isSceneActive()) return;
        if (!isNetworkAvailable()) {
            if (this.joinedRoom) {
                // Drop the pending room; online play cannot work offline.
                this.leaveRoom();
            }
            if (this.instructionText) {
                this.instructionText
                    .setFill('#fbbf24')
                    .setText('Sem internet. Volte e jogue contra I.A. ou no Multiplayer Local.');
            }
            return;
        }
        if (!this.joinedRoom && !this.isStarting && this.instructionText
            && this.instructionText.text.includes('Sem internet')) {
            this.instructionText.setFill('#aaaaaa').setText('Escolha o modo de jogo');
        }
    }

    createAddButtons(x, y) {
        const gapY = 86;
        this.createModernCard(x, y, "DUELO (2 Jog)", "Clássico", 0x4CAF50, () => this.findOrCreateAndJoin(2, 'CLASSIC'));
        this.createModernCard(x, y + gapY, "COMPLETA (4)", "Clássico", 0x2196F3, () => this.findOrCreateAndJoin(4, 'CLASSIC'));
        this.createModernCard(x, y + gapY * 2, "SORTE/AZAR (2)", "Cartas", 0xFF9800, () => this.findOrCreateAndJoin(2, 'LUCK'));
        this.createModernCard(x, y + gapY * 3, "SORTE/AZAR (4)", "Cartas", 0xFF9800, () => this.findOrCreateAndJoin(4, 'LUCK'));
        this.createModernCard(x, y + gapY * 4, "DUPLAS (4 Jog)", "Time vs Time", 0x9C27B0, () => this.findOrCreateAndJoin(4, 'TEAM'));
        this.createModernCard(x, y + gapY * 5, "2 HUM VS 2 I.A.", "Parceria vs Robôs", 0xE91E63, () => this.findOrCreateAndJoin(2, 'TEAM_AI'));
    }

    createModernCard(x, y, title, subtitle, color, callback) {
        const container = this.add.container(x, y);
        const w = 360, h = 76;

        // Glass background
        const bg = this.add.graphics();
        bg.fillStyle(0x1a1a2e, 0.85);
        bg.fillRoundedRect(-w/2, -h/2, w, h, 14);

        // Neon edge
        const edge = this.add.graphics();
        edge.lineStyle(2, color, 1);
        edge.strokeRoundedRect(-w/2, -h/2, w, h, 14);

        // Icon Area
        const iconBg = this.add.graphics();
        iconBg.fillStyle(color, 0.2);
        iconBg.fillRoundedRect(-w/2 + 15, -25, 50, 50, 10);

        // Simple Icon (Dots)
        const dots = this.add.graphics();
        dots.fillStyle(color, 1);
        if (title.includes("2")) {
            dots.fillCircle(-w/2 + 30, 0, 6);
            dots.fillCircle(-w/2 + 50, 0, 6);
        } else {
            dots.fillCircle(-w/2 + 30, -10, 5);
            dots.fillCircle(-w/2 + 50, -10, 5);
            dots.fillCircle(-w/2 + 30, 10, 5);
            dots.fillCircle(-w/2 + 50, 10, 5);
        }

        const titleTxt = this.add.text(-w/2 + 85, -h/2 + 12, title, {
            fontSize: '20px', fontFamily: 'Arial Black', fill: '#ffffff'
        });

        const subTxt = this.add.text(-w/2 + 85, -h/2 + 40, subtitle, {
            fontSize: '15px', fontFamily: 'Arial', fill: '#aaaaaa'
        });

        container.add([bg, edge, iconBg, dots, titleTxt, subTxt]);

        container.setInteractive(new Phaser.Geom.Rectangle(-w/2, -h/2, w, h), Phaser.Geom.Rectangle.Contains, { useHandCursor: true });

        container.on('pointerdown', () => {
            if (this.joining || this.joinedRoom || this.isStarting) return;
            callback();
        });
        container.on('pointerover', () => {
            this.tweens.add({ targets: container, scale: 1.03, duration: 150 });
            edge.clear().lineStyle(3, color, 1).strokeRoundedRect(-w/2, -h/2, w, h, 14);
        });
        container.on('pointerout', () => {
            this.tweens.add({ targets: container, scale: 1, duration: 150 });
            edge.clear().lineStyle(2, color, 0.6).strokeRoundedRect(-w/2, -h/2, w, h, 14);
        });

        if (this.roomsContainer) this.roomsContainer.add(container);
        return container;
    }

    createSmallButton(x, y, label, color, callback) {
        const container = this.add.container(x, y);
        const bg = this.add.graphics();
        bg.fillStyle(color, 1);
        bg.fillRoundedRect(-75, -20, 150, 40, 10);
        bg.lineStyle(2, 0xffffff, 0.5);
        bg.strokeRoundedRect(-75, -20, 150, 40, 10);

        const txt = this.add.text(0, 0, label, {
            fontSize: '14px', fontFamily: 'Arial Black', fill: '#fff'
        }).setOrigin(0.5);

        container.add([bg, txt]);
        container.setInteractive(new Phaser.Geom.Rectangle(-75, -20, 150, 40), Phaser.Geom.Rectangle.Contains, { useHandCursor: true });
        container.on('pointerdown', callback);
        return container;
    }

    isSceneActive() {
        return !!(this.sys && this.sys.isActive());
    }

    deriveVariation(name) {
        const n = name || '';
        if (n.includes('DUPLAS')) return 'TEAM';
        if (n.includes('HUM vs IA')) return 'TEAM_AI';
        if (n.includes('SORTE')) return 'LUCK';
        return 'CLASSIC';
    }

    variationSuffix(variation) {
        if (variation === 'TEAM') return ' | DUPLAS';
        if (variation === 'TEAM_AI') return ' | HUM vs IA';
        if (variation === 'LUCK') return ' | SORTE/AZAR';
        return '';
    }

    /**
     * Returns fresh players of a room, deleting rows whose heartbeat is stale.
     * @returns {Promise<Array<{color: string}>|null>}
     */
    async getFreshPlayers(roomId) {
        const { data, error } = await supabase
            .from('ludo_players')
            .select('color, last_active')
            .eq('room_id', roomId);

        if (error) {
            console.error('[Lobby] Error loading players:', error);
            return null;
        }

        const now = Date.now();
        const fresh = [];
        const staleColors = [];
        (data || []).forEach(p => {
            const ts = p.last_active ? Date.parse(p.last_active) : NaN;
            const isStale = !Number.isFinite(ts) || (now - ts) > STALE_MS;
            if (!p.color || isStale) {
                if (p.color) staleColors.push(p.color);
            } else {
                fresh.push({ color: p.color });
            }
        });

        if (staleColors.length > 0) {
            const { error: delError } = await supabase
                .from('ludo_players')
                .delete()
                .eq('room_id', roomId)
                .in('color', staleColors);
            if (delError) console.warn('[Lobby] Could not remove stale players:', delError);
        }

        return fresh;
    }

    async findOrCreateAndJoin(maxPlayers, variation = 'CLASSIC') {
        if (this.joining || this.joinedRoom || this.isStarting) return;
        if (!isNetworkAvailable()) {
            if (this.instructionText) {
                this.instructionText
                    .setFill('#fbbf24')
                    .setText('Sem internet. Volte e jogue contra I.A. ou no Multiplayer Local.');
            }
            return;
        }
        this.joining = true;
        if (this.instructionText) {
            this.instructionText.setFill('#aaaaaa').setText('Buscando sala...');
        }

        try {
            console.log(`[Lobby] Searching for ${maxPlayers} jog room (${variation})`);

            for (let attempt = 0; attempt < 3; attempt++) {
                if (!this.isSceneActive()) return;

                // 1. Try to find a waiting room for the same variation/max players.
                const { data: rooms, error } = await supabase
                    .from('ludo_rooms')
                    .select('id, name, max_players, status')
                    .eq('max_players', maxPlayers)
                    .eq('status', 'LIVRE')
                    .order('created_at', { ascending: true });

                if (error) throw error;
                if (!this.isSceneActive()) return;

                let targetRoom = null;
                for (const r of (rooms || [])) {
                    // Only join rooms of the same game variation (Classic suffix is empty).
                    if (this.deriveVariation(r.name) !== variation) continue;
                    const players = await this.getFreshPlayers(r.id);
                    if (!this.isSceneActive()) return;
                    if (players && players.length < maxPlayers) {
                        targetRoom = r;
                        break;
                    }
                }

                // 2. If no room found, create a new one.
                if (!targetRoom) {
                    console.log("[Lobby] Creating new room...");
                    const roomName = `Partida ${maxPlayers} Jogadores${this.variationSuffix(variation)}`;
                    const { data: newRoom, error: createError } = await supabase
                        .from('ludo_rooms')
                        .insert({
                            name: roomName,
                            max_players: maxPlayers,
                            status: 'LIVRE'
                        })
                        .select()
                        .single();

                    if (createError) throw createError;
                    if (!this.isSceneActive()) {
                        // Scene changed while creating the room; do not leave an orphan entry.
                        return;
                    }
                    targetRoom = newRoom;
                }

                if (!targetRoom || !targetRoom.id) {
                    throw new Error("Não foi possível obter um ID de sala válido.");
                }

                // 3. Join the room (returns false if it filled up in the meantime).
                const joined = await this.joinRoom(targetRoom, variation, maxPlayers);
                if (joined) return;
            }

            throw new Error("Não foi possível encontrar uma sala com vaga disponível.");
        } catch (e) {
            console.error("[Lobby] Error in findOrCreateAndJoin:", e);
            if (!this.isSceneActive() || !this.instructionText) return;
            const errorText = `${e?.name || ''} ${e?.message || ''}`;
            const looksOffline = !isNetworkAvailable()
                || /failed to fetch|network|offline|load failed|fetch/i.test(errorText);
            if (looksOffline) {
                this.instructionText
                    .setFill('#fbbf24')
                    .setText('Sem internet. Volte e jogue contra I.A. ou no Multiplayer Local.');
            } else {
                const detail = e && e.message ? e.message : 'Ocorreu um erro desconhecido ao entrar na sala.';
                this.instructionText.setFill('#ff5555').setText(`Erro na conexão: ${detail}`);
            }
        } finally {
            this.joining = false;
        }
    }

    async joinRoom(room, variation = null, maxPlayers = null) {
        if (!room || !room.id || !this.isSceneActive()) return false;

        const roomMax = Number(room.max_players) || Number(maxPlayers) || 2;
        const roomVariation = variation || this.deriveVariation(room.name);

        const existingPlayers = await this.getFreshPlayers(room.id);
        if (!this.isSceneActive()) return false;
        if (!existingPlayers) throw new Error("Falha ao consultar jogadores da sala.");
        if (existingPlayers.length >= roomMax) return false;

        const takenColors = existingPlayers.map(p => p.color);

        // Custom Rule: If 2 players, use RED and YELLOW (also the two humans in TEAM_AI).
        const availableColors = roomMax === 2 ? ['RED', 'YELLOW'] : ALL_COLORS.slice();

        let chosenColor = null;
        for (const color of availableColors) {
            if (takenColors.includes(color)) continue;
            if (!this.isSceneActive()) return false;

            const { error: insertError } = await supabase
                .from('ludo_players')
                .insert({
                    room_id: room.id,
                    color,
                    last_active: new Date().toISOString()
                });

            if (!insertError) {
                chosenColor = color;
                break;
            }

            // Another client took this color simultaneously: try the next one.
            const isDuplicate = insertError.code === '23505'
                || (insertError.message && insertError.message.toLowerCase().includes('duplicate'));
            if (isDuplicate) {
                takenColors.push(color);
                continue;
            }
            console.error("[Lobby] Join Error:", insertError);
            throw insertError;
        }

        if (!chosenColor) return false;

        if (!this.isSceneActive()) {
            // User left the lobby while the insert was in flight: clean our row.
            supabase.from('ludo_players').delete()
                .match({ room_id: room.id, color: chosenColor })
                .then(() => {}, () => {});
            return false;
        }

        this.myColor = chosenColor;
        this.joinedRoom = room;
        this.joinedVariation = roomVariation;
        this.joinedMaxPlayers = roomMax;
        this.isStarting = false;

        if (this.waitingTitle) this.waitingTitle.setText('PROCURANDO JOGADORES');
        if (this.waitingStatus) this.waitingStatus.setText('Aguardando oponentes...');
        if (this.waitingOverlay) this.waitingOverlay.setVisible(true);
        if (this.roomsContainer) this.roomsContainer.setVisible(false);

        this.subscribeToRoom(room.id);
        this.startHeartbeat();
        this.startFallbackTimer();
        this.onPlayerUpdate();
        return true;
    }

    subscribeToRoom(roomId) {
        this.removeChannel();
        const channelName = `lobby_${roomId}_${Date.now()}`;
        this.roomChannel = supabase.channel(channelName)
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'ludo_players',
                filter: `room_id=eq.${roomId}`
            }, () => {
                if (!this.joinedRoom || this.joinedRoom.id !== roomId) return;
                this.onPlayerUpdate();
            })
            .subscribe();
    }

    removeChannel() {
        if (this.roomChannel) {
            const ch = this.roomChannel;
            this.roomChannel = null;
            try {
                const result = supabase.removeChannel(ch);
                if (result && typeof result.catch === 'function') result.catch(() => {});
            } catch (e) {
                // ignore
            }
        }
    }

    startFallbackTimer() {
        if (this.fallbackTimer) {
            this.fallbackTimer.remove();
            this.fallbackTimer = null;
        }
        this.fallbackTimer = this.time.addEvent({
            delay: 2500,
            callback: () => this.onPlayerUpdate(),
            loop: true
        });
    }

    startHeartbeat() {
        this.stopHeartbeat();
        this.heartbeatTimer = this.time.addEvent({
            delay: 4000,
            loop: true,
            callback: () => {
                if (!this.joinedRoom || !this.myColor) return;
                supabase
                    .from('ludo_players')
                    .update({ last_active: new Date().toISOString() })
                    .match({ room_id: this.joinedRoom.id, color: this.myColor })
                    .then(() => {}, () => {});
            }
        });
    }

    stopHeartbeat() {
        if (this.heartbeatTimer) {
            this.heartbeatTimer.remove();
            this.heartbeatTimer = null;
        }
    }

    async onPlayerUpdate() {
        if (!this.isSceneActive()) return;
        if (!this.joinedRoom || this.isStarting) return;

        if (this.checkingUpdate) {
            this.pendingUpdate = true;
            return;
        }
        this.checkingUpdate = true;

        const roomId = this.joinedRoom.id;
        const myColor = this.myColor;
        const variation = this.joinedVariation || this.deriveVariation(this.joinedRoom.name);
        const fallbackMax = this.joinedMaxPlayers || Number(this.joinedRoom.max_players) || 2;
        const isStillCurrentRoom = () => this.isSceneActive()
            && this.joinedRoom && this.joinedRoom.id === roomId
            && !this.isStarting;

        try {
            const { data: roomData, error: roomError } = await supabase
                .from('ludo_rooms')
                .select('status, max_players')
                .eq('id', roomId)
                .maybeSingle();

            if (roomError) {
                console.warn('[Lobby] Error reading room:', roomError);
                return;
            }
            if (!isStillCurrentRoom() || !roomData) return;

            const max = Number(roomData.max_players) || fallbackMax;
            let players = await this.getFreshPlayers(roomId);
            if (!isStillCurrentRoom()) return;
            if (!players) return;

            if (myColor && !players.some(p => p.color === myColor)) {
                // Our presence row disappeared (e.g. considered stale on an unstable link): re-add it.
                const { error: rejoinError } = await supabase
                    .from('ludo_players')
                    .insert({ room_id: roomId, color: myColor, last_active: new Date().toISOString() });
                if (!isStillCurrentRoom()) return;
                if (!rejoinError) {
                    players = [...players, { color: myColor }];
                } else {
                    const retryPlayers = await this.getFreshPlayers(roomId);
                    if (!isStillCurrentRoom()) return;
                    if (retryPlayers && retryPlayers.some(p => p.color === myColor)) {
                        players = retryPlayers;
                    } else {
                        return;
                    }
                }
            }

            const count = players.length;
            if (this.waitingStatus) {
                this.waitingStatus.setText(`Jogadores: ${count}/${max}`);
            }
            if (this.waitingRoomInfo) {
                this.waitingRoomInfo.setText(`ID da Sala: ${roomId}`);
            }

            // If room is full, start locally.
            if (count >= max) {
                const colors = players.map(p => p.color);
                const orderedColors = ALL_COLORS.filter(c => colors.includes(c));

                if (orderedColors.length < max || (myColor && !orderedColors.includes(myColor))) {
                    return;
                }

                this.isStarting = true;
                console.log(`[Lobby] Room ${roomId} is ready. Count: ${count}/${max}`);

                if (this.waitingTitle) this.waitingTitle.setText('SALA CHEIA!');
                if (this.waitingStatus) this.waitingStatus.setText('Iniciando partida...');

                // The first client to notice the room full marks it as in progress.
                if (roomData.status === 'LIVRE') {
                    try {
                        await supabase
                            .from('ludo_rooms')
                            .update({ status: 'EM JOGO' })
                            .eq('id', roomId)
                            .eq('status', 'LIVRE');
                    } catch (e) {
                        // non-fatal
                    }
                }

                if (!this.isSceneActive() || !this.joinedRoom || this.joinedRoom.id !== roomId) return;

                if (this.startTimer) {
                    this.startTimer.remove();
                    this.startTimer = null;
                }
                this.startTimer = this.time.delayedCall(1000, async () => {
                    this.startTimer = null;
                    if (!this.isSceneActive() || !this.joinedRoom || this.joinedRoom.id !== roomId) return;

                    // Revalidate right before starting: someone may have left
                    // during the countdown, and starting with stale colors
                    // would leave the two clients with different player sets.
                    const freshPlayers = await this.getFreshPlayers(roomId);
                    if (!this.isSceneActive() || !this.joinedRoom || this.joinedRoom.id !== roomId) return;
                    const freshColors = freshPlayers
                        ? ALL_COLORS.filter(c => freshPlayers.some(p => p.color === c))
                        : null;
                    const ready = !!freshColors
                        && freshColors.length >= max
                        && freshColors.length === max
                        && freshColors.includes(myColor)
                        && freshColors.join(',') === orderedColors.join(',');

                    if (!ready) {
                        this.isStarting = false;
                        if (this.waitingTitle) this.waitingTitle.setText('PROCURANDO JOGADORES');
                        if (this.waitingStatus) this.waitingStatus.setText('Aguardando oponentes...');
                        try {
                            await supabase
                                .from('ludo_rooms')
                                .update({ status: 'LIVRE' })
                                .eq('id', roomId)
                                .eq('status', 'EM JOGO');
                        } catch (e) {
                            // non-fatal; lobby polling will retry
                        }
                        if (this.isSceneActive() && this.joinedRoom && this.joinedRoom.id === roomId) {
                            this.onPlayerUpdate();
                        }
                        return;
                    }

                    this.startGame(freshColors, variation);
                });
            }
        } finally {
            this.checkingUpdate = false;
            if (this.pendingUpdate) {
                this.pendingUpdate = false;
                if (this.isSceneActive() && this.joinedRoom && !this.isStarting) {
                    this.time.delayedCall(0, () => this.onPlayerUpdate());
                }
            }
        }
    }

    cleanupLobby() {
        if (this.fallbackTimer) {
            this.fallbackTimer.remove();
            this.fallbackTimer = null;
        }
        if (this.startTimer) {
            this.startTimer.remove();
            this.startTimer = null;
        }
        this.stopHeartbeat();
        this.removeChannel();
        this.checkingUpdate = false;
        this.pendingUpdate = false;
        if (this.cameras && this.cameras.main && this.fadeHandler) {
            this.cameras.main.off('camerafadeoutcomplete', this.fadeHandler);
            this.fadeHandler = null;
        }
    }

    leaveRoom() {
        const roomId = this.joinedRoom ? this.joinedRoom.id : null;
        const color = this.myColor;

        this.cleanupLobby();
        this.isStarting = false;
        this.joinedRoom = null;
        this.myColor = null;
        this.joinedVariation = null;
        this.joinedMaxPlayers = null;

        if (this.isSceneActive()) {
            if (this.cameras && this.cameras.main) this.cameras.main.resetFX();
            if (this.waitingOverlay) this.waitingOverlay.setVisible(false);
            if (this.roomsContainer) this.roomsContainer.setVisible(true);
            if (this.waitingTitle) this.waitingTitle.setText('PROCURANDO JOGADORES');
            if (this.waitingStatus) this.waitingStatus.setText('Aguardando oponentes...');
            if (this.instructionText) this.instructionText.setFill('#aaaaaa').setText('Escolha o modo de jogo');
        }

        if (roomId && color) {
            return supabase
                .from('ludo_players')
                .delete()
                .match({ room_id: roomId, color })
                .then(() => {}, () => {});
        }
        return Promise.resolve();
    }

    leaveAndBack() {
        this.leaveRoom();
        this.scene.start('MenuScene');
    }

    startGame(activePlayers, variation = null) {
        if (!this.isSceneActive() || !this.joinedRoom || !this.myColor) return;
        if (!Array.isArray(activePlayers) || !activePlayers.includes(this.myColor)) return;

        const roomId = this.joinedRoom.id;
        const myColor = this.myColor;
        const resolvedVariation = variation || this.joinedVariation || this.deriveVariation(this.joinedRoom.name);

        // Stop lobby polling before the transition; GameScene takes over presence.
        if (this.fallbackTimer) {
            this.fallbackTimer.remove();
            this.fallbackTimer = null;
        }

        if (this.fadeHandler) {
            this.cameras.main.off('camerafadeoutcomplete', this.fadeHandler);
            this.fadeHandler = null;
        }
        this.fadeHandler = () => {
            this.fadeHandler = null;
            if (!this.isSceneActive()) return;
            if (!this.joinedRoom || this.joinedRoom.id !== roomId) return;
            this.scene.start('GameScene', {
                mode: 'ONLINE',
                roomId,
                playerColor: myColor,
                activePlayers,
                gameVariation: resolvedVariation
            });
        };
        this.cameras.main.once('camerafadeoutcomplete', this.fadeHandler);
        this.cameras.main.fadeOut(300, 0, 0, 0);
    }

    createWaitingOverlay(cx, cy, W, H) {
        this.waitingOverlay = this.add.container(0, 0).setDepth(200).setVisible(false);

        // Semi-transparent background (oversized to cover any viewport aspect)
        const bg = this.add.rectangle(cx, cy, W * 4, H * 4, 0x000000, 0.85).setOrigin(0.5);

        // Panel
        const panelW = 360, panelH = 300;
        const panel = this.add.graphics();
        panel.fillStyle(0x1a1a2e, 1);
        panel.fillRoundedRect(cx - panelW/2, cy - panelH/2, panelW, panelH, 20);
        panel.lineStyle(3, 0x2196F3, 1);
        panel.strokeRoundedRect(cx - panelW/2, cy - panelH/2, panelW, panelH, 20);

        // Animated Spinner (Circle)
        const spinner = this.add.graphics();
        spinner.lineStyle(4, 0x2196F3, 1);
        spinner.strokeCircle(cx, cy - 50, 26);
        this.tweens.add({
            targets: spinner,
            angle: 360,
            duration: 2000,
            repeat: -1
        });

        this.waitingTitle = this.add.text(cx, cy + 8, 'PROCURANDO JOGADORES', {
            fontSize: '20px', fontFamily: 'Arial Black', fill: '#ffffff'
        }).setOrigin(0.5);

        this.waitingStatus = this.add.text(cx, cy + 46, 'Aguardando oponentes...', {
            fontSize: '15px', fontFamily: 'Arial', fill: '#aaaaaa'
        }).setOrigin(0.5);

        this.waitingRoomInfo = this.add.text(cx, cy + 72, '', {
            fontSize: '11px', fontFamily: 'Arial', fill: '#666666'
        }).setOrigin(0.5);

        const cancelBtn = this.add.text(cx, cy + 112, 'CANCELAR', {
            fontSize: '14px', fontFamily: 'Arial Black', fill: '#ff5555',
            backgroundColor: '#222', padding: { x: 20, y: 10 }
        })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', () => {
            if (this.joining) return;
            this.leaveRoom();
        });

        this.waitingOverlay.add([bg, panel, spinner, this.waitingTitle, this.waitingStatus, this.waitingRoomInfo, cancelBtn]);
    }

    shutdown() {
        this.cleanupLobby();
    }
}
