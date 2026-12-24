import Phaser from 'phaser';
import { COLORS, DARK_COLORS, BOARD_CONFIG } from '../constants';
import { LudoLogic, PLAYER_COLORS, FINISH_POS, LAST_RING_POS } from '../logic/LudoLogic';
import { getCoordinates } from '../logic/PathMapping';
import { LudoAI } from '../logic/LudoAI';
import { LudoOnline } from '../logic/LudoOnline';
import { setupResponsiveStage, createResponsiveBackground } from '../utils/responsive';

const DESIGN_W = 640;
const DESIGN_H = 820;

const MODERN_COLORS = {
    RED:    { base: 0xb91c1c, light: 0xf27a7a, dark: 0x5c0f12, glow: 0xff5a5a },
    BLUE:   { base: 0x2f80ed, light: 0x8ec5ff, dark: 0x123a73, glow: 0x4da3ff },
    YELLOW: { base: 0xf2b705, light: 0xffe27a, dark: 0x7a5200, glow: 0xffd43b },
    GREEN:  { base: 0x2fa84f, light: 0x8ce89c, dark: 0x14532d, glow: 0x51cf66 }
};

const BOARD_THEME = {
    frame: 0x0b1220,
    frameEdge: 0x7dd3fc,
    surface: 0x111a2e,
    tile: 0xf8fafc,
    tileBorder: 0xcbd5e1,
    safeTile: 0xe2e8f0,
    safeBorder: 0x94a3b8
};

// Multiplier applied to piece movement durations (1.65 = 65% slower than the
// raw timings: noticeable hops between squares without feeling sluggish).
const PIECE_MOVE_SLOWDOWN = 1.65;

export class GameScene extends Phaser.Scene {
    constructor() {
        super('GameScene');
    }

    init(data) {
        this.mode = data?.mode || 'IA';
        this.playerColor = data?.playerColor || 'RED';
        this.humanPlayers = data?.activePlayers || [];
        this.gameVariation = data?.gameVariation || 'CLASSIC';
        this.roomId = data?.roomId;

        if (this.gameVariation === 'TEAM_AI') {
            this.logicVariation = 'TEAM';
            this.activePlayers = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
            this.aiPlayers = ['BLUE', 'GREEN'];
        } else {
            this.logicVariation = this.gameVariation;
            this.activePlayers = data?.activePlayers;
            this.aiPlayers = [];
        }
        this.turnDuration = 7000;

        if (!Array.isArray(this.activePlayers) || this.activePlayers.length === 0) {
            this.activePlayers = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
        }

        // Runtime state (reset on every scene start)
        this.isBusy = false;
        this.isVisualAnimating = false;
        this.actionQueue = [];
        this.onlineRev = -1;
        this.hasAppliedInitialState = false;
        this.gameOver = false;
        this.aiTimer = null;
        this.turnTimer = null;
        this.timeLeft = 0;
        this.pendingSelection = null;
        this.tempMessageToken = 0;
        this.syncTimer = null;
        this.online = null;
        this._lastSeenCardId = null;
        this.actionEpoch = 0;
        this.cardModal = null;
        this.committedActionId = 0;
        this.pendingActionId = null;
        this.pendingFinalize = null;
        this.onlineBaseUpdatedAt = null;
        this.needsAuthoritativeResync = false;
    }

    preload() {
        this.load.image('game_bg', '/game_bg.png');
    }

    create() {
        setupResponsiveStage(this, DESIGN_W, DESIGN_H, 1.35);
        createResponsiveBackground(this, 'game_bg', 0.3, -2);

        const W = DESIGN_W;
        const H = DESIGN_H;
        const cx = W / 2;
        const cy = H / 2;

        const validColors = PLAYER_COLORS;
        if (!Array.isArray(this.activePlayers)) this.activePlayers = [...validColors];
        this.activePlayers = this.activePlayers.filter(c => validColors.includes(c));
        if (this.activePlayers.length === 0) this.activePlayers = [...validColors];

        this.logic = new LudoLogic(this.activePlayers, this.logicVariation);
        this.ai = new LudoAI(this.logic);

        if (this.mode === 'IA') {
            this.aiPlayers = this.activePlayers.filter(c => c !== this.playerColor);
        } else if (this.gameVariation !== 'TEAM_AI') {
            this.aiPlayers = [];
        }

        const baseBoardSize = 15 * BOARD_CONFIG.CELL_SIZE;
        this.mainScale = 1;
        this.pieceScale = this.mainScale * 1.17;

        const scaledBoardSize = baseBoardSize * this.mainScale;
        this.boardX = (W - scaledBoardSize) / 2;
        this.boardY = (H - scaledBoardSize) / 2 - (20 * this.mainScale);
        this.diceY = this.boardY + scaledBoardSize + (50 * this.mainScale);

        this.drawBoard();
        if (this.gameVariation === 'LUCK') this.drawChanceSquares();
        this.createDiceUI();
        this.createPieces();
        this.updateStatusText();

        this.add.text(20, 20, '← Sair', {
            fontSize: '22px',
            fontFamily: 'Arial',
            fill: '#ffffff',
            backgroundColor: '#ff3333',
            padding: { x: 14, y: 10 }
        })
        .setInteractive({ useHandCursor: true })
        .setDepth(100)
        .on('pointerdown', () => this.exitToMenu());

        if (this.mode === 'ONLINE') {
            this.connLabel = this.add.text(W - 20, 20, 'Conectando...', {
                fontSize: '18px', fontFamily: 'Arial', fill: '#ffdd55', backgroundColor: '#000000aa',
                padding: { x: 10, y: 6 }
            }).setOrigin(1, 0).setDepth(100);
        }

        if (!this.textures.exists('particle_dot')) {
            const dot = this.make.graphics({ x: 0, y: 0, add: false });
            dot.fillStyle(0xffffff, 1);
            dot.fillCircle(4, 4, 4);
            dot.generateTexture('particle_dot', 8, 8);
            dot.destroy();
        }

        this.events.once('shutdown', () => this.cleanup());

        if (this.mode === 'ONLINE' && this.roomId) {
            this.online = new LudoOnline(
                this.roomId,
                (state) => this.onOnlineUpdate(state),
                (status) => this.onConnectionStatus(status),
                (latest) => this.onOnlineConflict(latest)
            );
            this.online.joinRoom(this.playerColor).catch(err => {
                console.error('[GameScene] joinRoom failed:', err);
                if (this.connLabel) this.connLabel.setText('Erro de conexão').setFill('#ff5555');
                this.showToast('Falha ao conectar. Tentando novamente...', 2500);
                this.time.delayedCall(3000, () => {
                    if (this.online && !this.online.closed) {
                        this.online.joinRoom(this.playerColor).catch(() => {});
                    }
                });
            });

            this.syncTimer = this.time.addEvent({
                delay: 2500,
                loop: true,
                callback: () => this.pollServer()
            });

            // Dice must stay disabled until the first server snapshot arrives.
            this.updateInteractionState();
        } else {
            this.updateStatusText();
            this.startTurnTimer();
            this.updateInteractionState();
            this.checkAITurn();
        }
    }

    // ---------- Busy / helpers ----------

    setBusy(flag) {
        this.isBusy = flag;
        this.isVisualAnimating = flag;
    }

    colorName(color) {
        const names = { RED: 'Vermelho', BLUE: 'Azul', YELLOW: 'Amarelo', GREEN: 'Verde' };
        return names[color] || color;
    }

    isOnline() {
        return this.mode === 'ONLINE';
    }

    isInitialized() {
        return this.mode !== 'ONLINE' || this.hasAppliedInitialState;
    }

    showToast(text, duration = 1400) {
        if (this.toastText) {
            this.toastText.destroy();
            this.toastText = null;
        }
        const cx = this.designCX;
        // Show event messages above the board, never covering it.
        const cy = Math.max(24, this.boardY - 28 * this.mainScale);
        this.toastText = this.add.text(cx, cy, text, {
            fontSize: `${21 * this.mainScale}px`,
            fontFamily: 'Arial Black',
            fill: '#ffffff',
            backgroundColor: '#0b1220e6',
            padding: { x: 14, y: 7 },
            align: 'center',
            wordWrap: { width: this.designW - 70 }
        }).setOrigin(0.5).setDepth(1500);
        const toast = this.toastText;
        this.time.delayedCall(duration, () => {
            if (this.toastText === toast) {
                toast.destroy();
                this.toastText = null;
            }
        });
    }

    // ---------- Turn timer ----------

    startTurnTimer() {
        if (this.turnTimer) {
            this.turnTimer.remove();
            this.turnTimer = null;
        }
        if (this.gameOver) return;

        this.timeLeft = 7;
        const turnColor = this.logic.getEffectiveTurn();
        const isAI = this.aiPlayers.includes(turnColor);
        const isMyAction = !isAI && (this.mode !== 'ONLINE' || turnColor === this.playerColor);

        if (this.timerLabel) {
            this.timerLabel.setText('07');
            this.timerLabel.setVisible(isMyAction).setScale(1);
        }
        this.updateStatusText();
        if (!isMyAction) return;

        this.turnTimer = this.time.addEvent({
            delay: 1000,
            repeat: 6,
            callback: () => {
                if (this.gameOver) {
                    this.stopTurnTimer();
                    return;
                }
                this.timeLeft = Math.max(0, this.timeLeft - 1);
                this.updateTimerLabel();
                if (this.timeLeft <= 0) {
                    this.stopTurnTimer();
                    this.handleTimeout();
                }
            }
        });
    }

    updateTimerLabel() {
        if (!this.timerLabel) return;
        this.timerLabel.setText(Math.max(0, this.timeLeft).toString().padStart(2, '0'));
        if (this.timerLabel.visible) {
            this.tweens.killTweensOf(this.timerLabel);
            this.timerLabel.setScale(1.2);
            this.tweens.add({
                targets: this.timerLabel,
                scale: 1,
                duration: 220,
                ease: 'Back.easeOut'
            });
        }
    }

    stopTurnTimer() {
        if (this.turnTimer) {
            this.turnTimer.remove();
            this.turnTimer = null;
        }
    }

    handleTimeout() {
        if (this.gameOver || this.isBusy) return;
        if (!this.isInitialized()) return;
        if (this.mode === 'ONLINE' && this.logic.turn !== this.playerColor) return;
        const effectiveTurn = this.logic.getEffectiveTurn();
        if (this.mode === 'ONLINE' && effectiveTurn !== this.playerColor) return;
        if (this.aiPlayers.includes(effectiveTurn)) return; // AI is automatic

        if (this.logic.gameState === 'WAITING_FOR_ROLL') {
            this.showToast('Tempo esgotado! Jogada automática', 1000);
            this.performRoll();
        } else if (this.logic.gameState === 'WAITING_FOR_MOVE') {
            this.showToast('Tempo esgotado! Jogada automática', 1000);
            this.performAIMove();
        } else if (this.logic.gameState === 'WAITING_FOR_SELECTION') {
            const p = this.logic.pendingSelection;
            if (this.mode === 'ONLINE' && (!p || p.actorColor !== this.playerColor)) return;
            this.showToast('Tempo esgotado! Escolha automática', 1000);
            if (p) {
                const target = this.ai.decideTarget(p.actorColor, p.effectId);
                if (target) this.performSelection(p.actorColor, target.color, target.index);
                else this.performSelectionNoTarget();
            }
        }
    }

    updateInteractionState() {
        if (!this.diceUI) return;
        const state = this.logic.gameState;
        const turnColor = this.logic.getEffectiveTurn();
        const isMyTurn = this.mode !== 'ONLINE' || turnColor === this.playerColor;
        const canRoll = this.isInitialized() && !this.isBusy && !this.gameOver && state === 'WAITING_FOR_ROLL' && isMyTurn && !this.aiPlayers.includes(turnColor);

        PLAYER_COLORS.forEach(color => {
            const ui = this.diceUI[color];
            if (!ui) return;
            if (canRoll && color === turnColor) {
                ui.container.setInteractive(new Phaser.Geom.Rectangle(-32, -32, 64, 64), Phaser.Geom.Rectangle.Contains, { useHandCursor: true });
            } else {
                ui.container.disableInteractive();
            }
        });
    }

    // ---------- Online synchronization ----------

    onConnectionStatus(status) {
        if (!this.connLabel) return;
        const map = {
            SUBSCRIBED: ['Online', '#55ff88'],
            CHANNEL_ERROR: ['Reconectando...', '#ffdd55'],
            TIMED_OUT: ['Reconectando...', '#ffdd55'],
            CLOSED: ['Desconectado', '#ff5555']
        };
        const entry = map[status] || [status, '#ffdd55'];
        this.connLabel.setText(entry[0]).setFill(entry[1]);
    }

    rowToSnapshot(row) {
        const p = (row && row.pieces) || {};
        const sync = p._sync || {};
        const st = sync.state || {};
        const pieces = {};
        PLAYER_COLORS.forEach(color => {
            const arr = Array.isArray(p[color]) ? p[color] : [0, 0, 0, 0];
            pieces[color] = arr.slice(0, 4).map(v => Number(v) || 0);
        });
        const diceRoll = Number(row?.last_dice_roll) || 0;
        const action = sync.action && typeof sync.action === 'object' ? sync.action : { type: 'SYNC' };
        const actionIdValue = sync.actionId ?? action.actionId;
        const actionId = actionIdValue !== null && actionIdValue !== undefined && Number.isFinite(Number(actionIdValue))
            ? Number(actionIdValue)
            : null;

        return {
            rev: Number.isFinite(Number(sync.rev)) ? Number(sync.rev) : 0,
            actionId,
            action,
            updatedAt: row?.updated_at || null,
            turn: row?.current_turn || 'RED',
            diceRoll,
            gameState: st.gameState || (diceRoll === 0 ? 'WAITING_FOR_ROLL' : 'WAITING_FOR_MOVE'),
            consecutiveSixes: st.consecutiveSixes || 0,
            missedSixes: st.missedSixes || { RED: 0, BLUE: 0, YELLOW: 0, GREEN: 0 },
            forcedRolls: st.forcedRolls || {},
            lastChanceCardId: st.lastChanceCardId ?? null,
            pendingSelection: st.pendingSelection || null,
            activePlayers: Array.isArray(st.activePlayers) ? st.activePlayers : null,
            gameVariation: st.gameVariation || null,
            humanPlayers: Array.isArray(st.humanPlayers) ? st.humanPlayers : null,
            pieces
        };
    }

    applySnapshot(snap) {
        this.logic.importState(snap);
        this.activePlayers = [...this.logic.activePlayers];
        this.logicVariation = this.logic.gameVariation;
        if (Array.isArray(snap.humanPlayers) && snap.humanPlayers.length > 0) {
            this.humanPlayers = [...snap.humanPlayers];
        }
        if (snap.updatedAt) this.onlineBaseUpdatedAt = snap.updatedAt;
        this.pendingSelection = this.logic.pendingSelection;
    }

    commitSnapshot(action) {
        if (this.mode !== 'ONLINE' || !this.online) return;
        if (this.onlineRev < 0) this.onlineRev = 0;
        this.onlineRev++;
        const actionId = ++this.committedActionId;
        this.pendingActionId = actionId;
        const actionWithId = { ...action, actionId };
        const st = this.logic.exportState();
        const expectedUpdatedAt = this.onlineBaseUpdatedAt;
        const payload = {
            current_turn: st.turn,
            last_dice_roll: st.diceRoll,
            pieces: {
                RED: [...st.pieces.RED],
                BLUE: [...st.pieces.BLUE],
                YELLOW: [...st.pieces.YELLOW],
                GREEN: [...st.pieces.GREEN],
                _sync: {
                    rev: this.onlineRev,
                    actionId,
                    state: {
                        activePlayers: st.activePlayers,
                        gameVariation: st.gameVariation,
                        humanPlayers: Array.isArray(this.humanPlayers) ? [...this.humanPlayers] : [],
                        gameState: st.gameState,
                        consecutiveSixes: st.consecutiveSixes,
                        missedSixes: st.missedSixes,
                        forcedRolls: st.forcedRolls,
                        lastChanceCardId: st.lastChanceCardId,
                        pendingSelection: st.pendingSelection
                    },
                    action: actionWithId
                }
            }
        };
        this.online.pushState(payload, { expectedUpdatedAt }).then(result => {
            if (this.mode !== 'ONLINE' || !this.online) return;
            if (result && result.ok && result.row) {
                const snap = this.rowToSnapshot(result.row);
                if (snap.updatedAt) this.onlineBaseUpdatedAt = snap.updatedAt;
                if (snap.rev > this.onlineRev) this.onlineRev = snap.rev;
                if (this.pendingActionId === actionId) {
                    this.pendingActionId = null;
                    this.resumePendingFinalize();
                }
            } else if (result && result.conflict) {
                if (this.pendingActionId === actionId) this.pendingActionId = null;
                this.pendingFinalize = null;
                if (result.row) {
                    this.forceFullResync(this.rowToSnapshot(result.row));
                } else {
                    this.needsAuthoritativeResync = true;
                    this.online.syncWithServer().catch(() => {});
                }
            } else {
                console.error('[Online] pushState failed:', result && result.error);
                if (this.pendingActionId === actionId) {
                    this.pendingActionId = null;
                    this.pendingFinalize = null;
                    this.needsAuthoritativeResync = true;
                    this.showToast('Falha ao sincronizar. Restaurando estado do servidor...', 2200);
                    this.online.syncWithServer().catch(() => {});
                }
            }
        }).catch(err => {
            console.error('[Online] pushState rejection:', err);
        });
    }

    resumePendingFinalize() {
        if (this.mode === 'ONLINE' && this.pendingActionId != null) return;
        const cb = this.pendingFinalize;
        this.pendingFinalize = null;
        if (cb) cb();
    }

    /**
     * Runs a local continuation immediately in offline modes, or only after the
     * previous online write has been confirmed by the server. This prevents a
     * chained action (e.g. landing on a chance square) from building on an
     * unconfirmed revision.
     */
    runWhenSynced(fn) {
        if (this.mode === 'ONLINE' && this.pendingActionId != null) {
            this.pendingFinalize = fn;
            return;
        }
        fn();
    }

    pollServer() {
        if (!this.online || this.online.closed) return;
        if (this.pendingActionId == null && (this.isBusy || this.actionQueue.length > 0)) return;
        this.online.syncWithServer().catch(() => {});
    }

    onOnlineUpdate(row) {
        if (!row || !row.pieces) return;
        const snap = this.rowToSnapshot(row);

        if (!this.hasAppliedInitialState) {
            this.hasAppliedInitialState = true;
            this.onlineRev = snap.rev;
            this.applySnapshot(snap);
            this.killPieceTweens();
            this.updateAllPiecePositions(true);
            this.updateStatusText();
            this.refreshAfterAction(true);
            return;
        }

        if (this.needsAuthoritativeResync) {
            this.needsAuthoritativeResync = false;
            this.forceFullResync(snap);
            return;
        }

        if (this.pendingActionId != null) {
            if (snap.actionId != null && snap.actionId === this.pendingActionId) {
                // Own action confirmed by the server (realtime echo).
                if (snap.rev >= this.onlineRev) this.onlineRev = snap.rev;
                if (snap.updatedAt) this.onlineBaseUpdatedAt = snap.updatedAt;
                this.pendingActionId = null;
                this.resumePendingFinalize();
                return;
            }
            if (snap.rev < this.onlineRev) return;
            // Server revision caught up with (or passed) our optimistic one
            // without containing our action: someone else won the race.
            this.pendingActionId = null;
            this.pendingFinalize = null;
            this.forceFullResync(snap);
            return;
        }

        if (snap.rev <= this.onlineRev) return;

        if (snap.rev !== this.onlineRev + 1) {
            // We missed one or more states: resync silently to the latest snapshot.
            this.forceFullResync(snap);
            return;
        }

        this.onlineRev = snap.rev;
        if (snap.updatedAt) this.onlineBaseUpdatedAt = snap.updatedAt;
        const action = snap.action || { type: 'SYNC' };

        if (this.isBusy || this.actionQueue.length > 0) {
            this.actionQueue.push({ snap, action });
            return;
        }
        this.playRemoteAction(snap, action);
    }

    onOnlineConflict(row) {
        if (!row || !row.pieces) return;
        this.pendingActionId = null;
        this.pendingFinalize = null;
        this.needsAuthoritativeResync = false;
        this.forceFullResync(this.rowToSnapshot(row));
    }

    closeActiveCardModal() {
        const modal = this.cardModal;
        this.cardModal = null;
        if (!modal) return;
        try {
            this.tweens.killTweensOf(modal.cardCont);
            if (modal.overlay && modal.overlay.scene) modal.overlay.destroy();
            if (modal.cardCont && modal.cardCont.scene) modal.cardCont.destroy();
        } catch (e) {
            // ignore cleanup errors
        }
    }

    forceFullResync(snap) {
        this.actionEpoch++;
        this.actionQueue = [];
        this.pendingActionId = null;
        this.pendingFinalize = null;
        this.needsAuthoritativeResync = false;
        if (this.aiTimer) { this.aiTimer.remove(); this.aiTimer = null; }
        this.closeActiveCardModal();
        this.onlineRev = snap.rev;
        this.applySnapshot(snap);
        this.setBusy(false);
        this.stopTurnTimer();
        this.killPieceTweens();
        this.clearHighlights();
        this.updateAllPiecePositions(true);
        this.updateStatusText();
        this.refreshAfterAction(true);
    }

    killPieceTweens() {
        if (!this.pieceSprites) return;
        PLAYER_COLORS.forEach(color => {
            (this.pieceSprites[color] || []).forEach(sprite => {
                this.tweens.killTweensOf(sprite);
                sprite.setAlpha(1);
                sprite.setScale(this.pieceScale);
                sprite.setAngle(0);
            });
        });
    }

    playRemoteAction(snap, action) {
        const epoch = this.actionEpoch;
        const stale = () => epoch !== this.actionEpoch;
        this.applySnapshot(snap);
        this.stopTurnTimer();
        this.setBusy(true);
        this.clearHighlights();
        this.updateInteractionState();
        const done = () => { if (!stale()) this.finishBusy(); };
        const type = action && action.type;

        if (type === 'ROLL') {
            this.animateDice(action.value, action.color, () => {
                if (stale()) return;
                if (action.forfeit) {
                    const msg = action.forfeit === 'THREE_SIXES' ? 'Perdeu a vez (3 seis)!' : 'Sem jogadas!';
                    this.showToast(`${this.colorName(action.color)}: ${msg}`);
                    this.time.delayedCall(850, () => { if (!stale()) done(); });
                } else {
                    this.releaseAfterRoll(false);
                }
            });
        } else if (type === 'MOVE') {
            const afterMove = () => {
                if (stale()) return;
                if (action.captured && action.captured.length > 0) {
                    this.animateCaptures(action.captured, done);
                } else {
                    done();
                }
            };
            this.animatePath(action.color, action.pieceIndex, action.oldPos, action.newPos, afterMove);
        } else if (type === 'CARD') {
            this.playCardModal(action.card, () => {
                if (stale()) return;
                if (action.selection) {
                    if (this.logic.gameState === 'WAITING_FOR_SELECTION' && this.logic.pendingSelection) {
                        const p = this.logic.pendingSelection;
                        if (p.actorColor !== this.playerColor) {
                            this.showToast('Aguardando escolha de carta...', 1200);
                        }
                    }
                    done();
                } else {
                    const eff = action.effect || { oldPos: action.newPos, newPos: action.newPos, captured: [] };
                    const afterEff = () => {
                        if (stale()) return;
                        if (eff.captured && eff.captured.length > 0) {
                            this.animateCaptures(eff.captured, done);
                        } else {
                            done();
                        }
                    };
                    this.animatePath(action.color, action.pieceIndex, eff.oldPos, eff.newPos, afterEff);
                }
            });
        } else if (type === 'SELECT') {
            const eff = action.effect;
            if (!eff) {
                done();
                return;
            }
            const afterSel = () => {
                if (stale()) return;
                if (eff.captured && eff.captured.length > 0) {
                    this.animateCaptures(eff.captured, done);
                } else {
                    done();
                }
            };
            this.animatePath(action.targetColor, action.targetIndex, eff.oldPos, eff.newPos, afterSel);
        } else {
            done();
        }
    }

    finishBusy() {
        if (this.gameOver) {
            this.setBusy(false);
            return;
        }
        if (this.mode === 'ONLINE' && this.pendingActionId != null) {
            // Do not open the next turn locally until the server confirms our write.
            this.pendingFinalize = () => this.finishBusy();
            return;
        }
        if (this.actionQueue.length > 0) {
            const next = this.actionQueue.shift();
            this.playRemoteAction(next.snap, next.action);
            return;
        }
        this.setBusy(false);
        this.refreshAfterAction();
    }

    releaseAfterRoll() {
        if (this.mode === 'ONLINE' && this.pendingActionId != null) {
            this.pendingFinalize = () => this.releaseAfterRoll();
            return;
        }
        if (this.actionQueue.length > 0) {
            const next = this.actionQueue.shift();
            this.playRemoteAction(next.snap, next.action);
            return;
        }
        this.setBusy(false);
        this.updateStatusText();
        this.updateInteractionState();
        if (this.logic.gameState === 'WAITING_FOR_MOVE') {
            this.startTurnTimer();
            const effectiveTurn = this.logic.getEffectiveTurn();
            const isHumanTurn = this.mode === 'ONLINE'
                ? this.logic.turn === this.playerColor
                : !this.aiPlayers.includes(effectiveTurn);
            if (isHumanTurn) this.highlightPossibleMoves();
            else this.clearHighlights();
            this.checkAITurn();
        } else {
            this.refreshAfterAction(true);
        }
    }

    refreshAfterAction(initial = false) {
        if (this.gameOver) return;
        const winner = this.logic.checkWinner();
        if (winner) {
            this.handleVictory(winner);
            return;
        }

        const state = this.logic.gameState;
        if (state === 'WAITING_FOR_ROLL') this.resetDice();
        this.updateAllPiecePositions(false);
        this.updateStatusText();

        if (state === 'WAITING_FOR_CHANCE') {
            this.stopTurnTimer();
            this.updateInteractionState();
            return;
        }

        this.startTurnTimer();
        this.updateInteractionState();

        if (state === 'WAITING_FOR_ROLL') {
            this.clearHighlights();
            this.checkAITurn();
        } else if (state === 'WAITING_FOR_MOVE') {
            const effectiveTurn = this.logic.getEffectiveTurn();
            const isHumanTurn = this.mode === 'ONLINE'
                ? this.logic.turn === this.playerColor
                : !this.aiPlayers.includes(effectiveTurn);
            if (isHumanTurn) this.highlightPossibleMoves();
            else this.clearHighlights();
            this.checkAITurn();
        } else if (state === 'WAITING_FOR_SELECTION') {
            this.ensureSelectionUI();
            this.checkAITurn();
        }
    }

    ensureSelectionUI() {
        const p = this.logic.pendingSelection;
        if (!p) return;

        const canChooseHere = this.mode === 'ONLINE'
            ? p.actorColor === this.playerColor
            : !this.aiPlayers.includes(this.logic.turn);

        const targets = this.logic.getValidSelectionTargets(p.actorColor, p.effectId);
        if (targets.length === 0) {
            if (canChooseHere && !this.isBusy && this.isInitialized()) {
                const epoch = this.actionEpoch;
                this.time.delayedCall(150, () => {
                    if (epoch !== this.actionEpoch || this.gameOver) return;
                    if (this.logic.gameState === 'WAITING_FOR_SELECTION' && !this.isBusy) {
                        this.performSelectionNoTarget();
                    }
                });
            }
            return;
        }

        if (canChooseHere) {
            this.highlightSelectionTargets(p.effectId, p.actorColor);
            const msg = p.effectId === 'SELECT_MY_START_OR_6' ? 'Escolha um pino seu!' : 'Escolha um pino adversário!';
            this.showToast(msg, 1800);
        } else {
            this.clearHighlights();
        }
    }

    // ---------- Online connection helpers ----------

    cleanup() {
        this.actionEpoch++;
        this.closeActiveCardModal();
        if (this.turnTimer) { this.turnTimer.remove(); this.turnTimer = null; }
        if (this.syncTimer) { this.syncTimer.remove(); this.syncTimer = null; }
        if (this.aiTimer) { this.aiTimer.remove(); this.aiTimer = null; }
        this.actionQueue = [];
        this.pendingActionId = null;
        this.pendingFinalize = null;
        this.needsAuthoritativeResync = false;
        if (this.toastText) { this.toastText.destroy(); this.toastText = null; }
        if (this.online) {
            const o = this.online;
            this.online = null;
            o.leaveRoom(this.playerColor).catch(() => {});
        }
    }

    exitToMenu() {
        this.leaveOnline();
        this.scene.start('MenuScene');
    }

    leaveOnline() {
        if (this.online) {
            const o = this.online;
            o.leaveRoom(this.playerColor).catch(() => {});
        }
    }

    drawBoard() {
        const { CELL_SIZE } = BOARD_CONFIG;
        const boardPx = 15 * CELL_SIZE;
        const graphics = this.add.graphics().setDepth(0);
        graphics.setPosition(this.boardX, this.boardY);
        graphics.setScale(this.mainScale);

        // Soft layered drop shadow
        graphics.fillStyle(0x000000, 0.28);
        graphics.fillRoundedRect(-12, -2, boardPx + 24, boardPx + 30, 30);
        graphics.fillStyle(0x000000, 0.35);
        graphics.fillRoundedRect(-5, 6, boardPx + 10, boardPx + 10, 24);

        // Modern glass frame
        graphics.fillStyle(BOARD_THEME.frame, 0.96);
        graphics.fillRoundedRect(-6, -6, boardPx + 12, boardPx + 12, 24);
        graphics.lineStyle(2, BOARD_THEME.frameEdge, 0.35);
        graphics.strokeRoundedRect(-5, -5, boardPx + 10, boardPx + 10, 23);
        graphics.lineStyle(1, 0xffffff, 0.1);
        graphics.strokeRoundedRect(-1, -1, boardPx + 2, boardPx + 2, 20);

        // Inner board surface
        graphics.fillStyle(BOARD_THEME.surface, 0.98);
        graphics.fillRoundedRect(4, 4, boardPx - 8, boardPx - 8, 18);
        graphics.lineStyle(1, 0xffffff, 0.08);
        graphics.strokeRoundedRect(4, 4, boardPx - 8, boardPx - 8, 18);

        for (let x = 0; x < 15; x++) {
            for (let y = 0; y < 15; y++) {
                const isVerticalPath = (x >= 6 && x <= 8);
                const isHorizontalPath = (y >= 6 && y <= 8);
                if (!isVerticalPath && !isHorizontalPath) continue;
                if (x >= 6 && x <= 8 && y >= 6 && y <= 8) continue; // center

                let homeColor = null;
                if (x === 7 && y >= 9 && y <= 13) homeColor = 'RED';
                else if (y === 7 && x >= 1 && x <= 5) homeColor = 'BLUE';
                else if (x === 7 && y >= 1 && y <= 5) homeColor = 'YELLOW';
                else if (y === 7 && x >= 9 && x <= 13) homeColor = 'GREEN';

                let startColor = null;
                if (x === 6 && y === 13) startColor = 'RED';
                else if (x === 1 && y === 6) startColor = 'BLUE';
                else if (x === 8 && y === 1) startColor = 'YELLOW';
                else if (x === 13 && y === 8) startColor = 'GREEN';

                const isSafe = !startColor && (
                    (x === 8 && y === 12) || (x === 2 && y === 8) ||
                    (x === 6 && y === 2) || (x === 12 && y === 6)
                );

                const cx = x * CELL_SIZE + 2;
                const cy = y * CELL_SIZE + 2;
                const cw = CELL_SIZE - 4;
                const cxMid = cx + cw / 2;
                const cyMid = cy + cw / 2;

                // Tile shadow for depth
                graphics.fillStyle(0x000000, homeColor ? 0.3 : 0.16);
                graphics.fillRoundedRect(cx + 1, cy + 2.5, cw, cw, 9);

                if (homeColor) {
                    const theme = MODERN_COLORS[homeColor];
                    graphics.fillStyle(theme.base, 1);
                    graphics.fillRoundedRect(cx, cy, cw, cw, 9);
                    graphics.lineStyle(1.5, theme.light, 0.7);
                    graphics.strokeRoundedRect(cx + 1, cy + 1, cw - 2, cw - 2, 8);
                    graphics.fillStyle(0xffffff, 0.18);
                    graphics.fillRoundedRect(cx + 5, cy + 4, cw - 10, 5, 3);
                } else if (startColor) {
                    const theme = MODERN_COLORS[startColor];
                    graphics.fillStyle(theme.dark, 1);
                    graphics.fillRoundedRect(cx, cy, cw, cw, 9);
                    graphics.lineStyle(2, theme.light, 0.9);
                    graphics.strokeRoundedRect(cx + 1, cy + 1, cw - 2, cw - 2, 8);
                    this.drawStar(graphics, cxMid, cyMid, 5, 10, 4.2, -Math.PI / 2, 0xffffff, 0.95);
                } else if (isSafe) {
                    graphics.fillStyle(BOARD_THEME.safeTile, 1);
                    graphics.fillRoundedRect(cx, cy, cw, cw, 9);
                    graphics.lineStyle(1.5, BOARD_THEME.safeBorder, 0.9);
                    graphics.strokeRoundedRect(cx + 1, cy + 1, cw - 2, cw - 2, 8);
                    this.drawStar(graphics, cxMid, cyMid, 4, 8.5, 3.2, Math.PI / 4, 0x64748b, 0.85);
                } else {
                    graphics.fillStyle(BOARD_THEME.tile, 1);
                    graphics.fillRoundedRect(cx, cy, cw, cw, 9);
                    graphics.lineStyle(1, BOARD_THEME.tileBorder, 0.95);
                    graphics.strokeRoundedRect(cx + 1, cy + 1, cw - 2, cw - 2, 8);
                    graphics.fillStyle(0xffffff, 0.7);
                    graphics.fillRoundedRect(cx + 5, cy + 4, cw - 10, 4, 2);
                }

                // Entry arrows
                if (x === 7 && y === 14) this.drawArrow(graphics, cxMid, cyMid, 'UP', MODERN_COLORS.RED);
                else if (x === 0 && y === 7) this.drawArrow(graphics, cxMid, cyMid, 'RIGHT', MODERN_COLORS.BLUE);
                else if (x === 7 && y === 0) this.drawArrow(graphics, cxMid, cyMid, 'DOWN', MODERN_COLORS.YELLOW);
                else if (x === 14 && y === 7) this.drawArrow(graphics, cxMid, cyMid, 'LEFT', MODERN_COLORS.GREEN);
            }
        }

        this.drawBase(graphics, 0, 0, MODERN_COLORS.BLUE.base, 'BLUE');
        this.drawBase(graphics, 9 * CELL_SIZE, 0, MODERN_COLORS.YELLOW.base, 'YELLOW');
        this.drawBase(graphics, 0, 9 * CELL_SIZE, MODERN_COLORS.RED.base, 'RED');
        this.drawBase(graphics, 9 * CELL_SIZE, 9 * CELL_SIZE, MODERN_COLORS.GREEN.base, 'GREEN');

        if (this.gameVariation === 'TEAM') {
            const addTeamText = (bx, by, textStr, colorHex) => {
                const bS = 6 * CELL_SIZE;
                this.add.text(this.boardX + (bx + bS/2) * this.mainScale, this.boardY + (by + 25) * this.mainScale, textStr, {
                    fontSize: `${14 * this.mainScale}px`, fontFamily: 'Arial', fontStyle: 'bold', fill: colorHex, alpha: 0.7,
                    shadow: { offsetX: 0, offsetY: 1, color: '#000', blur: 4, stroke: true, fill: true }
                }).setOrigin(0.5).setDepth(1);
            };

            // Team 1: RED (bottom-left) and YELLOW (top-right)
            addTeamText(0, 9 * CELL_SIZE, 'TIME 1 - DUPLA DOURADA', '#ffbbbb'); // RED
            addTeamText(9 * CELL_SIZE, 0, 'TIME 1 - DUPLA DOURADA', '#ffffbb'); // YELLOW

            // Team 2: BLUE (top-left) and GREEN (bottom-right)
            addTeamText(0, 0, 'TIME 2 - DUPLA ÁGUA', '#bbbbff'); // BLUE
            addTeamText(9 * CELL_SIZE, 9 * CELL_SIZE, 'TIME 2 - DUPLA ÁGUA', '#bbffbb'); // GREEN
        }

        // Modern central finishing area
        this.drawCentralStarburst(graphics);
    }

    drawStar(graphics, cx, cy, points, outerRadius, innerRadius, rotation, color, alpha = 1) {
        graphics.fillStyle(color, alpha);
        const step = Math.PI / points;
        graphics.beginPath();
        for (let i = 0; i < points * 2; i++) {
            const radius = i % 2 === 0 ? outerRadius : innerRadius;
            const angle = rotation + i * step;
            const px = cx + Math.cos(angle) * radius;
            const py = cy + Math.sin(angle) * radius;
            if (i === 0) graphics.moveTo(px, py);
            else graphics.lineTo(px, py);
        }
        graphics.closePath();
        graphics.fillPath();
    }

    drawArrow(g, x, y, direction, theme) {
        g.fillStyle(theme.base, 1);
        g.lineStyle(1.5, 0xffffff, 0.95);
        const s = 9;
        const pts = [];
        if (direction === 'UP') pts.push({x:x,y:y-s},{x:x+s,y:y+s},{x:x,y:y+s/2},{x:x-s,y:y+s});
        else if (direction === 'DOWN') pts.push({x:x,y:y+s},{x:x+s,y:y-s},{x:x,y:y-s/2},{x:x-s,y:y-s});
        else if (direction === 'LEFT') pts.push({x:x-s,y:y},{x:x+s,y:y+s},{x:x+s/2,y:y},{x:x+s,y:y-s});
        else pts.push({x:x+s,y:y},{x:x-s,y:y+s},{x:x-s/2,y:y},{x:x-s,y:y-s});

        g.beginPath();
        g.moveTo(pts[0].x, pts[0].y);
        for(let i=1;i<pts.length;i++) g.lineTo(pts[i].x, pts[i].y);
        g.closePath();
        g.fillPath();
        g.strokePath();
    }

    drawCentralStarburst(graphics) {
        const { CELL_SIZE } = BOARD_CONFIG;
        const cx = 7.5 * CELL_SIZE;
        const cy = 7.5 * CELL_SIZE;
        const size = 3 * CELL_SIZE;
        const startX = 6 * CELL_SIZE;
        const startY = 6 * CELL_SIZE;

        // Dark rounded base for the finishing area
        graphics.fillStyle(BOARD_THEME.frame, 1);
        graphics.fillRoundedRect(startX + 1, startY + 1, size - 2, size - 2, 14);

        const drawShard = (theme, p1x, p1y, p2x, p2y) => {
            graphics.fillStyle(theme.dark, 0.95);
            graphics.fillTriangle(p1x, p1y, p2x, p2y, cx, cy);
            graphics.fillStyle(theme.base, 0.35);
            graphics.fillTriangle(p1x, p1y, p2x, p2y, cx, cy);
            graphics.lineStyle(2, theme.light, 0.8);
            graphics.strokeTriangle(p1x, p1y, p2x, p2y, cx, cy);
        };

        drawShard(MODERN_COLORS.BLUE, startX, startY, startX, startY + size);
        drawShard(MODERN_COLORS.YELLOW, startX, startY, startX + size, startY);
        drawShard(MODERN_COLORS.GREEN, startX + size, startY, startX + size, startY + size);
        drawShard(MODERN_COLORS.RED, startX, startY + size, startX + size, startY + size);

        graphics.lineStyle(2, 0xffffff, 0.14);
        graphics.strokeRoundedRect(startX + 1, startY + 1, size - 2, size - 2, 14);

        // Center medallion
        graphics.fillStyle(0x0b1220, 1);
        graphics.fillCircle(cx, cy, 22);
        graphics.lineStyle(2, 0xffffff, 0.55);
        graphics.strokeCircle(cx, cy, 22);
        this.drawStar(graphics, cx, cy, 4, 12, 4.5, -Math.PI / 2, 0xf8fafc, 0.95);
    }

    drawBase(graphics, x, y, color, colorName) {
        const theme = MODERN_COLORS[colorName];
        const isActive = this.activePlayers.includes(colorName);
        const baseAlpha = isActive ? 1 : 0.28;
        const size = 6 * BOARD_CONFIG.CELL_SIZE;
        const pad = 6;
        const baseCx = x + size / 2;
        const baseCy = y + size / 2;

        // Panel shadow and tinted glass body
        graphics.fillStyle(0x000000, 0.24 * baseAlpha);
        graphics.fillRoundedRect(x + pad + 2, y + pad + 4, size - pad * 2, size - pad * 2, 22);
        graphics.fillStyle(theme.dark, 0.55 * baseAlpha);
        graphics.fillRoundedRect(x + pad, y + pad, size - pad * 2, size - pad * 2, 22);
        graphics.fillStyle(theme.base, 0.16 * baseAlpha);
        graphics.fillRoundedRect(x + pad + 4, y + pad + 4, size - pad * 2 - 8, size - pad * 2 - 8, 18);

        // Clean framing
        graphics.lineStyle(2.5, theme.light, 0.62 * baseAlpha);
        graphics.strokeRoundedRect(x + pad, y + pad, size - pad * 2, size - pad * 2, 22);
        graphics.lineStyle(1, 0xffffff, 0.14 * baseAlpha);
        graphics.strokeRoundedRect(x + pad + 5, y + pad + 5, size - pad * 2 - 10, size - pad * 2 - 10, 18);

        const offset = BOARD_CONFIG.CELL_SIZE;
        const spots = [
            {cx: baseCx - offset, cy: baseCy - offset},
            {cx: baseCx + offset, cy: baseCy - offset},
            {cx: baseCx - offset, cy: baseCy + offset},
            {cx: baseCx + offset, cy: baseCy + offset}
        ];

        spots.forEach(spot => {
            // Recessed slot for each piece
            graphics.fillStyle(0x000000, 0.28 * baseAlpha);
            graphics.fillCircle(spot.cx, spot.cy + 2.5, 17);
            graphics.fillStyle(theme.dark, 0.92 * baseAlpha);
            graphics.fillCircle(spot.cx, spot.cy, 16);
            graphics.lineStyle(2, theme.light, 0.58 * baseAlpha);
            graphics.strokeCircle(spot.cx, spot.cy, 16);
            graphics.lineStyle(1, 0xffffff, 0.16 * baseAlpha);
            graphics.strokeCircle(spot.cx, spot.cy, 12);
        });
    }

    drawChanceSquares() {
        const CHANCE_SQUARES = [4, 11, 17, 24, 30, 37, 43, 50];
        CHANCE_SQUARES.forEach(g => {
            const pos = g + 1;
            const vis = this.getVisualPosition('RED', pos, 0);

            const badge = this.add.container(vis.x, vis.y).setDepth(4).setScale(this.mainScale);

            const bg = this.add.graphics();
            bg.fillStyle(0x000000, 0.28);
            bg.fillCircle(0, 2, 14);
            bg.fillStyle(0x0b1220, 0.95);
            bg.fillCircle(0, 0, 13);
            bg.lineStyle(2, 0xfacc15, 0.95);
            bg.strokeCircle(0, 0, 13);
            bg.lineStyle(1, 0xffffff, 0.25);
            bg.strokeCircle(0, 0, 9.5);

            const label = this.add.text(0, -0.5, '?', {
                fontSize: '17px',
                fontFamily: 'Arial Black',
                fill: '#fde047',
                stroke: '#000000',
                strokeThickness: 2
            }).setOrigin(0.5);

            badge.add([bg, label]);

            this.tweens.add({ targets: badge, y: vis.y - 4 * this.mainScale, duration: 1100, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
            this.tweens.add({ targets: badge, scaleX: this.mainScale * 1.05, scaleY: this.mainScale * 1.05, duration: 700, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
        });
    }

    createDiceUI() {
        const boardSize = 600 * this.mainScale;
        const vPad = 55 * this.mainScale; // Vertical padding (outside top/bottom)

        // Every player's die shares the same spot, centered below the board.
        // Only the die of the player whose turn it is is made visible.
        const diceCenterX = this.boardX + boardSize / 2;
        const diceCenterY = this.boardY + boardSize + vPad;
        this.dicePositions = {
            RED:    { x: diceCenterX, y: diceCenterY },
            BLUE:   { x: diceCenterX, y: diceCenterY },
            YELLOW: { x: diceCenterX, y: diceCenterY },
            GREEN:  { x: diceCenterX, y: diceCenterY }
        };

        this.diceUI = {};

        ['RED', 'BLUE', 'YELLOW', 'GREEN'].forEach(color => {
            const theme = MODERN_COLORS[color];
            const pos = this.dicePositions[color];
            const container = this.add.container(pos.x, pos.y).setDepth(20);
            container.setScale(this.mainScale);

            // Soft shadow under the die
            const shadow = this.add.ellipse(0, 27, 58, 16, 0x000000, 0.32);

            // Colored bloom behind the die
            const glow = this.add.graphics();
            glow.fillStyle(theme.glow, 0.28);
            glow.fillRoundedRect(-36, -36, 72, 72, 18);
            glow.lineStyle(4, theme.glow, 0.24);
            glow.strokeRoundedRect(-35, -35, 70, 70, 17);
            glow.setName('glow');
            glow.setVisible(false);

            // Modern 3D die body: dark bevel + light face + glossy layers
            const diceBg = this.add.graphics();
            diceBg.fillStyle(0x0b1220, 0.96);
            diceBg.fillRoundedRect(-32, -32, 64, 64, 16);
            diceBg.lineStyle(2, 0xffffff, 0.1);
            diceBg.strokeRoundedRect(-31, -31, 62, 62, 15);

            // Die face
            diceBg.fillStyle(0xf8fafc, 1);
            diceBg.fillRoundedRect(-27, -27, 54, 54, 12);
            // Bottom shade for volume
            diceBg.fillStyle(0xcbd5e1, 0.55);
            diceBg.fillRoundedRect(-27, 15, 54, 12, { tl: 0, tr: 0, bl: 12, br: 12 });
            // Inner line
            diceBg.lineStyle(1, 0xffffff, 0.9);
            diceBg.strokeRoundedRect(-25, -25, 50, 50, 10);
            // Top gloss
            diceBg.fillStyle(0xffffff, 0.8);
            diceBg.fillRoundedRect(-21, -23, 26, 6, 3);

            const diceText = this.add.text(0, -1, 'GIRAR', {
                fontSize: '11px',
                fontFamily: 'Arial Black',
                fill: '#334155'
            }).setOrigin(0.5);

            // Colored active rim
            const highlight = this.add.graphics();
            highlight.lineStyle(5, theme.base, 1);
            highlight.strokeRoundedRect(-31, -31, 62, 62, 15);
            highlight.lineStyle(1.5, theme.light, 0.9);
            highlight.strokeRoundedRect(-25, -25, 50, 50, 10);
            highlight.setVisible(false);
            highlight.setName('highlight');

            const face = this.add.graphics();

            container.add([shadow, glow, diceBg, highlight, diceText, face]);

            const hitArea = new Phaser.Geom.Rectangle(-32, -32, 64, 64);
            container.setInteractive(hitArea, Phaser.Geom.Rectangle.Contains, { useHandCursor: true });

            container.on('pointerdown', () => this.handleRoll(color));

            this.diceUI[color] = { container, diceText, face, highlight, shadow };
        });

        // Board Border Graphic
        this.boardBorder = this.add.graphics().setDepth(5);
        this.boardBorder.setPosition(this.boardX, this.boardY);

        // UI Container for Timer + Status
        this.statusContainer = this.add.container(0, 0).setDepth(100);

        this.statusTextLabel = this.add.text(0, 0, 'GIRAR', {
            fontSize: `${22 * this.mainScale}px`,
            fontFamily: 'Arial Black',
            fill: '#ffffff',
            stroke: '#000',
            strokeThickness: 3
        }).setOrigin(0.5);

        this.timerLabel = this.add.text(0, 0, '07', {
            fontSize: `${44 * this.mainScale}px`,
            fontFamily: 'Arial Black',
            fill: '#ffffff',
            stroke: '#000000',
            strokeThickness: 5
        }).setOrigin(0.5);

        this.statusContainer.add([this.statusTextLabel, this.timerLabel]);
        this.statusContainer.setVisible(false);
    }

    showOnlyDice(color) {
        if (!this.diceUI) return;
        PLAYER_COLORS.forEach(c => {
            const d = this.diceUI[c];
            if (d) d.container.setVisible(c === color);
        });
    }

    resetDice(resetFace = true) {
        PLAYER_COLORS.forEach(color => {
            const ui = this.diceUI[color];
            if (!ui) return;
            this.tweens.killTweensOf(ui.container);
            this.tweens.killTweensOf(ui.shadow);
            if (resetFace) {
                ui.diceText.setText('GIRAR').setVisible(true);
                ui.face.clear();
                ui.container.angle = 0;
                ui.container.y = this.dicePositions[color].y;
                ui.container.setScale(this.mainScale);
                ui.shadow.setScale(1);
                ui.shadow.setAlpha(0.3);
            }
            ui.highlight.setVisible(false);
            this.tweens.killTweensOf(ui.highlight);
        });
    }

    drawDiceFace(value, color = null) {
        const turnColor = color || this.logic.turn;
        const ui = this.diceUI[turnColor];
        
        ui.face.clear();
        ui.diceText.setVisible(value === 0);
        
        if (value === 0) return;

        const positions = [];

        if (value === 1 || value === 3 || value === 5) positions.push({x:0, y:0});
        if (value > 1) { positions.push({x:-14, y:-14}); positions.push({x:14, y:14}); }
        if (value > 3) { positions.push({x:14, y:-14}); positions.push({x:-14, y:14}); }
        if (value === 6) { positions.push({x:-14, y:0}); positions.push({x:14, y:0}); }

        positions.forEach(p => {
            // Soft pip shadow
            ui.face.fillStyle(0x000000, 0.14);
            ui.face.fillCircle(p.x + 0.8, p.y + 1.2, 6.8);
            // Main pip
            ui.face.fillStyle(0x0f172a, 1);
            ui.face.fillCircle(p.x, p.y, 6.5);
            // Glossy highlight
            ui.face.fillStyle(0xffffff, 0.22);
            ui.face.fillCircle(p.x - 2, p.y - 2.2, 2);
        });
    }

    handleRoll(clickedColor = null) {
        // Do not allow the roll if another action is still awaiting server confirmation.
        if (this.isBusy || this.gameOver || !this.isInitialized()) return;
        if (this.mode === 'ONLINE' && this.pendingActionId != null) return;
        if (this.logic.gameState !== 'WAITING_FOR_ROLL') return;
        const turnColor = this.logic.getEffectiveTurn();
        if (clickedColor && clickedColor !== turnColor) return;

        if (this.aiPlayers.includes(turnColor)) {
            if (this.mode !== 'ONLINE' || !this.isMaster()) return;
        }
        if (this.mode === 'ONLINE' && turnColor !== this.playerColor) return;

        this.performRoll();
    }

    performRoll() {
        if (this.isBusy || this.gameOver || !this.isInitialized()) return;
        if (this.mode === 'ONLINE' && this.pendingActionId != null) return;
        if (this.logic.gameState !== 'WAITING_FOR_ROLL') return;

        const epoch = this.actionEpoch;
        this.stopTurnTimer();
        this.setBusy(true);
        this.clearHighlights();
        this.updateInteractionState();

        const rollColor = this.logic.getEffectiveTurn();
        const value = this.logic.rollDice();
        if (value === null) {
            this.setBusy(false);
            return;
        }

        const isThreeSixes = this.logic.consecutiveSixes >= 3;
        const noMoves = !isThreeSixes && !this.logic.canAnyPieceMove();
        const forfeit = isThreeSixes ? 'THREE_SIXES' : (noMoves ? 'NO_MOVES' : null);

        const action = { type: 'ROLL', color: rollColor, value, forfeit };
        if (forfeit) {
            this.logic.passTurn();
            action.nextTurn = this.logic.turn;
        }
        this.commitSnapshot(action);

        this.updateStatusText();
        this.animateDice(value, rollColor, () => {
            if (epoch !== this.actionEpoch) return;
            if (forfeit) {
                const msg = forfeit === 'THREE_SIXES' ? 'Perdeu a vez (3 seis)!' : 'Sem jogadas!';
                this.showToast(`${this.colorName(rollColor)}: ${msg}`, 1100);
                this.time.delayedCall(900, () => {
                    if (epoch !== this.actionEpoch) return;
                    if (this.actionQueue.length > 0) {
                        this.releaseAfterRoll();
                    } else {
                        this.resetDice();
                        this.finishBusy();
                    }
                });
            } else {
                this.releaseAfterRoll();
            }
        });
    }

    animateDice(value, color = null, onComplete = null) {
        const epoch = this.actionEpoch;
        const rollColor = color || this.logic.turn;
        const ui = this.diceUI[rollColor];
        if (!ui) {
            if (onComplete) onComplete();
            return;
        }

        // Keep the shared die area showing only the player who is rolling.
        this.showOnlyDice(rollColor);
        ui.container.setVisible(true);

        this.tweens.killTweensOf(ui.container);
        this.tweens.killTweensOf(ui.shadow);

        const baseX = this.dicePositions[rollColor].x;
        const baseY = this.dicePositions[rollColor].y;
        const baseScale = this.mainScale;

        ui.container.setPosition(baseX, baseY);
        ui.container.angle = 0;
        ui.container.setScale(baseScale);
        ui.container.setAlpha(1);
        ui.shadow.setScale(1).setAlpha(0.32);
        ui.diceText.setVisible(false);
        ui.face.clear();

        // One frame-by-frame tween drives rotation, lift, squash, shadow and
        // face changes together, so the roll stays fluid instead of stepping.
        const rollDuration = 560;
        let rollVal = 1;
        let lastFaceChange = 0;
        ui.container.rollProgress = 0;

        this.tweens.add({
            targets: ui.container,
            rollProgress: 1,
            duration: rollDuration,
            ease: 'Cubic.easeOut',
            onStart: () => {
                lastFaceChange = this.time.now;
            },
            onUpdate: (tween, target) => {
                if (epoch !== this.actionEpoch) return;
                const t = Phaser.Math.Clamp(target.rollProgress, 0, 1);
                const lift = Math.sin(t * Math.PI);

                target.angle = t * 720;
                target.x = baseX + Math.sin(t * Math.PI * 4) * (1 - t) * 4 * baseScale;
                target.y = baseY - lift * 18 * baseScale;
                target.setScale(baseScale * (1 + lift * 0.12));

                ui.shadow.setScale(0.62 + 0.38 * (1 - lift));
                ui.shadow.setAlpha(0.12 + 0.20 * (1 - lift));

                const now = this.time.now;
                if (now - lastFaceChange >= 50) {
                    lastFaceChange = now;
                    rollVal = (rollVal % 6) + 1;
                    this.drawDiceFace(rollVal, rollColor);
                }
            },
            onComplete: () => {
                if (epoch !== this.actionEpoch) return;
                ui.container.setPosition(baseX, baseY);
                ui.container.angle = 0;
                ui.container.setScale(baseScale);
                ui.shadow.setScale(1).setAlpha(0.32);
                this.drawDiceFace(value, rollColor);

                // Soft landing bounce after the throw.
                this.tweens.add({
                    targets: ui.container,
                    y: baseY + 3 * baseScale,
                    duration: 90,
                    yoyo: true,
                    ease: 'Sine.easeInOut',
                    onComplete: () => {
                        if (epoch !== this.actionEpoch) return;
                        ui.container.y = baseY;
                    }
                });

                if (onComplete) onComplete();
            }
        });
    }

    getVisualPosition(color, pos, index) {
        const { CELL_SIZE } = BOARD_CONFIG;
        const coords = getCoordinates(color, pos, index);
        return {
            x: this.boardX + (coords.x * CELL_SIZE + CELL_SIZE / 2) * this.mainScale,
            y: this.boardY + (coords.y * CELL_SIZE + CELL_SIZE / 2) * this.mainScale,
            gridX: coords.x,
            gridY: coords.y
        };
    }

    createPieces() {
        this.pieceSprites = {};
        ['RED', 'BLUE', 'YELLOW', 'GREEN'].forEach(color => {
            const theme = MODERN_COLORS[color];
            const isActive = this.activePlayers.includes(color);
            this.pieceSprites[color] = this.logic.pieces[color].map((pos, i) => {
                const vis = this.getVisualPosition(color, pos, i);
                const container = this.add.container(vis.x, vis.y);
                container.setScale(this.pieceScale);
                container.setVisible(isActive); // Only show pieces for active players

                // Selection / movable glow (hidden until highlighted)
                const glow = this.add.circle(0, -2, 21, 0xffffff, 0);
                glow.setStrokeStyle(3.5, 0xffffff, 0.95);
                glow.setName('glow');
                glow.setAlpha(0);

                // Soft layered shadow for depth
                const shadow = this.add.ellipse(0, 12, 28, 12, 0x000000, 0.2);
                const shadowCore = this.add.ellipse(0, 9, 19, 8, 0x000000, 0.28);

                // Modern glossy pawn
                const body = this.add.graphics();

                // 2px black silhouette outline behind the whole pawn. Each part
                // below is drawn 2px smaller per side so only the black border
                // remains visible around the outer edge.
                body.fillStyle(0x000000, 1);
                body.fillEllipse(0, 7, 27, 15);
                body.beginPath();
                body.moveTo(-10.8, 7.5);
                body.lineTo(-5.4, -11.2);
                body.lineTo(5.4, -11.2);
                body.lineTo(10.8, 7.5);
                body.closePath();
                body.fillPath();
                body.fillCircle(0, -13.5, 10.8);

                // Base (dark rim + colored top + gloss)
                body.fillStyle(theme.dark, 1);
                body.fillEllipse(0, 7, 23, 11);
                body.fillStyle(theme.base, 1);
                body.fillEllipse(0, 5.5, 21, 9.5);
                body.fillStyle(theme.light, 0.6);
                body.fillEllipse(-1.5, 3.5, 14, 4.5);

                // Torso (dark outer edge)
                body.fillStyle(theme.dark, 1);
                body.beginPath();
                body.moveTo(-9, 5.5);
                body.lineTo(-4.5, -9.5);
                body.lineTo(4.5, -9.5);
                body.lineTo(9, 5.5);
                body.closePath();
                body.fillPath();

                // Torso (main color)
                body.fillStyle(theme.base, 1);
                body.beginPath();
                body.moveTo(-7.6, 4.6);
                body.lineTo(-3.8, -9);
                body.lineTo(3.8, -9);
                body.lineTo(7.6, 4.6);
                body.closePath();
                body.fillPath();

                // Left light reflection
                body.fillStyle(theme.light, 0.55);
                body.beginPath();
                body.moveTo(-5.8, 3.8);
                body.lineTo(-2.9, -8);
                body.lineTo(-0.9, -8);
                body.lineTo(-2.9, 3.8);
                body.closePath();
                body.fillPath();

                // Collar ring
                body.fillStyle(theme.dark, 0.95);
                body.fillEllipse(0, -9.5, 10.5, 4.2);
                body.fillStyle(theme.light, 0.85);
                body.fillEllipse(0, -10, 8.5, 2.6);

                // Head (dark rim + colored sphere + glossy highlights)
                body.fillStyle(theme.dark, 1);
                body.fillCircle(0, -13.6, 8.8);
                body.fillStyle(theme.base, 1);
                body.fillCircle(0, -13.8, 7.8);
                body.fillStyle(theme.light, 0.75);
                body.fillCircle(-2.6, -16.1, 3.0);
                body.fillStyle(0xffffff, 0.7);
                body.fillCircle(-3.4, -17, 1.5);

                // Stack/overlap badge
                const badgeBg = this.add.circle(11, -19, 9.5, 0x0b1220, 0.95).setName('badgeBg').setVisible(false);
                badgeBg.setStrokeStyle(1.5, 0xffffff, 0.85);
                const badgeTx = this.add.text(11, -19, '2', {
                    fontSize: '11px',
                    fontFamily: 'Arial Black',
                    fill: '#ffffff'
                }).setOrigin(0.5).setName('badgeTx').setVisible(false);

                container.add([glow, shadow, shadowCore, body, badgeBg, badgeTx]);
                container.setDepth(10);
                container.setInteractive(new Phaser.Geom.Circle(0, -3, 16), Phaser.Geom.Circle.Contains);
                container.on('pointerdown', () => this.handlePieceClick(color, i));

                return container;
            });
        });
    }

    highlightPossibleMoves() {
        const effectiveTurn = this.logic.getEffectiveTurn();
        if (!this.isInitialized() || this.aiPlayers.includes(effectiveTurn)) return;
        this.logic.pieces[effectiveTurn].forEach((pos, i) => {
            if (this.logic.canMovePiece(i, effectiveTurn)) {
                const container = this.pieceSprites[effectiveTurn][i];
                const glow = container.getByName('glow');
                if (glow) {
                    this.tweens.killTweensOf(glow);
                    glow.setAlpha(1).setScale(1);
                    this.tweens.add({
                        targets: glow,
                        scale: 1.25,
                        alpha: 0.3,
                        duration: 520,
                        yoyo: true,
                        repeat: -1,
                        ease: 'Sine.easeInOut'
                    });
                }
            }
        });
    }

    clearHighlights() {
        if (!this.pieceSprites) return;
        PLAYER_COLORS.forEach(color => {
            (this.pieceSprites[color] || []).forEach(container => {
                const glow = container.getByName('glow');
                if (glow) {
                    this.tweens.killTweensOf(glow);
                    glow.setAlpha(0);
                    glow.setScale(1);
                }
            });
        });
    }

    handlePieceClick(color, index) {
        if (this.isBusy || this.gameOver || !this.isInitialized()) return;
        if (this.mode === 'ONLINE' && this.pendingActionId != null) return;

        if (this.logic.gameState === 'WAITING_FOR_SELECTION') {
            const p = this.logic.pendingSelection;
            if (!p) return;
            if (this.mode === 'ONLINE' && p.actorColor !== this.playerColor) return;
            if (this.mode !== 'ONLINE' && this.aiPlayers.includes(this.logic.turn)) return;
            if (!this.logic.isValidSelectionTarget(p.actorColor, p.effectId, color, index)) {
                this.showToast('Escolha inválida para esta carta!', 800);
                return;
            }
            this.performSelection(p.actorColor, color, index);
            return;
        }

        if (this.logic.gameState !== 'WAITING_FOR_MOVE') return;
        const effectiveTurn = this.logic.getEffectiveTurn();
        if (color !== effectiveTurn) return;

        if (this.mode === 'ONLINE') {
            if (this.logic.turn !== this.playerColor) return;
        } else if (this.aiPlayers.includes(this.logic.turn)) {
            return;
        }
        if (!this.logic.canMovePiece(index, effectiveTurn)) return;
        this.performMove(color, index);
    }

    performMove(color, index) {
        if (this.isBusy || this.gameOver || !this.isInitialized()) return;
        if (this.mode === 'ONLINE' && this.pendingActionId != null) return;
        if (this.mode === 'ONLINE' && color !== this.logic.getEffectiveTurn()) return;
        const epoch = this.actionEpoch;
        this.stopTurnTimer();
        this.setBusy(true);
        this.clearHighlights();
        this.updateInteractionState();

        const oldPos = this.logic.pieces[color][index];
        const result = this.logic.movePiece(index, color);
        if (!result || !result.success) {
            this.setBusy(false);
            return;
        }

        const { newPos, captured, isChance, extraTurn } = result;
        const action = {
            type: 'MOVE',
            color,
            pieceIndex: index,
            oldPos,
            newPos,
            captured: captured.map(c => ({ ...c })),
            diceValue: this.logic.diceRoll,
            isChance
        };

        if (isChance) {
            this.logic.diceRoll = 0;
            this.logic.gameState = 'WAITING_FOR_CHANCE';
            this.logic.pendingSelection = null;
            action.extraTurnFromRoll = !!extraTurn;
        } else {
            if (extraTurn) this.logic.keepTurn();
            else this.logic.passTurn();
            action.extraTurn = !!extraTurn;
            action.nextTurn = this.logic.turn;
        }

        this.commitSnapshot(action);
        this.updateStatusText();

        this.animatePath(color, index, oldPos, newPos, () => {
            if (epoch !== this.actionEpoch) return;
            const afterCaptures = () => {
                if (epoch !== this.actionEpoch) return;
                this.runWhenSynced(() => {
                    if (epoch !== this.actionEpoch) return;
                    if (isChance) this.drawAndApplyCard(color, index, newPos, extraTurn);
                    else this.finishBusy();
                });
            };
            if (captured.length > 0) this.animateCaptures(captured, afterCaptures);
            else afterCaptures();
        });
    }

    drawAndApplyCard(color, pieceIndex, currentPos, extraFromRoll) {
        const epoch = this.actionEpoch;
        const card = this.logic.drawChanceCard();
        const isSelection = card.type === 'selection';

        if (isSelection) {
            this.logic.diceRoll = 0;
            this.logic.gameState = 'WAITING_FOR_SELECTION';
            this.logic.pendingSelection = {
                effectId: card.id,
                card: { ...card },
                actorColor: color,
                actorIndex: pieceIndex,
                extraTurnFromRoll: !!extraFromRoll
            };
            this.commitSnapshot({ type: 'CARD', color, pieceIndex, card, selection: true });
            this.updateStatusText();
            this.playCardModal(card, () => {
                if (epoch !== this.actionEpoch) return;
                this.runWhenSynced(() => {
                    if (epoch !== this.actionEpoch) return;
                    const targets = this.logic.getValidSelectionTargets(color, card.id);
                    if (targets.length === 0) {
                        this.performSelectionNoTarget();
                        return;
                    }
                    this.finishBusy();
                });
            });
            return;
        }

        const effect = this.logic.applyChanceEffect(color, pieceIndex, card.id);
        if (!effect) {
            if (extraFromRoll) this.logic.keepTurn();
            else this.logic.passTurn();
            this.logic.diceRoll = 0;
            this.commitSnapshot({
                type: 'CARD', color, pieceIndex, card, selection: false,
                effect: { oldPos: currentPos, newPos: currentPos, captured: [], extraRoll: false }
            });
            this.playCardModal(card, () => {
                if (epoch !== this.actionEpoch) return;
                this.finishBusy();
            });
            return;
        }

        const finalExtra = !!(effect.extraTurn || extraFromRoll);
        if (finalExtra) this.logic.keepTurn();
        else this.logic.passTurn();
        this.logic.diceRoll = 0;
        this.logic.pendingSelection = null;
        this.logic.gameState = 'WAITING_FOR_ROLL';

        const action = {
            type: 'CARD', color, pieceIndex, card, selection: false,
            effect: {
                oldPos: effect.oldPos,
                newPos: effect.newPos,
                captured: effect.captured.map(c => ({ ...c })),
                extraTurn: finalExtra,
                extraRoll: !!effect.extraRoll
            },
            nextTurn: this.logic.turn
        };
        this.commitSnapshot(action);

        this.playCardModal(card, () => {
            if (epoch !== this.actionEpoch) return;
            const after = () => {
                if (epoch !== this.actionEpoch) return;
                if (effect.captured && effect.captured.length > 0) {
                    this.animateCaptures(effect.captured, () => {
                        if (epoch === this.actionEpoch) this.finishBusy();
                    });
                } else {
                    this.finishBusy();
                }
            };
            if (effect.oldPos !== effect.newPos) {
                this.animatePath(color, pieceIndex, effect.oldPos, effect.newPos, after);
            } else {
                after();
            }
        });
    }

    playCardModal(cardData, onClosed) {
        const epoch = this.actionEpoch;
        const cx = this.designCX;
        const cy = this.designCY;
        const scale = 1;

        const themeMap = {
            good: 0x22c55e,
            bad: 0xef4444,
            extreme: 0x991b1b,
            choice: 0xfacc15
        };
        const themeColor = themeMap[cardData.theme] || 0x2196F3;

        this.closeActiveCardModal();
        const overlay = this.add.rectangle(cx, cy, 4000, 4000, 0x000000, 0.72).setDepth(1990).setInteractive();
        const cardCont = this.add.container(cx, cy).setDepth(2000).setScale(0);
        cardCont.setScale(0);
        const modal = { overlay, cardCont };
        this.cardModal = modal;

        const cardBg = this.add.graphics();
        cardBg.fillStyle(0x000000, 0.45);
        cardBg.fillRoundedRect(-146, -194, 300, 400, 22);
        cardBg.fillStyle(0x14142a, 0.98);
        cardBg.fillRoundedRect(-150, -200, 300, 400, 20);
        cardBg.lineStyle(4, themeColor, 0.95);
        cardBg.strokeRoundedRect(-150, -200, 300, 400, 20);
        cardBg.fillStyle(themeColor, 0.22);
        cardBg.fillRoundedRect(-150, -200, 300, 82, { tl: 20, tr: 20, bl: 0, br: 0 });

        const rarityLabel = cardData.theme === 'good' ? 'SORTE'
            : cardData.theme === 'bad' ? 'AZAR'
            : cardData.theme === 'extreme' ? 'AZAR EXTREMO' : 'ESCOLHA';
        const rarity = this.add.text(0, -180, rarityLabel, {
            fontSize: '13px', fontFamily: 'Arial Black', fill: '#ffffff', alpha: 0.85
        }).setOrigin(0.5);

        const title = this.add.text(0, -148, cardData.label, {
            fontSize: '22px', fontFamily: 'Arial Black', fill: '#ffffff', stroke: '#000', strokeThickness: 4
        }).setOrigin(0.5);

        const iconText = this.add.text(0, -45, cardData.icon || '🎲', { fontSize: '74px' }).setOrigin(0.5);

        const desc = this.add.text(0, 62, cardData.desc, {
            fontSize: '19px', fontFamily: 'Arial', fill: '#ffffff', align: 'center',
            fontStyle: 'bold', wordWrap: { width: 246 }
        }).setOrigin(0.5);

        const tapMsg = this.add.text(0, 162, cardData.type === 'selection' ? 'ESCOLHA UM ALVO...' : 'APLICANDO...', {
            fontSize: '13px', fontFamily: 'Arial Black', fill: '#ffffff', alpha: 0.8
        }).setOrigin(0.5);

        cardCont.add([cardBg, rarity, title, iconText, desc, tapMsg]);
        cardCont.setScale(0);

        this.tweens.add({
            targets: cardCont,
            scale: scale,
            duration: 320,
            ease: 'Back.easeOut'
        });
        this.tweens.add({
            targets: [title, iconText, desc],
            y: '-=6',
            duration: 900,
            yoyo: true,
            repeat: -1,
            ease: 'Sine.easeInOut'
        });

        this.time.delayedCall(1650, () => {
            if (epoch !== this.actionEpoch || this.cardModal !== modal || !cardCont.scene) return;
            overlay.disableInteractive();
            this.tweens.add({
                targets: cardCont,
                scale: 0,
                alpha: 0,
                duration: 220,
                ease: 'Back.easeIn',
                onComplete: () => {
                    if (this.cardModal === modal) this.cardModal = null;
                    if (overlay && overlay.scene) overlay.destroy();
                    if (cardCont && cardCont.scene) cardCont.destroy();
                    if (epoch !== this.actionEpoch) return;
                    if (onClosed) onClosed();
                }
            });
        });
    }

    performSelection(actorColor, targetColor, targetIndex) {
        if (!this.isInitialized()) return;
        if (this.mode === 'ONLINE' && this.pendingActionId != null) return;
        const p = this.logic.pendingSelection;
        if (!p || p.actorColor !== actorColor) return;
        if (this.mode === 'ONLINE' && actorColor !== this.playerColor
            && !(this.aiPlayers.includes(actorColor) && this.isMaster())) return;
        if (this.mode !== 'ONLINE' && this.aiPlayers.includes(actorColor)
            && actorColor !== this.logic.turn) return;
        if (!this.logic.isValidSelectionTarget(actorColor, p.effectId, targetColor, targetIndex)) return;

        const epoch = this.actionEpoch;
        this.stopTurnTimer();
        this.setBusy(true);
        this.clearHighlights();
        this.updateInteractionState();

        const extraFromRoll = !!p.extraTurnFromRoll;
        const card = p.card;
        const effectId = p.effectId;

        const effect = this.logic.applySelectionEffect(targetColor, targetIndex, effectId);
        if (!effect) {
            this.setBusy(false);
            return;
        }

        const finalExtra = !!(effect.extraTurn || extraFromRoll);
        if (finalExtra) this.logic.keepTurn();
        else this.logic.passTurn();
        this.logic.pendingSelection = null;
        this.logic.diceRoll = 0;
        this.logic.gameState = 'WAITING_FOR_ROLL';

        this.commitSnapshot({
            type: 'SELECT',
            actorColor,
            effectId,
            card,
            targetColor,
            targetIndex,
            effect: {
                oldPos: effect.oldPos,
                newPos: effect.newPos,
                captured: effect.captured.map(c => ({ ...c })),
                extraTurn: finalExtra
            },
            nextTurn: this.logic.turn
        });
        this.updateStatusText();

        const after = () => {
            if (epoch !== this.actionEpoch) return;
            if (effect.captured && effect.captured.length > 0) {
                this.animateCaptures(effect.captured, () => {
                    if (epoch === this.actionEpoch) this.finishBusy();
                });
            } else {
                this.finishBusy();
            }
        };
        if (effect.oldPos !== effect.newPos) {
            this.animatePath(targetColor, targetIndex, effect.oldPos, effect.newPos, after);
        } else {
            after();
        }
    }

    performSelectionNoTarget() {
        if (!this.isInitialized()) return;
        if (this.mode === 'ONLINE' && this.pendingActionId != null) return;
        const p = this.logic.pendingSelection;
        if (!p) return;
        if (this.mode === 'ONLINE' && p.actorColor !== this.playerColor
            && !(this.aiPlayers.includes(p.actorColor) && this.isMaster())) return;
        const epoch = this.actionEpoch;
        this.stopTurnTimer();
        this.setBusy(true);
        this.clearHighlights();
        this.updateInteractionState();

        const extra = !!p.extraTurnFromRoll;
        if (extra) this.logic.keepTurn();
        else this.logic.passTurn();
        this.logic.pendingSelection = null;
        this.logic.diceRoll = 0;
        this.logic.gameState = 'WAITING_FOR_ROLL';

        this.commitSnapshot({
            type: 'SELECT',
            actorColor: p.actorColor,
            effectId: p.effectId,
            card: p.card,
            targetColor: null,
            targetIndex: -1,
            effect: null,
            nextTurn: this.logic.turn
        });
        this.showToast('Nenhum alvo válido para esta carta!', 1100);
        this.time.delayedCall(250, () => {
            if (epoch === this.actionEpoch) this.finishBusy();
        });
    }

    animateCaptures(captured, onComplete) {
        if (!captured || captured.length === 0) {
            if (onComplete) onComplete();
            return;
        }
        this.cameras.main.shake(120, 0.006);
        let done = 0;
        captured.forEach(cap => {
            const sprite = this.pieceSprites[cap.color] ? this.pieceSprites[cap.color][cap.index] : null;
            const finishOne = () => {
                done++;
                if (done === captured.length && onComplete) onComplete();
            };
            if (!sprite) {
                finishOne();
                return;
            }
            const basePos = this.getVisualPosition(cap.color, 0, cap.index);
            const startX = sprite.x;
            const startY = sprite.y;
            const midX = (startX + basePos.x) / 2;
            const midY = Math.min(startY, basePos.y) - 70 * this.mainScale;

            this.tweens.killTweensOf(sprite);
            this.children.bringToTop(sprite);
            sprite.setAlpha(1);
            sprite.angle = 0;
            sprite.capturedProgress = 0;

            // Smooth arc throw with a graceful spin back to the base.
            this.tweens.add({
                targets: sprite,
                capturedProgress: 1,
                duration: Math.round(460 * PIECE_MOVE_SLOWDOWN),
                ease: 'Cubic.easeInOut',
                onUpdate: (tween, target) => {
                    const t = Phaser.Math.Clamp(target.capturedProgress, 0, 1);
                    const inv = 1 - t;
                    target.x = inv * inv * startX + 2 * inv * t * midX + t * t * basePos.x;
                    target.y = inv * inv * startY + 2 * inv * t * midY + t * t * basePos.y;
                    const lift = Math.sin(t * Math.PI);
                    target.setScale(this.pieceScale * (1 + lift * 0.18));
                    target.angle = t * 360;
                    target.setAlpha(1 - 0.2 * t);
                },
                onComplete: () => {
                    if (!sprite.scene) {
                        finishOne();
                        return;
                    }
                    sprite.setPosition(basePos.x, basePos.y);
                    sprite.setScale(this.pieceScale);
                    sprite.setAngle(0);
                    sprite.setAlpha(1);
                    finishOne();
                }
            });
        });
    }

    handleVictory(winner) {
        if (this.gameOver) return;
        this.gameOver = true;
        this.setBusy(false);
        this.stopTurnTimer();
        this.clearHighlights();
        if (this.aiTimer) { this.aiTimer.remove(); this.aiTimer = null; }
        const boardSize = 600 * this.mainScale;
        const cx = this.boardX + boardSize / 2;
        const cy = this.boardY + boardSize / 2;
        const colorNameMap = { RED: 'VERMELHO', BLUE: 'AZUL', YELLOW: 'AMARELO', GREEN: 'VERDE' };
        
        // Handle Team Mode Strings and Colors
        let winColorHex, winnerText, subWinnerText;
        if (winner === 'RED_TEAM') {
            winColorHex = this.getColorHex('RED');
            winnerText = 'VITÓRIA!';
            subWinnerText = 'EQUIPE VERMELHA E AMARELA';
        } else if (winner === 'BLUE_TEAM') {
            winColorHex = this.getColorHex('BLUE');
            winnerText = 'VITÓRIA!';
            subWinnerText = 'EQUIPE AZUL E VERDE';
        } else {
            winColorHex = this.getColorHex(winner);
            winnerText = 'VITÓRIA!';
            subWinnerText = `JOGADOR ${colorNameMap[winner]}`;
        }
        
        // 1. Create a Mask to prevent anything from going outside the board
        const maskShape = this.make.graphics();
        maskShape.fillStyle(0xffffff);
        maskShape.fillRect(this.boardX, this.boardY, boardSize, boardSize);
        const boardMask = maskShape.createGeometryMask();

        // 2. Victory Container (All victory elements will be here)
        const vicContainer = this.add.container(0, 0).setDepth(1000);
        vicContainer.setMask(boardMask);

        // 3. Dark Overlay
        const overlay = this.add.graphics();
        overlay.fillStyle(0x000000, 0.7); // Darken the board
        overlay.fillRect(this.boardX, this.boardY, boardSize, boardSize);
        overlay.setAlpha(0);
        vicContainer.add(overlay);

        // 4. Generate Starburst (Spinning Sun Rays) for the winner
        if (!this.textures.exists('starburst')) {
            const rayGraphics = this.add.graphics();
            rayGraphics.fillStyle(0xffffff, 1);
            for (let i = 0; i < 12; i++) {
                rayGraphics.slice(250, 250, 250, Phaser.Math.DegToRad(i * 30), Phaser.Math.DegToRad(i * 30 + 15), false);
                rayGraphics.fillPath();
            }
            rayGraphics.generateTexture('starburst', 500, 500);
            rayGraphics.destroy();
        }
        
        const rays = this.add.sprite(cx, cy, 'starburst');
        rays.setScale(this.mainScale * 2);
        rays.setTint(winColorHex);
        rays.setAlpha(0);
        rays.setBlendMode(Phaser.BlendModes.ADD); // Glow effect
        vicContainer.add(rays);

        // 5. Main Title Text (Bouncing)
        const titleText = this.add.text(cx, cy - 40 * this.mainScale, winnerText, {
            fontSize: `${72 * this.mainScale}px`,
            fontFamily: 'Arial Black',
            fill: '#FFF600', // Gold Yellow
            stroke: '#000000',
            strokeThickness: 10,
            shadow: { offsetX: 0, offsetY: 5, color: '#000', blur: 0, stroke: true, fill: true }
        }).setOrigin(0.5).setScale(0); // Starts at size 0
        vicContainer.add(titleText);

        // 6. Subtext Panel (Winner Info)
        const subTextBg = this.add.graphics();
        subTextBg.fillStyle(0x000000, 0.6);
        // Wider panel for team names
        subTextBg.fillRoundedRect(cx - 200*this.mainScale, cy + 30*this.mainScale, 400*this.mainScale, 50*this.mainScale, 15);
        subTextBg.setAlpha(0);
        vicContainer.add(subTextBg);

        const subTextStringColor = winner.includes('TEAM') ? '#ffffff' : this.getColorHex(winner, true);
        const subText = this.add.text(cx, cy + 55 * this.mainScale, subWinnerText, {
            fontSize: `${20 * this.mainScale}px`,
            fontFamily: 'Arial Black',
            fill: subTextStringColor,
            stroke: '#000000',
            strokeThickness: 3
        }).setOrigin(0.5).setAlpha(0);
        vicContainer.add(subText);

        // 7. Multi-Colored Confetti Emitter
        const confettiColors = [0xff0000, 0x00ff00, 0x0000ff, 0xffff00, 0xff00ff, 0x00ffff, winColorHex];
        const emitter = this.add.particles(cx, cy, 'particle_dot', {
            speed: { min: 300, max: 700 }, // Explosive outward speed
            angle: { min: 200, max: 340 }, // Shoot upwards like a fountain
            gravityY: 600, // Pull down
            lifespan: { min: 1500, max: 2500 },
            scale: { start: 1.5, end: 0 }, // Confetti shrinks before disappearing
            alpha: { start: 1, end: 0 },
            tint: confettiColors,
            emitting: false, // Wait for our command
            frequency: -1 // Manual bursts mode
        });
        vicContainer.add(emitter);

        // 8. Bouncing Winning Pawns (Decorative)
        let pawnColors = [];
        if (winner === 'RED_TEAM') pawnColors = ['RED', 'YELLOW', 'RED', 'YELLOW'];
        else if (winner === 'BLUE_TEAM') pawnColors = ['BLUE', 'GREEN', 'BLUE', 'GREEN'];
        else pawnColors = [winner, winner, winner, winner];

        pawnColors.forEach((pColor, i) => {
            const pawnColorHex = this.getColorHex(pColor);
            const pawn = this.add.graphics();
            pawn.fillStyle(pawnColorHex, 1);
            pawn.lineStyle(2, 0xffffff, 1);
            pawn.fillCircle(0, -10, 8); 
            pawn.strokeCircle(0, -10, 8);
            pawn.beginPath();
            pawn.moveTo(-8, -2);
            pawn.lineTo(8, -2);
            pawn.lineTo(12, 10);
            pawn.lineTo(-12, 10);
            pawn.closePath();
            pawn.fillPath();
            pawn.strokePath();

            const pX = cx - 90*this.mainScale + (i * 60*this.mainScale);
            const pY = cy + 130*this.mainScale;
            pawn.setPosition(pX, pY);
            pawn.setAlpha(0);
            pawn.setScale(this.mainScale * 1.5);
            vicContainer.add(pawn);

            // Pop in and bounce
            this.tweens.add({
                targets: pawn,
                alpha: 1,
                y: pY - 40, // High jump
                duration: 400,
                yoyo: true,
                repeat: -1, // Keep jumping forever
                ease: 'Sine.easeOut',
                delay: 1000 + (i * 150) // Cascade jumping effect
            });
        });

        // 9. Trigger The Animations Sequence
        
        // Darken Board
        this.tweens.add({ targets: overlay, alpha: 1, duration: 500 });

        // Rays Glowing and Spinning
        this.tweens.add({
            targets: rays,
            alpha: 0.4, // Gorgeous glow
            angle: 360,
            duration: 10000,
            repeat: -1
        });

        // Title Bounce In
        this.tweens.add({
            targets: titleText,
            scale: 1,
            duration: 1000,
            ease: 'Elastic.easeOut',
            delay: 300,
            onStart: () => {
                // FESTIVE CONFETTI BARRAGE
                emitter.explode(150); // Massive initial burst
                
                // Keep shooting confetti periodically
                this.time.delayedCall(1500, () => emitter.explode(80));
                this.time.delayedCall(3000, () => emitter.explode(80));
                this.time.delayedCall(4500, () => emitter.explode(100));
            }
        });

        // Subtext floating up
        this.tweens.add({
            targets: [subTextBg, subText],
            alpha: 1,
            y: '-=15', // Float up slightly
            duration: 800,
            delay: 800,
            ease: 'Power2.easeOut'
        });

        // 10. Exit back to menu
        this.time.delayedCall(7000, () => {
            this.leaveOnline();
            if (this.scene) this.scene.start('MenuScene');
        });
    }

    animatePieceArc(sprite, toX, toY, duration, arcHeight, onComplete) {
        const startX = sprite.x;
        const startY = sprite.y;
        sprite.animProgress = 0;

        this.tweens.add({
            targets: sprite,
            animProgress: 1,
            duration,
            ease: 'Sine.easeInOut',
            onUpdate: (tween, target) => {
                const t = Phaser.Math.Clamp(target.animProgress, 0, 1);
                const lift = Math.sin(t * Math.PI);
                target.x = startX + (toX - startX) * t;
                target.y = startY + (toY - startY) * t - lift * arcHeight;
                target.setScale(this.pieceScale * (1 + lift * 0.08));
            },
            onComplete: () => {
                if (!sprite.scene) return;
                sprite.setPosition(toX, toY);
                sprite.setScale(this.pieceScale);
                sprite.angle = 0;
                if (onComplete) onComplete();
            }
        });
    }

    animatePath(color, index, oldPos, newPos, onComplete) {
        const done = () => {
            if (onComplete) onComplete();
        };
        if (oldPos === newPos) {
            done();
            return;
        }

        const sprite = this.pieceSprites[color] && this.pieceSprites[color][index];
        if (!sprite) {
            done();
            return;
        }

        this.tweens.killTweensOf(sprite);
        this.children.bringToTop(sprite);
        sprite.setScale(this.pieceScale);
        sprite.setAlpha(1);
        sprite.angle = 0;

        // Movement from base (0) to start (1)
        if (oldPos === 0 && newPos !== 0) {
            const pos = this.getVisualPosition(color, newPos, index);
            this.animatePieceArc(sprite, pos.x, pos.y, Math.round(300 * PIECE_MOVE_SLOWDOWN), 14 * this.mainScale, done);
            return;
        }

        // Movement back to base (pos 0)
        if (newPos === 0) {
            const pos = this.getVisualPosition(color, 0, index);
            this.animatePieceArc(sprite, pos.x, pos.y, Math.round(360 * PIECE_MOVE_SLOWDOWN), 22 * this.mainScale, done);
            return;
        }

        // Step-by-step movement
        const pathCoords = [];
        const step = oldPos < newPos ? 1 : -1;
        for (let p = oldPos + step; step > 0 ? p <= newPos : p >= newPos; p += step) {
            pathCoords.push(this.getVisualPosition(color, p, index));
        }

        if (pathCoords.length === 0) {
            const pos = this.getVisualPosition(color, newPos, index);
            sprite.setPosition(pos.x, pos.y);
            done();
            return;
        }

        // Interpolate the whole path in one continuous tween. The pawn glides
        // through every square with a small hop instead of stopping cell by cell.
        const startX = sprite.x;
        const startY = sprite.y;
        const totalSteps = pathCoords.length;
        const duration = Math.round(Math.max(200, Math.min(950, 160 + totalSteps * 68)) * PIECE_MOVE_SLOWDOWN);
        const hop = Math.max(4, 7 * this.mainScale);

        sprite.pathProgress = 0;
        this.tweens.add({
            targets: sprite,
            pathProgress: 1,
            duration,
            ease: 'Sine.easeInOut',
            onUpdate: (tween, target) => {
                const t = Phaser.Math.Clamp(target.pathProgress, 0, 1);
                const exact = t * totalSteps;
                const seg = Math.min(totalSteps - 1, Math.floor(exact));
                const local = Math.min(1, Math.max(0, exact - seg));
                const from = seg === 0 ? { x: startX, y: startY } : pathCoords[seg - 1];
                const to = pathCoords[seg];
                const lift = Math.sin(local * Math.PI);

                target.x = from.x + (to.x - from.x) * local;
                target.y = from.y + (to.y - from.y) * local - lift * hop;
                target.setScale(this.pieceScale * (1 + lift * 0.06));
            },
            onComplete: () => {
                if (!sprite.scene) return;
                const dest = pathCoords[pathCoords.length - 1];
                sprite.setPosition(dest.x, dest.y);
                sprite.setScale(this.pieceScale);
                sprite.angle = 0;
                done();
            }
        });
    }

    isMaster() {
        if (this.mode !== 'ONLINE') return true;
        const colors = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
        const humans = Array.isArray(this.humanPlayers) && this.humanPlayers.length > 0
            ? this.humanPlayers
            : [this.playerColor];
        const activeHumans = [...humans]
            .filter(c => colors.includes(c))
            .sort((a, b) => colors.indexOf(a) - colors.indexOf(b));
        return activeHumans[0] === this.playerColor;
    }

    checkAITurn() {
        if (this.gameOver || this.isBusy) return;
        if (this.aiTimer) {
            this.aiTimer.remove();
            this.aiTimer = null;
        }
        if (!this.isInitialized()) return;
        this.updateInteractionState();

        const onlineMasterOnly = this.mode === 'ONLINE';
        if (onlineMasterOnly && !this.isMaster()) return;

        const effectiveTurn = this.logic.getEffectiveTurn();
        if (!this.aiPlayers.includes(effectiveTurn)) return;
        const epoch = this.actionEpoch;

        const state = this.logic.gameState;

        if (state === 'WAITING_FOR_ROLL') {
            this.aiTimer = this.time.delayedCall(850, () => {
                this.aiTimer = null;
                if (epoch !== this.actionEpoch) return;
                if (this.isBusy || this.gameOver) return;
                if (this.logic.gameState !== 'WAITING_FOR_ROLL') return;
                if (!this.aiPlayers.includes(this.logic.getEffectiveTurn())) return;
                this.performRoll();
            });
        } else if (state === 'WAITING_FOR_MOVE') {
            this.aiTimer = this.time.delayedCall(700, () => {
                this.aiTimer = null;
                if (epoch !== this.actionEpoch) return;
                if (this.isBusy || this.gameOver) return;
                if (this.logic.gameState !== 'WAITING_FOR_MOVE') return;
                if (!this.aiPlayers.includes(this.logic.getEffectiveTurn())) return;
                this.performAIMove();
            });
        } else if (state === 'WAITING_FOR_SELECTION') {
            this.aiTimer = this.time.delayedCall(750, () => {
                this.aiTimer = null;
                if (epoch !== this.actionEpoch) return;
                if (this.isBusy || this.gameOver) return;
                const p = this.logic.pendingSelection;
                if (!p || this.logic.gameState !== 'WAITING_FOR_SELECTION') return;
                if (!this.aiPlayers.includes(p.actorColor)) return;
                const target = this.ai.decideTarget(p.actorColor, p.effectId);
                if (target) this.performSelection(p.actorColor, target.color, target.index);
                else this.performSelectionNoTarget();
            });
        }
    }

    performAIMove() {
        if (this.isBusy || this.gameOver || !this.isInitialized()) return;
        if (this.mode === 'ONLINE' && this.pendingActionId != null) return;
        if (this.logic.gameState !== 'WAITING_FOR_MOVE') return;

        const epoch = this.actionEpoch;
        const effectiveTurn = this.logic.getEffectiveTurn();
        const pieceIndex = this.ai.decideMove(effectiveTurn, this.logic.diceRoll);
        if (pieceIndex !== null && pieceIndex !== undefined) {
            this.performMove(effectiveTurn, pieceIndex);
            return;
        }

        // No legal move available: skip the turn.
        this.stopTurnTimer();
        this.setBusy(true);
        this.clearHighlights();
        this.updateInteractionState();
        this.logic.passTurn();
        this.logic.diceRoll = 0;
        this.commitSnapshot({ type: 'SKIP', color: effectiveTurn, nextTurn: this.logic.turn });
        this.updateStatusText();
        this.time.delayedCall(250, () => {
            if (epoch === this.actionEpoch) this.finishBusy();
        });
    }

    updateAllPiecePositions(skipAnimation = false, ignoreColor = null, ignoreIndex = -1) {
        const cellGroups = {};
        const targets = [];

        PLAYER_COLORS.forEach(color => {
            this.logic.pieces[color].forEach((pos, i) => {
                if (color === ignoreColor && i === ignoreIndex) return;

                const sprite = this.pieceSprites[color][i];
                const vis = this.getVisualPosition(color, pos, i);

                if (pos === 0) {
                    targets.push({ sprite, targetX: vis.x, targetY: vis.y, tag: '' });
                } else {
                    const key = `${vis.gridX},${vis.gridY}`;
                    if (!cellGroups[key]) cellGroups[key] = [];
                    cellGroups[key].push({ color, index: i, sprite, vis });
                }
            });
        });

        Object.values(cellGroups).forEach(group => {
            if (group.length === 1) {
                targets.push({
                    sprite: group[0].sprite,
                    targetX: group[0].vis.x,
                    targetY: group[0].vis.y,
                    tag: ''
                });
            } else {
                const colorsCount = {};
                group.forEach(g => { colorsCount[g.color] = (colorsCount[g.color] || 0) + 1; });
                const uniqueColors = Object.keys(colorsCount);

                if (uniqueColors.length === 1) {
                    group.forEach((g, idx) => {
                        this.children.bringToTop(g.sprite);
                        targets.push({
                            sprite: g.sprite,
                            targetX: g.vis.x,
                            targetY: g.vis.y,
                            tag: idx === group.length - 1 ? group.length.toString() : ''
                        });
                    });
                } else {
                    group.forEach((g, idx) => {
                        this.children.bringToTop(g.sprite);
                        const angle = (idx / group.length) * Math.PI * 2;
                        const radius = group.length > 2 ? 8 : 6;
                        targets.push({
                            sprite: g.sprite,
                            targetX: g.vis.x + Math.cos(angle) * radius,
                            targetY: g.vis.y + Math.sin(angle) * radius,
                            tag: ''
                        });
                    });
                }
            }
        });

        targets.forEach(t => {
            const badgeBg = t.sprite.getByName('badgeBg');
            const badgeTx = t.sprite.getByName('badgeTx');

            if (t.tag) {
                badgeBg.setVisible(true);
                badgeTx.setVisible(true).setText(t.tag);
                t.sprite.bringToTop(badgeBg);
                t.sprite.bringToTop(badgeTx);
            } else {
                badgeBg.setVisible(false);
                badgeTx.setVisible(false);
            }

            const dist = Math.abs(t.sprite.x - t.targetX) + Math.abs(t.sprite.y - t.targetY);
            if (skipAnimation) {
                this.tweens.killTweensOf(t.sprite);
                t.sprite.x = t.targetX;
                t.sprite.y = t.targetY;
                t.sprite.setScale(this.pieceScale);
                t.sprite.setAlpha(1);
                t.sprite.setAngle(0);
            } else if (dist > 0.75) {
                this.tweens.killTweensOf(t.sprite);
                this.tweens.add({
                    targets: t.sprite,
                    x: t.targetX,
                    y: t.targetY,
                    duration: Math.round(240 * PIECE_MOVE_SLOWDOWN),
                    ease: 'Sine.easeInOut'
                });
            }
        });
    }

    highlightSelectionTargets(effectId, actorColor) {
        this.clearHighlights();
        const targets = this.logic.getValidSelectionTargets(actorColor, effectId);

        targets.forEach(t => {
            const container = this.pieceSprites[t.color] && this.pieceSprites[t.color][t.index];
            if (!container) return;
            const glow = container.getByName('glow');
            if (glow) {
                this.tweens.killTweensOf(glow);
                glow.setStrokeStyle(4, 0xffff00);
                glow.setAlpha(1).setScale(1);
                this.tweens.add({
                    targets: glow,
                    scale: 1.25,
                    alpha: 0.35,
                    duration: 520,
                    yoyo: true,
                    repeat: -1,
                    ease: 'Sine.easeInOut'
                });
            }
        });
    }

    showTemporaryMessage(color, text) {
        if (!this.statusTextLabel) return;
        this.tempMessageToken++;
        const token = this.tempMessageToken;

        this.statusTextLabel.setText(text.replace('\n', ' ')).setScale(1.35).setFill('#ffff00');

        this.tweens.add({
            targets: this.statusTextLabel,
            scale: 1,
            duration: 300,
            ease: 'Back.easeOut',
            onComplete: () => {
                this.time.delayedCall(1500, () => {
                    if (this.statusTextLabel && token === this.tempMessageToken) {
                        this.statusTextLabel.setFill('#ffffff');
                        this.updateStatusText();
                    }
                });
            }
        });
    }

    updateStatusText() {
        const turnColor = this.logic.turn;
        if (!this.diceUI) return;
        const ui = this.diceUI[turnColor];
        if (!ui) return;

        // 1. Reset all dice UI state and show only the current turn's die
        PLAYER_COLORS.forEach(color => {
            const d = this.diceUI[color];
            if (!d) return;
            d.highlight.setVisible(false);
            const g = d.container.getByName('glow');
            if (g) g.setVisible(false);
            this.tweens.killTweensOf(d.highlight);
            if (g) this.tweens.killTweensOf(g);
            d.container.setVisible(this.isInitialized() && color === turnColor);
            d.container.setAlpha(0.5);
            if (!this.tweens.isTweening(d.container)) {
                d.container.setScale(this.mainScale);
            }
        });

        // 2. Activate current turn's die
        ui.highlight.setVisible(true);
        ui.highlight.setAlpha(1);
        ui.container.setAlpha(1);
        ui.container.setVisible(this.isInitialized());

        const glow = ui.container.getByName('glow');
        if (glow) glow.setVisible(true);

        // 3. Update Board Border
        this.boardBorder.clear();
        const boardSize = 15 * BOARD_CONFIG.CELL_SIZE * this.mainScale;
        const turnTheme = MODERN_COLORS[turnColor];
        this.boardBorder.lineStyle(9, turnTheme.glow, 0.16);
        this.boardBorder.strokeRoundedRect(-7, -7, boardSize + 14, boardSize + 14, 26);
        this.boardBorder.lineStyle(3, turnTheme.light, 0.95);
        this.boardBorder.strokeRoundedRect(-7, -7, boardSize + 14, boardSize + 14, 26);

        // 4. Update Timer & Status Label Position (on either side of the die)
        const baseY = ui.container.y;
        const timerX = ui.container.x - 55 * this.mainScale;
        const statusX = ui.container.x + 55 * this.mainScale;

        const isMyTurn = (this.mode !== 'ONLINE' || turnColor === this.playerColor);

        const stateMap = {
            WAITING_FOR_ROLL: 'GIRAR',
            WAITING_FOR_MOVE: 'MOVER',
            WAITING_FOR_SELECTION: 'ESCOLHER',
            WAITING_FOR_CHANCE: 'CARTA'
        };
        const stateMsg = stateMap[this.logic.gameState] || 'GIRAR';

        if (!this.tweens.isTweening(this.statusTextLabel)) {
            this.statusTextLabel.setText(stateMsg).setFill('#ffffff');
        }

        this.timerLabel.setText(Math.max(0, this.timeLeft || 0).toString().padStart(2, '0'));

        this.timerLabel.setOrigin(1, 0.5).setPosition(timerX, baseY);
        this.statusTextLabel.setOrigin(0, 0.5).setPosition(statusX, baseY);

        this.statusContainer.setVisible(isMyTurn);
    }

    goToNextTurn() {
        this.logic.passTurn();
        this.resetDice();
        this.refreshAfterAction();
    }

    shutdown() {
        this.cleanup();
    }

    getColorHex(color, returnString = false) {
        const hexes = { RED: 0xff3333, BLUE: 0x0088ff, YELLOW: 0xffd700, GREEN: 0x00ee00 };
        const strings = { RED: '#ff3333', BLUE: '#0088ff', YELLOW: '#ffd700', GREEN: '#00ee00' };
        return returnString ? strings[color] : hexes[color];
    }
}

