import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { DevelopmentPasswordResetDelivery } from './password-reset-delivery.service.js';

describe('DevelopmentPasswordResetDelivery', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each(['production', 'test', ''])(
    'does not expose reset tokens in NODE_ENV=%s even with opt-in',
    (environment) => {
      vi.stubEnv('NODE_ENV', environment);
      vi.stubEnv('PASSWORD_RESET_DEV_LOG', 'true');
      const log = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      const delivery = new DevelopmentPasswordResetDelivery();
      expect(() =>
        delivery.send({
          email: 'customer@example.com',
          token: 'sensitive-token',
          expiresAt: new Date(),
        }),
      ).toThrow(ServiceUnavailableException);
      expect(log).not.toHaveBeenCalled();
    },
  );

  it('requires explicit opt-in even in development', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('PASSWORD_RESET_DEV_LOG', 'false');
    expect(() =>
      new DevelopmentPasswordResetDelivery().ensureConfigured(),
    ).toThrow(ServiceUnavailableException);
  });

  it('allows local inspection only with development and explicit opt-in', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('PASSWORD_RESET_DEV_LOG', 'true');
    const log = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    await new DevelopmentPasswordResetDelivery().send({
      email: 'customer@example.com',
      token: 'local-token',
      expiresAt: new Date(),
    });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('local-token'));
  });
});
