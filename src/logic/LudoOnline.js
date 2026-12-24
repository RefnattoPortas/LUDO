import { supabase } from '../supabase';

const PLAYER_COLORS = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
const MAX_WRITE_ATTEMPTS = 3;

function makeInitialPieces() {
    return {
        RED: [0, 0, 0, 0],
        BLUE: [0, 0, 0, 0],
        YELLOW: [0, 0, 0, 0],
        GREEN: [0, 0, 0, 0],
        _sync: {
            rev: 0,
            actionId: null,
            state: {
                activePlayers: [...PLAYER_COLORS],
                gameVariation: 'CLASSIC',
                gameState: 'WAITING_FOR_ROLL',
                consecutiveSixes: 0,
                missedSixes: { RED: 0, BLUE: 0, YELLOW: 0, GREEN: 0 },
                forcedRolls: {},
                lastChanceCardId: null,
                pendingSelection: null
            },
            action: { type: 'INIT' }
        }
    };
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function isTransientError(error) {
    if (!error) return false;
    const status = Number(error.status || error.statusCode || 0);
    if (status >= 400 && status < 500 && status !== 429) return false;
    if (status >= 500 || status === 429 || status === 0) return true;
    const text = `${error.message || ''} ${error.code || ''} ${error.name || ''}`.toLowerCase();
    return /fetch|network|timeout|timed out|abort|econn|socket|temporar|load failed|offline/.test(text);
}

export class LudoOnline {
    /**
     * @param {string|number} roomId
     * @param {(row: object) => void} onStateUpdate
     * @param {(status: string) => void} [onStatusChange]
     * @param {(latestRow: object) => void} [onConflict]
     */
    constructor(roomId, onStateUpdate, onStatusChange = null, onConflict = null) {
        this.roomId = Number(roomId);
        this.onStateUpdate = onStateUpdate;
        this.onStatusChange = onStatusChange;
        this.onConflict = onConflict;
        this.channel = null;
        this.subscription = null; // compatibility alias
        this.closed = false;
        this.leftRoom = false;
        this.reconnectTimer = null;
        this.reconnectDelay = 1000;
        this.writeQueue = Promise.resolve();
        this.lastServerUpdatedAt = null;
        this.joinedColor = null;
        this.heartbeatTimer = null;
        this._connectToken = 0;
    }

    async joinRoom(color) {
        this.closed = false;
        this.leftRoom = false;
        this.joinedColor = color;
        this.lastServerUpdatedAt = null;

        // 1. Register presence in the room.
        const { error } = await supabase
            .from('ludo_players')
            .upsert(
                { room_id: this.roomId, color, last_active: new Date().toISOString() },
                { onConflict: 'room_id,color' }
            );

        if (error) {
            console.error('[LudoOnline] joinRoom error:', error);
            throw error;
        }

        // 2. Subscribe to realtime changes (before fetching to avoid gaps).
        this.subscribeToRoom();

        // 3. Get initial state from server.
        let state = await this.fetchState();
        if (!state) {
            await this.initializeGameState();
            state = await this.fetchState();
        }
        if (!state) {
            throw new Error('[LudoOnline] Não foi possível carregar o estado da sala.');
        }
        this.emitState(state);

        this.startHeartbeat();
    }

    async fetchState() {
        if (!this.roomId) return null;
        const { data, error } = await supabase
            .from('ludo_game_state')
            .select('*')
            .eq('room_id', this.roomId)
            .maybeSingle();

        if (error) {
            console.error('[LudoOnline] fetchState error:', error);
            return null;
        }
        if (data && data.updated_at) {
            this.trackUpdatedAt(data.updated_at);
        }
        return data;
    }

    async syncWithServer() {
        if (!this.roomId || this.closed) return null;
        const state = await this.fetchState();
        if (state && !this.closed) this.emitState(state);
        return state;
    }

    trackUpdatedAt(updatedAt) {
        if (!updatedAt) return;
        const newMs = Date.parse(updatedAt);
        const curMs = this.lastServerUpdatedAt ? Date.parse(this.lastServerUpdatedAt) : NaN;
        if (!Number.isFinite(curMs) || !Number.isFinite(newMs) || newMs >= curMs) {
            this.lastServerUpdatedAt = updatedAt;
        }
    }

    emitState(row) {
        if (!row || this.closed) return;
        if (row.updated_at) this.trackUpdatedAt(row.updated_at);
        if (this.onStateUpdate) this.onStateUpdate(row);
    }

    subscribeToRoom() {
        if (this.closed) return;
        this.removeChannelOnly();

        this._connectToken++;
        const channelName = `room_sync_${this.roomId}_${this._connectToken}`;
        const handlePayload = (payload) => {
            if (this.closed) return;
            if (payload && payload.new) this.emitState(payload.new);
        };

        const channel = supabase
            .channel(channelName)
            .on('postgres_changes', {
                event: 'UPDATE',
                schema: 'public',
                table: 'ludo_game_state',
                filter: `room_id=eq.${this.roomId}`
            }, handlePayload)
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'ludo_game_state',
                filter: `room_id=eq.${this.roomId}`
            }, handlePayload)
            .subscribe((status) => {
                console.log(`[RealtimeStatus] Room ${this.roomId}: ${status}`);
                if (this.onStatusChange) this.onStatusChange(status);
                if (this.closed) return;
                if (status === 'SUBSCRIBED') {
                    this.reconnectDelay = 1000;
                    if (this.reconnectTimer) {
                        clearTimeout(this.reconnectTimer);
                        this.reconnectTimer = null;
                    }
                    // Catch anything missed during the reconnect window.
                    this.syncWithServer();
                } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                    this.scheduleReconnect();
                }
            });

        this.channel = channel;
        this.subscription = channel;
    }

    scheduleReconnect() {
        if (this.closed || this.reconnectTimer) return;
        const delay = this.reconnectDelay;
        this.reconnectDelay = Math.min(this.reconnectDelay * 2, 8000);
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.closed) this.subscribeToRoom();
        }, delay);
    }

    removeChannelOnly() {
        const ch = this.channel;
        this.channel = null;
        this.subscription = null;
        if (ch) {
            try {
                const result = supabase.removeChannel(ch);
                if (result && typeof result.catch === 'function') result.catch(() => {});
            } catch (e) {
                // ignore cleanup errors
            }
        }
    }

    async initializeGameState() {
        const payload = {
            room_id: this.roomId,
            current_turn: 'RED',
            last_dice_roll: 0,
            pieces: makeInitialPieces(),
            updated_at: new Date().toISOString()
        };
        // Do not overwrite a state that another player may have created first.
        const { data, error } = await supabase
            .from('ludo_game_state')
            .upsert(payload, { onConflict: 'room_id', ignoreDuplicates: true })
            .select('*');

        if (error) console.error('[LudoOnline] Error initializing state:', error);
        else if (data && data[0] && data[0].updated_at) this.trackUpdatedAt(data[0].updated_at);
    }

    /**
     * Serialized, optimistic-concurrency save.
     *
     * Each write waits for the previous one and only succeeds if the row was
     * still at `expectedUpdatedAt` (the timestamp our local state was based
     * on). The returned promise always resolves with a structured result:
     *   { ok: true, row }                    -> saved
     *   { ok: false, conflict: true, row }   -> another client wrote first
     *   { ok: false, error }                 -> permanent failure after retries
     *
     * `options.expectedUpdatedAt` is captured at call time so a remote row
     * arriving while this write is queued cannot silently become the base of
     * an already-decided local action.
     */
    pushState(payload, options = {}) {
        const baseUpdatedAt = options.expectedUpdatedAt !== undefined
            ? options.expectedUpdatedAt
            : this.lastServerUpdatedAt;

        const task = async () => {
            for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
                const expected = baseUpdatedAt;
                const expectedMs = expected ? Date.parse(expected) : NaN;
                const currentMs = this.lastServerUpdatedAt ? Date.parse(this.lastServerUpdatedAt) : NaN;
                const prevMs = Math.max(
                    Number.isFinite(expectedMs) ? expectedMs : 0,
                    Number.isFinite(currentMs) ? currentMs : 0
                );
                // Keep updated_at strictly monotonic relative to the newest
                // server timestamp we know (avoids equal timestamps from
                // clients with slightly skewed clocks).
                const updatedAt = new Date(Math.max(Date.now(), prevMs + 1)).toISOString();

                const rowToWrite = {
                    current_turn: payload.current_turn,
                    last_dice_roll: payload.last_dice_roll,
                    pieces: payload.pieces,
                    updated_at: updatedAt
                };

                let query = supabase
                    .from('ludo_game_state')
                    .update(rowToWrite)
                    .eq('room_id', this.roomId);
                if (expected) query = query.eq('updated_at', expected);

                const { data, error } = await query.select('*');
                if (error) {
                    console.error('[LudoOnline] Update error:', error);
                    if (isTransientError(error) && attempt < MAX_WRITE_ATTEMPTS - 1) {
                        await sleep(200 * (attempt + 1));
                        continue;
                    }
                    return { ok: false, conflict: false, error, row: null };
                }

                if (data && data.length > 0) {
                    const row = data[0];
                    if (row.updated_at) this.trackUpdatedAt(row.updated_at);
                    return { ok: true, conflict: false, error: null, row };
                }

                // Conflict: someone else wrote first. Fetch the canonical state.
                const latest = await this.fetchState();
                if (latest) {
                    if (this.onConflict) this.onConflict(latest);
                    else this.emitState(latest);
                }
                return { ok: false, conflict: true, error: null, row: latest };
            }
            return { ok: false, conflict: false, error: new Error('Falha ao salvar estado.'), row: null };
        };

        this.writeQueue = this.writeQueue.then(task, task);
        return this.writeQueue;
    }

    // Backwards-compatible wrapper.
    updateGame(turn, roll, pieces, options = {}) {
        return this.pushState({ current_turn: turn, last_dice_roll: roll, pieces }, options);
    }

    startHeartbeat() {
        this.stopHeartbeat();
        this.heartbeatTimer = setInterval(() => {
            if (this.closed || !this.joinedColor) return;
            supabase
                .from('ludo_players')
                .update({ last_active: new Date().toISOString() })
                .match({ room_id: this.roomId, color: this.joinedColor })
                .then(() => {}, () => {});
        }, 10000);
    }

    stopHeartbeat() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
    }

    async leaveRoom(color) {
        if (this.leftRoom) return;
        this.leftRoom = true;
        this.closed = true;
        console.log(`[LudoOnline] Leaving room ${this.roomId}`);

        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        this.stopHeartbeat();
        this.removeChannelOnly();

        const targetColor = color || this.joinedColor;
        if (targetColor) {
            try {
                await supabase
                    .from('ludo_players')
                    .delete()
                    .match({ room_id: this.roomId, color: targetColor });
            } catch (e) {
                // ignore
            }
        }
    }
}
