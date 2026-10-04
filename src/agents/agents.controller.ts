import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Optional,
  Param,
  Post,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { AgentsService } from './agents.service';
import {
  DEFAULT_LANGUAGE,
  DEFAULT_TTS_PROVIDER,
  KEY_PROVIDERS,
  LANGUAGES,
  LLM_PROVIDERS,
  STT_PROVIDERS,
  TTS_CATALOG,
  getProviderEntry,
  llmPriceFields,
  reconcileVoiceConfig,
  type VoiceCatalogEntry,
  type VoiceCatalogPayload,
} from '../tts/voice-catalog';
import { listCartesiaVoices } from '../tts/cartesia-voices';
import {
  listFreeOpenRouterModels,
  type OpenRouterModelOption,
} from '../llm/openrouter-models';
import { TtsService } from '../tts/tts.service';
import { pcm16ToWav } from '../tts/wav';
import { AccountService } from '../account/account.service';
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
  VoicePreviewDto,
} from './dto/agents.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

type AuthUser = { userId: string; email: string };

/** The rate the voice pipeline already requests from every provider. */
const PREVIEW_SAMPLE_RATE = 24000;

/** A neutral line in the agent's language (English when there's no sample for it). */
function previewText(language: string | undefined): string {
  if (language === 'hi') return 'नमस्ते! कॉल पर मेरी आवाज़ कुछ ऐसी सुनाई देगी।';
  return 'Hi there! This is how I will sound on your calls.';
}

@Controller()
export class AgentsController {
  constructor(
    private readonly agentsService: AgentsService,
    private readonly toolExecution: ToolExecutionService,
    private readonly customHttpTool: CustomHttpToolService,
    private readonly configService: ConfigService,
    private readonly tts: TtsService,
    // Absent in memory mode, which has no accounts and so no BYOK keys.
    @Optional() private readonly accountService?: AccountService,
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
      llm: this.llmProviders(),
      keyProviders: KEY_PROVIDERS,
      languages: LANGUAGES,
      defaults: {
        stt: this.configService.get<string>('providers.stt') ?? 'deepgram',
        llm: this.configService.get<string>('providers.llm') ?? 'openai',
        tts: this.configService.get<string>('providers.tts') ?? DEFAULT_TTS_PROVIDER,
        language: DEFAULT_LANGUAGE,
      },
    };
  }

  /** OpenRouter runs OPENROUTER_MODEL when set, so list (and price) that model. */
  private llmProviders() {
    const model = this.configService.get<string>('openrouter.model');
    if (!model) return LLM_PROVIDERS;
    return LLM_PROVIDERS.map((p) =>
      p.id === 'openrouter'
        ? { ...p, models: [{ id: model, label: model }], ...llmPriceFields(model) }
        : p,
    );
  }

  /**
   * OpenRouter's free, tool-capable models, most used first, so an agent can
   * run on any of them with a free OpenRouter key. Never throws: the picker
   * falls back to the catalog's default model and a pasted id.
   */
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Get('voice-catalog/openrouter/free-models')
  async getOpenRouterFreeModels(): Promise<{ models: OpenRouterModelOption[]; error?: string }> {
    try {
      return { models: await listFreeOpenRouterModels() };
    } catch (err) {
      return { models: [], error: `Couldn't load OpenRouter models: ${(err as Error).message}` };
    }
  }

  /**
   * Which Groq models this account's key (else the operator's) can run: access
   * differs per key (Llama needs sales approval now) and an unavailable model
   * fails the call with model_not_found. Null `available` = couldn't tell.
   */
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Get('voice-catalog/groq/models')
  async getGroqModels(
    @CurrentUser() user: AuthUser,
  ): Promise<{ available: string[] | null; error?: string }> {
    const accountKey = this.accountService
      ? (await this.accountService.getDecryptedKeys(user.userId)).groq
      : undefined;
    const key = accountKey ?? this.configService.get<string>('groq.apiKey');
    if (!key) return { available: null, error: 'Add a Groq API key to check which models it can use.' };
    try {
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) throw new Error(`Groq returned ${res.status}`);
      const body = (await res.json()) as { data?: { id: string; active?: boolean }[] };
      return {
        available: (body.data ?? []).filter((m) => m.active !== false).map((m) => m.id),
      };
    } catch (err) {
      return { available: null, error: `Couldn't check Groq models: ${(err as Error).message}` };
    }
  }

  /**
   * Cartesia voices this account can use, listed live with its own key (the
   * server key as a fallback). Never throws for a missing key or a Cartesia
   * outage: the picker falls back to the static catalog plus a pasted id.
   */
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Get('voice-catalog/cartesia/voices')
  async getCartesiaVoices(
    @CurrentUser() user: AuthUser,
    @Query('language') language?: string,
  ): Promise<{ voices: VoiceCatalogEntry[]; error?: string }> {
    const accountKey = this.accountService
      ? (await this.accountService.getDecryptedKeys(user.userId)).cartesia
      : undefined;
    const key = accountKey ?? this.configService.get<string>('cartesia.apiKey');
    if (!key) return { voices: [], error: 'Add a Cartesia API key to list its voices.' };
    const lang = language && /^[a-z]{2}(-[A-Z]{2})?$/.test(language) ? language : undefined;
    try {
      return { voices: await listCartesiaVoices(key, lang) };
    } catch (err) {
      return { voices: [], error: `Couldn't load Cartesia voices: ${(err as Error).message}` };
    }
  }

  /**
   * Speak a short sample with a (possibly unsaved) voice config, as WAV, so
   * the Voice tab can preview before saving. Runs on the caller's own key when
   * they have one, else the server key — which is why it is tightly throttled:
   * every call bills a TTS request.
   */
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('voice-preview')
  async previewVoice(
    @CurrentUser() user: AuthUser,
    @Body() dto: VoicePreviewDto,
  ): Promise<StreamableFile> {
    // Same rules as saving: rejects unknown providers, fixes model/voice for the language.
    const { voice } = reconcileVoiceConfig(dto.voice, dto.language);
    const entry = getProviderEntry(voice.provider)!;
    const accountKey = this.accountService
      ? (await this.accountService.getDecryptedKeys(user.userId))[entry.keyProvider]
      : undefined;
    const serverKey = this.configService.get<string>(`${entry.keyProvider}.apiKey`);
    if (!accountKey && !serverKey) {
      // Some providers return silence without a key; say why instead.
      throw new BadRequestException(`Add a ${entry.label} API key to preview this voice.`);
    }

    const text = dto.text?.trim() || previewText(dto.language);
    const result = await this.tts.synthesizeSpeech(
      {
        text,
        voiceId: voice.voiceId,
        model: voice.model,
        language: dto.language,
        speed: voice.speed,
        options: voice.options,
        format: 'pcm',
        sampleRate: PREVIEW_SAMPLE_RATE,
      },
      voice.provider,
      accountKey,
      AbortSignal.timeout(20_000),
    );

    if (result.format === 'pcm') {
      return new StreamableFile(pcm16ToWav(result.audio, result.sampleRate ?? PREVIEW_SAMPLE_RATE), {
        type: 'audio/wav',
      });
    }
    return new StreamableFile(result.audio, {
      type: result.format === 'mp3' ? 'audio/mpeg' : `audio/${result.format}`,
    });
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
