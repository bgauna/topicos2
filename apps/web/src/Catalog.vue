<script setup>
import { onMounted, ref } from 'vue';
import Notice from './Notice.vue';
import { useTask } from './task.js';
import { dateTime } from './display.js';

const props = defineProps({ session: Object });
const rows = ref([]);
const filters = ref({
  category: '',
  organizer: '',
  participant: '',
  from: '',
  to: '',
});
const active = ref({});
const { data, error, busy, run } = useTask();
function load(cursor, search = active.value) {
  const searching = Object.values(search).some(Boolean);
  run(
    (signal) =>
      props.session.call(
        searching ? '/api/v1/events/search' : '/api/v1/events',
        { query: { ...search, cursor }, signal },
      ),
    (page) => {
      rows.value = cursor ? [...rows.value, ...page.items] : page.items;
    },
  );
}
function search() {
  const query = {};
  for (const [key, value] of Object.entries(filters.value))
    if (value.trim())
      query[key] = ['from', 'to'].includes(key)
        ? new Date(value).toISOString()
        : value.trim();
  active.value = query;
  rows.value = [];
  load(undefined, query);
}
function reset() {
  filters.value = {
    category: '',
    organizer: '',
    participant: '',
    from: '',
    to: '',
  };
  search();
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
    <form class="panel stack" @submit.prevent="search">
      <div class="grid">
        <label
          >Categoría<input v-model="filters.category" name="category"
        /></label>
        <label
          >Organizador<input v-model="filters.organizer" name="organizer"
        /></label>
        <label
          >Participante<input v-model="filters.participant" name="participant"
        /></label>
        <label
          >Desde<input v-model="filters.from" name="from" type="datetime-local"
        /></label>
        <label
          >Hasta (exclusivo)<input
            v-model="filters.to"
            name="to"
            type="datetime-local"
        /></label>
      </div>
      <div class="actions">
        <button class="primary" :disabled="busy">Buscar eventos</button
        ><button type="button" @click="reset">Limpiar filtros</button>
      </div>
    </form>
    <Notice :busy="busy" :error="error" />
    <p v-if="data && !rows.length" class="summary">
      {{
        Object.values(active).some(Boolean)
          ? 'No hay eventos que coincidan con los filtros.'
          : 'Todavía no hay eventos publicados.'
      }}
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
