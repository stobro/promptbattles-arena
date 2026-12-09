import { createSurface, disposeSurface } from './render/surface.js';
import { createResources, releaseResources } from './render/resources.js';
import { openPlatform, closePlatform } from './core/platform.js';
import { createLoop, presentFrame, startLoop, stopLoop, disposeLoop } from './core/loop.js';

// RAF timestamps and performance.now() already count from navigation.
// Module loading, audio permission and tab suspension do not move the edit.
const pageOrigin = 0;
const canvas = document.getElementById('mournglass');
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('Mournglass: missing display canvas');
}

let surface = null;
let resources = null;
let platform = null;
let loop = null;
let parked = false;

function resume() {
  if (!loop || loop.running || parked || document.hidden) return;
  presentFrame(loop, performance.now());
  startLoop(loop);
}

function visibilityChanged() {
  if (!loop) return;
  if (document.hidden) stopLoop(loop);
  else resume();
}

function pageShown() {
  parked = false;
  resume();
}

function pageHidden(event) {
  parked = true;
  if (event.persisted) {
    // A back-forward cache entry retains the actual manual fight. Park
    // the RAF, not the session; pageShown samples the current page phase.
    if (loop) stopLoop(loop);
  } else {
    close();
  }
}

function close() {
  document.removeEventListener('visibilitychange', visibilityChanged);
  window.removeEventListener('pageshow', pageShown);
  window.removeEventListener('pagehide', pageHidden);
  if (loop) disposeLoop(loop);
  if (platform) closePlatform(platform);
  if (resources) releaseResources(resources);
  if (surface) disposeSurface(surface);
  loop = platform = resources = surface = null;
}

try {
  surface = createSurface(canvas);
  resources = createResources();
  platform = openPlatform(canvas, pageOrigin);
  loop = createLoop({ surface, resources, platform, pageOrigin });

  document.addEventListener('visibilitychange', visibilityChanged);
  window.addEventListener('pageshow', pageShown);
  window.addEventListener('pagehide', pageHidden);

  // Put the opening on the display in this task, even if audio is
  // suspended. The first RAF advances that painting rather than booting it.
  presentFrame(loop, performance.now());
  if (!document.hidden) startLoop(loop);
} catch (error) {
  close();
  throw error;
}