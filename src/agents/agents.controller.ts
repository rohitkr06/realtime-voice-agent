import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { AgentsService } from './agents.service';
import {
  DEFAULT_LANGUAGE,
  DEFAULT_TTS_PROVIDER,
  LANGUAGES,
  LLM_PROVIDERS,
  STT_PROVIDERS,
  TTS_CATALOG,
  type VoiceCatalogPayload,
} from '../tts/voice-catalog';
import { ToolExecutionService } from '../orchestration/tool-execution.service';
import { CustomHttpToolService } from '../orchestration/tools/custom/custom-http-tool.service';
import {
  CUSTOM_TOOL_KIND,
  CustomHttpToolDefinition,
} from '../orchestration/tools/custom/custom-tool.types';
import {
  CreateAgentDto,
  TestAgentToolDto,
  TestCustomToolDto,
  UpdateAgentDto,
  UpsertAgentToolsDto,
} from './dto/agents.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

type AuthUser = { userId: string; email: string };

@Controller()
export class AgentsController {
  constructor(
    private readonly agentsService: AgentsService,
    private readonly toolExecution: ToolExecutionService,
    private readonly customHttpTool: CustomHttpToolService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Provider/voice/language metadata for the agent config UI. Static apart
   * from the server defaults, so the web app fetches it once per page load.
   */
  @Get('voice-catalog')
  getVoiceCatalog(): VoiceCatalogPayload {
    return {
      tts: TTS_CATALOG,
      stt: STT_PROVIDERS,
      llm: LLM_PROVIDERS,
      languages: LANGUAGES,
      defaults: {
        stt: this.configService.get<string>('providers.stt') ?? 'deepgram',
        llm: this.configService.get<string>('providers.llm') ?? 'openai',
        tts: this.configService.get<string>('providers.tts') ?? DEFAULT_TTS_PROVIDER,
        language: DEFAULT_LANGUAGE,
      },
    };
  }

  @Get('tools/catalogue')
  getCatalogue(@Query('all') all?: string) {
    return {
      tools: this.agentsService.listCatalogue(all !== 'true'),
    };
  }

  @Get('agents')
  listAgents(@CurrentUser() user: AuthUser) {
    return this.agentsService.list(user.userId);
  }

  @Post('agents')
  createAgent(@CurrentUser() user: AuthUser, @Body() dto: CreateAgentDto) {
    return this.agentsService.create({ ...dto, ownerId: user.userId });
  }

  @Get('agents/:agentId')
  getAgent(@CurrentUser() user: AuthUser, @Param('agentId') agentId: string) {
    return this.agentsService.get(agentId, user.userId);
  }

  @Put('agents/:agentId')
  updateAgent(
    @CurrentUser() user: AuthUser,
    @Param('agentId') agentId: string,
    @Body() dto: UpdateAgentDto,
  ) {
    return this.agentsService.update(agentId, user.userId, dto);
  }

  @Delete('agents/:agentId')
  async deleteAgent(
    @CurrentUser() user: AuthUser,
    @Param('agentId') agentId: string,
  ) {
    await this.agentsService.delete(agentId, user.userId);
    return { ok: true };
  }

  @Get('agents/:agentId/tools')
  listTools(
    @CurrentUser() user: AuthUser,
    @Param('agentId') agentId: string,
  ) {
    return this.agentsService.listTools(agentId, user.userId);
  }

  @Put('agents/:agentId/tools')
  upsertTools(
    @CurrentUser() user: AuthUser,
    @Param('agentId') agentId: string,
    @Body() dto: UpsertAgentToolsDto,
  ) {
    return this.agentsService.upsertTools(agentId, user.userId, dto.tools);
  }

  @Delete('agents/:agentId/tools/:toolName')
  async deleteTool(
    @CurrentUser() user: AuthUser,
    @Param('agentId') agentId: string,
    @Param('toolName') toolName: string,
  ) {
    const ok = await this.agentsService.deleteTool(
      agentId,
      user.userId,
      toolName,
    );
    return { ok };
  }

  @Post('agents/:agentId/tools/:toolName/test')
  async testTool(
    @CurrentUser() user: AuthUser,
    @Param('agentId') agentId: string,
    @Param('toolName') toolName: string,
    @Body() dto: TestAgentToolDto,
  ) {
    const resolved = await this.agentsService.getEnabledToolConfig(
      agentId,
      user.userId,
      toolName,
    );
    if (!resolved) {
      return {
        success: false,
        error: `Tool "${toolName}" is not enabled for agent "${agentId}"`,
      };
    }

    return this.toolExecution.execute(toolName, dto.args ?? {}, {
      callId: `test-${agentId}-${Date.now()}`,
      roomName: 'tool-test',
      agentId,
      dynamicVariables: {},
      metadata: { test: true },
      toolConfigs: { [toolName]: resolved.config },
    });
  }

  /**
   * Test a custom HTTP tool definition BEFORE assigning it to an agent. Runs the
   * generic executor directly (no persistence, no call log). Returns a safe
   * success/error envelope so the UI can preview the request.
   */
  // @CurrentUser is not used for scoping here (there is nothing stored to
  // scope to) but it is required: this route makes an arbitrary outbound HTTP
  // request and returns the body, so it must never be reachable without an
  // identity to attribute and rate-limit.
  // Tightly limited on top of the global cap: this is the one route that
  // makes an arbitrary outbound request on demand, so it is also the natural
  // probe for scanning internal infrastructure if the SSRF guard ever regresses.
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('agents/tools/custom/test')
  async testCustomTool(
    @CurrentUser() user: AuthUser,
    @Body() dto: TestCustomToolDto,
  ) {
    let def: CustomHttpToolDefinition;
    try {
      def = this.agentsService.normalizeCustomTool('preview_tool', {
        ...dto.definition,
        kind: CUSTOM_TOOL_KIND,
      }) as unknown as CustomHttpToolDefinition;
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }

    try {
      const output = await this.customHttpTool.execute(def, dto.args ?? {}, {
        callId: `custom-tool-preview-${user.userId}-${Date.now()}`,
        roomName: 'tool-test',
        dynamicVariables: {},
        metadata: { test: true },
      });
      return { success: true, output };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }
}
