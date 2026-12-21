/* eslint-disable */
// Unit-test stub for @livekit/rtc-node (wired via moduleNameMapper in the
// "jest" block of package.json; the e2e config deliberately keeps the real
// module). The real package loads a native binding at import time, which
// failed to resolve in about 1 of 9 parallel full runs (B1). No unit spec
// drives LiveKit for real: voice-agent.service.spec.ts fakes the whole
// LivekitRtcService. Anything that does try to use a class from here fails
// loudly instead of silently doing nothing.
function unavailable(name) {
  return class {
    constructor() {
      throw new Error(
        `@livekit/rtc-node is stubbed in unit tests (${name}); fake LivekitRtcService instead`,
      );
    }
  };
}

module.exports = {
  AudioFrame: unavailable('AudioFrame'),
  AudioResampler: unavailable('AudioResampler'),
  AudioSource: unavailable('AudioSource'),
  AudioStream: unavailable('AudioStream'),
  LocalAudioTrack: unavailable('LocalAudioTrack'),
  LocalTrackPublication: unavailable('LocalTrackPublication'),
  RemoteAudioTrack: unavailable('RemoteAudioTrack'),
  RemoteParticipant: unavailable('RemoteParticipant'),
  RemoteTrack: unavailable('RemoteTrack'),
  Room: unavailable('Room'),
  RoomEvent: {},
  TrackKind: {},
  TrackPublishOptions: unavailable('TrackPublishOptions'),
  TrackSource: {},
};
