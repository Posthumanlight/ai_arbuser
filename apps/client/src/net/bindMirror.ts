import type { Callbacks } from '@colyseus/schema';
import type { StateMirror } from './StateMirror';

/** The slice of Colyseus' `Callbacks.get(room)` result that the binding uses. */
type StateCallbacks = ReturnType<typeof Callbacks.get>;

type Fields = Record<string, unknown>;

const fieldKeys = new Map<string, string[]>();
const scratchByName = new Map<string, Fields>();

/** Copies a Schema child's fields into a per-component scratch object (field names cached per component). */
const plain = (name: string, child: object): Fields => {
  let keys = fieldKeys.get(name);
  if (!keys) {
    keys = Object.keys((child as { toJSON(): Fields }).toJSON());
    fieldKeys.set(name, keys);
  }
  let scratch = scratchByName.get(name);
  if (!scratch) {
    scratch = {};
    scratchByName.set(name, scratch);
  }
  for (const key of keys) scratch[key] = (child as Fields)[key];
  return scratch;
};

/**
 * Wires Colyseus schema callbacks (add/remove on `entities`, ref and field changes per component) into
 * the mirror. Generic by component name: the caller supplies the names to watch (shared sync specs).
 * The caller calls `mirror.commit(...)` after each patch (`room.onStateChange`).
 */
export function bindMirror(callbacks: StateCallbacks, mirror: StateMirror, componentNames: readonly string[]): void {
  const cb = callbacks as unknown as {
    onAdd(prop: string, h: (entity: object, key: string) => void, immediate?: boolean): () => void;
    onRemove(prop: string, h: (entity: object, key: string) => void): () => void;
    listen(instance: object, prop: string, h: (value: object | undefined) => void, immediate?: boolean): () => void;
    onChange(instance: object, h: () => void): () => void;
  };
  const unbinders = new Map<string, (() => void)[]>();

  cb.onAdd(
    'entities',
    (entity, id) => {
      mirror.addEntity(id);
      const offs: (() => void)[] = [];
      for (const name of componentNames) {
        let offChange: (() => void) | undefined;
        offs.push(
          cb.listen(
            entity,
            name,
            (child) => {
              offChange?.();
              offChange = undefined;
              if (!child) {
                mirror.clearComponent(id, name);
                return;
              }
              mirror.setComponent(id, name, plain(name, child));
              offChange = cb.onChange(child, () => mirror.setComponent(id, name, plain(name, child)));
            },
            true,
          ),
        );
        offs.push(() => offChange?.());
      }
      unbinders.set(id, offs);
    },
    true,
  );
  cb.onRemove('entities', (_entity, id) => {
    for (const off of unbinders.get(id) ?? []) off();
    unbinders.delete(id);
    mirror.removeEntity(id);
  });
}
