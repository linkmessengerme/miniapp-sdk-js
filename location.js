// location_v1: the page asks Link roughly where the user is. Link asks the user
// in its own dialog, then the system, and rounds the answer to about a kilometre
// itself: the exact place never reaches the page.
export const LOCATION_CAPABILITY = 'location_v1';
// The user may read Link's question and turn location on in the system meanwhile.
export const LOCATION_TIMEOUT_MS = 5 * 60 * 1000;

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const within = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

// The request has no parameters: the page cannot ask for more than the contract gives.
export function isLocationParams(params) {
  return params === undefined || (record(params) && Object.keys(params).length === 0);
}

// Application arguments → wire params. Throws the code only.
export function locationParams(args) {
  if (args.length > 1 || !isLocationParams(args[0])) throw 'INVALID_LOCATION_REQUEST';
  return {};
}

// Host result → the only value the page sees.
export function locationResult(value) {
  if (!record(value)) throw 'INVALID_HOST_RESPONSE';
  if (value.outcome === 'denied' || value.outcome === 'unavailable') return Object.freeze({ outcome: value.outcome });
  if (value.outcome !== 'located' || !within(value.latitude, 90) || !within(value.longitude, 180) ||
      !Number.isSafeInteger(value.accuracy) || value.accuracy < 1000 || value.accuracy > 100000) throw 'INVALID_HOST_RESPONSE';
  return Object.freeze({ outcome: 'located', latitude: value.latitude, longitude: value.longitude, accuracy: value.accuracy });
}
