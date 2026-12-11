// ============================================================================
// src/render/renderer.js
// Owns the WebGLRenderer, the scene graph root and the player camera.
//  - full window size at the device pixel ratio
//  - ACES filmic tone mapping + sRGB output (tone mapping itself is applied by
//    OutputPass at the end of the post chain; the setting is what OutputPass
//    reads)
//  - PCF soft shadow map setup sized from TUNING
//  - RGBELoader + PMREMGenerator for image-based lighting from the asset-kit
//    HDR sky (reflections on every PBR material via MaterialLib)
//  - scene fog colour management (FogExp2 shared with the lava shader fog
//    chunks and mirrored by the screen-space fog in shaders/post.frag)
//  - window resize handling
// ============================================================================

import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { TUNING, COLORS } from '../data/tuning.js';

export class Renderer {
  constructor(canvas) {
    // ------------------------------------------------------------- WebGL --
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,               // MSAA on the default framebuffer
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.pixelRatio = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    // ACES filmic tone mapping + sRGB output. When the EffectComposer runs,
    // OutputPass performs the tone mapping using these exact settings.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // Exposure lifted so the arenas read at full brightness instead of
    // murky murk; the emissives are authored HDR to punch through it.
    this.renderer.toneMappingExposure = 1.22;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Shadows: soft PCF, quality sized from the tuning table.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // -------------------------------------------------------------- scene --
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05070a);

    // Exponential scene fog. The per-arena colour/density is pushed in by the
    // level and mirrored into the post-process fog by PostFX.setFog().
    this.scene.fog = new THREE.FogExp2(
      COLORS.fogCorridor,
      TUNING.render.fogDensityBase,
    );

    // ------------------------------------------------------------- camera --
    // Wide FOV for the fast-movement feel; tight near plane so the weapon
    // view model (rendered close to the camera) never clips.
    this.camera = new THREE.PerspectiveCamera(
      76, window.innerWidth / window.innerHeight, 0.08, 520,
    );
    this.camera.position.set(0, 1.7, 0);

    // -------------------------------------------------------------- IBL --
    this.envMap = null;
    this._pmrem = new THREE.PMREMGenerator(this.renderer);
    this._pmrem.compileEquirectangularShader();

    // ------------------------------------------------------------- resize --
    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
  }

  /**
   * Load an equirectangular HDR from the asset kit and bake it into a PMREM
   * environment map. Resolves with the texture (also stored as this.envMap)
   * so callers can await it before building materials that sample it.
   */
  setEnv(hdrUrl) {
    return new Promise((resolve) => {
      const finish = (envMap) => {
        this.envMap = envMap;
        this.scene.environment = envMap;
        // Restrained environment lighting: hellforge interiors are lit by
        // their own fires; the gold-tinted HDR would otherwise wash every
        // metal surface towards brass, so it feeds faint reflections only.
        this.scene.environmentIntensity = 0.32;
        resolve(envMap);
      };
      try {
        new RGBELoader().load(hdrUrl, (tex) => {
          const envMap = this._pmrem.fromEquirectangular(tex).texture;
          tex.dispose();
          finish(envMap);
        }, undefined, () => {
          console.warn('[Renderer] HDR load failed, IBL disabled:', hdrUrl);
          finish(null);
        });
      } catch (err) {
        console.warn('[Renderer] HDR unavailable, IBL disabled:', err);
        finish(null);
      }
    });
  }

  /** Fog colour management: accepts a hex number or THREE.Color. */
  setFog(color, density) {
    const c = color instanceof THREE.Color ? color : new THREE.Color(color);
    this.scene.fog.color.copy(c);
    this.scene.background = c.clone().multiplyScalar(0.2);
    if (density !== undefined) this.scene.fog.density = density;
  }

  /** Full-window resize at the current device pixel ratio. */
  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.pixelRatio = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    if (this.envMap) this.envMap.dispose();
    this._pmrem.dispose();
    this.renderer.dispose();
  }
}