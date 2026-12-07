<script setup>
import { computed, onMounted, ref } from 'vue';
import { useTask } from './task.js';
import Notice from './Notice.vue';

const props = defineProps({
  event: Object,
  session: Object,
  operations: Object,
});
const emit = defineEmits(['updated']);
const actor = props.session.user.value.id;
const eventId = props.event.id;
const base = '/api/v1/owner/events/' + eventId + '/operations/';
const pending = ref(props.operations.read(actor, eventId));
const reference = ref(pending.value?.id ?? '');
const outcome = ref(null);
const mode = ref('');
const draft = computed(() => props.operations.draft(eventId));
const { busy, error, run } = useTask();
const labels = {
  PUBLISH: 'Publicar y abrir venta',
  TEMPORARY_CLOSE: 'Cerrar temporalmente',
  REOPEN: 'Reabrir venta',
  FINISH: 'Finalizar evento',
  CANCEL: 'Cancelar evento',
  CRITICAL_INVENTORY_CHANGE: 'Aplicar cambio estructural',
};
const phases = {
  CLOSING: 'Cerrando venta',
  PREPARING: 'Preparando inventario',
  PREPARED: 'Inventario preparado',
  PUBLISHED: 'Apertura pendiente',
  COMPLETED: 'Operación completada',
  REJECTED: 'Operación rechazada',
};
const available = computed(() => {
  if (props.event.state === 'DRAFT') return ['PUBLISH', 'CANCEL'];
  if (props.event.state !== 'PUBLISHED') return [];
  return [
    'TEMPORARY_CLOSE',
    'REOPEN',
    'FINISH',
    'CANCEL',
    ...(draft.value ? ['CRITICAL_INVENTORY_CHANGE'] : []),
  ];
});
function receive(reply) {
  outcome.value = reply;
  if (['COMPLETED', 'REJECTED'].includes(reply.phase)) {
    if (pending.value?.id === reply.operation_id) {
      if (pending.value.body.operation === 'CRITICAL_INVENTORY_CHANGE')
        props.operations.drop(eventId);
      props.operations.clear(actor, eventId);
      pending.value = null;
    }
    emit('updated');
  }
}
function write() {
  const command = pending.value;
  if (busy.value || !command) return;
  reference.value = command.id;
  outcome.value = null;
  run(async () => {
    try {
      return await props.session.call(base + command.id, {
        method: 'PUT',
        auth: true,
        body: command.body,
      });
    } catch (error) {
      if (error.code === 'EVENT_HAS_CONFIRMED_SALES')
        return props.session.call(base + command.id, { auth: true });
      throw error;
    }
  }, receive);
}
function dispatch() {
  if (!available.value.includes(mode.value) || pending.value || busy.value)
    return;
  const operation = mode.value;
  pending.value = props.operations.save(actor, eventId, {
    operation,
    expected_revision: props.event.revision,
    payload: operation === 'CRITICAL_INVENTORY_CHANGE' ? draft.value : {},
  });
  write();
}
function consult() {
  if (!/^[0-9a-f-]{36}$/i.test(reference.value)) return;
  outcome.value = null;
  run(
    () => props.session.call(base + reference.value, { auth: true }),
    receive,
  );
}
onMounted(() => {
  if (pending.value) consult();
});
</script>

<template>
  <section class="panel">
    <h2>Operaciones de venta</h2>
    <form
      v-if="available.length && !pending"
      class="stack"
      @submit.prevent="dispatch"
    >
      <label
        >Operación<select v-model="mode" name="operation" required>
          <option value="">Elegí una operación</option>
          <option v-for="item in available" :key="item" :value="item">
            {{ labels[item] }}
          </option>
        </select></label
      >
      <button class="primary" type="submit" :disabled="busy || !mode">
        Enviar operación
      </button>
    </form>
    <p v-if="pending" class="notice" data-state="indisponible">
      Operación por comprobar. Las consultas y repeticiones conservan la
      referencia enviada.
    </p>
    <form class="actions" @submit.prevent="consult">
      <label
        >Referencia de operación<input
          v-model.trim="reference"
          name="operation_ref"
          required
      /></label>
      <button type="submit" :disabled="busy || !reference">
        Consultar operación
      </button>
      <button v-if="pending" type="button" :disabled="busy" @click="write()">
        Repetir la misma operación
      </button>
    </form>
    <Notice :busy="busy" :error="error" />
    <div
      v-if="outcome"
      class="notice"
      :data-state="
        outcome.phase === 'COMPLETED'
          ? 'correcto'
          : outcome.phase === 'REJECTED'
            ? 'rechazo'
            : 'indisponible'
      "
      role="status"
    >
      <strong>{{ phases[outcome.phase] }}</strong>
      <p>
        Puerta de venta
        {{
          outcome.current?.gate === 'OPEN'
            ? 'abierta'
            : outcome.current
              ? 'cerrada'
              : 'sin confirmar'
        }}
      </p>
      <p v-if="outcome.closing?.rejection_code === 'EVENT_HAS_CONFIRMED_SALES'">
        La cancelación se rechazó porque hay ventas confirmadas.
      </p>
    </div>
  </section>
</template>
