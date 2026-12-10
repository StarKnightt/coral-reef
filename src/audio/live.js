// Live sound: starts on your first click, key or touch (browsers require it), then follows the swimmer.
import { createSoundscape } from './soundscape.js';
import { waveHeight } from '../world/waves.js';
import { clamp } from '../core/noise.js';

export function createLiveAudio({ swimmer, camera, fishes }) {
  let ctx = null, sound = null;
  let muted = false;
  try { muted = localStorage.getItem('coral-reef:muted') === '1'; } catch { /* private mode */ }
  let kick = 0;

  function start() {
    if (muted) return;
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    sound = createSoundscape(ctx);
    sound.setState(ctx.currentTime, 1, 0);
    ctx.resume?.();
  }

  swimmer.on((type, data) => {
    if (type === 'gesture') start();
    if (!sound || muted) return;
    const t = ctx.currentTime + 0.01;
    if (type === 'breach') sound.events.breach(t, clamp(data.speed / 3, 0.5, 1));
    else if (type === 'surface') sound.events.surface(t);
    else if (type === 'splashdown') sound.events.splashdown(t, data.speed / 2.5);
    else if (type === 'dive') sound.events.dive(t);
    else if (type === 'breath') sound.events.breath(t);
  });
  // browsers that only unlock audio on pointer or key release
  for (const name of ['pointerup', 'keydown', 'touchend']) addEventListener(name, () => { if (ctx?.state === 'suspended' && !muted) ctx.resume(); });
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend();
    else if (!muted) ctx.resume();
  });

  const bites = [];
  fishes.onBite((at) => bites.push(at.clone()));

  return {
    get muted() { return muted; },
    /** 'none' until the first gesture, then the AudioContext's own state (tests read it). */
    get state() { return ctx ? ctx.state : 'none'; },
    toggle() {
      muted = !muted;
      try { localStorage.setItem('coral-reef:muted', muted ? '1' : '0'); } catch { /* ignore */ }
      if (!muted) start();
      sound?.setMuted(muted);
      return muted;
    },
    update(dt, time) {
      if (!sound || ctx.state !== 'running') {
        bites.length = 0;
        return;
      }
      const t = ctx.currentTime;
      sound.schedule(t + 1.6);
      const under = camera.position.y < waveHeight(camera.position.x, camera.position.z, time) ? 1 : 0;
      const speed = swimmer.velocity.length();
      sound.setState(t, under, speed);
      if (under && speed > 0.7) {
        kick -= dt;
        if (kick <= 0) {
          kick = 1.15 - clamp(speed / 4) * 0.5;
          sound.events.stroke(t, clamp(speed / 2));
        }
      }
      for (const at of bites) {
        const d = at.distanceTo(camera.position);
        if (d < 9 && under) sound.events.crunch(t + 0.02, 1 / (1 + d * d * 0.12));
      }
      bites.length = 0;
    },
  };
}
