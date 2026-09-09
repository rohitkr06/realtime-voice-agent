import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { AgentsService } from './agents.service';

/**
 * First-run experience: if no agents exist, seed one working sample agent so a
 * fresh clone has something to open, configure, and call immediately. Runs once
 * at bootstrap and is a no-op the moment any agent exists — it never overwrites
 * user data.
 */
@Injectable()
export class AgentSeederService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AgentSeederService.name);

  constructor(private readonly agentsService: AgentsService) {}

  async onApplicationBootstrap(): Promise<void> {
    // ponytail: agents are now owner-scoped and there's no "default owner" concept
    // at bootstrap time (no request context, no user yet on a fresh clone), so the
    // sample agent can no longer be seeded unconditionally. Skipping seeding rather
    // than guessing an owner. Revisit with a real "first user" or "system" owner
    // concept if the empty-state demo experience is wanted back.
    this.logger.log(
      'Sample agent seeding is disabled: agents are owner-scoped and no default owner exists at bootstrap',
    );
  }
}
