<script setup>
import { computed } from 'vue';
import Access from './Access.vue';
import Catalog from './Catalog.vue';
import Event from './Event.vue';
import Reservation from './Reservation.vue';
import Recommendations from './Recommendations.vue';
import Tickets from './Tickets.vue';
import Owner from './Owner.vue';
import Admin from './Admin.vue';
import { createRecovery } from './recovery.js';
import { createOperations } from './operations.js';
import { match, useNavigation } from './navigation.js';
import { createSession } from './session.js';

const { path, go, follow } = useNavigation();
const recovery = createRecovery();
const operations = createOperations();
const session = createSession(undefined, {
  forget(owner) {
    recovery.forget(owner);
    operations.forget(owner);
  },
});
const user = session.user;
const view = computed(() => match(path.value, user.value));
function logout() {
  session.logout();
  go('/eventos');
}
</script>

<template>
  <div @click="follow">
    <header class="site-head">
      <div class="wrap header-row">
        <a class="brand" href="/"><span class="brand-icon">B</span> Butaca</a>
        <nav class="tabs" aria-label="Navegación principal">
          <a href="/eventos">Eventos</a>
          <a v-if="user?.role === 'CLIENT'" href="/recomendaciones"
            >Recomendaciones</a
          >
          <a v-if="user?.role === 'CLIENT'" href="/mis-entradas"
            >Mis entradas</a
          >
          <a
            v-if="['ADMIN', 'EVENT_OWNER'].includes(user?.role)"
            href="/gestion"
            >Gestión</a
          >
          <a v-if="user?.role === 'ADMIN'" href="/administracion"
            >Administración</a
          >
        </nav>
        <button v-if="user" @click="logout">Cerrar sesión</button>
        <a v-else href="/sesion">Ingresar</a>
      </div>
    </header>
    <main class="wrap page">
      <Access
        v-if="view.screen === 'login' || view.screen === 'register'"
        :key="path"
        :register="view.screen === 'register'"
        :next="view.next"
        :session="session"
        @navigate="go"
      />
      <section
        v-else-if="view.screen === 'denied' || view.screen === 'missing'"
        class="panel"
      >
        <h1>
          {{
            view.screen === 'denied'
              ? 'Acceso denegado'
              : 'Página no disponible'
          }}
        </h1>
        <a href="/eventos">Ver eventos</a>
      </section>
      <Catalog v-else-if="view.screen === 'catalog'" :session="session" />
      <Event
        v-else-if="view.screen === 'event'"
        :key="path + ':' + (user?.id ?? 'anonymous')"
        :id="view.id"
        :session="session"
        :recovery="recovery"
        @navigate="go"
      />
      <Reservation
        v-else-if="view.screen === 'reservation'"
        :key="path"
        :id="view.id"
        :session="session"
        :recovery="recovery"
      />
      <Recommendations
        v-else-if="view.screen === 'recommendations'"
        :key="user.id"
        :session="session"
      />
      <Tickets
        v-else-if="view.screen === 'tickets' || view.screen === 'ticket'"
        :key="path"
        :id="view.id"
        :session="session"
        :recovery="recovery"
      />
      <Owner
        v-else-if="['owner', 'edit', 'new-event'].includes(view.screen)"
        :key="path"
        :id="view.id"
        :create="view.screen === 'new-event'"
        :operations="operations"
        :session="session"
        @navigate="go"
      />
      <Admin v-else-if="view.screen === 'admin'" :session="session" />
    </main>
  </div>
</template>
