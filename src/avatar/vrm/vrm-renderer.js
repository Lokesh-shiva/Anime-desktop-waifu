/**
 * VrmRenderer — owns the three.js scene, camera and render loop for one VRM.
 *
 * It knows nothing about emotions or gestures. Each tick it asks `onFrame(dt)`
 * for a frame (see vrm-core.js), applies it, runs vrm.update(dt) (spring bones,
 * lookAt, expressions) and renders. Browser-only: needs WebGL.
 *
 * Imports 'three' and '@pixiv/three-vrm' by bare name; the host page provides
 * an import map (avatar-window-vrm.html and vrm-preview.html).
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { applyFrame, resetFrameWarnings } from './vrm-frame.js';

const FOV_DEG = 30;
const DEG = Math.PI / 180;
const MAX_DT = 0.1; // seconds; stops a huge jump after the window was hidden

/**
 * Camera framing as fractions of the model's height: where the view is
 * centred (from the feet) and how much vertical span it shows.
 */
export const FRAMINGS = Object.freeze({
    bust: { center: 0.84, span: 0.34 },
    half: { center: 0.70, span: 0.62 },
    full: { center: 0.50, span: 1.12 },
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class VrmRenderer {
    /**
     * @param {HTMLElement} container element the canvas is added to
     * @param {{maxFps?: number, framing?: 'bust'|'half'|'full'}} [options]
     */
    constructor(container, { maxFps = 60, framing = 'half' } = {}) {
        this.container = container;
        this.maxFps = maxFps;
        this.framing = FRAMINGS[framing] ? framing : 'half';
        this.zoom = 1;
        this.azimuthDeg = 0;

        /** @type {((dt: number) => object|null) | null} */
        this.onFrame = null;
        /** @type {(() => void) | null} called when the WebGL context cannot be recovered */
        this.onFatal = null;

        this.vrm = null;
        this._bounds = null;
        this._lastBuffer = null;
        this._raf = 0;
        this._lastTime = 0;
        this._contextLost = false;

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.05, 50);

        const key = new THREE.DirectionalLight(0xffffff, Math.PI);
        key.position.set(1, 1, 1).normalize();
        this.scene.add(key);
        this.scene.add(new THREE.AmbientLight(0xffffff, 0.35));

        this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        container.appendChild(this.renderer.domElement);

        const canvas = this.renderer.domElement;
        canvas.addEventListener('webglcontextlost', (e) => {
            e.preventDefault();
            this._contextLost = true;
            console.warn('[VrmRenderer] WebGL context lost');
        });
        canvas.addEventListener('webglcontextrestored', async () => {
            console.warn('[VrmRenderer] WebGL context restored; rebuilding the model');
            try {
                if (this._lastBuffer) await this.loadVrm(this._lastBuffer);
                this._contextLost = false;
            } catch (e) {
                console.error('[VrmRenderer] could not rebuild after context loss', e);
                this.onFatal?.();
            }
        });

        this._resizeObserver = new ResizeObserver(() => this.resize());
        this._resizeObserver.observe(container);
        this.resize();
        this._tick = this._tick.bind(this);
    }

    /**
     * Parse and show a VRM, replacing any previous one.
     * @param {ArrayBuffer} arrayBuffer contents of a .vrm file
     * @returns {Promise<object>} the three-vrm VRM instance
     */
    async loadVrm(arrayBuffer) {
        const loader = new GLTFLoader();
        loader.register((parser) => new VRMLoaderPlugin(parser));
        const gltf = await loader.parseAsync(arrayBuffer, '');
        const vrm = gltf.userData.vrm;
        if (!vrm) throw new Error('This file is not a VRM model');

        VRMUtils.removeUnnecessaryVertices(gltf.scene);
        VRMUtils.combineSkeletons(gltf.scene);
        VRMUtils.rotateVRM0(vrm); // VRM 0.x faces -Z; this turns it to +Z (no-op for 1.0)
        vrm.scene.traverse((o) => { o.frustumCulled = false; });

        if (this.vrm) {
            this.scene.remove(this.vrm.scene);
            VRMUtils.deepDispose(this.vrm.scene);
        }
        resetFrameWarnings();
        this.vrm = vrm;
        this._lastBuffer = arrayBuffer;
        this.scene.add(vrm.scene);

        const box = new THREE.Box3().setFromObject(vrm.scene);
        const head = vrm.humanoid?.getNormalizedBoneNode('head');
        const headY = head ? head.getWorldPosition(new THREE.Vector3()).y + 0.08 : box.max.y - 0.1;
        this._bounds = { minY: box.min.y, height: Math.max(0.5, box.max.y - box.min.y), headY };
        this._updateCamera();
        return vrm;
    }

    setFraming(name) {
        if (!FRAMINGS[name]) return;
        this.framing = name;
        this._updateCamera();
    }

    /** @param {number} multiplier 1 = fit; larger zooms in toward the face */
    setZoom(multiplier) {
        this.zoom = clamp(multiplier, 0.3, 4);
        this._updateCamera();
    }

    /** @param {number} degrees camera rotation around the model (0 = front) */
    setAzimuth(degrees) {
        this.azimuthDeg = degrees;
        this._updateCamera();
    }

    resize() {
        const w = Math.max(1, this.container.clientWidth);
        const h = Math.max(1, this.container.clientHeight);
        this.renderer.setSize(w, h, false);
        this.renderer.domElement.style.width = '100%';
        this.renderer.domElement.style.height = '100%';
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this._updateCamera();
    }

    start() {
        if (this._raf) return;
        this._lastTime = performance.now();
        this._raf = requestAnimationFrame(this._tick);
    }

    stop() {
        if (this._raf) cancelAnimationFrame(this._raf);
        this._raf = 0;
    }

    dispose() {
        this.stop();
        this._resizeObserver.disconnect();
        if (this.vrm) VRMUtils.deepDispose(this.vrm.scene);
        this.renderer.dispose();
        this.renderer.domElement.remove();
    }

    _updateCamera() {
        if (!this._bounds) return;
        const { minY, height, headY } = this._bounds;
        const f = FRAMINGS[this.framing];
        const baseCenter = minY + f.center * height;
        const zoomT = clamp((this.zoom - 1) / 1.5, 0, 1);
        const centerY = baseCenter + (headY - baseCenter) * zoomT; // zooming in drifts toward the face
        const visibleH = (f.span * height) / this.zoom;
        const dist = visibleH / 2 / Math.tan((FOV_DEG / 2) * DEG);
        const az = this.azimuthDeg * DEG;
        this.camera.position.set(Math.sin(az) * dist, centerY, Math.cos(az) * dist);
        this.camera.lookAt(0, centerY, 0);
    }

    /**
     * Advance one frame and (optionally) draw it. The render loop calls this
     * every tick; the preview page also calls it directly to step time
     * deterministically, skipping the draw for intermediate frames.
     * @param {number} dt seconds
     * @param {boolean} [draw=true] false advances the simulation without rendering
     */
    renderOnce(dt, draw = true) {
        if (this._contextLost || !this.vrm) return;
        const frame = this.onFrame ? this.onFrame(dt) : null;
        if (frame) applyFrame(this.vrm, frame);
        this.vrm.update(dt);
        if (draw) this.renderer.render(this.scene, this.camera);
    }

    _tick(now) {
        this._raf = requestAnimationFrame(this._tick);
        const minMs = 1000 / this.maxFps;
        if (now - this._lastTime < minMs - 1) return;
        const dt = Math.min(MAX_DT, (now - this._lastTime) / 1000);
        this._lastTime = now;
        this.renderOnce(dt);
    }
}
