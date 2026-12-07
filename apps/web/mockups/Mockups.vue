<script setup>
import { computed, ref } from 'vue';

const journeys = {
  cliente: {
    label: 'Cliente',
    title: 'Entradas en primera fila',
    description: 'Del catálogo al historial de entradas.',
    steps: [
      [
        'Registro',
        'Crear cuenta',
        'Tu cuenta quedó creada.',
        'El correo ya tiene una cuenta.',
      ],
      [
        'Sesión',
        'Iniciar sesión',
        'Sesión iniciada.',
        'Revisá el correo y la contraseña.',
      ],
      [
        'Catálogo',
        'Explorar eventos',
        'Hay funciones publicadas para elegir.',
        'No pudimos cargar el catálogo.',
      ],
      [
        'Detalle',
        'Noches en el Planetario',
        'Sala Norte · 12 de marzo, 21:00',
        'El evento ya no está disponible.',
      ],
      [
        'Selección',
        'Elegir platea o zona',
        'Platea A08 · ARS 8500,00',
        'Ese asiento acaba de quedar ocupado.',
      ],
      [
        'Reserva',
        'Reservar selección',
        'Reserva vigente hasta las 20:25.',
        'El precio cambió. Revisá la cotización.',
      ],
      [
        'Compra',
        'Confirmar pago simulado',
        'Compra confirmada por la ticketera.',
        'Pago simulado rechazado.',
      ],
      [
        'Historial',
        'Mis entradas',
        'Platea A08 · Ticket disponible.',
        'No se pudo cargar el historial.',
      ],
    ],
  },
  propietario: {
    label: 'Event Owner',
    title: 'Gestionar mi programación',
    description: 'Del borrador al seguimiento de la venta.',
    steps: [
      [
        'Sesión',
        'Ingresar al espacio de gestión',
        'Sesión iniciada como propietario.',
        'La sesión requiere renovación.',
      ],
      [
        'Mis eventos',
        'Editar Noches en el Planetario',
        'Borrador actualizado.',
        'El evento no está disponible para tu cuenta.',
      ],
      [
        'Inventario',
        'Configurar zonas y asientos',
        'Platea numerada · Campo general · ARS 8500,00',
        'El cambio afecta asientos comprometidos.',
      ],
      [
        'Publicación',
        'Publicar y abrir venta',
        'Publicado · venta habilitada.',
        'La operación sigue pendiente. Consultá su estado.',
      ],
      [
        'Cierre',
        'Pausar o gestionar venta',
        'Venta cerrada. Las reservas se conservan.',
        'Hay ventas confirmadas: no se puede cancelar.',
      ],
      [
        'Reapertura',
        'Recuperar estado de operación',
        'Venta habilitada tras la reapertura.',
        'La operación requiere otro estado del evento.',
      ],
    ],
  },
  administrador: {
    label: 'Administrador',
    title: 'Operación del Core',
    description: 'Cuentas, actividad comercial y diagnóstico.',
    steps: [
      [
        'Sesión',
        'Ingresar a administración',
        'La cuenta mantiene privilegios ADMIN.',
        'Tu cuenta carece de permiso administrativo.',
      ],
      [
        'Usuarios',
        'Consultar cuenta',
        'Cuenta habilitada · Cliente.',
        'No se encontró la cuenta.',
      ],
      [
        'Roles',
        'Promover a Event Owner',
        'Rol actualizado en Identity.',
        'La transición está restringida.',
      ],
      [
        'Eventos',
        'Consultar catálogo y titulares',
        'Evento publicado · titular identificado.',
        'No pudimos consultar Catalog.',
      ],
      [
        'Ventas',
        'Consultar actividad de venta',
        'Compra registrada · ARS 8500,00.',
        'No pudimos consultar Ticketing.',
      ],
      [
        'Diagnóstico',
        'Consultar estado de servicios',
        'Identity, Catalog y Ticketing disponibles.',
        'Diagnóstico parcial: Ticketing no está disponible.',
      ],
    ],
  },
};
const params = new URLSearchParams(window.location.search);
const requested = params.get('actor');
const actor = ref(Object.hasOwn(journeys, requested) ? requested : 'cliente');
const variant = ref(
  ['correcto', 'rechazo', 'error', 'indisponible'].includes(
    params.get('estado'),
  )
    ? params.get('estado')
    : 'correcto',
);
const step = ref(0);
const journey = computed(() => journeys[actor.value]);
const screen = computed(() => journey.value.steps[step.value]);
const response = computed(() => {
  if (variant.value === 'correcto') return screen.value[2];
  if (variant.value === 'error')
    return 'La API respondió con un error. Volvé a consultar antes de continuar.';
  if (variant.value === 'indisponible')
    return 'El servicio no está disponible. La operación sigue sin confirmar.';
  return screen.value[3];
});
</script>

<template>
  <header class="site-head">
    <div class="wrap header-row">
      <a class="brand" href="/"><span class="brand-icon">B</span> Butaca</a>
      <span class="tag">Mockups académicos · datos ficticios</span>
    </div>
  </header>
  <main class="wrap page">
    <nav class="tabs" aria-label="Actor de demostración">
      <button
        v-for="(item, key) in journeys"
        :key="key"
        :aria-pressed="actor === key"
        @click="
          actor = key;
          step = 0;
        "
      >
        {{ item.label }}
      </button>
    </nav>
    <div class="hero small">
      <div>
        <h1>{{ journey.title }}</h1>
        <p>{{ journey.description }}</p>
      </div>
      <div class="ticket-mark" aria-hidden="true"><i></i><i></i><i></i></div>
    </div>
    <div class="workspace">
      <aside class="panel step-list" aria-label="Pantallas del recorrido">
        <button
          v-for="(item, index) in journey.steps"
          :key="item[0]"
          :aria-pressed="step === index"
          @click="step = index"
        >
          {{ item[0] }}
        </button>
      </aside>
      <section class="panel mock-screen" aria-live="polite">
        <h2>{{ screen[1] }}</h2>
        <div v-if="['Sesión', 'Registro'].includes(screen[0])" class="grid">
          <label>Correo<input value="ejemplo@butaca.invalid" readonly /></label>
          <label
            >Contraseña<input type="password" value="demostracion" readonly
          /></label>
        </div>
        <article
          v-else-if="
            ['Catálogo', 'Detalle', 'Mis eventos', 'Eventos'].includes(
              screen[0],
            )
          "
          class="panel preview-card"
        >
          <div>
            <h3>Noches en el Planetario</h3>
            <p>Sala Norte · 12 de marzo, 21:00</p>
          </div>
          <span class="tag">{{
            actor === 'propietario' ? 'Borrador' : 'Publicado'
          }}</span>
        </article>
        <div
          v-else-if="['Selección', 'Inventario'].includes(screen[0])"
          class="panel"
        >
          <div class="split">
            <h3>Platea</h3>
            <span class="tag">Numerada · ARS 8500,00</span>
          </div>
          <div class="actions">
            <button disabled>A07</button><button aria-pressed="true">A08</button
            ><button>A09</button>
          </div>
        </div>
        <div
          v-else-if="
            ['Compra', 'Reserva', 'Historial', 'Ventas'].includes(screen[0])
          "
          class="panel preview-card"
        >
          <div>
            <h3>1 entrada en Platea</h3>
            <p>Asiento A08 · Sala Norte</p>
          </div>
          <strong>ARS 8500,00</strong>
        </div>
        <div
          v-else-if="['Usuarios', 'Roles'].includes(screen[0])"
          class="panel preview-card"
        >
          <div>
            <h3>Cuenta de demostración</h3>
            <p>Cliente · Habilitada</p>
          </div>
          <span class="tag">Event Owner</span>
        </div>
        <div v-else class="panel preview-card">
          <div>
            <h3>
              {{
                screen[0] === 'Diagnóstico'
                  ? 'Estado de los servicios'
                  : 'Puerta de venta'
              }}
            </h3>
            <p>
              {{
                screen[0] === 'Diagnóstico'
                  ? 'Identity · Catalog · Ticketing'
                  : 'Noches en el Planetario'
              }}
            </p>
          </div>
          <span class="tag">{{
            screen[0] === 'Diagnóstico' ? 'Operación' : 'Estado coordinado'
          }}</span>
        </div>
        <div class="notice" :data-state="variant">{{ response }}</div>
        <div class="stack">
          <label
            >Estado de demostración<select v-model="variant">
              <option value="correcto">Éxito</option>
              <option value="rechazo">Rechazo</option>
              <option value="error">Error de API</option>
              <option value="indisponible">Indisponibilidad</option>
            </select></label
          >
          <button
            v-if="step + 1 < journey.steps.length"
            class="primary"
            @click="step++"
          >
            Siguiente pantalla
          </button>
          <button v-else class="primary" @click="step = 0">
            Volver al inicio del recorrido
          </button>
        </div>
      </section>
    </div>
  </main>
</template>
