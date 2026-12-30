import Phaser from 'phaser';
import { Capacitor } from '@capacitor/core';
import { setupResponsiveStage, createResponsiveBackground } from '../utils/responsive';
import { isNetworkAvailable } from '../supabase';

const DESIGN_W = 460;
const DESIGN_H = 760;

export class MenuScene extends Phaser.Scene {
    constructor() {
        super('MenuScene');
    }

    preload() {
        this.load.image('menu_bg', '/menu_bg.png');
        this.load.image('lobby_bg_cartoon', '/lobby_bg_cartoon.png');
        this.load.image('game_bg', '/game_bg.png');
        this.load.image('color_pick_bg', '/color_pick_bg.png');
    }

    create() {
        setupResponsiveStage(this, DESIGN_W, DESIGN_H, 1.5);
        createResponsiveBackground(this, 'menu_bg', 0.45, -5);

        const W = DESIGN_W;
        const H = DESIGN_H;
        const cx = W / 2;
        const isNative = Capacitor.isNativePlatform();

        // Decorative glow behind the title.
        const titleGlow = this.add.graphics();
        titleGlow.fillStyle(0x7dd3fc, 0.10);
        titleGlow.fillEllipse(cx, H * 0.12, 300, 110);
        titleGlow.setDepth(-1);

        // Title
        this.add.text(cx, H * 0.105, 'LUDO ONLINE', {
            fontSize: '50px',
            fontFamily: 'Arial Black, Arial',
            fontWeight: 'bold',
            fill: '#ffffff',
            stroke: '#0b1220',
            strokeThickness: 5,
            shadow: { offsetX: 3, offsetY: 4, color: '#000', blur: 8, fill: true }
        }).setOrigin(0.5);

        this.add.text(cx, H * 0.165, 'Escolha o Modo de Jogo', {
            fontSize: '21px',
            fontFamily: 'Arial',
            fontStyle: 'bold',
            fill: '#cbd5e1',
            shadow: { offsetX: 1, offsetY: 2, color: '#000', blur: 4, fill: true }
        }).setOrigin(0.5);

        // Connection status pill (top-right).
        this.statusBadge = this.add.text(W - 14, 14, 'ONLINE', {
            fontSize: '11px', fontFamily: 'Arial', fontStyle: 'bold',
            color: '#bbf7d0', backgroundColor: '#14532d',
            padding: { x: 8, y: 4 }
        }).setOrigin(1, 0).setDepth(50);

        // Mode cards
        const cardW = 390;
        const cardH = 108;
        const startY = isNative ? H * 0.31 : H * 0.275;
        const gap = isNative ? 142 : 124;

        this.createButton(
            cx, startY,
            'Jogar contra I.A.', 'Duelo rápido • 2 a 4 jogadores',
            'color_pick_bg', 0x22c55e, cardW, cardH,
            () => this.scene.start('ColorPickScene', { mode: 'IA' })
        );

        this.onlineCard = this.createButton(
            cx, startY + gap,
            'Multiplayer Online', 'Jogue com amigos em tempo real',
            'lobby_bg_cartoon', 0xff4d4d, cardW, cardH,
            () => this.openOnlineMode()
        );

        this.createButton(
            cx, startY + gap * 2,
            'Multiplayer Local', 'Passe o celular para os amigos',
            'game_bg', 0xffd700, cardW, cardH,
            () => this.scene.start('ColorPickScene', { mode: 'LOCAL' })
        );

        // Android APK download (only on the web version).
        if (!isNative) {
            this.createApkButton(cx, startY + gap * 3 + 6, cardW, 70);
        }

        // Small footer badge.
        const footerY = H - 34;
        this.footerText = this.add.text(cx, footerY, isNative ? 'Versão Android • Ludo Online' : 'Disponível também para Android', {
            fontSize: '13px',
            fontFamily: 'Arial',
            fill: '#94a3b8'
        }).setOrigin(0.5);

        this.applyNetworkState();
        this._handleNetworkChange = () => this.applyNetworkState();
        window.addEventListener('online', this._handleNetworkChange);
        window.addEventListener('offline', this._handleNetworkChange);
        this.events.once('shutdown', () => this.cleanupMenu());
        this.events.once('destroy', () => this.cleanupMenu());

        // Soft entrance animation for the mode cards.
        const cards = this.children.list.filter(obj => obj.type === 'Container');
        cards.forEach((obj, i) => {
            obj.setAlpha(0);
            obj.setScale(0.96);
            this.tweens.add({
                targets: obj,
                alpha: 1,
                scale: 1,
                duration: 320,
                delay: 80 + i * 70,
                ease: 'Cubic.easeOut'
            });
        });
    }

    cleanupMenu() {
        if (this._handleNetworkChange) {
            window.removeEventListener('online', this._handleNetworkChange);
            window.removeEventListener('offline', this._handleNetworkChange);
            this._handleNetworkChange = null;
        }
    }

    openOnlineMode() {
        if (!isNetworkAvailable()) {
            this.showToast('Sem internet. Jogue contra I.A. ou no Multiplayer Local.');
            return;
        }
        this.scene.start('LobbyScene');
    }

    applyNetworkState() {
        const online = isNetworkAvailable();
        if (this.statusBadge) {
            this.statusBadge.setStyle({
                fontFamily: 'Arial', fontStyle: 'bold', fontSize: '11px',
                color: online ? '#bbf7d0' : '#fde68a',
                backgroundColor: online ? '#14532d' : '#92400e',
                padding: { x: 8, y: 4 }
            });
            this.statusBadge.setText(online ? 'ONLINE' : 'OFFLINE');
        }
        if (this.onlineCard && this.onlineCard.subtitleText) {
            this.onlineCard.subtitleText.setText(
                online ? 'Jogue com amigos em tempo real' : 'Sem internet no momento'
            );
        }
        if (this.footerText) {
            const isNative = Capacitor.isNativePlatform();
            if (online) {
                this.footerText
                    .setText(isNative ? 'Versão Android • Ludo Online' : 'Disponível também para Android')
                    .setColor('#94a3b8');
            } else {
                this.footerText
                    .setText('Modo offline disponível: I.A. e Multiplayer Local')
                    .setColor('#fbbf24');
            }
        }
    }

    showToast(message) {
        if (this.menuToast) {
            this.menuToast.destroy();
            this.menuToast = null;
        }
        const toast = this.add.text(DESIGN_W / 2, DESIGN_H - 86, message, {
            fontSize: '13px',
            fontFamily: 'Arial',
            fontStyle: 'bold',
            color: '#fde68a',
            backgroundColor: '#3b1d0a',
            padding: { x: 12, y: 8 },
            align: 'center',
            wordWrap: { width: 380 }
        }).setOrigin(0.5).setDepth(100);
        this.menuToast = toast;
        this.tweens.add({
            targets: toast,
            alpha: 0,
            delay: 2300,
            duration: 350,
            onComplete: () => {
                if (toast.active) toast.destroy();
                if (this.menuToast === toast) this.menuToast = null;
            }
        });
    }

    createButton(x, y, text, subtitle, previewKey, themeColor, w, h, onClick) {
        const container = this.add.container(x, y);
        const hex = `#${themeColor.toString(16).padStart(6, '0')}`;

        const shadow = this.add.graphics();
        shadow.fillStyle(themeColor, 0.22);
        shadow.fillRoundedRect(-w / 2 + 4, -h / 2 + 8, w, h, 20);

        const bg = this.add.graphics();
        bg.fillStyle(0x0b1220, 0.78);
        bg.fillRoundedRect(-w / 2, -h / 2, w, h, 20);
        bg.lineStyle(3, themeColor, 0.92);
        bg.strokeRoundedRect(-w / 2, -h / 2, w, h, 20);
        // top highlight
        bg.lineStyle(1, 0xffffff, 0.14);
        bg.strokeRoundedRect(-w / 2 + 4, -h / 2 + 4, w - 8, h - 8, 16);

        // Thumbnail
        const thumbSize = 84;
        const thumbX = -w / 2 + 16;
        const maskShape = this.make.graphics({ x, y, add: false });
        maskShape.fillStyle(0xffffff);
        maskShape.fillRoundedRect(thumbX, -thumbSize / 2, thumbSize, thumbSize, 15);
        const mask = maskShape.createGeometryMask();

        const preview = this.add.image(thumbX + thumbSize / 2, 0, previewKey)
            .setOrigin(0.5);
        const scale = Math.max(thumbSize / preview.width, thumbSize / preview.height);
        preview.setScale(scale).setMask(mask);

        const thumbBorder = this.add.graphics();
        thumbBorder.lineStyle(3, themeColor, 0.7);
        thumbBorder.strokeRoundedRect(thumbX, -thumbSize / 2, thumbSize, thumbSize, 15);

        const label = this.add.text(thumbX + thumbSize + 16, -14, text, {
            fontSize: '21px',
            fontFamily: 'Arial Black, Arial',
            fontWeight: 'bold',
            fill: '#ffffff',
            stroke: '#000000',
            strokeThickness: 3,
            shadow: { offsetX: 1, offsetY: 2, color: '#000', blur: 4, fill: true }
        }).setOrigin(0, 0.5);

        const sub = this.add.text(thumbX + thumbSize + 16, 15, subtitle, {
            fontSize: '12.5px',
            fontFamily: 'Arial',
            fill: '#cbd5e1'
        }).setOrigin(0, 0.5);
        container.subtitleText = sub;

        const hoverOverlay = this.add.graphics();
        hoverOverlay.fillStyle(themeColor, 0.16);
        hoverOverlay.fillRoundedRect(-w / 2, -h / 2, w, h, 20);
        hoverOverlay.setAlpha(0);

        // Put overlay under the content but above the card background.
        const children = [shadow, bg, preview, thumbBorder, label, sub, hoverOverlay];
        container.add(children);

        container.setSize(w, h);
        container.setInteractive(new Phaser.Geom.Rectangle(-w / 2, -h / 2, w, h), Phaser.Geom.Rectangle.Contains, { useHandCursor: true });

        container.on('pointerdown', () => {
            container.setScale(0.96);
        });
        container.on('pointerup', () => {
            container.setScale(1);
            onClick();
        });
        container.on('pointerover', () => {
            this.tweens.add({ targets: hoverOverlay, alpha: 1, duration: 160 });
            this.tweens.add({ targets: container, scale: 1.03, duration: 180, ease: 'Back.easeOut' });
        });
        container.on('pointerout', () => {
            this.tweens.add({ targets: hoverOverlay, alpha: 0, duration: 140 });
            this.tweens.add({ targets: container, scale: 1, duration: 160, ease: 'Sine.easeOut' });
        });

        // Keep hex available for debugging/consistency.
        container.themeHex = hex;
        return container;
    }

    createApkButton(x, y, w, h) {
        const container = this.add.container(x, y);
        const themeColor = 0x3ddc84;

        const shadow = this.add.graphics();
        shadow.fillStyle(0x3ddc84, 0.25);
        shadow.fillRoundedRect(-w / 2 + 4, -h / 2 + 6, w, h, 18);

        const bg = this.add.graphics();
        bg.fillStyle(0x0f2a1f, 0.92);
        bg.fillRoundedRect(-w / 2, -h / 2, w, h, 18);
        bg.lineStyle(2.5, themeColor, 0.95);
        bg.strokeRoundedRect(-w / 2, -h / 2, w, h, 18);

        const label = this.add.text(0, -11, '⬇  Baixar APK Android', {
            fontSize: '20px',
            fontFamily: 'Arial Black, Arial',
            fontWeight: 'bold',
            fill: '#ffffff',
            stroke: '#000000',
            strokeThickness: 3
        }).setOrigin(0.5);

        const sub = this.add.text(0, 15, 'Instale o jogo direto no celular', {
            fontSize: '12px',
            fontFamily: 'Arial',
            fill: '#a7f3d0'
        }).setOrigin(0.5);

        const hoverOverlay = this.add.graphics();
        hoverOverlay.fillStyle(0x3ddc84, 0.18);
        hoverOverlay.fillRoundedRect(-w / 2, -h / 2, w, h, 18);
        hoverOverlay.setAlpha(0);

        container.add([shadow, bg, label, sub, hoverOverlay]);
        container.setSize(w, h);
        container.setInteractive(new Phaser.Geom.Rectangle(-w / 2, -h / 2, w, h), Phaser.Geom.Rectangle.Contains, { useHandCursor: true });

        container.on('pointerdown', () => container.setScale(0.96));
        container.on('pointerup', () => {
            container.setScale(1);
            this.downloadApk(label);
        });
        container.on('pointerover', () => {
            this.tweens.add({ targets: hoverOverlay, alpha: 1, duration: 160 });
            this.tweens.add({ targets: container, scale: 1.03, duration: 180, ease: 'Back.easeOut' });
        });
        container.on('pointerout', () => {
            this.tweens.add({ targets: hoverOverlay, alpha: 0, duration: 140 });
            this.tweens.add({ targets: container, scale: 1, duration: 160, ease: 'Sine.easeOut' });
        });

        return container;
    }

    downloadApk(label) {
        const link = document.createElement('a');
        link.href = './downloads/ludo-online.apk';
        link.download = 'ludo-online.apk';
        link.rel = 'noopener';
        document.body.appendChild(link);
        link.click();
        setTimeout(() => link.remove(), 1000);

        if (label) {
            const original = '⬇  Baixar APK Android';
            label.setText('Preparando download...');
            this.time.delayedCall(1800, () => {
                if (label.active) label.setText(original);
            });
        }
    }
}
