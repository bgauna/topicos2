import { CoreError } from './http.js';

export async function readQueueStream(
  path,
  { token, signal, lastId, onSnapshot, onOpen },
  transport = fetch,
) {
  if (!/^\/api\/v1\/events\/[a-f0-9-]{36}\/queue\/stream$/i.test(path))
    throw new CoreError('INVALID_PATH', 'La ruta solicitada es inválida.');
  const controller = new AbortController();
  const combined = globalThis.AbortSignal.any([controller.signal, signal]);
  const headers = {
    Accept: 'text/event-stream',
    Authorization: 'Bearer ' + token,
    ...(lastId ? { 'Last-Event-ID': lastId } : {}),
  };
  let timer, reader;
  const reset = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), 35000);
  };
  try {
    reset();
    const response = await transport(path, {
      headers,
      signal: combined,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    });
    if (!response.ok) {
      let data;
      try {
        data = await response.json();
      } catch {
        data = {};
      }
      const error = new CoreError(
        data.code ?? 'HTTP_ERROR',
        data.message ?? 'No se pudo abrir la sala.',
        response.status,
      );
      error.retryAfter = Number(response.headers.get('retry-after')) || 0;
      throw error;
    }
    if (
      !/^text\/event-stream(?:;|$)/i.test(
        response.headers.get('content-type') ?? '',
      )
    )
      throw new CoreError('INVALID_RESPONSE', 'Respuesta de cola inválida.');
    reader = response.body.getReader();
    onOpen?.();
    let buffer = '';
    const decoder = new globalThis.TextDecoder('utf-8', { fatal: true });
    const encoder = new globalThis.TextEncoder();
    while (!combined.aborted) {
      const chunk = await reader.read();
      if (chunk.done) return;
      reset();
      buffer += decoder.decode(chunk.value, { stream: true });
      let end;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, end).replaceAll('\r', '');
        buffer = buffer.slice(end + 2);
        if (encoder.encode(frame).byteLength > 16384)
          throw new CoreError(
            'INVALID_RESPONSE',
            'Mensaje de cola demasiado grande.',
          );
        if (frame.startsWith(':')) continue;
        const lines = frame.split('\n');
        const data = lines
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        const id = lines
          .find((line) => line.startsWith('id:'))
          ?.slice(3)
          .trim();
        if (data && !combined.aborted) onSnapshot(JSON.parse(data), id);
      }
      if (encoder.encode(buffer).byteLength > 16384)
        throw new CoreError(
          'INVALID_RESPONSE',
          'Mensaje de cola demasiado grande.',
        );
    }
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof CoreError) throw error;
    throw new CoreError('NETWORK', 'Se interrumpió la conexión con la sala.');
  } finally {
    clearTimeout(timer);
    controller.abort();
    await reader?.cancel().catch(() => {});
  }
}
