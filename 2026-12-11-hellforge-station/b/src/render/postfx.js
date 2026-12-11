// ============================================================================
// src/render/postfx.js
// EffectComposer chain for the current-gen look:
//   RenderPass -> SSAO -> UnrealBloom -> custom final pass (shaders/post.frag:
//   exponential fog + ember sparkle, vignette, chromatic hit flash, runaway
//   highlight knee, grain, edge heat distortion) -> OutputPass (ACES tone
//   mapping + sRGB).
// The composer renders into a multisampled HalfFloat target that carries a
// shared DepthTexture, so the final pass can reconstruct linear view distance
// for the depth-based fog. The final ShaderPass CLONES the uniforms object it
// is given, so after construction this class rebinds to the pass's live
// uniform set (and re-points tDepth at the real depth texture) — every later
// write lands where the shader actually reads. The chromatic hit flash is
// hard-capped at 0.35 (35% of its channel-split/exposure budget) and decays
// in well under 0.15 s, so stacked explosions punch but never white the frame
// out; the composite's HDR knee backs that up at the shader level.
// A runtime quality watchdog degrades gracefully:
//   stage 1: SSAO off, stage 2: internal resolution scaled to 75%.
// ============================================================================

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { TUNING } from '../data/tuning.js';
import { damp, clamp } from '../core/loop.js';

// Vertex stage shared by the final pass (fallback and fetched shader both
// expect `varying vec2 vUv`).
const POST_VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Fallback final shader used until shaders/post.frag resolves over fetch().
// Same uniform contract; simpler math (fog + vignette + hit flash + the
// runaway highlight knee).
const POST_FALLBACK_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform vec2  uResolution;
uniform vec3  uFogColor;
uniform float uFogDensity;
uniform float uHit;
uniform float uVignette;
uniform float uTime;
uniform float uNear;
uniform float uFar;
uniform float uGrain;
uniform float uEmber;
varying vec2 vUv;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float linearDist(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  float viewZ = (2.0 * uNear * uFar) /
                (uFar + uNear - (d * 2.0 - 1.0) * (uFar - uNear));
  return clamp(-viewZ, 0.0, 4000.0);
}
void main() {
  vec2 uv = vUv;
  vec2 center = uv - 0.5;
  vec2 ca = center * uHit * 0.024;
  vec3 color;
  color.r = texture2D(tDiffuse, uv + ca).r;
  color.g = texture2D(tDiffuse, uv).g;
  color.b = texture2D(tDiffuse, uv - ca).b;
  color += vec3(0.9, 0.55, 0.4) * uHit * 0.03;
  float dist = linearDist(uv);
  float fogAmt = clamp(1.0 - exp(-pow(dist * uFogDensity, 1.55)), 0.0, 1.0);
  color = mix(color, uFogColor * 1.3, fogAmt);
  float vig = 1.0 - smoothstep(0.45, 0.95, length(center * vec2(1.0, 1.15))) * uVignette;
  color *= vig;
  float peak = max(color.r, max(color.g, color.b));
  if (peak > 1.35) {
    color *= (1.35 + (peak - 1.35) * 0.2) / peak;
  }
  color += (hash12(uv * uResolution + fract(uTime) * 173.0) - 0.5) * uGrain;
  gl_FragColor = vec4(color, 1.0);
}`;

export class PostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    const size = renderer.getDrawingBufferSize(new THREE.Vector2());

    // Multisampled HalfFloat target with a depth texture shared across the
    // ping-pong buffers so tDepth always reflects this frame's scene render.
    const depthTexture = new THREE.DepthTexture(size.x, size.y);
    depthTexture.type = THREE.UnsignedIntType;
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      depthTexture,
      samples: 4,                 // MSAA inside the composer (WebGL2)
    });
    this.depthTexture = depthTexture;
    this.composer = new EffectComposer(renderer, rt);
    // Guarantee the second buffer shares the same depth texture object.
    if (this.composer.renderTarget2) {
      this.composer.renderTarget2.depthTexture = depthTexture;
    }

    // ---------------------------------------------------------------- passes
    this.renderPass = new RenderPass(scene, camera);

    this.ssao = new SSAOPass(scene, camera, size.x, size.y);
    this.ssao.kernelRadius = TUNING.render.ssaoRadius;
    this.ssao.minDistance = 0.0004;
    this.ssao.maxDistance = 0.06;
    this.ssao.output = SSAOPass.OUTPUT.Default;

    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(size.x, size.y),
      TUNING.render.bloomStrength,
      TUNING.render.bloomRadius,
      TUNING.render.bloomThreshold,
    );

    // Final composite pass (fetched shaders/post.frag replaces the fallback
    // fragment as soon as it arrives; the uniform contract is identical).
    this.postPass = new ShaderPass({
      uniforms: {
        tDiffuse:   { value: null },
        tDepth:     { value: depthTexture },
        uResolution: { value: new THREE.Vector2(size.x, size.y) },
        uFogColor:  { value: new THREE.Color(0x0d1216) },
        uFogDensity: { value: TUNING.render.fogDensityBase },
        uHit:       { value: 0 },
        uVignette:  { value: TUNING.render.vignetteStrength },
        uTime:      { value: 0 },
        uNear:      { value: camera.near },
        uFar:       { value: camera.far },
        uGrain:     { value: TUNING.render.grainAmount },
        uEmber:     { value: 1.0 },
      },
      vertexShader: POST_VERT,
      fragmentShader: POST_FALLBACK_FRAG,
    });
    // ShaderPass deep-clones the uniforms it is handed — from here on every
    // write must target the pass's LIVE set, and tDepth must point at the
    // real depth texture the scene renders into (the clone may have cloned
    // the texture object itself, which would never receive depth data).
    this.uniforms = this.postPass.uniforms;
    this.uniforms.tDepth.value = depthTexture;

    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.ssao);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.postPass);
    this.composer.addPass(this.outputPass);

    // ------------------------------------------------------------ runtime --
    this.time = 0;
    this.hitVal = 0;
    this.hitCap = 0.35;           // hard ceiling: flashes stay partial

    // Quality watchdog state.
    this.qualityStage = 0;         // 0 full, 1 no SSAO, 2 reduced resolution
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._fpsChecks = 0;

    this._loadFinalShader();
  }

  async _loadFinalShader() {
    try {
      const res = await fetch('shaders/post.frag');
      if (!res.ok) throw new Error('post.frag HTTP ' + res.status);
      const src = await res.text();
      this.postPass.material.fragmentShader = src;
      this.postPass.material.needsUpdate = true;
    } catch (err) {
      // Fallback shader keeps the chain alive; the game runs regardless.
      console.warn('[PostFX] post.frag unavailable, fallback composite:', err);
    }
  }

  /** Advance uniforms and draw the chain. dt = real (unscaled) frame time. */
  render(dt) {
    this.time += dt;
    this.uniforms.uTime.value = this.time;

    // Chromatic hit flash decays fast (well under 0.15 s) so a blast is a
    // sting over a couple of frames — never a lingering wash.
    this.hitVal = damp(this.hitVal, 0, 14, dt);
    if (this.hitVal < 0.001) this.hitVal = 0;
    this.uniforms.uHit.value = this.hitVal;

    // Keep the depth reconstruction constants synced with the camera.
    this.uniforms.uNear.value = this.camera.near;
    this.uniforms.uFar.value = this.camera.far;

    this._watchQuality(dt);
    this.composer.render(dt);
  }

  /** Push a chromatic hit flash (0..1+). Hard-capped at 35%: stacked blasts
   *  can never accumulate into a blinding full-screen wash. */
  hitFlash(strength) {
    this.hitVal = clamp(
      this.hitVal + strength * TUNING.fx.hitFlashStrength, 0, this.hitCap);
    this.uniforms.uHit.value = this.hitVal; // instant response this frame
  }

  /** Screen-space fog + mirrored scene fog (the lava shader reads scene.fog). */
  setFog(color, density) {
    const c = color instanceof THREE.Color ? color : new THREE.Color(color);
    this.uniforms.uFogColor.value.copy(c);
    if (density !== undefined) this.uniforms.uFogDensity.value = density;
    if (this.scene.fog) {
      this.scene.fog.color.copy(c);
      if (density !== undefined) this.scene.fog.density = density;
    }
  }

  /** Resize targets to the renderer's current drawing buffer size. */
  resize() {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const pr = this.renderer.getPixelRatio() * (this.qualityStage >= 2 ? 0.75 : 1);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.uniforms.uResolution.value.set(size.x, size.y);
  }

  // ------------------------------------------------------- quality watchdog
  _watchQuality(dt) {
    this._fpsAccum += dt;
    this._fpsFrames++;
    if (this._fpsAccum < 2.0) return;
    const avgFps = this._fpsFrames / this._fpsAccum;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._fpsChecks++;
    // Only allow a drop after a short warm-up (shader compiles spike frames).
    if (avgFps < 38 && this._fpsChecks >= 2) {
      if (this.qualityStage === 0) {
        this.qualityStage = 1;
        this.ssao.enabled = false;
        console.warn('[PostFX] low frame rate: SSAO disabled');
      } else if (this.qualityStage === 1) {
        this.qualityStage = 2;
        this.resize();
        console.warn('[PostFX] low frame rate: internal resolution reduced');
      }
    }
  }
}