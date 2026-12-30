// Turning a scene by hand: it follows the finger, and spins on a little when let go.

export interface Hand {
  yaw: number;
  /** how far the eye is above its middle, radians */
  tip: number;
  /** Moves what is still spinning; true while it does. */
  step(dt: number): boolean;
}

export function watchHand(canvas: HTMLCanvasElement, yaw: number, coast: boolean, moved: () => void): Hand {
  let held: { id: number; x: number; y: number; at: number } | null = null;
  let spin = 0;
  const hand: Hand = {
    yaw,
    tip: 0.13,
    step(dt) {
      if (held) return false;
      hand.yaw += spin * dt;
      spin *= Math.exp(-dt * 2.6);
      if (Math.abs(spin) < 0.01) spin = 0;
      return spin !== 0;
    },
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (held || e.button !== 0) return;
    held = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp };
    spin = 0;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (held?.id !== e.pointerId) return;
    const turn = (e.clientX - held.x) * 0.0085;
    const dt = Math.max(1, e.timeStamp - held.at) / 1000;
    hand.yaw += turn;
    hand.tip = Math.min(0.62, Math.max(0.02, hand.tip + (e.clientY - held.y) * 0.004));
    spin = 0.6 * spin + (0.4 * turn) / dt;
    held = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp };
    moved();
  });
  const release = (e: PointerEvent) => {
    if (held?.id !== e.pointerId) return;
    // a finger that rested before it left does not throw
    if (!coast || e.timeStamp - held.at > 80) spin = 0;
    held = null;
    moved();
  };
  canvas.addEventListener('pointerup', release);
  // and when the browser takes the pointer away, as a menu or a system gesture does
  canvas.addEventListener('lostpointercapture', release);
  return hand;
}
