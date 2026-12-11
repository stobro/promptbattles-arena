import * as THREE from 'three';
import { RENDER_TUNING, PLAYER_TUNING } from '../data/tuning.js';

export function applyRenderTuning(renderer) {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = RENDER_TUNING.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = true;
  renderer.sortObjects = true;
  renderer.setClearColor(RENDER_TUNING.fogColor, 1);
  renderer.info.autoReset = true;
  return renderer;
}

export function configureCamera(camera) {
  camera.near = 0.045;
  camera.far = 480;
  camera.fov = PLAYER_TUNING.baseFOV;
  camera.aspect = Math.max(0.1, window.innerWidth / Math.max(1, window.innerHeight));
  camera.updateProjectionMatrix();
  return camera;
}

export function createRenderer(container) {
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: false,
    depth: true,
    stencil: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false
  });
  applyRenderTuning(renderer);

  const canvas = renderer.domElement;
  canvas.id = 'hellforge-canvas';
  canvas.setAttribute('aria-label', 'Hellforge Station real-time 3D viewport');
  canvas.style.position = 'absolute';
  canvas.style.inset = '0';
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.touchAction = 'none';
  canvas.style.outline = 'none';
  canvas.tabIndex = 0;
  container.appendChild(canvas);

  let dimensions = { width: 1, height: 1, pixelRatio: 1 };

  const setSize = () => {
    const width = Math.max(1, Math.floor(container.clientWidth || window.innerWidth));
    const height = Math.max(1, Math.floor(container.clientHeight || window.innerHeight));
    const pixelRatio = Math.min(
      Math.max(1, window.devicePixelRatio || 1),
      RENDER_TUNING.maxPixelRatio
    );

    dimensions = { width, height, pixelRatio };
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);

    // WebGLRenderer viewport and scissor values are expressed in CSS pixels;
    // the renderer applies the pixel ratio internally. Explicitly restoring
    // them prevents a post-processing pass from leaving a partial viewport.
    renderer.setViewport(0, 0, width, height);
    renderer.setScissor(0, 0, width, height);
    renderer.setScissorTest(false);

    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    return dimensions;
  };

  const resize = (camera, post) => {
    const size = setSize();
    if (camera) {
      camera.aspect = size.width / size.height;
      camera.updateProjectionMatrix();
    }
    post?.setSize(size.width, size.height);
    return size;
  };

  const onContextLost = event => {
    event.preventDefault();
    canvas.dataset.contextLost = 'true';
  };
  const onContextRestored = () => {
    delete canvas.dataset.contextLost;
    renderer.shadowMap.needsUpdate = true;
    setSize();
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);

  setSize();

  const info = renderer.info;
  info.getSnapshot = () => ({
    frame: info.render.frame,
    calls: info.render.calls,
    triangles: info.render.triangles,
    points: info.render.points,
    lines: info.render.lines,
    geometries: info.memory.geometries,
    textures: info.memory.textures,
    programs: info.programs?.length || 0,
    ...dimensions
  });

  return {
    renderer,
    canvas,
    setSize,
    resize,
    info,
    getSize: () => ({ ...dimensions }),
    dispose() {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      renderer.dispose();
      canvas.remove();
    }
  };
}