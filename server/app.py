"""Flask app for botyarakart: static client + WebSocket game server."""
import json
import math
import time
import os
import threading

from flask import Flask, send_from_directory, request, abort
from flask_sock import Sock

from game import MANAGER, now_ms, safe_send

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB_DIR = os.path.join(ROOT, 'web')
ASSETS_DIR = os.path.join(ROOT, 'racing', 'assets')
TRACKS_DIR = os.path.join(ROOT, 'shared', 'tracks')

app = Flask(__name__, static_folder=None)
sock = Sock(app)

# ----------------------------------------------------------------- static
@app.route('/')
def index():
    return send_from_directory(WEB_DIR, 'index.html')


@app.route('/<path:path>')
def static_files(path):
    # tracks
    if path.startswith('tracks/') and path.endswith('.json'):
        name = os.path.basename(path)
        fp = os.path.join(TRACKS_DIR, name)
        if os.path.isfile(fp):
            return send_from_directory(TRACKS_DIR, name)
        abort(404)
    # game assets
    if path.startswith('assets/'):
        rel = path[len('assets/'):]
        fp = os.path.join(ASSETS_DIR, rel)
        if os.path.isfile(fp):
            return send_from_directory(ASSETS_DIR, rel)
        abort(404)
    # web files
    fp = os.path.join(WEB_DIR, path)
    if os.path.isfile(fp):
        return send_from_directory(WEB_DIR, path)
    abort(404)


# ----------------------------------------------------------------- websocket
@sock.route('/ws')
def ws_route(ws):
    pid = None
    room = None
    try:
        while True:
            raw = ws.receive()
            if raw is None:
                break
            try:
                msg = json.loads(raw)
            except Exception:
                continue
            t = msg.get('t')

            if t == 'join':
                name = str(msg.get('name', 'Игрок'))[:16] or 'Игрок'
                kart = str(msg.get('kart', 'kart-oobi'))
                want = (msg.get('room') or '').strip().upper()
                if want:
                    room = MANAGER.get(want)
                    if room is None:
                        safe_send(ws, {'t': 'error', 'msg': 'Комната не найдена'})
                        continue
                else:
                    track = str(msg.get('track', 'circuit'))
                    if track not in ('circuit', 'city'):
                        track = 'circuit'
                    room = MANAGER.create(track)
                import uuid
                pid = uuid.uuid4().hex[:8]
                ok, err = room.add_player(ws, pid, name, kart)
                if not ok:
                    safe_send(ws, {'t': 'error', 'msg': err})
                    room = None
                    continue
                with room.lock:
                    roster = [{
                        'id': p_id,
                        'name': m['name'],
                        'kart': m['kart'],
                        'host': p_id == room.host_id,
                    } for p_id, m in room.players.items()]
                safe_send(ws, {
                    't': 'joined',
                    'you': pid,
                    'room': room.code,
                    'host': room.host_id == pid,
                    'state': room.state,
                    'track': room.track_id,
                    'bots': room.bot_count,
                    'players': roster,
                })
                room.broadcast({'t': 'player_join', 'p': {
                    'id': pid, 'name': name, 'kart': kart,
                    'host': room.host_id == pid,
                }, 'state': room.state})

            elif t == 'settings' and room is not None and room.is_host(pid):
                if room.state in ('lobby', 'results'):
                    track = str(msg.get('track', room.track_id))
                    if track in ('circuit', 'city'):
                        room.track_id = track
                    if 'bots' in msg:
                        try:
                            room.bot_count = max(0, min(7, int(msg.get('bots', 5))))
                        except (TypeError, ValueError):
                            continue
                    room.broadcast({'t': 'settings', 'track': room.track_id,
                                    'bots': room.bot_count})

            elif t == 'start' and room is not None and room.is_host(pid):
                ok, err = room.start_race()
                if not ok:
                    safe_send(ws, {'t': 'error', 'msg': err})
                else:
                    with room.lock:
                        track = room.track_id
                        t0 = room.t0
                        roster = [{'id': r.id, 'name': r.name, 'kart': r.kart}
                                  for r in room.racers]
                    # everyone loads the track then starts the countdown
                    room.broadcast({'t': 'countdown', 't0': t0, 'track': track,
                                    'now': now_ms(), 'racers': roster})

            elif t == 'state' and room is not None:
                try:
                    x = float(msg.get('x', 0))
                    z = float(msg.get('z', 0))
                    h = float(msg.get('h', 0))
                    sp = float(msg.get('sp', 0))
                except (TypeError, ValueError):
                    continue
                if not all(math.isfinite(v) for v in (x, z, h, sp)):
                    continue
                corr = room.player_state(pid, x, z, h, sp, bool(msg.get('d', False)))
                if corr and corr[0] == 'correction':
                    safe_send(ws, {'t': 'correction', 'x': corr[1],
                                   'z': corr[2], 'h': corr[3]})

            elif t == 'use' and room is not None:
                ev = []
                room.player_use_item(pid, ev)
                if ev:
                    room.broadcast({'t': 'event', 'ev': ev})

            elif t == 'respawn' and room is not None:
                with room.lock:
                    meta = room.players.get(pid)
                    r = meta.get('racer') if meta else None
                    if r is not None and room.track is not None and room.state == 'racing':
                        x, z = room.track.point_at(r.s, 0.0)
                        tx, tz = room.track.tangent_at(r.s)
                        r.x, r.z = x, z
                        r.h = math.atan2(tx, tz)
                        r.sp = 0.0
                        r.hint = None
                        safe_send(ws, {'t': 'correction', 'x': x, 'z': z, 'h': r.h})

            elif t == 'emote' and room is not None:
                try:
                    i = max(0, min(4, int(msg.get('i', 0))))
                except (TypeError, ValueError):
                    continue
                room.broadcast({'t': 'event', 'ev': [['emote', pid, i]]})

            elif t == 'ping':
                safe_send(ws, {'t': 'pong', 'c': msg.get('c'), 's': now_ms()})

            elif t == 'leave':
                break

    except Exception:
        pass
    finally:
        if room is not None and pid is not None:
            gone = room.remove_player(pid)
            if gone:
                MANAGER.drop_if_empty(room)
            else:
                room.broadcast({'t': 'player_leave', 'id': pid})
        # let flask-sock close the socket after the handler returns; give any
        # in-flight frame a moment to flush first
        try:
            time.sleep(0.15)
        except Exception:
            pass


if __name__ == '__main__':
    app.run(host='0.0.0.0', port=int(os.environ.get('PORT', 9850)),
            threaded=True, debug=False)
