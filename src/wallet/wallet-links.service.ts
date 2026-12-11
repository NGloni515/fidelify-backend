import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppleWalletService } from './apple/apple-wallet.service.js';
import { GoogleWalletService } from './google/google-wallet.service.js';

export interface WalletLinks {
  apple: string | null;
  google: string | null;
}

// A link is null while its platform has no credentials: it would only take the
// customer to a 501.
@Injectable()
export class WalletLinksService {
  private readonly apiUrl: string | null;

  constructor(
    private readonly apple: AppleWalletService,
    private readonly google: GoogleWalletService,
    config: ConfigService,
  ) {
    const apiUrl = config
      .get<string>('PUBLIC_API_URL')
      ?.trim()
      .replace(/\/+$/, '');
    this.apiUrl = apiUrl?.startsWith('https://') ? apiUrl : null;
  }

  // Relative to this API: the public page puts its host in front.
  paths(serialNumber: string): WalletLinks {
    return {
      apple: this.apple.configured ? `/api/wallet/apple/${serialNumber}` : null,
      google: this.google.configured
        ? `/api/wallet/google/${serialNumber}`
        : null,
    };
  }

  // Absolute, for a QR that the customer's phone opens on its own.
  urls(serialNumber: string): WalletLinks {
    const { apple, google } = this.paths(serialNumber);
    const absolute = (path: string | null) =>
      this.apiUrl && path ? `${this.apiUrl}${path}` : null;
    return { apple: absolute(apple), google: absolute(google) };
  }
}
