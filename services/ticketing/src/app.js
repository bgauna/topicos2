import {
  createLivenessApp,
  livenessRoute,
} from '@ticketera/contracts/liveness';
import { createHttpApp, HttpError } from '@ticketera/contracts/http';
import {
  snapshotAcl,
  snapshotRoutes,
} from '@ticketera/contracts/recommendations';
import {
  commandGet,
  commandPut,
  saleStatus,
} from '@ticketera/contracts/publication';
import { saleCommandRoutes } from './sale-command-routes.js';
import { createFreshAuthorization } from '@ticketera/contracts/authorization';
import { createJwtVerifier } from '@ticketera/contracts/jwt';
import { createInternalClient } from '@ticketera/contracts/transport';
import {
  createServiceAuthentication,
  userBearer,
} from '@ticketera/contracts/trust';
import {
  inventoryAuthorityOperation,
  inventoryOperation,
} from '@ticketera/contracts/inventory';
import {
  customerSales,
  inventoryPublic,
  inventoryRead,
} from '@ticketera/contracts/sales';
import { customerRoutes } from './customer-routes.js';
import {
  refundDateFence,
  refundDateGate,
  refundRoutes,
} from '@ticketera/contracts/refunds';
import { ticketingRefundRoutes } from './refund-routes.js';
import {
  massRead,
  massWrite,
  permitRead,
  permitWrite,
  ticketingMassRoutes,
} from '@ticketera/contracts/mass-sale';
import { catalogSale } from '@ticketera/contracts/sales';
import { routePath } from '@ticketera/contracts/publication';
import { massWorkRoutes } from '@ticketera/contracts/mass-work';
import { massWorkHttpRoutes } from './mass-work-routes.js';
import {
  adminAcl,
  adminRoute,
  adminSales,
  adminTicketingStatus,
} from '@ticketera/contracts/admin';

export function createApp({
  config,
  inventory,
  reads,
  sales,
  refunds,
  refundDates,
  massAdmission,
  massWork,
  commands,
  snapshot,
  destination,
  clock,
  now,
} = {}) {
  if (config === undefined && inventory === undefined)
    return createLivenessApp('ticketing', { destination, clock });
  const tokens = [
    config.identity.credential.token,
    config.catalog.credential.token,
    ...(config.waitingRoom ? [config.waitingRoom.credential.token] : []),
    ...config.clients.map(({ token }) => token),
  ];
  if (new Set(tokens).size !== tokens.length)
    throw new Error('Ticketing requiere credenciales distintas por destino.');
  const verify = createJwtVerifier(config.jwt, now);
  const fresh = createFreshAuthorization(createInternalClient(config.identity));
  const catalog = createInternalClient(config.catalog);
  const authenticateService = createServiceAuthentication(
    'ticketing',
    config.clients,
    {
      ...(massAdmission
        ? Object.fromEntries(
            ticketingMassRoutes.map((op) => [
              op.name,
              {
                method: op.method,
                receiver: 'ticketing',
                senders: ['waiting-room'],
                permission: op.permission,
              },
            ]),
          )
        : {}),
      ...(refunds ? adminAcl('ticketing', refundRoutes) : {}),
      ...(refundDates
        ? Object.fromEntries(
            [refundDateFence, refundDateGate].map((op) => [
              op.name,
              {
                method: op.method,
                receiver: 'ticketing',
                senders: ['catalog'],
                permission: op.permission,
              },
            ]),
          )
        : {}),
      ...(snapshot ? snapshotAcl('ticketing') : {}),
      ...adminAcl('ticketing', [adminSales, adminTicketingStatus]),
      ...Object.fromEntries(
        [commandPut, commandGet, saleStatus].map((op) => [
          op.name,
          {
            method: op.method,
            receiver: 'ticketing',
            senders: ['catalog'],
            permission: op.permission,
          },
        ]),
      ),
      [inventoryOperation.name]: {
        method: inventoryOperation.method,
        receiver: 'ticketing',
        senders: ['api-gateway'],
        permission: inventoryOperation.permission,
      },
      ...Object.fromEntries(
        [
          inventoryRead,
          inventoryPublic,
          ...customerSales,
          ...massWorkRoutes,
        ].map((op) => [
          op.name,
          {
            method: op.method,
            receiver: 'ticketing',
            senders: ['api-gateway'],
            permission: op.permission,
          },
        ]),
      ),
    },
  );
  const admin = (operation, read) =>
    adminRoute(
      operation,
      authenticateService,
      async (token, { trace, budget }) =>
        fresh(await verify(token), { trace, budget }),
      read,
    );
  return createHttpApp({
    service: 'ticketing',
    destination,
    clock,
    routes: [
      livenessRoute,
      ...(massWork
        ? massWorkHttpRoutes(massWork, {
            authenticateService,
            verify,
            fresh,
            catalog,
          })
        : []),
      ...(massAdmission ? ticketingMassRoutes : []).map((op) => ({
        ...op,
        authenticateService,
        budget: true,
        async handle(
          { params: { id }, body },
          trace,
          // eslint-disable-next-line no-unused-vars -- Coordinación autenticada por servicio.
          _actor,
          budget,
          onCommit,
        ) {
          let result;
          if (op === massRead) result = await massAdmission.status(id, budget);
          if (op === massWrite) {
            const authority = ['PREPARE', 'OPEN'].includes(body.kind)
              ? await catalog(catalogSale, {
                  path: routePath(catalogSale, { id }),
                  correlationId: trace.correlationId,
                  budget,
                  retry: false,
                })
              : null;
            result = await massAdmission.change(
              id,
              body,
              authority,
              budget,
              onCommit,
            );
          }
          if (op === permitWrite)
            result = await massAdmission.permit(id, body, budget, onCommit);
          if (op === permitRead)
            result = await massAdmission.inspect(
              id,
              body.turn_ids,
              budget,
              onCommit,
            );
          return { status: 200, body: op.output.parse(result) };
        },
      })),
      ...(refunds && refundDates
        ? ticketingRefundRoutes(refunds, refundDates, {
            authenticateService,
            verify,
            fresh,
            catalog,
          })
        : []),
      ...(snapshot
        ? snapshotRoutes('ticketing', snapshot, authenticateService)
        : []),
      ...(sales
        ? [
            ...customerRoutes(sales, {
              authenticateService,
              verify,
              fresh,
              catalog,
            }),
            admin(adminSales, ({ input: { query }, actor, budget }) =>
              sales.history.adminList(query, actor, budget),
            ),
            admin(adminTicketingStatus, ({ budget }) =>
              sales.history.diagnostics(budget),
            ),
          ]
        : []),
      ...(commands
        ? saleCommandRoutes(commands, authenticateService, catalog)
        : []),
      ...(reads
        ? [
            {
              ...inventoryPublic,
              budget: true,
              authenticateService,
              // eslint-disable-next-line no-unused-vars -- La disponibilidad depende solo de la prueba de composición.
              async handle(input, _trace, _actor, budget) {
                return {
                  status: 200,
                  body: inventoryPublic.output.parse(
                    await reads.public(input.params.id, input.query, budget),
                  ),
                };
              },
            },
          ]
        : []),
      ...[inventoryOperation, ...(reads ? [inventoryRead] : [])].map(
        (operation) => ({
          ...operation,
          budget: true,
          authenticateService,
          async authenticate(request, trace, budget) {
            const token = userBearer(request);
            const actor = await fresh(await verify(token), { trace, budget });
            return { token, actor };
          },
          authorize({ actor }) {
            if (!['EVENT_OWNER', 'ADMIN'].includes(actor.role))
              throw new HttpError('FORBIDDEN');
          },
          async handle(input, trace, { token, actor }, budget, onCommit) {
            const authority = await catalog(inventoryAuthorityOperation, {
              path: inventoryAuthorityOperation.path.replace(
                ':id',
                input.params.id,
              ),
              token,
              correlationId: trace.correlationId,
              budget,
              retry: false,
            });
            if (authority.id !== input.params.id)
              throw new HttpError('DEPENDENCY_UNAVAILABLE');
            if (actor.role === 'EVENT_OWNER' && actor.id !== authority.owner_id)
              throw new HttpError('NOT_FOUND');
            return {
              status: 200,
              body: operation.output.parse(
                operation === inventoryRead
                  ? await reads.private(authority, input.query, budget)
                  : await inventory({
                      authority,
                      input: input.body,
                      budget,
                      onCommit,
                    }),
              ),
            };
          },
        }),
      ),
    ],
  });
}
