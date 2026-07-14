import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiKeyGuard } from './api-key.guard';

const makeContext = (apiKey?: string): ExecutionContext =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({
        header: (name: string) =>
          name.toLowerCase() === 'x-api-key' ? apiKey : undefined,
      }),
    }),
  }) as unknown as ExecutionContext;

const makeGuard = (configuredKey?: string) =>
  new ApiKeyGuard({
    get: jest.fn().mockReturnValue(configuredKey),
  } as unknown as ConfigService);

describe('ApiKeyGuard', () => {
  it('libera com a chave correta', () => {
    expect(makeGuard('segredo').canActivate(makeContext('segredo'))).toBe(true);
  });

  it('rejeita chave errada', () => {
    expect(() =>
      makeGuard('segredo').canActivate(makeContext('errada')),
    ).toThrow(UnauthorizedException);
  });

  it('rejeita chave ausente', () => {
    expect(() => makeGuard('segredo').canActivate(makeContext())).toThrow(
      UnauthorizedException,
    );
  });

  it('rejeita quando o servidor não tem API_KEY configurada', () => {
    expect(() =>
      makeGuard(undefined).canActivate(makeContext('qualquer')),
    ).toThrow(UnauthorizedException);
  });
});
