"""Core game logic for botyarakart: rooms, race validation, bots, projectiles."""
import json
import math
import os
import random
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TRACKS_DIR = os.path.join(ROOT, 'shared', 'tracks')

TICK_RATE = 30            # server broadcasts per second
CLIENT_RATE_HINT = 20     # expected client state rate
MAX_RACERS = 8
COUNTDOWN_MS = 3600
BOX_RESPAWN_MS = 6000
RACE_END_GRACE_MS = 90000  # after first human finisher

BOT_NAMES = [
    'Ботяра-1', 'Круто-Бот', 'Гоночный Бот', 'Турбо-Бот', 'Дрифт-Бот',
    'Чемпион-Бот', 'Смайл-Бот', 'Вредный Бот', 'Пончик', 'Валенок',
]

ITEM_IDS = ['rocket', 'banana', 'turbo', 'shield', 'mini']


def now_ms():
    return int(time.time() * 1000)


# simple_websocket.send() is not thread-safe (wsproto state machine +
# raw socket write). Serialize sends per connection.
_locks_guard = threading.Lock()


def safe_send(ws, data):
    if not isinstance(data, (str, bytes)):
        data = json.dumps(data, separators=(',', ':'))
    with _locks_guard:
        lock = getattr(ws, '_bsend_lock', None)
        if lock is None:
            lock = threading.Lock()
            try:
                ws._bsend_lock = lock
            except AttributeError:
                pass
    try:
        with lock:
            ws.send(data)
    except Exception:
        pass


def load_track(tid):
    with open(os.path.join(TRACKS_DIR, tid + '.json')) as f:
        return json.load(f)


class Track:
    def __init__(self, data):
        self.id = data['id']
        self.data = data
        self.pts = [tuple(map(float, p)) for p in data['centerline']]
        self.n = len(self.pts)
        self.cum = [0.0]
        for i in range(self.n):
            a, b = self.pts[i], self.pts[(i + 1) % self.n]
            self.cum.append(self.cum[-1] + math.dist(a, b))
        self.L = self.cum[-1]
        self.width = float(data['width'])
        self.half = self.width / 2
        self.spawns = data['spawns']
        self.items = data['items']
        self.laps = int(data.get('laps', 3))
        self.vlim = data['speedLimit']
        self.tan = []
        self.nrm = []
        for i in range(self.n):
            a = self.pts[i - 1]
            b = self.pts[(i + 1) % self.n]
            d = (b[0] - a[0], b[1] - a[1])
            m = math.hypot(*d) or 1.0
            t = (d[0] / m, d[1] / m)
            self.tan.append(t)
            self.nrm.append((-t[1], t[0]))

    # ---------- geometry ----------
    def nearest(self, x, z, hint=None):
        """-> (dist, s, seg_idx) nearest point on centerline."""
        best_d2, best_s, best_i = 1e18, 0.0, 0
        if hint is not None:
            idxs = [(hint + k) % self.n for k in range(-30, 31)]
        else:
            idxs = range(self.n)
        for i in idxs:
            ax, az = self.pts[i]
            bx, bz = self.pts[(i + 1) % self.n]
            dx, dz = bx - ax, bz - az
            L2 = dx * dx + dz * dz
            if L2 < 1e-12:
                t = 0.0
            else:
                t = ((x - ax) * dx + (z - az) * dz) / L2
                t = 0.0 if t < 0 else (1.0 if t > 1 else t)
            px, pz = ax + dx * t, az + dz * t
            d2 = (x - px) ** 2 + (z - pz) ** 2
            if d2 < best_d2:
                best_d2 = d2
                best_s = self.cum[i] + t * math.sqrt(L2)
                best_i = i
        return math.sqrt(best_d2), best_s % self.L, best_i

    def point_at(self, s, lat=0.0):
        s = s % self.L
        # binary search
        lo, hi = 0, self.n
        while lo < hi:
            mid = (lo + hi) // 2
            if self.cum[mid + 1] <= s:
                lo = mid + 1
            else:
                hi = mid
        i = lo
        seg = self.cum[i + 1] - self.cum[i]
        t = (s - self.cum[i]) / seg if seg > 1e-9 else 0.0
        ax, az = self.pts[i]
        bx, bz = self.pts[(i + 1) % self.n]
        px, pz = ax + (bx - ax) * t, az + (bz - az) * t
        tx, tz = self.tan[i]
        if lat:
            px += -tz * lat
            pz += tx * lat
        return px, pz

    def tangent_at(self, s):
        s = s % self.L
        lo, hi = 0, self.n
        while lo < hi:
            mid = (lo + hi) // 2
            if self.cum[mid + 1] <= s:
                lo = mid + 1
            else:
                hi = mid
        return self.tan[lo]

    def vlimit_at(self, s):
        s = s % self.L
        lo, hi = 0, self.n
        while lo < hi:
            mid = (lo + hi) // 2
            if self.cum[mid + 1] <= s:
                lo = mid + 1
            else:
                hi = mid
        return self.vlim[lo]


class Racer:
    """A human player or a bot taking part in a race."""

    def __init__(self, rid, name, kart, is_bot=False):
        self.id = rid
        self.name = name
        self.kart = kart
        self.is_bot = is_bot
        # latest client state (humans)
        self.x = 0.0
        self.z = 0.0
        self.h = 0.0
        self.sp = 0.0
        self.drifting = False
        self.hint = None
        # race progress
        self.s = 0.0
        self.s_prev = 0.0
        self.lap = 0
        self.cp = 0                 # checkpoints passed this lap (0..3)
        self.item = None
        self.shield = False
        self.spin_until = 0
        self.boost_until = 0
        self.finished = False
        self.finish_time = None
        # bot sim
        self.lat = 0.0
        self.lane = 0.0
        self.speed = 0.0
        self.item_timer = 0.0
        self.fire_timer = 0.0
        self.wobble = random.random() * 6.28

    def progress(self, track_len):
        if self.finished:
            return 1e9 - (self.finish_time or 0) / 1e9
        return self.lap * track_len + self.s

    def flags(self, t):
        f = 0
        if self.spin_until > t:
            f |= 1
        if self.drifting:
            f |= 2
        if self.boost_until > t:
            f |= 4
        if self.shield:
            f |= 8
        if self.finished:
            f |= 16
        return f


class Projectile:
    _next = 1

    def __init__(self, kind, x, z, dx, dz, speed, owner, life_ms):
        self.id = Projectile._next
        Projectile._next += 1
        self.kind = kind          # rocket | mini | banana
        self.x = x
        self.z = z
        self.dx = dx
        self.dz = dz
        self.speed = speed
        self.owner = owner
        self.born = now_ms()
        self.life = life_ms

    def pack(self):
        return [self.id, self.kind, round(self.x, 2), round(self.z, 2),
                round(self.dx, 3), round(self.dz, 3), self.owner]


def pick_item(rank, total):
    """Rubber-band item distribution: leaders get defensive, stragglers get power."""
    if total <= 1:
        rank = 1
    r = rank / max(1, total)
    if r <= 0.16:      # first place
        weights = {'banana': 5, 'shield': 3}
    elif r <= 0.4:
        weights = {'banana': 3, 'rocket': 3, 'shield': 3}
    elif r <= 0.75:
        weights = {'rocket': 4, 'mini': 3, 'turbo': 3, 'banana': 2}
    else:
        weights = {'turbo': 5, 'mini': 4, 'rocket': 3}
    pool = []
    for k, w in weights.items():
        pool += [k] * w
    return random.choice(pool)


class Room:
    def __init__(self, code, track_id='circuit'):
        self.code = code
        self.lock = threading.RLock()
        self.players = {}          # id -> {ws, name, kart, racer}
        self.host_id = None
        self.state = 'lobby'       # lobby | countdown | racing | results
        self.track_id = track_id
        self.track = None          # Track instance, set on start
        self.bots = []             # [Racer]
        self.bot_count = 5
        self.racers = []           # ordered list of Racer (humans + bots) in race
        self.projectiles = []
        self.boxes = []            # [{x,z,s,lat,active_until}]
        self.t0 = 0                # race start (server ms)
        self.first_finish = None
        self.end_at = None
        self._results_sent = False
        self.thread = None
        self.running = False
        self.last_tick = now_ms()

    # ---------- membership ----------
    def add_player(self, ws, pid, name, kart):
        with self.lock:
            if self.state in ('countdown', 'racing'):
                return False, 'Гонка уже идёт — зайди позже'
            if len(self.players) >= MAX_RACERS:
                return False, 'Комната полная (8/8)'
            if not self.players:
                self.host_id = pid
            self.players[pid] = {'ws': ws, 'name': name, 'kart': kart}
            return True, None

    def remove_player(self, pid):
        with self.lock:
            meta = self.players.pop(pid, None)
            if meta and self.state == 'racing':
                # pull their racer out of the race entirely
                r = meta.get('racer')
                if r is not None and r in self.racers:
                    self.racers.remove(r)
                    if self.host_id and self.players:
                        pass
            if self.host_id == pid:
                self.host_id = next(iter(self.players), None)
            if not self.players:
                self.running = False
                return True  # delete room
            return False

    def is_host(self, pid):
        return pid == self.host_id

    # ---------- race lifecycle ----------
    def start_race(self):
        with self.lock:
            if self.state not in ('lobby', 'results'):
                return False, 'Сейчас не лобби'
            if not self.players:
                return False, 'Нет игроков'
            self.track = Track(load_track(self.track_id))
            tr = self.track
            self.racers = []
            self.bots = []
            self.projectiles = []
            self.first_finish = None
            self.end_at = None

            # humans in join order
            spawn_i = 0
            human_ids = list(self.players.keys())
            for pid in human_ids:
                meta = self.players[pid]
                r = Racer(pid, meta['name'], meta['kart'])
                self.racers.append(r)
                meta['racer'] = r
                spawn_i += 1
            # bots: bot_count more (capped so total <= 8)
            want = min(MAX_RACERS, len(self.racers) + max(0, self.bot_count))
            kart_pool = ['kart-oobi', 'kart-oodi', 'kart-ooli', 'kart-oopi', 'kart-oozi']
            names = random.sample(BOT_NAMES, k=min(len(BOT_NAMES), want - len(self.racers)))
            for i in range(want - len(self.racers)):
                b = Racer(f'bot{i}', names[i] if i < len(names) else f'Бот {i+1}',
                          random.choice(kart_pool), is_bot=True)
                b.lane = random.choice([-0.45, -0.15, 0.15, 0.45]) * (tr.half / 1.0)
                b.lat = b.lane
                b.speed = 0.0
                b.item_timer = random.uniform(4, 9)
                self.bots.append(b)
                self.racers.append(b)

            # place everyone on the grid
            n_sp = len(tr.spawns)
            for i, r in enumerate(self.racers):
                s, lat = tr.spawns[i % n_sp]
                x, z = tr.point_at(s, lat)
                t = tr.tangent_at(s)
                r.x, r.z = x, z
                r.h = math.atan2(t[0], t[1])
                r.s = r.s_prev = s
                r.lap = 0
                r.cp = 0
                r.item = None
                r.shield = False
                r.spin_until = 0
                r.boost_until = 0
                r.finished = False
                r.finish_time = None
                r.hint = None
                r.sp = 0.0
                if r.is_bot:
                    r.speed = 0.0

            # item boxes
            self.boxes = []
            for s, lat in tr.items:
                x, z = tr.point_at(s, lat)
                self.boxes.append({'x': x, 'z': z, 's': s, 'lat': lat,
                                   'active_until': 0})

            self.state = 'countdown'
            self.t0 = now_ms() + COUNTDOWN_MS
            self._results_sent = False
            return True, None

    def finish_race_if_done(self, t):
        with self.lock:
            if self.state != 'racing':
                return
            humans = [r for r in self.racers if not r.is_bot]
            done = all(r.finished for r in humans) if humans else True
            if done:
                if humans and self.first_finish is None:
                    self.first_finish = t
                end = True
            else:
                hard = (t - self.t0) > 300000  # 5 min absolute limit
                grace = (self.first_finish is not None and
                         t - self.first_finish > RACE_END_GRACE_MS)
                end = hard or grace
            if end:
                self.state = 'results'

    def results_rows(self, t):
        rows = []
        track_len = self.track.L if self.track is not None else 1000.0
        ordered = sorted(self.racers, key=lambda r: (
            0 if r.finished else 1,
            r.finish_time if r.finished else -(r.lap * track_len + r.s),
        ))
        for i, r in enumerate(ordered):
            rows.append({
                'id': r.id, 'name': r.name, 'kart': r.kart, 'bot': r.is_bot,
                'place': i + 1,
                'time': r.finish_time if r.finished else None,
                'lap': r.lap,
                'dnf': not r.finished,
            })
        return rows

    # ---------- per-tick update ----------
    def tick(self):
        t = now_ms()
        with self.lock:
            dt = min(0.1, (t - self.last_tick) / 1000.0)
            self.last_tick = t
            ev = []

            if self.state == 'countdown':
                if t >= self.t0:
                    self.state = 'racing'
                    self.t0 = t  # race clock starts now
                    self.last_tick = t
            if self.state != 'racing':
                self.broadcast({'t': 'tick', 'now': t, 'st': self.state,
                                'p': self.pack_racers(t), 'ev': ev})
                return

            tr = self.track

            # ---- humans: validate progress from last client state
            for pid, meta in self.players.items():
                r = meta.get('racer')
                if r is None or r.finished:
                    continue
                self.update_progress(r, tr, t, ev)

            # ---- bots sim
            for b in self.bots:
                self.sim_bot(b, tr, dt, t, ev)

            # ---- projectiles
            alive = []
            for p in self.projectiles:
                np = self.step_projectile(p, tr, dt, t, ev)
                if np is not None:
                    alive.append(np)
            self.projectiles = alive

            # ---- item box pickups
            for box in self.boxes:
                if box['active_until'] and t < box['active_until']:
                    continue
                box['active_until'] = 0
                for r in self.racers:
                    if r.finished or r.item is not None:
                        continue
                    d = math.hypot(r.x - box['x'], r.z - box['z'])
                    if d < 1.6:
                        rank = self.rank_of(r)
                        r.item = pick_item(rank, len(self.racers))
                        box['active_until'] = t + BOX_RESPAWN_MS
                        ev.append(['pickup', r.id, ITEM_IDS.index(r.item)])
                        break

            # ---- race end
            self.finish_race_if_done(t)
            if self.state == 'results' and not self._results_sent:
                self._results_sent = True
                ev.append(['results', self.results_rows(t)])

            self.broadcast({'t': 'tick', 'now': t, 'st': self.state,
                            'p': self.pack_racers(t),
                            'boxes': [0 if (b['active_until'] and t < b['active_until']) else 1
                                      for b in self.boxes],
                            'proj': [p.pack() for p in self.projectiles],
                            'ev': ev})

    def rank_of(self, racer):
        ordered = sorted(self.racers, key=lambda r: -r.progress(self.track.L))
        return ordered.index(racer) + 1

    def update_progress(self, r, tr, t, ev):
        dist, s, idx = tr.nearest(r.x, r.z, r.hint)
        if dist > 8.0:  # likely bad state; resync hint globally
            dist, s, idx = tr.nearest(r.x, r.z, None)
        r.hint = idx
        r.s_prev = r.s
        r.s = s
        L = tr.L
        # checkpoint advancement (thresholds 0.25/0.50/0.75 of a lap)
        if r.cp < 3:
            thr = (r.cp + 1) * 0.25 * L
            if r.s_prev <= thr < s:
                r.cp += 1
        # forward wrap across start line
        if r.s_prev > 0.85 * L and s < 0.15 * L:
            if r.cp >= 3:
                r.lap += 1
                r.cp = 0
                ev.append(['lap', r.id, r.lap])
                if r.lap >= tr.laps:
                    r.finished = True
                    r.finish_time = t - self.t0
                    r.item = None
                    self.park_finished(r)
                    ev.append(['finish', r.id, r.finish_time])
                    if self.first_finish is None:
                        self.first_finish = t
            else:
                r.cp = 0  # crossed backwards / shortcut attempt
        # backward wrap: invalidate checkpoints so re-crossing forward won't count
        elif r.s_prev < 0.15 * L and s > 0.85 * L:
            r.cp = 0

    # ---------- bot AI ----------
    def sim_bot(self, b, tr, dt, t, ev):
        if b.finished:
            return
        spinning = b.spin_until > t
        # target speed from track speed limit + rubber band
        look = 10.0 + b.speed * 0.8
        vmax = tr.vlimit_at(b.s + look)
        leader = max((r.s + r.lap * tr.L for r in self.racers if not r.is_bot), default=b.s)
        gap = leader - (b.s + b.lap * tr.L)
        if gap > 30:
            vmax *= 1.0 + min(0.18, (gap - 30) / 300.0)
        if spinning:
            b.speed = max(0.0, b.speed - 18 * dt)
        else:
            if b.speed < vmax:
                b.speed = min(vmax, b.speed + 7.5 * dt)
            else:
                b.speed = max(vmax, b.speed - 12 * dt)
        b.s = (b.s + b.speed * dt) % tr.L
        # lane keeping: drift toward lane with slow wander
        b.wobble += dt
        # The city has curbside chicanes; its centre is kept clear of props.
        target_lane = (0.0 if tr.id == 'city' else b.lane) + math.sin(b.wobble * 0.7) * 0.12
        if spinning:
            target_lane = b.lat + math.sin(b.wobble * 9) * 0.5
        b.lat += (target_lane - b.lat) * min(1.0, 2.2 * dt)
        b.lat = max(-tr.half + 0.45, min(tr.half - 0.45, b.lat))
        b.x, b.z = tr.point_at(b.s, b.lat)
        tangent = tr.tangent_at(b.s)
        b.h = math.atan2(tangent[0], tangent[1])
        # progress bookkeeping (same rules as humans)
        # use wrapped s with lap detection
        # (b.s wraps in-place; detect wrap)
        # track prev via s_prev
        # NOTE: bot s is wrapped; lap detection below
        # (kept simple: check wrap in this step)
        # -- handled via b.s_prev set at end
        # bot item logic
        b.item_timer -= dt
        if b.item is None and b.item_timer <= 0:
            rank = self.rank_of(b)
            b.item = pick_item(rank, len(self.racers))
            b.item_timer = random.uniform(9, 16)
        # fire items
        if b.item and not spinning:
            b.fire_timer -= dt
            if b.fire_timer <= 0:
                self.bot_use_item(b, tr, t, ev)
                b.fire_timer = random.uniform(1.5, 3.0)
        # lap detection for bots: compare wrapped s
        prev = getattr(b, '_ws_prev', b.s)
        L = tr.L
        if prev > 0.85 * L and b.s < 0.15 * L:
            # forward wrap
            if b.cp >= 3:
                b.lap += 1
                b.cp = 0
                ev.append(['lap', b.id, b.lap])
                if b.lap >= tr.laps:
                    b.finished = True
                    self.park_finished(b)
                    b.finish_time = t - self.t0
                    b.item = None
                    ev.append(['finish', b.id, b.finish_time])
            else:
                b.cp = 0
        # checkpoints for bots (s only increases except wrap)
        while b.cp < 3 and b.s > (b.cp + 1) * 0.25 * L and prev <= (b.cp + 1) * 0.25 * L:
            b.cp += 1
        b.s_prev = b.s
        b._ws_prev = b.s
        # flags for broadcast: drifting approx when turning fast
        b.drifting = False
        # human-style s for ranking uses lap*L+s

    def bot_use_item(self, b, tr, t, ev):
        item = b.item
        # find nearest racer ahead within range
        ahead = None
        best = 1e9
        for r in self.racers:
            if r is b or r.finished:
                continue
            gap = (r.s + r.lap * tr.L) - (b.s + b.lap * tr.L)
            if 0 < gap < best:
                best = gap
                ahead = r
        if item == 'turbo':
            if b.speed > 4 and random.random() < 0.6:
                b.boost_until = t + 2200
                b.item = None
                ev.append(['use', b.id, ITEM_IDS.index('turbo')])
        elif item == 'shield':
            b.shield = True
            b.item = None
            ev.append(['use', b.id, ITEM_IDS.index('shield')])
        elif item == 'banana':
            if ahead and best < 22 or random.random() < 0.3:
                x, z = tr.point_at(b.s - 2.0, b.lat)
                tx, tz = tr.tangent_at(b.s)
                self.projectiles.append(Projectile('banana', x, z, -tx, -tz, 0, b.id, 30000))
                b.item = None
        elif item in ('rocket', 'mini'):
            if ahead and best < 40:
                tx, tz = tr.tangent_at(b.s)
                if item == 'rocket':
                    self.projectiles.append(Projectile('rocket', b.x, b.z, tx, tz, 30, b.id, 3500))
                    ev.append(['use', b.id, ITEM_IDS.index('rocket')])
                else:
                    for k in (-0.18, 0.0, 0.18):
                        dx = tx * math.cos(k) - tz * math.sin(k)
                        dz = tx * math.sin(k) + tz * math.cos(k)
                        self.projectiles.append(Projectile('mini', b.x, b.z, dx, dz, 34, b.id, 2500))
                    ev.append(['use', b.id, ITEM_IDS.index('mini')])
                b.item = None

    # ---------- projectiles ----------
    def step_projectile(self, p, tr, dt, t, ev):
        if t - p.born > p.life:
            return None
        if p.kind == 'banana':
            target = self.hit_test(p, 1.4, t)
            if target:
                self.apply_hit(target, p, t, ev)
                return None
            return p
        # move
        if p.kind in ('rocket', 'mini'):
            # light homing toward nearest racer ahead of flight dir
            tgt = None
            best_dot = 0.86
            for r in self.racers:
                if r.id == p.owner or r.finished:
                    continue
                vx, vz = r.x - p.x, r.z - p.z
                d = math.hypot(vx, vz)
                if d < 0.5 or d > 40:
                    continue
                dot = (vx / d) * p.dx + (vz / d) * p.dz
                if dot > best_dot:
                    best_dot = dot
                    tgt = (vx / d, vz / d, d)
            if tgt:
                rate = min(1.0, 3.0 * dt)
                p.dx += (tgt[0] - p.dx) * rate
                p.dz += (tgt[1] - p.dz) * rate
                m = math.hypot(p.dx, p.dz) or 1.0
                p.dx /= m
                p.dz /= m
        p.x += p.dx * p.speed * dt
        p.z += p.dz * p.speed * dt
        # off-track? let it fly (rockets fly over grass), banana stays
        target = self.hit_test(p, 1.5, t)
        if target:
            self.apply_hit(target, p, t, ev)
            return None
        return p

    def hit_test(self, p, radius, t):
        for r in self.racers:
            if r.id == p.owner and t - p.born < 400:
                continue
            if r.finished:
                continue
            if math.hypot(r.x - p.x, r.z - p.z) < radius:
                return r
        return None

    def apply_hit(self, victim, p, t, ev):
        if victim.shield:
            victim.shield = False
            ev.append(['shieldbreak', victim.id, p.owner])
        else:
            victim.spin_until = max(victim.spin_until, t + 1400)
            ev.append(['hit', victim.id, p.owner])

    # ---------- human actions ----------
    def player_use_item(self, pid, ev_out):
        with self.lock:
            if self.state != 'racing':
                return
            meta = self.players.get(pid)
            r = meta.get('racer') if meta else None
            if r is None or r.item is None or r.finished:
                return
            t = now_ms()
            if r.spin_until > t:
                return  # can't use while spinning
            item = r.item
            if item == 'turbo':
                r.boost_until = t + 2400
                r.item = None
                ev_out.append(['use', r.id, ITEM_IDS.index('turbo')])
            elif item == 'shield':
                r.shield = True
                r.item = None
                ev_out.append(['use', r.id, ITEM_IDS.index('shield')])
            elif item == 'banana':
                x, z = r.x - math.sin(r.h) * 2.2, r.z - math.cos(r.h) * 2.2
                dx, dz = -math.sin(r.h), -math.cos(r.h)
                self.projectiles.append(Projectile('banana', x, z, dx, dz, 0, r.id, 30000))
                r.item = None
                ev_out.append(['use', r.id, ITEM_IDS.index('banana')])
            elif item in ('rocket', 'mini'):
                dx, dz = math.sin(r.h), math.cos(r.h)
                if item == 'rocket':
                    self.projectiles.append(Projectile('rocket', r.x, r.z, dx, dz, 30, r.id, 3500))
                    ev_out.append(['use', r.id, ITEM_IDS.index('rocket')])
                else:
                    for k in (-0.16, 0.0, 0.16):
                        mx = dx * math.cos(k) - dz * math.sin(k)
                        mz = dx * math.sin(k) + dz * math.cos(k)
                        self.projectiles.append(Projectile('mini', r.x, r.z, mx, mz, 34, r.id, 2500))
                    ev_out.append(['use', r.id, ITEM_IDS.index('mini')])
                r.item = None

    def park_finished(self, r):
        """Nudge a finished racer off the racing line so it doesn't block others."""
        try:
            tx, tz = self.track.tangent_at(r.s)
            nx, nz = -tz, tx  # right normal
            r.x += nx * 3.5 + tx * 1.5
            r.z += nz * 3.5 + tz * 1.5
        except Exception:
            pass

    def player_state(self, pid, x, z, h, sp, drifting):
        with self.lock:
            if self.state != 'racing':
                return None
            meta = self.players.get(pid)
            r = meta.get('racer') if meta else None
            if r is None or r.finished:
                return None
            t = now_ms()
            # anti-teleport: accept, but flag big jumps
            d = math.hypot(x - r.x, z - r.z)
            maxd = max(4.0, abs(sp) * 0.25 + 1.5)
            if d > maxd:
                return ('correction', r.x, r.z, r.h)
            r.x, r.z, r.h, r.sp = x, z, h, sp
            r.drifting = bool(drifting)
            return None

    # ---------- broadcast helpers ----------
    def pack_racers(self, t):
        out = []
        for r in self.racers:
            out.append([r.id, round(r.x, 2), round(r.z, 2),
                        round(r.h, 3), round(r.sp, 2), r.flags(t),
                        r.lap, r.cp,
                        ITEM_IDS.index(r.item) if r.item else -1,
                        round(r.s, 1)])
        return out

    def broadcast(self, msg):
        data = json.dumps(msg, separators=(',', ':'))
        for pid, meta in list(self.players.items()):
            ws = meta.get('ws')
            if ws is None:
                continue
            safe_send(ws, data)


class RoomManager:
    def __init__(self):
        self.rooms = {}
        self.lock = threading.Lock()
        self.code_alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

    def create(self, track_id='circuit'):
        with self.lock:
            for _ in range(200):
                code = ''.join(random.choice(self.code_alphabet) for _ in range(4))
                if code not in self.rooms:
                    room = Room(code, track_id)
                    self.rooms[code] = room
                    self.start_loop(room)
                    return room
            raise RuntimeError('no room codes left')

    def get(self, code):
        with self.lock:
            return self.rooms.get((code or '').upper())

    def drop_if_empty(self, room):
        with self.lock:
            if not room.players and room.code in self.rooms:
                room.running = False
                del self.rooms[room.code]

    def start_loop(self, room):
        room.running = True

        def loop():
            interval = 1.0 / TICK_RATE
            while room.running:
                start = time.time()
                try:
                    room.tick()
                except Exception:
                    import traceback
                    traceback.print_exc()
                elapsed = time.time() - start
                time.sleep(max(0.005, interval - elapsed))
            # notify removal handled by manager on next drop

        th = threading.Thread(target=loop, daemon=True, name=f'room-{room.code}')
        th.start()
        room.thread = th


MANAGER = RoomManager()
