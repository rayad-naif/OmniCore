'use strict';

/**
 * lib/events.js — in-process events for automation.
 *
 *   emit(tenantId, type, data)   e.g. emit(t, 'opportunity.stage_changed', { opportunity_id, from, to })
 *   on(listener) → unsubscribe   listener({ tenantId, type, data, at })
 *
 * Listeners run after the current request finishes and never throw into it.
 */

const listeners = new Set();

function on(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(tenantId, type, data = {}) {
  if (!tenantId || !type) return;
  const event = { tenantId, type, data, at: new Date().toISOString() };
  for (const fn of listeners) {
    setImmediate(() => {
      Promise.resolve()
        .then(() => fn(event))
        .catch((err) =>
          require('../utils/logger').error(
            { err, type },
            'event_listener_failed',
          ),
        );
    });
  }
}

module.exports = { on, emit };
