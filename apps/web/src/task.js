import { onScopeDispose, ref, shallowRef } from 'vue';

export function useTask() {
  const data = shallowRef(null);
  const error = shallowRef(null);
  const busy = ref(false);
  let generation = 0;
  let controller;
  onScopeDispose(() => {
    generation++;
    controller?.abort();
  });
  async function run(load, success) {
    const revision = ++generation;
    controller?.abort();
    controller = new AbortController();
    busy.value = true;
    error.value = null;
    try {
      const result = await load(controller.signal);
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
