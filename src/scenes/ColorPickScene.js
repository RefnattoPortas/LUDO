import Phaser from 'phaser';
import { setupResponsiveStage, createResponsiveBackground } from '../utils/responsive';

const DESIGN_W = 440;
const DESIGN_H = 760;

// Same palette used by the pawns on the board so the color choice preview
// matches the real pieces (including the darker red and black outline).
const PAWN_COLORS = {
    BLUE:   { base: 0x2f80ed, light: 0x8ec5ff, dark: 0x123a73, glow: 0x4da3ff },
    YELLOW: { base: 0xf2b705, light: 0xffe27a, dark: 0x7a5200, glow: 0xffd43b },
    RED:    { base: 0xb91c1c, light: 0xf27a7a, dark: 0x5c0f12, glow: 0xff5a5a },
    GREEN:  { base: 0x2fa84f, light: 0x8ce89c, dark: 0x14532d, glow: 0x51cf66 }
};

const COLOR_DATA = [
    { key: 'BLUE',   label: 'Azul' },
    { key: 'YELLOW', label: 'Amarelo' },
    { key: 'RED',    label: 'Vermelho' },
    { key: 'GREEN',  label: 'Verde' },
].map(item => ({
    ...item,
    hex: PAWN_COLORS[item.key].base,
    darkHex: PAWN_COLORS[item.key].dark,
    palette: PAWN_COLORS[item.key]
}));

export class ColorPickScene extends Phaser.Scene {
    constructor() {
        super('ColorPickScene');
    }

    init(data) {
        this.mode = data?.mode || 'IA';
        this.gameVariation = 'CLASSIC'; // CLASSIC, TEAM, LUCK
        this.selectedColors = [];
        this.playerCount = (this.mode === 'LOCAL') ? 4 : 2;
        this.starting = false;
        this.isReady = false;
    }

    preload() {
        this.load.image('color_pick_bg', '/color_pick_bg.png');
    }

    create() {
        setupResponsiveStage(this, DESIGN_W, DESIGN_H, 1.5);
        createResponsiveBackground(this, 'color_pick_bg', 0.6, -5);

        const cx = DESIGN_W / 2;
        const cy = DESIGN_H / 2;
        const W = DESIGN_W;
        const H = DESIGN_H;

        // Back button
        const backBtn = this.add.text(24, 24, '← Voltar', {
            fontSize: '16px', fontFamily: 'Arial', fill: '#ffffff',
            backgroundColor: '#333333', padding: { x: 10, y: 6 }
        })
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', () => this.scene.start('MenuScene'));

        // Title
        this.titleText = this.add.text(cx, 78, this.mode === 'LOCAL' ? 'Multijogador Local' : 'Duelo contra I.A.', {
            fontSize: '31px', fontFamily: 'Arial Black, Arial', fontWeight: 'bold', fill: '#ffffff',
            shadow: { offsetX: 2, offsetY: 3, color: '#000', blur: 8, fill: true }
        }).setOrigin(0.5);

        this.instructionText = this.add.text(cx, 120, '', {
            fontSize: '16px', fontFamily: 'Arial', fill: '#aaaaaa'
        }).setOrigin(0.5);

        // Selectors
        this.createVariationSelector(cx, 165);
        this.createPlayerCountSelector(cx, 215);

        // Color cards — 2x2 grid
        const gridY = cy + 70;
        const gapX = 75;
        const gapY = 85;
        const positions = [
            { x: cx - gapX, y: gridY - gapY }, { x: cx + gapX, y: gridY - gapY },
            { x: cx - gapX, y: gridY + gapY }, { x: cx + gapX, y: gridY + gapY },
        ];

        this.cards = [];
        COLOR_DATA.forEach((cd, i) => {
            const card = this.createColorCard(positions[i].x, positions[i].y, cd);
            this.cards.push({ card, data: cd });
        });

        this.createStartButton(cx, H - 60);
        this.refreshUI();
    }

    createVariationSelector(x, y) {
        const vars = [
            { id: 'CLASSIC', label: 'CLÁSSICO' },
            { id: 'TEAM', label: 'DUPLAS' },
            { id: 'LUCK', label: 'SORTE/AZAR' }
        ];
        this.varButtons = [];
        vars.forEach((v, i) => {
            const btnX = x + (i - 1) * 122;
            const container = this.add.container(btnX, y);
            const bg = this.add.graphics();
            const txt = this.add.text(0, 0, v.label, {
                fontSize: '13px', fontFamily: 'Arial Black', fontWeight: 'bold', fill: '#ffffff'
            }).setOrigin(0.5);

            container.add([bg, txt]);
            container.setInteractive(new Phaser.Geom.Rectangle(-55, -20, 110, 40), Phaser.Geom.Rectangle.Contains, { useHandCursor: true });
            container.on('pointerdown', () => {
                if (this.starting) return;
                this.gameVariation = v.id;
                if (v.id === 'TEAM') {
                    this.playerCount = 4; // Force 4 players for Team mode
                    if (this.selectedColors.length > 4) this.selectedColors = this.selectedColors.slice(0, 4);
                }
                this.refreshUI();
            });
            this.varButtons.push({ bg, id: v.id });
        });
    }

    createPlayerCountSelector(x, y) {
        const counts = [2, 3, 4];
        this.countButtons = [];
        counts.forEach((num, i) => {
            const btnX = x + (i - 1) * 110;
            const container = this.add.container(btnX, y);
            const bg = this.add.graphics();
            const txt = this.add.text(0, 0, `${num} Jog.`, {
                fontSize: '16px', fontFamily: 'Arial Black', fontWeight: 'bold', fill: '#ffffff'
            }).setOrigin(0.5);

            container.add([bg, txt]);
            container.setInteractive(new Phaser.Geom.Rectangle(-45, -20, 90, 40), Phaser.Geom.Rectangle.Contains, { useHandCursor: true });
            container.on('pointerdown', () => {
                if (this.starting) return;
                if (this.gameVariation === 'TEAM') return; // Locked to 4 in Team mode
                this.playerCount = num;
                this.selectedColors = [];
                this.refreshUI();
            });
            this.countButtons.push({ bg, num });
        });
    }

    createStartButton(x, y) {
        this.startBtn = this.add.container(x, y);
        this.startBtnBg = this.add.graphics();
        this.startBtnBg.fillStyle(0x4CAF50, 1);
        this.startBtnBg.fillRoundedRect(-100, -25, 200, 50, 25);
        this.startBtnBg.lineStyle(2, 0xffffff, 1);
        this.startBtnBg.strokeRoundedRect(-100, -25, 200, 50, 25);
        this.startBtnLabel = this.add.text(0, 0, 'COMEÇAR', {
            fontSize: '18px', fontFamily: 'Arial Black', fill: '#ffffff'
        }).setOrigin(0.5);
        this.startBtn.add([this.startBtnBg, this.startBtnLabel]);
        this.startBtn.setAlpha(0);
        this.startHitArea = new Phaser.Geom.Rectangle(-100, -25, 200, 50);
        this.startBtn.on('pointerdown', () => {
            if (!this.isReady || this.starting) return;
            this.startGame(this.selectedColors);
        });
    }

    refreshUI() {
        if (this.mode === 'LOCAL') {
            const remaining = this.playerCount - this.selectedColors.length;
            this.instructionText.setText(remaining > 0 ? `Selecione ${remaining} cores:` : 'Pronto para começar!').setFill(remaining > 0 ? '#aaa' : '#4CAF50');
        } else {
            this.instructionText.setText(this.selectedColors.length === 1 ? 'Cor escolhida!' : 'Escolha sua cor para o duelo:').setFill(this.selectedColors.length === 1 ? '#4CAF50' : '#aaa');
        }

        const isReady = !this.starting && (this.mode === 'LOCAL'
            ? this.selectedColors.length === this.playerCount
            : this.selectedColors.length === 1);
        this.isReady = isReady;
        if (this.startBtn) {
            this.tweens.killTweensOf(this.startBtn);
            if (isReady) {
                if (!this.startBtn.input) {
                    this.startBtn.setInteractive(this.startHitArea, Phaser.Geom.Rectangle.Contains, { useHandCursor: true });
                }
            } else {
                if (this.startBtn.input) this.startBtn.disableInteractive();
            }
            this.tweens.add({
                targets: this.startBtn,
                alpha: isReady ? 1 : 0,
                y: isReady ? this.designH - 80 : this.designH - 60,
                duration: 250
            });
        }

        if (this.varButtons) {
            this.varButtons.forEach(btn => {
                const isActive = btn.id === this.gameVariation;
                btn.bg.clear().fillStyle(isActive ? 0x9C27B0 : 0x333333, 1).fillRoundedRect(-55, -20, 110, 40, 10);
                btn.bg.lineStyle(2, 0xffffff, isActive ? 1 : 0.3).strokeRoundedRect(-55, -20, 110, 40, 10);
            });
        }

        if (this.countButtons) {
            this.countButtons.forEach(btn => {
                const isActive = btn.num === this.playerCount;
                const isLocked = this.gameVariation === 'TEAM' && btn.num !== 4;
                btn.bg.clear().fillStyle(isActive ? 0x2196F3 : (isLocked ? 0x111111 : 0x333333), isLocked ? 0.3 : 1).fillRoundedRect(-45, -20, 90, 40, 10);
                btn.bg.lineStyle(2, 0xffffff, isActive ? 1 : 0.1).strokeRoundedRect(-45, -20, 90, 40, 10);
            });
        }

        this.cards.forEach(c => {
            const index = this.selectedColors.indexOf(c.data.key);
            const isSelected = index !== -1;
            c.card.badge.setVisible(isSelected);
            if (isSelected) {
                c.card.badge.setText(this.mode === 'LOCAL' ? `JOGADOR ${index + 1}` : 'VOCÊ');
                c.card.border.clear().lineStyle(3, c.data.hex, 1).strokeRoundedRect(-60, -70, 120, 140, 18);
                c.card.glow.setVisible(true);
            } else {
                c.card.border.clear().lineStyle(1.5, 0xffffff, 0.2).strokeRoundedRect(-60, -70, 120, 140, 18);
                c.card.glow.setVisible(false);
            }
            c.card.container.setAlpha(isSelected || this.selectedColors.length < this.playerCount || this.mode === 'IA' ? 1 : 0.4);
            c.card.btnLabel.setText(isSelected ? 'PRONTO' : 'ESCOLHER');
        });
    }

    createColorCard(x, y, cd) {
        const container = this.add.container(x, y);
        const w = 120, h = 140; // 30% smaller (approx)
        const bg = this.add.graphics();
        // Glassmorphism effect
        bg.fillStyle(0x1a1a2e, 0.7);
        bg.fillRoundedRect(-w/2, -h/2, w, h, 18);
        
        const border = this.add.graphics();
        border.lineStyle(1.5, 0xffffff, 0.2);
        border.strokeRoundedRect(-w/2, -h/2, w, h, 18);
        
        const glow = this.add.graphics();
        glow.fillStyle(cd.hex, 0.25);
        glow.fillRoundedRect(-w/2 - 4, -h/2 - 4, w + 8, h + 8, 22);
        glow.setVisible(false);
        
        const pawn = this.drawPawn(PAWN_COLORS[cd.key]);
        pawn.setScale(0.85); // Scaled pawn down
        pawn.y = -5;
        
        const label = this.add.text(0, h/2 - 32, cd.label.toUpperCase(), {
            fontSize: '13px', fontFamily: 'Arial Black', fill: '#ffffff'
        }).setOrigin(0.5);
        
        const badge = this.add.text(0, -h/2 + 18, '', {
            fontSize: '9px', fontFamily: 'Arial Black', fill: '#ffffff',
            backgroundColor: cd.hex, padding: { x: 6, y: 3 }
        }).setOrigin(0.5).setVisible(false);
        
        const btnLabel = this.add.text(0, h/2 - 12, 'ESCOLHER', {
            fontSize: '9px', fontFamily: 'Arial Black', fill: '#777777'
        }).setOrigin(0.5);

        container.add([glow, bg, border, pawn, label, badge, btnLabel]);
        
        container.setInteractive(new Phaser.Geom.Rectangle(-w/2, -h/2, w, h), Phaser.Geom.Rectangle.Contains, { useHandCursor: true });
        
        container.on('pointerdown', () => {
            if (this.starting) return;
            if (this.mode === 'IA') {
                this.selectedColors = [cd.key];
            } else {
                if (this.selectedColors.includes(cd.key)) {
                    this.selectedColors = this.selectedColors.filter(c => c !== cd.key);
                } else if (this.selectedColors.length < this.playerCount) {
                    this.selectedColors.push(cd.key);
                }
            }
            this.refreshUI();
            this.cameras.main.shake(100, 0.005);
        });

        container.on('pointerover', () => { 
            this.tweens.add({ targets: container, scale: 1.05, duration: 200 });
            this.tweens.add({ targets: container, y: y - 8, duration: 200 });
        });
        container.on('pointerout', () => { 
            this.tweens.add({ targets: container, scale: 1, duration: 200 });
            this.tweens.add({ targets: container, y: y, duration: 200 });
        });
        
        return { container, badge, btnLabel, border, glow };
    }

    startGame(activeColors) {
        if (this.starting) return;
        const allowed = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
        const colors = Array.isArray(activeColors) ? activeColors.filter(c => allowed.includes(c)) : [];
        const uniqueColors = [...new Set(colors)];
        const requiredCount = this.mode === 'LOCAL' ? this.playerCount : 1;
        if (uniqueColors.length !== requiredCount || uniqueColors.length === 0) {
            this.showInvalidSelection();
            return;
        }

        const userColor = uniqueColors[0];
        if (!userColor) return;
        let finalActivePlayers = [userColor];
        
        if (this.mode === 'IA') {
            const allColors = ['RED', 'BLUE', 'YELLOW', 'GREEN'];
            const opposites = {
                'RED': 'YELLOW',
                'YELLOW': 'RED',
                'BLUE': 'GREEN',
                'GREEN': 'BLUE'
            };

            if (this.playerCount === 2) {
                // Modo 2 jogadores: Cor oposta
                finalActivePlayers.push(opposites[userColor]);
            } else if (this.playerCount === 3) {
                // Modo 3 jogadores: Próximas duas cores na sequência
                const userIdx = allColors.indexOf(userColor);
                const next1 = allColors[(userIdx + 1) % 4];
                const next2 = allColors[(userIdx + 2) % 4];
                finalActivePlayers.push(next1, next2);
            } else if (this.playerCount === 4) {
                // Modo 4 jogadores: Todas as cores, começando pelo usuário
                const userIdx = allColors.indexOf(userColor);
                for (let i = 1; i < 4; i++) {
                    finalActivePlayers.push(allColors[(userIdx + i) % 4]);
                }
            }
        } else {
            finalActivePlayers = uniqueColors;
        }

        const finalUnique = [...new Set(finalActivePlayers.filter(c => c !== undefined))];
        if (finalUnique.length !== finalActivePlayers.length || finalUnique.length < 2) {
            // Safety: a multiplayer match always needs at least two valid colors.
            const opposites = { RED: 'YELLOW', YELLOW: 'RED', BLUE: 'GREEN', GREEN: 'BLUE' };
            if (finalUnique.length === 1 && opposites[userColor]) {
                finalUnique.push(opposites[userColor]);
                finalActivePlayers = finalUnique;
            } else {
                this.showInvalidSelection();
                return;
            }
        }

        this.starting = true;
        this.refreshUI();
        this.scene.start('GameScene', {
            mode: this.mode,
            activePlayers: finalActivePlayers,
            playerColor: userColor,
            gameVariation: this.gameVariation
        });
    }

    showInvalidSelection() {
        this.cameras.main.shake(160, 0.008);
        this.instructionText.setText('Selecione as cores necessárias para começar!').setFill('#ff5555');
    }

    drawPawn(palette) {
        const g = this.add.graphics();
        const y = -10;

        // Ground shadow
        g.fillStyle(0x000000, 0.25);
        g.fillEllipse(0, y + 46, 42, 14);

        // 2px black silhouette around base, torso and head. The colored
        // pieces below are drawn inset so the black border stays visible.
        g.fillStyle(0x000000, 1);
        g.fillEllipse(0, y + 36, 44, 20);
        g.beginPath();
        g.moveTo(-18, y + 36);
        g.lineTo(-9.5, y + 2);
        g.lineTo(9.5, y + 2);
        g.lineTo(18, y + 36);
        g.closePath();
        g.fillPath();
        g.fillCircle(0, y - 4, 18);

        // Base (dark rim + colored top + gloss)
        g.fillStyle(palette.dark, 1);
        g.fillEllipse(0, y + 36, 40, 16);
        g.fillStyle(palette.base, 1);
        g.fillEllipse(0, y + 34.5, 36, 12);
        g.fillStyle(palette.light, 0.6);
        g.fillEllipse(-2, y + 32.5, 25, 5);

        // Torso (dark outer edge)
        g.fillStyle(palette.dark, 1);
        g.beginPath();
        g.moveTo(-16, y + 34);
        g.lineTo(-8, y + 3);
        g.lineTo(8, y + 3);
        g.lineTo(16, y + 34);
        g.closePath();
        g.fillPath();

        // Torso (main color)
        g.fillStyle(palette.base, 1);
        g.beginPath();
        g.moveTo(-13.5, y + 33);
        g.lineTo(-6.5, y + 4.5);
        g.lineTo(6.5, y + 4.5);
        g.lineTo(13.5, y + 33);
        g.closePath();
        g.fillPath();

        // Left light reflection
        g.fillStyle(palette.light, 0.55);
        g.beginPath();
        g.moveTo(-10.5, y + 31);
        g.lineTo(-4.8, y + 5);
        g.lineTo(-1.5, y + 5);
        g.lineTo(-5, y + 31);
        g.closePath();
        g.fillPath();

        // Collar ring
        g.fillStyle(palette.dark, 0.95);
        g.fillEllipse(0, y + 3, 18, 7);
        g.fillStyle(palette.light, 0.85);
        g.fillEllipse(0, y + 2, 14, 4.5);

        // Head (dark rim + colored sphere + glossy highlights)
        g.fillStyle(palette.dark, 1);
        g.fillCircle(0, y - 4, 16);
        g.fillStyle(palette.base, 1);
        g.fillCircle(0, y - 4, 14);
        g.fillStyle(palette.light, 0.75);
        g.fillCircle(-4.5, y - 8.5, 5);
        g.fillStyle(0xffffff, 0.7);
        g.fillCircle(-5.5, y - 9.5, 2.4);

        return g;
    }
}
