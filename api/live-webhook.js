import {handleLiveWebhook} from '../lib/live-webhook.js';

// Stripe sends signed raw request bodies; do not JSON-parse before verification.
export default { async fetch(request) { return handleLiveWebhook(request); } };
