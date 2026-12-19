<script setup>
import { onMounted, ref } from 'vue';
import Notice from './Notice.vue';
import { useTask } from './task.js';
import { dateTime, money } from './display.js';
import { uncertain } from './http.js';

const props = defineProps({ id: String, session: Object, recovery: Object });
const { data, error, busy, run } = useTask();
const rows = ref([]);
const recoverable = props.recovery.list(props.session.user.value.id);
const source = '/api/v1/me/tickets';
const refunds = useTask();
const refundAction = useTask();
const refundKey = ref(null);
const refundPath = '/api/v1/tickets/' + props.id + '/refunds';
function history() {
  if (props.id)
    refunds.run((signal) =>
      props.session.call(refundPath, { auth: true, signal }),
    );
}
function requestRefund() {
  if (!props.id || refundAction.busy.value) return;
  refundKey.value ??= crypto.randomUUID();
  refundAction.run(async (signal) => {
    try {
      const result = await props.session.call(refundPath, {
        auth: true,
        method: 'POST',
        key: refundKey.value,
        signal,
      });
      refundKey.value = null;
      history();
      load();
      return result;
    } catch (error) {
      if (!uncertain(error)) refundKey.value = null;
      throw error;
    }
  });
}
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
onMounted(() => {
  load();
  history();
});
</script>

<template>
  <section class="panel">
    <h1>{{ id ? 'Detalle de entrada' : 'Mis entradas' }}</h1>
    <Notice :busy="busy" :error="error" />
    <template v-if="id && data">
      <p>Entrada {{ data.ticket.id }}</p>
      <p>
        Emitida {{ dateTime(data.ticket.issued_at) }} ·
        {{ data.ticket.state === 'ACTIVE' ? 'Activa' : 'Invalidada' }}
      </p>
      <p>Compra {{ data.purchase.id }} · {{ money(data.purchase.total) }}</p>
      <section class="panel stack">
        <h2>Devoluciones</h2>
        <Notice :busy="refunds.busy.value" :error="refunds.error.value" />
        <div
          v-for="item in refunds.data.value?.items"
          :key="item.id"
          class="notice"
        >
          <p>
            Estado
            {{
              {
                PENDING: 'Pendiente',
                APPROVED: 'Aprobada',
                REJECTED: 'Rechazada',
              }[item.state]
            }}
          </p>
          <p v-if="item.reason">Motivo: {{ item.reason }}</p>
          <p v-if="item.reimbursement">
            Reintegro simulado {{ money(item.reimbursement.amount) }}
          </p>
          <p>Referencia {{ item.id }}</p>
        </div>
        <Notice
          :busy="refundAction.busy.value"
          :error="refundAction.error.value"
        />
        <button
          v-if="
            data.ticket.state === 'ACTIVE' &&
            !refunds.data.value?.items.some((item) => item.state === 'PENDING')
          "
          :disabled="refundAction.busy.value"
          @click="requestRefund"
        >
          {{
            refundKey
              ? 'Repetir solicitud de devolución'
              : 'Solicitar devolución'
          }}
        </button>
        <button
          @click="
            history();
            load();
          "
        >
          Consultar devolución y entrada
        </button>
      </section>
      <a href="/mis-entradas">Volver al historial</a>
    </template>
    <template v-else-if="!id && data">
      <p v-if="!rows.length">Todavía no tenés entradas confirmadas.</p>
      <div v-else class="grid">
        <article v-for="ticket in rows" :key="ticket.id" class="panel">
          <h3>
            {{
              ticket.state === 'ACTIVE'
                ? 'Entrada activa'
                : 'Entrada invalidada'
            }}
          </h3>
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
