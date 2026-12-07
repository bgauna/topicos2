<script setup>
import { ref } from 'vue';
import Notice from './Notice.vue';
import { useTask } from './task.js';
const props = defineProps({ register: Boolean, next: String, session: Object });
const emit = defineEmits(['navigate']);
const email = ref('');
const password = ref('');
const success = ref('');
const { error, busy, run } = useTask();
function submit() {
  const body = { email: email.value, password: password.value };
  password.value = '';
  if (props.register) {
    run(
      () =>
        props.session.call('/api/v1/auth/register', { method: 'POST', body }),
      () => {
        success.value = 'Cuenta creada. Ya podés iniciar sesión.';
      },
    );
  } else {
    run(
      () => props.session.login(body),
      (user) => {
        if (!user) return;
        emit(
          'navigate',
          props.next ??
            { ADMIN: '/administracion', EVENT_OWNER: '/gestion' }[user.role] ??
            '/eventos',
        );
      },
    );
  }
}
</script>

<template>
  <section class="panel access">
    <h1>{{ register ? 'Creá tu cuenta' : 'Iniciá sesión' }}</h1>
    <p v-if="session.ended.value" class="notice" data-state="indisponible">
      La sesión anterior venció. Volvé a ingresar para recuperar tus consultas.
    </p>
    <form class="stack" @submit.prevent="submit">
      <label
        >Correo<input
          v-model="email"
          type="email"
          name="email"
          required
          maxlength="254"
          autocomplete="email"
      /></label>
      <label
        >Contraseña<input
          v-model="password"
          type="password"
          name="password"
          required
          :autocomplete="register ? 'new-password' : 'current-password'"
      /></label>
      <button class="primary" type="submit" :disabled="busy">
        {{ register ? 'Crear cuenta' : 'Ingresar' }}
      </button>
    </form>
    <Notice :error="error" :busy="busy" :success="success" />
    <a :href="register ? '/sesion' : '/registro'">{{
      register ? 'Ingresar con mi cuenta' : 'Crear una cuenta'
    }}</a>
  </section>
</template>
