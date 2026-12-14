// One place for the authenticated league service address, so turning a feature on
// or off in the live app is a single reviewed change.
export const LEAGUE_SERVICE_ORIGIN = 'https://recseason-api-327987648702.us-central1.run.app';
export const LOCAL_SERVICE_ORIGIN = 'http://127.0.0.1:8082';

// Organizer tools whose live endpoints are enabled. Notices and automatic scoring
// stay off until their own release gates pass (see docs/league-service-switch-on.md).
export const LIVE_FEATURES = Object.freeze({
  parentInvitations: true,
  fieldUpdates: true,
  fieldRemoval: true,
  teamRemoval: true,
  accountAccess: true,
  gameCreation: true,
});

export function serviceEndpoint(path, localMode, feature) {
  if (localMode) return `${LOCAL_SERVICE_ORIGIN}${path}`;
  return LIVE_FEATURES[feature] === true ? `${LEAGUE_SERVICE_ORIGIN}${path}` : null;
}
