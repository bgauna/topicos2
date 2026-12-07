<script setup>
import { failure } from './http.js';
defineProps({ error: Error, busy: Boolean, success: String });
</script>

<template>
  <p v-if="busy" class="notice" role="status">Consultando la ticketera…</p>
  <p
    v-else-if="error"
    class="notice"
    :data-state="
      error.status === 403 || error.status === 404 ? 'rechazo' : 'error'
    "
    role="alert"
  >
    {{ failure(error) }}
    <small v-if="error.requestId">Referencia {{ error.requestId }}</small>
  </p>
  <p v-else-if="success" class="notice" data-state="correcto" role="status">
    {{ success }}
  </p>
</template>
