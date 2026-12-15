import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

export interface PasswordResetMessage {
  email: string;
  token: string;
  expiresAt: Date;
}

export abstract class PasswordResetDelivery {
  abstract ensureConfigured(): void;
  abstract send(message: PasswordResetMessage): Promise<void>;
}

@Injectable()
export class DevelopmentPasswordResetDelivery extends PasswordResetDelivery {
  private readonly logger = new Logger(DevelopmentPasswordResetDelivery.name);

  ensureConfigured(): void {
    if (
      process.env.NODE_ENV !== 'development' ||
      process.env.PASSWORD_RESET_DEV_LOG !== 'true'
    ) {
      throw new ServiceUnavailableException(
        'Password reset delivery is not configured',
      );
    }
  }

  send(message: PasswordResetMessage): Promise<void> {
    this.ensureConfigured();
    this.logger.warn(
      `LOCAL DEVELOPMENT ONLY: password reset for ${message.email}: ${message.token} (expires ${message.expiresAt.toISOString()}). Do not forward these logs.`,
    );
    return Promise.resolve();
  }
}
