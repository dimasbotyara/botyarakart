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
import json, math, os, sys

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
        'name': 'Botya Circuit',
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
def build_city(verts, start_edge=0, start_frac=0.5, width=7.0, corner_r=None):
    """verts: [(x,z,radius), ...] orthogonal polygon with per-vertex arc radius."""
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

    items = []
    for frac, lat in [(0.16,-1.8),(0.16,1.8),(0.42,-1.8),(0.42,1.8),
                      (0.68,-1.8),(0.68,1.8),(0.9,-1.8),(0.9,1.8)]:
        items.append([round(frac*total, 2), lat])
    spawns = []
    for row in range(4):
        s = total - 12 - row*5
        spawns.append([round(s, 2), -1.7])
        spawns.append([round(s, 2), 1.7])

    data = {
        'id': 'city',
        'name': 'Botya City',
        'style': 'ribbon',
        'width': width,
        'surfaceY': 0.0,
        'centerline': [[round(p[0], 3), round(p[1], 3)] for p in pts],
        'pieces': [],
        'spawns': spawns,
        'items': items,
        'laps': 3,
        'seed': 4242,
        'startGate': True,
        'sky': '#9ed4f5',
        'ground': '#79c05a',
        'buildings': ['commercial', 'suburban'],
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

    # ---- Botya Circuit: orthogonal polygon, all edges %4==0, corners tangent=2
    circuit_poly = [
        (0, 0), (0, 40), (24, 40), (24, 32), (40, 32), (40, 40),
        (64, 40), (64, 0), (40, 0), (40, 8), (24, 8), (24, 0),
    ]
    # sanity: edge lengths %4
    n = len(circuit_poly)
    for i in range(n):
        a = circuit_poly[i]; b = circuit_poly[(i+1) % n]
        L_ = abs(a[0]-b[0]) + abs(a[1]-b[1])
        assert L_ % 4 == 0, f"circuit edge {i} len {L_} not %4"
    cdata = build_orthogonal(circuit_poly, start_edge=0, start_frac=0.5, width=2.0)

    # ---- Botya City: orthogonal with rounded corners
    city_poly = [
        (0, 0, 12), (0, 64, 12), (48, 64, 8), (48, 48, 8),
        (80, 48, 12), (80, 0, 12),
    ]
    data = build_city(city_poly, start_edge=0, start_frac=0.5, width=7.0)

    for d in (cdata, data):
        path = os.path.join(OUT, d['id'] + '.json')
        with open(path, 'w') as f:
            json.dump(d, f, separators=(',', ':'))
        print(f"{path}: {len(d['centerline'])} samples, len={sum(math.dist(d['centerline'][i], d['centerline'][(i+1)%len(d['centerline'])]) for i in range(len(d['centerline']))):.0f}m, pieces={len(d['pieces'])}")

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
