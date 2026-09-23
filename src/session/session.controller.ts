import { BadRequestException, Body, Controller, Delete, Param, Patch, Post } from '@nestjs/common';
import { SessionService } from './session.service';
import { StartSessionDto, StartSessionResponse } from './dto/start-session.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

type AuthUser = { userId: string; email: string };

/**
 * The primary entry point for the web app. A single POST begins a fully
 * orchestrated voice session; the client copies nothing and joins nothing
 * manually.
 */
@Controller('session')
export class SessionController {
  constructor(private readonly sessionService: SessionService) {}

  @Post('start')
  async start(
    @CurrentUser() user: AuthUser,
    @Body() dto: StartSessionDto,
  ): Promise<StartSessionResponse> {
    return this.sessionService.startSession(
      user.userId,
      dto.agentConfig,
      dto.metadata,
    );
  }

  // Every route below is owner-scoped. A room name alone must never be enough
  // to control a call: they are unguessable UUIDs, but they appear on call
  // records and in logs, so treating them as a secret was the whole defence.

  @Delete(':roomName')
  async stop(
    @CurrentUser() user: AuthUser,
    @Param('roomName') roomName: string,
  ): Promise<{ success: boolean }> {
    await this.sessionService.stopSession(roomName, user.userId);
    return { success: true };
  }

  /** Manual interrupt — the Live console's "Interrupt" button. */
  @Post(':roomName/interrupt')
  async interrupt(
    @CurrentUser() user: AuthUser,
    @Param('roomName') roomName: string,
  ): Promise<{ interrupted: boolean }> {
    const interrupted = await this.sessionService.interrupt(
      roomName,
      user.userId,
    );
    return { interrupted };
  }

  /** Text-input fallback — types a turn instead of speaking it. */
  @Post(':roomName/text-turn')
  async textTurn(
    @CurrentUser() user: AuthUser,
    @Param('roomName') roomName: string,
    @Body() body: { text?: unknown },
  ): Promise<{ success: boolean }> {
    if (typeof body.text !== 'string' || !body.text.trim()) {
      throw new BadRequestException('text must be a non-empty string');
    }
    await this.sessionService.submitTextTurn(roomName, body.text, user.userId);
    return { success: true };
  }

  /** In-place prompt editing — hot-reloads the system prompt for the next turn. */
  @Patch(':roomName/prompt')
  async updatePrompt(
    @CurrentUser() user: AuthUser,
    @Param('roomName') roomName: string,
    @Body() body: { systemPrompt?: unknown },
  ): Promise<{ success: boolean }> {
    if (typeof body.systemPrompt !== 'string' || !body.systemPrompt.trim()) {
      throw new BadRequestException('systemPrompt must be a non-empty string');
    }
    await this.sessionService.updatePrompt(
      roomName,
      body.systemPrompt,
      user.userId,
    );
    return { success: true };
  }
}
