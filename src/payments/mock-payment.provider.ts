import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { PaymentProvider } from './payment-provider.js';

@Injectable()
export class MockPaymentProvider implements PaymentProvider {
  async process(): Promise<'SUCCEEDED' | 'FAILED'> {
    if (
      (process.env.NODE_ENV !== 'development' &&
        process.env.NODE_ENV !== 'test') ||
      process.env.MOCK_PAYMENT_ENABLED !== 'true'
    ) {
      throw new ServiceUnavailableException(
        'Simulated card payments are disabled',
      );
    }
    const result = process.env.MOCK_PAYMENT_RESULT;
    if (result !== 'SUCCEEDED' && result !== 'FAILED') {
      throw new ServiceUnavailableException(
        'Simulated payment result is not configured',
      );
    }
    return result;
  }
}
