import { errorCode } from './error-queue';
import { Coalesced, Latest } from './scheduling';
import type { ConnectionHealth } from './connection-health';
import type { AnyEventPayload, LiveEventPayload, LiveUpdatePause, Unsubscribe } from './types';
import type { WSClient } from './ws';

/**
 * Re-subscribe delay while the backend is unavailable; generous, since a reload refuses until setup finishes.
 */
const SUBSCRIBE_UNAVAILABLE_ATTEMPTS = 7;

const SUBSCRIBE_RETRY_MAX_MS = 30_000;

/** What `subscribeTopics` opens as one round, and who hears of it. */
const TOPICS = [
  ['items', 'onItemsEvent'],
  ['stats', 'onStatsEvent'],
  ['locations', 'onLocationsEvent'],
  ['statuses', 'onStatusesEvent'],
] as const;

/** Re-opens after HA refuses the area-registry watch; quiet, since it costs only area freshness. */
const AREA_REGISTRY_RETRY_ATTEMPTS = 3;

/** Event action the backend sends every open subscription as its entry tears down. */
const BACKEND_UNAVAILABLE_ACTION = 'unavailable';

/** Whether a refusal says the integration is not up yet, after a restart or a reload, and is waited out. */
export function backendAway(err: unknown): boolean {
  const code = errorCode(err);
  return code === 'storage_error' || code === 'unknown_command';
}

/** Exponential backoff off the base delay, capped. */
export function subscribeRetryDelayMs(attempt: number, baseMs: number): number {
  return Math.min(baseMs * 2 ** attempt, SUBSCRIBE_RETRY_MAX_MS);
}

export interface LiveHandlers {
  onItemsEvent(evt: LiveEventPayload): void;
  onStatsEvent(evt: LiveEventPayload): void;
  onLocationsEvent(evt: LiveEventPayload): void;
  /** The vocabulary is small and re-read whole, whatever the event says. */
  onStatusesEvent(evt: LiveEventPayload): void;
  /** An area-registry event, or a re-opened watch catching up. */
  onAreasChanged(): void;
  /** Live updates came back after the backend was away. */
  onRestored(): void;
}

/**
 * The live subscriptions (items, stats, locations, statuses) as one round, their retry ladder, unavailable
 * handling, and the area-registry watch.
 */
export class LiveSubscriptions {
  private readonly topicUnsubs = new Map<string, Unsubscribe>();
  private areaRegistryUnsub: Unsubscribe | null = null;
  private readonly subscribeRetry = new Coalesced();
  private readonly areaRegistryRetry = new Coalesced();
  private readonly latestSubscribeRound = new Latest();
  private readonly latestAreaWatch = new Latest();
  /** Subscribes in the current round that have not resolved or been refused yet. */
  private subscribePending = 0;
  /** First refusal seen in the current round, if any. */
  private subscribeRefusal: { err: unknown } | null = null;
  /** Automatic re-subscribes already spent on the current outage. */
  private subscribeAttempt = 0;
  /** Re-opens of the area-registry watch already spent on the current refusal. */
  private areaRegistryAttempt = 0;

  constructor(
    private readonly ws: WSClient,
    private readonly health: ConnectionHealth,
    private readonly pushError: (err: unknown) => void,
    private readonly retryBaseMs: number,
    private readonly handlers: LiveHandlers,
  ) {}

  /** Keep the area cache current while mounted; any registry event triggers a refetch. */
  watchAreaRegistry(resetRetryBudget = true) {
    this.areaRegistryRetry.cancel();
    if (resetRetryBudget) this.areaRegistryAttempt = 0;
    // A re-open re-reads the cache, since the registry could have moved unheard.
    const catchUp = this.areaRegistryAttempt > 0;
    const current = this.latestAreaWatch.claim();
    this.areaRegistryUnsub?.();
    this.areaRegistryUnsub = this.ws.subscribeAreaRegistry(() => this.handlers.onAreasChanged(), {
      onOpen: () => {
        if (catchUp && current()) this.handlers.onAreasChanged();
      },
      onError: () => {
        if (current()) this.onAreaRegistryRefused();
      },
    });
  }

  /** HA refused the registry watch: back off and retry without telling the user. */
  private onAreaRegistryRefused() {
    if (this.areaRegistryAttempt >= AREA_REGISTRY_RETRY_ATTEMPTS) return;
    const delay = subscribeRetryDelayMs(this.areaRegistryAttempt, this.retryBaseMs);
    this.areaRegistryAttempt += 1;
    this.areaRegistryRetry.schedule(delay, () => this.watchAreaRegistry(false));
  }

  /** (Re)open the four subscriptions as one round; live updates count as restored once all are accepted. */
  subscribeTopics(resetRetryBudget = true) {
    this.subscribeRetry.cancel();
    if (resetRetryBudget) this.subscribeAttempt = 0;
    const round = this.latestSubscribeRound.claim();
    this.subscribePending = TOPICS.length;
    this.subscribeRefusal = null;
    const onOpen = () => this.onSubscribeSettled(round, null);
    const onError = (err: unknown) => this.onSubscribeSettled(round, { err });
    const opts = { onError, onOpen };
    for (const [topic, handler] of TOPICS) {
      this.topicUnsubs.get(topic)?.();
      const onEvent = (evt: AnyEventPayload) => {
        // The teardown signal arrives on every open topic.
        if (evt.action === BACKEND_UNAVAILABLE_ACTION) this.onBackendUnavailable();
        else this.handlers[handler](evt);
      };
      // Never scoped to the view's location or area: a scoped one says nothing when an item leaves.
      this.topicUnsubs.set(topic, this.ws.subscribe(topic, onEvent, opts));
    }
  }

  /** The serving entry is tearing down; wait it out on the backoff, starting with a scheduled attempt. */
  private onBackendUnavailable() {
    if (this.health.slice.value.degraded.liveUpdatesReason === 'unavailable') return;
    this.health.setConnected(false);
    this.subscribeAttempt = 0;
    this.scheduleReopen('unavailable');
  }

  /** Fold one subscribe outcome into its round, and act once the round is complete. */
  private onSubscribeSettled(round: () => boolean, refusal: { err: unknown } | null) {
    if (!round()) return; // a newer round has taken over
    if (refusal && !this.subscribeRefusal) this.subscribeRefusal = refusal;
    if (this.subscribePending > 0) this.subscribePending -= 1;
    if (this.subscribePending > 0) return;

    const refused = this.subscribeRefusal;
    if (!refused) {
      const wasUnavailable = this.health.slice.value.degraded.liveUpdatesReason === 'unavailable';
      this.subscribeAttempt = 0;
      this.health.setConnected(true);
      this.health.setDegraded({ liveUpdates: 'live', liveUpdatesReason: null, nextLiveRetryAt: null });
      // Every event while the backend was away went to subscriptions that no
      // longer existed, so re-read everything.
      if (wasUnavailable) this.handlers.onRestored();
      return;
    }
    this.onSubscribeRefused(refused.err);
  }

  /**
   * A refused subscribe silently ends live updates. A backend that is away is waited out; anything else is
   * reported at once.
   */
  private onSubscribeRefused(err: unknown) {
    this.health.setConnected(false);

    const reason: LiveUpdatePause | null = backendAway(err) ? 'unavailable' : null;
    if (reason === null) {
      this.health.setDegraded({
        connectionLost: true,
        liveUpdates: 'paused',
        liveUpdatesReason: null,
        nextLiveRetryAt: null,
      });
      this.pushError(err);
      return;
    }

    if (this.subscribeAttempt >= SUBSCRIBE_UNAVAILABLE_ATTEMPTS) {
      this.health.setDegraded({ liveUpdates: 'paused', liveUpdatesReason: reason, nextLiveRetryAt: null });
      this.pushError(err);
      return;
    }

    this.scheduleReopen(reason);
  }

  /** Book the next re-subscribe and say so, so the banner can show the wait. */
  private scheduleReopen(reason: LiveUpdatePause) {
    const delay = subscribeRetryDelayMs(this.subscribeAttempt, this.retryBaseMs);
    this.subscribeAttempt += 1;
    this.health.setDegraded({
      liveUpdates: 'retrying',
      liveUpdatesReason: reason,
      nextLiveRetryAt: Date.now() + delay,
    });
    this.subscribeRetry.schedule(delay, () => this.subscribeTopics(false));
  }

  /** Release the subscriptions and cancel the pending retries. */
  dispose() {
    this.topicUnsubs.forEach((off) => off());
    this.topicUnsubs.clear();
    this.areaRegistryUnsub?.();
    this.areaRegistryUnsub = null;
    this.latestSubscribeRound.invalidate();
    this.latestAreaWatch.invalidate();
    this.subscribeRetry.cancel();
    this.areaRegistryRetry.cancel();
  }
}
