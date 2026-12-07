<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import Notice from './Notice.vue';
import { useTask } from './task.js';
import { uncertain } from './http.js';
import { dateTime, money } from './display.js';

const props = defineProps({ id: String, session: Object, recovery: Object });
const actor = props.session.user.value.id;
const base = '/api/v1/reservations' + '/' + props.id;
const reservation = ref(null);
const purchase = ref(null);
const pending = ref(props.recovery.read(actor, props.id));
const allowed = ref(props.recovery.isNew(actor, props.id));
const unresolved = ref(!pending.value && !allowed.value);
const rejected = ref(false);
const outcome = ref('');
const scenario = ref('APPROVAL_PATH');
const now = ref(Date.now());
let clock;
const { busy, error, run } = useTask();
const eligible = computed(
  () =>
    reservation.value?.state === 'HELD' &&
    Date.parse(reservation.value.expires_at) > now.value &&
    !purchase.value,
);
const authorize = { auth: true };
function clear() {
  props.recovery.remove(actor, props.id);
  pending.value = null;
  unresolved.value = false;
}
function confirm(result) {
  purchase.value = result;
  clear();
  allowed.value = false;
}
async function snapshot() {
  const current = await props.session.call(base, authorize);
  reservation.value = current;
  if (current.purchase) confirm(current.purchase);
  if (current.state === 'EXPIRED') {
    clear();
    allowed.value = false;
  }
  return current;
}
async function reconcile() {
  return run(async () => {
    const current = await snapshot();
    const saved = pending.value;
    if (current.state !== 'HELD' || !saved) return;
    try {
      const attempt = await props.session.call(
        base + '/attempts/' + saved.body.attemptRef,
        authorize,
      );
      if (attempt.outcome === 'APPROVED' && attempt.purchase_id) {
        confirm(
          await props.session.call(
            '/api/v1/me/purchases/' + attempt.purchase_id,
            authorize,
          ),
        );
      } else if (attempt.outcome === 'REJECTED') {
        clear();
        rejected.value = true;
        allowed.value = true;
      }
    } catch (error) {
      if (error.code !== 'ATTEMPT_NOT_FOUND') throw error;
      unresolved.value = true;
    }
  });
}
function submit(repeat = false) {
  if (
    busy.value ||
    !eligible.value ||
    (repeat ? !pending.value : !allowed.value || pending.value)
  )
    return;
  const saved = repeat
    ? pending.value
    : props.recovery.save(actor, props.id, scenario.value);
  pending.value = saved;
  allowed.value = false;
  rejected.value = false;
  outcome.value = '';
  run(async () => {
    try {
      const result = await props.session.call(base + '/confirmation', {
        ...authorize,
        method: 'POST',
        key: saved.key,
        body: saved.body,
      });
      confirm(result);
    } catch (error) {
      if (error.code === 'PAYMENT_REJECTED') {
        clear();
        rejected.value = true;
        allowed.value = true;
      } else if (error.code === 'RESERVATION_EXPIRED') {
        clear();
        outcome.value = 'La reserva venció. No se emitieron entradas.';
        await snapshot();
      } else {
        unresolved.value = true;
        if (!uncertain(error)) await snapshot();
        throw error;
      }
    }
  });
}
onMounted(() => {
  clock = setInterval(() => {
    now.value = Date.now();
  }, 1000);
  reconcile();
});
onUnmounted(() => clearInterval(clock));
</script>

<template>
  <section class="panel">
    <h1>Tu reserva</h1>
    <Notice :busy="busy" :error="error" />
    <div v-if="reservation" class="stack">
      <p>
        Total reservado <strong>{{ money(reservation.total) }}</strong> ·
        Vigencia hasta {{ dateTime(reservation.expires_at) }}
      </p>
      <p v-for="line in reservation.lines" :key="line.id">
        {{ line.quantity }} entrada(s) · {{ money(line.unit_price) }}
      </p>
      <h2 v-if="purchase">Compra confirmada</h2>
      <p v-if="purchase">
        Se emitieron {{ purchase.ticket_count }} entradas. Referencia
        <span class="code">{{ purchase.id }}</span>.
      </p>
      <a v-if="purchase" href="/mis-entradas">Ver mis entradas</a>
      <p
        v-else-if="reservation.state === 'EXPIRED' || outcome"
        role="alert"
        class="notice"
        data-state="rechazo"
      >
        La reserva venció. No se emitieron entradas.
      </p>
      <p v-else-if="!eligible" class="notice">
        El plazo mostrado terminó. Volvé a consultar el estado de la reserva.
      </p>
      <p
        v-if="rejected && !purchase"
        role="alert"
        class="notice"
        data-state="rechazo"
      >
        Pago simulado rechazado. No se emitieron entradas.
      </p>
      <p
        v-if="(pending || unresolved) && !purchase"
        class="notice"
        data-state="indisponible"
      >
        El resultado aún no está confirmado.
        {{
          pending
            ? 'Podés consultar o repetir el mismo intento.'
            : 'Buscá el resultado en la reserva o en tus entradas.'
        }}
      </p>
      <form
        v-if="eligible && allowed && !pending && !unresolved"
        class="stack"
        @submit.prevent="submit()"
      >
        <label
          >Resultado a simular<select v-model="scenario" name="scenario">
            <option value="APPROVAL_PATH">Pago aprobado</option>
            <option value="DECLINE_PATH">Pago rechazado</option>
          </select></label
        >
        <button class="primary" type="submit" :disabled="busy">
          Confirmar pago simulado
        </button>
      </form>
      <div class="actions">
        <button :disabled="busy" @click="reconcile()">Consultar estado</button>
        <button
          v-if="pending && eligible"
          :disabled="busy"
          @click="submit(true)"
        >
          Repetir el mismo intento
        </button>
      </div>
    </div>
    <button v-else-if="error" :disabled="busy" @click="reconcile()">
      Volver a consultar
    </button>
    <a href="/mis-entradas">Historial de entradas</a>
  </section>
</template>
