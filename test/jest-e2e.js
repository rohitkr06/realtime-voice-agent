/* eslint-disable */
/**
 * E2E Jest config. This is `.js` rather than `.json` so the non-obvious
 * entries below can carry the reason they exist.
 */
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testEnvironment: 'node',
  testRegex: '.e2e-spec.ts$',

  // Must pin PERSISTENCE_PROVIDER before AppModule is imported — it reads the
  // variable inside its `imports` array, at import time.
  setupFiles: ['<rootDir>/setup-e2e.ts'],

  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },

  // uuid v14 and @nestjs/jwt ship ESM-only entry points. Jest does not
  // transform node_modules by default, so importing app.module.ts died with
  // "SyntaxError: Unexpected token 'export'" and the whole e2e suite never
  // ran at all. Let ts-jest transpile just these two.
  transformIgnorePatterns: ['node_modules/(?!(uuid|@nestjs/jwt)/)'],

  // @livekit/rtc-node registers a native "CustomGC" handle at import time
  // (node_modules/@livekit/rtc-node/src/audio_frame.ts). It is not owned by
  // app code and app.close() cannot release it, so Jest hangs after a fully
  // passing run. Confirmed with --detectOpenHandles.
  forceExit: true,
};
