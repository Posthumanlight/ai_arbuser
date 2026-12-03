import { Vector3, type Camera, type Scene, type WebGLRenderer } from 'three';
import { applyFade, instantiate, type UnitModel, type UnitModelTemplate } from '@arena/visuals';
import { UNTARGETABLE_OPACITY } from './bodyViews';

/**
 * Scale and distance in front of the camera of the throwaway warm-up instances: a speck of a few pixels for
 * two frames. It must rasterise pixels: drivers (SwiftShader measurably) build the pixel stage at the first
 * drawn pixel, so an off-screen or sub-pixel draw leaves most of the cost to the first real unit.
 */
const WARM_SCALE = 0.02;
const WARM_DISTANCE = 5;
/** Frames the warm-up instances stay in the scene: one is drawn for sure whatever the rAF callback order. */
const WARM_FRAMES = 2;

const animationFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/**
 * The GPU warm-up of a loaded skinned template (`UnitViewsOptions.warm`), run at preload before any unit wears
 * it, on two throwaway instances (the plain program and the faded `alphaHash` one):
 * 1. uploads the texture and compiles the programs (`compileAsync`, KHR_parallel_shader_compile where available);
 * 2. draws each in turn as a few-pixel speck just in front of the camera, unculled, in the game scene for
 *    `WARM_FRAMES` frames: the driver builds its real pipeline only at the first draw into the canvas's render pass
 *    (multisampled), which `compile` cannot reach.
 * Without it the first frame that draws a unit pays it all: measured ~185 ms of main-thread block in headless
 * Chromium (software GL), a visible hitch on a phone too. Afterwards the instances leave the scene; their two
 * small materials are kept (so three keeps the programs) and their bone textures freed; on failure all is freed.
 */
export function createModelWarmer(
  renderer: WebGLRenderer,
  camera: Camera,
  scene: Scene,
  nextFrame: () => Promise<void> = animationFrame,
): (template: UnitModelTemplate) => Promise<void> {
  return async (template) => {
    const plain = instantiate(template);
    const faded = instantiate(template);
    applyFade(faded.material, UNTARGETABLE_OPACITY);
    const models: readonly UnitModel[] = [plain, faded];
    let warmed = false;
    try {
      if (template.material.map) renderer.initTexture(template.material.map);
      await renderer.compileAsync(plain.root, camera, scene);
      await renderer.compileAsync(faded.root, camera, scene);
      // One instance at a time (one program's first-draw stall per frame, not both in one frame).
      const at = camera.getWorldDirection(new Vector3()).multiplyScalar(WARM_DISTANCE).add(camera.getWorldPosition(new Vector3()));
      for (const m of models) {
        m.root.scale.setScalar(WARM_SCALE);
        m.root.position.copy(at);
        scene.add(m.root);
        for (let i = 0; i < WARM_FRAMES; i++) await nextFrame();
        scene.remove(m.root);
      }
      warmed = true;
    } finally {
      for (const m of models) {
        scene.remove(m.root);
        // Once warmed, keep the materials: three deletes a program with its last material, and the first real
        // unit would compile it again in a game frame. Only the bone textures are freed.
        if (warmed) m.mesh.skeleton.dispose();
        else m.dispose();
      }
    }
  };
}
