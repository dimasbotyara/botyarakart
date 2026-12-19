#!/usr/bin/env python3
"""Generate shared/tracks/*.json for botyarakart.

Track model:
  - centerline: closed polyline [[x,z], ...] sampled ~1m, driving direction = index order
  - width: full road width (physics half-width = width/2)
  - speedLimit[i]: max speed (m/s) at centerline sample i (for server bots)
  - pieces (slot track): GLB placements {t,x,z,ry,mirror} — x,z = piece ORIGIN (= entry face), ry = rotation.y
  - spawns: [[s, lat], ...] grid positions (s = centerline arc-length)
  - items: [[s, lat], ...] item box anchors
"""
import json, math, os, random, sys

OUT = os.path.join(os.path.dirname(__file__), '..', 'shared', 'tracks')
SAMPLING = 1.0          # meters between centerline samples
A_LAT = 6.0             # lateral grip used for speed limits
V_MIN, V_MAX = 3.5, 16.0

def R(h):  # right of heading h=(dx,dz): right(+z=(0,1)) = -x=(-1,0) => (-dz, dx)
    return (-h[1], h[0])

def L(h):
    return (h[1], -h[0])

def cross(a, b):
    return a[0]*b[1] - a[1]*b[0]

def add(a, b): return (a[0]+b[0], a[1]+b[1])
def sub(a, b): return (a[0]-b[0], a[1]-b[1])
def mul(a, k): return (a[0]*k, a[1]*k)
def norm(a):
    m = math.hypot(a[0], a[1])
    return (a[0]/m, a[1]/m) if m > 1e-9 else (0.0, 0.0)


# ---------------------------------------------------------------- slot track
def build_slot(polygon, start_edge=0, start_frac=0.5, style='track-striped-wide', width=2.0):
    """polygon: list of (x,z) vertices, orthogonal, edge lengths %4==0.
    All corners are 90deg, tangent w=2 (corner-small pieces)."""
    n = len(polygon)
    pieces = []          # placements
    path = []            # driving path points (dense), start at chosen point

    def corner_point(V, d0, d1, t, w=2.0):
        """point along the90deg arc at vertex V from incoming d0 to outgoing d1."""
        entry = sub(V, mul(d0, w))
        C = add(entry, mul(R(d0) if cross(d0, d1) > 0 else L(d0), w))
        e = sub(entry, C)
        exitp = add(V, mul(d1, w))
        x = sub(exitp, C)
        ang0 = math.atan2(e[1], e[0])
        ang1 = math.atan2(x[1], x[0])
        d = ang1 - ang0
        while d > math.pi: d -= 2*math.pi
        while d < -math.pi: d += 2*math.pi
        a = ang0 + d*t
        return (C[0] + math.cos(a)*w, C[1] + math.sin(a)*w)

    # precompute dirs
    dirs = []
    for i in range(n):
        d = sub(polygon[(i+1) % n], polygon[i])
        dirs.append(norm(d))

    # piece chain
    for i in range(n):
        V = polygon[i]
        d0 = dirs[i-1]
        d1 = dirs[i]
        turn = cross(d0, d1)
        assert abs(abs(turn) - 1.0) < 1e-6, f"not orthogonal at vertex {i}: {d0}->{d1}"
        is_right = turn > 0
        w = 2.0
        entry = sub(V, mul(d0, w))
        ry = math.atan2(d0[0], d0[1])
        pieces.append({
            't': 'corner-small',
            'x': round(entry[0], 4), 'z': round(entry[1], 4),
            'ry': round(ry, 6),
            'mirror': not is_right,
        })
        # straight after this corner: from exit=V+w*d1 to next entry
        exitp = add(V, mul(d1, w))
        nV = polygon[(i+1) % n]
        nentry = sub(nV, mul(d1, w))
        slen = math.dist(exitp, nentry)
        assert slen >= -1e-6, f"negative straight {slen} at edge {i}"
        assert abs(slen/4.0 - round(slen/4.0)) < 1e-6, f"straight {slen} not multiple of 4 (edge {i})"
        if slen > 1e-6:
            sry = math.atan2(d1[0], d1[1])
            nseg = int(round(slen / 4.0))
            for k in range(nseg):
                px = exitp[0] + d1[0] * 4.0 * k
                pz = exitp[1] + d1[1] * 4.0 * k
                pieces.append({
                    't': 'straight',
                    'x': round(px, 4), 'z': round(pz, 4),
                    'ry': round(sry, 6), 'mirror': False,
                })

    # dense centerline: walk edges (straights + arcs)
    pts = []
    for i in range(n):
        V = polygon[i]
        d0, d1 = dirs[i-1], dirs[i]
        entry = sub(V, mul(d0, 2.0))
        exitp = add(V, mul(d1, 2.0))
        # straight from previous exit to this entry
        prev_exit = add(polygon[i-1], mul(d0, 2.0))
        slen = math.dist(prev_exit, entry)
        k = max(1, int(round(slen / SAMPLING)))
        for j in range(k):
            t = j / k
            pts.append((prev_exit[0] + (entry[0]-prev_exit[0])*t,
                        prev_exit[1] + (entry[1]-prev_exit[1])*t))
        # arc
        ak = max(4, int(round((math.pi/2*2.0) / SAMPLING)))
        for j in range(ak):
            pts.append(corner_point(V, d0, d1, j/ak))
    # close: last straight handled implicitly by loop (prev_exit of i=0 covers it)

    # rotate so index0 = start position
    # cumulative length
    m = len(pts)
    segl = [math.dist(pts[i], pts[(i+1) % m]) for i in range(m)]
    total = sum(segl)
    # find s of start: start_edge edge middle
    # compute s along path of polygon vertex entries: easier — locate point nearest desired start
    SV = polygon[start_edge]
    SD = dirs[start_edge]
    desired = add(SV, mul(SD, math.dist(SV, polygon[(start_edge+1) % n]) * start_frac))
    # find closest sample
    bi, bd = 0, 1e9
    for i, p in enumerate(pts):
        d = math.dist(p, desired)
        if d < bd: bd, bi = d, i
    pts = pts[bi:] + pts[:bi]
    segl = segl[bi:] + segl[:bi]

    return pieces, pts, segl, total, dirs, polygon


def build_orthogonal(polygon, start_edge=0, start_frac=0.5, width=2.0, style=None):
    pieces, pts, segl, total, dirs, poly = build_slot(polygon, start_edge, start_frac, width=width)
    items = []
    # item box rows: 4 rows around the lap, alternating lanes (road is only 2m wide,
    # so one box per row keeps a passable gap)
    for frac, lat in [(0.14, -0.42), (0.38, 0.42), (0.62, -0.42), (0.86, 0.42)]:
        items.append([round(frac*total, 2), lat])
    spawns = []
    for row in range(4):
        s = total - 9 - row*4.5
        spawns.append([round(s, 2), -0.5])
        spawns.append([round(s, 2), 0.5])
    data = {
        'id': 'circuit',
        'name': 'Botyara Turbo Circuit',
        'style': 'slot',
        'width': width,
        'surfaceY': 0.0,
        'pieceStyle': style or 'track-striped-wide',
        'centerline': [[round(p[0], 3), round(p[1], 3)] for p in pts],
        'pieces': pieces,
        'spawns': spawns,
        'items': items,
        'laps': 3,
        'seed': 1337,
        'startGate': True,
        'sky': '#87c8f0',
        'ground': '#6fbf4a',
    }
    data['speedLimit'] = compute_speed_limits(pts, segl)
    return data


# ---------------------------------------------------------------- city track
def _cum(pts):
    cum = [0.0]
    n = len(pts)
    for i in range(n):
        a, b = pts[i], pts[(i + 1) % n]
        cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    return cum


def _at(pts, cum, s):
    """point + unit tangent at arc-length s (mirrors runtime pointAt/tangentAt)."""
    n = len(pts)
    L = cum[-1]
    s = s % L
    lo, hi = 0, n - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if cum[mid + 1] <= s:
            lo = mid + 1
        else:
            hi = mid
    i = lo
    seg = cum[i + 1] - cum[i]
    t = (s - cum[i]) / seg if seg > 1e-9 else 0.0
    j = (i + 1) % n
    x = pts[i][0] + (pts[j][0] - pts[i][0]) * t
    z = pts[i][1] + (pts[j][1] - pts[i][1]) * t
    dx, dz = pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]
    m = math.hypot(dx, dz) or 1.0
    return x, z, dx / m, dz / m


def _nearest_s(pts, cum, wp):
    best, bs = 1e18, 0.0
    for i, p in enumerate(pts):
        d = math.hypot(p[0] - wp[0], p[1] - wp[1])
        if d < best:
            best, bs = d, cum[i]
    return bs


def _curv(pts, cum, s):
    """approx |curvature| at s (heading change over 3 m)."""
    _, _, tx1, tz1 = _at(pts, cum, s - 1.5)
    _, _, tx2, tz2 = _at(pts, cum, s + 1.5)
    d = math.atan2(tx1 * tz2 - tz1 * tx2, tx1 * tx2 + tz1 * tz2)
    return abs(d) / 3.0


def city_decor(pts, cum, half, districts, rnd):
    """Static, fully deterministic decor layout for the city districts.

    Returns a list of entries {k, s, lat, ry, sc[, y]} — ry is absolute
    (radians), positions are track-relative so hand-edits stay easy.
    """
    L = cum[-1]
    dec = []
    D = {d['id']: d for d in districts}

    def add(s, lat, k, sc, mode='road', ry_off=0.0, y=0.0, maxc=None):
        s = s % L
        if maxc is not None and _curv(pts, cum, s) > maxc:
            return
        _, _, tx, tz = _at(pts, cum, s)
        if mode == 'road':            # +Z faces the road
            sgn = 1.0 if lat >= 0 else -1.0
            ry = math.atan2(sgn * tz, -sgn * tx)
        elif mode == 'along':         # +X follows the road (long-axis props)
            ry = math.atan2(-tz, tx)
        elif mode == 'fwd':           # +Z follows the road
            ry = math.atan2(tx, tz)
        elif mode == 'drive':         # +X points from prop to road
            ry = math.atan2(tx, tz) + (0.0 if lat >= 0 else math.pi)
        else:                         # random yaw
            ry = rnd.random() * 6.2831853
        e = {'k': k, 's': round(s, 2), 'lat': round(lat, 2),
             'ry': round(ry + ry_off, 4), 'sc': round(sc, 2)}
        if y:
            e['y'] = round(y, 2)
        dec.append(e)

    def rng(zid):
        d = D[zid]
        return d['s0'], d['s1']

    # ------------------------------------------------------------ park (start)
    s0, s1 = rng('park')
    s, i = s0 + 3, 0
    while s < s1 - 3:
        side = 1 if i % 2 == 0 else -1
        lat = side * (half + 3.0 + rnd.random() * 3.5)
        r = rnd.random()
        if r < 0.4:
            k, sc = 'tree-large', 5 + rnd.random() * 3
        elif r < 0.7:
            k, sc = 'tree-small', 4 + rnd.random() * 2
        else:
            k, sc = 'tree-pine', 2.2 + rnd.random() * 1.4
        add(s, lat, k, sc, mode='rand')
        s += 5.5
        i += 1
    s = s0 + 7
    while s < s1 - 4:                       # curbside planters
        side = 1 if int(s // 7) % 2 == 0 else -1
        add(s, side * (half + 1.5), 'planter', 3.5, mode='road')
        s += 13
    s = s0 + 5                              # stone promenade (outside lane)
    while s < s1 - 6:
        add(s, half + 6.8, 'path-stones-long', 7, mode='fwd')
        s += 2.75
    fs = s0 + 26                            # flower-ring "fountain"
    for a in range(6):
        ang = a * 1.0472
        add(fs + math.cos(ang) * 2.6, half + 11 + math.sin(ang) * 2.6,
            'planter', 4.5, mode='rand')
    add(fs, half + 11, 'tree-large', 9, mode='rand')

    # ------------------------------------------------------------ business
    s0, s1 = rng('business')
    s, i = s0 + 4, 0
    while s < s1 - 6:                       # street-canyon building wall
        side = 1 if i % 2 == 0 else -1
        lat = side * (half + 6.0)
        r = rnd.random()
        if r < 0.24:
            k, sc = f'skyscraper-{rnd.randrange(5)}', 6 + rnd.random() * 2
        elif r < 0.72:
            k, sc = f'commercial-{rnd.randrange(14)}', 5 + rnd.random() * 3
        else:
            k, sc = f'lowdetail-{rnd.randrange(14)}', 5 + rnd.random() * 3
        add(s, lat, k, sc, mode='road', maxc=0.05)
        s += 8.5
        i += 1
    s = s0 + 5
    while s < s1 - 5:
        for side in (-1, 1):
            add(s, side * (half + 12), f'commercial-{rnd.randrange(14)}',
                5 + rnd.random() * 2, mode='road', maxc=0.04)
        s += 11
    s = s0 + 9                              # shop canopies + sidewalk kiosks
    while s < s1 - 8:
        side = 1 if int(s // 9) % 2 == 0 else -1
        # canopy hangs at storefront height in front of the building line
        add(s, side * (half + 3.2), 'awning' if rnd.random() < 0.6 else 'awning-wide',
            5, mode='road', ry_off=0.0, y=2.4, maxc=0.05)
        if rnd.random() < 0.4:
            add(s + 3, side * (half + 2.6),
                'parasol-a' if rnd.random() < 0.5 else 'parasol-b', 4, mode='rand')
        s += 15
    s, i = s0 + 6, 0                        # parked cars at the curb
    while s < s1 - 6:
        side = 1 if i % 3 != 0 else -1
        k = rnd.choice(['sedan', 'taxi', 'van', 'suv'])
        add(s, side * (half + 1.55), k, 1, mode='fwd',
            ry_off=0.0 if rnd.random() < 0.5 else math.pi, maxc=0.08)
        s += 9.5
        i += 1

    # ------------------------------------------------------------ industrial
    s0, s1 = rng('industrial')
    s = s0 + 2                              # fence lines both sides
    while s < s1 - 4:
        add(s, half + 2.1, 'fence-1x4', 3.0, mode='along')
        add(s, -(half + 2.1), 'fence-1x4', 3.0, mode='along')
        s += 5.0
    s, i = s0 + 6, 0                        # warehouses + chimneys
    while s < s1 - 8:
        side = 1 if i % 2 == 0 else -1
        add(s, side * (half + 9.5), f'industrial-{rnd.randrange(19)}',
            6 + rnd.random() * 4, mode='road', maxc=0.05)
        if rnd.random() < 0.6:
            add(s + 4, side * (half + 16),
                rnd.choice(['chimney-large', 'chimney-medium']),
                5 + rnd.random() * 3, mode='rand')
        s += 15
        i += 1
    s = s0 + 12                             # tanks / water tower / windmill
    while s < s1 - 10:
        side = 1 if int(s // 12) % 2 == 0 else -1
        r = rnd.random()
        if r < 0.45:
            k, sc = 'detail-tank', 5 + rnd.random() * 2
        elif r < 0.75:
            k, sc = 'water-tower', 4.5
        else:
            k, sc = 'windmill', 4
        add(s, side * (half + 15), k, sc, mode='rand')
        s += 21
    s, i = s0 + 9, 0                        # container stacks
    while s < s1 - 7:
        side = 1 if i % 2 == 0 else -1
        base = side * (half + 4.6)
        k = rnd.choice(['shipping-container-a', 'shipping-container-b', 'shipping-container-c'])
        yaw = 0.0 if rnd.random() < 0.6 else math.pi / 2
        add(s, base, k, 7.5, mode='fwd', ry_off=yaw)
        if rnd.random() < 0.5:
            add(s + (0.6 if yaw else 0), base, k, 7.5, mode='fwd',
                ry_off=yaw, y=0.35 * 7.5)
        s += 13
        i += 1
    s = s0 + 20                             # service trucks
    while s < s1 - 12:
        side = -1 if int(s // 20) % 2 == 0 else 1
        add(s, side * (half + 3.4), rnd.choice(['truck', 'garbage-truck', 'delivery']),
            1, mode='fwd', ry_off=0.0 if rnd.random() < 0.5 else math.pi, maxc=0.08)
        s += 27
    s = s0 + 8                              # rubble on the shoulder
    while s < s1 - 6:
        if rnd.random() < 0.55:
            side = 1 if rnd.random() < 0.5 else -1
            if rnd.random() < 0.6:
                add(s, side * (half + 1.3), 'rocks-grey', 1.2 + rnd.random() * 1.0,
                    mode='rand')
            else:
                add(s, side * (half + 1.0), 'debris-door', 1.0, mode='rand')
        s += 9
    s = s0 + 16                             # cone rows
    while s < s1 - 8:
        side = 1 if int(s // 16) % 2 == 0 else -1
        for k in range(3):
            add(s + k * 1.7, side * (half - 0.8), 'cone', 1.8, mode='rand')
        s += 31

    # ------------------------------------------------------------ residential
    s0, s1 = rng('residential')
    s, i = s0 + 4, 0                        # houses + driveways
    while s < s1 - 6:
        side = 1 if i % 2 == 0 else -1
        add(s, side * (half + 5.0), f'suburban-{rnd.randrange(21)}',
            4 + rnd.random() * 2, mode='road', maxc=0.05)
        if i % 3 == 2:
            add(s + 2.5, side * (half + 1.9), 'driveway-short', 5, mode='drive',
                maxc=0.08)
        s += 8
        i += 1
    s = s0 + 7                              # yard fences
    while s < s1 - 5:
        add(s, half + 2.3, 'fence-1x4', 2.6, mode='along')
        add(s, -(half + 2.3), 'fence-1x4', 2.6, mode='along')
        s += 4.4
    s, i = s0 + 5, 0                        # parked-car "chicane"
    while s < s1 - 5:
        side = 1 if i % 2 == 0 else -1
        add(s, side * (half - 0.7), rnd.choice(['sedan', 'suv', 'van', 'taxi']),
            1, mode='fwd', ry_off=0.0 if rnd.random() < 0.5 else math.pi, maxc=0.08)
        s += 6.5
        i += 1
    s = s0 + 10                             # yard trees
    while s < s1 - 7:
        side = 1 if int(s // 10) % 2 == 0 else -1
        add(s, side * (half + 8.5), rnd.choice(['tree-large', 'tree-small']),
            4.5 + rnd.random() * 2.5, mode='rand')
        s += 11

    # ------------------------------------------------------------ bridge / embankment
    s0, s1 = rng('bridge')
    s = s0 + 2                              # guardrails both sides
    while s < L - 9:
        add(s, half + 0.7, 'rail-bridge', 1, mode='along')
        add(s, -(half + 0.7), 'rail-bridge', 1, mode='along')
        s += 5.0
    s = s0 + 6                              # rocky bank on the water side
    while s < L - 12:
        if rnd.random() < 0.7:
            add(s, half + 2.0 + rnd.random(), 'rocks-grey',
                1.5 + rnd.random() * 2, mode='rand')
        s += 8
    s = s0 + 10                             # trees on the inland side
    while s < L - 14:
        add(s, -(half + 3.5 + rnd.random() * 3),
            rnd.choice(['tree-large', 'tree-small']), 4 + rnd.random() * 2,
            mode='rand')
        s += 12

    return dec


def build_city(verts, start_edge=0, start_frac=0.5, width=9.0, zone_points=None):
    """verts: [(x,z,radius), ...] orthogonal polygon with per-vertex arc radius.
    zone_points: [(id, world_point)] district boundaries in driving order."""
    n = len(verts)
    pts_xy = [(v[0], v[1]) for v in verts]
    radii = [v[2] for v in verts]
    dirs = []
    for i in range(n):
        d = sub(pts_xy[(i+1) % n], pts_xy[i])
        dirs.append(norm(d))

    # centerline pieces
    segs = []  # list of ('line', p0, p1) or ('arc', V, d0, d1, r)
    for i in range(n):
        V, r = pts_xy[i], radii[i]
        d0, d1 = dirs[i-1], dirs[i]
        entry = sub(V, mul(d0, r))
        exitp = add(V, mul(d1, r))
        prev_exit = add(pts_xy[i-1], mul(d0, radii[i-1]))
        slen = math.dist(prev_exit, entry)
        assert slen >= -1e-6, f"city edge too short at {i}: {slen}"
        segs.append(('line', prev_exit, entry))
        segs.append(('arc', V, d0, d1, r))

    # sample
    pts = []
    for kind, *rest in segs:
        if kind == 'line':
            p0, p1 = rest
            L_ = math.dist(p0, p1)
            k = max(1, int(round(L_ / SAMPLING)))
            for j in range(k):
                t = j / k
                pts.append((p0[0]+(p1[0]-p0[0])*t, p0[1]+(p1[1]-p0[1])*t))
        else:
            V, d0, d1, r = rest
            entry = sub(V, mul(d0, r))
            is_right = cross(d0, d1) > 0
            C = add(entry, mul(R(d0) if is_right else L(d0), r))
            e = sub(entry, C)
            x = add(V, mul(d1, r)); x = sub(x, C)
            ang0 = math.atan2(e[1], e[0]); ang1 = math.atan2(x[1], x[0])
            d = ang1 - ang0
            while d > math.pi: d -= 2*math.pi
            while d < -math.pi: d += 2*math.pi
            k = max(6, int(round((math.pi/2*r) / SAMPLING)))
            for j in range(k):
                a = ang0 + d*(j/k)
                pts.append((C[0]+math.cos(a)*r, C[1]+math.sin(a)*r))

    m = len(pts)
    segl = [math.dist(pts[i], pts[(i+1) % m]) for i in range(m)]
    total = sum(segl)

    # rotate to start
    SV, SD = pts_xy[start_edge], dirs[start_edge]
    elen = math.dist(pts_xy[start_edge], pts_xy[(start_edge+1) % n])
    desired = add(SV, mul(SD, elen*start_frac))
    bi, bd = 0, 1e9
    for i, p in enumerate(pts):
        d = math.dist(p, desired)
        if d < bd: bd, bi = d, i
    pts = pts[bi:] + pts[:bi]
    segl = segl[bi:] + segl[:bi]

    # ---- districts (static zones along the lap)
    cum = _cum(pts)
    lap = cum[-1]
    districts = []
    prev_s = 0.0
    for zid, wp in (zone_points or []):
        s_b = _nearest_s(pts, cum, wp) if wp else lap
        districts.append({'id': zid, 's0': round(prev_s, 2), 's1': round(s_b, 2)})
        prev_s = s_b
    if zone_points and districts and districts[-1]['s1'] < lap:
        districts[-1]['s1'] = round(lap, 2)

    # ---- static decor (deterministic, hand-editable)
    rnd = random.Random(4242)
    decor = city_decor(pts, cum, width / 2.0, districts, rnd)

    items = []
    for frac, lat in [(0.13, -2.8), (0.13, 2.8), (0.35, -2.8), (0.35, 2.8),
                      (0.6, -2.8), (0.6, 2.8), (0.86, -2.8), (0.86, 2.8)]:
        items.append([round(frac * lap, 2), lat])
    spawns = []
    for row in range(4):
        s = lap - 12 - row * 5
        spawns.append([round(s, 2), -2.2])
        spawns.append([round(s, 2), 2.2])

    # ---- ground patches (park lawns, yards, river) as [x, z, w, h, color]
    patches = [
        [54, 42, 66, 42, '#5cae3f'],      # park (bottom-right + interior)
        [-14, 4, 34, 58, '#5cae3f'],      # residential yards / jogs
        [-8, 71.5, 76, 26.5, '#3f86d9'],  # river along the embankment
    ]

    # ---- zebra crossings + traffic lights (world anchors -> arc length)
    crosswalks = [_nearest_s(pts, cum, p)
                  for p in [(112, 30), (85, 0), (0, 32)]]
    light_defs = [((112, 44), 1), ((70, 0), -1), ((0, 10), 1), ((0, 54), -1)]
    lights = [{'s': round(_nearest_s(pts, cum, p), 2), 'side': side}
              for p, side in light_defs]

    data = {
        'id': 'city',
        'name': 'Botyara City Rush',
        'style': 'ribbon',
        'width': width,
        'surfaceY': 0.0,
        'groundStyle': 'city',
        'centerline': [[round(p[0], 3), round(p[1], 3)] for p in pts],
        'pieces': [],
        'spawns': spawns,
        'items': items,
        'laps': 3,
        'seed': 4242,
        'startGate': True,
        'sky': '#9ed4f5',
        'ground': '#79c05a',
        'districts': districts,
        'decor': decor,
        'patches': patches,
        'crosswalks': [round(s, 2) for s in crosswalks],
        'lights': lights,
    }
    data['speedLimit'] = compute_speed_limits(pts, segl)
    return data


def compute_speed_limits(pts, segl):
    m = len(pts)
    # curvature at each sample
    kappas = []
    for i in range(m):
        a = pts[i-1]; b = pts[i]; c = pts[(i+1) % m]
        v1 = norm(sub(b, a)); v2 = norm(sub(c, b))
        dth = math.atan2(cross(v1, v2), max(-1.0, min(1.0, v1[0]*v2[0]+v1[1]*v2[1])))
        ds = max(0.5, segl[i-1])
        kappas.append(abs(dth) / ds)
    v = []
    for i in range(m):
        k = kappas[i]
        if k < 1e-4:
            v.append(V_MAX)
        else:
            v.append(max(V_MIN, min(V_MAX, math.sqrt(A_LAT / k))))
    # two-pass accel smoothing: neighbour speed may differ by at most ~1.5 m/s
    for _ in range(60):
        for i in range(m):
            j = (i+1) % m
            if v[j] > v[i] + 1.5: v[j] = v[i] + 1.5
        for i in range(m-1, -1, -1):
            j = (i+1) % m
            if v[i] > v[j] + 1.5: v[i] = v[j] + 1.5
    return [round(x, 2) for x in v]


def main():
    os.makedirs(OUT, exist_ok=True)

    # ---- Botyara Turbo Circuit: orthogonal polygon, all edges %4==0, corners tangent=2
    circuit_poly = [
        (0, 0), (0, 40), (24, 40), (24, 32), (40, 32), (40, 40),
        (64, 40), (64, 28), (72, 28), (72, 12), (64, 12), (64, 0),
        (40, 0), (40, 8), (24, 8), (24, 0),
    ]
    # sanity: edge lengths %4
    n = len(circuit_poly)
    for i in range(n):
        a = circuit_poly[i]; b = circuit_poly[(i+1) % n]
        L_ = abs(a[0]-b[0]) + abs(a[1]-b[1])
        assert L_ % 4 == 0, f"circuit edge {i} len {L_} not %4"
    cdata = build_orthogonal(circuit_poly, start_edge=0, start_frac=0.5, width=2.0)

    # ---- Botyara City Rush: ONE static lap through five districts.
    # Driving order: start line (bottom, x=60, heading +x) ->
    #   park -> business -> industrial -> residential (chicane jogs) -> bridge.
    city_poly = [
        (0, 64, 10),      # BL: bridge sweeper into the park straight
        (112, 64, 7),    # BR
        (112, 48, 5), (128, 48, 5), (128, 22, 5), (112, 22, 5),
        (112, 0, 7),     # TR
        (88, 0, 5), (88, -16, 5), (60, -16, 5), (60, 0, 5),
        (0, 0, 10),       # TL
        # residential chicanes down the left edge (inward jogs)
        (0, 14, 4), (14, 14, 4), (14, 26, 4), (0, 26, 4),
        (0, 38, 4), (12, 38, 4), (12, 50, 4), (0, 50, 4),
    ]
    zone_points = [
        ('park',        (112, 56)),
        ('business',    (112, 8)),
        ('industrial',  (20, 0)),
        ('residential', (0, 54)),
        ('bridge',      None),
    ]
    data = build_city(city_poly, start_edge=0, start_frac=60.0 / 112.0,
                      width=9.0, zone_points=zone_points)

    for d in (cdata, data):
        path = os.path.join(OUT, d['id'] + '.json')
        with open(path, 'w') as f:
            json.dump(d, f, separators=(',', ':'))
        print(f"{path}: {len(d['centerline'])} samples, len={sum(math.dist(d['centerline'][i], d['centerline'][(i+1)%len(d['centerline'])]) for i in range(len(d['centerline']))):.0f}m, pieces={len(d['pieces'])}")
        if d.get('districts'):
            print('  districts: ' + ' | '.join(
                f"{z['id']} {z['s0']:.0f}-{z['s1']:.0f}m" for z in d['districts']))
            print(f"  decor: {len(d['decor'])} props, "
                  f"{len(d['crosswalks'])} crosswalks, {len(d['lights'])} lights")

    # quick ASCII preview of circuit
    pts = cdata['centerline']
    xs = [p[0] for p in pts]; zs = [p[1] for p in pts]
    W, H = 64, 24
    grid = [[' ']*W for _ in range(H)]
    for p in pts:
        gx = int((p[0]-min(xs))/(max(xs)-min(xs)+1e-9)*(W-1))
        gz = int((p[1]-min(zs))/(max(zs)-min(zs)+1e-9)*(H-1))
        grid[gz][gx] = '#'
    print('\n'.join(''.join(r) for r in grid))


if __name__ == '__main__':
    main()
