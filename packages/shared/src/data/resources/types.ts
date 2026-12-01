/** A hero-specific resource kind (ADR 0014): identity and look only; max/regen/start live on the hero's `UnitDef.resource`. */
export interface ResourceDef {
  readonly id: string;
  readonly name: string;
  /** CSS colour of the HUD bar. */
  readonly color: string;
}
