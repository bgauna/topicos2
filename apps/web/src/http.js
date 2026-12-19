export class CoreError extends Error {
  constructor(code, message, status = 0, requestId) {
    super(message);
    Object.assign(this, { code, status, requestId });
  }
}

export async function request(
  path,
  { method = 'GET', body, token, key, signal, query } = {},
  transport = fetch,
) {
  if (!/^\/api\/v1\/[A-Za-z0-9/_-]+$/.test(path))
    throw new CoreError('INVALID_PATH', 'La ruta solicitada es inválida.');
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {}))
    if (value !== undefined && value !== null && value !== '')
      search.set(name, value);
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (key) headers['Idempotency-Key'] = key;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let reply;
  try {
    reply = await transport(path + (search.size ? '?' + search : ''), {
      method,
      headers,
      signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new CoreError(
      'NETWORK',
      'Se interrumpió la conexión con la ticketera.',
    );
  }
  let data;
  try {
    data = await reply.json();
  } catch {
    throw new CoreError(
      'INVALID_RESPONSE',
      'No pudimos interpretar la respuesta de la ticketera.',
      reply.status,
    );
  }
  if (!reply.ok) {
    throw new CoreError(
      typeof data?.code === 'string' ? data.code : 'HTTP_ERROR',
      typeof data?.message === 'string'
        ? data.message
        : 'La ticketera rechazó la solicitud.',
      reply.status,
      reply.headers.get('x-request-id') ?? undefined,
    );
  }
  return data;
}

export const uncertain = (error) =>
  [
    'NETWORK',
    'INVALID_RESPONSE',
    'RESULT_UNKNOWN',
    'DEPENDENCY_UNAVAILABLE',
    'OPERATION_IN_PROGRESS',
    'INTERNAL_ERROR',
  ].includes(error.code);

export function failure(error) {
  const known = {
    NETWORK:
      'Se cortó la conexión. Si enviaste una operación, comprobá su estado.',
    RESULT_UNKNOWN:
      'La respuesta se perdió. Consultá el resultado con la misma referencia.',
    FORBIDDEN: 'Tu cuenta no tiene permiso para esta operación.',
    NOT_FOUND: 'Este recurso no está disponible para tu cuenta.',
    AUTH_VERSION_STALE: 'Tus permisos cambiaron. Iniciá sesión nuevamente.',
    UNAUTHENTICATED: 'Iniciá sesión para continuar.',
    DEPENDENCY_UNAVAILABLE: 'El servicio no está disponible temporalmente.',
    RESERVATION_EXPIRED: 'La reserva venció.',
    PAYMENT_REJECTED: 'Pago simulado rechazado. No se emitieron entradas.',
    PRICE_QUOTE_STALE:
      'El precio cambió. Actualizá la disponibilidad y aceptá la nueva cotización.',
    SALE_DISABLED: 'La venta está cerrada.',
    CONFLICT:
      'La selección ya no está disponible o cambió de estado. Actualizá la consulta.',
    QUEUE_FULL: 'La sala de espera está llena. Volvé a intentar más tarde.',
    WORK_BACKPRESSURE:
      'Hay demasiados trabajos pendientes. Volvé a intentar más tarde.',
    SSE_LIMIT: 'Se alcanzó el límite de conexiones de la sala de espera.',
    MASS_FLOW_REQUIRED:
      'Este evento requiere un turno en la sala de espera. Actualizá la disponibilidad.',
    TURN_UNAVAILABLE: 'El turno venció o ya no permite esta operación.',
    REFUND_WINDOW_CLOSED: 'El plazo de devolución ha vencido.',
  };
  return (
    known[error.code] ?? error.message ?? 'La operación no se pudo completar.'
  );
}
