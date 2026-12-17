import { onUnmounted, ref } from 'vue';

export const paths = [
  ['catalog', /^\/$|^\/eventos\/?$/],
  ['event', /^\/eventos\/([0-9a-f-]{36})\/?$/i],
  ['login', /^\/sesion\/?$/],
  ['register', /^\/registro\/?$/],
  ['reservation', /^\/reservas\/([0-9a-f-]{36})\/?$/i, ['CLIENT']],
  ['recommendations', /^\/recomendaciones\/?$/, ['CLIENT']],
  ['tickets', /^\/mis-entradas\/?$/, ['CLIENT']],
  ['ticket', /^\/mis-entradas\/([0-9a-f-]{36})\/?$/i, ['CLIENT']],
  ['owner', /^\/gestion\/?$/, ['EVENT_OWNER', 'ADMIN']],
  ['edit', /^\/gestion\/([0-9a-f-]{36})\/?$/i, ['EVENT_OWNER', 'ADMIN']],
  ['new-event', /^\/gestion\/nuevo\/?$/, ['EVENT_OWNER']],
  ['admin', /^\/administracion\/?$/, ['ADMIN']],
];

export function match(path, user) {
  for (const [screen, pattern, roles] of paths) {
    const match = pattern.exec(path);
    if (!match) continue;
    if (roles && !user) return { screen: 'login', next: path };
    if (roles && !roles.includes(user.role)) return { screen: 'denied' };
    return { screen, id: match[1] };
  }
  return { screen: 'missing' };
}

export function useNavigation() {
  const path = ref(window.location.pathname);
  const sync = () => {
    path.value = window.location.pathname;
  };
  window.addEventListener('popstate', sync);
  onUnmounted(() => window.removeEventListener('popstate', sync));
  function go(next) {
    if (!/^\/(?!\/)[^?#]*$/.test(next)) return;
    if (path.value !== next) window.history.pushState(null, '', next);
    sync();
    window.scrollTo(0, 0);
  }
  function follow(event) {
    const link = event.target.closest('a');
    if (
      !link ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey ||
      link.target ||
      link.origin !== window.location.origin ||
      !paths.some(([, pattern]) => pattern.test(link.pathname))
    )
      return;
    event.preventDefault();
    go(link.pathname);
  }
  return { path, go, follow };
}
