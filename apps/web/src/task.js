import { onScopeDispose, ref, shallowRef } from 'vue';

export function useTask() {
  const data = shallowRef(null);
  const error = shallowRef(null);
  const busy = ref(false);
  let generation = 0;
  onScopeDispose(() => {
    generation++;
  });
  async function run(load, success) {
    const revision = ++generation;
    busy.value = true;
    error.value = null;
    try {
      const result = await load();
      if (generation !== revision) return;
      data.value = result ?? null;
      success?.(result);
      return result;
    } catch (failure) {
      if (generation === revision) error.value = failure;
    } finally {
      if (generation === revision) busy.value = false;
    }
  }
  return { data, error, busy, run };
}
