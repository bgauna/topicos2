import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import { createConnection, createServer } from 'node:net';

function command(tag, value) {
  const data = Buffer.from(value + '\0');
  const frame = Buffer.alloc(5 + data.length);
  frame.write(tag);
  frame.writeUInt32BE(4 + data.length, 1);
  data.copy(frame, 5);
  return frame;
}
const commits = [command('Q', 'COMMIT;'), command('Q', 'COMMIT')];
const reply = command('C', 'COMMIT');
const write = Buffer.from('INSERT INTO app.payment_attempt');

export async function interruptCommit(config, after) {
  const sockets = new Set();
  let observed = 'NONE';
  const server = createServer((browserSide) => {
    const databaseSide = createConnection({
      host: config.host,
      port: config.port,
    });
    for (const socket of [browserSide, databaseSide]) {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => {
        sockets.delete(socket);
        browserSide.destroy();
        databaseSide.destroy();
      });
    }
    let requestTail = Buffer.alloc(0);
    let replyTail = Buffer.alloc(0);
    let armed = false;
    let awaitingCommit = false;
    const breakConnection = (stage) => {
      observed = stage;
      browserSide.destroy();
      databaseSide.destroy();
    };
    browserSide.on('data', (chunk) => {
      const trace = Buffer.concat([requestTail, chunk]);
      requestTail = trace.subarray(-64);
      if (trace.includes(write)) armed = true;
      if (armed && commits.some((frame) => trace.includes(frame))) {
        if (!after) return breakConnection('BEFORE_FORWARD');
        awaitingCommit = true;
      }
      databaseSide.write(chunk);
    });
    databaseSide.on('data', (chunk) => {
      if (!awaitingCommit) {
        browserSide.write(chunk);
        return;
      }
      const trace = Buffer.concat([replyTail, chunk]);
      replyTail = trace.subarray(-64);
      if (trace.includes(reply)) breakConnection('COMMAND_COMPLETE');
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    connection: { ...config, host: '127.0.0.1', port: server.address().port },
    observed: () => observed,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
