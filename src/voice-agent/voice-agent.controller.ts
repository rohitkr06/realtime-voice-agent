import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { StartVoiceAgentDto } from './dto/start-voice-agent.dto';
import { VoiceAgentService } from './voice-agent.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

type AuthUser = { userId: string; email: string };

/** Legacy/manual entry point — the live frontend uses /session/start instead. */
@Controller('voice-agent')
export class VoiceAgentController {
  constructor(private readonly voiceAgentService: VoiceAgentService) {}

  @Post('start')
  async startSession(
    @CurrentUser() user: AuthUser,
    @Body() dto: StartVoiceAgentDto,
  ) {
    const session = await this.voiceAgentService.startSession(
      dto.roomName,
      dto.callId,
      user.userId,
      dto.agentConfig,
    );
    return { success: true, session };
  }

  @Get('session/:roomName')
  async getSession(
    @CurrentUser() user: AuthUser,
    @Param('roomName') roomName: string,
  ) {
    return this.voiceAgentService.getSessionWithLogs(roomName, user.userId);
  }
}
