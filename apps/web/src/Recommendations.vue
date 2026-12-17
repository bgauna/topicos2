<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { dateTime } from './display.js';
import { CoreError } from './http.js';
import Notice from './Notice.vue';

const props = defineProps({ session: Object });
const identity = props.session.user.value;
const rankingPath = '/api/v1/recommendations';
const preferencesPath = rankingPath + '/preferences';
const signals = {
  preference: 'Preferencias elegidas',
  history: 'Historial de compras',
  popularity: 'Popularidad',
  proximity: 'Cercanía de la fecha',
};
const percent = new Intl.NumberFormat('es-AR', {
  style: 'percent',
  maximumFractionDigits: 2,
});
const format = (points) => percent.format(points / 10000);
const category = ref('');
const selection = ref([]);
const profileReady = ref(false);
const saving = ref(false);
const profileError = ref();
const saved = ref('');
const rank = ref();
const reading = ref(false);
const rankError = ref();
let profileRequest, rankingRequest;

const current = (request) =>
  props.session.user.value === identity && !request.signal.aborted;
async function loadRanking() {
  rankingRequest?.abort();
  const request = new AbortController();
  rankingRequest = request;
  rank.value = undefined;
  rankError.value = undefined;
  reading.value = true;
  try {
    const result = await props.session.call(rankingPath, {
      auth: true,
      signal: request.signal,
    });
    if (current(request)) rank.value = result;
  } catch (error) {
    if (current(request)) rankError.value = error;
  } finally {
    if (current(request)) reading.value = false;
  }
}
async function profile(replacement, refreshRanking = false) {
  if (saving.value) return;
  profileRequest?.abort();
  const request = new AbortController();
  profileRequest = request;
  saving.value = true;
  profileError.value = undefined;
  saved.value = '';
  try {
    const result = await props.session.call(preferencesPath, {
      auth: true,
      ...(replacement === undefined
        ? {}
        : { method: 'PUT', body: { categories: replacement } }),
      signal: request.signal,
    });
    if (!current(request)) return;
    selection.value = result.categories;
    profileReady.value = true;
    if (replacement !== undefined) {
      category.value = '';
      saved.value = result.categories.length
        ? 'Preferencias guardadas.'
        : 'Preferencias vaciadas.';
    }
    if (replacement !== undefined || refreshRanking) void loadRanking();
  } catch (error) {
    if (current(request)) profileError.value = error;
  } finally {
    if (current(request)) saving.value = false;
  }
}
function addCategory() {
  const value = category.value.trim().toLowerCase().normalize('NFC');
  saved.value = '';
  profileError.value = undefined;
  if (
    !value ||
    value.length > 80 ||
    selection.value.includes(value) ||
    selection.value.length >= 20
  ) {
    profileError.value = new CoreError(
      'INVALID_INPUT',
      'Elegí hasta 20 categorías distintas de hasta 80 caracteres.',
    );
    return;
  }
  selection.value.push(value);
  category.value = '';
}
function removeCategory(value) {
  selection.value = selection.value.filter((item) => item !== value);
  saved.value = '';
  profileError.value = undefined;
}
onMounted(() => {
  void profile();
  void loadRanking();
});
onBeforeUnmount(() => {
  profileRequest?.abort();
  rankingRequest?.abort();
});
</script>

<template>
  <h1>Mis recomendaciones</h1>
  <section class="panel stack" aria-labelledby="preferences-title">
    <h2 id="preferences-title">Mis preferencias</h2>
    <form class="actions" @submit.prevent="addCategory">
      <label
        >Categoría
        <input
          v-model="category"
          name="category"
          maxlength="80"
          :disabled="!profileReady || saving"
        />
      </label>
      <button
        type="submit"
        :disabled="!profileReady || saving || !category.trim()"
      >
        Agregar categoría
      </button>
    </form>
    <ul
      v-if="selection.length"
      class="actions"
      aria-label="Categorías elegidas"
    >
      <li v-for="value in selection" :key="value">
        <button type="button" :disabled="saving" @click="removeCategory(value)">
          Quitar {{ value }}
        </button>
      </li>
    </ul>
    <p v-else-if="profileReady">Todavía no elegiste categorías.</p>
    <div class="actions">
      <button
        class="primary"
        :disabled="!profileReady || saving"
        @click="profile([...selection])"
      >
        Guardar preferencias
      </button>
      <button :disabled="!profileReady || saving" @click="profile([])">
        Vaciar preferencias
      </button>
      <button
        v-if="profileError"
        :disabled="saving"
        @click="profile(undefined, true)"
      >
        Volver a consultar preferencias
      </button>
    </div>
    <Notice :busy="saving" :success="saved" :error="profileError" />
  </section>
  <section class="stack" aria-labelledby="ranking-title">
    <h2 id="ranking-title">Eventos recomendados</h2>
    <Notice :busy="reading" :error="rankError" />
    <button v-if="rankError" :disabled="reading" @click="loadRanking">
      Volver a consultar recomendaciones
    </button>
    <template v-if="rank">
      <p class="tag">
        {{
          rank.mode === 'COLD_START'
            ? 'Selección inicial'
            : 'Ranking personalizado'
        }}
      </p>
      <p v-if="rank.mode === 'COLD_START'">
        La selección inicial usa popularidad y cercanía de la fecha.
      </p>
      <p v-if="!rank.items.length" class="summary">
        Todavía no hay eventos para recomendar.
      </p>
      <div v-else class="grid">
        <article
          v-for="item in rank.items"
          :key="item.id"
          class="panel event-card"
        >
          <div class="event-poster">
            <span>{{ item.category }}</span>
          </div>
          <h3>{{ item.title }}</h3>
          <p>
            <time :datetime="item.starts_at">{{
              dateTime(item.starts_at)
            }}</time>
            · {{ format(item.score) }} de afinidad
          </p>
          <details>
            <summary>Por qué aparece</summary>
            <ul aria-label="Aportes a la puntuación">
              <li v-for="(points, name) in item.contributions" :key="name">
                {{ signals[name] }} · {{ format(points) }}
              </li>
            </ul>
          </details>
          <a :href="'/eventos/' + item.id">Ver evento y entradas</a>
        </article>
      </div>
    </template>
  </section>
</template>
