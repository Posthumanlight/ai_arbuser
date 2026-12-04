import { characterModelPath, type SkinnedVisual } from './types';

/**
 * Innae's skinned model (assets/models/characters/c1_innae) and its clip map. Clip names are the Mixamo/Meshy
 * library names baked into the GLB. Every `hitTime` and `range` below is a DRAFT, tuned in the clip gallery.
 */
export const INNAE_VISUAL: SkinnedVisual = {
  id: 'c1_innae',
  kind: 'skinned',
  model: characterModelPath('c1_innae'),
  family: 'humanoid',
  // The mesh is already ~1.7 u tall in metres (the Armature's 0.01 scale is cancelled by the inverse bind matrices).
  scale: 1,
  // DRAFT, verify in the gallery: the model faces +Z and facingToRotationY (-angle) points local +x along the
  // sim facing, so a +π/2 yaw turns +Z onto the facing direction.
  yawOffset: Math.PI / 2,
  placeholderBody: 0x9e1f3c,
  clips: {
    idle: { clip: 'Idle_11', loop: true },
    // The one locomotion clip: Walking sped up to her ground speed. `speed` is its natural stride (u/s), measured on the
    // processed GLB by measureStrideSpeed; the pipeline guard test (tools/model-pipeline pipeline.test.ts, 'locomotion
    // stride') fails if it drifts more than 10 %. Capped so a fast hero never plays a blur.
    run: { clip: 'Walking', loop: true, speed: 1.41, maxTimeScale: 2.5 },
    attack: {
      clip: 'Right_Hand_Sword_Slash',
      loop: false,
      fit: 'windup',
      // DRAFT: second of the blow in each variant (clips are 1.5 s and 1.0 s long).
      hitTime: 0.5,
      variants: ['Right_Hand_Sword_Slash', 'Left_Hook_from_Guard'],
      variantHitTimes: { Right_Hand_Sword_Slash: 0.5, Left_Hook_from_Guard: 0.35 },
    },
    // DRAFT range: the first half second of the 3 s reaction.
    hit: { clip: 'Gunshot_Reaction', loop: false, range: [0, 0.5] },
    death: { clip: 'falling_down', loop: false, keepRoot: true },
    victory: { clip: 'Boxing_Practice', loop: true },
  },
  actions: {
    // The whole 2.2 s clip fitted to the dash (no range).
    'cast.Q': { clip: 'Charged_Spell_Cast', loop: false, fit: 'dash' },
    // DRAFT trim: skip the wind-up of the 3.17 s source clip.
    'cast.W': { clip: 'Left_Slash', loop: false, range: [0.6, 1.8] },
    // E (Flay) has no cast clip: it empowers the next auto-attack, which plays `attack.empowered`.
    // Like every action, upper body while moving (she keeps running), full body when standing.
    'cast.R': { clip: 'Skill_01', loop: false },
    // The auto-attack swung while a status declares `attackStyle: 'empowered'` (E, Flay).
    // DRAFT hitTime: the strike lands ~1.0 s into the 2.2 s clip; tune in the gallery (/dev/models.html).
    'attack.empowered': { clip: 'Charged_Slash', loop: false, fit: 'windup', hitTime: 1.0 },
  },
};
