import { Controller, Get, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { existsSync } from 'fs';
import { join } from 'path';

// Pressupõe o processo rodando na raiz do repo (como os scripts fazem).
export const WEB_DIST = join(process.cwd(), 'apps', 'web', 'dist');

@ApiExcludeController()
@Controller()
export class DemoController {
  @Get()
  index(@Res() res: Response): void {
    const file = join(WEB_DIST, 'index.html');
    if (!existsSync(file)) {
      res
        .status(503)
        .send(
          'Front-end não buildado — rode <code>pnpm build:web</code> ' +
            '(ou use <code>pnpm dev:web</code> em http://localhost:5173).',
        );
      return;
    }
    res.sendFile(file);
  }
}
