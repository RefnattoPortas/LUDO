import Phaser from 'phaser';
import { COLORS, DARK_COLORS, BOARD_CONFIG } from '../constants';
import { LudoLogic } from '../logic/LudoLogic';
import { getCoordinates } from '../logic/PathMapping';
import { LudoAI } from '../logic/LudoAI';
import { LudoOnline } from '../logic/LudoOnline';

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

        // Logic Variation and Forced settings for TEAM_AI
        if (this.gameVariation === 'TEAM_AI') {
            this.logicVariation = 'TEAM';
            this.activePlayers = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
            this.aiPlayers = ['BLUE', 'GREEN'];
        } else {
            this.logicVariation = this.gameVariation;
            this.activePlayers = data?.activePlayers;
            this.aiPlayers = [];
        }
        this.turnDuration = 15000; // 15 seconds
        
        // Safety fallback if data is missing or corrupted
        if (!Array.isArray(this.activePlayers) || (this.activePlayers && this.activePlayers.length === 0)) {
            this.activePlayers = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
        }
        this._lastSeenCardId = null;
    }

    preload() {
        this.load.image('game_bg', '/game_bg.png');
    }

    create() {
        const W = this.cameras.main.width;
        const H = this.cameras.main.height;
        const cx = W / 2;
        const cy = H / 2;
        
        // Background
        const bg = this.add.image(cx, cy, 'game_bg').setDepth(-2);
        const scaleX = W / bg.width;
        const scaleY = H / bg.height;
        bg.setScale(Math.max(scaleX, scaleY) || 1);
        
        // Dark overlay so the main playing board stands out clearly
        this.add.rectangle(0, 0, W, H, 0x000000, 0.3).setOrigin(0).setDepth(-1);

        // Validar activePlayers
        const validColors = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
        if (!Array.isArray(this.activePlayers)) this.activePlayers = validColors;
        this.activePlayers = this.activePlayers.filter(c => validColors.includes(c));
        if (this.activePlayers.length === 0) this.activePlayers = validColors;

        this.logic = new LudoLogic(this.activePlayers, this.logicVariation);
        this.ai = new LudoAI(this.logic);
        
        if (this.mode === 'IA') {
            // AI plays all colors except the one the human chose
            this.aiPlayers = this.activePlayers.filter(c => c !== this.playerColor);
        } else if (this.gameVariation !== 'TEAM_AI') {
            this.aiPlayers = [];
        }

        const baseBoardSize = 15 * BOARD_CONFIG.CELL_SIZE; // 600px
        
        // Calculate dynamic scale: allow 92% of screen width on small devices
        this.mainScale = Math.min(1, (W * 0.92) / baseBoardSize);
        this.pieceScale = this.mainScale * 1.17; // 10% reduction from 1.3
        // Also ensure it fits vertically
        if (H < baseBoardSize + 150) {
            this.mainScale = Math.min(this.mainScale, (H * 0.7) / baseBoardSize);
        }

        const scaledBoardSize = baseBoardSize * this.mainScale;
        this.boardX = (W - scaledBoardSize) / 2;
        this.boardY = (H - scaledBoardSize) / 2 - (20 * this.mainScale);
        this.diceY = this.boardY + scaledBoardSize + (50 * this.mainScale);

        this.drawBoard();
        if (this.gameVariation === 'LUCK') {
            this.drawChanceSquares();
        }
        this.createDiceUI();
        this.createPieces();
        this.updateStatusText();
        
        // Let's add an Exit Button
        const exitBtn = this.add.text(20, 20, '← Sair', {
            fontSize: '18px',
            fontFamily: 'Arial',
            fill: '#ffffff',
            backgroundColor: '#ff3333',
            padding: { x: 10, y: 5 }
        })
        .setInteractive({ useHandCursor: true })
        .setDepth(100) // Ensure it's above board elements
        .on('pointerdown', () => {
            if (this.online) this.online.leaveRoom(this.playerColor);
            this.scene.start('MenuScene');
        });

        // Create particle texture for victory
        if (!this.textures.exists('particle_dot')) {
            const dot = this.make.graphics({ x: 0, y: 0, add: false });
            dot.fillStyle(0xffffff, 1);
            dot.fillCircle(4, 4, 4);
            dot.generateTexture('particle_dot', 8, 8);
        }

        if (this.mode === 'ONLINE' && this.roomId) {
            this.online = new LudoOnline(this.roomId, (state) => this.onOnlineUpdate(state));
            this.online.joinRoom(this.playerColor);
            
            // SECURITY FALLBACK: Sync with server every 3 seconds in case Realtime fails
            this.syncTimer = this.time.addEvent({
                delay: 4000,
                callback: () => {
                    // S sincroniza se estiver em um estado estvel e no houver animao em curso
                    if (!this.isVisualAnimating && this.logic.gameState === 'WAITING_FOR_ROLL') {
                        this.online.syncWithServer();
                    }
                },
                loop: true
            });
        } else {
            this.checkAITurn();
        }

        this.isVisualAnimating = false;
        this.pendingOnlineState = null;
        this.startTurnTimer();
    }

    startTurnTimer() {
        if (this.turnTimer) this.turnTimer.remove();
        this.timeLeft = 7;
        
        const turnColor = this.logic.turn;
        const isAI = this.aiPlayers.includes(turnColor);
        // Only show if it's a local human or it's my turn online
        const isMyAction = !isAI && (this.mode !== 'ONLINE' || turnColor === this.playerColor);

        if (this.timerLabel) {
            this.timerLabel.setText('7');
            this.timerLabel.setVisible(isMyAction);
            this.timerLabel.setScale(this.mainScale);
        }

        this.turnTimer = this.time.addEvent({
            delay: 1000,
            repeat: 6,
            callback: () => {
                this.timeLeft--;
                this.updateStatusText();
                if (this.timerLabel.visible) {
                    this.timerLabel.setScale(this.mainScale * 1.3);
                    this.tweens.add({
                        targets: this.timerLabel,
                        scale: this.mainScale,
                        duration: 300,
                        ease: 'Back.easeOut'
                    });
                }
                if (this.timeLeft <= 0) {
                    console.log(`[Timer] Timeout for ${this.logic.turn}`);
                    this.handleTimeout();
                }
            }
        });
    }

    handleTimeout() {
        // Only trigger timeout if it's a human turn (Local or my turn Online)
        if (this.mode === 'ONLINE' && this.logic.turn !== this.playerColor) {
            // Master can only force timeout for AI, never for other humans
            if (this.isMaster() && this.aiPlayers.includes(this.logic.turn)) {
                // proceed
            } else {
                return;
            }
        }
        if (this.aiPlayers.includes(this.logic.turn) && this.mode !== 'ONLINE') return;

        this.showTemporaryMessage(this.logic.turn, 'Tempo Esgotado!\nIA assumindo...');
        this.clearHighlights();
        
        // Let the AI take over this specific turn
        this.time.delayedCall(1000, () => {
            if (this.logic.gameState === 'WAITING_FOR_ROLL') {
                const value = this.logic.rollDice();
                if (value) {
                    if (this.mode === 'ONLINE') {
                        this.online.updateGame(this.logic.turn, value, this.logic.pieces);
                    }
                    this.processRoll(value, true);
                }
            } else if (this.logic.gameState === 'WAITING_FOR_MOVE') {
                this.handleAIMove();
            } else if (this.logic.gameState === 'WAITING_FOR_SELECTION') {
                if (this.pendingSelection) {
                    const target = this.ai.decideTarget(this.logic.turn, this.pendingSelection.effectId);
                    this.executeSelection(target.color, target.index);
                }
            }
        });
    }


    onOnlineUpdate(state) {
        if (!state) return;

        if (this.isVisualAnimating) {
            console.log("[REALTIME] Busy animating. Queuing state update.");
            this.pendingOnlineState = state;
            return;
        }
        
        // Who initiated this state change?
        const isMyAction = (this.mode !== 'ONLINE' || this.logic.turn === this.playerColor);
        
        const isDifferentTurn = state.current_turn !== this.logic.turn;
        const isDifferentDice = state.last_dice_roll !== this.logic.diceRoll;
        
        // Find which piece moved (Filtering out _meta if present)
        let movedPiece = null;
        const colors = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
        for (const color of colors) {
            if (!state.pieces[color]) continue;
            for (let i = 0; i < 4; i++) {
                if (state.pieces[color][i] !== this.logic.pieces[color][i]) {
                    movedPiece = { color, index: i, oldPos: this.logic.pieces[color][i], newPos: state.pieces[color][i] };
                    break;
                }
            }
            if (movedPiece) break;
        }

        const isDifferentPieces = !!movedPiece;
        const hasCard = state.pieces._meta && state.pieces._meta.card;
        const localCardId = this._lastSeenCardId;
        const isNewCard = hasCard && state.pieces._meta.cardId !== localCardId;

        // If nothing changed, do nothing
        if (!isDifferentTurn && !isDifferentDice && !isDifferentPieces && !isNewCard) return;

        // Se estivermos em um estado sensvel (animando ou escolhendo), ignora o update do servidor
        // a menos que o turno tenha mudado drasticamente.
        if (this.isVisualAnimating || this.logic.gameState === 'WAITING_FOR_SELECTION' || this.logic.gameState === 'SYNCING') {
             if (isDifferentTurn && !isMyAction) {
                 this.finishOnlineSync(state);
             }
             return;
        }

        console.log(`[REALTIME] Syncing... Turn=${state.current_turn}, Dice=${state.last_dice_roll}`);
        // Handle Chance Card Animation for others
        if (isNewCard && !isMyAction) {
            this._lastSeenCardId = state.pieces._meta.cardId;
            const cardData = state.pieces._meta.card;
            
            // Check if this is a selection completion or initial draw
            if (state.pieces._meta.targetColor !== undefined) {
                 // Selection completed remotely
                 const meta = state.pieces._meta;
                 const preciseOldPos = this.logic.pieces[meta.targetColor][meta.targetIndex];
                 this.animatePath(meta.targetColor, meta.targetIndex, preciseOldPos, state.pieces[meta.targetColor][meta.targetIndex], () => {
                      this.finishOnlineSync(state);
                 });
                 return;
            }

            this.playChanceCardAnimation(state.pieces._meta.actorColor, state.pieces._meta.actorIndex, {newPos: state.pieces._meta.actorPos}, cardData);
            return; // playChanceCardAnimation will eventually sync state
        }

        this.logic.gameState = 'SYNCING';
        this.isVisualAnimating = true;

        // 1. Handle Dice Animation
        if (isDifferentDice && state.last_dice_roll > 0 && !isMyAction) {
            this.animateDice(state.last_dice_roll);
        }

        // 2. Handle Piece Movement Animation
        if (isDifferentPieces) {
             if (!isMyAction) {
                 this.logic.diceRoll = state.last_dice_roll;
                 this.animatePath(movedPiece.color, movedPiece.index, movedPiece.oldPos, movedPiece.newPos, () => {
                      this.finishOnlineSync(state);
                 });
             } else {
                 this.finishOnlineSync(state);
             }
        } else {
             if (isDifferentDice && state.last_dice_roll > 0 && !isMyAction) {
                  this.time.delayedCall(700, () => this.finishOnlineSync(state));
             } else {
                  this.finishOnlineSync(state);
             }
        }
    }

    finishOnlineSync(state) {
        this.logic.turn = state.current_turn;
        this.logic.diceRoll = state.last_dice_roll;
        
        // Filter out meta from pieces
        const cleanPieces = {};
        ['RED', 'BLUE', 'YELLOW', 'GREEN'].forEach(c => {
            if (state.pieces[c]) cleanPieces[c] = [...state.pieces[c]];
        });
        this.logic.pieces = cleanPieces;
        
        this.logic.gameState = (state.last_dice_roll === 0) ? 'WAITING_FOR_ROLL' : 'WAITING_FOR_MOVE';
        
        this.updateAllPiecePositions(true);
        if (this.logic.gameState === 'WAITING_FOR_ROLL') this.resetDice();
        
        this.updateStatusText();
        
        // Check for winner globally
        const winner = this.logic.checkWinner();
        if (winner) {
            this.handleVictory(winner);
            return;
        }

        this.startTurnTimer();
        this.releaseVisualLock();
        this.checkAITurn(); 
    }

    releaseVisualLock() {
        this.isVisualAnimating = false;
        if (this.pendingOnlineState) {
            console.log("[REALTIME] Releasing lock. Processing pending state.");
            const state = this.pendingOnlineState;
            this.pendingOnlineState = null;
            this.onOnlineUpdate(state);
        }
    }

    drawBoard() {
        const { CELL_SIZE } = BOARD_CONFIG;
        const graphics = this.add.graphics().setDepth(0);
        graphics.setPosition(this.boardX, this.boardY);
        graphics.setScale(this.mainScale);

        // Board Shadow
        graphics.fillStyle(0x000000, 0.4);
        graphics.fillRoundedRect(-8, -8, 15 * CELL_SIZE + 16, 15 * CELL_SIZE + 16, 20);

        // Dark Solid Base for the board (to make it readable even with transparency)
        graphics.fillStyle(0x222222, 0.5);
        graphics.fillRoundedRect(0, 0, 15 * CELL_SIZE, 15 * CELL_SIZE, 15);

        // Base Board fill (White background) - Added transparency
        graphics.fillStyle(0xffffff, 0.5);
        graphics.fillRoundedRect(0, 0, 15 * CELL_SIZE, 15 * CELL_SIZE, 15);

        for (let x = 0; x < 15; x++) {
            for (let y = 0; y < 15; y++) {
                const isVerticalPath = (x >= 6 && x <= 8);
                const isHorizontalPath = (y >= 6 && y <= 8);
                if (!isVerticalPath && !isHorizontalPath) continue;
                if (x >= 6 && x <= 8 && y >= 6 && y <= 8) continue; // center

                let fillCol = 0xffffff; // default white path
                let isHomePath = false;
                let homeColor = null;

                // Safe spots (5 houses before each exit)
                const isSafe = (x === 8 && y === 12) || (x === 2 && y === 8) || (x === 6 && y === 2) || (x === 12 && y === 6);
                if (isSafe) fillCol = 0xb0b0b0; // Medium gray

                if (x === 7 && y >= 9 && y <= 13) { fillCol = DARK_COLORS.RED; isHomePath = true; homeColor = "RED"; }
                else if (y === 7 && x >= 1 && x <= 5) { fillCol = DARK_COLORS.BLUE; isHomePath = true; homeColor = "BLUE"; }
                else if (x === 7 && y >= 1 && y <= 5) { fillCol = DARK_COLORS.YELLOW; isHomePath = true; homeColor = "YELLOW"; }
                else if (y === 7 && x >= 9 && x <= 13) { fillCol = DARK_COLORS.GREEN; isHomePath = true; homeColor = "GREEN"; }
                
                const cx = x * CELL_SIZE + 2;
                const cy = y * CELL_SIZE + 2;
                const cw = CELL_SIZE - 4;

                // Cell base
                graphics.fillStyle(fillCol, 1);
                graphics.fillRoundedRect(cx, cy, cw, cw, 8);
                
                // Border light - Darker for white cells
                const borderAlpha = fillCol === 0xffffff ? 0.6 : 0.4;
                const borderCol = fillCol === 0xffffff ? 0x000000 : 0x222222;
                graphics.lineStyle(1, borderCol, borderAlpha); 
                graphics.strokeRoundedRect(cx, cy, cw, cw, 6);

                // Arrows for entry
                if (x === 7 && y === 14) this.drawArrow(graphics, cx + cw/2, cy + cw/2, 'UP', COLORS.RED);
                else if (x === 0 && y === 7) this.drawArrow(graphics, cx + cw/2, cy + cw/2, 'RIGHT', COLORS.BLUE);
                else if (x === 7 && y === 0) this.drawArrow(graphics, cx + cw/2, cy + cw/2, 'DOWN', COLORS.YELLOW);
                else if (x === 14 && y === 7) this.drawArrow(graphics, cx + cw/2, cy + cw/2, 'LEFT', COLORS.GREEN);

                // Safe paths or star points
                if (x === 6 && y === 13) this.drawNeonCell(graphics, cx, cy, cw, COLORS.RED);
                else if (x === 1 && y === 6) this.drawNeonCell(graphics, cx, cy, cw, COLORS.BLUE);
                else if (x === 8 && y === 1) this.drawNeonCell(graphics, cx, cy, cw, COLORS.YELLOW);
                else if (x === 13 && y === 8) this.drawNeonCell(graphics, cx, cy, cw, COLORS.GREEN);
                
                // Home paths neon trails
                if (isHomePath) {
                    const c = COLORS[homeColor];
                    // Outer glow
                    graphics.lineStyle(2, c, 0.6);
                    graphics.strokeRoundedRect(cx + 4, cy + 4, cw - 8, cw - 8, 4);
                }
            }
        }

        this.drawBase(graphics, 0, 0, COLORS.BLUE, 'BLUE');
        this.drawBase(graphics, 9 * CELL_SIZE, 0, COLORS.YELLOW, 'YELLOW');
        this.drawBase(graphics, 0, 9 * CELL_SIZE, COLORS.RED, 'RED');
        this.drawBase(graphics, 9 * CELL_SIZE, 9 * CELL_SIZE, COLORS.GREEN, 'GREEN');

        if (this.gameVariation === 'TEAM') {
            const addTeamText = (bx, by, textStr, colorHex) => {
                const bS = 6 * CELL_SIZE;
                this.add.text(this.boardX + (bx + bS/2) * this.mainScale, this.boardY + (by + 25) * this.mainScale, textStr, {
                    fontSize: `${16 * this.mainScale}px`, fontFamily: 'Arial Black', fill: colorHex, alpha: 0.65,
                    shadow: { offsetX: 0, offsetY: 0, color: '#000', blur: 4, stroke: true, fill: true }
                }).setOrigin(0.5).setDepth(1);
            };
            
            // Team 1: RED (bottom-left) and YELLOW (top-right)
            addTeamText(0, 9 * CELL_SIZE, 'TIME 1 - DUPLA DOURADA', '#ffbbbb'); // RED
            addTeamText(9 * CELL_SIZE, 0, 'TIME 1 - DUPLA DOURADA', '#ffffbb'); // YELLOW

            // Team 2: BLUE (top-left) and GREEN (bottom-right)
            addTeamText(0, 0, 'TIME 2 - DUPLA ÁGUA', '#bbbbff'); // BLUE
            addTeamText(9 * CELL_SIZE, 9 * CELL_SIZE, 'TIME 2 - DUPLA ÁGUA', '#bbffbb'); // GREEN
        }

        // Complex Starburst Central Area
        this.drawCentralStarburst(graphics);
    }

    drawArrow(g, x, y, direction, color) {
        g.fillStyle(color, 1);
        g.lineStyle(1, 0xffffff, 1);
        const s = 10;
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

    drawNeonCell(graphics, x, y, size, color) {
        graphics.lineStyle(3, color, 1);
        graphics.strokeRoundedRect(x, y, size, size, 8);
        graphics.fillStyle(color, 0.2);
        graphics.fillRoundedRect(x, y, size, size, 8);
    }

    drawCentralStarburst(graphics) {
        const { CELL_SIZE } = BOARD_CONFIG;
        const cx = 7.5 * CELL_SIZE;
        const cy = 7.5 * CELL_SIZE;
        const size = 3 * CELL_SIZE;
        const startX = 6 * CELL_SIZE;
        const startY = 6 * CELL_SIZE;

        // Dark background for central finishing area
        graphics.fillStyle(0x000000, 0.75);
        graphics.fillRect(startX, startY, size, size);

        // Draw colored triangles without white lines
        const drawShard = (c, p1x, p1y, p2x, p2y) => {
            graphics.fillStyle(c, 0.4);
            graphics.fillTriangle(p1x, p1y, p2x, p2y, cx, cy);
            graphics.lineStyle(2, c, 1);
            graphics.strokeTriangle(p1x, p1y, p2x, p2y, cx, cy);
        };

        drawShard(COLORS.BLUE, startX, startY, startX, startY + size);
        drawShard(COLORS.YELLOW, startX, startY, startX + size, startY);
        drawShard(COLORS.GREEN, startX + size, startY, startX + size, startY + size);
        drawShard(COLORS.RED, startX, startY + size, startX + size, startY + size);
    }

    drawBase(graphics, x, y, color, colorName) {
        const isActive = this.activePlayers.includes(colorName);
        const baseAlpha = isActive ? 1 : 0.25;
        const size = 6 * BOARD_CONFIG.CELL_SIZE;
        const baseCx = x + size / 2;
        const baseCy = y + size / 2;

        // Neon Vibrant Frame (Border)
        graphics.lineStyle(6, color, 0.3 * baseAlpha);
        graphics.strokeRoundedRect(x + 4, y + 4, size - 8, size - 8, 20);
        graphics.lineStyle(3, color, baseAlpha);
        graphics.strokeRoundedRect(x + 4, y + 4, size - 8, size - 8, 20);
        graphics.lineStyle(1.5, 0xffffff, 0.8 * baseAlpha);
        graphics.strokeRoundedRect(x + 6, y + 6, size - 12, size - 12, 18);

        // Main colored area (Colored like the start squares)
        graphics.fillStyle(color, 0.15 * baseAlpha);
        graphics.fillRoundedRect(x + 10, y + 10, size - 20, size - 20, 16);

        // Internal moldura (dark player color) - Much thicker to fill the gap
        graphics.lineStyle(18, DARK_COLORS[colorName], baseAlpha);
        graphics.strokeRoundedRect(x + 16, y + 16, size - 32, size - 32, 14);

        // Light Shine (Glossy effect)
        graphics.lineStyle(2, 0xffffff, 0.25 * baseAlpha);
        graphics.strokeRoundedRect(x + 12, y + 12, size - 24, size - 24, 16);

        // Internal Shadow (Depth effect)
        graphics.lineStyle(2, 0x000000, 0.4 * baseAlpha);
        graphics.strokeRoundedRect(x + 22, y + 22, size - 44, size - 44, 12);

        // Extra internal hint of color (Lighter area inside the dark frame)
        graphics.fillStyle(color, 0.2 * baseAlpha);
        graphics.fillRoundedRect(x + 20, y + 20, size - 40, size - 40, 12);

        // Spots area highlight (clear vibrant neon)
        graphics.lineStyle(2, color, 0.8 * baseAlpha);
        graphics.strokeRoundedRect(x + 30, y + 30, size - 60, size - 60, 10);

        const offset = BOARD_CONFIG.CELL_SIZE; // Exactly 1 cell away from center (40px)
        const spots = [
            {cx: baseCx - offset, cy: baseCy - offset},
            {cx: baseCx + offset, cy: baseCy - offset},
            {cx: baseCx - offset, cy: baseCy + offset},
            {cx: baseCx + offset, cy: baseCy + offset}
        ];
        
        spots.forEach(spot => {
            // Dark filled circle in player's color
            graphics.fillStyle(DARK_COLORS[colorName], baseAlpha);
            graphics.fillCircle(spot.cx, spot.cy, 15); // +15% from 13
            
            // Neon accent border
            graphics.lineStyle(2, color, baseAlpha);
            graphics.strokeCircle(spot.cx, spot.cy, 15);
            graphics.lineStyle(1, 0xffffff, 0.5 * baseAlpha);
            graphics.strokeCircle(spot.cx, spot.cy, 13); // +15% from 11
        });
    }

    drawChanceSquares() {
        const CHANCE_SQUARES = [4, 11, 17, 24, 30, 37, 43, 50];
        CHANCE_SQUARES.forEach(g => {
            const pos = g + 1; 
            const vis = this.getVisualPosition('RED', pos, 0);
            
            const icon = this.add.text(vis.x, vis.y, '?', {
                fontSize: `${22 * this.mainScale}px`,
                fontFamily: 'Arial Black',
                fill: '#FFF600',
                stroke: '#000000',
                strokeThickness: 5,
                shadow: { offsetX: 0, offsetY: 0, color: '#000', blur: 5, fill: true }
            }).setOrigin(0.5).setDepth(3);

            this.tweens.add({ targets: icon, y: vis.y - 6 * this.mainScale, duration: 1000, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
            this.tweens.add({ targets: icon, scaleX: 0.8, duration: 600, yoyo: true, repeat: -1 });
        });
    }

    createDiceUI() {
        const boardSize = 600 * this.mainScale;
        const vPad = 55 * this.mainScale; // Vertical padding (outside top/bottom)
        const hOffset = 38 * this.mainScale; // Horizontal offset from board edge
        
        // Positions aligned with board horizontal limits
        this.dicePositions = {
            RED:    { x: this.boardX + hOffset,             y: this.boardY + boardSize + vPad },
            BLUE:   { x: this.boardX + hOffset,             y: this.boardY - vPad },
            YELLOW: { x: this.boardX + boardSize - hOffset, y: this.boardY - vPad },
            GREEN:  { x: this.boardX + boardSize - hOffset, y: this.boardY + boardSize + vPad }
        };

        // UI Label Offsets (relative to Dice Center)
        this.timerOffsets = {
            RED:    { x: 50 * this.mainScale,  y: 0, align: 'left' },
            BLUE:   { x: 50 * this.mainScale,  y: 0, align: 'left' },
            YELLOW: { x: -50 * this.mainScale, y: 0, align: 'right' },
            GREEN:  { x: -50 * this.mainScale, y: 0, align: 'right' }
        };

        this.diceUI = {};

        ['RED', 'BLUE', 'YELLOW', 'GREEN'].forEach(color => {
            const pos = this.dicePositions[color];
            const container = this.add.container(pos.x, pos.y).setDepth(20);
            container.setScale(this.mainScale);
            
            // Dice Shadow
            const shadow = this.add.ellipse(0, 25, 50, 15, 0x000000, 0.3);
            
            // White Dice Body (Ensuring pure white)
            const diceBg = this.add.graphics();
            diceBg.fillStyle(0xffffff, 1);
            diceBg.fillRoundedRect(-30, -30, 60, 60, 12);
            diceBg.lineStyle(2, 0xdddddd, 1); 
            diceBg.strokeRoundedRect(-30, -30, 60, 60, 12);
            
            // Inner depth
            diceBg.fillStyle(0xeeeeee, 1);
            diceBg.fillRoundedRect(22, -24, 6, 50, 4);
            diceBg.fillRoundedRect(-24, 22, 50, 6, 4);

            const diceText = this.add.text(0, 0, 'GIRAR', { 
                fontSize: '12px', fill: '#888', fontWeight: 'bold' 
            }).setOrigin(0.5);

            // Dice border highlight (Removed padding)
            const highlight = this.add.graphics();
            highlight.lineStyle(6, COLORS[color], 1); 
            highlight.strokeRoundedRect(-30, -30, 60, 60, 12);
            
            // Add a subtle bloom effect (Glow) - Now behind the dice
            const glow = this.add.graphics();
            glow.fillStyle(COLORS[color], 0.3);
            glow.fillRoundedRect(-33, -33, 66, 66, 14);
            glow.setName('glow');
            glow.setVisible(false);
            
            highlight.setVisible(false);
            highlight.setName('highlight');

            const face = this.add.graphics();
            
            // Moved glow to before diceBg so it doesn't tint the white body
            container.add([shadow, glow, diceBg, highlight, diceText, face]);
            
            const hitArea = new Phaser.Geom.Rectangle(-30, -30, 60, 60);
            container.setInteractive(hitArea, Phaser.Geom.Rectangle.Contains, { useHandCursor: true });
            
            container.on('pointerdown', () => this.handleRoll());

            this.diceUI[color] = { container, diceText, face, highlight, shadow };
        });

        // Board Border Graphic
        this.boardBorder = this.add.graphics().setDepth(5);
        this.boardBorder.setPosition(this.boardX, this.boardY);

        // UI Container for Timer + Status
        this.statusContainer = this.add.container(0, 0).setDepth(100);

        this.statusTextLabel = this.add.text(0, 0, 'GIRAR', {
            fontSize: `${18 * this.mainScale}px`,
            fontFamily: 'Arial Black',
            fill: '#ffffff',
            stroke: '#000',
            strokeThickness: 3
        }).setOrigin(0.5);

        this.timerLabel = this.add.text(0, 0, '07', {
            fontSize: `${36 * this.mainScale}px`,
            fontFamily: 'Arial Black',
            fill: '#ffffff',
            stroke: '#000000',
            strokeThickness: 5
        }).setOrigin(0.5);

        this.statusContainer.add([this.statusTextLabel, this.timerLabel]);
        this.statusContainer.setVisible(false);
    }

    resetDice() {
        ['RED', 'BLUE', 'YELLOW', 'GREEN'].forEach(color => {
            const ui = this.diceUI[color];
            ui.diceText.setText('GIRAR').setVisible(true);
            ui.face.clear();
            ui.container.angle = 0;
            ui.container.setScale(this.mainScale);
            ui.shadow.setScale(1);
            ui.shadow.setAlpha(0.3);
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
        
        ui.face.fillStyle(0x222222, 1);
        const positions = [];
        
        if (value === 1 || value === 3 || value === 5) positions.push({x:0, y:0});
        if (value > 1) { positions.push({x:-14, y:-14}); positions.push({x:14, y:14}); }
        if (value > 3) { positions.push({x:14, y:-14}); positions.push({x:-14, y:14}); }
        if (value === 6) { positions.push({x:-14, y:0}); positions.push({x:14, y:0}); }
        
        positions.forEach(p => ui.face.fillCircle(p.x, p.y, 6));
    }

    handleRoll() {
        if (this.isVisualAnimating) return;

        if (this.mode === 'ONLINE') {
            if (this.logic.turn !== this.playerColor || this.logic.gameState !== 'WAITING_FOR_ROLL') return;
        } else if (this.aiPlayers.includes(this.logic.turn) || this.logic.gameState !== 'WAITING_FOR_ROLL') {
            return;
        }

        this.isVisualAnimating = true;
        // Bloqueio físico imediato para evitar spam de eventos
        this.diceUI[this.logic.turn].container.disableInteractive();

        const value = this.logic.rollDice();
        if (value) {
            if (this.mode === 'ONLINE') {
                this.online.updateGame(this.logic.turn, value, this.logic.pieces);
            }
            this.processRoll(value);
        }
    }

    processRoll(value, forceAI = false) {
        this.updateStatusText();
        this.animateDice(value);
        
        // Match the faster dice animation (600ms stop + 50ms buffer)
        this.time.delayedCall(650, () => {
            if (this.logic.consecutiveSixes >= 3) {
                this.showTemporaryMessage(this.logic.turn, 'Perdeu a vez\n(3 seis)!');
                this.time.delayedCall(1500, () => {
                    this.clearHighlights();
                    this.resetDice();
                    this.goToNextTurn();
                });
                return;
            }

            if (!this.logic.canAnyPieceMove()) {
                this.showTemporaryMessage(this.logic.turn, 'Sem\njogadas!');
                this.time.delayedCall(1500, () => {
                    this.clearHighlights();
                    this.resetDice();
                    this.goToNextTurn();
                });
                return;
            }

            // AI/Force Auto-move
            const isAI = this.aiPlayers.includes(this.logic.turn);
            if (forceAI || isAI) {
                // No modo online, APENAS o Master dispara o movimento da IA
                if (this.mode === 'ONLINE' && !this.isMaster()) {
                    console.log("[Online] Sou cliente, aguardando movimento da IA vindo do Master...");
                    return;
                }
                this.time.delayedCall(600, () => this.handleAIMove());
            } else {
                this.releaseVisualLock(); // Release for human to pick piece
                this.highlightPossibleMoves();
            }
        });
    }

    animateDice(value) {
        const color = this.logic.turn;
        const ui = this.diceUI[color];
        
        ui.diceText.setVisible(false);
        ui.face.clear();

        // 1. Subtle jump and single spin
        this.tweens.add({
            targets: ui.container,
            y: this.dicePositions[color].y - (15 * this.mainScale), 
            scaleX: this.mainScale * 1.1, // Increased scale for more vibrancy
            scaleY: this.mainScale * 1.1, // Increased scale for more vibrancy
            angle: 360, 
            duration: 225, // 25% Faster
            yoyo: true,
            ease: 'Sine.easeOut'
        });

        // 2. Shrink shadow
        this.tweens.add({
            targets: ui.shadow,
            scaleX: 0.6,
            scaleY: 0.6,
            alpha: 0.1,
            duration: 225, // 25% Faster
            yoyo: true,
            ease: 'Sine.easeOut'
        });

        // 3. Rapidly change faces
        let rollVal = 1;
        const rollTimer = this.time.addEvent({
            delay: 30, // Faster face changes
            callback: () => {
                rollVal = (rollVal % 6) + 1;
                this.drawDiceFace(rollVal, color);
            },
            loop: true
        });

        this.time.delayedCall(600, () => {
            rollTimer.remove();
            ui.container.angle = 0;
            this.drawDiceFace(value, color);
            
            this.tweens.add({
                targets: ui.container,
                y: this.dicePositions[color].y + (3 * this.mainScale),
                duration: 60,
                yoyo: true,
                ease: 'Sine.easeInOut'
            });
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
            const isActive = this.activePlayers.includes(color);
            this.pieceSprites[color] = this.logic.pieces[color].map((pos, i) => {
                const vis = this.getVisualPosition(color, pos, i);
                const container = this.add.container(vis.x, vis.y);
                container.setScale(this.pieceScale);
                container.setVisible(isActive); // Only show pieces for active players
                
                // Highlight Glow
                const glow = this.add.circle(0, 0, 20, 0xffffff, 0);
                glow.setStrokeStyle(4, 0xffffff);
                glow.setName('glow');
                
                // Drop shadow
                const shadow = this.add.ellipse(0, 10, 24, 12, 0x000000, 0.3);
                
                // Pawn body graphics
                const body = this.add.graphics();
                body.fillStyle(COLORS[color], 1);
                body.lineStyle(2, 0x000000, 0.5);
                
                // Base of pawn
                body.fillEllipse(0, 6, 20, 10);
                body.strokeEllipse(0, 6, 20, 10);
                
                // Middle body
                body.beginPath();
                body.moveTo(-9, 6);
                body.lineTo(-4, -10);
                body.lineTo(4, -10);
                body.lineTo(9, 6);
                body.closePath();
                body.fillPath();
                body.strokePath();
                
                // Pawn head
                body.fillCircle(0, -13, 8);
                body.strokeCircle(0, -13, 8);
                
                // 3D glow/reflection on top left
                const highlight = this.add.circle(-3, -15, 3, 0xffffff, 0.5);
                
                // Overlap badge
                const badgeBg = this.add.circle(10, -18, 9, 0x000000, 0.8).setName('badgeBg').setVisible(false);
                const badgeTx = this.add.text(10, -18, '2', { fontSize: '11px', fill: '#fff' }).setOrigin(0.5).setName('badgeTx').setVisible(false);

                container.add([glow, shadow, body, highlight, badgeBg, badgeTx]);
                container.setDepth(10);
                container.setInteractive(new Phaser.Geom.Circle(0, 0, 15), Phaser.Geom.Circle.Contains);
                container.on('pointerdown', () => this.handlePieceClick(color, i));
                
                return container;
            });
        });
    }

    highlightPossibleMoves() {
        if (this.aiPlayers.includes(this.logic.turn)) return;
        const effectiveTurn = this.logic.getEffectiveTurn();
        this.logic.pieces[effectiveTurn].forEach((pos, i) => {
            if (this.logic.canMovePiece(i, effectiveTurn)) {
                const container = this.pieceSprites[effectiveTurn][i];
                const glow = container.getByName('glow');
                if (glow) {
                    glow.setAlpha(1);
                    this.tweens.add({
                        targets: glow,
                        scale: 1.3, // Increased scale 
                        alpha: 0.3,
                        duration: 600,
                        yoyo: true,
                        repeat: -1
                    });
                }
            }
        });
    }

    clearHighlights() {
        ['RED', 'BLUE', 'YELLOW', 'GREEN'].forEach(color => {
            this.pieceSprites[color].forEach(container => {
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
        if (this.isVisualAnimating) return;
        
        // Se estiver aguardando seleo de carta, permite clicar em qualquer cor vlida
        if (this.logic.gameState === 'WAITING_FOR_SELECTION') {
            this.executeSelection(color, index);
            return;
        }

        const effectiveTurn = this.logic.getEffectiveTurn();
        
        // Filtro de turno online/IA
        if (this.mode === 'ONLINE') {
            if (this.logic.turn !== this.playerColor) return;
            // No online, s posso mover minhas prprias peas ou do meu parceiro (se for TEAM)
            if (effectiveTurn !== color) return;
        } else {
            if (this.aiPlayers.includes(this.logic.turn)) return;
            if (effectiveTurn !== color) return;
        }
        
        if (this.logic.gameState !== 'WAITING_FOR_MOVE') return;
        if (!this.logic.canMovePiece(index, effectiveTurn)) return;

        this.executeMove(color, index);
    }

    executeSelection(color, index) {
        if (!this.pendingSelection) return;
        
        // Validation logic
        const { effectId, actorColor } = this.pendingSelection;
        const players = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
        const isMe = color === actorColor;
        const isFriendly = this.logic.gameVariation === 'TEAM' && color === this.logic.getTeammate(actorColor);
        const isOpponent = !isMe && !isFriendly;

        let valid = false;
        if (effectId === 'SELECT_MY_START_OR_6' && isMe) valid = true;
        if (effectId.startsWith('SELECT_OPP_') && isOpponent) valid = true;

        if (!valid) return;

        // Clear highlights
        this.clearHighlights();
        
        const result = this.logic.applySelectionEffect(color, index, effectId);
        const effectData = { ...this.pendingSelection, targetColor: color, targetIndex: index };
        this.pendingSelection = null;
        this.logic.gameState = 'SYNCING';
        this.isVisualAnimating = true;

        if (this.mode === 'ONLINE') {
            // Tell others about the selection
            const piecesWithMeta = { ...this.logic.pieces, _meta: { ...effectData, cardId: Date.now() + 1 } };
            this.online.updateGame(this.logic.turn, 0, piecesWithMeta);
        }

        this.updateAllPiecePositions(false, color, index);
        this.animatePath(color, index, result.oldPos, result.newPos, () => {
             if (result.captured && result.captured.length > 0) {
                 this.animateCaptures(result.captured, () => this.finalizeTurn(result));
             } else {
                 this.finalizeTurn(result);
             }
        });
    }

    executeMove(color, index) {
        this.clearHighlights();
        const oldLogPos = this.logic.pieces[color][index];
        const result = this.logic.movePiece(index, color);
        
        if (result && result.success) {
            this.logic.gameState = 'SYNCING'; // Bloqueia interações durante a animação
            if (this.mode === 'ONLINE') {
                // Stage 2: Tell others piece is moving, but KEEP current turn
                // This prevents the "jumping turn" bug
                this.online.updateGame(this.logic.turn, 0, this.logic.pieces);
            }
            this.updateAllPiecePositions(false, color, index);

            this.isVisualAnimating = true;
            this.animatePath(color, index, result.oldPos, result.newPos, () => {
                if (result.isChance) {
                    this.playChanceCardAnimation(color, index, result);
                } else if (result.captured && result.captured.length > 0) {
                    this.animateCaptures(result.captured, () => this.finalizeTurn(result));
                } else {
                    this.updateAllPiecePositions(false);
                    this.finalizeTurn(result);
                }
            });
        }
    }

    animateCaptures(captured, onComplete, isRemote = false) {
        this.cameras.main.shake(150, 0.015);
        let animationsDone = 0;
        
        captured.forEach(cap => {
            const capSprite = this.pieceSprites[cap.color][cap.index];
            this.tweens.add({
                targets: capSprite,
                alpha: 0,
                scale: this.pieceScale * 2,
                duration: 600,
                ease: 'Power2',
                onComplete: () => {
                    this.updateAllPiecePositions(true);
                    this.tweens.add({
                        targets: capSprite,
                        alpha: 1,
                        scale: this.pieceScale,
                        duration: 400,
                        onComplete: () => {
                            animationsDone++;
                            if (animationsDone === captured.length && onComplete) onComplete();
                        }
                    });
                }
            });
        });
        
        if (captured.length === 0 && onComplete) onComplete(); 
    }

    finalizeTurn(result, isRemote = false) {
        const winner = this.logic.checkWinner();
        
        if (this.mode === 'ONLINE' && !isRemote) {
             const nextTurn = result.shouldNextTurn ? this.logic.getNextTurn() : this.logic.turn;
             // S enviamos a atualizao para o servidor se ns fomos o autor da ao
             this.online.updateGame(nextTurn, 0, this.logic.pieces);
        }

        if (winner) return this.handleVictory(winner);

        // Reset roll locally immediately
        this.logic.diceRoll = 0;

        if (result.shouldNextTurn) {
            const currentTurn = this.logic.turn;
            // Keep the game LOCKED (SYNCING) during the transition delay
            this.logic.gameState = 'SYNCING';
            this.isVisualAnimating = true;
            this.time.delayedCall(800, () => {
                 // No modo online, s avanamos localmente se o turno ainda no mudou via rede
                 if (this.mode !== 'ONLINE' || this.logic.turn === currentTurn) {
                     this.logic.nextTurn();
                     this.resetDice();
                     this.updateStatusText();
                     this.startTurnTimer();
                     this.releaseVisualLock();
                     this.checkAITurn();
                 } else {
                     this.releaseVisualLock();
                 }
            });
        } else {
            // It's an extra turn for the same player, we can unlock now
            this.time.delayedCall(500, () => {
                this.logic.gameState = 'WAITING_FOR_ROLL';
                this.resetDice();
                this.updateStatusText();
                this.startTurnTimer();
                this.releaseVisualLock();
                this.checkAITurn();
            });
        }
    }

    playChanceCardAnimation(color, index, originalResult, remoteCard = null) {
        const cx = this.cameras.main.centerX;
        const cy = this.cameras.main.centerY;
        const cardData = remoteCard || this.logic.drawChanceCard();
        const isRemote = !!remoteCard;
        
        // Sync card for others if we are the actor
        if (this.mode === 'ONLINE' && !isRemote) {
            const piecesWithMeta = { 
                ...this.logic.pieces, 
                _meta: { 
                    card: cardData, 
                    cardId: Date.now(), 
                    actorColor: color, 
                    actorIndex: index,
                    actorPos: originalResult.newPos
                } 
            };
            this.online.updateGame(this.logic.turn, 0, piecesWithMeta);
        }

        const isSelection = cardData.id.startsWith('SELECT_');
        const isBadLuck = cardData.id === 'BASE' || cardData.id.startsWith('BACK_');
        
        // Colors for different themes
        let themeColor = 0x2196F3; // Default Blue
        if (isSelection) themeColor = 0xFFD700; // Gold for choice
        if (isBadLuck) themeColor = 0xFF3333; // Red for bad luck
        if (cardData.id === 'BACK_6') themeColor = 0x444444; // Dark for Pit

        const cardCont = this.add.container(cx, cy).setDepth(2000).setScale(0);
        
        // Block interaction
        const bgOverlay = this.add.rectangle(0, 0, 4000, 4000, 0x000000, 0.7).setInteractive();
        
        // Card Body with Glassmorphism effect
        const cardBg = this.add.graphics();
        
        // Shadow
        cardBg.fillStyle(0x000000, 0.4);
        cardBg.fillRoundedRect(-145, -195, 304, 404, 22);

        // Main Surface
        cardBg.fillStyle(0x1a1a2e, 0.95);
        cardBg.fillRoundedRect(-150, -200, 300, 400, 20);
        
        // Animated Border
        cardBg.lineStyle(4, themeColor, 0.8);
        cardBg.strokeRoundedRect(-150, -200, 300, 400, 20);
        
        // Upper accent
        cardBg.fillStyle(themeColor, 0.2);
        cardBg.fillRoundedRect(-150, -200, 300, 80, { tl: 20, tr: 20, bl: 0, br: 0 });

        const title = this.add.text(0, -160, cardData.label, {
            fontSize: '24px', fontFamily: 'Arial Black', fill: '#ffffff',
            stroke: '#000', strokeThickness: 4
        }).setOrigin(0.5);
        
        // Emoji/Icon Placeholder
        let iconEmoji = "🎲";
        if (cardData.id === 'SELECT_OPP_BASE') iconEmoji = "🔥";
        if (cardData.id === 'BACK_6') iconEmoji = "🕳️";
        if (cardData.id === 'BASE') iconEmoji = "☠️";
        if (cardData.id.startsWith('FORWARD_')) iconEmoji = "🏃";
        if (isSelection && cardData.id !== 'SELECT_OPP_BASE') iconEmoji = "✨";

        const iconText = this.add.text(0, -60, iconEmoji, { fontSize: '80px' }).setOrigin(0.5);

        const desc = this.add.text(0, 60, cardData.desc, {
            fontSize: '24px', fontFamily: 'Arial', fill: '#ffffff', 
            align: 'center', wordWrap: { width: 250 }, fontStyle: 'bold'
        }).setOrigin(0.5);

        const tapMsg = this.add.text(0, 160, 'AGUARDE...', {
            fontSize: '14px', fontFamily: 'Arial', fill: themeColor, fontStyle: 'bold'
        }).setOrigin(0.5);
        
        cardCont.add([bgOverlay, cardBg, title, iconText, desc, tapMsg]);
        
        // Entrance Animation
        this.add.tween({ 
            targets: cardCont, 
            scale: 1, 
            duration: 600, 
            ease: 'Back.easeOut' 
        });

        // Floating Animation
        this.add.tween({
            targets: [cardBg, title, iconText, desc],
            y: '-=10',
            duration: 1500,
            yoyo: true,
            repeat: -1,
            ease: 'Sine.easeInOut'
        });
        
        this.time.delayedCall(2200, () => {
             bgOverlay.disableInteractive();
             this.add.tween({ targets: cardCont, scale: 0, alpha: 0, duration: 400, ease: 'Back.easeIn', onComplete: () => {
                  cardCont.destroy();
                  
                  const isSelectionCard = cardData.id.startsWith('SELECT_');
                   
                   if (isSelectionCard) {
                       if (isRemote) {
                           this.logic.gameState = 'SYNCING';
                           this.showTemporaryMessage(color, 'Aguardando seleção...');
                       } else if (this.aiPlayers.includes(this.logic.turn)) {
                           const target = this.ai.decideTarget(this.logic.turn, cardData.id);
                           this.pendingSelection = { effectId: cardData.id, actorColor: color };
                           this.executeSelection(target.color, target.index);
                       } else {
                           this.logic.gameState = 'WAITING_FOR_SELECTION';
                           this.releaseVisualLock();
                           this.pendingSelection = { effectId: cardData.id, actorColor: color };
                           this.highlightSelectionTargets(cardData.id, color);
                           this.showTemporaryMessage(color, 'Selecione um oponente!');
                       }
                       return;
                   }

                   const chanceResult = this.logic.applyChanceEffect(color, index, cardData.id);
                   chanceResult.isChanceResolved = true; 
                   
                   this.updateAllPiecePositions(false, color, index);
                  
                  this.animatePath(color, index, originalResult.newPos, chanceResult.newPos, () => {
                        if (chanceResult.captured && chanceResult.captured.length > 0) {
                             this.animateCaptures(chanceResult.captured, () => this.finalizeTurn(chanceResult, isRemote), isRemote);
                        } else {
                             this.updateAllPiecePositions(false);
                             this.finalizeTurn(chanceResult, isRemote);
                        }
                  });
             }});
        });
    }

    handleVictory(winner) {
        const cx = this.cameras.main.centerX;
        const cy = this.cameras.main.centerY;
        const boardSize = 600 * this.mainScale;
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
        maskShape.fillRect(cx - boardSize/2, cy - boardSize/2, boardSize, boardSize);
        const boardMask = maskShape.createGeometryMask();

        // 2. Victory Container (All victory elements will be here)
        const vicContainer = this.add.container(0, 0).setDepth(1000);
        vicContainer.setMask(boardMask);

        // 3. Dark Overlay
        const overlay = this.add.graphics();
        overlay.fillStyle(0x000000, 0.7); // Darken the board
        overlay.fillRect(cx - boardSize/2, cy - boardSize/2, boardSize, boardSize);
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
            if (this.mode === 'ONLINE') {
                this.online.leaveRoom(this.playerColor);
            }
            this.scene.start('MenuScene');
        });
    }

    animatePath(color, index, oldPos, newPos, onComplete) {
        if (oldPos === newPos) {
            if (onComplete) onComplete();
            return;
        }

        const sprite = this.pieceSprites[color][index];
        this.children.bringToTop(sprite);

        // Movement from base (0) to start (1)
        if (oldPos === 0 && newPos !== 0) {
            const pos = this.getVisualPosition(color, newPos, index);
            this.tweens.add({
                targets: sprite,
                x: pos.x,
                y: pos.y,
                duration: 400,
                ease: 'Back.easeOut',
                onComplete: onComplete
            });
            return;
        }

        // Movement back to base (pos 0)
        if (newPos === 0) {
            const pos = this.getVisualPosition(color, 0, index);
            this.tweens.add({
                targets: sprite,
                x: pos.x,
                y: pos.y,
                scale: this.pieceScale,
                duration: 600,
                ease: 'Power2',
                onComplete: onComplete
            });
            return;
        }

        // Step-by-step movement
        const pathCoords = [];
        const step = oldPos < newPos ? 1 : -1;
        for (let p = oldPos + step; step > 0 ? p <= newPos : p >= newPos; p += step) {
            pathCoords.push(this.getVisualPosition(color, p, index));
        }

        const chainTweens = [];
        pathCoords.forEach(target => {
            // Jump Up
            chainTweens.push({
                x: target.x,
                y: target.y - 12, // More visible jump
                duration: 80,
                ease: 'Sine.easeOut'
            });
            // Land Down
            chainTweens.push({
                x: target.x,
                y: target.y,
                duration: 80,
                ease: 'Sine.easeIn'
            });
        });

        if (chainTweens.length === 0) {
            const pos = this.getVisualPosition(color, newPos, index);
            sprite.setPosition(pos.x, pos.y);
            if (onComplete) onComplete();
            return;
        }

        this.tweens.chain({
            targets: sprite,
            tweens: chainTweens,
            onComplete: onComplete
        });
    }

    isMaster() {
        if (this.mode !== 'ONLINE') return true;
        // Lowest color index among active human players is the master
        const colors = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
        const activeHumans = this.humanPlayers.sort((a,b) => colors.indexOf(a) - colors.indexOf(b));
        return activeHumans[0] === this.playerColor;
    }

    checkAITurn() {
        const turnColor = this.logic.turn;
        const isAI = this.aiPlayers.includes(turnColor);

        if (this.isVisualAnimating) return; // Wait if visual is still busy

        // Disable all dice first
        ['RED', 'BLUE', 'YELLOW', 'GREEN'].forEach(color => {
            this.diceUI[color].container.disableInteractive();
        });

        if (isAI) {
            // In online mode, only the master player executes the AI turn
            if (this.mode === 'ONLINE' && !this.isMaster()) return;

            this.time.delayedCall(1000, () => {
                const value = this.logic.rollDice();
                if (value) {
                    if (this.mode === 'ONLINE') {
                        this.online.updateGame(this.logic.turn, value, this.logic.pieces);
                    }
                    this.processRoll(value);
                } else {
                    this.resetDice();
                    this.updateStatusText();
                    this.checkAITurn();
                }
            });
        } else {
            // Online: Only enable if it's actually our turn color
            // Local: Always enable for human turns
            const isMyGlobalTurn = (this.mode !== 'ONLINE' || turnColor === this.playerColor);
            
            if (isMyGlobalTurn) {
                this.diceUI[turnColor].container.setInteractive();
            } else {
                // Ensure other dice are not interactive
                ['RED', 'BLUE', 'YELLOW', 'GREEN'].forEach(color => {
                    this.diceUI[color].container.disableInteractive();
                });
            }
        }
    }

    handleAIMove() {
        const effectiveTurn = this.logic.getEffectiveTurn();
        const pieceIndex = this.ai.decideMove(this.logic.turn, this.logic.diceRoll);
        if (pieceIndex !== null) {
            this.executeMove(effectiveTurn, pieceIndex);
        } else {
            // No moves possible, logic already called nextTurn
            this.clearHighlights();
            if (this.logic.gameState === 'WAITING_FOR_ROLL') {
                this.resetDice();
            }
            this.releaseVisualLock();
            this.checkAITurn();
        }
    }

    updateAllPiecePositions(skipAnimation = false, ignoreColor = null, ignoreIndex = -1) {
        const cellGroups = {};
        const targets = [];
        
        ['RED', 'BLUE', 'YELLOW', 'GREEN'].forEach(color => {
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
                // Group them by color first
                const colorsCount = {};
                group.forEach(g => { colorsCount[g.color] = (colorsCount[g.color] || 0) + 1; });
                const uniqueColors = Object.keys(colorsCount);
                
                if (uniqueColors.length === 1) {
                    // All same color: stack and tag top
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
                    // Spread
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

            if (skipAnimation) {
                t.sprite.x = t.targetX;
                t.sprite.y = t.targetY;
            } else {
                this.tweens.add({
                    targets: t.sprite,
                    x: t.targetX,
                    y: t.targetY,
                    duration: 300,
                    ease: 'Power2'
                });
            }
        });
    }

    highlightSelectionTargets(effectId, actorColor) {
        this.clearHighlights();
        const players = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
        
        players.forEach(pColor => {
            const isMe = pColor === actorColor;
            const isFriendly = this.logic.gameVariation === 'TEAM' && pColor === this.logic.getTeammate(actorColor);
            const isOpponent = !isMe && !isFriendly;

            let shouldHighlight = false;
            if (effectId === 'SELECT_MY_START_OR_6' && isMe) shouldHighlight = true;
            if (effectId.startsWith('SELECT_OPP_') && isOpponent) shouldHighlight = true;

            if (shouldHighlight) {
                this.pieceSprites[pColor].forEach(container => {
                    const glow = container.getByName('glow');
                    if (glow) {
                        glow.setAlpha(1).setTint(0xffff00);
                        this.tweens.add({ targets: glow, scale: 1.3, alpha: 0.3, duration: 600, yoyo: true, repeat: -1 });
                    }
                });
            }
        });
    }

    showTemporaryMessage(color, text) {
        if (!this.statusTextLabel) return;
        
        // Use the existing label for "Sem jogadas", etc.
        const originalText = this.statusTextLabel.text;
        this.statusTextLabel.setText(text.replace('\n', ' ')).setScale(1.5).setFill('#ffff00');
        
        this.tweens.add({
            targets: this.statusTextLabel,
            scale: 1,
            duration: 400,
            ease: 'Back.easeOut',
            onComplete: () => {
                this.time.delayedCall(1500, () => {
                    if (this.statusTextLabel) {
                        this.statusTextLabel.setText(originalText).setFill('#ffffff');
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

        // 1. Reset all dice UI state
        ['RED', 'BLUE', 'YELLOW', 'GREEN'].forEach(color => {
            const d = this.diceUI[color];
            d.highlight.setVisible(false);
            const g = d.container.getByName('glow');
            if (g) g.setVisible(false);
            this.tweens.killTweensOf(d.highlight);
            if (g) this.tweens.killTweensOf(g);
            d.container.setAlpha(0.5); 
            d.container.setScale(this.mainScale); // Reset scale
        });

        // 2. Activate current turn's die
        ui.highlight.setVisible(true);
        ui.highlight.setAlpha(1);
        ui.container.setAlpha(1);

        const glow = ui.container.getByName('glow');
        if (glow) glow.setVisible(true);

        // 3. Update Board Border
        this.boardBorder.clear();
        const boardSize = 15 * BOARD_CONFIG.CELL_SIZE * this.mainScale;
        this.boardBorder.lineStyle(4, COLORS[turnColor], 1);
        this.boardBorder.strokeRoundedRect(-2, -2, boardSize + 4, boardSize + 4, 16);

        // 4. Update Timer & Status Label Position
        const offset = this.timerOffsets[turnColor];
        const baseX = ui.container.x + offset.x;
        const baseY = ui.container.y + offset.y;

        const isAI = this.aiPlayers.includes(turnColor);
        const isMyTurn = (this.mode !== 'ONLINE' || turnColor === this.playerColor);

        const stateMsg = this.logic.gameState === 'WAITING_FOR_ROLL' ? 'GIRAR' : 'MOVER';
        
        // Only update text if showTemporaryMessage is not acting
        if (!this.tweens.isTweening(this.statusTextLabel)) {
            this.statusTextLabel.setText(stateMsg).setFill('#ffffff');
        }
        
        this.timerLabel.setText(Math.max(0, this.timeLeft || 0).toString().padStart(2, '0'));

        if (offset.align === 'left') {
            // RED/BLUE: Dado -> Timer -> Texto
            this.timerLabel.setOrigin(0, 0.5).setPosition(baseX, baseY);
            this.statusTextLabel.setOrigin(0, 0.5).setPosition(baseX + 55 * this.mainScale, baseY);
        } else {
            // YELLOW/GREEN: Texto -> Timer -> Dado
            this.timerLabel.setOrigin(1, 0.5).setPosition(baseX, baseY);
            this.statusTextLabel.setOrigin(1, 0.5).setPosition(baseX - 55 * this.mainScale, baseY);
        }

        this.statusContainer.setVisible(isMyTurn);
    }

    goToNextTurn() {
        console.log(`[LocalAction] Turn ending for ${this.logic.turn}. Moving to next.`);
        this.logic.nextTurn();
        console.log(`[LocalAction] New turn set to ${this.logic.turn}. Updating DB.`);
        if (this.mode === 'ONLINE') {
            // Sync with DB: dice = 0 signals turn start
            this.online.updateGame(this.logic.turn, 0, this.logic.pieces);
        }
        this.startTurnTimer();
        this.updateStatusText();
        this.resetDice();
        this.releaseVisualLock();
        this.checkAITurn();
    }

    shutdown() {
        if (this.mode === 'ONLINE' && this.online) {
            this.online.leaveRoom(this.playerColor);
        }
    }

    getColorHex(color, returnString = false) {
        const hexes = { RED: 0xff3333, BLUE: 0x0088ff, YELLOW: 0xffd700, GREEN: 0x00ee00 };
        const strings = { RED: '#ff3333', BLUE: '#0088ff', YELLOW: '#ffd700', GREEN: '#00ee00' };
        return returnString ? strings[color] : hexes[color];
    }
}

