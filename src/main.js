import { MenuScene } from './scenes/MenuScene';
import { ColorPickScene } from './scenes/ColorPickScene';
import { LobbyScene } from './scenes/LobbyScene';
import { GameScene } from './scenes/GameScene';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase';

const config = {
    type: Phaser.AUTO,
    width: window.innerWidth,
    height: window.innerHeight,
    parent: 'app',
    backgroundColor: '#000000',
    scale: {
        mode: Phaser.Scale.RESIZE,
        autoCenter: Phaser.Scale.CENTER_BOTH,
        width: '100%',
        height: '100%'
    },
    scene: [MenuScene, ColorPickScene, LobbyScene, GameScene]
};

const game = new Phaser.Game(config);

// Global cleanup on window close/refresh
window.addEventListener('beforeunload', () => {
    const scenes = game.scene.getScenes(true);
    scenes.forEach(activeScene => {
        let roomId = null;
        let color = null;

        if (activeScene.scene.key === 'LobbyScene' && activeScene.joinedRoom && activeScene.myColor) {
            roomId = activeScene.joinedRoom.id;
            color = activeScene.myColor;
        } else if (activeScene.mode === 'ONLINE' && activeScene.roomId && activeScene.playerColor) {
            roomId = activeScene.roomId;
            color = activeScene.playerColor;
        }

        if (roomId && color) {
            const url = `${SUPABASE_URL}/rest/v1/ludo_players?room_id=eq.${roomId}&color=eq.${color}`;
            // fetch with keepalive is the only reliable way to send a DELETE on unload
            // (navigator.sendBeacon always sends POST).
            try {
                fetch(url, {
                    method: 'DELETE',
                    keepalive: true,
                    headers: {
                        'apikey': SUPABASE_ANON_KEY,
                        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
                    }
                }).catch(() => {});
            } catch (e) {
                // ignore
            }
        }
    });
});
