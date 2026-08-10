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
import { AgentsService } from './agents.service';
import { ToolRegistryService } from '../orchestration/tool-registry.service';
import { ToolExecutionService } from '../orchestration/tool-execution.service';
import {
  CreateAgentDto,
  TestAgentToolDto,
  UpdateAgentDto,
  UpsertAgentToolsDto,
} from './dto/agents.dto';

@Controller()
export class AgentsController {
  constructor(
    private readonly agentsService: AgentsService,
    private readonly toolRegistry: ToolRegistryService,
    private readonly toolExecution: ToolExecutionService,
  ) {}

  @Get('tools/catalogue')
  getCatalogue(@Query('all') all?: string) {
    return {
      tools: this.agentsService.listCatalogue(all !== 'true'),
    };
  }

  @Get('agents')
  listAgents() {
    return this.agentsService.list();
  }

  @Post('agents')
  createAgent(@Body() dto: CreateAgentDto) {
    return this.agentsService.create(dto);
  }

  @Get('agents/:agentId')
  getAgent(@Param('agentId') agentId: string) {
    return this.agentsService.get(agentId);
  }

  @Put('agents/:agentId')
  updateAgent(
    @Param('agentId') agentId: string,
    @Body() dto: UpdateAgentDto,
  ) {
    return this.agentsService.update(agentId, dto);
  }

  @Delete('agents/:agentId')
  async deleteAgent(@Param('agentId') agentId: string) {
    await this.agentsService.delete(agentId);
    return { ok: true };
  }

  @Get('agents/:agentId/tools')
  listTools(@Param('agentId') agentId: string) {
    return this.agentsService.listTools(agentId);
  }

  @Put('agents/:agentId/tools')
  upsertTools(
    @Param('agentId') agentId: string,
    @Body() dto: UpsertAgentToolsDto,
  ) {
    return this.agentsService.upsertTools(agentId, dto.tools);
  }

  @Post('agents/:agentId/tools/:toolName/test')
  async testTool(
    @Param('agentId') agentId: string,
    @Param('toolName') toolName: string,
    @Body() dto: TestAgentToolDto,
  ) {
    const assignments = await this.agentsService.listTools(agentId);
    const assignment = assignments.find((t) => t.toolName === toolName);
    if (!assignment?.enabled) {
      return {
        success: false,
        error: `Tool "${toolName}" is not enabled for agent "${agentId}"`,
      };
    }

    const config = this.agentsService.mergeAndValidateConfig(
      toolName,
      assignment.config,
    );

    if (!this.toolRegistry.has(toolName)) {
      return {
        success: false,
        error: `Tool "${toolName}" is not registered in the runtime catalogue`,
      };
    }

    return this.toolExecution.execute(toolName, dto.args ?? {}, {
      callId: `test-${agentId}-${Date.now()}`,
      roomName: 'tool-test',
      agentId,
      dynamicVariables: {},
      metadata: { test: true },
      toolConfigs: { [toolName]: config },
    });
  }
}
