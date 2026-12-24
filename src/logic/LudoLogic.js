export const PLAYER_COLORS = ['RED', 'BLUE', 'YELLOW', 'GREEN'];

export const STARTS = { RED: 0, BLUE: 13, YELLOW: 26, GREEN: 39 };

// Ring has 52 cells (global indices 0..51).
// Each player walks 51 ring cells (positions 1..51) and then 6 home cells (52..57).
// Position 57 is the final cell inside the colored central triangle.
export const LAST_RING_POS = 51;
export const FINISH_POS = 57;

// Global ring cells where pieces cannot be captured (starts + stars).
export const SAFE_GLOBAL = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

// Global ring cells with "?" chance icons.
export const CHANCE_GLOBAL_SQUARES = new Set([4, 11, 17, 24, 30, 37, 43, 50]);

export const CHANCE_CARDS = [
    { id: 'FORWARD_1', label: 'IMPULSO', desc: 'Avance 1 casa!', icon: '👟', theme: 'good', type: 'common', weight: 10 },
    { id: 'FORWARD_3', label: 'AVANÇO RÁPIDO', desc: 'Avance 3 casas!', icon: '🏃', theme: 'good', type: 'common', weight: 11 },
    { id: 'FORWARD_5', label: 'SALTO LONGO', desc: 'Avance 5 casas!', icon: '🚀', theme: 'good', type: 'common', weight: 6 },
    { id: 'EXTRA_ROLL', label: 'DADO EXTRA', desc: 'Jogue o dado novamente!', icon: '🎲', theme: 'good', type: 'common', weight: 5 },
    { id: 'BACK_2', label: 'TROPEÇO', desc: 'Ops! Recue 2 casas.', icon: '😅', theme: 'bad', type: 'common', weight: 9 },
    { id: 'BACK_4', label: 'VENTO FORTE', desc: 'Volte 4 casas.', icon: '💨', theme: 'bad', type: 'common', weight: 7 },
    { id: 'BACK_6', label: 'BURACO FUNDO', desc: 'Caia no buraco: volte 6 casas!', icon: '🕳️', theme: 'bad', type: 'common', weight: 4 },
    { id: 'BASE', label: 'AZAR EXTREMO', desc: 'Volte para a base imediatamente!', icon: '☠️', theme: 'extreme', type: 'common', weight: 3 },
    {
        id: 'SELECT_OPP_BASE', label: 'BOLA DE FOGO',
        desc: 'Escolha um pino adversário no caminho e envie-o para a base!',
        icon: '🔥', theme: 'choice', type: 'selection', weight: 6
    },
    {
        id: 'SELECT_OPP_ADV4', label: 'CAMINHO ABERTO',
        desc: 'Escolha um pino adversário e avance-o 4 casas.',
        icon: '🎁', theme: 'choice', type: 'selection', weight: 5
    },
    {
        id: 'SELECT_MY_START_OR_6', label: 'RESGATE TURBO',
        desc: 'Escolha um pino seu: saia da base ou avance 6 casas!',
        icon: '✨', theme: 'choice', type: 'selection', weight: 6
    }
];

export class LudoLogic {
    constructor(activePlayers = PLAYER_COLORS, gameVariation = 'CLASSIC') {
        this.activePlayers = [...activePlayers];
        this.gameVariation = gameVariation;
        this.turn = this.activePlayers[0] || 'RED';
        this.diceRoll = 0;
        this.consecutiveSixes = 0;
        this.gameState = 'WAITING_FOR_ROLL'; // WAITING_FOR_ROLL, WAITING_FOR_MOVE, WAITING_FOR_SELECTION
        this.pieces = {
            RED: [0, 0, 0, 0],
            BLUE: [0, 0, 0, 0],
            YELLOW: [0, 0, 0, 0],
            GREEN: [0, 0, 0, 0]
        };
        // Pity Timer tracking: consecutive rolls without getting a 6
        this.missedSixes = { RED: 0, BLUE: 0, YELLOW: 0, GREEN: 0 };
        this.forcedRolls = {}; // { 'BLUE': 6 }
        this.lastChanceCardId = null;
        this.pendingSelection = null;
    }

    // ---------- Dice ----------

    rollDice() {
        if (this.gameState !== 'WAITING_FOR_ROLL') return null;

        const actor = this.getEffectiveTurn();
        let value;
        if (Object.prototype.hasOwnProperty.call(this.forcedRolls, actor)) {
            value = this.forcedRolls[actor];
            delete this.forcedRolls[actor];
        } else {
            // Pity Timer ("Proteção contra Má Sorte")
            const pityChances = [1 / 6, 1 / 6, 1 / 6, 1 / 6, 0.25, 0.35, 0.50, 0.70, 0.80, 1.0];
            const misses = Math.min(this.missedSixes[actor] || 0, pityChances.length - 1);
            const chanceForSix = pityChances[misses];
            value = Math.random() <= chanceForSix ? 6 : Math.floor(Math.random() * 5) + 1;
        }

        this.applyRollValue(value);
        return this.diceRoll;
    }

    // Registers a known dice value (used by local rolls and state restore).
    applyRollValue(value) {
        const actor = this.getEffectiveTurn();
        this.diceRoll = value;
        if (value === 6) {
            this.consecutiveSixes++;
            this.missedSixes[actor] = 0;
        } else {
            this.consecutiveSixes = 0;
            this.missedSixes[actor] = (this.missedSixes[actor] || 0) + 1;
        }
        this.gameState = 'WAITING_FOR_MOVE';
        return this.diceRoll;
    }

    // ---------- Turns ----------

    getTeammate(color) {
        if (color === 'RED') return 'YELLOW';
        if (color === 'YELLOW') return 'RED';
        if (color === 'BLUE') return 'GREEN';
        if (color === 'GREEN') return 'BLUE';
        return null;
    }

    hasFinished(color) {
        return this.pieces[color].every(pos => pos === FINISH_POS);
    }

    /**
     * Makes `turn` point to a color that can actually play. In TEAM mode, a
     * player whose pieces all arrived passes control to their unfinished mate,
     * so every client agrees who is acting without keeping a hidden "ghost"
     * turn on a finished color.
     */
    normalizeTurn() {
        if (!this.activePlayers.includes(this.turn)) {
            this.turn = this.activePlayers[0] || 'RED';
        }
        if (this.gameVariation === 'TEAM' && this.hasFinished(this.turn)) {
            const teammate = this.getTeammate(this.turn);
            if (teammate && this.activePlayers.includes(teammate) && !this.hasFinished(teammate)) {
                this.turn = teammate;
            }
        }
        return this.turn;
    }

    getEffectiveTurn() {
        return this.normalizeTurn();
    }

    getNextTurn() {
        const current = this.getEffectiveTurn();
        let currentIndex = PLAYER_COLORS.indexOf(current);
        if (currentIndex < 0) currentIndex = 0;
        for (let i = 1; i <= PLAYER_COLORS.length; i++) {
            const nextColor = PLAYER_COLORS[(currentIndex + i) % PLAYER_COLORS.length];
            if (!this.activePlayers.includes(nextColor)) continue;
            // Finished TEAM colors are skipped entirely; otherwise turn order
            // would hand control to the same teammate twice in a row.
            if (this.gameVariation === 'TEAM' && this.hasFinished(nextColor)) continue;
            return nextColor;
        }
        return current;
    }

    // Passes the turn to the next player (resets dice and consecutive sixes).
    passTurn() {
        this.turn = this.getNextTurn();
        this.consecutiveSixes = 0;
        this.diceRoll = 0;
        this.gameState = 'WAITING_FOR_ROLL';
        this.pendingSelection = null;
        this.normalizeTurn();
    }

    // Keeps the turn for an extra roll (keeps consecutiveSixes count).
    keepTurn() {
        this.turn = this.getEffectiveTurn();
        this.diceRoll = 0;
        this.gameState = 'WAITING_FOR_ROLL';
        this.pendingSelection = null;
    }

    // Kept for compatibility.
    nextTurn() {
        this.passTurn();
    }

    // ---------- Movement ----------

    canAnyPieceMove() {
        const effectiveColor = this.getEffectiveTurn();
        return this.pieces[effectiveColor].some((_, index) => this.canMovePiece(index, effectiveColor));
    }

    canMovePiece(pieceIndex, forColor = this.getEffectiveTurn()) {
        if (this.consecutiveSixes >= 3) return false;
        if (!this.pieces[forColor]) return false;
        const pos = this.pieces[forColor][pieceIndex];
        if (pos === undefined || pos === FINISH_POS) return false;
        if (pos === 0) return this.diceRoll === 6;
        if (this.diceRoll <= 0) return false;

        const newPos = pos + this.diceRoll;
        if (newPos > FINISH_POS) return false;

        // A pair of enemy pieces on a normal ring square blocks the landing.
        if (newPos <= LAST_RING_POS && this.isBlockedDestination(forColor, newPos)) return false;
        return true;
    }

    movePiece(pieceIndex, forColor = this.getEffectiveTurn()) {
        if (forColor !== this.getEffectiveTurn()) return { success: false };
        if (this.gameState !== 'WAITING_FOR_MOVE' || !this.canMovePiece(pieceIndex, forColor)) {
            return { success: false };
        }

        const oldPos = this.pieces[forColor][pieceIndex];
        const newPos = oldPos === 0 ? 1 : oldPos + this.diceRoll;
        this.pieces[forColor][pieceIndex] = newPos;

        const captured = this.checkCaptures(forColor, newPos, true);
        const isChance = this.isChanceSquare(forColor, newPos);
        const getsExtraTurn = this.diceRoll === 6 || captured.length > 0 || newPos === FINISH_POS;
        // Landing on a chance square suspends the turn until the card is resolved.
        const shouldNextTurn = !getsExtraTurn && !isChance;

        return {
            success: true,
            isChance,
            captured,
            extraTurn: getsExtraTurn,
            shouldNextTurn,
            oldPos,
            newPos
        };
    }

    // ---------- Captures / Board helpers ----------

    getGlobalPosition(color, pos) {
        if (pos === undefined || pos === null || pos <= 0 || pos > LAST_RING_POS) return null;
        if (STARTS[color] === undefined) return null;
        return (STARTS[color] + pos - 1) % 52;
    }

    checkCaptures(movingPlayer, pos, perform = true) {
        // Captures only happen on the common ring (positions 1..51).
        if (pos <= 0 || pos > LAST_RING_POS) return [];

        const movingGlobal = this.getGlobalPosition(movingPlayer, pos);
        if (movingGlobal === null || SAFE_GLOBAL.has(movingGlobal)) return [];

        const captures = [];
        PLAYER_COLORS.forEach(color => {
            if (color === movingPlayer) return;
            if (!this.pieces[color]) return;
            if (this.gameVariation === 'TEAM' && color === this.getTeammate(movingPlayer)) return;

            // Two or more pieces of the same color on a normal square form a
            // block: they protect each other and cannot be captured together.
            if (this.isBlockedGlobalSquare(color, movingGlobal)) return;

            this.pieces[color].forEach((otherPos, index) => {
                if (otherPos <= 0 || otherPos > LAST_RING_POS) return;
                if (this.isSameGlobalSquare(movingPlayer, pos, color, otherPos)) {
                    if (perform) this.pieces[color][index] = 0;
                    captures.push({ color, index });
                }
            });
        });
        return captures;
    }

    isSameGlobalSquare(p1, pos1, p2, pos2) {
        const g1 = this.getGlobalPosition(p1, pos1);
        const g2 = this.getGlobalPosition(p2, pos2);
        return g1 !== null && g2 !== null && g1 === g2;
    }

    // Counts how many pieces of a color are on the same ring cell.
    countOnGlobalSquare(color, globalPos) {
        if (!this.pieces[color] || globalPos === null || globalPos === undefined) return 0;
        return this.pieces[color].reduce((count, pos) => {
            if (pos <= 0 || pos > LAST_RING_POS) return count;
            return this.getGlobalPosition(color, pos) === globalPos ? count + 1 : count;
        }, 0);
    }

    // Safe cells never form blocks; on any other ring cell, 2+ friendly
    // pieces protect each other from capture.
    isBlockedGlobalSquare(color, globalPos) {
        if (globalPos === null || globalPos === undefined || SAFE_GLOBAL.has(globalPos)) return false;
        return this.countOnGlobalSquare(color, globalPos) >= 2;
    }

    isPieceInBlock(color, index) {
        if (!this.pieces[color] || index < 0 || index > 3) return false;
        const pos = this.pieces[color][index];
        if (pos <= 0 || pos > LAST_RING_POS) return false;
        const globalPos = this.getGlobalPosition(color, pos);
        return this.isBlockedGlobalSquare(color, globalPos);
    }

    // True when `pos` is a normal ring cell occupied by a block of another
    // player (teammates in TEAM mode do not block each other).
    isBlockedDestination(movingColor, pos) {
        if (pos <= 0 || pos > LAST_RING_POS) return false;
        const globalPos = this.getGlobalPosition(movingColor, pos);
        if (globalPos === null || SAFE_GLOBAL.has(globalPos)) return false;

        return PLAYER_COLORS.some(color => {
            if (color === movingColor || !this.pieces[color]) return false;
            if (this.gameVariation === 'TEAM' && color === this.getTeammate(movingColor)) return false;
            return this.isBlockedGlobalSquare(color, globalPos);
        });
    }

    isChanceSquare(color, pos) {
        if (this.gameVariation !== 'LUCK') return false;
        const globalPos = this.getGlobalPosition(color, pos);
        if (globalPos === null) return false;
        return CHANCE_GLOBAL_SQUARES.has(globalPos);
    }

    // ---------- Chance cards ----------

    drawChanceCard() {
        // Avoid drawing the exact same card twice in a row (when possible).
        let pool = CHANCE_CARDS.filter(c => c.id !== this.lastChanceCardId);
        if (pool.length === 0) pool = CHANCE_CARDS;

        const totalWeight = pool.reduce((sum, c) => sum + c.weight, 0);
        let rand = Math.random() * totalWeight;
        let picked = pool[pool.length - 1];
        for (const card of pool) {
            rand -= card.weight;
            if (rand <= 0) {
                picked = card;
                break;
            }
        }
        this.lastChanceCardId = picked.id;
        return { ...picked };
    }

    getCardById(cardId) {
        return CHANCE_CARDS.find(c => c.id === cardId) || null;
    }

    /**
     * Lists every piece that can legally be chosen by a selection card.
     * Returns [{ color, index, pos }]
     */
    getValidSelectionTargets(actorColor, effectId) {
        const targets = [];
        PLAYER_COLORS.forEach(color => {
            if (!this.activePlayers.includes(color) || !this.pieces[color]) return;
            const isMe = color === actorColor;
            const isFriendly = this.gameVariation === 'TEAM' && color === this.getTeammate(actorColor);
            const isOpponent = !isMe && !isFriendly;

            this.pieces[color].forEach((pos, index) => {
                let valid = false;
                if (effectId === 'SELECT_MY_START_OR_6') {
                    valid = isMe && pos < FINISH_POS;
                } else if (effectId === 'SELECT_OPP_BASE') {
                    // A protected pair cannot be sent back to base by a card.
                    valid = isOpponent && pos > 0 && pos <= LAST_RING_POS
                        && !this.isPieceInBlock(color, index);
                } else if (effectId === 'SELECT_OPP_ADV4') {
                    valid = isOpponent && pos > 0 && pos < LAST_RING_POS;
                }
                if (valid) targets.push({ color, index, pos });
            });
        });
        return targets;
    }

    isValidSelectionTarget(actorColor, effectId, targetColor, targetIndex) {
        if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex > 3) return false;
        return this.getValidSelectionTargets(actorColor, effectId)
            .some(t => t.color === targetColor && t.index === targetIndex);
    }

    applySelectionEffect(color, index, effectId) {
        if (!this.pieces[color] || index < 0 || index > 3) return null;
        const oldPos = this.pieces[color][index];
        let pos = oldPos;
        let canCapture = false;

        switch (effectId) {
            case 'SELECT_OPP_BASE':
                pos = 0;
                break;
            case 'SELECT_OPP_ADV4':
                pos = Math.min(oldPos + 4, FINISH_POS);
                canCapture = true;
                break;
            case 'SELECT_MY_START_OR_6':
                pos = oldPos === 0 ? 1 : Math.min(oldPos + 6, FINISH_POS);
                canCapture = true;
                break;
            default:
                return null;
        }

        this.pieces[color][index] = pos;

        let captures = [];
        if (canCapture && pos > oldPos && pos >= 1 && pos <= LAST_RING_POS) {
            captures = this.checkCaptures(color, pos, true);
        }

        const extraTurn = captures.length > 0 || pos === FINISH_POS;
        return {
            success: true,
            oldPos,
            newPos: pos,
            captured: captures,
            extraTurn,
            shouldNextTurn: !extraTurn
        };
    }

    applyChanceEffect(color, index, effectId) {
        if (!this.pieces[color] || index < 0 || index > 3) return null;
        const oldPos = this.pieces[color][index];
        let pos = oldPos;
        let canCapture = false;
        let extraRoll = false;

        switch (effectId) {
            case 'FORWARD_1':
            case 'FORWARD_3':
            case 'FORWARD_5': {
                const steps = effectId === 'FORWARD_1' ? 1 : effectId === 'FORWARD_3' ? 3 : 5;
                if (oldPos > 0 && oldPos < FINISH_POS) {
                    pos = Math.min(oldPos + steps, FINISH_POS);
                    canCapture = true;
                }
                break;
            }
            case 'BACK_2':
            case 'BACK_4':
            case 'BACK_6': {
                const steps = effectId === 'BACK_2' ? 2 : effectId === 'BACK_4' ? 4 : 6;
                if (oldPos > 0) {
                    pos = Math.max(oldPos - steps, 1);
                    canCapture = true;
                }
                break;
            }
            case 'BASE':
                pos = 0;
                break;
            case 'EXTRA_ROLL':
                extraRoll = true;
                break;
            default:
                return null;
        }

        this.pieces[color][index] = pos;

        let captures = [];
        if (canCapture && pos !== oldPos && pos >= 1 && pos <= LAST_RING_POS) {
            captures = this.checkCaptures(color, pos, true);
        }

        const extraTurn = extraRoll || captures.length > 0 || pos === FINISH_POS;
        return {
            success: true,
            oldPos,
            newPos: pos,
            captured: captures,
            extraRoll,
            extraTurn,
            shouldNextTurn: !extraTurn
        };
    }

    // ---------- Serialization (used for online synchronization) ----------

    exportState() {
        return {
            activePlayers: [...this.activePlayers],
            gameVariation: this.gameVariation,
            turn: this.normalizeTurn(),
            diceRoll: this.diceRoll,
            consecutiveSixes: this.consecutiveSixes,
            missedSixes: { ...this.missedSixes },
            forcedRolls: { ...this.forcedRolls },
            gameState: this.gameState,
            lastChanceCardId: this.lastChanceCardId,
            pendingSelection: this.pendingSelection ? { ...this.pendingSelection } : null,
            pieces: {
                RED: [...this.pieces.RED],
                BLUE: [...this.pieces.BLUE],
                YELLOW: [...this.pieces.YELLOW],
                GREEN: [...this.pieces.GREEN]
            }
        };
    }

    importState(state) {
        if (!state) return;
        if (Array.isArray(state.activePlayers)) {
            const validPlayers = [...new Set(state.activePlayers.filter(c => PLAYER_COLORS.includes(c)))];
            if (validPlayers.length > 0) this.activePlayers = validPlayers;
        }
        if (typeof state.gameVariation === 'string'
            && ['CLASSIC', 'TEAM', 'LUCK', 'TEAM_AI'].includes(state.gameVariation)) {
            this.gameVariation = state.gameVariation;
        }
        if (state.pieces) {
            PLAYER_COLORS.forEach(color => {
                if (Array.isArray(state.pieces[color])) {
                    this.pieces[color] = state.pieces[color].slice(0, 4).map(v => Number(v) || 0);
                }
            });
        }
        if (state.turn && PLAYER_COLORS.includes(state.turn)) {
            this.turn = state.turn;
        } else if (!this.activePlayers.includes(this.turn)) {
            this.turn = this.activePlayers[0] || 'RED';
        }
        if (typeof state.diceRoll === 'number') this.diceRoll = state.diceRoll;
        if (typeof state.consecutiveSixes === 'number') this.consecutiveSixes = state.consecutiveSixes;
        if (state.missedSixes) {
            PLAYER_COLORS.forEach(c => {
                if (typeof state.missedSixes[c] === 'number') this.missedSixes[c] = state.missedSixes[c];
            });
        }
        if (state.forcedRolls && typeof state.forcedRolls === 'object') {
            this.forcedRolls = { ...state.forcedRolls };
        }
        if (state.gameState) this.gameState = state.gameState;
        this.lastChanceCardId = state.lastChanceCardId ?? null;
        this.pendingSelection = state.pendingSelection ? { ...state.pendingSelection } : null;
        this.normalizeTurn();
    }

    // ---------- Victory ----------

    checkWinner() {
        if (this.gameVariation === 'TEAM') {
            if (this.hasFinished('RED') && this.hasFinished('YELLOW')) return 'RED_TEAM';
            if (this.hasFinished('BLUE') && this.hasFinished('GREEN')) return 'BLUE_TEAM';
            return null;
        }
        for (const color of PLAYER_COLORS) {
            if (this.hasFinished(color)) return color;
        }
        return null;
    }
}
