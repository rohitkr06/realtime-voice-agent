import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AgentToolDocument = HydratedDocument<AgentToolEntity>;

@Schema({
  collection: 'agent_tools',
  timestamps: false,
})
export class AgentToolEntity {
  /**
   * Denormalized from the owning agent.
   *
   * Tool rows used to be keyed by `agentId` alone, which was safe only while
   * `agentId` was globally unique. Making agent slugs per-owner (so two
   * tenants can both have an agent called "support") removes that guarantee,
   * so every tool query must scope by owner or it would read and write across
   * tenants. Both changes have to ship together.
   */
  @Prop({ required: true, index: true })
  ownerId!: string;

  @Prop({ required: true, index: true })
  agentId!: string;

  @Prop({ required: true })
  toolName!: string;

  @Prop({ required: true, default: false })
  enabled!: boolean;

  @Prop({ type: Object, default: {} })
  config!: Record<string, unknown>;

  @Prop({ required: true })
  createdAt!: number;

  @Prop({ required: true })
  updatedAt!: number;
}

export const AgentToolSchema = SchemaFactory.createForClass(AgentToolEntity);

// Was { agentId, toolName }. See scripts/migrate-agent-scoping.mjs — the old
// index must be dropped explicitly; Mongoose adds new indexes but never
// removes superseded ones.
AgentToolSchema.index({ ownerId: 1, agentId: 1, toolName: 1 }, { unique: true });
