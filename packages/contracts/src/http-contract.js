import { z } from 'zod';

export const traceIdSchema = z.uuidv4();
export const traceHeaders = {
  requestId: 'x-request-id',
  correlationId: 'x-correlation-id',
};

export const httpServices = [
  'api-gateway',
  'identity',
  'catalog',
  'ticketing',
  'recommendations',
  'waiting-room',
];

export const errorDefinitions = Object.freeze({
  INVALID_INPUT: [400, 'La entrada no cumple el contrato.', 'validation'],
  MALFORMED_JSON: [400, 'El cuerpo JSON es inválido.', 'parsing'],
  BODY_TOO_LARGE: [413, 'El cuerpo supera el tamaño permitido.', 'size'],
  UNSUPPORTED_BODY: [400, 'El formato del cuerpo no está admitido.', 'parsing'],
  UNAUTHENTICATED: [
    401,
    'No se pudo autenticar la solicitud.',
    'authentication',
  ],
  AUTH_VERSION_STALE: [
    401,
    'La sesión requiere iniciar sesión nuevamente.',
    'authentication',
  ],
  FORBIDDEN: [403, 'La operación no está autorizada.', 'authorization'],
  SERVICE_FORBIDDEN: [
    403,
    'El servicio no está autorizado para la operación.',
    'authorization',
  ],
  NOT_FOUND: [404, 'El recurso solicitado no está disponible.', 'not_found'],
  CONFLICT: [
    409,
    'La operación entra en conflicto con el estado actual.',
    'business',
  ],
  CRITICAL_CHANGE_REQUIRES_OPERATION: [
    409,
    'El cambio requiere una operación coordinada.',
    'business',
  ],
  OPERATION_CONFLICT: [
    409,
    'La identidad de operación ya está en uso.',
    'business',
  ],
  EVENT_HAS_CONFIRMED_SALES: [
    409,
    'El evento tiene ventas confirmadas.',
    'business',
  ],
  PRICE_QUOTE_STALE: [
    409,
    'La cotización cambió. Consulte el precio vigente.',
    'business',
  ],
  SALE_DISABLED: [409, 'La venta no está habilitada.', 'business'],
  MASS_FLOW_REQUIRED: [
    409,
    'La operación requiere el recorrido de venta masiva.',
    'business',
  ],
  TURN_UNAVAILABLE: [409, 'El turno no habilita esta operación.', 'business'],
  QUEUE_FULL: [429, 'La sala de espera alcanzó su capacidad.', 'business'],
  SSE_LIMIT: [
    429,
    'Los canales de espera alcanzaron su capacidad.',
    'business',
  ],
  WORK_BACKPRESSURE: [
    429,
    'La cola de trabajo alcanzó su capacidad.',
    'business',
  ],
  REFUND_WINDOW_CLOSED: [409, 'El plazo de devolución ha vencido.', 'business'],
  RESERVATION_EXPIRED: [409, 'La reserva ya no está vigente.', 'business'],
  RESERVATION_ALREADY_PURCHASED: [
    409,
    'La reserva ya tiene una compra confirmada.',
    'business',
  ],
  IDEMPOTENCY_CONFLICT: [
    409,
    'La clave ya identifica otro contenido.',
    'business',
  ],
  ATTEMPT_CONFLICT: [
    409,
    'El intento ya identifica otro contenido.',
    'business',
  ],
  OPERATION_IN_PROGRESS: [409, 'La operación sigue en progreso.', 'business'],
  ATTEMPT_NOT_FOUND: [
    404,
    'El intento todavía no está registrado.',
    'not_found',
  ],
  PAYMENT_REJECTED: [422, 'El pago simulado fue rechazado.', 'business'],
  BUSINESS_REJECTED: [422, 'La operación fue rechazada.', 'business'],
  INTERNAL_ERROR: [500, 'No se pudo completar la solicitud.', 'internal'],
  DEPENDENCY_UNAVAILABLE: [
    503,
    'Una dependencia no está disponible.',
    'dependency',
  ],
  RESULT_UNKNOWN: [
    504,
    'No se pudo confirmar el resultado de la solicitud.',
    'timeout',
  ],
});

for (const definition of Object.values(errorDefinitions))
  Object.freeze(definition);

export const httpErrorSchema = z.strictObject({
  code: z.enum(
    Object.keys(errorDefinitions).filter(
      (code) => code !== 'SERVICE_FORBIDDEN',
    ),
  ),
  message: z.string().min(1),
  requestId: traceIdSchema,
});

export const internalHttpErrorSchema = httpErrorSchema.extend({
  code: z.enum(Object.keys(errorDefinitions)),
});

export const livenessSchema = z.strictObject({ status: z.literal('ok') });
export const emptyQuerySchema = z.strictObject({});

export const livenessErrorSchema = httpErrorSchema.extend({
  code: z.literal('INVALID_INPUT'),
  message: z.literal(errorDefinitions.INVALID_INPUT[1]),
});
