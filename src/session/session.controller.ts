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

  @Delete(':roomName')
  async stop(
    @Param('roomName') roomName: string,
  ): Promise<{ success: boolean }> {
    await this.sessionService.stopSession(roomName);
    return { success: true };
  }

  /** Manual interrupt — the Live console's "Interrupt" button. */
  @Post(':roomName/interrupt')
  async interrupt(
    @Param('roomName') roomName: string,
  ): Promise<{ interrupted: boolean }> {
    const interrupted = await this.sessionService.interrupt(roomName);
    return { interrupted };
  }

  /** Text-input fallback — types a turn instead of speaking it. */
  @Post(':roomName/text-turn')
  async textTurn(
    @Param('roomName') roomName: string,
    @Body() body: { text?: unknown },
  ): Promise<{ success: boolean }> {
    if (typeof body.text !== 'string' || !body.text.trim()) {
      throw new BadRequestException('text must be a non-empty string');
    }
    await this.sessionService.submitTextTurn(roomName, body.text);
    return { success: true };
  }

  /** In-place prompt editing — hot-reloads the system prompt for the next turn. */
  @Patch(':roomName/prompt')
  async updatePrompt(
    @Param('roomName') roomName: string,
    @Body() body: { systemPrompt?: unknown },
  ): Promise<{ success: boolean }> {
    if (typeof body.systemPrompt !== 'string' || !body.systemPrompt.trim()) {
      throw new BadRequestException('systemPrompt must be a non-empty string');
    }
    await this.sessionService.updatePrompt(roomName, body.systemPrompt);
    return { success: true };
  }
}
