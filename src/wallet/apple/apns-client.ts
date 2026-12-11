import { Injectable } from '@nestjs/common';
import { connect, type ClientHttp2Session } from 'node:http2';

export interface ApnsCredentials {
  cert: string;
  key: string;
  passphrase?: string;
}

export interface ApnsResult {
  pushToken: string;
  status: number;
}

@Injectable()
export class ApnsClient {
  protected readonly host: string = 'https://api.push.apple.com';
  protected readonly timeoutMs: number = 10_000;

  // A Wallet push carries no content: it only tells the device to ask for the pass again.
  async push(
    credentials: ApnsCredentials,
    topic: string,
    pushTokens: string[],
  ): Promise<ApnsResult[]> {
    if (pushTokens.length === 0) return [];
    const session = connect(this.host, credentials);
    // Without a listener, a dropped connection ends the whole process. Each
    // request fails because of it too, and that is what the caller hears about.
    session.on('error', () => {});
    try {
      return await Promise.all(
        pushTokens.map((pushToken) => this.send(session, topic, pushToken)),
      );
    } finally {
      session.close();
    }
  }

  private send(
    session: ClientHttp2Session,
    topic: string,
    pushToken: string,
  ): Promise<ApnsResult> {
    return new Promise((resolve, reject) => {
      const request = session.request({
        ':method': 'POST',
        ':path': `/3/device/${pushToken}`,
        'apns-topic': topic,
      });
      request.on('response', (headers) =>
        resolve({ pushToken, status: Number(headers[':status']) }),
      );
      request.on('error', reject);
      // A request can also be dropped with neither a response nor an error.
      request.on('close', () =>
        reject(new Error('APNs closed the request without a response')),
      );
      request.setTimeout(this.timeoutMs, () =>
        request.destroy(new Error('APNs did not respond in time')),
      );
      request.end('{}');
    });
  }
}
