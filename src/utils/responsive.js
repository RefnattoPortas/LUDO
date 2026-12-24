/**
 * Responsive helpers shared by all scenes.
 *
 * Each scene is laid out in fixed virtual design coordinates (e.g. 640x820).
 * On any viewport size or orientation change we scale the camera to fit the
 * whole design area and keep it centered. The canvas itself is resized by
 * Phaser (Scale.RESIZE), while game objects never need to be rebuilt.
 */

export function setupResponsiveStage(scene, designWidth, designHeight, maxZoom = 1.5) {
    scene.designW = designWidth;
    scene.designH = designHeight;
    scene.designCX = designWidth / 2;
    scene.designCY = designHeight / 2;

    const apply = () => {
        if (!scene.cameras || !scene.cameras.main) return;
        const cam = scene.cameras.main;
        const scale = scene.scale;
        if (!scale) return;

        const vw = scale.width || (scale.gameSize && scale.gameSize.width) || cam.width;
        const vh = scale.height || (scale.gameSize && scale.gameSize.height) || cam.height;
        if (!vw || !vh) return;

        const zoom = Math.min(maxZoom, Math.min(vw / designWidth, vh / designHeight));
        cam.setZoom(zoom);
        cam.centerOn(designWidth / 2, designHeight / 2);

        if (typeof scene.onResponsiveResize === 'function') {
            scene.onResponsiveResize(zoom, vw, vh);
        }
    };

    scene.responsiveApply = apply;
    apply();

    const onResize = () => {
        apply();
        if (scene.time) {
            scene.time.delayedCall(0, apply);
        }
    };
    scene.scale.on('resize', onResize);

    const removeListener = () => {
        if (scene.scale) scene.scale.off('resize', onResize);
    };
    scene.events.once('shutdown', removeListener);
    scene.events.once('destroy', removeListener);

    return apply;
}

/**
 * Adds a cover-scaled background (and optional dark overlay) that always fills
 * the visible area, including when the viewport aspect ratio differs from the
 * virtual design.
 */
export function createResponsiveBackground(scene, textureKey, overlayAlpha = 0, depth = -5) {
    const bg = scene.add.image(scene.designCX, scene.designCY, textureKey).setDepth(depth);
    let overlay = null;
    if (overlayAlpha > 0) {
        overlay = scene.add.rectangle(
            scene.designCX,
            scene.designCY,
            scene.designW,
            scene.designH,
            0x000000,
            overlayAlpha
        ).setDepth(depth + 1);
    }

    const update = (zoom, vw, vh) => {
        if (!bg || !bg.scene) return;
        const z = zoom || (scene.cameras.main && scene.cameras.main.zoom) || 1;
        const visibleW = vw / z;
        const visibleH = vh / z;
        const coverW = Math.max(scene.designW, visibleW);
        const coverH = Math.max(scene.designH, visibleH);

        bg.setPosition(scene.designCX, scene.designCY);
        const imgScale = Math.max(coverW / bg.width, coverH / bg.height) || 1;
        bg.setScale(imgScale);

        if (overlay) {
            overlay.setPosition(scene.designCX, scene.designCY);
            overlay.setSize(coverW, coverH);
        }
    };

    scene.onResponsiveResize = update;
    const cam = scene.cameras.main;
    const scale = scene.scale;
    update(
        cam ? cam.zoom : 1,
        (scale && scale.width) || (cam && cam.width) || scene.designW,
        (scale && scale.height) || (cam && cam.height) || scene.designH
    );
    return bg;
}
