/**
 * In-memory event store with SSE subscription support.
 * Stores defense events, threat alerts, and XCM events for the dashboard.
 */
class EventStore {
  constructor() {
    this.events = [];
    this.subscribers = new Set();
    this.maxEvents = 500;
  }

  emit(type, data) {
    const event = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      type,
      data,
      timestamp: new Date().toISOString(),
    };
    this.events.unshift(event);
    if (this.events.length > this.maxEvents) this.events.pop();
    this.subscribers.forEach((cb) => cb(event));
    return event;
  }

  subscribe(cb) { this.subscribers.add(cb); }
  unsubscribe(cb) { this.subscribers.delete(cb); }

  getRecent(n = 50) { return this.events.slice(0, n); }
  getByType(type, n = 50) {
    return this.events.filter((e) => e.type === type).slice(0, n);
  }

  clear() { this.events = []; }
}

export const eventStore = new EventStore();
