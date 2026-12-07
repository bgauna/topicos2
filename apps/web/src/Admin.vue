<script setup>
import { onMounted, ref } from 'vue';
import Notice from './Notice.vue';
import { useTask } from './task.js';
import { dateTime, money } from './display.js';

const props = defineProps({ session: Object });
const sections = {
  users: 'Usuarios',
  events: 'Eventos',
  sales: 'Ventas',
  operations: 'Diagnóstico',
};
const section = ref('users');
const rows = ref([]);
const detail = ref(null);
const filter = ref('');
const success = ref('');
const { data, error, busy, run } = useTask();
const action = useTask();
const base = '/api/v1/admin/';
function select(tab) {
  section.value = tab;
  rows.value = [];
  detail.value = null;
  filter.value = '';
  success.value = '';
  action.run(async () => null);
  load();
}
function load(cursor) {
  const tab = section.value;
  const field = { events: 'owner_id', sales: 'event_id' }[tab];
  const query = {
    ...(cursor ? { cursor } : {}),
    ...(field && filter.value ? { [field]: filter.value } : {}),
  };
  run(
    () => props.session.call(base + tab, { auth: true, query }),
    (page) => {
      if (page.items)
        rows.value = cursor ? [...rows.value, ...page.items] : page.items;
    },
  );
}
function account(id) {
  success.value = '';
  action.run(
    () => props.session.call(base + 'users/' + id, { auth: true }),
    (user) => {
      detail.value = user;
    },
  );
}
function promote() {
  const id = detail.value.id;
  action.run(
    () =>
      props.session.call(base + 'users/' + id + '/role', {
        method: 'PATCH',
        auth: true,
        body: { role: 'EVENT_OWNER' },
      }),
    (result) => {
      detail.value = result;
      success.value = 'Cuenta promovida a Event Owner.';
      load();
    },
  );
}
onMounted(() => load());
</script>

<template>
  <div class="hero small">
    <div>
      <h1>Administración</h1>
      <p>Cuentas, eventos, ventas y estado de la plataforma.</p>
    </div>
  </div>
  <nav class="tabs" aria-label="Consultas administrativas">
    <button
      v-for="(label, key) in sections"
      :key="key"
      :aria-pressed="section === key"
      @click="select(key)"
    >
      {{ label }}
    </button>
  </nav>
  <section class="panel">
    <div class="split">
      <h2>{{ sections[section] }}</h2>
      <button :disabled="busy" @click="load()">Actualizar consulta</button>
    </div>
    <form
      v-if="section === 'events' || section === 'sales'"
      class="actions"
      @submit.prevent="load()"
    >
      <label
        >{{ section === 'events' ? 'ID del titular' : 'ID del evento'
        }}<input v-model.trim="filter" name="admin_filter"
      /></label>
      <button :disabled="busy">Filtrar</button>
    </form>
    <Notice :busy="busy" :error="error" />
    <p v-if="data?.items && !rows.length">
      La consulta no devolvió resultados.
    </p>
    <div v-if="rows.length" class="scroll-table">
      <table>
        <thead>
          <tr>
            <th scope="col">Referencia</th>
            <th scope="col">
              {{ section === 'users' ? 'Rol' : 'Estado o importe' }}
            </th>
            <th scope="col">Consulta</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <td>{{ row.title ?? row.id }}</td>
            <td>{{ row.role ?? row.state ?? money(row.total) }}</td>
            <td v-if="section === 'users'">
              <button :disabled="action.busy.value" @click="account(row.id)">
                Ver cuenta
              </button>
            </td>
            <td v-else-if="section === 'events'">
              <a :href="'/gestion/' + row.id">Gestionar</a>
            </td>
            <td v-else>{{ dateTime(row.confirmed_at) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <button
      v-if="data?.next_cursor"
      :disabled="busy"
      @click="load(data.next_cursor)"
    >
      Más resultados
    </button>
    <div v-if="section === 'users' && detail" class="panel">
      <h3>Cuenta {{ detail.id }}</h3>
      <p>
        {{ detail.role }} ·
        {{ detail.enabled ? 'Habilitada' : 'Deshabilitada' }}
      </p>
      <button
        v-if="detail.role === 'CLIENT' && detail.enabled"
        class="primary"
        :disabled="action.busy.value"
        @click="promote"
      >
        Promover a Event Owner
      </button>
    </div>
    <Notice
      v-if="section === 'users'"
      :busy="action.busy.value"
      :error="action.error.value"
      :success="success"
    />
    <template v-if="section === 'operations' && data?.identity">
      <p
        class="notice"
        :data-state="data.status === 'PARTIAL' ? 'indisponible' : 'correcto'"
      >
        {{
          data.status === 'PARTIAL'
            ? 'Diagnóstico parcial'
            : 'Diagnóstico disponible'
        }}
      </p>
      <div class="grid">
        <article class="panel">
          <h3>Identity</h3>
          <p>Disponible</p>
        </article>
        <article
          v-for="(item, service) in {
            Catalog: data.catalog,
            Ticketing: data.ticketing,
          }"
          :key="service"
          class="panel"
        >
          <h3>{{ service }}</h3>
          <template v-if="item">
            <p>Mensajes pendientes: {{ item.outbox.pending }}</p>
            <p v-if="item.outbox.oldest_seconds !== null">
              Más antiguo: {{ Math.floor(item.outbox.oldest_seconds) }} s
            </p>
            <p v-if="item.expiration">
              Vencimientos pendientes: {{ item.expiration.pending
              }}<span v-if="item.expiration.oldest_seconds !== null">
                · {{ Math.floor(item.expiration.oldest_seconds) }} s</span
              >
            </p>
            <p v-if="item.intents">
              Intenciones activas: {{ item.intents.pending }} · En reintento:
              {{ item.retrying_intents }}
            </p>
          </template>
          <p v-else>Sin datos del servicio.</p>
        </article>
      </div>
    </template>
  </section>
</template>
