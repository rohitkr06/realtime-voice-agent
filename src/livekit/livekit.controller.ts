import { Controller, Headers, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { LivekitService } from './livekit.service';
import { Public } from '../auth/decorators/public.decorator';

/**
 * `POST /livekit/token` used to live here. It minted a join token
 * (roomJoin + canPublish + canSubscribe) for ANY caller-supplied room name,
 * with no ownership check, and created the room if it did not exist — so any
 * signed-up user could join, listen to and inject audio into another tenant's
 * live call. It was also dead: the web app never called it, and the real flow
 * (`POST /session/start`) mints the token server-side via
 * `LivekitService.generateToken`, which is still used and unchanged.
 */
@Controller('livekit')
export class LivekitController {
  constructor(private readonly livekitService: LivekitService) {}

  /**
   * LiveKit posts here with its OWN signed JWT in the Authorization header,
   * not one of ours. Without @Public() the global JwtAuthGuard rejected every
   * delivery — it requires a `Bearer ` prefix (LiveKit sends a bare token), and
   * even with the prefix it would verify LiveKit's JWT against our JWT_SECRET
   * and fail. Inbound SIP calls therefore never bootstrapped in production, and
   * room_finished/participant_left never fired, leaking concurrency slots.
   *
   * Authenticity is still enforced — WebhookReceiver.receive() verifies the
   * signature over the raw body below and throws on a mismatch.
   */
  // Exempt from the global rate limit: LiveKit bursts room/participant events
  // from a small set of IPs, and dropping them desynchronizes session state
  // (rooms never finish, concurrency slots leak). Authenticity comes from the
  // signature check, not from the limiter.
  @SkipThrottle()
  @Public()
  @Post('webhook')
  async handleWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('authorization') authHeader?: string,
  ) {
    // LiveKit sends Content-Type: application/webhook+json which NestJS's JSON
    // body parser does not recognize. The express.raw({type:'*/*'}) middleware
    // in main.ts captures the body as a Buffer in req.rawBody (via NestJS
    // rawBody:true) or in req.body. Convert to string before verification so
    // the HMAC digest is computed over the exact original bytes.
    const rawBody = liveKitBodyToString(req);
    return this.livekitService.handleWebhook(rawBody, authHeader);
  }
}

function liveKitBodyToString(req: RawBodyRequest<Request>): string {
  if (req.rawBody) return req.rawBody.toString('utf8');
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  if (req.body !== undefined) return JSON.stringify(req.body as object);
  return '';
}
