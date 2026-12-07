<script setup>
import { onMounted, ref } from 'vue';
import Notice from './Notice.vue';
import { useTask } from './task.js';
import { dateTime, money } from './display.js';

const props = defineProps({ id: String, session: Object, recovery: Object });
const { data, error, busy, run } = useTask();
const rows = ref([]);
const recoverable = props.recovery.list(props.session.user.value.id);
const source = '/api/v1/me/tickets';
function load(cursor) {
  run(
    async () => {
      if (props.id) {
        const ticket = await props.session.call(source + '/' + props.id, {
          auth: true,
        });
        const purchase = await props.session.call(
          '/api/v1/me/purchases/' + ticket.purchase_id,
          { auth: true },
        );
        return { ticket, purchase };
      }
      return props.session.call(source, { auth: true, query: { cursor } });
    },
    (page) => {
      if (!props.id)
        rows.value = cursor ? [...rows.value, ...page.items] : page.items;
    },
  );
}
onMounted(() => load());
</script>

<template>
  <section class="panel">
    <h1>{{ id ? 'Detalle de entrada' : 'Mis entradas' }}</h1>
    <Notice :busy="busy" :error="error" />
    <template v-if="id && data">
      <p>Entrada {{ data.ticket.id }}</p>
      <p>
        Emitida {{ dateTime(data.ticket.issued_at) }} ·
        {{ data.ticket.state === 'ACTIVE' ? 'Activa' : data.ticket.state }}
      </p>
      <p>Compra {{ data.purchase.id }} · {{ money(data.purchase.total) }}</p>
      <a href="/mis-entradas">Volver al historial</a>
    </template>
    <template v-else-if="!id && data">
      <p v-if="!rows.length">Todavía no tenés entradas confirmadas.</p>
      <div v-else class="grid">
        <article v-for="ticket in rows" :key="ticket.id" class="panel">
          <h3>Entrada activa</h3>
          <p>{{ dateTime(ticket.issued_at) }}</p>
          <a :href="'/mis-entradas/' + ticket.id">Ver detalle de entrada</a>
        </article>
      </div>
      <button
        v-if="data.next_cursor"
        :disabled="busy"
        @click="load(data.next_cursor)"
      >
        Más entradas
      </button>
      <section v-if="recoverable.length" class="stack">
        <h2>Operaciones por comprobar</h2>
        <a
          v-for="record in recoverable"
          :key="record.reservation"
          :href="'/reservas/' + record.reservation"
          >Consultar reserva {{ record.reservation }}</a
        >
      </section>
    </template>
    <button v-if="error" :disabled="busy" @click="load()">
      Volver a consultar
    </button>
  </section>
</template>
