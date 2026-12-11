import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { JoinDto } from './join.dto.js';
import { PublicService } from './public.service.js';

@Controller('public/businesses')
export class PublicController {
  constructor(private readonly service: PublicService) {}

  @Get(':slug')
  getProgram(@Param('slug') slug: string) {
    return this.service.getProgramBySlug(slug);
  }

  // The API always hands out the URL with ?v=, which changes with the logo.
  @Get(':slug/logo.png')
  async logo(
    @Param('slug') slug: string,
    @Query('v') version: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const png = await this.service.logo(slug);
    res.setHeader(
      'Cache-Control',
      version ? 'public, max-age=31536000, immutable' : 'no-cache',
    );
    // The file comes from an upload: never let a browser read it as HTML.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(png, { type: 'image/png' });
  }

  @Post(':slug/join')
  join(@Param('slug') slug: string, @Body() dto: JoinDto) {
    return this.service.join(slug, dto);
  }
}
