<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import Notice from './Notice.vue';
import { useTask } from './task.js';
import { dateTime, money } from './display.js';
import { useMassSale } from './mass-sale.js';

const props = defineProps({ id: String, session: Object, recovery: Object });
const emit = defineEmits(['navigate']);
const base = '/api/v1/events/' + props.id;
const event = useTask();
const { data, error, busy, run } = useTask();
const booking = useTask();
const mass = useMassSale(props.session, props.recovery, props.id);
const saleMode = computed(() => data.value?.sale_mode ?? 'CONVENTIONAL');
const scenario = ref('APPROVAL_PATH');
const workReference = ref('');
watch(saleMode, (mode) => {
  if (mode === 'MASS' && props.session.user.value?.role === 'CLIENT')
    mass.refresh();
  else mass.disconnect();
});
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
    (signal) =>
      props.session.call(base + '/availability', { query: { cursor }, signal }),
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
  if (saleMode.value === 'MASS') {
    mass.reserve(line.value);
    return;
  }
  if (saleMode.value !== 'CONVENTIONAL') return;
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
    <p v-if="data?.status === 'OPEN'" class="summary">
      {{
        saleMode === 'MASS'
          ? 'Venta masiva'
          : saleMode === 'CONVENTIONAL'
            ? 'Venta convencional'
            : 'La modalidad de venta está en transición.'
      }}
    </p>
    <section
      v-if="saleMode === 'MASS' && session.user.value?.role === 'CLIENT'"
      class="panel stack"
    >
      <h3>Sala de espera</h3>
      <Notice :busy="mass.busy.value" :error="mass.error.value" />
      <p v-if="mass.entry.value?.position">
        Tu posición <strong>{{ mass.entry.value.position }}</strong>
      </p>
      <p
        v-if="
          mass.channel.value === 'CONNECTING' ||
          mass.channel.value === 'RECONNECTING'
        "
      >
        Conectando con la sala de espera…
      </p>
      <p v-if="mass.channel.value === 'CONNECTED'">Actualización en vivo</p>
      <p
        v-if="
          mass.entry.value?.state === 'TURNED' &&
          Date.parse(mass.entry.value.validUntil) > mass.now.value
        "
      >
        Turno vigente hasta {{ dateTime(mass.entry.value.validUntil) }}
      </p>
      <p
        v-if="
          mass.entry.value?.state === 'EXPIRED' ||
          (mass.entry.value?.state === 'TURNED' &&
            Date.parse(mass.entry.value.validUntil) <= mass.now.value)
        "
      >
        Tu turno venció.
      </p>
      <p v-if="mass.entry.value?.state === 'ABANDONED'">Abandonaste la cola.</p>
      <p v-if="mass.entry.value?.state === 'CANCELLED'">
        La entrada a la cola fue cancelada.
      </p>
      <p v-if="mass.entry.value?.state === 'COMPLETED'">Turno utilizado.</p>
      <button
        v-if="
          !mass.entry.value ||
          ['EXPIRED', 'ABANDONED', 'CANCELLED', 'COMPLETED'].includes(
            mass.entry.value.state,
          )
        "
        :disabled="mass.busy.value"
        @click="mass.join"
      >
        Ingresar a la cola
      </button>
      <div v-else class="actions">
        <button @click="mass.connect">Reconectar</button
        ><button :disabled="mass.leaving.value" @click="mass.leave">
          Abandonar cola
        </button>
      </div>
    </section>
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
    <p
      v-if="
        data?.status === 'OPEN' &&
        !data.next_cursor &&
        !zones.some((zone) => zone.available > 0)
      "
      class="notice"
      data-state="indisponible"
    >
      El inventario consultado está agotado. La disponibilidad se vuelve a
      comprobar al reservar.
    </p>
    <form
      v-if="
        data?.status === 'OPEN' &&
        (saleMode === 'CONVENTIONAL' || saleMode === 'MASS')
      "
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
        :disabled="
          !line ||
          busy ||
          booking.busy.value ||
          (saleMode === 'MASS' && !mass.canReserve.value)
        "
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
    <details v-if="session.user.value?.role === 'CLIENT'" class="panel stack">
      <summary>Consultar un trabajo de venta masiva</summary>
      <Notice
        v-if="saleMode !== 'MASS'"
        :busy="mass.busy.value"
        :error="mass.error.value"
      />
      <form class="stack" @submit.prevent="mass.recover(workReference)">
        <label
          >Referencia de trabajo<input
            v-model="workReference"
            name="work_reference"
            maxlength="36"
            required
        /></label>
        <button
          :disabled="mass.busy.value || Boolean(mass.record.value.request)"
        >
          Recuperar trabajo
        </button>
      </form>
    </details>
    <section
      v-if="
        mass.record.value.request ||
        mass.record.value.booking ||
        mass.record.value.purchase ||
        mass.record.value.work
      "
      class="panel stack"
    >
      <h3>Resultado de la venta masiva</h3>
      <Notice
        v-if="saleMode !== 'MASS'"
        :busy="mass.busy.value"
        :error="mass.error.value"
      />
      <p v-if="mass.record.value.work">
        Referencia {{ mass.record.value.work.work_id }}
      </p>
      <p
        v-if="
          mass.record.value.work &&
          ['PENDING', 'RUNNING'].includes(mass.record.value.work.state)
        "
      >
        Trabajo pendiente · {{ mass.record.value.work.work_id }}
      </p>
      <p v-else-if="mass.record.value.request && !mass.record.value.work">
        Resultado incierto. Podés repetir la misma solicitud.
      </p>
      <button
        v-if="mass.record.value.request && !mass.record.value.work"
        :disabled="mass.busy.value"
        @click="mass.repeat"
      >
        Repetir la misma solicitud
      </button>
      <button
        v-if="mass.record.value.request && mass.record.value.work"
        @click="mass.check"
      >
        Consultar resultado del trabajo
      </button>
      <p v-if="mass.record.value.booking">
        Reserva confirmada · {{ money(mass.record.value.booking.total) }} ·
        hasta {{ dateTime(mass.record.value.booking.expires_at) }}
      </p>
      <p v-if="mass.record.value.paymentRejected">
        Pago simulado rechazado. No se emitieron entradas.
      </p>
      <form
        v-if="mass.canPay.value"
        @submit.prevent="mass.pay(scenario)"
        class="stack"
      >
        <label
          >Resultado a simular<select v-model="scenario" name="scenario">
            <option value="APPROVAL_PATH">Pago aprobado</option>
            <option value="DECLINE_PATH">Pago rechazado</option>
          </select></label
        >
        <button class="primary">Confirmar pago simulado</button>
      </form>
      <template v-if="mass.record.value.purchase"
        ><h3>Compra confirmada</h3>
        <p>
          Se emitieron {{ mass.record.value.purchase.ticket_count }} entradas.
        </p>
        <a href="/mis-entradas">Ver mis entradas</a></template
      >
    </section>
  </section>
</template>
