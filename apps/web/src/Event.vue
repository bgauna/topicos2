<script setup>
import { computed, onMounted, ref } from 'vue';
import Notice from './Notice.vue';
import { useTask } from './task.js';
import { dateTime, money } from './display.js';

const props = defineProps({ id: String, session: Object, recovery: Object });
const emit = defineEmits(['navigate']);
const base = '/api/v1/events/' + props.id;
const event = useTask();
const { data, error, busy, run } = useTask();
const booking = useTask();
const zones = ref([]);
const zoneId = ref('');
const seat = ref('');
const amount = ref(1);
const zone = computed(() => zones.value.find(({ id }) => id === zoneId.value));
const line = computed(() => {
  const item = zone.value;
  if (!item || item.available === 0) return null;
  const quote = {
    zone_id: item.id,
    mode: item.mode,
    price: item.price,
    price_revision: item.price_revision,
  };
  if (item.mode === 'NUMBERED')
    return item.seats.some(({ id }) => id === seat.value)
      ? { ...quote, quantity: 1, seat_id: seat.value }
      : null;
  return Number.isInteger(amount.value) &&
    amount.value > 0 &&
    amount.value <= item.available
    ? { ...quote, quantity: amount.value }
    : null;
});
const occupied = computed(() => booking.error.value?.code === 'CONFLICT');
function load(cursor) {
  run(
    () => props.session.call(base + '/availability', { query: { cursor } }),
    (page) => {
      zones.value =
        page.status === 'OPEN'
          ? cursor
            ? [...zones.value, ...page.zones]
            : page.zones
          : [];
      if (!cursor) {
        zoneId.value = '';
        seat.value = '';
      }
    },
  );
}
function reserve() {
  if (!line.value || data.value?.status !== 'OPEN' || booking.busy.value)
    return;
  const actor = props.session.user.value;
  if (actor?.role !== 'CLIENT') return;
  booking.run(
    () =>
      props.session.call(base + '/reservations', {
        auth: true,
        method: 'POST',
        body: { lines: [line.value] },
      }),
    ({ id }) => {
      props.recovery.register(actor.id, id);
      emit('navigate', '/reservas/' + id);
    },
  );
}
onMounted(() => {
  event.run(() => props.session.call(base));
  load();
});
</script>

<template>
  <a href="/eventos">Volver a la cartelera</a>
  <Notice :busy="event.busy.value" :error="event.error.value" />
  <section v-if="event.data.value" class="hero small">
    <div>
      <h1>{{ event.data.value.title }}</h1>
      <p>
        {{ dateTime(event.data.value.starts_at, event.data.value.display_tz) }}
        · {{ event.data.value.venue }}
      </p>
    </div>
    <div class="ticket-mark" aria-hidden="true"><i></i><i></i><i></i></div>
  </section>
  <section v-if="event.data.value" class="panel">
    <h2>Sobre el evento</h2>
    <p>{{ event.data.value.description }}</p>
    <p>
      Organiza {{ event.data.value.organizer }} ·
      {{ event.data.value.participants.join(', ') }}
    </p>
  </section>
  <section v-if="event.data.value" class="panel" aria-label="Elige tu entrada">
    <div class="split">
      <h2>Elegí tu entrada</h2>
      <button :disabled="busy || booking.busy.value" @click="load()">
        Actualizar disponibilidad
      </button>
    </div>
    <Notice :busy="busy" :error="error" />
    <p
      v-if="data && data.status !== 'OPEN'"
      class="notice"
      data-state="indisponible"
    >
      {{
        {
          CLOSED: 'Venta cerrada.',
          PENDING: 'La habilitación de venta está pendiente.',
          UNKNOWN: 'No se pudo comprobar la disponibilidad.',
        }[data.status]
      }}
    </p>
    <form
      v-if="data?.status === 'OPEN'"
      class="stack"
      @submit.prevent="reserve"
    >
      <p class="summary">La disponibilidad se confirma al reservar.</p>
      <label
        >Zona<select
          v-model="zoneId"
          name="zone"
          :disabled="busy || booking.busy.value"
          @change="
            seat = '';
            amount = 1;
          "
        >
          <option value="" disabled>Elegí una zona</option>
          <option
            v-for="item in zones"
            :key="item.id"
            :value="item.id"
            :disabled="!item.available"
          >
            {{ item.zone_code }} · {{ money(item.price) }} ·
            {{ item.available }} libres
          </option>
        </select></label
      >
      <label v-if="zone?.mode === 'NUMBERED'"
        >Asiento<select
          v-model="seat"
          name="seat"
          :disabled="busy || booking.busy.value"
        >
          <option value="" disabled>Elegí un asiento</option>
          <option v-for="item in zone.seats" :key="item.id" :value="item.id">
            {{ item.seat_code }}
          </option>
        </select></label
      >
      <label v-if="zone?.mode === 'GENERAL'"
        >Cantidad<input
          v-model.number="amount"
          name="amount"
          type="number"
          min="1"
          :max="zone.available"
          :disabled="busy || booking.busy.value"
          required
      /></label>
      <p v-if="zone">Precio unitario {{ money(zone.price) }}</p>
      <button
        v-if="session.user.value?.role === 'CLIENT'"
        class="primary"
        type="submit"
        :disabled="!line || busy || booking.busy.value"
      >
        Reservar
      </button>
      <a v-else-if="!session.user.value" href="/sesion"
        >Ingresar para reservar</a
      >
    </form>
    <button
      v-if="data?.status === 'OPEN' && data.next_cursor"
      :disabled="busy"
      @click="load(data.next_cursor)"
    >
      Más zonas
    </button>
    <p v-if="occupied" class="notice" data-state="rechazo" role="alert">
      La selección ya no está disponible. Actualizá para ver asientos y cupos
      libres.
    </p>
    <Notice v-else :busy="booking.busy.value" :error="booking.error.value" />
  </section>
</template>
