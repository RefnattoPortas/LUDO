export class LudoLogic {
    constructor(activePlayers = ['RED', 'BLUE', 'YELLOW', 'GREEN'], gameVariation = 'CLASSIC') {
        this.activePlayers = activePlayers;
        this.gameVariation = gameVariation;
        this.turn = activePlayers[0];
        this.diceRoll = 0;
        this.consecutiveSixes = 0;
        this.gameState = 'WAITING_FOR_ROLL'; // WAITING_FOR_ROLL, WAITING_FOR_MOVE
        this.pieces = {
            RED: [0, 0, 0, 0], // 0 means in base
            BLUE: [0, 0, 0, 0],
            YELLOW: [0, 0, 0, 0],
            GREEN: [0, 0, 0, 0]
        };
        // Pity Timer tracking: consecutive rolls without getting a 6
        this.missedSixes = { RED: 0, BLUE: 0, YELLOW: 0, GREEN: 0 };
        this.forcedRolls = {}; // Stores forced values for specific players: { 'BLUE': 6 }
    }

    rollDice() {
        if (this.gameState !== 'WAITING_FOR_ROLL') return null;
        // Check for Forced Rolls (from cards)
        if (this.forcedRolls[this.turn]) {
            this.diceRoll = this.forcedRolls[this.turn];
            delete this.forcedRolls[this.turn];
        } else {
            // Pity Timer Logic ("Proteção contra Má Sorte")
            const pityChances = [1/6, 1/6, 1/6, 1/6, 0.25, 0.35, 0.50, 0.70, 0.80, 1.0];
            const misses = Math.min(this.missedSixes[this.turn] || 0, 9);
            const chanceForSix = pityChances[misses];
            
            if (Math.random() <= chanceForSix) {
                this.diceRoll = 6;
            } else {
                // Roll between 1 and 5
                this.diceRoll = Math.floor(Math.random() * 5) + 1;
            }
        }
        
        if (this.diceRoll === 6) {
            this.consecutiveSixes++;
            this.missedSixes[this.turn] = 0; // Reset pity timer on success
        } else {
            this.consecutiveSixes = 0;
            this.missedSixes[this.turn]++; // Increment missed sixes
        }

        this.gameState = 'WAITING_FOR_MOVE';
        
        return this.diceRoll;
    }

    getTeammate(color) {
        if (color === 'RED') return 'YELLOW';
        if (color === 'YELLOW') return 'RED';
        if (color === 'BLUE') return 'GREEN';
        if (color === 'GREEN') return 'BLUE';
        return null;
    }

    hasFinished(color) {
        return this.pieces[color].every(pos => pos === 57);
    }

    getEffectiveTurn() {
        if (this.gameVariation !== 'TEAM') return this.turn;
        if (this.hasFinished(this.turn)) {
            const teammate = this.getTeammate(this.turn);
            if (!this.hasFinished(teammate)) return teammate;
        }
        return this.turn;
    }

    canAnyPieceMove() {
        const effectiveColor = this.getEffectiveTurn();
        const playerPieces = this.pieces[effectiveColor];
        return playerPieces.some((_, index) => this.canMovePiece(index, effectiveColor));
    }

    canMovePiece(pieceIndex, forColor = this.getEffectiveTurn()) {
        if (this.consecutiveSixes >= 3) return false;
        const pos = this.pieces[forColor][pieceIndex];
        if (pos === 57) return false; // Already finished
        if (pos === 0) return this.diceRoll === 6;
        if (pos + this.diceRoll > 57) return false; // 52 common + 5 home
        return true;
    }

    movePiece(pieceIndex, forColor = this.getEffectiveTurn()) {
        if (this.gameState !== 'WAITING_FOR_MOVE' || !this.canMovePiece(pieceIndex, forColor)) return false;

        let currentPos = this.pieces[forColor][pieceIndex];
        const oldPos = currentPos;

        if (currentPos === 0) {
            this.pieces[forColor][pieceIndex] = 1; // Start
        } else {
            this.pieces[forColor][pieceIndex] += this.diceRoll;
        }

        const newPos = this.pieces[forColor][pieceIndex];
        const captureInfo = this.checkCaptures(forColor, newPos, true);
        const isChance = this.isChanceSquare(forColor, newPos);
        const getsExtraTurn = (this.diceRoll === 6 || captureInfo.length > 0 || newPos === 57);
        let shouldNextTurn = !getsExtraTurn;
        
        if (isChance) {
            shouldNextTurn = false; // suspend turning until chance card is applied
        }
        
        return {
            success: true,
            isChance: isChance,
            captured: captureInfo,
            extraTurn: getsExtraTurn,
            shouldNextTurn: shouldNextTurn, 
            oldPos: oldPos,
            newPos: newPos
        };
    }

    nextTurn() {
        this.turn = this.getNextTurn();
        this.consecutiveSixes = 0;
        this.gameState = 'WAITING_FOR_ROLL';
    }

    getNextTurn() {
        const playersOrder = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
        let currentIndex = playersOrder.indexOf(this.turn);
        
        let safety = 0;
        while (safety < 10) {
            safety++;
            currentIndex = (currentIndex + 1) % 4;
            const nextColor = playersOrder[currentIndex];
            if (this.activePlayers && this.activePlayers.includes(nextColor)) {
                return nextColor;
            }
        }
        return this.turn;
    }

    checkCaptures(movingPlayer, pos, perform = true) {
        if (pos <= 0 || pos > 52) return []; // Cannot capture if in base or home stretch

        // Global safe positions (the ones drawn with arrows/stars in GameScene)
        const safeGlobal = new Set([0, 8, 13, 21, 26, 34, 39, 47]); 
        const starts = { RED: 0, BLUE: 13, YELLOW: 26, GREEN: 39 };
        const movingGlobal = (starts[movingPlayer] + pos - 1) % 52;
        if (safeGlobal.has(movingGlobal)) return [];

        let captures = [];
        Object.keys(this.pieces).forEach(color => {
            if (color === movingPlayer) return;
            if (this.gameVariation === 'TEAM' && color === this.getTeammate(movingPlayer)) return; 

            this.pieces[color].forEach((otherPos, index) => {
                // IMPORTANT: Can only capture if other piece is ON THE PATH (1-52)
                if (otherPos > 0 && otherPos < 53 && this.isSameGlobalSquare(movingPlayer, pos, color, otherPos)) {
                    if (perform) {
                        this.pieces[color][index] = 0; // Send back to base
                    }
                    captures.push({ color, index });
                }
            });
        });
        return captures;
    }

    isChanceSquare(color, pos) {
        if (this.gameVariation !== 'LUCK') return false;
        if (pos <= 0 || pos > 51) return false; // Only global path
        const starts = { RED: 0, BLUE: 13, YELLOW: 26, GREEN: 39 };
        const globalPos = (starts[color] + pos - 1) % 52;
        // Interrogation marks at positions: 4, 11, 17, 24, 30, 37, 43, 50
        const CHANCE_SQUARES = new Set([4, 11, 17, 24, 30, 37, 43, 50]);
        return CHANCE_SQUARES.has(globalPos);
    }

    drawChanceCard() {
        // Selection Cards (High Power - 8.33% each ≈ 25% total)
        const selectionCards = [
            { id: 'SELECT_OPP_BASE', label: 'BOLA DE FOGO', desc: 'Mande um oponente para a base!', type: 'selection' },
            { id: 'SELECT_OPP_ADV4', label: 'CAMINHO ABERTO', desc: 'Escolha um oponente para avançar 4 casas.', type: 'selection' },
            { id: 'SELECT_MY_START_OR_6', label: 'RESGATE TURBO', desc: 'Tire um pino da base ou avance 6 casas!', type: 'selection' }
        ];

        // Extreme Bad Luck (10%)
        const extremeBadLuck = [
            { id: 'BASE', label: 'AZAR EXTREMO', desc: 'Volte para a base imediatamente!', type: 'common' }
        ];

        // Common Cards (10.83% each ≈ 65% total)
        const commonCards = [
            { id: 'FORWARD_3', label: 'AVANÇO RÁPIDO', desc: 'Vá +3 casas!', type: 'common' },
            { id: 'FORWARD_5', label: 'SALTO LONGO', desc: 'Avançar 5 casas!', type: 'common' },
            { id: 'FORWARD_1', label: 'IMPULSO', desc: 'Vá +1 casa!', type: 'common' },
            { id: 'BACK_4', label: 'VENTO FORTE', desc: 'Volte 4 casas!', type: 'common' },
            { id: 'BACK_6', label: 'BURACO FUNDO', desc: 'Caia em um buraco: volte 6 casas!', type: 'common' },
            { id: 'BACK_2', label: 'TROPEÇO', desc: 'Ops! Volte 2 casas.', type: 'common' }
        ];

        const rand = Math.random() * 100;

        if (rand < 25) {
            // Pick from selection
            return selectionCards[Math.floor(Math.random() * selectionCards.length)];
        } else if (rand < 35) {
            // Pick extreme bad luck (25 + 10 = 35)
            return extremeBadLuck[0];
        } else {
            // Pick common (the rest 65%)
            return commonCards[Math.floor(Math.random() * commonCards.length)];
        }
    }

    // New helper to apply effects to specific targets (for selection cards)
    applySelectionEffect(color, index, effectId) {
        let pos = this.pieces[color][index];
        let oldPos = pos;
        let needsCapture = false;

        switch(effectId) {
            case 'SELECT_OPP_BASE':
                pos = 0;
                break;
            case 'SELECT_OPP_MOVE6_OR_START':
                if (pos === 0) pos = 1;
                else pos = Math.min(pos + 6, 51); // Don't let opponent enter home stretch via card
                needsCapture = true; 
                break;
            case 'SELECT_OPP_ADV4':
                if (pos > 0) pos = Math.min(pos + 4, 51);
                needsCapture = true;
                break;
            case 'SELECT_MY_START_OR_6':
                if (pos === 0) pos = 1;
                else pos = Math.min(pos + 6, 57);
                needsCapture = true;
                break;
        }

        this.pieces[color][index] = pos;
        
        let captures = [];
        // Only capture if moving and on path (pos > 0 and pos < 53)
        if (needsCapture && pos > 0 && pos < 53) {
            captures = this.checkCaptures(color, pos, true);
        }

        // Selection effects DO NOT grant extra turns based on die roll (it's 0)
        // Only a capture or finishing grants an extra turn
        const extraTurn = (captures.length > 0 || pos === 57);
        return { success: true, oldPos: oldPos, newPos: pos, captured: captures, extraTurn: extraTurn, shouldNextTurn: !extraTurn };
    }

    applyChanceEffect(color, index, effectId) {
        let pos = this.pieces[color][index];
        let needsCapture = false;

        if (effectId === 'FORWARD_3') { pos = Math.min(pos + 3, 57); needsCapture = true; }
        if (effectId === 'FORWARD_5') { pos = Math.min(pos + 5, 57); needsCapture = true; }
        if (effectId === 'FORWARD_1') { pos = Math.min(pos + 1, 57); needsCapture = true; }
        if (effectId === 'BACK_4') { pos = Math.max(pos - 4, 1); needsCapture = true; }
        if (effectId === 'BACK_6') { pos = Math.max(pos - 6, 1); needsCapture = true; }
        if (effectId === 'BACK_2') { pos = Math.max(pos - 2, 1); needsCapture = true; }
        if (effectId === 'BASE') { pos = 0; needsCapture = false; }
        
        if (effectId === 'NEXT_OPP_6') {
            const next = this.getNextTurn();
            this.forcedRolls[next] = 6;
            needsCapture = false;
        }

        this.pieces[color][index] = pos;
        
        let captures = [];
        if (needsCapture && pos > 0 && pos < 53) {
            captures = this.checkCaptures(color, pos, true);
        }

        // A card effect grants an extra turn ONLY if it captures or finishes.
        // It should NOT inherit the "extra turn" from the dice roll that triggered the interrogative square.
        const extraTurn = (captures.length > 0 || pos === 57);
        
        return { newPos: pos, captured: captures, extraTurn: extraTurn, shouldNextTurn: !extraTurn };
    }

    isSameGlobalSquare(p1, pos1, p2, pos2) {
        const starts = { RED: 0, BLUE: 13, YELLOW: 26, GREEN: 39 };
        const g1 = (starts[p1] + pos1 - 1) % 52;
        const g2 = (starts[p2] + pos2 - 1) % 52;
        return g1 === g2;
    }

    checkWinner() {
        if (this.gameVariation === 'TEAM') {
            const team1Won = this.hasFinished('RED') && this.hasFinished('YELLOW');
            const team2Won = this.hasFinished('BLUE') && this.hasFinished('GREEN');
            if (team1Won) return 'RED_TEAM'; // Identifier for Team 1
            if (team2Won) return 'BLUE_TEAM'; // Identifier for Team 2
            return null;
        }

        for (const color of ['RED', 'BLUE', 'YELLOW', 'GREEN']) {
            if (this.hasFinished(color)) {
                return color;
            }
        }
        return null;
    }
}
