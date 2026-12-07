<script setup>
import { onMounted, ref } from 'vue';
import Notice from './Notice.vue';
import { useTask } from './task.js';
import { dateTime } from './display.js';

const props = defineProps({ session: Object });
const rows = ref([]);
const { data, error, busy, run } = useTask();
function load(cursor) {
  run(
    () => props.session.call('/api/v1/events', { query: { cursor } }),
    (page) => {
      rows.value = cursor ? [...rows.value, ...page.items] : page.items;
    },
  );
}
onMounted(() => load());
</script>

<template>
  <section class="hero">
    <div>
      <h1>Elegí tu próximo evento</h1>
      <p>Consultá funciones y actividades disponibles.</p>
    </div>
    <div class="ticket-mark" aria-hidden="true"><i></i><i></i><i></i></div>
  </section>
  <section class="stack">
    <h2>Cartelera</h2>
    <Notice :busy="busy" :error="error" />
    <p v-if="data && !rows.length" class="summary">
      Todavía no hay eventos publicados.
    </p>
    <div class="grid">
      <article v-for="event in rows" :key="event.id" class="panel event-card">
        <div class="event-poster">
          <span>{{ event.category }}</span>
        </div>
        <div class="stack">
          <h3>{{ event.title }}</h3>
          <p>
            {{ dateTime(event.starts_at, event.display_tz) }} ·
            {{ event.venue }}
          </p>
        </div>
        <a :href="'/eventos/' + event.id">Ver evento y entradas</a>
      </article>
    </div>
    <button
      v-if="data?.next_cursor"
      :disabled="busy"
      @click="load(data.next_cursor)"
    >
      Más eventos
    </button>
    <button v-if="error" :disabled="busy" @click="load()">
      Volver a consultar
    </button>
  </section>
</template>
