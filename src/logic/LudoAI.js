import { LAST_RING_POS, FINISH_POS } from './LudoLogic.js';

export class LudoAI {
    /**
     * @param {LudoLogic} logic The game logic instance
     */
    constructor(logic) {
        this.logic = logic;
    }

    /**
     * Decides which piece to move based on a greedy strategy.
     * @param {string} color Turn color (kept for compatibility)
     * @param {number} roll Current dice value
     * @returns {number|null} The index of the piece to move (0-3)
     */
    decideMove(color, roll) {
        const moves = [];
        const effectiveColor = this.logic.getEffectiveTurn();
        const pieces = this.logic.pieces[effectiveColor];

        pieces.forEach((pos, index) => {
            if (this.logic.canMovePiece(index, effectiveColor)) {
                const score = this.calculateMoveScore(effectiveColor, index, pos, roll);
                moves.push({ index, score });
            }
        });

        if (moves.length === 0) return null;
        moves.sort((a, b) => b.score - a.score);
        return moves[0].index;
    }

    calculateMoveScore(color, index, currentPos, roll) {
        let score = 0;
        const newPos = currentPos === 0 ? 1 : currentPos + roll;

        // 1. Capturing an opponent is the top priority.
        if (newPos <= LAST_RING_POS) {
            const captures = this.logic.checkCaptures(color, newPos, false);
            if (captures && captures.length > 0) score += 1000 * captures.length;
        }

        // 2. Leave base when rolling a 6.
        if (currentPos === 0 && roll === 6) score += 500;

        // 3. Finishing a piece / entering the home stretch.
        if (newPos === FINISH_POS) score += 800;
        else if (newPos > LAST_RING_POS) score += 300;

        // 4. Prefer advancing pieces that are already ahead.
        score += newPos * 2;

        // 5. Small bonus for landing on safe cells.
        const globalPos = this.logic.getGlobalPosition(color, newPos);
        if (globalPos !== null && [0, 8, 13, 21, 26, 34, 39, 47].includes(globalPos)) {
            score += 20;
        }

        return score;
    }

    /**
     * Chooses the best target for a selection card, always restricted to
     * targets considered valid by the game logic. Returns null when no valid
     * target exists (the card should then resolve as a no-op).
     * @param {string} color Actor color
     * @param {string} effectId Card effect id
     * @returns {{color: string, index: number}|null}
     */
    decideTarget(color, effectId) {
        const validTargets = this.logic.getValidSelectionTargets(color, effectId);
        if (!validTargets || validTargets.length === 0) return null;

        let best = null;
        let bestScore = -Infinity;

        validTargets.forEach(target => {
            const pos = target.pos;
            let score = 0;

            if (effectId === 'SELECT_OPP_BASE') {
                // Send the most advanced ring piece back to base.
                score = pos;
            } else if (effectId === 'SELECT_OPP_ADV4') {
                const newPos = Math.min(pos + 4, FINISH_POS);
                score = -newPos; // helping the opponent as little as possible
                // Avoid choices that would let the opponent capture our pieces.
                const wouldCapture = this.logic.checkCaptures(target.color, newPos, false);
                score -= wouldCapture.length * 1000;
            } else if (effectId === 'SELECT_MY_START_OR_6') {
                const newPos = pos === 0 ? 1 : Math.min(pos + 6, FINISH_POS);
                if (newPos === FINISH_POS) score += 5000;
                if (newPos > LAST_RING_POS) score += 400;
                if (newPos <= LAST_RING_POS) {
                    const captures = this.logic.checkCaptures(color, newPos, false);
                    score += captures.length * 1000;
                }
                if (pos === 0) score += 150;
                score += newPos * 2;
            }

            if (score > bestScore) {
                bestScore = score;
                best = { color: target.color, index: target.index };
            }
        });

        return best;
    }
}
