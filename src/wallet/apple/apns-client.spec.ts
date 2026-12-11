import {
  createServer as createHttp2Server,
  type Http2Server,
  type ServerHttp2Stream,
} from 'node:http2';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { ApnsClient } from './apns-client.js';

class LocalApnsClient extends ApnsClient {
  protected override readonly timeoutMs = 200;

  constructor(protected override readonly host: string) {
    super();
  }
}

const CREDENTIALS = { cert: '', key: '' };
const TOPIC = 'pass.test.fidelify.loyalty';

describe('ApnsClient', () => {
  let server: Server | Http2Server | undefined;

  const listen = async (next: Server | Http2Server) => {
    server = next;
    await new Promise<void>((resolve) =>
      next.listen(0, '127.0.0.1', () => resolve()),
    );
    return `http://127.0.0.1:${(next.address() as AddressInfo).port}`;
  };
  const apns = (onStream: (stream: ServerHttp2Stream, path: string) => void) =>
    listen(
      createHttp2Server().on('stream', (stream, headers) => {
        stream.on('error', () => {});
        onStream(stream, String(headers[':path']));
      }),
    );
  const push = (host: string, ...pushTokens: string[]) =>
    new LocalApnsClient(host).push(CREDENTIALS, TOPIC, pushTokens);

  afterEach(() => {
    server?.close();
    server = undefined;
  });

  it('returns what Apple answered for each device', async () => {
    const host = await apns((stream, path) => {
      stream.respond({ ':status': path.endsWith('/gone') ? 410 : 200 });
      stream.end();
    });

    expect(await push(host, 'here', 'gone')).toEqual([
      { pushToken: 'here', status: 200 },
      { pushToken: 'gone', status: 410 },
    ]);
  });

  // Vitest fails the run on an unhandled error, so these two also prove that
  // the connection's own error does not escape.
  it('rejects when Apple cannot be reached', async () => {
    const host = await listen(createServer());
    await new Promise((resolve) => server!.close(resolve));

    await expect(push(host, 'here')).rejects.toThrow();
  });

  it('rejects when the connection drops halfway', async () => {
    const host = await listen(
      createServer((socket) => {
        socket.on('error', () => {});
        socket.once('data', () => socket.resetAndDestroy());
      }),
    );

    await expect(push(host, 'here')).rejects.toThrow();
  });

  it('rejects instead of waiting forever when Apple does not answer', async () => {
    const host = await apns(() => {});

    await expect(push(host, 'here')).rejects.toThrow(
      'APNs did not respond in time',
    );
  });

  it('rejects when Apple drops the request without answering', async () => {
    const host = await apns((stream) => stream.close());

    await expect(push(host, 'here')).rejects.toThrow();
  });
});
