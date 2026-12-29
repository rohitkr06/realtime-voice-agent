import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Twilio from 'twilio';
import { SipClient } from 'livekit-server-sdk';

/** Prefix that marks a Twilio `friendlyName` as an ownership record. */
const OWNER_TAG_PREFIX = 'owner:';

export interface AvailableNumber {
  friendlyName: string;
  phoneNumber: string;
  locality: string;
  region: string;
  isoCountry: string;
  monthlyPrice?: string;
  capabilities: {
    voice: boolean;
    sms: boolean;
  };
}

export interface OwnedNumber {
  sid: string;
  friendlyName: string;
  phoneNumber: string;
  dateCreated: string;
  capabilities: {
    voice: boolean;
    sms: boolean;
  };
}

@Injectable()
export class TwilioService {
  private readonly logger = new Logger(TwilioService.name);
  private _client: ReturnType<typeof Twilio> | null = null;
  private _sipClient: SipClient | null = null;
  /** Accounts with a purchase in flight, so two at once can't both pass the limit. */
  private readonly purchasing = new Set<string>();

  constructor(private readonly configService: ConfigService) {}

  private get sipClient(): SipClient | null {
    const url = this.configService.get<string>('livekit.url');
    const apiKey = this.configService.get<string>('livekit.apiKey');
    const apiSecret = this.configService.get<string>('livekit.apiSecret');
    if (!url || !apiKey || !apiSecret) return null;
    this._sipClient ??= new SipClient(url, apiKey, apiSecret);
    return this._sipClient;
  }

  private get liveKitTrunkId(): string {
    return this.configService.get<string>('livekit.sip.trunkId') ?? '';
  }

  private async addNumberToLiveKitTrunk(phoneNumber: string): Promise<void> {
    const sip = this.sipClient;
    const trunkId = this.liveKitTrunkId;
    if (!sip || !trunkId) {
      this.logger.warn(
        `LiveKit SIP not configured — skipping trunk registration for ${phoneNumber}`,
      );
      return;
    }
    const trunks = await sip.listSipInboundTrunk({ trunkIds: [trunkId] });
    const trunk = trunks[0];
    if (!trunk) {
      this.logger.warn(`LiveKit SIP inbound trunk "${trunkId}" not found`);
      return;
    }
    if (trunk.numbers.includes(phoneNumber)) {
      this.logger.log(
        `${phoneNumber} already on LiveKit trunk ${trunkId} — no-op`,
      );
      return;
    }
    trunk.numbers = [...trunk.numbers, phoneNumber];
    await sip.updateSipInboundTrunk(trunkId, trunk);
    this.logger.log(`Added ${phoneNumber} to LiveKit SIP trunk ${trunkId}`);
  }

  private async removeNumberFromLiveKitTrunk(
    phoneNumber: string,
  ): Promise<void> {
    const sip = this.sipClient;
    const trunkId = this.liveKitTrunkId;
    if (!sip || !trunkId) return;
    const trunks = await sip.listSipInboundTrunk({ trunkIds: [trunkId] });
    const trunk = trunks[0];
    if (!trunk || !trunk.numbers.includes(phoneNumber)) return;
    trunk.numbers = trunk.numbers.filter((n) => n !== phoneNumber);
    await sip.updateSipInboundTrunk(trunkId, trunk);
    this.logger.log(`Removed ${phoneNumber} from LiveKit SIP trunk ${trunkId}`);
  }

  private get client(): ReturnType<typeof Twilio> {
    if (!this._client) {
      const accountSid = this.configService.get<string>('twilio.accountSid');
      const authToken = this.configService.get<string>('twilio.authToken');
      if (!accountSid || !authToken) {
        throw new ServiceUnavailableException(
          'Twilio credentials not configured. Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.',
        );
      }
      this._client = Twilio(accountSid, authToken);
    }
    return this._client;
  }

  private get trunkSid(): string {
    const sid = this.configService.get<string>('twilio.trunkSid');
    if (!sid) {
      throw new ServiceUnavailableException(
        'Twilio SIP trunk not configured. Set TWILIO_TRUNK_SID.',
      );
    }
    return sid;
  }

  async searchAvailable(
    country: string,
    areaCode?: string,
  ): Promise<AvailableNumber[]> {
    const params: { limit: number; areaCode?: number; voiceEnabled: boolean } =
      { limit: 20, voiceEnabled: true };
    if (areaCode) {
      const parsed = parseInt(areaCode, 10);
      if (!isNaN(parsed)) params.areaCode = parsed;
    }

    const numbers = await this.client
      .availablePhoneNumbers(country)
      .local.list(params);

    return numbers.map((n) => ({
      friendlyName: n.friendlyName ?? n.phoneNumber,
      phoneNumber: n.phoneNumber,
      locality: n.locality ?? '',
      region: n.region ?? '',
      isoCountry: n.isoCountry ?? country,
      capabilities: {
        voice: n.capabilities?.voice ?? false,
        sms: n.capabilities?.sms ?? false,
      },
    }));
  }

  /**
   * All numbers live on ONE platform-wide Twilio account, so "who owns this
   * number" has to be recorded somewhere. We tag it into Twilio's own
   * `friendlyName` at purchase time rather than introducing a phone-number
   * collection (which would need a Mongo schema, an in-memory twin, a
   * repository interface and module wiring for a single string).
   *
   * ponytail: friendlyName is the ownership record. An operator renaming a
   * number in the Twilio console orphans it — it stops being listed or
   * releasable by its owner, which is the safe direction to fail but needs a
   * console fix. Move to a real `phone_numbers` collection if numbers ever
   * need more than one attribute or are managed outside this app.
   */
  private ownerTag(ownerId: string): string {
    return `${OWNER_TAG_PREFIX}${ownerId}`;
  }

  /** Numbers tagged for this owner. Untagged/legacy numbers belong to nobody. */
  async listOwned(ownerId: string): Promise<OwnedNumber[]> {
    const tag = this.ownerTag(ownerId);
    const numbers = await this.client.incomingPhoneNumbers.list({ limit: 200 });
    return numbers
      .filter((n) => n.friendlyName === tag)
      .map((n) => ({
        sid: n.sid,
        // Don't echo the tag back to the UI — it's plumbing, not a name.
        friendlyName: n.phoneNumber,
        phoneNumber: n.phoneNumber,
        dateCreated: n.dateCreated?.toISOString() ?? '',
        capabilities: {
          voice: n.capabilities?.voice ?? false,
          sms: n.capabilities?.sms ?? false,
        },
      }));
  }

  /**
   * Resolve a SID to a number this owner actually holds.
   * Throws NotFound (not Forbidden) for someone else's number so the response
   * doesn't confirm that a SID exists on the account.
   */
  private async assertOwnedSid(sid: string, ownerId: string): Promise<string> {
    let friendlyName: string | undefined;
    let phoneNumber: string | undefined;
    try {
      const info = await this.client.incomingPhoneNumbers(sid).fetch();
      friendlyName = info.friendlyName ?? undefined;
      phoneNumber = info.phoneNumber;
    } catch {
      throw new NotFoundException(`Phone number "${sid}" not found`);
    }
    if (friendlyName !== this.ownerTag(ownerId)) {
      this.logger.warn(
        `Rejected cross-tenant phone-number access: sid=${sid} by owner=${ownerId}`,
      );
      throw new NotFoundException(`Phone number "${sid}" not found`);
    }
    return phoneNumber ?? '';
  }

  /**
   * Purchase a phone number and attach it to the configured Twilio SIP trunk.
   * Returns the purchased E.164 phone number string.
   */
  async purchaseAndAttach(
    phoneNumber: string,
    ownerId: string,
  ): Promise<{ sid: string; phoneNumber: string }> {
    if (!/^\+[1-9]\d{6,14}$/.test(phoneNumber)) {
      throw new BadRequestException('phoneNumber must be E.164 format');
    }
    if (this.purchasing.has(ownerId)) {
      throw new ConflictException('Another number is still being bought.');
    }
    this.purchasing.add(ownerId);
    try {
      await this.assertMayPurchase(ownerId);
      return await this.buyAndAttach(phoneNumber, ownerId);
    } finally {
      this.purchasing.delete(ownerId);
    }
  }

  /** Every number is billed monthly to the operator's Twilio account. */
  private async assertMayPurchase(ownerId: string): Promise<void> {
    const limit =
      this.configService.get<number>('twilio.maxNumbersPerAccount') ?? 0;
    // Not `owned >= limit`: a malformed setting is NaN, which must refuse.
    if (limit > 0 && (await this.listOwned(ownerId)).length < limit) return;
    throw new ForbiddenException(
      limit > 0
        ? `Your account can have ${limit} phone number${limit === 1 ? '' : 's'}. Release one to buy another.`
        : 'Buying phone numbers is turned off. Contact the site owner to get one.',
    );
  }

  private async buyAndAttach(
    phoneNumber: string,
    ownerId: string,
  ): Promise<{ sid: string; phoneNumber: string }> {
    const purchased = await this.client.incomingPhoneNumbers.create({
      phoneNumber,
      // The ownership record — see ownerTag(). Set at creation so a number is
      // never briefly unowned.
      friendlyName: this.ownerTag(ownerId),
    });

    this.logger.log(
      `Purchased Twilio number: ${purchased.phoneNumber} (${purchased.sid})`,
    );

    try {
      await this.client.trunking.v1
        .trunks(this.trunkSid)
        .phoneNumbers.create({ phoneNumberSid: purchased.sid });
      this.logger.log(
        `Attached ${purchased.phoneNumber} to Twilio elastic trunk ${this.trunkSid}`,
      );
    } catch (err) {
      this.logger.warn(
        `Purchased number ${purchased.phoneNumber} but could not attach to Twilio trunk: ${(err as Error).message}`,
      );
    }

    try {
      await this.addNumberToLiveKitTrunk(purchased.phoneNumber);
    } catch (err) {
      this.logger.warn(
        `Purchased number ${purchased.phoneNumber} but could not add to LiveKit trunk: ${(err as Error).message}`,
      );
    }

    return { sid: purchased.sid, phoneNumber: purchased.phoneNumber };
  }

  async release(sid: string, ownerId: string): Promise<void> {
    // Ownership check doubles as the fetch we need for LiveKit trunk cleanup.
    // This used to release ANY number on the shared account by SID, so one
    // tenant could permanently destroy another's inbound numbers.
    const phoneNumber = await this.assertOwnedSid(sid, ownerId);

    await this.client.incomingPhoneNumbers(sid).remove();
    this.logger.log(`Released Twilio number ${sid}`);

    if (phoneNumber) {
      try {
        await this.removeNumberFromLiveKitTrunk(phoneNumber);
      } catch (err) {
        this.logger.warn(
          `Released Twilio number ${sid} but could not remove from LiveKit trunk: ${(err as Error).message}`,
        );
      }
    }
  }
}
