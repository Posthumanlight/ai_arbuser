import { Room, type Client, type RoomException, type RoomMethodName } from '@colyseus/core';
import {
  ARENA_MAP,
  DEFAULT_HERO_ID,
  DEBUG_MSG,
  ECONOMY,
  GAME_MSG,
  HERO_TRACE_LIMIT,
  LOBBY_MSG,
  MAX_COMMANDS_PER_TICK,
  Owner,
  Team,
  Zone,
  isHeroTeam,
  teamArena,
  SERVER_MSG,
  MOVE_INPUT_MAX_BACKLOG,
  TICK_RATE,
  sanitizeMoveInput,
  type EntityId,
  type MatchRosters,
  type MoveInputLike,
  type PlayerId,
  type QueuedIntent,
  type SimEvent,
  type Simulation,
} from '@arena/shared';
import type { MatchStateLike } from '../sync/buildNetSchemas';
import type { SyncAdapter } from '../sync/SyncAdapter';
import { ViewManager } from '../sync/viewManager';
import { MovementTimer } from './movementTimer';
import { createMatch } from './createMatch';
import { buildVizData, clearChasers, isDebugEnabled, parseSpawnCount, spawnChasers, spawnPosts } from './debug';
import { parseCast } from './castMessage';
import { parseBuy, parseSell } from './shopMessage';
import { addDebugModifier, buildHeroStats, clearDebugModifiers, grantDebugLevel, hurtHero, parseModPreset } from './debugStats';
import { InputAdapter } from './inputAdapter';
import { Lobby, parseHero, parsePick } from './lobby';
import { MoveInput } from './moveInputSchema';

const VIZ_INTERVAL_TICKS = 10; // 500 ms
const EMA_ALPHA = 0.1;
const STATS_INTERVAL_TICKS = 10; // 500 ms
const EMPTY_ZONES: ReadonlySet<string> = new Set();
const ARENA_SPAWNS = ARENA_MAP.zones.find((z) => z.id === 'arena')!.spawnPoints;

/** Room lifecycle: a lobby until the host starts, then the match; a sandbox room is free play from the start. */
type RoomPhase = 'waiting' | 'playing' | 'sandbox';

/** One match. Thin by design: networking in, sim step, sync out (SRP). */
export class MatchRoom extends Room<{ state: MatchStateLike; input: MoveInputLike }> {
  /** 4 teams × 3 (ADR 0013). */
  override maxClients = 12;
  /**
   * Patches are sent from tick() — exactly one per sim tick — so clients can time samples by tick.
   * setFixedTimestep does not patch by itself; each patch also carries the input ack (TIMED prefix).
   */
  override patchRate: number | null = null;
  /** Counts input frames too: the client sends at most one per tick (20/s). */
  override maxMessagesPerSecond = 30;

  /**
   * Movement input channel. Consumed one frame per player per tick (shared-world pattern) so the
   * client's ack (`lastProcessed`) counts exactly the inputs simulated. An empty tick repeats the
   * last frame with `wasIdle` set, which InputAdapter uses for the joystick auto-release.
   */
  override readonly inputs = this.defineInput(MoveInput, {
    sanitize: sanitizeMoveInput,
    idle: ({ latest }) => latest ?? true,
  });

  private sim!: Simulation;
  /** Ids of the selectable heroes (the lobby's pick list, the sandbox `hero` option's whitelist). */
  private heroIds: readonly string[] = [];
  private adapter!: SyncAdapter;
  private readonly units = new Map<string, EntityId>();
  private readonly moveAdapters = new Map<string, InputAdapter>();
  private lobby!: Lobby;
  private views!: ViewManager;
  private roomPhase: RoomPhase = 'waiting';
  /** Room clock time of the previous step; equal on catch-up steps (see collectMoveInputs). */
  private lastStepClockMs = Number.NaN;
  private joins = 0;

  /** Debug messages that failed shape validation (dropped, sender stays connected). */
  droppedMessages = 0;

  /** Dev tooling (ARENA_DEBUG=1 at room creation); everything below is inert otherwise. */
  private debug = false;
  private readonly viz = new Set<string>();
  private readonly movementTimer = new MovementTimer();
  private stepMsEma = 0;
  /** Wall time of the last debug spawn, ms (read by tests). */
  lastDebugSpawnMs = 0;
  get vizSubscribers(): number {
    return this.viz.size;
  }

  /** Message commands (casts, shop orders) since the last tick; they join the next tick's inbox after the movement frames, in arrival order. */
  private readonly pendingCommands: QueuedIntent[] = [];
  private commandSeq = 0;
  /** Dev only: each hero's last traced hits for `debug:heroStats`. */
  private readonly heroTraces = new Map<EntityId, string[]>();

  /** Commands queued per client since the last tick (MAX_COMMANDS_PER_TICK). */
  private readonly commandsThisTick = new Map<string, number>();

  /** Queues a message command; past MAX_COMMANDS_PER_TICK for this client this tick it is dropped and counted. */
  private queueCommand(client: Client, intent: QueuedIntent['intent']): void {
    const n = this.commandsThisTick.get(client.sessionId) ?? 0;
    if (n >= MAX_COMMANDS_PER_TICK) {
      this.droppedMessages++;
      return;
    }
    this.commandsThisTick.set(client.sessionId, n + 1);
    this.pendingCommands.push({ player: client.sessionId as PlayerId, seq: this.commandSeq++, intent });
  }

  // Parsed by hand instead of Colyseus `validate()`, which disconnects the sender on failure.
  override messages = {
    [GAME_MSG.cast]: (client: Client, raw: unknown) => {
      const cast = parseCast(raw);
      if (cast === null) {
        this.droppedMessages++;
        return;
      }
      this.queueCommand(client, { type: 'cast', ...cast });
    },
    [GAME_MSG.buy]: (client: Client, raw: unknown) => {
      const buy = parseBuy(raw);
      if (buy === null) {
        this.droppedMessages++;
        return;
      }
      this.queueCommand(client, { type: 'buyItem', itemId: buy.itemId });
    },
    [GAME_MSG.sell]: (client: Client, raw: unknown) => {
      const sell = parseSell(raw);
      if (sell === null) {
        this.droppedMessages++;
        return;
      }
      this.queueCommand(client, { type: 'sellItem', slot: sell.slot });
    },
    [DEBUG_MSG.gold]: (client: Client) => {
      const hero = this.units.get(client.sessionId);
      if (this.debug && hero !== undefined) this.sim.services.rewards.grantGold(hero, ECONOMY.debugGold, 'debug');
    },
    [LOBBY_MSG.pick]: (client: Client, raw: unknown) => {
      const slot = parsePick(raw);
      if (slot === null) {
        this.droppedMessages++;
        return;
      }
      if (this.roomPhase !== 'waiting') return;
      this.lobby.pick(client.sessionId, slot);
      if (this.lobby.isFull()) this.startMatch();
      else this.broadcastLobby();
    },
    [LOBBY_MSG.hero]: (client: Client, raw: unknown) => {
      const heroId = parseHero(raw);
      if (heroId === null) {
        this.droppedMessages++;
        return;
      }
      if (this.roomPhase !== 'waiting') return; // too late: the match has started with the picked heroes
      if (!this.lobby.setHero(client.sessionId, heroId)) {
        this.droppedMessages++; // unknown hero id
        return;
      }
      this.broadcastLobby();
    },
    [LOBBY_MSG.start]: (client: Client) => {
      if (this.roomPhase === 'waiting' && this.lobby.canStart(client.sessionId)) this.startMatch();
    },
    [DEBUG_MSG.skipPhase]: () => {
      if (this.debug) this.sim.services.match.skipPhase();
    },
    [DEBUG_MSG.spawnChasers]: (_client: Client, raw: unknown) => {
      if (!this.debug) return;
      const n = parseSpawnCount(raw);
      if (n === null) {
        this.droppedMessages++;
        return;
      }
      const t0 = performance.now();
      spawnChasers(this.sim, n, this.units.get(_client.sessionId));
      this.lastDebugSpawnMs = performance.now() - t0;
    },
    [DEBUG_MSG.spawnPosts]: (client: Client) => {
      const hero = this.units.get(client.sessionId);
      if (this.debug && hero !== undefined) spawnPosts(this.sim, hero);
    },
    [DEBUG_MSG.clearChasers]: () => {
      if (this.debug) clearChasers(this.sim);
    },
    [DEBUG_MSG.viz]: (client: Client, raw: unknown) => {
      if (!this.debug) return;
      const on = typeof raw === 'object' && raw !== null && (raw as { on?: unknown }).on === true;
      if (on) this.viz.add(client.sessionId);
      else this.viz.delete(client.sessionId);
    },
    [DEBUG_MSG.grantLevel]: (client: Client) => {
      const hero = this.units.get(client.sessionId);
      if (this.debug && hero !== undefined) grantDebugLevel(this.sim, hero);
    },
    [DEBUG_MSG.modifier]: (client: Client, raw: unknown) => {
      if (!this.debug) return;
      const preset = parseModPreset(raw);
      const hero = this.units.get(client.sessionId);
      if (preset === null || hero === undefined) {
        this.droppedMessages++;
        return;
      }
      addDebugModifier(this.sim, hero, preset);
    },
    [DEBUG_MSG.clearModifiers]: (client: Client) => {
      const hero = this.units.get(client.sessionId);
      if (this.debug && hero !== undefined) clearDebugModifiers(this.sim, hero);
    },
    [DEBUG_MSG.hurt]: (client: Client) => {
      const hero = this.units.get(client.sessionId);
      if (this.debug && hero !== undefined) hurtHero(this.sim, hero);
    },
  };

  override onCreate(options?: { sandbox?: unknown }): void {
    this.debug = isDebugEnabled();
    // Sandbox: harmless free play for practice, development and tests; quick match never routes there.
    this.roomPhase = options?.sandbox === true ? 'sandbox' : 'waiting';
    const match = createMatch((Math.random() * 2 ** 31) | 0, this.debug ? this.movementTimer.systems : [], this.roomPhase === 'sandbox' ? 'sandbox' : 'match');
    this.sim = match.sim;
    this.heroIds = match.data.heroes().map((h) => h.id);
    this.lobby = new Lobby(this.heroIds, DEFAULT_HERO_ID);
    this.adapter = match.adapter;
    this.setState(match.state);
    this.views = new ViewManager(this.sim.world, match.state);
    this.setFixedTimestep(() => this.tick(), TICK_RATE);
    // Colyseus 0.18.30: with patchRate null and no loop yet (true during __init), the room starts a
    // 16 ms `clock.tick()` interval. It steals setFixedTimestep's measured delta, so the accumulator
    // rarely reaches a step (~3 ticks/s). Re-assigning now that the loop exists clears it.
    this.patchRate = null;
  }

  override onJoin(client: Client, options?: { hero?: unknown }): void {
    if (this.roomPhase === 'playing') throw new Error('the match has started');
    this.moveAdapters.set(client.sessionId, new InputAdapter());
    if (this.roomPhase === 'sandbox') {
      const at = ARENA_SPAWNS[this.joins++ % ARENA_SPAWNS.length]!;
      // An unknown or malformed `hero` option plays the default hero (it must never reject the join).
      const hero = typeof options?.hero === 'string' && this.heroIds.includes(options.hero) ? options.hero : DEFAULT_HERO_ID;
      const e = this.sim.spawnUnit(hero, { at, zone: 'arena', team: 'team1', owner: client.sessionId as PlayerId });
      this.units.set(client.sessionId, e);
      this.sync(this.sim.tick);
      return;
    }
    this.lobby.join(client.sessionId);
    this.sync(this.sim.tick);
    this.broadcastLobby();
  }

  override onLeave(client: Client): void {
    const e = this.units.get(client.sessionId);
    if (e !== undefined && this.roomPhase === 'sandbox') {
      this.sim.despawn(e);
      this.heroTraces.delete(e);
    }
    // In a match the hero stays (it holds position and auto-attacks in range); its team plays on.
    if (this.roomPhase === 'waiting') {
      this.lobby.leave(client.sessionId);
      this.broadcastLobby();
    }
    this.units.delete(client.sessionId);
    this.moveAdapters.delete(client.sessionId);
    this.viz.delete(client.sessionId);
    this.views.drop(client.sessionId);
    this.commandsThisTick.delete(client.sessionId);
    this.sync(this.sim.tick);
  }

  /** Sim → Colyseus state, then each client's view (interest management by zone). */
  private sync(tick: number): void {
    this.adapter.apply(tick);
    this.views.apply(this.clients, (id) => this.zonesFor(id));
  }

  /** What a client may see: everything in a sandbox; in a match its hero's zone and its team's arena (none before it has a hero). */
  private zonesFor(sessionId: string): ReadonlySet<string> | null {
    if (this.roomPhase === 'sandbox') return null;
    const hero = this.units.get(sessionId);
    if (hero === undefined) return EMPTY_ZONES;
    const zones = new Set<string>();
    const zone = this.sim.world.get(hero, Zone)?.zone;
    if (zone !== undefined) zones.add(zone);
    const team = this.sim.world.get(hero, Team)?.team;
    if (team !== undefined && isHeroTeam(team)) zones.add(teamArena(team));
    return zones;
  }

  /** Lobby → match: every slot holder gets a hero in its team's arena; the room locks. */
  private startMatch(): void {
    // Lobby ids are Colyseus session ids, which are the sim's player ids.
    const heroes = this.sim.startMatch(this.lobby.rosters() as MatchRosters);
    for (const [player, e] of heroes) this.units.set(player, e);
    this.roomPhase = 'playing';
    void this.lock();
    this.sync(this.sim.tick);
    this.broadcastLobby();
  }

  /** The lobby view for everyone (slots hold session ids; phase tells the client to leave the lobby). */
  private broadcastLobby(): void {
    this.broadcast(SERVER_MSG.lobbyState, { ...this.lobby.view(), phase: this.roomPhase });
  }

  /** A throwing handler must not take the match down: log and carry on. */
  override onUncaughtException(error: RoomException, methodName: RoomMethodName): void {
    console.error(`[MatchRoom ${this.roomId}] uncaught in ${methodName}:`, error);
  }

  private tick(): void {
    const inbox = this.collectMoveInputs();
    if (this.pendingCommands.length > 0) {
      inbox.push(...this.pendingCommands);
      this.pendingCommands.length = 0;
    }
    this.commandsThisTick.clear();
    const t0 = this.debug ? performance.now() : 0;
    const res = this.sim.step(inbox);
    if (this.debug) this.stepMsEma += (performance.now() - t0 - this.stepMsEma) * EMA_ALPHA;
    this.sync(res.tick);
    this.broadcastPatch();
    this.reportShopRejections(res.events);
    if (this.debug) this.recordTraces(res.events);
    if (this.debug && res.tick % STATS_INTERVAL_TICKS === 0) {
      this.broadcast(DEBUG_MSG.stats, { movementMs: this.movementTimer.movementMs, stepMs: this.stepMsEma });
      this.sendHeroStats();
    }
    if (this.debug && this.viz.size > 0 && res.tick % VIZ_INTERVAL_TICKS === 0) this.sendViz();
  }

  /**
   * One input frame per player per tick → at most one Intent each.
   *
   * - Backlog bound: more than MOVE_INPUT_MAX_BACKLOG queued frames collapse to the newest
   *   (`take()` acks the skipped ones), so a jitter burst never becomes permanent input lag.
   * - Stall guard: setFixedTimestep ticks the room clock once per timer fire, then runs up to 5
   *   catch-up steps, all before the event loop decodes the frames that arrived meanwhile. Idle
   *   catch-up steps (same clock time as the previous step) therefore don't count toward the
   *   joystick auto-release; a real packet gap spans separate fires and still releases.
   */
  private collectMoveInputs(): QueuedIntent[] {
    const now = this.clock.currentTime;
    const catchUp = now === this.lastStepClockMs;
    this.lastStepClockMs = now;
    const inbox: QueuedIntent[] = [];
    for (const [sessionId, moveAdapter] of this.moveAdapters) {
      const channel = this.inputs.get(sessionId);
      if (channel.size > MOVE_INPUT_MAX_BACKLOG) channel.take(channel.size - 1);
      const frame: MoveInputLike = channel.next();
      if (catchUp && channel.wasIdle) continue;
      const intent = moveAdapter.update(frame, channel.wasIdle);
      if (intent) inbox.push({ player: sessionId as PlayerId, seq: channel.consumedCount, intent });
    }
    return inbox;
  }

  /** Each client gets only its own hero's numbers (dev stat panel). */
  private sendHeroStats(): void {
    for (const client of this.clients) {
      const hero = this.units.get(client.sessionId);
      if (hero !== undefined) client.send(DEBUG_MSG.heroStats, buildHeroStats(this.sim, hero, this.heroTraces.get(hero)));
    }
  }

  /** Tells a player their own buy/sell was refused (toast): at most one reply per player per tick (the first reason). */
  private reportShopRejections(events: readonly SimEvent[]): void {
    let replied: Set<EntityId> | null = null;
    for (const ev of events) {
      if (ev.type !== 'shopRejected') continue;
      replied ??= new Set();
      if (replied.has(ev.unit)) continue;
      replied.add(ev.unit);
      const sessionId = this.sim.world.get(ev.unit, Owner)?.player;
      const client = sessionId === undefined ? undefined : this.clients.getById(sessionId);
      client?.send(SERVER_MSG.shopRejected, { reason: ev.reason });
    }
  }

  /** Dev only: keeps each player hero's last HERO_TRACE_LIMIT hits with their effect chains. */
  private recordTraces(events: readonly SimEvent[]): void {
    for (const ev of events) {
      if (ev.type !== 'damageDealt') continue;
      let list = this.heroTraces.get(ev.source);
      if (!list) {
        if (![...this.units.values()].includes(ev.source)) continue;
        list = [];
        this.heroTraces.set(ev.source, list);
      }
      list.push(`${ev.trace} → #${ev.target} ${ev.amount.toFixed(1)}`);
      if (list.length > HERO_TRACE_LIMIT) list.shift();
    }
  }

  private sendViz(): void {
    for (const client of this.clients) {
      if (!this.viz.has(client.sessionId)) continue;
      client.send(DEBUG_MSG.vizData, buildVizData(this.sim, this.units.get(client.sessionId), this.movementTimer.movementMs));
    }
  }
}
