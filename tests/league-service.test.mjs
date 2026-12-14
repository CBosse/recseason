import test from 'node:test';
import assert from 'node:assert/strict';
import { serviceEndpoint, LIVE_FEATURES, LEAGUE_SERVICE_ORIGIN } from '../league-service.mjs';
import { automaticScoringEndpoint } from '../automatic-scoring-client.mjs';
import { reminderEndpoint } from '../reminder-client.mjs';

test('local mode always uses the local service', () => {
  assert.equal(serviceEndpoint('/api/fields/update', true, 'fieldUpdates'), 'http://127.0.0.1:8082/api/fields/update');
  assert.equal(serviceEndpoint('/api/x', true, 'unknown'), 'http://127.0.0.1:8082/api/x');
});

test('live endpoints exist only for features switched on, over HTTPS', () => {
  assert.equal(new URL(LEAGUE_SERVICE_ORIGIN).protocol, 'https:');
  for (const feature of ['parentInvitations', 'fieldUpdates', 'fieldRemoval', 'teamRemoval', 'accountAccess', 'gameCreation']) {
    assert.equal(LIVE_FEATURES[feature], true);
    assert.equal(serviceEndpoint('/api/p', false, feature), `${LEAGUE_SERVICE_ORIGIN}/api/p`);
  }
  assert.equal(serviceEndpoint('/api/p', false, 'unknown'), null);
  assert.equal(Object.isFrozen(LIVE_FEATURES), true);
});

test('notices and automatic scoring stay off in the live app', () => {
  assert.equal(automaticScoringEndpoint(false), null);
  for (const kind of ['rsvp-reminder', 'cancellation', 'reschedule']) assert.equal(reminderEndpoint(false, kind), null);
});
