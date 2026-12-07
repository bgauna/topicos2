<script setup>
import { onMounted, reactive, ref } from 'vue';
import Notice from './Notice.vue';
import Inventory from './Inventory.vue';
import Coordination from './Coordination.vue';
import { dateTime } from './display.js';
import { useTask } from './task.js';

const props = defineProps({
  id: String,
  create: Boolean,
  session: Object,
  operations: Object,
});
const emit = defineEmits(['navigate']);
const base = '/api/v1/owner/events';
const rows = ref([]);
const event = ref(null);
const inventoryEpoch = ref(0);
const success = ref('');
const form = reactive({
  title: '',
  description: '',
  category: '',
  organizer: '',
  venue: '',
  starts_at: '',
  display_tz: 'America/Argentina/Buenos_Aires',
  participants: '',
});
const { data, error, busy, run } = useTask();
const write = useTask();
function receive(item) {
  event.value = item;
  for (const key of Object.keys(form))
    form[key] = key === 'participants' ? item[key].join('\n') : item[key];
}
function load(cursor) {
  run(
    async () => {
      if (props.id)
        return props.session.call(base + '/' + props.id, { auth: true });
      return props.session.call(base, { auth: true, query: { cursor } });
    },
    (result) => {
      if (props.id) receive(result);
      else
        rows.value = cursor ? [...rows.value, ...result.items] : result.items;
    },
  );
}
function save() {
  success.value = '';
  const body = {
    ...form,
    participants: form.participants
      .split('\n')
      .map((name) => name.trim())
      .filter(Boolean),
  };
  if (!props.create) body.expected_revision = event.value.revision;
  write.run(
    () =>
      props.session.call(base + (props.create ? '' : '/' + props.id), {
        auth: true,
        method: props.create ? 'POST' : 'PATCH',
        body,
      }),
    (item) => {
      receive(item);
      success.value = 'Evento guardado.';
      if (props.create) emit('navigate', '/gestion/' + item.id);
    },
  );
}
function refreshAfterOperation() {
  inventoryEpoch.value++;
  load();
}
onMounted(() => {
  if (!props.create) load();
});
</script>

<template>
  <section v-if="!id && !create" class="stack">
    <div class="split">
      <h1>Gestión de eventos</h1>
      <a
        v-if="session.user.value?.role === 'EVENT_OWNER'"
        class="primary action-link"
        href="/gestion/nuevo"
        >Crear evento</a
      >
    </div>
    <Notice :busy="busy" :error="error" />
    <p v-if="data && !rows.length">Todavía no hay eventos para gestionar.</p>
    <div class="grid">
      <article v-for="item in rows" :key="item.id" class="panel">
        <h2>{{ item.title }}</h2>
        <p>
          {{ dateTime(item.starts_at, item.display_tz) }} · {{ item.venue }}
        </p>
        <span class="tag">{{ item.state }}</span>
        <a :href="'/gestion/' + item.id">Gestionar evento</a>
      </article>
    </div>
    <button
      v-if="data?.next_cursor"
      :disabled="busy"
      @click="load(data.next_cursor)"
    >
      Más eventos
    </button>
  </section>
  <template v-else>
    <a href="/gestion">Volver a gestión de eventos</a>
    <Notice :busy="busy" :error="error" />
    <section v-if="create || event" class="panel">
      <h1>{{ create ? 'Nuevo evento' : event.title }}</h1>
      <p v-if="event" class="summary">
        Estado comercial: {{ event.state }} · Revisión {{ event.revision }}
      </p>
      <form
        v-if="create || event.state === 'DRAFT'"
        class="stack"
        @submit.prevent="save"
      >
        <div class="grid">
          <label
            >Título<input
              v-model="form.title"
              name="title"
              required
              maxlength="120"
          /></label>
          <label
            >Categoría<input
              v-model="form.category"
              name="category"
              required
              maxlength="80"
          /></label>
          <label
            >Sala o lugar<input
              v-model="form.venue"
              name="venue"
              required
              maxlength="120"
          /></label>
          <label
            >Organizador<input
              v-model="form.organizer"
              name="organizer"
              required
              maxlength="120"
          /></label>
          <label
            >Fecha y hora con zona<input
              v-model="form.starts_at"
              name="starts_at"
              required
              placeholder="2027-03-12T21:00:00-03:00"
          /></label>
          <label
            >Zona horaria de presentación<input
              v-model="form.display_tz"
              name="display_tz"
              required
          /></label>
        </div>
        <label
          >Descripción<textarea
            v-model="form.description"
            name="description"
            required
            maxlength="1000"
          ></textarea>
        </label>
        <label
          >Participantes, uno por línea<textarea
            v-model="form.participants"
            name="participants"
            required
          ></textarea>
        </label>
        <button class="primary" type="submit" :disabled="write.busy.value">
          Guardar evento
        </button>
      </form>
      <p v-else>{{ event.description }}</p>
      <Notice
        :busy="write.busy.value"
        :error="write.error.value"
        :success="success"
      />
    </section>
    <Inventory
      v-if="event"
      :key="inventoryEpoch"
      :event="event"
      :session="session"
      :operations="operations"
      @updated="load()"
    />
    <Coordination
      v-if="event"
      :event="event"
      :session="session"
      :operations="operations"
      @updated="refreshAfterOperation()"
    />
  </template>
</template>
