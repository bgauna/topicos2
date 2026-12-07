<script setup>
import { onMounted, ref } from 'vue';
import Notice from './Notice.vue';
import { useTask } from './task.js';
import { money } from './display.js';

const props = defineProps({
  event: Object,
  session: Object,
  operations: Object,
});
const emit = defineEmits(['updated']);
const base = '/api/v1/owner/events/' + props.event.id;
const zones = ref([]);
const selected = ref('');
const code = ref('');
const mode = ref('GENERAL');
const count = ref(0);
const price = ref('');
const seatCodes = ref('');
const success = ref('');
const { data, error, busy, run } = useTask();
const write = useTask();
function choose() {
  const item = zones.value.find(({ id }) => id === selected.value);
  code.value = item?.zone_code ?? '';
  mode.value = item?.mode ?? 'GENERAL';
  count.value = item?.capacity ?? 0;
  price.value = item?.price ?? '';
  seatCodes.value =
    item?.seats
      .map(({ seat_code, enabled }) => (enabled ? '' : '!') + seat_code)
      .join('\n') ?? '';
}
function load(cursor) {
  run(
    () =>
      props.session.call(base + '/inventory', {
        auth: true,
        query: { cursor },
      }),
    (result) => {
      zones.value = cursor ? [...zones.value, ...result.zones] : result.zones;
      if (!cursor && selected.value) choose();
    },
  );
}
function configuration(structure) {
  const patch = { zone_code: code.value.trim(), price: price.value };
  if (structure) {
    patch.mode = mode.value;
    if (mode.value === 'GENERAL') patch.capacity = count.value;
    else
      patch.seats = seatCodes.value
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => ({
          seat_code: line.startsWith('!') ? line.slice(1) : line,
          enabled: !line.startsWith('!'),
        }));
  }
  return { expected_revision: data.value.revision, zones: [patch] };
}
function save() {
  success.value = '';
  const body = configuration(props.event.state === 'DRAFT');
  write.run(
    () =>
      props.session.call(base + '/inventory', {
        auth: true,
        method: 'PUT',
        body,
      }),
    () => {
      success.value = 'Configuración guardada.';
      load();
    },
  );
}
function stageCritical() {
  props.operations.propose(props.event.id, configuration(true));
  success.value = 'Propuesta preparada. Confirmala en Operaciones de venta.';
  emit('updated');
}
onMounted(() => load());
</script>

<template>
  <section class="panel">
    <div class="split">
      <h2>Inventario y precios</h2>
      <button :disabled="busy" @click="load()">Consultar inventario</button>
    </div>
    <Notice :busy="busy" :error="error" />
    <template v-if="data">
      <p class="summary">Revisión de configuración {{ data.revision }}</p>
      <p v-if="!zones.length">El evento aún no tiene zonas.</p>
      <ul v-else>
        <li v-for="item in zones" :key="item.id">
          {{ item.zone_code }} · {{ item.mode }} · {{ money(item.price) }} ·
          {{
            item.mode === 'GENERAL'
              ? item.capacity + ' de capacidad'
              : item.seats.length + ' asientos'
          }}
        </li>
      </ul>
      <button
        v-if="data.next_cursor"
        :disabled="busy"
        @click="load(data.next_cursor)"
      >
        Más zonas
      </button>
      <form
        v-if="['DRAFT', 'PUBLISHED'].includes(event.state)"
        class="stack"
        @submit.prevent="save"
      >
        <div class="grid">
          <label
            >Zona a configurar<select
              v-model="selected"
              name="zone_id"
              @change="choose"
            >
              <option value="">Nueva zona</option>
              <option v-for="item in zones" :key="item.id" :value="item.id">
                {{ item.zone_code }}
              </option>
            </select></label
          >
          <label
            >Código de zona<input
              v-model="code"
              name="zone_code"
              :readonly="Boolean(selected)"
              required
              maxlength="64"
          /></label>
          <label
            >Modalidad<select v-model="mode" name="zone_mode">
              <option value="GENERAL">General</option>
              <option value="NUMBERED">Numerada</option>
            </select></label
          >
          <label v-if="mode === 'GENERAL'"
            >Capacidad<input
              v-model.number="count"
              name="capacity"
              type="number"
              min="0"
              max="2147483647"
              required
          /></label>
          <label
            >Precio unitario ARS<input
              v-model="price"
              name="price"
              placeholder="8500.00"
              required
              inputmode="decimal"
              pattern="[0-9]+[.][0-9]{2}"
          /></label>
        </div>
        <label v-if="mode === 'NUMBERED'"
          >Asientos por línea. Escribí ! delante de los deshabilitados.<textarea
            v-model="seatCodes"
            name="seat_codes"
          ></textarea>
        </label>
        <div class="actions">
          <button
            v-if="event.state === 'DRAFT' || selected"
            class="primary"
            type="submit"
            :disabled="busy || write.busy.value"
          >
            {{
              event.state === 'DRAFT'
                ? 'Guardar inventario'
                : 'Actualizar solo el precio'
            }}
          </button>
          <button
            v-if="event.state === 'PUBLISHED'"
            type="button"
            :disabled="
              busy ||
              write.busy.value ||
              !code.trim() ||
              !/^[0-9]+[.][0-9]{2}$/.test(price)
            "
            @click="stageCritical"
          >
            Proponer cambio estructural
          </button>
        </div>
      </form>
      <Notice
        :busy="write.busy.value"
        :error="write.error.value"
        :success="success"
      />
    </template>
  </section>
</template>
